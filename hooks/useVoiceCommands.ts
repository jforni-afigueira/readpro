import { useState, useEffect, useRef, useCallback } from 'react';

export interface VoiceCommandContext {
  isTVMode?: boolean;
  isFullScreen?: boolean;
  isModalOpen?: boolean;
  isTTSPlaying?: boolean;
}

export interface VoiceCommandHandlers {
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onNextPage: () => void;
  onPrevPage: () => void;
  onGoToPage: (page: number) => void;
  // Paragraph Navigation Handlers
  onNextParagraph?: () => void;
  onPrevParagraph?: () => void;
  // Theme, Background & Font Size Handlers
  onSetTheme?: (theme: 'clean' | 'sepia' | 'dark') => void;
  onIncreaseFontSize?: () => void;
  onDecreaseFontSize?: () => void;
  onToggleRemoveBackground?: (force?: boolean) => void;
  onIncreaseSpeed: () => void;
  onDecreaseSpeed: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitScreen: () => void;
  onFullScreen: () => void;
  onExitFullScreen: () => void;
  // Bookmark Handlers
  onToggleBookmark?: () => void;
  onRemoveBookmark?: () => void;
  onOpenBookmarks?: () => void;
  onCloseBookmarks?: () => void;
  onNextBookmark?: () => void;
  onPrevBookmark?: () => void;
  // History & Settings Handlers
  onOpenHistory?: () => void;
  onCloseHistory?: () => void;
  onOpenSettings?: () => void;
  onCloseSettings?: () => void;
  onOpenTTSSettings?: () => void;
  onCloseTTSSettings?: () => void;
  // Sleep Timer Handler
  onSetSleepTimer?: (minutes: number | null) => void;
  // Header and Footer Collapse Handlers
  onToggleHeader?: () => void;
  onExpandHeader?: () => void;
  onCollapseHeader?: () => void;
  onToggleFooter?: () => void;
  onExpandFooter?: () => void;
  onCollapseFooter?: () => void;
  onImmersiveMode?: () => void;
  // TV / Projection Mode Handlers
  onEnterTVMode?: () => void;
  onExitTVMode?: () => void;
  // Context-aware generic "sair" / "fechar"
  onContextExit?: () => void;
  // Live UI state context for disambiguation
  context?: VoiceCommandContext;
}

export interface VoiceFeedback {
  transcript: string;
  matched: boolean;
  actionLabel?: string;
}

export type MicStatus = 'idle' | 'listening' | 'reconnecting' | 'unsupported' | 'error';

interface ScoredMatch {
  actionKey: string;
  actionLabel: string;
  allowInterim: boolean;
  /** Debounce delay in ms when executing from interim transcript */
  settleMs: number;
  /** If true, only matches short utterances (<=3 words idle, <=2 words during TTS) unless allowTailDuringTTS */
  standaloneOnly: boolean;
  /** Allows matching at the very end of a longer utterance even while TTS is speaking (e.g. "pausar") */
  allowTailDuringTTS?: boolean;
  start: number;
  end: number;
  length: number;
  priority: number;
  matchedText: string;
  execute: () => void;
}

interface SlotConsumptionState {
  consumedWordCount: number;
  lastActionKey: string;
  finalized: boolean;
}

/**
 * Normalizes Brazilian Portuguese speech transcripts:
 * - lowercases & strips accents/punctuation
 * - corrects common Chrome PT-BR ASR slips ("t v", "teve", "mudo tv", "moto tv", "pag", "paragrafa", "pousar")
 */
