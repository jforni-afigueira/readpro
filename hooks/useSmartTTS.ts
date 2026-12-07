import { useState, useRef, useEffect, useCallback } from 'react';
import { TTSState, TTSEngine, GeminiTTSConfig } from '../types';
import {
  loadGeminiTTSConfig,
  saveGeminiTTSConfig,
  synthesizeWithGeminiTTS,
  clearGeminiAudioCache,
} from '../utils/geminiTTS';

const TTS_SETTINGS_KEY = 'leitor_pro_tts_settings_v1';

// Global keeper to prevent browser garbage collection from killing active Web Speech utterances
const activeUtteranceKeeper = new Set<SpeechSynthesisUtterance>();

// Sliding window size for native Web Speech API
const QUEUE_AHEAD_COUNT = 3;

// Tiny silent WAV data URI to unlock a persistent HTMLAudioElement synchronously on iOS/Android user gestures
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

interface TextChunk {
  text: string;
  start: number;
  end: number;
}

// Split chapter/page text into chunks sized for either native SpeechSynthesis (~200 chars)
// or Gemini TTS (~520 chars for low latency + smooth prefetching).
function splitTextIntoChunks(fullText: string, maxChunkLen = 220): TextChunk[] {
  if (!fullText || !fullText.trim()) return [];

  const chunks: TextChunk[] = [];
  const sentenceRegex = /[^.!?\n\r]+(?:[.!?\n\r]+|$)/g;
  let match: RegExpExecArray | null;

  let accText = '';
  let accStart = -1;
  let accEnd = 0;

  const flushAcc = () => {
    if (accText.trim().length > 0 && accStart !== -1) {
      chunks.push({ text: accText, start: accStart, end: accEnd });
    }
    accText = '';
    accStart = -1;
    accEnd = 0;
  };

  while ((match = sentenceRegex.exec(fullText)) !== null) {
    const rawSentence = match[0];
    const start = match.index;
    const end = start + rawSentence.length;

    if (!rawSentence.trim()) continue;

    // For Gemini larger chunks, coalesce adjacent short sentences up to maxChunkLen
    if (maxChunkLen > 260 && rawSentence.length <= maxChunkLen) {
      if (accStart === -1) {
        accStart = start;
        accText = rawSentence;
        accEnd = end;
      } else if (accText.length + rawSentence.length <= maxChunkLen && !accText.includes('\n\n')) {
        accText += fullText.slice(accEnd, start) + rawSentence;
        accEnd = end;
      } else {
        flushAcc();
        accStart = start;
        accText = rawSentence;
        accEnd = end;
      }
      continue;
    }

    flushAcc();

    if (rawSentence.length <= maxChunkLen) {
      chunks.push({ text: rawSentence, start, end });
    } else {
      // Subdivide extra-long sentences at punctuation or word boundaries
      const subMax = Math.max(180, maxChunkLen - 40);
      const subRegex = /[^,;:—–\s]+(?:[,;:—–\s]+|$)/g;
      let subMatch: RegExpExecArray | null;
      let currentSubText = '';
      let subStart = start;

      while ((subMatch = subRegex.exec(rawSentence)) !== null) {
        const piece = subMatch[0];
        if (currentSubText.length + piece.length > subMax && currentSubText.trim().length > 0) {
          chunks.push({
            text: currentSubText,
            start: subStart,
            end: subStart + currentSubText.length,
          });
          subStart += currentSubText.length;
          currentSubText = piece;
        } else {
          currentSubText += piece;
        }
      }

      if (currentSubText.trim().length > 0) {
        chunks.push({
          text: currentSubText,
          start: subStart,
          end: start + rawSentence.length,
        });
      }
    }
  }

  flushAcc();
  return chunks.length > 0 ? chunks : [{ text: fullText, start: 0, end: fullText.length }];
}

function snapToWordStart(text: string, index: number): number {
  if (index <= 0) return 0;
  if (index >= text.length) return Math.max(0, text.length - 1);
  let pos = index;
  while (pos > 0 && !/\s/.test(text[pos - 1])) {
    pos--;
  }
  return pos;
}

