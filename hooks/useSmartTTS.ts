import { useState, useRef, useEffect, useCallback } from 'react';
import { TTSState } from '../types';

const TTS_SETTINGS_KEY = 'leitor_pro_tts_settings_v1';

// Global keeper to prevent browser garbage collection from killing active utterances
const activeUtteranceKeeper = new Set<SpeechSynthesisUtterance>();

// Keep a small sliding window queued in the browser's SpeechSynthesis engine
// so transitions between sentences happen seamlessly without losing user-gesture authorization on mobile.
const QUEUE_AHEAD_COUNT = 3;

interface TextChunk {
  text: string;
  start: number;
  end: number;
}

// Split chapter/page text into natural, digestible chunks (~180-240 chars)
// This avoids Android's ~4000-char utterance limit AND Chrome Desktop's ~15s freeze bug.
function splitTextIntoChunks(fullText: string): TextChunk[] {
  if (!fullText || !fullText.trim()) return [];

  const chunks: TextChunk[] = [];
  const sentenceRegex = /[^.!?\n\r]+(?:[.!?\n\r]+|$)/g;
  let match: RegExpExecArray | null;

  while ((match = sentenceRegex.exec(fullText)) !== null) {
    const rawSentence = match[0];
    const start = match.index;
    const end = start + rawSentence.length;

    if (!rawSentence.trim()) continue;

    if (rawSentence.length <= 220) {
      chunks.push({ text: rawSentence, start, end });
    } else {
      // Subdivide extra-long sentences at punctuation or word boundaries
      const subRegex = /[^,;:—–\s]+(?:[,;:—–\s]+|$)/g;
      let subMatch: RegExpExecArray | null;
      let currentSubText = '';
      let subStart = start;

      while ((subMatch = subRegex.exec(rawSentence)) !== null) {
        const piece = subMatch[0];
        if (currentSubText.length + piece.length > 180 && currentSubText.trim().length > 0) {
          chunks.push({
            text: currentSubText,
            start: subStart,
            end: subStart + currentSubText.length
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
          end: start + rawSentence.length
        });
      }
    }
  }

  return chunks.length > 0 ? chunks : [{ text: fullText, start: 0, end: fullText.length }];
}

// Snap an arbitrary character offset back to the start of its word so resuming sounds natural
function snapToWordStart(text: string, index: number): number {
  if (index <= 0) return 0;
  if (index >= text.length) return Math.max(0, text.length - 1);
  let pos = index;
  while (pos > 0 && !/\s/.test(text[pos - 1])) {
    pos--;
  }
  return pos;
}

// Compute paragraph start offsets for reliable Previous/Next Paragraph navigation
function getParagraphStarts(text: string): number[] {
  const starts: number[] = [];

  // Find first non-whitespace char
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

  // Fallback: if text had no real paragraph breaks (only 1 start) and is long,
  // cluster by sentence boundaries (~200 chars) so navigation still works smoothly.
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
        };
      }
    } catch {}
    return {
      rate: 1.2,
      pitch: 1.0,
      voiceURI: null,
      volume: 1.0,
    };
  };

  const initialSettings = getInitialSettings();

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [state, setState] = useState<TTSState>({
    isPlaying: false,
    isPaused: false,
    rate: initialSettings.rate,
    pitch: initialSettings.pitch,
    voiceURI: initialSettings.voiceURI,
    volume: initialSettings.volume,
  });

  // Reactive totalLength so PlayerBar progress bar & paragraph buttons stay accurate even before Play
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

  // Monotonically increasing session ID: invalidates stale async onend/onerror callbacks after cancel()
  const playbackIdRef = useRef<number>(0);

  // Fallback interpolation & stall watchdog timers
  const fallbackTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const watchdogTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chunkStartTimeRef = useRef<number>(0);
  const lastActivityTimeRef = useRef<number>(0);
  const boundaryFiredRecentlyRef = useRef<boolean>(false);

  const updateGlobalIndex = useCallback((idx: number) => {
    currentGlobalIndexRef.current = idx;
    setCurrentGlobalIndex(idx);
  }, []);

  // Keep refs synced with state
  useEffect(() => {
    rateRef.current = state.rate;
    pitchRef.current = state.pitch;
    volumeRef.current = state.volume;
    voiceURIRef.current = state.voiceURI;
    isPlayingRef.current = state.isPlaying;
    isPausedRef.current = state.isPaused;
  }, [state]);

  const persistSettings = useCallback((updates: Partial<TTSState>) => {
    try {
      const current = localStorage.getItem(TTS_SETTINGS_KEY);
      const prev = current ? JSON.parse(current) : {};
      const next = { ...prev, ...updates };
      localStorage.setItem(TTS_SETTINGS_KEY, JSON.stringify(next));
    } catch {}
  }, []);

  // Sorting Logic - Portuguese Priority, Natural/Neural Priority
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
  }, []);

  const stop = useCallback(() => {
    playbackIdRef.current++;
    stopTimers();
    activeUtteranceKeeper.clear();
    if (synth.current) {
      synth.current.cancel();
    }
    currentChunkIndexRef.current = 0;
    nextChunkToQueueRef.current = 0;
    isPlayingRef.current = false;
    isPausedRef.current = false;
    updateGlobalIndex(0);
    setState(s => ({ ...s, isPlaying: false, isPaused: false }));
  }, [stopTimers, updateGlobalIndex]);

  // Register current page/chapter text and completion handler without auto-starting playback
  const setPageContext = useCallback((text: string, onComplete?: () => void) => {
    fullTextRef.current = text || '';
    setTotalLength((text || '').length);
    if (onComplete) {
      onCompleteRef.current = onComplete;
    }
    if (!isPlayingRef.current && !isPausedRef.current) {
      chunksRef.current = splitTextIntoChunks(text || '');
    }
  }, []);

  // Internal helper: enqueue a single chunk for a specific playback session
  const enqueueChunk = useCallback(
    (chunkIndex: number, sessionId: number, firstChunkInternalOffset = 0) => {
      if (!synth.current) return;
      if (sessionId !== playbackIdRef.current) return;

      const chunks = chunksRef.current;
      if (chunkIndex < 0 || chunkIndex >= chunks.length) return;

      const chunk = chunks[chunkIndex];
      const textToSpeak =
        firstChunkInternalOffset > 0
          ? chunk.text.slice(firstChunkInternalOffset)
          : chunk.text;

      if (!textToSpeak.trim()) {
        // Skip empty chunk and advance window
        if (chunkIndex === chunks.length - 1) {
          stopTimers();
          isPlayingRef.current = false;
          isPausedRef.current = false;
          setState(s => ({ ...s, isPlaying: false, isPaused: false }));
          onCompleteRef.current?.();
        } else {
          const nextToQueue = nextChunkToQueueRef.current;
          if (nextToQueue < chunks.length) {
            nextChunkToQueueRef.current = nextToQueue + 1;
            enqueueChunk(nextToQueue, sessionId, 0);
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

        // Fallback highlight interpolation for engines that don't emit onboundary (common on Android)
        if (fallbackTimerRef.current) {
          clearInterval(fallbackTimerRef.current);
        }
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

        // Last chunk completed -> finish page & trigger onComplete
        if (chunkIndex >= chunks.length - 1) {
          stopTimers();
          isPlayingRef.current = false;
          isPausedRef.current = false;
          setState(s => ({ ...s, isPlaying: false, isPaused: false }));
          onCompleteRef.current?.();
          return;
        }

        // Slide the queue window forward by 1 chunk
        const nextToQueue = nextChunkToQueueRef.current;
        if (nextToQueue < chunks.length) {
          nextChunkToQueueRef.current = nextToQueue + 1;
          enqueueChunk(nextToQueue, sessionId, 0);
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

  const play = useCallback(
    (textArg?: string, startOffset = 0, onComplete?: () => void) => {
      const text = textArg !== undefined ? textArg : fullTextRef.current;
      if (!text || !text.trim() || !synth.current) return;

      // Invalidate any prior session BEFORE calling cancel() so stale callbacks are ignored
      const sessionId = ++playbackIdRef.current;
      stopTimers();
      activeUtteranceKeeper.clear();

      if (synth.current.speaking || synth.current.pending || synth.current.paused) {
        synth.current.cancel();
      }

      fullTextRef.current = text;
      setTotalLength(text.length);
      if (onComplete !== undefined) {
        onCompleteRef.current = onComplete;
      }

      const chunks = splitTextIntoChunks(text);
      chunksRef.current = chunks;

      const clampedOffset = Math.max(0, Math.min(startOffset, Math.max(0, text.length - 1)));

      // Find chunk containing clampedOffset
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

      setState(s => ({ ...s, isPlaying: true, isPaused: false }));
      updateGlobalIndex(clampedOffset);

      // Enqueue initial sliding window synchronously inside user gesture
      const windowEnd = Math.min(chunks.length, targetChunkIndex + QUEUE_AHEAD_COUNT);
      nextChunkToQueueRef.current = windowEnd;

      for (let i = targetChunkIndex; i < windowEnd; i++) {
        enqueueChunk(i, sessionId, i === targetChunkIndex ? internalOffset : 0);
      }

      // Stall watchdog: recovers gracefully if mobile engine drops an onend event silently
      // Never calls pause()/resume() (which breaks Android & iOS TTS!)
      watchdogTimerRef.current = setInterval(() => {
        if (sessionId !== playbackIdRef.current || !isPlayingRef.current || isPausedRef.current) {
          return;
        }
        if (!synth.current) return;

        const idleMs = Date.now() - lastActivityTimeRef.current;
        if (!synth.current.speaking && !synth.current.pending && idleMs > 1800) {
          const nextIdx = currentChunkIndexRef.current + 1;
          if (nextIdx < chunksRef.current.length) {
            // Silently stalled between chunks -> kick off next window cleanly
            const newSessionId = ++playbackIdRef.current;
            const newWindowEnd = Math.min(chunksRef.current.length, nextIdx + QUEUE_AHEAD_COUNT);
            nextChunkToQueueRef.current = newWindowEnd;
            lastActivityTimeRef.current = Date.now();
            for (let i = nextIdx; i < newWindowEnd; i++) {
              enqueueChunk(i, newSessionId, 0);
            }
          } else {
            stopTimers();
            isPlayingRef.current = false;
            isPausedRef.current = false;
            setState(s => ({ ...s, isPlaying: false, isPaused: false }));
            onCompleteRef.current?.();
          }
        }
      }, 900);
    },
    [stopTimers, updateGlobalIndex, enqueueChunk]
  );

  // Universal Pause: cancels native synthesis while preserving exact currentGlobalIndex.
  // Works reliably across Android Chrome, iOS Safari, Chrome Desktop, Firefox and Edge
  // (unlike native speechSynthesis.pause() which is broken on Android and unstable on iOS).
  const pause = useCallback(() => {
    if (!isPlayingRef.current && !isPausedRef.current) return;
    playbackIdRef.current++;
    stopTimers();
    activeUtteranceKeeper.clear();
    if (synth.current) {
      synth.current.cancel();
    }
    isPlayingRef.current = false;
    isPausedRef.current = true;
    setState(s => ({ ...s, isPlaying: false, isPaused: true }));
  }, [stopTimers]);

  // Universal Resume: restarts cleanly from the start of the paused word
  const resume = useCallback(() => {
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
      const newPos = Math.max(
        0,
        Math.min(currentGlobalIndexRef.current + charOffset, text.length - 1)
      );
      play(text, snapToWordStart(text, newPos), onCompleteRef.current);
    },
    [play]
  );

  // Navigate directly by paragraph (previous / next paragraph)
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

        // If > 25 chars into current paragraph, rewind to start of this paragraph;
        // otherwise go to the previous paragraph.
        if (currentPos - paragraphStarts[currentPIdx] > 25) {
          targetIndex = paragraphStarts[currentPIdx];
        } else {
          targetIndex = paragraphStarts[Math.max(0, currentPIdx - 1)];
        }
      } else {
        // Find next paragraph strictly after current position
        const nextP = paragraphStarts.find(pos => pos > currentPos + 5);
        if (nextP !== undefined) {
          targetIndex = nextP;
        } else {
          // Already on last paragraph -> jump ahead or finish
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
      if (isPlayingRef.current && !isPausedRef.current) {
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
      if (isPlayingRef.current && !isPausedRef.current) {
        const resumePos = snapToWordStart(fullTextRef.current, currentGlobalIndexRef.current);
        play(fullTextRef.current, resumePos, onCompleteRef.current);
      }
    },
    [play, persistSettings]
  );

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
    getVoices: () => voices,
    state,
    currentGlobalIndex,
    totalLength,
  };
}