function normalizeTranscript(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,!?;:"'()\[\]{}-]/g, ' ')
    .replace(/\bt\s*\.?\s*v\b/g, 'tv')
    .replace(/\bteve\b/g, 'tv')
    .replace(/\btelevisao\b/g, 'tv')
    .replace(/\btelevisor\b/g, 'tv')
    .replace(/\b(?:mudo|moto|modu|mod)\s+(?:de\s+|da\s+|do\s+)?tv\b/g, 'modo tv')
    .replace(/\bmodo\s+(?:de\s+|da\s+|do\s+)?tv\b/g, 'modo tv')
    .replace(/\bfull\s+screen\b/g, 'fullscreen')
    .replace(/\bparagrafa\b/g, 'paragrafo')
    .replace(/\bpag\b/g, 'pagina')
    .replace(/\bpousar\b/g, 'pausar')
    .replace(/\bpousa\b/g, 'pausa')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Converts common spoken Portuguese numbers (1..999) to digits.
 */
function parseSpokenPortugueseNumber(phrase: string): number | null {
  const digitMatch = phrase.match(/\b(\d{1,5})\b/);
  if (digitMatch) {
    const n = parseInt(digitMatch[1], 10);
    return isNaN(n) ? null : n;
  }

  const units: Record<string, number> = {
    zero: 0, um: 1, uma: 1, primeiro: 1, primeira: 1,
    dois: 2, duas: 2, segundo: 2, segunda: 2,
    tres: 3, terceiro: 3, terceira: 3,
    quatro: 4, cinco: 5, seis: 6, meia: 6, sete: 7, oito: 8, nove: 9,
    dez: 10, onze: 11, doze: 12, treze: 13, catorze: 14, quatorze: 14,
    quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19,
  };
  const tens: Record<string, number> = {
    vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50,
    sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
  };
  const hundreds: Record<string, number> = {
    cem: 100, cento: 100, duzentos: 200, duzentas: 200,
    trezentos: 300, trezentas: 300, quatrocentos: 400, quinhentos: 500,
    seiscentos: 600, setecentos: 700, oitocentos: 800, novecentos: 900,
  };

  const tokens = phrase.split(/\s+/).filter(w => w !== 'e');
  let total = 0;
  let foundAny = false;

  for (const tok of tokens) {
    if (hundreds[tok] !== undefined) {
      total += hundreds[tok];
      foundAny = true;
    } else if (tens[tok] !== undefined) {
      total += tens[tok];
      foundAny = true;
    } else if (units[tok] !== undefined) {
      total += units[tok];
      foundAny = true;
    } else if (foundAny) {
      break;
    }
  }

  return foundAny && total > 0 ? total : null;
}

export function useVoiceCommands(handlers: VoiceCommandHandlers) {
  const [isListening, setIsListening] = useState(false);
  const [micStatus, setMicStatus] = useState<MicStatus>('idle');
  const [micError, setMicError] = useState<string | null>(null);
  const [lastCommand, setLastCommand] = useState<string | null>(null);
  const [lastFeedback, setLastFeedback] = useState<VoiceFeedback | null>(null);
  const [interimTranscript, setInterimTranscript] = useState<string>('');

  const lastCommandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const interimDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stabilityTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectingUiTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const recognitionRef = useRef<any>(null);
  const isListeningRef = useRef(false);
  const isServiceRunningRef = useRef(false);
  const isStartingRef = useRef(false);
  const startRequestedAtRef = useRef<number>(0);
  const sessionStartedAtRef = useRef<number>(0);
  const lastLiveSignalAtRef = useRef<number>(0);
  const lastSessionErrorRef = useRef<string | null>(null);
  const pausedForErrorRef = useRef<boolean>(false);
  const lastFsRecycleAtRef = useRef<number>(0);
  const handlersRef = useRef(handlers);
  const sessionTokenRef = useRef(0);

  // Word-count based per-slot tracking (immune to 1-char interim revisions!)
  const slotStatesRef = useRef<Map<number, SlotConsumptionState>>(new Map());
  const lastActionRef = useRef<{ key: string; time: number }>({ key: '', time: 0 });
  const consecutiveErrorsRef = useRef<number>(0);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  const clearInterimDebounce = useCallback(() => {
    if (interimDebounceTimerRef.current) {
      clearTimeout(interimDebounceTimerRef.current);
      interimDebounceTimerRef.current = null;
    }
  }, []);

  const clearAuxTimers = useCallback(() => {
    if (stabilityTimerRef.current) {
      clearTimeout(stabilityTimerRef.current);
      stabilityTimerRef.current = null;
    }
    if (reconnectingUiTimerRef.current) {
      clearTimeout(reconnectingUiTimerRef.current);
      reconnectingUiTimerRef.current = null;
    }
  }, []);

  const showFeedback = useCallback((transcript: string, matched: boolean, actionLabel?: string) => {
    if (lastCommandTimerRef.current) {
      clearTimeout(lastCommandTimerRef.current);
    }
    setInterimTranscript('');
    setLastCommand(actionLabel ? `${transcript} → ${actionLabel}` : transcript);
    setLastFeedback({ transcript, matched, actionLabel });
    lastCommandTimerRef.current = setTimeout(() => {
      setLastCommand(null);
      setLastFeedback(null);
    }, matched ? 2600 : 1800);
  }, []);

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const teardownInstance = useCallback(() => {
    clearInterimDebounce();
    clearAuxTimers();
    isServiceRunningRef.current = false;
    isStartingRef.current = false;
    slotStatesRef.current.clear();

    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onstart = null;
      rec.onaudiostart = null;
      rec.onspeechstart = null;
      rec.onend = null;
      rec.onerror = null;
      rec.onresult = null;
      try {
        rec.abort?.();
      } catch {
        try {
          rec.stop?.();
        } catch {}
      }
    }
  }, [clearAuxTimers, clearInterimDebounce]);

  const stopRecognition = useCallback(() => {
    sessionTokenRef.current++;
    clearRestartTimer();
    pausedForErrorRef.current = false;
    consecutiveErrorsRef.current = 0;
    lastSessionErrorRef.current = null;
    setMicError(null);
    setInterimTranscript('');
    teardownInstance();
  }, [clearRestartTimer, teardownInstance]);

  const startRecognition = useCallback(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setMicStatus('unsupported');
      setIsListening(false);
      isListeningRef.current = false;
      alert('Seu navegador não suporta comandos de voz (SpeechRecognition). Tente usar Chrome ou Edge.');
      return;
    }

    if (!isListeningRef.current) return;
    if ((isServiceRunningRef.current || isStartingRef.current) && recognitionRef.current) return;

    clearRestartTimer();
    teardownInstance();

    const myToken = ++sessionTokenRef.current;
    isStartingRef.current = true;
    startRequestedAtRef.current = Date.now();
    sessionStartedAtRef.current = 0;
    lastLiveSignalAtRef.current = Date.now();
    lastSessionErrorRef.current = null;
    pausedForErrorRef.current = false;

    // Only flip UI to "reconnecting" if startup actually takes > 1.4s
    reconnectingUiTimerRef.current = setTimeout(() => {
      reconnectingUiTimerRef.current = null;
      if (myToken === sessionTokenRef.current && isListeningRef.current && !isServiceRunningRef.current) {
        setMicStatus('reconnecting');
      }
    }, 1400);

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = 'pt-BR';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 5;

      const executeMatchedCommand = (
        slotIndex: number,
        match: ScoredMatch,
        totalWordsInSlot: number,
        isFinal: boolean
      ) => {
        const now = Date.now();
        // Prevent duplicate firing of the exact same command within 900ms,
        // while allowing immediate opposite commands (e.g. "modo tv" -> "sair do modo tv")!
        const isSameRecent =
          lastActionRef.current.key === match.actionKey &&
          now - lastActionRef.current.time < 950;
        const isTooRapidAny = now - lastActionRef.current.time < 180;

        if (isSameRecent || isTooRapidAny) {
          slotStatesRef.current.set(slotIndex, {
            consumedWordCount: totalWordsInSlot,
            lastActionKey: match.actionKey,
            finalized: isFinal,
          });
          return;
        }

        clearInterimDebounce();
        slotStatesRef.current.set(slotIndex, {
          consumedWordCount: totalWordsInSlot,
          lastActionKey: match.actionKey,
          finalized: isFinal,
        });
        lastActionRef.current = { key: match.actionKey, time: now };
        match.execute();
        showFeedback(match.matchedText, true, match.actionLabel);
      };

      recognition.onstart = () => {
        if (myToken !== sessionTokenRef.current) return;
        if (reconnectingUiTimerRef.current) {
          clearTimeout(reconnectingUiTimerRef.current);
          reconnectingUiTimerRef.current = null;
        }
        isStartingRef.current = false;
        isServiceRunningRef.current = true;
        sessionStartedAtRef.current = Date.now();
        lastLiveSignalAtRef.current = Date.now();
        setMicStatus('listening');
        setMicError(null);

        // Only reset consecutiveErrors AFTER the session stays stable for 3.5s
        // (prevents infinite 0.5s connect/drop oscillation when Chrome speech service drops right after start)
        if (stabilityTimerRef.current) clearTimeout(stabilityTimerRef.current);
        stabilityTimerRef.current = setTimeout(() => {
          stabilityTimerRef.current = null;
          if (myToken === sessionTokenRef.current && isServiceRunningRef.current) {
            consecutiveErrorsRef.current = 0;
          }
        }, 3500);
      };

      recognition.onaudiostart = () => {
        if (myToken !== sessionTokenRef.current) return;
        lastLiveSignalAtRef.current = Date.now();
      };

      recognition.onspeechstart = () => {
        if (myToken !== sessionTokenRef.current) return;
        lastLiveSignalAtRef.current = Date.now();
      };

      recognition.onend = () => {
        if (myToken !== sessionTokenRef.current) return;
        clearInterimDebounce();
        clearAuxTimers();
        isStartingRef.current = false;
        isServiceRunningRef.current = false;
        recognitionRef.current = null;
        slotStatesRef.current.clear();
        setInterimTranscript('');

        if (!isListeningRef.current) {
          setMicStatus('idle');
          return;
        }

        const err = lastSessionErrorRef.current;
        const aliveMs = sessionStartedAtRef.current > 0 ? Date.now() - sessionStartedAtRef.current : 0;
        const isNormalSilenceCycle =
          (!err || err === 'no-speech') && aliveMs >= 1600;

        if (isNormalSilenceCycle) {
          // Seamless background restart after Chrome's normal silence timeout:
          // keep status steady at 'listening' (zero green/amber flickering!).
          consecutiveErrorsRef.current = 0;
          clearRestartTimer();
          restartTimerRef.current = setTimeout(() => {
            restartTimerRef.current = null;
            if (isListeningRef.current && myToken === sessionTokenRef.current) {
              startRecognition();
            }
          }, 350);
          return;
        }

        // Rapid drop (<1.6s) or real error -> real exponential backoff + circuit breaker
        consecutiveErrorsRef.current += 1;
        const errLabel =
          err === 'network'
            ? 'Sem conexão com serviço de voz do Chrome'
            : err === 'audio-capture'
            ? 'Microfone indisponível ou em uso por outro app'
            : 'Conexão do microfone instável';

        if (consecutiveErrorsRef.current >= 5) {
          pausedForErrorRef.current = true;
          setMicStatus('error');
          setMicError(`${errLabel} — clique em reconectar`);
          return;
        }

        setMicStatus('reconnecting');
        if (consecutiveErrorsRef.current >= 2) {
          setMicError(`${errLabel} (${consecutiveErrorsRef.current}/5)`);
        }

        const backoffSteps = [900, 1800, 3200, 5000];
        const backoffMs = backoffSteps[Math.min(consecutiveErrorsRef.current - 1, backoffSteps.length - 1)];
        clearRestartTimer();
        restartTimerRef.current = setTimeout(() => {
          restartTimerRef.current = null;
          if (isListeningRef.current && myToken === sessionTokenRef.current) {
            startRecognition();
          }
        }, backoffMs);
      };

      recognition.onerror = (event: any) => {
        if (myToken !== sessionTokenRef.current) return;
        const err = event?.error || 'unknown';
        lastSessionErrorRef.current = err;

        if (err === 'no-speech') {
          return;
        }

        if (err === 'not-allowed' || err === 'service-not-allowed') {
          isListeningRef.current = false;
          isServiceRunningRef.current = false;
          isStartingRef.current = false;
          setIsListening(false);
          setMicStatus('error');
          setMicError('Permissão do microfone negada no navegador.');
          clearRestartTimer();
          clearAuxTimers();
          alert('Permissão do microfone negada ou bloqueada. Libere o microfone nas configurações do navegador.');
          return;
        }

        if (err === 'audio-capture' || err === 'network') {
          setMicStatus('reconnecting');
        }
      };

      recognition.onresult = (event: any) => {
        if (myToken !== sessionTokenRef.current) return;
        lastLiveSignalAtRef.current = Date.now();
        consecutiveErrorsRef.current = 0;

        const startIdx = typeof event.resultIndex === 'number' ? event.resultIndex : event.results.length - 1;

        for (let i = startIdx; i < event.results.length; i++) {
          const result = event.results[i];
          if (!result || result.length === 0) continue;

          const isFinal = Boolean(result.isFinal);
          const prevState = slotStatesRef.current.get(i);
          if (prevState?.finalized) continue;

          const primaryRaw = result[0]?.transcript || '';
          const primaryNorm = normalizeTranscript(primaryRaw);
          const primaryWords = primaryNorm ? primaryNorm.split(' ') : [];

          // Determine safe word offset inside this continuous slot
          const consumedWords = prevState
            ? Math.min(prevState.consumedWordCount, primaryWords.length)
            : 0;
          const primaryTailWords = primaryWords.slice(consumedWords);
          const primaryTail = primaryTailWords.join(' ').trim();

          // Show live interim text in the pill so user always knows the mic is alive
          if (!isFinal && primaryTail) {
            setInterimTranscript(primaryTail);
          } else if (isFinal) {
            setInterimTranscript('');
          }

          if (!primaryTail) {
            if (isFinal) {
              slotStatesRef.current.set(i, {
                consumedWordCount: primaryWords.length,
                lastActionKey: prevState?.lastActionKey || '',
                finalized: true,
              });
            }
            continue;
          }

          // Evaluate all alternatives (up to 5) on the unconsumed word tail and pick the highest-scoring command
          let bestMatch: ScoredMatch | null = null;
          let bestAltRank = 99;
          for (let alt = 0; alt < result.length; alt++) {
            const rawAlt = result[alt]?.transcript;
            if (!rawAlt || typeof rawAlt !== 'string') continue;

            const normAlt = normalizeTranscript(rawAlt);
            if (!normAlt) continue;

            const altWords = normAlt.split(' ');
            const safeAltOffset = Math.min(consumedWords, altWords.length);
            const altTailWords = altWords.slice(safeAltOffset);
            const altTail = altTailWords.join(' ').trim();
            if (!altTail) continue;

            const candidate = findBestCommand(altTail, altTailWords.length, handlersRef.current);
            if (!candidate) continue;

            if (!isFinal && !candidate.allowInterim) {
              continue;
            }

            if (
              !bestMatch ||
              candidate.priority > bestMatch.priority ||
              (candidate.priority === bestMatch.priority && candidate.length > bestMatch.length) ||
              (candidate.priority === bestMatch.priority &&
                candidate.length === bestMatch.length &&
                alt < bestAltRank)
            ) {
              bestMatch = candidate;
              bestAltRank = alt;
            }
          }

          if (bestMatch) {
            if (isFinal) {
              executeMatchedCommand(i, bestMatch, primaryWords.length, true);
            } else {
              // Smart stability debounce on interim:
              // - Multi-word commands settle fast (190ms)
              // - Single-word commands settle in 420ms so longer phrases like "voltar ao normal"
              //   or "proximo paragrafo" override them cleanly without waiting 2.5s for isFinal!
              const capturedMatch = bestMatch;
              const capturedSlot = i;
              const capturedWordCount = primaryWords.length;
              clearInterimDebounce();
              interimDebounceTimerRef.current = setTimeout(() => {
                interimDebounceTimerRef.current = null;
                if (myToken !== sessionTokenRef.current || !isListeningRef.current) return;
                const latestState = slotStatesRef.current.get(capturedSlot);
                if (latestState?.finalized) return;
                executeMatchedCommand(capturedSlot, capturedMatch, capturedWordCount, false);
              }, capturedMatch.settleMs);
            }
          } else if (isFinal) {
            clearInterimDebounce();
            slotStatesRef.current.set(i, {
              consumedWordCount: primaryWords.length,
              lastActionKey: prevState?.lastActionKey || '',
              finalized: true,
            });
            // Don't spam "Ouvido: ..." for long TTS narrator sentences heard by the mic
            const ttsPlaying = Boolean(handlersRef.current.context?.isTTSPlaying);
            if (primaryTail && (!ttsPlaying || primaryTailWords.length <= 5)) {
              showFeedback(primaryTail, false);
            }
          }
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (e) {
      console.warn('Voice recognition start failed, scheduling retry:', e);
      isStartingRef.current = false;
      isServiceRunningRef.current = false;
      recognitionRef.current = null;
      if (isListeningRef.current) {
        clearRestartTimer();
        restartTimerRef.current = setTimeout(() => {
          restartTimerRef.current = null;
          if (isListeningRef.current) startRecognition();
        }, 500);
      }
    }
  }, [clearAuxTimers, clearInterimDebounce, clearRestartTimer, showFeedback, teardownInstance]);

  /**
   * Cleanly recycles the SpeechRecognition pipeline (manual button or stuck start).
   */
  const recycleRecognition = useCallback(
    (delayMs = 250) => {
      if (!isListeningRef.current) return;
      sessionTokenRef.current++;
      consecutiveErrorsRef.current = 0;
      pausedForErrorRef.current = false;
      setMicError(null);
      clearRestartTimer();
      teardownInstance();
      setMicStatus('reconnecting');
      setInterimTranscript('');

      restartTimerRef.current = setTimeout(() => {
        restartTimerRef.current = null;
        if (isListeningRef.current) {
          startRecognition();
        }
      }, delayMs);
    },
    [clearRestartTimer, startRecognition, teardownInstance]
  );

  // Robustness listeners: stuck-start watchdog, visibility resume, and single-event fullscreen recovery
  useEffect(() => {
    const watchdogInterval = setInterval(() => {
      if (!isListeningRef.current || pausedForErrorRef.current || document.visibilityState !== 'visible') {
        return;
      }
      const now = Date.now();

      // 1. Genuinely stopped with no restart scheduled -> start cleanly
      if (!isServiceRunningRef.current && !isStartingRef.current && !restartTimerRef.current) {
        startRecognition();
        return;
      }

      // 2. Stuck in starting state for > 5s -> recycle once
      if (isStartingRef.current && now - startRequestedAtRef.current > 5000) {
        recycleRecognition(350);
      }
    }, 2500);

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        isListeningRef.current &&
        !pausedForErrorRef.current &&
        !isServiceRunningRef.current &&
        !isStartingRef.current &&
        !restartTimerRef.current
      ) {
        startRecognition();
      }
    };

    // Single deduplicated fullscreen listener: gracefully stop (not abort) so Chrome refreshes
    // the audio stream cleanly after TV Mode / Fullscreen transitions without throwing 'aborted'.
    const handleFullScreenChange = () => {
      if (!isListeningRef.current || pausedForErrorRef.current) return;
      const now = Date.now();
      if (now - lastFsRecycleAtRef.current < 700) return;
      lastFsRecycleAtRef.current = now;

      setTimeout(() => {
        if (!isListeningRef.current || pausedForErrorRef.current) return;
        if (recognitionRef.current && isServiceRunningRef.current) {
          try {
            // Treat this intentional graceful stop as a normal cycle (no error backoff!)
            sessionStartedAtRef.current = Date.now() - 3000;
            lastSessionErrorRef.current = null;
            recognitionRef.current.stop?.();
          } catch {}
        } else if (!isServiceRunningRef.current && !isStartingRef.current && !restartTimerRef.current) {
          startRecognition();
        }
      }, 450);
    };

    const fsEventName = 'onfullscreenchange' in document ? 'fullscreenchange' : 'webkitfullscreenchange';
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener(fsEventName, handleFullScreenChange);

    return () => {
      clearInterval(watchdogInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener(fsEventName, handleFullScreenChange);
    };
  }, [startRecognition, recycleRecognition]);

  const toggleListening = useCallback(() => {
    if (isListeningRef.current) {
      isListeningRef.current = false;
      setIsListening(false);
      setMicStatus('idle');
      setMicError(null);
      stopRecognition();
    } else {
      isListeningRef.current = true;
      pausedForErrorRef.current = false;
      consecutiveErrorsRef.current = 0;
      setMicError(null);
      setIsListening(true);
      setMicStatus('listening');
      startRecognition();
    }
  }, [startRecognition, stopRecognition]);

  useEffect(() => {
    return () => {
      isListeningRef.current = false;
      if (lastCommandTimerRef.current) {
        clearTimeout(lastCommandTimerRef.current);
      }
      stopRecognition();
    };
  }, [stopRecognition]);

  return {
    isListening,
    micStatus,
    micError,
    toggleListening,
    restartListening: () => recycleRecognition(200),
    lastCommand,
    lastFeedback,
    interimTranscript,
  };
}