function getParagraphStarts(text: string): number[] {
  const starts: number[] = [];
  const firstNonSpace = text.search(/\S/);
  if (firstNonSpace !== -1) {
    starts.push(firstNonSpace);
  } else {
    return [0];
  }

  if (text.includes('\n')) {
    const pRegex = /\r?\n+/g;
    let match: RegExpExecArray | null;
    while ((match = pRegex.exec(text)) !== null) {
      let nextStart = match.index + match[0].length;
      while (nextStart < text.length && /\s/.test(text[nextStart])) {
        nextStart++;
      }
      if (nextStart < text.length && starts[starts.length - 1] !== nextStart) {
        starts.push(nextStart);
      }
    }
  }

  if (starts.length <= 1 && text.length > 220) {
    const sRegex = /([.!?]\s+)/g;
    let match: RegExpExecArray | null;
    let lastStart = starts[0];
    while ((match = sRegex.exec(text)) !== null) {
      const candidate = match.index + match[0].length;
      if (candidate - lastStart > 180 && candidate < text.length) {
        starts.push(candidate);
        lastStart = candidate;
      }
    }
  }

  return starts;
}

export function useSmartTTS() {
  const synth = useRef<SpeechSynthesis>(
    typeof window !== 'undefined' ? window.speechSynthesis : (null as any)
  );
  const onCompleteRef = useRef<(() => void) | undefined>(undefined);

  const getInitialSettings = () => {
    try {
      const saved = localStorage.getItem(TTS_SETTINGS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          rate: typeof parsed.rate === 'number' ? parsed.rate : 1.2,
          pitch: typeof parsed.pitch === 'number' ? parsed.pitch : 1.0,
          voiceURI: typeof parsed.voiceURI === 'string' ? parsed.voiceURI : null,
          volume: typeof parsed.volume === 'number' ? parsed.volume : 1.0,
          engine: parsed.engine === 'gemini' ? ('gemini' as TTSEngine) : ('browser' as TTSEngine),
        };
      }
    } catch {}
    return {
      rate: 1.2,
      pitch: 1.0,
      voiceURI: null,
      volume: 1.0,
      engine: 'browser' as TTSEngine,
    };
  };

  const initialSettings = getInitialSettings();
  const initialGeminiConfig = loadGeminiTTSConfig();

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [state, setState] = useState<TTSState>({
    isPlaying: false,
    isPaused: false,
    isLoadingAudio: false,
    rate: initialSettings.rate,
    pitch: initialSettings.pitch,
    voiceURI: initialSettings.voiceURI,
    volume: initialSettings.volume,
    engine: initialSettings.engine,
    geminiConfig: initialGeminiConfig,
    lastError: null,
  });

  const [totalLength, setTotalLength] = useState(0);
  const [currentGlobalIndex, setCurrentGlobalIndex] = useState(0);

  const fullTextRef = useRef<string>('');
  const chunksRef = useRef<TextChunk[]>([]);
  const currentChunkIndexRef = useRef<number>(0);
  const nextChunkToQueueRef = useRef<number>(0);
  const currentGlobalIndexRef = useRef<number>(0);

  const isPlayingRef = useRef(false);
  const isPausedRef = useRef(false);
  const rateRef = useRef(initialSettings.rate);
  const pitchRef = useRef(initialSettings.pitch);
  const volumeRef = useRef(initialSettings.volume);
  const voiceURIRef = useRef<string | null>(initialSettings.voiceURI);
  const engineRef = useRef<TTSEngine>(initialSettings.engine);
  const geminiConfigRef = useRef<GeminiTTSConfig>(initialGeminiConfig);

  // Monotonically increasing session ID: invalidates stale async callbacks after cancel/stop
  const playbackIdRef = useRef<number>(0);

  // Native Web Speech timers
  const fallbackTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const watchdogTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chunkStartTimeRef = useRef<number>(0);
  const lastActivityTimeRef = useRef<number>(0);
  const boundaryFiredRecentlyRef = useRef<boolean>(false);

  // Gemini HTML5 Audio element + abort controller + sync timer
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUnlockedRef = useRef<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const geminiProgressTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeModeRef = useRef<TTSEngine>('browser');

  const updateGlobalIndex = useCallback((idx: number) => {
    currentGlobalIndexRef.current = idx;
    setCurrentGlobalIndex(idx);
  }, []);

  useEffect(() => {
    rateRef.current = state.rate;
    pitchRef.current = state.pitch;
    volumeRef.current = state.volume;
    voiceURIRef.current = state.voiceURI;
    engineRef.current = state.engine;
    geminiConfigRef.current = state.geminiConfig;
    isPlayingRef.current = state.isPlaying;
    isPausedRef.current = state.isPaused;
  }, [state]);

  const persistSettings = useCallback((updates: Record<string, any>) => {
    try {
      const current = localStorage.getItem(TTS_SETTINGS_KEY);
      const prev = current ? JSON.parse(current) : {};
      const next = { ...prev, ...updates };
      localStorage.setItem(TTS_SETTINGS_KEY, JSON.stringify(next));
    } catch {}
  }, []);

  // Ensure a single reusable HTMLAudioElement exists and is unlocked during user gesture (iOS/Android safety)
  const ensureAudioElement = useCallback((unlockNow = false): HTMLAudioElement => {
    if (!audioElRef.current) {
      const el = new Audio();
      el.preload = 'auto';
      el.loop = false;
      audioElRef.current = el;
    }
    const el = audioElRef.current;
    el.loop = false;
    if (unlockNow && !audioUnlockedRef.current) {
      try {
        el.src = SILENT_WAV_DATA_URI;
        el.volume = 0.01;
        const p = el.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            // Only pause the silent unlock clip; never pause if real audio already replaced el.src
            if (el.src === SILENT_WAV_DATA_URI) {
              el.pause();
            }
            el.volume = volumeRef.current ?? 1.0;
            audioUnlockedRef.current = true;
          }).catch(() => {});
        }
      } catch {}
    }
    return el;
  }, []);

  // Sorting Logic for native voices
  const sortVoices = (voiceList: SpeechSynthesisVoice[]) => {
    if (!Array.isArray(voiceList)) return [];
    const ptVoices = voiceList.filter(
      v => v && typeof v.lang === 'string' && v.lang.replace('_', '-').toLowerCase().startsWith('pt')
    );

    const getScore = (v: SpeechSynthesisVoice) => {
      if (!v) return 0;
      let score = 0;
      const name = (v.name || '').toLowerCase();
      const lang = v.lang || '';

      if (name.includes('daniel')) score += 1000;
      if (name.includes('luciana')) score += 950;
      if (name.includes('felipe')) score += 900;
      if (name.includes('maria')) score += 850;
      if (name.includes('francisca')) score += 800;
      if (name.includes('vitória') || name.includes('vitoria')) score += 750;
      if (name.includes('premium')) score += 50;
      if (name.includes('natural')) score += 50;
      if (name.includes('neural')) score += 50;
      if (name.includes('online')) score += 20;
      if (lang === 'pt-BR') score += 10;

      return score;
    };

    const sortedPt = ptVoices.sort((a, b) => getScore(b) - getScore(a));
    const nonPt = voiceList.filter(
      v => v && (typeof v.lang !== 'string' || !v.lang.replace('_', '-').toLowerCase().startsWith('pt'))
    );
    return [...sortedPt, ...nonPt];
  };

  useEffect(() => {
    if (!synth.current) return;

    const loadVoices = () => {
      const allVoices = synth.current.getVoices() || [];
      const sorted = sortVoices(allVoices);
      setVoices(sorted);

      setState(s => {
        if (s.voiceURI && sorted.some(v => v?.voiceURI === s.voiceURI)) {
          return s;
        }
        if (sorted.length > 0) {
          const ptOnly = sorted.filter(
            v => v && typeof v.lang === 'string' && v.lang.replace('_', '-').toLowerCase().startsWith('pt')
          );
          const defaultVoice = ptOnly.length > 0 ? ptOnly[0] : sorted[0];
          return { ...s, voiceURI: defaultVoice?.voiceURI || '' };
        }
        return s;
      });
    };

    loadVoices();
    if (window.speechSynthesis && window.speechSynthesis.onvoiceschanged !== undefined) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }

    return () => {
      playbackIdRef.current++;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current.src = '';
      }
      if (synth.current) synth.current.cancel();
    };
  }, []);

  const stopTimers = useCallback(() => {
    if (fallbackTimerRef.current) {
      clearInterval(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    if (watchdogTimerRef.current) {
      clearInterval(watchdogTimerRef.current);
      watchdogTimerRef.current = null;
    }
    if (geminiProgressTimerRef.current) {
      clearInterval(geminiProgressTimerRef.current);
      geminiProgressTimerRef.current = null;
    }
  }, []);

  const cancelAllEngines = useCallback(() => {
    stopTimers();
    activeUtteranceKeeper.clear();

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    if (audioElRef.current) {
      audioElRef.current.onended = null;
      audioElRef.current.onerror = null;
      audioElRef.current.pause();
      try {
        audioElRef.current.currentTime = 0;
      } catch {}
    }

    if (synth.current && (synth.current.speaking || synth.current.pending || synth.current.paused)) {
      synth.current.cancel();
    }
  }, [stopTimers]);

  const stop = useCallback(() => {
    playbackIdRef.current++;
    cancelAllEngines();
    currentChunkIndexRef.current = 0;
    nextChunkToQueueRef.current = 0;
    isPlayingRef.current = false;
    isPausedRef.current = false;
    updateGlobalIndex(0);
    setState(s => ({ ...s, isPlaying: false, isPaused: false, isLoadingAudio: false }));
  }, [cancelAllEngines, updateGlobalIndex]);

  const setPageContext = useCallback((text: string, onComplete?: () => void) => {
    fullTextRef.current = text || '';
    setTotalLength((text || '').length);
    if (onComplete) {
      onCompleteRef.current = onComplete;
    }
    if (!isPlayingRef.current && !isPausedRef.current) {
      const maxLen = engineRef.current === 'gemini' ? 540 : 220;
      chunksRef.current = splitTextIntoChunks(text || '', maxLen);
    }
  }, []);

  // =========================================================================
  // ENGINE A: NATIVE BROWSER WEB SPEECH (Sliding Window + Stall Watchdog)
  // =========================================================================
  const enqueueBrowserChunk = useCallback(
    (chunkIndex: number, sessionId: number, firstChunkInternalOffset = 0) => {
      if (!synth.current) return;
      if (sessionId !== playbackIdRef.current) return;

      const chunks = chunksRef.current;
      if (chunkIndex < 0 || chunkIndex >= chunks.length) return;

      const chunk = chunks[chunkIndex];
      const textToSpeak =
        firstChunkInternalOffset > 0 ? chunk.text.slice(firstChunkInternalOffset) : chunk.text;

      if (!textToSpeak.trim()) {
        if (chunkIndex === chunks.length - 1) {
          stopTimers();
          isPlayingRef.current = false;
          isPausedRef.current = false;
          setState(s => ({ ...s, isPlaying: false, isPaused: false, isLoadingAudio: false }));
          onCompleteRef.current?.();
        } else {
          const nextToQueue = nextChunkToQueueRef.current;
          if (nextToQueue < chunks.length) {
            nextChunkToQueueRef.current = nextToQueue + 1;
            enqueueBrowserChunk(nextToQueue, sessionId, 0);
          }
        }
        return;
      }

      const baseStart = chunk.start + firstChunkInternalOffset;
      const u = new SpeechSynthesisUtterance(textToSpeak);
      u.rate = rateRef.current;
      u.pitch = pitchRef.current;
      u.volume = volumeRef.current ?? 1.0;
      u.lang = 'pt-BR';

      if (voiceURIRef.current) {
        const allVoices = synth.current.getVoices();
        const matchedVoice = allVoices.find(v => v.voiceURI === voiceURIRef.current);
        if (matchedVoice) {
          u.voice = matchedVoice;
          u.lang = matchedVoice.lang || 'pt-BR';
        }
      }

      u.onstart = () => {
        if (sessionId !== playbackIdRef.current) return;
        currentChunkIndexRef.current = chunkIndex;
        updateGlobalIndex(baseStart);
        boundaryFiredRecentlyRef.current = false;
        chunkStartTimeRef.current = Date.now();
        lastActivityTimeRef.current = Date.now();

        if (fallbackTimerRef.current) clearInterval(fallbackTimerRef.current);
        fallbackTimerRef.current = setInterval(() => {
          if (sessionId !== playbackIdRef.current || !isPlayingRef.current || isPausedRef.current) {
            return;
          }
          if (!boundaryFiredRecentlyRef.current) {
            const elapsedSec = (Date.now() - chunkStartTimeRef.current) / 1000;
            const estimatedChars = Math.floor(elapsedSec * 15 * rateRef.current);
            const interpolated = Math.min(chunk.end - 1, baseStart + estimatedChars);
            if (interpolated > currentGlobalIndexRef.current) {
              updateGlobalIndex(interpolated);
            }
          }
        }, 140);
      };

      u.onboundary = (e) => {
        if (sessionId !== playbackIdRef.current) return;
        boundaryFiredRecentlyRef.current = true;
        lastActivityTimeRef.current = Date.now();
        const calculatedIndex = Math.min(chunk.end, baseStart + (e.charIndex || 0));
        updateGlobalIndex(calculatedIndex);
      };

      const handleChunkFinished = (wasError: boolean, errorType?: string) => {
        activeUtteranceKeeper.delete(u);
        if (sessionId !== playbackIdRef.current) return;
        lastActivityTimeRef.current = Date.now();

        if (wasError && (errorType === 'canceled' || errorType === 'interrupted')) {
          return;
        }

        if (fallbackTimerRef.current) {
          clearInterval(fallbackTimerRef.current);
          fallbackTimerRef.current = null;
        }

        if (chunkIndex >= chunks.length - 1) {
          stopTimers();
          isPlayingRef.current = false;
          isPausedRef.current = false;
          setState(s => ({ ...s, isPlaying: false, isPaused: false, isLoadingAudio: false }));
          onCompleteRef.current?.();
          return;
        }

        const nextToQueue = nextChunkToQueueRef.current;
        if (nextToQueue < chunks.length) {
          nextChunkToQueueRef.current = nextToQueue + 1;
          enqueueBrowserChunk(nextToQueue, sessionId, 0);
        }
      };

      u.onend = () => handleChunkFinished(false);
      u.onerror = (e) => {
        if (e.error !== 'canceled' && e.error !== 'interrupted') {
          console.warn('SpeechSynthesis chunk error:', e.error);
        }
        handleChunkFinished(true, e.error);
      };

      activeUtteranceKeeper.add(u);
      synth.current.speak(u);
    },
    [stopTimers, updateGlobalIndex]
  );

  const startBrowserPlayback = useCallback(
    (text: string, startOffset: number, sessionId: number) => {
      if (!synth.current) return;
      activeModeRef.current = 'browser';

      const chunks = splitTextIntoChunks(text, 220);
      chunksRef.current = chunks;

      const clampedOffset = Math.max(0, Math.min(startOffset, Math.max(0, text.length - 1)));
      let targetChunkIndex = 0;
      let internalOffset = 0;

      if (clampedOffset > 0) {
        const idx = chunks.findIndex(c => clampedOffset >= c.start && clampedOffset < c.end);
        if (idx !== -1) {
          targetChunkIndex = idx;
          internalOffset = Math.max(0, clampedOffset - chunks[idx].start);
        } else {
          for (let i = chunks.length - 1; i >= 0; i--) {
            if (chunks[i].start <= clampedOffset) {
              targetChunkIndex = i;
              internalOffset = 0;
              break;
            }
          }
        }
      }

      currentChunkIndexRef.current = targetChunkIndex;
      isPlayingRef.current = true;
      isPausedRef.current = false;
      lastActivityTimeRef.current = Date.now();

      setState(s => ({ ...s, isPlaying: true, isPaused: false, isLoadingAudio: false }));
      updateGlobalIndex(clampedOffset);

      const windowEnd = Math.min(chunks.length, targetChunkIndex + QUEUE_AHEAD_COUNT);
      nextChunkToQueueRef.current = windowEnd;

      for (let i = targetChunkIndex; i < windowEnd; i++) {
        enqueueBrowserChunk(i, sessionId, i === targetChunkIndex ? internalOffset : 0);
      }

      watchdogTimerRef.current = setInterval(() => {
        if (sessionId !== playbackIdRef.current || !isPlayingRef.current || isPausedRef.current) {
          return;
        }
        if (!synth.current) return;

        const idleMs = Date.now() - lastActivityTimeRef.current;
        if (!synth.current.speaking && !synth.current.pending && idleMs > 1800) {
          const nextIdx = currentChunkIndexRef.current + 1;
          if (nextIdx < chunksRef.current.length) {
            const newSessionId = ++playbackIdRef.current;
            const newWindowEnd = Math.min(chunksRef.current.length, nextIdx + QUEUE_AHEAD_COUNT);
            nextChunkToQueueRef.current = newWindowEnd;
            lastActivityTimeRef.current = Date.now();
            for (let i = nextIdx; i < newWindowEnd; i++) {
              enqueueBrowserChunk(i, newSessionId, 0);
            }
          } else {
            stopTimers();
            isPlayingRef.current = false;
            isPausedRef.current = false;
            setState(s => ({ ...s, isPlaying: false, isPaused: false, isLoadingAudio: false }));
            onCompleteRef.current?.();
          }
        }
      }, 900);
    },
    [enqueueBrowserChunk, stopTimers, updateGlobalIndex]
  );

  // =========================================================================
  // ENGINE B: GEMINI 3.8 FLASH / LITE TTS (HTMLAudio + Prefetch + Auto Fallback)
  // =========================================================================
  const playGeminiChunk = useCallback(
    async (chunkIndex: number, sessionId: number, firstChunkInternalOffset = 0) => {
      if (sessionId !== playbackIdRef.current) return;
      const chunks = chunksRef.current;
      if (chunkIndex < 0 || chunkIndex >= chunks.length) {
        stopTimers();
        isPlayingRef.current = false;
        isPausedRef.current = false;
        setState(s => ({ ...s, isPlaying: false, isPaused: false, isLoadingAudio: false }));
        onCompleteRef.current?.();
        return;
      }

      const chunk = chunks[chunkIndex];
      const textToSpeak =
        firstChunkInternalOffset > 0 ? chunk.text.slice(firstChunkInternalOffset) : chunk.text;
      const baseStart = chunk.start + firstChunkInternalOffset;

      if (!textToSpeak.trim()) {
        playGeminiChunk(chunkIndex + 1, sessionId, 0);
        return;
      }

      currentChunkIndexRef.current = chunkIndex;
      updateGlobalIndex(baseStart);

      const controller = new AbortController();
      abortControllerRef.current = controller;

      setState(s => ({ ...s, isPlaying: true, isPaused: false, isLoadingAudio: true }));

      try {
        const audioUrl = await synthesizeWithGeminiTTS(
          textToSpeak,
          geminiConfigRef.current,
          controller.signal
        );

        if (sessionId !== playbackIdRef.current || isPausedRef.current) return;

        // Immediately prefetch the next chunk in the background so transitions are seamless
        const nextChunk = chunks[chunkIndex + 1];
        if (nextChunk && nextChunk.text.trim()) {
          synthesizeWithGeminiTTS(nextChunk.text, geminiConfigRef.current).catch(() => {});
        }

        const audio = ensureAudioElement(false);
        audio.onended = null;
        audio.onerror = null;
        audio.loop = false;
        audio.src = audioUrl;
        audio.playbackRate = rateRef.current;
        audio.volume = volumeRef.current ?? 1.0;

        // Smooth real-time highlight tracking using exact audio progress ratio
        if (geminiProgressTimerRef.current) clearInterval(geminiProgressTimerRef.current);
        geminiProgressTimerRef.current = setInterval(() => {
          if (sessionId !== playbackIdRef.current || !isPlayingRef.current || isPausedRef.current) {
            return;
          }
          if (audio.duration && isFinite(audio.duration) && audio.duration > 0) {
            const ratio = Math.max(0, Math.min(1, audio.currentTime / audio.duration));
            const spanLen = Math.max(1, chunk.end - baseStart);
            const estimatedIdx = Math.min(chunk.end - 1, baseStart + Math.floor(ratio * spanLen));
            updateGlobalIndex(estimatedIdx);
          }
        }, 110);

        audio.onended = () => {
          if (sessionId !== playbackIdRef.current) return;
          if (geminiProgressTimerRef.current) {
            clearInterval(geminiProgressTimerRef.current);
            geminiProgressTimerRef.current = null;
          }
          if (chunkIndex >= chunks.length - 1) {
            stopTimers();
            isPlayingRef.current = false;
            isPausedRef.current = false;
            setState(s => ({ ...s, isPlaying: false, isPaused: false, isLoadingAudio: false }));
            onCompleteRef.current?.();
          } else {
            playGeminiChunk(chunkIndex + 1, sessionId, 0);
          }
        };

        audio.onerror = () => {
          if (sessionId !== playbackIdRef.current) return;
          if (geminiProgressTimerRef.current) {
            clearInterval(geminiProgressTimerRef.current);
            geminiProgressTimerRef.current = null;
          }
          setState(s => ({
            ...s,
            isLoadingAudio: false,
            lastError: 'Falha ao reproduzir áudio Gemini. Usando voz nativa do navegador.',
          }));
          const fallbackSession = ++playbackIdRef.current;
          startBrowserPlayback(fullTextRef.current, baseStart, fallbackSession);
        };

        setState(s => ({ ...s, isLoadingAudio: false, lastError: null }));
        await audio.play();
        if (sessionId !== playbackIdRef.current || isPausedRef.current) {
          audio.pause();
        }
      } catch (err: any) {
        if (sessionId !== playbackIdRef.current || err?.name === 'AbortError') return;

        const reason = err?.message || 'Erro de conexão com a API Gemini';
        console.warn('Gemini TTS falhou, ativando fallback para voz nativa:', reason);

        setState(s => ({
          ...s,
          isLoadingAudio: false,
          lastError: `Gemini TTS indisponível (${reason}). Alternado automaticamente para voz nativa.`,
        }));

        // Seamless automatic fallback to Browser TTS from the exact same text offset
        const fallbackSession = ++playbackIdRef.current;
        startBrowserPlayback(fullTextRef.current, baseStart, fallbackSession);
      }
    },
    [ensureAudioElement, startBrowserPlayback, stopTimers, updateGlobalIndex]
  );

  // =========================================================================
  // UNIFIED PUBLIC PLAYBACK API
  // =========================================================================
  const play = useCallback(
    (textArg?: string, startOffset = 0, onComplete?: () => void) => {
      const text = textArg !== undefined ? textArg : fullTextRef.current;
      if (!text || !text.trim()) return;

      const sessionId = ++playbackIdRef.current;
      cancelAllEngines();

      fullTextRef.current = text;
      setTotalLength(text.length);
      if (onComplete !== undefined) {
        onCompleteRef.current = onComplete;
      }

      const useGemini =
        engineRef.current === 'gemini' &&
        Boolean(geminiConfigRef.current.apiKey?.trim()) &&
        (typeof navigator === 'undefined' || navigator.onLine !== false);

      if (useGemini) {
        activeModeRef.current = 'gemini';
        // Unlock audio synchronously within user gesture before async fetch
        ensureAudioElement(true);

        const chunks = splitTextIntoChunks(text, 540);
        chunksRef.current = chunks;

        const clampedOffset = Math.max(0, Math.min(startOffset, Math.max(0, text.length - 1)));
        let targetChunkIndex = 0;
        let internalOffset = 0;

        if (clampedOffset > 0) {
          const idx = chunks.findIndex(c => clampedOffset >= c.start && clampedOffset < c.end);
          if (idx !== -1) {
            targetChunkIndex = idx;
            internalOffset = Math.max(0, clampedOffset - chunks[idx].start);
          } else {
            for (let i = chunks.length - 1; i >= 0; i--) {
              if (chunks[i].start <= clampedOffset) {
                targetChunkIndex = i;
                internalOffset = 0;
                break;
              }
            }
          }
        }

        isPlayingRef.current = true;
        isPausedRef.current = false;
        setState(s => ({ ...s, isPlaying: true, isPaused: false, isLoadingAudio: true, lastError: null }));
        playGeminiChunk(targetChunkIndex, sessionId, internalOffset);
      } else {
        if (engineRef.current === 'gemini' && !geminiConfigRef.current.apiKey?.trim()) {
          setState(s => ({
            ...s,
            lastError: 'Informe sua Gemini API Key em Configurações → Voz & Áudio (usando voz nativa).',
          }));
        }
        startBrowserPlayback(text, startOffset, sessionId);
      }
    },
    [cancelAllEngines, ensureAudioElement, playGeminiChunk, startBrowserPlayback]
  );

  const pause = useCallback(() => {
    if (!isPlayingRef.current && !isPausedRef.current) return;

    // Native instant pause for Gemini HTML5 Audio only when real audio is actively playing
    if (
      activeModeRef.current === 'gemini' &&
      audioElRef.current &&
      audioElRef.current.src &&
      audioElRef.current.src !== SILENT_WAV_DATA_URI &&
      !audioElRef.current.paused &&
      !audioElRef.current.ended
    ) {
      audioElRef.current.pause();
      isPlayingRef.current = false;
      isPausedRef.current = true;
      setState(s => ({ ...s, isPlaying: false, isPaused: true, isLoadingAudio: false }));
      return;
    }

    // Universal cancel-and-remember pause (also aborts in-flight Gemini fetch if paused while loading)
    playbackIdRef.current++;
    cancelAllEngines();
    isPlayingRef.current = false;
    isPausedRef.current = true;
    setState(s => ({ ...s, isPlaying: false, isPaused: true, isLoadingAudio: false }));
  }, [cancelAllEngines]);

  const resume = useCallback(() => {
    // Instant millisecond-exact resume for paused Gemini audio
    if (
      activeModeRef.current === 'gemini' &&
      audioElRef.current &&
      audioElRef.current.src &&
      audioElRef.current.src !== SILENT_WAV_DATA_URI &&
      audioElRef.current.paused &&
      !audioElRef.current.ended
    ) {
      audioElRef.current.playbackRate = rateRef.current;
      isPlayingRef.current = true;
      isPausedRef.current = false;
      setState(s => ({ ...s, isPlaying: true, isPaused: false }));
      audioElRef.current.play().catch(() => {
        const text = fullTextRef.current;
        if (text) play(text, snapToWordStart(text, currentGlobalIndexRef.current), onCompleteRef.current);
      });
      return;
    }

    const text = fullTextRef.current;
    if (!text || !text.trim()) return;
    const resumePos = snapToWordStart(text, currentGlobalIndexRef.current);
    play(text, resumePos, onCompleteRef.current);
  }, [play]);

  const jumpToIndex = useCallback(
    (index: number) => {
      const text = fullTextRef.current;
      if (!text || !text.trim()) return;
      const clamped = Math.max(0, Math.min(index, text.length - 1));
      const targetPos = snapToWordStart(text, clamped);
      play(text, targetPos, onCompleteRef.current);
    },
    [play]
  );

  const skip = useCallback(
    (charOffset: number) => {
      const text = fullTextRef.current;
      if (!text) return;
      const newPos = Math.max(0, Math.min(currentGlobalIndexRef.current + charOffset, text.length - 1));
      play(text, snapToWordStart(text, newPos), onCompleteRef.current);
    },
    [play]
  );

  const skipParagraph = useCallback(
    (direction: 'prev' | 'next' | -1 | 1) => {
      const text = fullTextRef.current;
      if (!text || text.trim().length === 0) return;

      const paragraphStarts = getParagraphStarts(text);
      const currentPos = currentGlobalIndexRef.current;
      const isPrev = direction === 'prev' || direction === -1;

      let targetIndex = paragraphStarts[0] ?? 0;

      if (isPrev) {
        let currentPIdx = 0;
        for (let i = 0; i < paragraphStarts.length; i++) {
          if (paragraphStarts[i] <= currentPos) {
            currentPIdx = i;
          } else {
            break;
          }
        }
        if (currentPos - paragraphStarts[currentPIdx] > 25) {
          targetIndex = paragraphStarts[currentPIdx];
        } else {
          targetIndex = paragraphStarts[Math.max(0, currentPIdx - 1)];
        }
      } else {
        const nextP = paragraphStarts.find(pos => pos > currentPos + 5);
        if (nextP !== undefined) {
          targetIndex = nextP;
        } else {
          const fallbackNext = Math.min(currentPos + 120, Math.max(0, text.length - 1));
          targetIndex = snapToWordStart(text, fallbackNext);
        }
      }

      play(text, targetIndex, onCompleteRef.current);
    },
    [play]
  );

  const setRate = useCallback(
    (r: number) => {
      const clamped = Math.round(Math.max(0.5, Math.min(r, 4.0)) * 100) / 100;
      rateRef.current = clamped;
      setState(s => ({ ...s, rate: clamped }));
      persistSettings({ rate: clamped });

      // Live playbackRate adjustment for Gemini audio (0 latency, 0 extra API calls!)
      if (activeModeRef.current === 'gemini' && audioElRef.current) {
        audioElRef.current.playbackRate = clamped;
        return;
      }

      if (isPlayingRef.current && !isPausedRef.current) {
        const resumePos = snapToWordStart(fullTextRef.current, currentGlobalIndexRef.current);
        play(fullTextRef.current, resumePos, onCompleteRef.current);
      }
    },
    [play, persistSettings]
  );

  const setPitch = useCallback(
    (p: number) => {
      const clamped = Math.max(0.5, Math.min(p, 1.8));
      pitchRef.current = clamped;
      setState(s => ({ ...s, pitch: clamped }));
      persistSettings({ pitch: clamped });
      if (activeModeRef.current === 'browser' && isPlayingRef.current && !isPausedRef.current) {
        const resumePos = snapToWordStart(fullTextRef.current, currentGlobalIndexRef.current);
        play(fullTextRef.current, resumePos, onCompleteRef.current);
      }
    },
    [play, persistSettings]
  );

  const setVoice = useCallback(
    (v: string) => {
      voiceURIRef.current = v;
      setState(s => ({ ...s, voiceURI: v }));
      persistSettings({ voiceURI: v });
      if (activeModeRef.current === 'browser' && isPlayingRef.current && !isPausedRef.current) {
        const resumePos = snapToWordStart(fullTextRef.current, currentGlobalIndexRef.current);
        play(fullTextRef.current, resumePos, onCompleteRef.current);
      }
    },
    [play, persistSettings]
  );

  const setEngine = useCallback(
    (engine: TTSEngine) => {
      engineRef.current = engine;
      setState(s => ({ ...s, engine, lastError: null }));
      persistSettings({ engine });

      if (isPlayingRef.current && !isPausedRef.current) {
        const resumePos = snapToWordStart(fullTextRef.current, currentGlobalIndexRef.current);
        play(fullTextRef.current, resumePos, onCompleteRef.current);
      }
    },
    [play, persistSettings]
  );

  const updateGeminiConfig = useCallback(
    (updates: Partial<GeminiTTSConfig>) => {
      setState(s => {
        const next = { ...s.geminiConfig, ...updates };
        geminiConfigRef.current = next;
        saveGeminiTTSConfig(next);
        return { ...s, geminiConfig: next, lastError: null };
      });
      // Clear cached blobs if voice/model/style changed while keeping API key edits smooth
      if (updates.voiceName || updates.model || updates.stylePresetId || updates.customStyle !== undefined) {
        clearGeminiAudioCache();
      }
    },
    []
  );

  const clearError = useCallback(() => {
    setState(s => ({ ...s, lastError: null }));
  }, []);

  return {
    play,
    setPageContext,
    pause,
    resume,
    stop,
    skip,
    skipParagraph,
    jumpToIndex,
    setRate,
    setPitch,
    setVoice,
    setEngine,
    updateGeminiConfig,
    clearError,
    getVoices: () => voices,
    state,
    currentGlobalIndex,
    totalLength,
  };
}
