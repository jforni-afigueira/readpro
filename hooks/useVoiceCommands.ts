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
  /** If true, only matches when the unconsumed utterance is short/standalone (<= 2 words) */
  standaloneOnly: boolean;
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
 * - corrects common Chrome PT-BR ASR slips for TV & fullscreen ("t v", "teve", "mudo tv", "moto tv", "full screen")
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
      recognition.maxAlternatives = 3;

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

          // Evaluate up to 3 alternatives on the unconsumed word tail
          let bestMatch: ScoredMatch | null = null;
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

            // Single-word / standalone commands NEVER fire on interim and NEVER fire inside long narration!
            if (candidate.standaloneOnly && (!isFinal || altTailWords.length > 2)) {
              continue;
            }
            if (!isFinal && !candidate.allowInterim) {
              continue;
            }

            bestMatch = candidate;
            break;
          }

          if (bestMatch) {
            if (isFinal) {
              executeMatchedCommand(i, bestMatch, primaryWords.length, true);
            } else {
              // Brief 230ms stability debounce on interim so multi-word prefixes like
              // "modo tv" inside "sair do modo tv" NEVER fire prematurely!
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
              }, 230);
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
// POSITION-AWARE, OVERLAP-SAFE, CONTEXT-AWARE COMMAND PARSER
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
    options?: { allowInterim?: boolean; standaloneOnly?: boolean }
  ) => {
    const padded = ` ${t} `;
    for (const p of phrases) {
      const isSingleWord = !p.includes(' ');
      const standaloneOnly = options?.standaloneOnly ?? isSingleWord;
      const allowInterim = options?.allowInterim ?? !standaloneOnly;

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
          standaloneOnly,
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
    priority = 15,
    options?: { allowInterim?: boolean; standaloneOnly?: boolean }
  ) => {
    const gRegex = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
    let m: RegExpExecArray | null;
    while ((m = gRegex.exec(t)) !== null) {
      const matchedText = m[0].trim();
      const isSingleWord = !matchedText.includes(' ');
      const standaloneOnly = options?.standaloneOnly ?? isSingleWord;
      const allowInterim = options?.allowInterim ?? !standaloneOnly;
      const start = m.index;
      const end = start + m[0].length;
      candidates.push({
        actionKey,
        actionLabel,
        allowInterim,
        standaloneOnly,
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
    addPhrases(
      ['desativar temporizador', 'cancelar temporizador', 'desligar temporizador', 'parar temporizador'],
      'sleep-off',
      'Temporizador desativado',
      () => h.onSetSleepTimer?.(null),
      20
    );
    const timerMatch = t.match(
      /(?:temporizador|dormir|sono|desligar em|pausar em)\s+(?:de\s+|em\s+|para\s+)?(.+?)(?:\s+minutos?|\s+min)?$/
    );
    if (timerMatch) {
      const mins = parseSpokenPortugueseNumber(timerMatch[1]);
      if (mins && mins >= 1 && mins <= 240) {
        candidates.push({
          actionKey: `sleep-${mins}`,
          actionLabel: `Temporizador: ${mins} min`,
          allowInterim: false,
          standaloneOnly: false,
          start: timerMatch.index || 0,
          end: t.length,
          length: timerMatch[0].length,
          priority: 25,
          matchedText: timerMatch[0],
          execute: () => h.onSetSleepTimer?.(mins),
        });
      }
    }
  }

  // --- 2. JUMP TO SPECIFIC PAGE / CHAPTER ---
  const pageJumpMatch = t.match(
    /(?:ir para|va para|vai para|pular para|pule para|acessar|abrir|mostrar)?\s*(?:a\s+|o\s+)?(?:pagina|capitulo)\s+([a-z0-9\s]+)$/
  );
  if (pageJumpMatch) {
    const pageNum = parseSpokenPortugueseNumber(pageJumpMatch[1]);
    if (pageNum && pageNum > 0) {
      candidates.push({
        actionKey: `goto-${pageNum}`,
        actionLabel: `Ir para pág. ${pageNum}`,
        allowInterim: false,
        standaloneOnly: false,
        start: pageJumpMatch.index || 0,
        end: t.length,
        length: pageJumpMatch[0].length,
        priority: 25,
        matchedText: pageJumpMatch[0].trim(),
        execute: () => h.onGoToPage(pageNum),
      });
    }
  }

  // --- 3. TV / PROJECTION MODE (Self-contained regexes, exit ALWAYS beats enter when overlapping) ---
  if (h.onExitTVMode) {
    addRegex(
      /\b(?:sair|sai|saia|desativar|desativa|desligar|desliga|fechar|fecha|tirar|tira|cancelar|cancela|encerrar|encerra|finalizar|remover)\s+(?:do\s+|da\s+|de\s+|o\s+|a\s+)?(?:modo\s+)?(?:tv|projecao|cinema)\b/,
      'tv-exit',
      'Sair do Modo TV',
      () => h.onExitTVMode?.(),
      35
    );
    addPhrases(
      [
        'modo normal',
        'leitura normal',
        'tela normal',
        'voltar ao normal',
        'voltar pro normal',
        'voltar para o normal',
        'voltar ao modo normal',
        'voltar para o modo normal',
        'sair do modo',
        'fechar modo',
        'desativar modo',
      ],
      'tv-exit',
      'Sair do Modo TV',
      () => h.onExitTVMode?.(),
      30
    );
  }
  if (h.onEnterTVMode) {
    addRegex(
      /\b(?:entrar\s+(?:no\s+|na\s+)?|ativar\s+(?:o\s+|a\s+)?|ligar\s+(?:o\s+|a\s+)?|abrir\s+(?:o\s+|a\s+)?|colocar\s+(?:no\s+|na\s+|em\s+)?|jogar\s+(?:na\s+|no\s+)?|exibir\s+(?:na\s+|no\s+)?)?(?:modo\s+tv|modo\s+projecao|modo\s+cinema|projetar\s+na\s+tv|projecao\s+na\s+tv|tela\s+da\s+tv|ativar\s+tv|ligar\s+tv|ativar\s+projecao)\b/,
      'tv-enter',
      'Ativar Modo TV',
      () => h.onEnterTVMode?.(),
      24
    );
  }

  // --- 4. FULLSCREEN & SCREEN FIT ---
  addRegex(
    /\b(?:sair|sai|saia|desativar|desativa|desligar|desliga|fechar|fecha|tirar|tira|cancelar|encerrar)\s+(?:da\s+|de\s+|do\s+|a\s+|o\s+)?(?:modo\s+)?(?:tela\s+cheia|tela\s+inteira|fullscreen)\b/,
    'fs-exit',
    'Sair de tela cheia',
    () => h.onExitFullScreen(),
    34
  );
  addPhrases(
    ['janela normal', 'minimizar tela', 'restaurar janela', 'diminuir tela'],
    'fs-exit',
    'Sair de tela cheia',
    () => h.onExitFullScreen(),
    26
  );
  addRegex(
    /\b(?:entrar\s+(?:em\s+|na\s+|no\s+)?|ativar\s+(?:a\s+|o\s+)?|abrir\s+(?:em\s+)?|colocar\s+(?:em\s+|na\s+)?)?(?:modo\s+)?(?:tela\s+cheia|tela\s+inteira|fullscreen|maximizar\s+tela|ocupar\s+tela)\b/,
    'fs-enter',
    'Tela cheia',
    () => h.onFullScreen(),
    22
  );
  addPhrases(
    ['ajustar tela', 'ajustar a tela', 'ajuste de tela', 'tamanho normal', 'resetar zoom', 'caber na tela', 'enquadrar'],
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
      ['sair', 'sai', 'saia', 'fechar', 'normal'],
      'context-exit',
      label,
      () => h.onContextExit?.(),
      28,
      { allowInterim: false, standaloneOnly: true }
    );
  }

  // --- 5. READING THEMES ---
  if (h.onSetTheme) {
    addPhrases(
      ['modo sepia', 'tema sepia', 'ativar sepia', 'leitura sepia', 'cor sepia', 'sepia'],
      'theme-sepia',
      'Tema Sépia',
      () => h.onSetTheme?.('sepia'),
      18
    );
    addPhrases(
      ['modo escuro', 'tema escuro', 'modo dark', 'tema dark', 'ativar dark', 'modo noturno', 'tema noturno', 'ativar modo escuro', 'escuro'],
      'theme-dark',
      'Tema Escuro',
      () => h.onSetTheme?.('dark'),
      18
    );
    addPhrases(
      ['modo clean', 'tema clean', 'modo claro', 'tema claro', 'modo branco', 'tema branco', 'ativar claro', 'modo papel', 'tema papel'],
      'theme-clean',
      'Tema Claro',
      () => h.onSetTheme?.('clean'),
      18
    );
  }

  // --- 6. EPUB BACKGROUND REMOVAL ---
  if (h.onToggleRemoveBackground) {
    addPhrases(
      ['remover fundo', 'limpar fundo', 'sem fundo', 'tirar fundo', 'remover cor de fundo', 'tirar cor de fundo'],
      'bg-remove',
      'Remover fundo',
      () => h.onToggleRemoveBackground?.(true),
      20
    );
    addPhrases(
      ['restaurar fundo', 'colocar fundo', 'mostrar fundo', 'com fundo', 'voltar fundo'],
      'bg-restore',
      'Restaurar fundo',
      () => h.onToggleRemoveBackground?.(false),
      20
    );
  }

  // --- 7. BOOKMARKS ---
  if (h.onRemoveBookmark) {
    addPhrases(
      ['remover marcador', 'excluir marcador', 'apagar marcador', 'desmarcar pagina', 'desmarcar'],
      'bm-remove',
      'Remover marcador',
      () => h.onRemoveBookmark?.(),
      20
    );
  }
  if (h.onNextBookmark) {
    addPhrases(
      ['proximo marcador', 'avancar marcador', 'seguir marcador'],
      'bm-next',
      'Próximo marcador',
      () => h.onNextBookmark?.(),
      20
    );
  }
  if (h.onPrevBookmark) {
    addPhrases(
      ['marcador anterior', 'voltar marcador', 'recuar marcador'],
      'bm-prev',
      'Marcador anterior',
      () => h.onPrevBookmark?.(),
      20
    );
  }
  if (h.onCloseBookmarks) {
    addPhrases(
      ['fechar marcadores', 'ocultar marcadores', 'esconder marcadores', 'sair dos marcadores'],
      'bm-close',
      'Fechar marcadores',
      () => h.onCloseBookmarks?.(),
      20
    );
  }
  if (h.onOpenBookmarks) {
    addPhrases(
      ['abrir marcadores', 'ver marcadores', 'mostrar marcadores', 'meus marcadores', 'listar marcadores', 'painel de marcadores', 'exibir marcadores', 'marcadores'],
      'bm-open',
      'Abrir marcadores',
      () => h.onOpenBookmarks?.(),
      16
    );
  }
  if (h.onToggleBookmark) {
    addPhrases(
      ['salvar marcador', 'adicionar marcador', 'criar marcador', 'marcar pagina', 'marcar esta pagina', 'novo marcador', 'salvar esta pagina', 'marcar'],
      'bm-toggle',
      'Marcar página',
      () => h.onToggleBookmark?.(),
      16
    );
  }

  // --- 8. HISTORY & UNIFIED SETTINGS ---
  if (h.onCloseHistory) {
    addPhrases(
      ['fechar historico', 'ocultar historico', 'esconder historico'],
      'hist-close',
      'Fechar histórico',
      () => h.onCloseHistory?.(),
      20
    );
  }
  if (h.onOpenHistory) {
    addPhrases(
      ['abrir historico', 'ver historico', 'mostrar historico', 'meus livros', 'livros recentes', 'historico de leitura', 'historico'],
      'hist-open',
      'Abrir histórico',
      () => h.onOpenHistory?.(),
      16
    );
  }
  if (h.onCloseSettings || h.onCloseTTSSettings) {
    addPhrases(
      ['fechar configuracoes', 'fechar ajustes', 'fechar voz', 'fechar vozes', 'fechar configuracoes de voz', 'ocultar voz'],
      'settings-close',
      'Fechar configurações',
      () => (h.onCloseSettings || h.onCloseTTSSettings)?.(),
      20
    );
  }
  if (h.onOpenTTSSettings) {
    addPhrases(
      ['configurar voz', 'ajustar tom', 'mudar voz', 'trocar voz', 'abrir voz', 'opcoes de voz', 'configuracoes de voz', 'ajustar voz', 'tom da voz', 'voz do narrador'],
      'voice-settings-open',
      'Configurações de voz',
      () => h.onOpenTTSSettings?.(),
      20
    );
  }
  if (h.onOpenSettings) {
    addPhrases(
      ['abrir configuracoes', 'configuracoes', 'abrir ajustes', 'ajustes', 'menu de configuracoes'],
      'settings-open',
      'Abrir configurações',
      () => h.onOpenSettings?.(),
      16
    );
  }

  // --- 9. BAR COLLAPSE / EXPAND ---
  if (h.onCollapseFooter) {
    addPhrases(
      [
        'recolher barra', 'contrair barra', 'minimizar barra', 'ocultar barra', 'esconder barra', 'fechar barra',
        'recolher player', 'contrair player', 'minimizar player', 'ocultar player', 'esconder player',
        'recolher rodape', 'contrair rodape', 'ocultar rodape', 'esconder rodape',
        'recolher controles', 'esconder controles', 'ocultar controles',
      ],
      'bar-collapse',
      'Recolher barra',
      () => h.onCollapseFooter?.(),
      20
    );
  }
  if (h.onExpandFooter) {
    addPhrases(
      [
        'expandir barra', 'mostrar barra', 'exibir barra', 'abrir barra', 'revelar barra',
        'expandir player', 'mostrar player', 'exibir player', 'revelar player',
        'expandir rodape', 'mostrar rodape', 'exibir rodape',
        'mostrar controles', 'exibir controles',
      ],
      'bar-expand',
      'Mostrar barra',
      () => h.onExpandFooter?.(),
      20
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

  // --- 10. FONT SIZE & ZOOM ---
  if (h.onIncreaseFontSize) {
    addPhrases(
      ['aumentar fonte', 'letra maior', 'fonte maior', 'aumentar texto', 'texto maior', 'aumentar letra', 'letra grande'],
      'font-up',
      'Aumentar fonte',
      () => h.onIncreaseFontSize?.(),
      18
    );
  }
  if (h.onDecreaseFontSize) {
    addPhrases(
      ['diminuir fonte', 'letra menor', 'fonte menor', 'diminuir texto', 'texto menor', 'diminuir letra', 'letra pequena'],
      'font-down',
      'Diminuir fonte',
      () => h.onDecreaseFontSize?.(),
      18
    );
  }
  addPhrases(
    ['aumentar zoom', 'mais zoom', 'aproximar', 'ampliar', 'zoom in', 'dar zoom'],
    'zoom-in',
    'Aumentar zoom',
    () => h.onZoomIn(),
    16
  );
  addPhrases(
    ['diminuir zoom', 'menos zoom', 'afastar', 'reduzir zoom', 'zoom out', 'tirar zoom'],
    'zoom-out',
    'Diminuir zoom',
    () => h.onZoomOut(),
    16
  );

  // --- 11. SPEED CONTROLS ---
  addPhrases(
    ['aumentar velocidade', 'mais rapido', 'acelerar', 'agilizar', 'aumentar ritmo', 'falar mais rapido', 'fala mais rapido', 'leitura mais rapida'],
    'speed-up',
    'Mais rápido',
    () => h.onIncreaseSpeed(),
    18
  );
  addPhrases(
    ['diminuir velocidade', 'mais devagar', 'desacelerar', 'reduzir ritmo', 'reduzir velocidade', 'falar mais devagar', 'fala mais devagar', 'mais lento'],
    'speed-down',
    'Mais devagar',
    () => h.onDecreaseSpeed(),
    18
  );

  // --- 12. PARAGRAPH NAVIGATION ---
  if (h.onNextParagraph) {
    addPhrases(
      ['proximo paragrafo', 'avancar paragrafo', 'seguir paragrafo', 'pular paragrafo', 'outro paragrafo', 'paragrafo seguinte', 'ir para proximo paragrafo'],
      'para-next',
      'Próximo parágrafo',
      () => h.onNextParagraph?.(),
      24
    );
  }
  if (h.onPrevParagraph) {
    addPhrases(
      ['paragrafo anterior', 'voltar paragrafo', 'recuar paragrafo', 'retornar paragrafo', 'repetir paragrafo', 'releia o paragrafo', 'reler paragrafo'],
      'para-prev',
      'Parágrafo anterior',
      () => h.onPrevParagraph?.(),
      24
    );
  }

  // --- 13. PLAYBACK CONTROLS ---
  addPhrases(
    ['parar leitura', 'encerrar leitura', 'cancelar leitura', 'stop reading', 'parar tudo', 'resetar leitura', 'zerar leitura'],
    'tts-stop',
    'Parar leitura',
    () => h.onStop(),
    22
  );
  addPhrases(
    ['pausar leitura', 'dar pausa', 'pausar', 'pausa', 'parar', 'interromper', 'silenciar', 'silencio', 'pause', 'stop'],
    'tts-pause',
    'Pausar',
    () => h.onPause(),
    15
  );
  addPhrases(
    ['continuar leitura', 'iniciar leitura', 'retomar leitura', 'comecar a ler', 'volta a ler', 'voltar a ler', 'ler', 'leia', 'continuar', 'tocar', 'reproduzir', 'iniciar', 'retomar', 'prosseguir', 'comecar', 'play'],
    'tts-resume',
    'Ler / Continuar',
    () => h.onResume(),
    14
  );

  // --- 14. PAGE / CHAPTER NAVIGATION ---
  addPhrases(
    ['proxima pagina', 'avancar pagina', 'pagina seguinte', 'virar pagina', 'virar a pagina', 'passar pagina', 'passa a pagina', 'proximo capitulo', 'avancar capitulo', 'ir para frente', 'vai pra frente', 'proxima', 'proximo', 'avancar'],
    'page-next',
    'Próxima página',
    () => h.onNextPage(),
    14
  );
  addPhrases(
    ['pagina anterior', 'voltar pagina', 'voltar a pagina', 'volta a pagina', 'recuar pagina', 'capitulo anterior', 'voltar capitulo', 'anterior', 'voltar', 'retornar', 'recuar'],
    'page-prev',
    'Página anterior',
    () => h.onPrevPage(),
    14
  );

  if (candidates.length === 0) return null;

  // Filter out standalone-only single-word matches when the utterance has > 2 words
  const valid = candidates.filter((c) => !c.standaloneOnly || wordCount <= 2);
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