// ============================================================================
// NATURAL PT-BR, POSITION-AWARE, CONTEXT-AWARE COMMAND PARSER
// Supports both infinitive ("aumentar fonte") & colloquial imperative ("aumenta a fonte")
// with optional Portuguese articles/prepositions, fast interim settle, and smart TTS filtering.
// ============================================================================
function findBestCommand(
  t: string,
  wordCount: number,
  h: VoiceCommandHandlers
): ScoredMatch | null {
  if (!t) return null;

  const ctx = h.context || {};
  const candidates: ScoredMatch[] = [];

  const addPhrases = (
    phrases: string[],
    actionKey: string,
    actionLabel: string,
    execute: () => void,
    priority = 10,
    options?: {
      allowInterim?: boolean;
      standaloneOnly?: boolean;
      allowTailDuringTTS?: boolean;
      settleMs?: number;
    }
  ) => {
    const padded = ` ${t} `;
    for (const p of phrases) {
      const isSingleWord = !p.includes(' ');
      const standaloneOnly = options?.standaloneOnly ?? isSingleWord;
      const allowInterim = options?.allowInterim ?? true;
      const settleMs = options?.settleMs ?? (isSingleWord ? 420 : 190);

      const needle = ` ${p} `;
      let searchFrom = 0;
      let idx = padded.indexOf(needle, searchFrom);
      while (idx !== -1) {
        const start = idx;
        const end = idx + p.length;
        candidates.push({
          actionKey,
          actionLabel,
          allowInterim,
          settleMs,
          standaloneOnly,
          allowTailDuringTTS: options?.allowTailDuringTTS,
          start,
          end,
          length: p.length,
          priority,
          matchedText: p,
          execute,
        });
        searchFrom = idx + 1;
        idx = padded.indexOf(needle, searchFrom);
      }
    }
  };

  const addRegex = (
    regex: RegExp,
    actionKey: string,
    actionLabel: string,
    execute: () => void,
    priority = 16,
    options?: {
      allowInterim?: boolean;
      standaloneOnly?: boolean;
      allowTailDuringTTS?: boolean;
      settleMs?: number;
    }
  ) => {
    const gRegex = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
    let m: RegExpExecArray | null;
    while ((m = gRegex.exec(t)) !== null) {
      const matchedText = m[0].trim();
      const isSingleWord = !matchedText.includes(' ');
      const standaloneOnly = options?.standaloneOnly ?? isSingleWord;
      const allowInterim = options?.allowInterim ?? true;
      const settleMs = options?.settleMs ?? (isSingleWord ? 420 : 190);
      const start = m.index;
      const end = start + m[0].length;
      candidates.push({
        actionKey,
        actionLabel,
        allowInterim,
        settleMs,
        standaloneOnly,
        allowTailDuringTTS: options?.allowTailDuringTTS,
        start,
        end,
        length: matchedText.length,
        priority,
        matchedText,
        execute,
      });
    }
  };

  // --- 1. SLEEP TIMER ---
  if (h.onSetSleepTimer) {
    addRegex(
      /\b(?:desativar?|cancelar?|desligar?|parar?|tirar?|remover?)\s+(?:o\s+)?temporizador\b/,
      'sleep-off',
      'Temporizador desativado',
      () => h.onSetSleepTimer?.(null),
      22
    );
    const timerMatch = t.match(
      /(?:temporizador|dormir|sono|desligar?\s+em|pausar?\s+em|parar?\s+em)\s+(?:de\s+|em\s+|para\s+|por\s+)?(.+?)(?:\s+minutos?|\s+min)?$/
    );
    if (timerMatch) {
      const mins = parseSpokenPortugueseNumber(timerMatch[1]);
      if (mins && mins >= 1 && mins <= 240) {
        candidates.push({
          actionKey: `sleep-${mins}`,
          actionLabel: `Temporizador: ${mins} min`,
          allowInterim: false,
          settleMs: 350,
          standaloneOnly: false,
          start: timerMatch.index || 0,
          end: t.length,
          length: timerMatch[0].length,
          priority: 26,
          matchedText: timerMatch[0],
          execute: () => h.onSetSleepTimer?.(mins),
        });
      }
    }
  }

  // --- 2. JUMP TO SPECIFIC PAGE / CHAPTER ---
  const pageJumpMatch = t.match(
    /(?:ir\s+para|va\s+para|vai\s+(?:para|pra)|pular?\s+(?:para|pra)|pule\s+(?:para|pra)|acessar?|abrir?|mostrar?|colocar?\s+na|bota[r]?\s+na)?\s*(?:a\s+|o\s+|na\s+|no\s+)?(?:pagina|capitulo)\s+(?:numero\s+)?([a-z0-9\s]+)$/
  );
  if (pageJumpMatch) {
    const pageNum = parseSpokenPortugueseNumber(pageJumpMatch[1]);
    if (pageNum && pageNum > 0) {
      candidates.push({
        actionKey: `goto-${pageNum}`,
        actionLabel: `Ir para pág. ${pageNum}`,
        allowInterim: false,
        settleMs: 350,
        standaloneOnly: false,
        start: pageJumpMatch.index || 0,
        end: t.length,
        length: pageJumpMatch[0].length,
        priority: 26,
        matchedText: pageJumpMatch[0].trim(),
        execute: () => h.onGoToPage(pageNum),
      });
    }
  }

  // --- 3. TV / PROJECTION MODE (Infinitive + Imperative, exit ALWAYS beats enter when overlapping) ---
  if (h.onExitTVMode) {
    addRegex(
      /\b(?:sair?|sai|saia|desativar?|desligar?|fechar?|tirar?|cancelar?|encerrar?|finalizar?|remover?)\s+(?:do\s+|da\s+|de\s+|o\s+|a\s+)?(?:modo\s+)?(?:tv|projecao|cinema)\b/,
      'tv-exit',
      'Sair do Modo TV',
      () => h.onExitTVMode?.(),
      36
    );
    addRegex(
      /\b(?:voltar?\s+(?:ao|pro|pra|para\s+o)\s+(?:modo\s+)?normal|modo\s+normal|leitura\s+normal|tela\s+normal|sair?\s+do\s+modo|fechar?\s+(?:o\s+)?modo|desativar?\s+(?:o\s+)?modo)\b/,
      'tv-exit',
      'Sair do Modo TV',
      () => h.onExitTVMode?.(),
      32
    );
  }
  if (h.onEnterTVMode) {
    addRegex(
      /\b(?:(?:entrar?|ativar?|ligar?|abrir?|abre|colocar?|botar?|poe|por|jogar?|exibir?|ir|vai)\s+(?:no\s+|na\s+|em\s+|o\s+|a\s+|pro\s+|pra\s+|para\s+o\s+)?)?(?:modo\s+tv|modo\s+projecao|modo\s+cinema|projetar?\s+na\s+tv|projecao\s+na\s+tv|tela\s+da\s+tv|(?:ativar?|ligar?|colocar?|botar?|jogar?)\s+(?:na\s+|a\s+)?tv|ativar?\s+projecao)\b/,
      'tv-enter',
      'Ativar Modo TV',
      () => h.onEnterTVMode?.(),
      24
    );
  }

  // --- 4. FULLSCREEN & SCREEN FIT ---
  addRegex(
    /\b(?:sair?|sai|saia|desativar?|desligar?|fechar?|tirar?|cancelar?|encerrar?)\s+(?:da\s+|de\s+|do\s+|a\s+|o\s+)?(?:modo\s+)?(?:tela\s+cheia|tela\s+inteira|fullscreen)\b/,
    'fs-exit',
    'Sair de tela cheia',
    () => h.onExitFullScreen(),
    35
  );
  addPhrases(
    ['janela normal', 'minimizar tela', 'minimiza a tela', 'restaurar janela', 'diminuir tela', 'diminui a tela'],
    'fs-exit',
    'Sair de tela cheia',
    () => h.onExitFullScreen(),
    26
  );
  addRegex(
    /\b(?:(?:entrar?|ativar?|abrir?|abre|colocar?|botar?)\s+(?:em\s+|na\s+|no\s+|a\s+|o\s+)?)?(?:modo\s+)?(?:tela\s+cheia|tela\s+inteira|fullscreen|maximizar?\s+(?:a\s+)?tela|ocupar?\s+(?:a\s+)?tela)\b/,
    'fs-enter',
    'Tela cheia',
    () => h.onFullScreen(),
    22
  );
  addRegex(
    /\b(?:ajustar?\s+(?:a\s+)?tela|ajuste\s+de\s+tela|tamanho\s+normal|resetar?\s+(?:o\s+)?zoom|caber\s+na\s+tela|enquadrar?)\b/,
    'fit-screen',
    'Ajustar à tela',
    () => h.onFitScreen(),
    18
  );

  // --- 4.5 CONTEXT-AWARE GENERIC EXIT ("sair" / "fechar" when in TV Mode, Fullscreen, or Modal) ---
  if (h.onContextExit && (ctx.isTVMode || ctx.isFullScreen || ctx.isModalOpen)) {
    const label = ctx.isModalOpen
      ? 'Fechar janela'
      : ctx.isTVMode
      ? 'Sair do Modo TV'
      : 'Sair de tela cheia';
    addPhrases(
      ['sair', 'sai', 'saia', 'fechar', 'fecha', 'normal'],
      'context-exit',
      label,
      () => h.onContextExit?.(),
      28,
      { allowInterim: true, standaloneOnly: true, allowTailDuringTTS: true, settleMs: 400 }
    );
  }

  // --- 5. READING THEMES ---
  if (h.onSetTheme) {
    addRegex(
      /\b(?:(?:ativar?|colocar?|botar?|mudar?\s+(?:para|pra|pro)?|ir\s+(?:para|pra|pro))\s+(?:o\s+|no\s+)?)?(?:modo|tema|leitura|cor)\s+sepia\b/,
      'theme-sepia',
      'Tema Sépia',
      () => h.onSetTheme?.('sepia'),
      20
    );
    addPhrases(['sepia'], 'theme-sepia', 'Tema Sépia', () => h.onSetTheme?.('sepia'), 16);

    addRegex(
      /\b(?:(?:ativar?|colocar?|botar?|mudar?\s+(?:para|pra|pro)?|ir\s+(?:para|pra|pro))\s+(?:o\s+|no\s+)?)?(?:modo|tema)\s+(?:escuro|dark|noturno)\b/,
      'theme-dark',
      'Tema Escuro',
      () => h.onSetTheme?.('dark'),
      20
    );
    addPhrases(['escuro', 'dark'], 'theme-dark', 'Tema Escuro', () => h.onSetTheme?.('dark'), 15);

    addRegex(
      /\b(?:(?:ativar?|colocar?|botar?|mudar?\s+(?:para|pra|pro)?|ir\s+(?:para|pra|pro))\s+(?:o\s+|no\s+)?)?(?:modo|tema)\s+(?:clean|claro|branco|papel)\b/,
      'theme-clean',
      'Tema Claro',
      () => h.onSetTheme?.('clean'),
      20
    );
  }

  // --- 6. EPUB BACKGROUND REMOVAL ---
  if (h.onToggleRemoveBackground) {
    addRegex(
      /\b(?:remover?|limpar?|tirar?|desativar?)\s+(?:a\s+cor\s+de\s+|a\s+cor\s+do\s+|o\s+)?fundo\b|\bsem\s+fundo\b/,
      'bg-remove',
      'Remover fundo',
      () => h.onToggleRemoveBackground?.(true),
      20
    );
    addRegex(
      /\b(?:restaurar?|colocar?|botar?|mostrar?|voltar?)\s+(?:a\s+cor\s+de\s+|o\s+)?fundo\b|\bcom\s+fundo\b/,
      'bg-restore',
      'Restaurar fundo',
      () => h.onToggleRemoveBackground?.(false),
      20
    );
  }

  // --- 7. BOOKMARKS ---
  if (h.onRemoveBookmark) {
    addRegex(
      /\b(?:remover?|excluir?|apagar?|tirar?)\s+(?:o\s+|esse\s+|este\s+)?marcador\b|\bdesmarcar?(?:\s+(?:a\s+|essa\s+|esta\s+)?pagina)?\b/,
      'bm-remove',
      'Remover marcador',
      () => h.onRemoveBookmark?.(),
      21
    );
  }
  if (h.onNextBookmark) {
    addRegex(
      /\b(?:proximo|avancar?|seguir?|ir\s+(?:para|pro)\s+proximo)\s+marcador\b/,
      'bm-next',
      'Próximo marcador',
      () => h.onNextBookmark?.(),
      21
    );
  }
  if (h.onPrevBookmark) {
    addRegex(
      /\b(?:marcador\s+anterior|(?:voltar?|recuar?)\s+(?:o\s+|pro\s+)?marcador)\b/,
      'bm-prev',
      'Marcador anterior',
      () => h.onPrevBookmark?.(),
      21
    );
  }
  if (h.onCloseBookmarks) {
    addRegex(
      /\b(?:fechar?|ocultar?|esconder?|sair?\s+dos?)\s+(?:os\s+)?marcadores\b/,
      'bm-close',
      'Fechar marcadores',
      () => h.onCloseBookmarks?.(),
      21
    );
  }
  if (h.onOpenBookmarks) {
    addRegex(
      /\b(?:(?:abrir?|abre|ver|mostrar?|exibir?|listar?)\s+(?:os\s+|meus\s+)?marcadores|meus\s+marcadores|painel\s+de\s+marcadores)\b/,
      'bm-open',
      'Abrir marcadores',
      () => h.onOpenBookmarks?.(),
      19
    );
    addPhrases(['marcadores'], 'bm-open', 'Abrir marcadores', () => h.onOpenBookmarks?.(), 15);
  }
  if (h.onToggleBookmark) {
    addRegex(
      /\b(?:(?:salvar?|adicionar?|criar?)\s+(?:um\s+|o\s+)?marcador|(?:marcar?|salvar?)\s+(?:a\s+|essa\s+|esta\s+)?pagina|novo\s+marcador)\b/,
      'bm-toggle',
      'Marcar página',
      () => h.onToggleBookmark?.(),
      19
    );
    addPhrases(['marcar', 'marca'], 'bm-toggle', 'Marcar página', () => h.onToggleBookmark?.(), 14);
  }

  // --- 8. HISTORY & UNIFIED SETTINGS ---
  if (h.onCloseHistory) {
    addRegex(
      /\b(?:fechar?|ocultar?|esconder?|sair?\s+do)\s+(?:o\s+)?historico\b/,
      'hist-close',
      'Fechar histórico',
      () => h.onCloseHistory?.(),
      21
    );
  }
  if (h.onOpenHistory) {
    addRegex(
      /\b(?:(?:abrir?|abre|ver|mostrar?|exibir?)\s+(?:o\s+)?historico|meus\s+livros|livros\s+recentes|historico\s+de\s+leitura)\b/,
      'hist-open',
      'Abrir histórico',
      () => h.onOpenHistory?.(),
      19
    );
    addPhrases(['historico'], 'hist-open', 'Abrir histórico', () => h.onOpenHistory?.(), 15);
  }
  if (h.onCloseSettings || h.onCloseTTSSettings) {
    addRegex(
      /\b(?:fechar?|ocultar?|esconder?|sair?\s+das?)\s+(?:as\s+|os\s+)?(?:configuracoes|ajustes|voz|vozes|configuracoes\s+de\s+voz)\b/,
      'settings-close',
      'Fechar configurações',
      () => (h.onCloseSettings || h.onCloseTTSSettings)?.(),
      22
    );
  }
  if (h.onOpenTTSSettings) {
    addRegex(
      /\b(?:(?:configurar?|ajustar?|mudar?|trocar?|abrir?|abre)\s+(?:a\s+|o\s+|as\s+)?(?:voz|vozes|tom|tom\s+da\s+voz)|(?:opcoes|configuracoes)\s+de\s+voz|voz\s+do\s+narrador)\b/,
      'voice-settings-open',
      'Configurações de voz',
      () => h.onOpenTTSSettings?.(),
      21
    );
  }
  if (h.onOpenSettings) {
    addRegex(
      /\b(?:(?:abrir?|abre|mostrar?)\s+(?:as\s+|os\s+)?(?:configuracoes|ajustes)|menu\s+de\s+configuracoes)\b/,
      'settings-open',
      'Abrir configurações',
      () => h.onOpenSettings?.(),
      19
    );
    addPhrases(['configuracoes', 'ajustes'], 'settings-open', 'Abrir configurações', () => h.onOpenSettings?.(), 15);
  }

  // --- 9. BAR COLLAPSE / EXPAND ---
  if (h.onCollapseFooter) {
    addRegex(
      /\b(?:recolher?|contrair?|minimizar?|ocultar?|esconder?|fechar?|abaixar?|baixar?)\s+(?:a\s+|o\s+|os\s+)?(?:barra|player|rodape|controles)\b/,
      'bar-collapse',
      'Recolher barra',
      () => h.onCollapseFooter?.(),
      21
    );
  }
  if (h.onExpandFooter) {
    addRegex(
      /\b(?:expandir?|mostrar?|exibir?|abrir?|abre|revelar?|subir?|sobe)\s+(?:a\s+|o\s+|os\s+)?(?:barra|player|rodape|controles)\b/,
      'bar-expand',
      'Mostrar barra',
      () => h.onExpandFooter?.(),
      21
    );
  }
  if (h.onImmersiveMode) {
    addPhrases(
      ['modo imersivo', 'alternar barra', 'ocultar barras', 'mostrar barras'],
      'bar-toggle',
      'Alternar barra',
      () => h.onImmersiveMode?.(),
      18
    );
  }

  // --- 10. FONT SIZE & ZOOM (Unified: Aumentar/Diminuir Zoom ou Fonte, Ctrl+/Ctrl-) ---
  if (h.onIncreaseFontSize) {
    addRegex(
      /\b(?:(?:aumentar?|ampliar?|subir?|sobe|mais)\s+(?:a\s+|o\s+)?(?:fonte|letra|texto)|(?:letra|fonte|texto)\s+(?:maior|grande))\b/,
      'font-up',
      'Aumentar fonte / zoom (Ctrl+)',
      () => h.onIncreaseFontSize?.(),
      20
    );
  }
  if (h.onDecreaseFontSize) {
    addRegex(
      /\b(?:(?:diminuir?|reduzir?|abaixar?|baixar?|menos)\s+(?:a\s+|o\s+)?(?:fonte|letra|texto)|(?:letra|fonte|texto)\s+(?:menor|pequena|pequeno))\b/,
      'font-down',
      'Diminuir fonte / zoom (Ctrl-)',
      () => h.onDecreaseFontSize?.(),
      20
    );
  }
  addRegex(
    /\b(?:(?:aumentar?|dar?|subir?|sobe|mais)\s+(?:o\s+)?zoom|zoom\s+in|(?:control|ctrl)\s+mais)\b/,
    'zoom-in',
    'Aumentar zoom / fonte (Ctrl+)',
    () => h.onZoomIn(),
    20
  );
  addPhrases(['aproximar', 'aproxima', 'ampliar', 'amplia'], 'zoom-in', 'Aumentar zoom / fonte (Ctrl+)', () => h.onZoomIn(), 15);
  addRegex(
    /\b(?:(?:diminuir?|reduzir?|tirar?|abaixar?|baixar?|menos)\s+(?:o\s+)?zoom|zoom\s+out|(?:control|ctrl)\s+menos)\b/,
    'zoom-out',
    'Diminuir zoom / fonte (Ctrl-)',
    () => h.onZoomOut(),
    20
  );
  addPhrases(['afastar', 'afasta'], 'zoom-out', 'Diminuir zoom / fonte (Ctrl-)', () => h.onZoomOut(), 15);

  // --- 11. SPEED CONTROLS ---
  addRegex(
    /\b(?:(?:aumentar?|subir?|sobe|acelerar?)\s+(?:a\s+|o\s+)?(?:velocidade|ritmo|leitura)|(?:falar?|ler|leitura)?\s*mais\s+rapid[oa])\b/,
    'speed-up',
    'Mais rápido',
    () => h.onIncreaseSpeed(),
    21
  );
  addPhrases(['acelerar', 'acelera', 'agilizar'], 'speed-up', 'Mais rápido', () => h.onIncreaseSpeed(), 16);
  addRegex(
    /\b(?:(?:diminuir?|reduzir?|abaixar?|baixar?|desacelerar?)\s+(?:a\s+|o\s+)?(?:velocidade|ritmo|leitura)|(?:falar?|ler|leitura)?\s*mais\s+(?:devagar|lent[oa]))\b/,
    'speed-down',
    'Mais devagar',
    () => h.onDecreaseSpeed(),
    21
  );
  addPhrases(['desacelerar', 'desacelera'], 'speed-down', 'Mais devagar', () => h.onDecreaseSpeed(), 16);

  // --- 12. PARAGRAPH NAVIGATION ---
  if (h.onNextParagraph) {
    addRegex(
      /\b(?:(?:avancar?|seguir?|pular?|passar?|mudar?|ir\s+(?:para|pro))\s+(?:o\s+|de\s+|pro\s+)?(?:proximo\s+)?paragrafo|proximo\s+paragrafo|outro\s+paragrafo|paragrafo\s+seguinte)\b/,
      'para-next',
      'Próximo parágrafo',
      () => h.onNextParagraph?.(),
      26
    );
  }
  if (h.onPrevParagraph) {
    addRegex(
      /\b(?:(?:voltar?|recuar?|retornar?|repetir?|reler|releia)\s+(?:o\s+|um\s+|pro\s+)?paragrafo|paragrafo\s+anterior)\b/,
      'para-prev',
      'Parágrafo anterior',
      () => h.onPrevParagraph?.(),
      26
    );
  }

  // --- 13. PLAYBACK CONTROLS ---
  addRegex(
    /\b(?:(?:parar?|pare|encerrar?|cancelar?|resetar?|zerar?)\s+(?:a\s+)?leitura|stop\s+reading|parar?\s+tudo)\b/,
    'tts-stop',
    'Parar leitura',
    () => h.onStop(),
    24
  );
  addRegex(
    /\b(?:(?:pausar?|pause|dar?\s+(?:uma\s+)?pausa|interromper?)\s+(?:a\s+)?leitura|dar?\s+(?:uma\s+)?pausa|pode\s+pausar?)\b/,
    'tts-pause',
    'Pausar',
    () => h.onPause(),
    22
  );
  // Critical pause words work even at the tail of an utterance while TTS is speaking!
  addPhrases(
    ['pausar', 'pausa', 'pause', 'parar', 'pare', 'stop', 'silencio', 'silenciar'],
    'tts-pause',
    'Pausar',
    () => h.onPause(),
    18,
    { allowInterim: true, standaloneOnly: true, allowTailDuringTTS: true, settleMs: 360 }
  );
  addRegex(
    /\b(?:(?:continuar?|iniciar?|retomar?|comecar?|voltar?)\s+(?:a\s+)?(?:leitura|ler|lendo)|(?:ler|leia|le)\s+(?:pra|para)\s+mim|pode\s+(?:ler|continuar))\b/,
    'tts-resume',
    'Ler / Continuar',
    () => h.onResume(),
    20
  );
  addPhrases(
    ['ler', 'leia', 'continuar', 'continua', 'tocar', 'toca', 'reproduzir', 'iniciar', 'inicia', 'retomar', 'retoma', 'prosseguir', 'comecar', 'comeca', 'play'],
    'tts-resume',
    'Ler / Continuar',
    () => h.onResume(),
    15
  );

  // --- 14. PAGE / CHAPTER NAVIGATION ---
  addRegex(
    /\b(?:(?:avancar?|virar?|passar?|mudar?|pular?|ir\s+(?:para|pra))\s+(?:a\s+|de\s+|uma\s+)?(?:proxima\s+)?(?:pagina|capitulo)|proxima\s+pagina|pagina\s+seguinte|proximo\s+capitulo|(?:ir|vai)\s+(?:para|pra)\s+frente)\b/,
    'page-next',
    'Próxima página',
    () => h.onNextPage(),
    22
  );
  addPhrases(
    ['proxima', 'proximo', 'avancar', 'avanca'],
    'page-next',
    'Próxima página',
    () => h.onNextPage(),
    14
  );
  addRegex(
    /\b(?:(?:voltar?|recuar?|retornar?)\s+(?:a\s+|uma\s+|de\s+)?(?:pagina|capitulo)|pagina\s+anterior|capitulo\s+anterior)\b/,
    'page-prev',
    'Página anterior',
    () => h.onPrevPage(),
    22
  );
  addPhrases(
    ['anterior', 'voltar', 'volta', 'retornar', 'recuar'],
    'page-prev',
    'Página anterior',
    () => h.onPrevPage(),
    14
  );

  if (candidates.length === 0) return null;

  const ttsPlaying = Boolean(ctx.isTTSPlaying);
  const valid = candidates.filter((c) => {
    if (!c.standaloneOnly) return true;
    // When TTS is reading aloud, allow critical tail commands (pausar, sair, etc.) at the very end
    if (ttsPlaying && c.allowTailDuringTTS && c.end >= t.length - 1) {
      return true;
    }
    // Otherwise allow short standalone utterances (up to 3 words when idle, 2 when TTS playing)
    return wordCount <= (ttsPlaying ? 2 : 3);
  });

  if (valid.length === 0) return null;

  // Pick the LATEST command spoken in the transcript;
  // when two commands end at the same position (e.g. "sair do modo tv" vs "modo tv"),
  // prefer the LONGER (more specific) phrase, then higher priority.
  valid.sort((a, b) => {
    if (b.end !== a.end) return b.end - a.end;
    if (b.length !== a.length) return b.length - a.length;
    return b.priority - a.priority;
  });

  return valid[0];
}
