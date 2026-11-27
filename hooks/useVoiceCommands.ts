import { useState, useEffect, useRef, useCallback } from 'react';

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
  start: number;
  end: number;
  length: number;
  priority: number;
  matchedText: string;
  execute: () => void;
}

/**
 * Normalizes Brazilian Portuguese speech transcripts:
 * - lowercases
 * - removes accents/diacritics
 * - strips punctuation
 * - normalizes common PT-BR speech variants ("t v", "teve", "televisao" -> "tv"; "full screen" -> "fullscreen")
 */
function normalizeTranscript(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,!?;:"'()\[\]{}-]/g, ' ')
    .replace(/\bt\s+v\b/g, 'tv')
    .replace(/\bteve\b/g, 'tv')
    .replace(/\btelevisao\b/g, 'tv')
    .replace(/\btelevisor\b/g, 'tv')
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
  const [lastCommand, setLastCommand] = useState<string | null>(null);
  const [lastFeedback, setLastFeedback] = useState<VoiceFeedback | null>(null);

  const lastCommandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const recognitionRef = useRef<any>(null);
  const isListeningRef = useRef(false);
  const isServiceRunningRef = useRef(false);
  const handlersRef = useRef(handlers);
  const sessionTokenRef = useRef(0);

  // Per-slot consumed character offset so consecutive overlapping commands in the same
  // continuous recognition slot (e.g. "modo tv ... sair do modo tv") are NEVER ignored!
  const consumedOffsetsRef = useRef<Map<number, number>>(new Map());
  const lastActionRef = useRef<{ key: string; time: number }>({ key: '', time: 0 });
  const consecutiveErrorsRef = useRef<number>(0);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  const showFeedback = useCallback((transcript: string, matched: boolean, actionLabel?: string) => {
    if (lastCommandTimerRef.current) {
      clearTimeout(lastCommandTimerRef.current);
    }
    setLastCommand(actionLabel ? `${transcript} → ${actionLabel}` : transcript);
    setLastFeedback({ transcript, matched, actionLabel });
    lastCommandTimerRef.current = setTimeout(() => {
      setLastCommand(null);
      setLastFeedback(null);
    }, matched ? 2400 : 1800);
  }, []);

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const stopRecognition = useCallback(() => {
    sessionTokenRef.current++;
    clearRestartTimer();
    isServiceRunningRef.current = false;
    consumedOffsetsRef.current.clear();

    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onstart = null;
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
  }, [clearRestartTimer]);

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
    if (isServiceRunningRef.current && recognitionRef.current) return;

    clearRestartTimer();
    const myToken = ++sessionTokenRef.current;

    if (recognitionRef.current) {
      const prev = recognitionRef.current;
      recognitionRef.current = null;
      prev.onstart = null;
      prev.onend = null;
      prev.onerror = null;
      prev.onresult = null;
      try {
        prev.abort?.();
      } catch {}
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = 'pt-BR';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 3;

      consumedOffsetsRef.current.clear();

      recognition.onstart = () => {
        if (myToken !== sessionTokenRef.current) return;
        isServiceRunningRef.current = true;
        consecutiveErrorsRef.current = 0;
        setMicStatus('listening');
      };

      recognition.onend = () => {
        if (myToken !== sessionTokenRef.current) return;
        isServiceRunningRef.current = false;
        recognitionRef.current = null;
        consumedOffsetsRef.current.clear();

        if (isListeningRef.current) {
          setMicStatus('reconnecting');
          const backoffMs = Math.min(220 + consecutiveErrorsRef.current * 350, 2000);
          clearRestartTimer();
          restartTimerRef.current = setTimeout(() => {
            restartTimerRef.current = null;
            if (isListeningRef.current && myToken === sessionTokenRef.current) {
              startRecognition();
            }
          }, backoffMs);
        } else {
          setMicStatus('idle');
        }
      };

      recognition.onerror = (event: any) => {
        if (myToken !== sessionTokenRef.current) return;
        const err = event?.error;

        if (err === 'no-speech' || err === 'aborted') {
          return;
        }

        consecutiveErrorsRef.current += 1;

        if (err === 'not-allowed' || err === 'service-not-allowed') {
          isListeningRef.current = false;
          isServiceRunningRef.current = false;
          setIsListening(false);
          setMicStatus('error');
          clearRestartTimer();
          alert('Permissão do microfone negada ou bloqueada. Libere o microfone nas configurações do navegador.');
          return;
        }

        if (err === 'audio-capture') {
          setMicStatus('error');
        }
      };

      recognition.onresult = (event: any) => {
        if (myToken !== sessionTokenRef.current) return;

        const startIdx = typeof event.resultIndex === 'number' ? event.resultIndex : event.results.length - 1;

        for (let i = startIdx; i < event.results.length; i++) {
          const result = event.results[i];
          if (!result || result.length === 0) continue;

          const isFinal = Boolean(result.isFinal);
          const prevConsumed = consumedOffsetsRef.current.get(i) || 0;

          // Evaluate up to 3 alternatives, slicing ONLY the unconsumed tail of this utterance slot
          let bestMatch: ScoredMatch | null = null;
          let matchedTailLen = 0;

          for (let alt = 0; alt < result.length; alt++) {
            const rawAlt = result[alt]?.transcript;
            if (!rawAlt || typeof rawAlt !== 'string') continue;

            const normalizedFull = normalizeTranscript(rawAlt);
            if (!normalizedFull) continue;

            // If recognition revised the text shorter than prevConsumed, reset offset safely
            const safeOffset = prevConsumed <= normalizedFull.length ? prevConsumed : 0;
            const unconsumedTail = normalizedFull.slice(safeOffset).trim();
            if (!unconsumedTail) continue;

            const candidate = findBestCommand(unconsumedTail, handlersRef.current);
            if (candidate && (isFinal || candidate.allowInterim)) {
              bestMatch = candidate;
              matchedTailLen = normalizedFull.length;
              break;
            }
          }

          if (bestMatch) {
            const now = Date.now();
            const isSameRecent =
              lastActionRef.current.key === bestMatch.actionKey &&
              now - lastActionRef.current.time < 1100;
            const isTooRapidAny = now - lastActionRef.current.time < 220;

            if (!isSameRecent && !isTooRapidAny) {
              consumedOffsetsRef.current.set(i, matchedTailLen);
              lastActionRef.current = { key: bestMatch.actionKey, time: now };
              bestMatch.execute();
              showFeedback(bestMatch.matchedText, true, bestMatch.actionLabel);
            }
          } else if (isFinal) {
            const primaryNorm = normalizeTranscript(result[0]?.transcript || '');
            const safeOffset = prevConsumed <= primaryNorm.length ? prevConsumed : 0;
            const tail = primaryNorm.slice(safeOffset).trim();
            consumedOffsetsRef.current.set(i, primaryNorm.length);
            if (tail) {
              showFeedback(tail, false);
            }
          }
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (e) {
      console.warn('Voice recognition start failed, scheduling retry:', e);
      isServiceRunningRef.current = false;
      recognitionRef.current = null;
      if (isListeningRef.current) {
        clearRestartTimer();
        restartTimerRef.current = setTimeout(() => {
          restartTimerRef.current = null;
          if (isListeningRef.current) startRecognition();
        }, 600);
      }
    }
  }, [clearRestartTimer, showFeedback]);

  // Robustness listeners: watchdog, visibility change, and NON-DESTRUCTIVE fullscreen check
  useEffect(() => {
    const watchdogInterval = setInterval(() => {
      if (
        isListeningRef.current &&
        !isServiceRunningRef.current &&
        !restartTimerRef.current &&
        document.visibilityState === 'visible'
      ) {
        startRecognition();
      }
    }, 1800);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isListeningRef.current && !isServiceRunningRef.current) {
        clearRestartTimer();
        restartTimerRef.current = setTimeout(() => {
          restartTimerRef.current = null;
          if (isListeningRef.current && !isServiceRunningRef.current) {
            startRecognition();
          }
        }, 300);
      }
    };

    // IMPORTANT: Never forcefully kill an active mic on fullscreenchange!
    // Only revive it if the browser itself dropped the mic during the fullscreen transition.
    const handleFullScreenChange = () => {
      if (isListeningRef.current) {
        clearRestartTimer();
        restartTimerRef.current = setTimeout(() => {
          restartTimerRef.current = null;
          if (isListeningRef.current && !isServiceRunningRef.current) {
            startRecognition();
          }
        }, 450);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('fullscreenchange', handleFullScreenChange);

    return () => {
      clearInterval(watchdogInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('fullscreenchange', handleFullScreenChange);
    };
  }, [startRecognition, clearRestartTimer]);

  const toggleListening = useCallback(() => {
    if (isListeningRef.current) {
      isListeningRef.current = false;
      setIsListening(false);
      setMicStatus('idle');
      stopRecognition();
    } else {
      isListeningRef.current = true;
      setIsListening(true);
      setMicStatus('reconnecting');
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
    toggleListening,
    lastCommand,
    lastFeedback,
  };
}

// ============================================================================
// POSITION-AWARE, OVERLAP-SAFE COMMAND PARSER
// Collects ALL matching commands in the unconsumed text and picks the MOST RECENT
// (latest end position) and MOST SPECIFIC (longest phrase, e.g. "sair do modo tv"
// always beats "modo tv" covering the same ending!).
// ============================================================================
function findBestCommand(t: string, h: VoiceCommandHandlers): ScoredMatch | null {
  if (!t) return null;

  const candidates: ScoredMatch[] = [];

  const addPhrases = (
    phrases: string[],
    actionKey: string,
    actionLabel: string,
    execute: () => void,
    priority = 10,
    allowInterim = true
  ) => {
    const padded = ` ${t} `;
    for (const p of phrases) {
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
    allowInterim = true
  ) => {
    const gRegex = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
    let m: RegExpExecArray | null;
    while ((m = gRegex.exec(t)) !== null) {
      const matchedText = m[0].trim();
      const start = m.index;
      const end = start + m[0].length;
      candidates.push({
        actionKey,
        actionLabel,
        allowInterim,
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
    const timerMatch = t.match(/(?:temporizador|dormir|sono|desligar em|pausar em)\s+(?:de\s+|em\s+|para\s+)?(.+?)(?:\s+minutos?|\s+min)?$/);
    if (timerMatch) {
      const mins = parseSpokenPortugueseNumber(timerMatch[1]);
      if (mins && mins >= 1 && mins <= 240) {
        candidates.push({
          actionKey: `sleep-${mins}`,
          actionLabel: `Temporizador: ${mins} min`,
          allowInterim: false,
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
        start: pageJumpMatch.index || 0,
        end: t.length,
        length: pageJumpMatch[0].length,
        priority: 25,
        matchedText: pageJumpMatch[0].trim(),
        execute: () => h.onGoToPage(pageNum),
      });
    }
  }

  // --- 3. TV / PROJECTION MODE (Self-contained regexes, zero cross-contamination) ---
  if (h.onExitTVMode) {
    addRegex(
      /\b(?:sair|sai|saia|desativar|desativa|desligar|desliga|fechar|fecha|tirar|tira|cancelar|cancela|encerrar|encerra|finalizar|remover)\s+(?:do\s+|da\s+|o\s+|a\s+)?(?:modo\s+)?(?:tv|projecao|cinema)\b/,
      'tv-exit',
      'Sair do Modo TV',
      () => h.onExitTVMode?.(),
      30
    );
    addPhrases(
      ['modo normal', 'leitura normal', 'voltar ao normal', 'sair do modo'],
      'tv-exit',
      'Sair do Modo TV',
      () => h.onExitTVMode?.(),
      22
    );
  }
  if (h.onEnterTVMode) {
    addRegex(
      /\b(?:entrar\s+(?:no\s+)?|ativar\s+(?:o\s+)?|ligar\s+(?:o\s+)?|abrir\s+(?:o\s+)?|colocar\s+(?:no\s+|na\s+)?|jogar\s+(?:na\s+)?|exibir\s+(?:na\s+)?)?(?:modo\s+tv|modo\s+projecao|modo\s+cinema|projetar\s+na\s+tv|projecao\s+na\s+tv|tela\s+da\s+tv|ativar\s+tv|ligar\s+tv|ativar\s+projecao|projetar)\b/,
      'tv-enter',
      'Ativar Modo TV',
      () => h.onEnterTVMode?.(),
      24
    );
  }

  // --- 4. FULLSCREEN & SCREEN FIT (Self-contained regexes, exit always outranks enter when overlapping) ---
  addRegex(
    /\b(?:sair|sai|saia|desativar|desativa|fechar|fecha|tirar|tira|cancelar|encerrar)\s+(?:da\s+|de\s+|do\s+|a\s+)?(?:modo\s+)?(?:tela\s+cheia|tela\s+inteira|fullscreen|tela)\b/,
    'fs-exit',
    'Sair de tela cheia',
    () => h.onExitFullScreen(),
    28
  );
  addPhrases(
    ['janela normal', 'minimizar tela', 'restaurar janela'],
    'fs-exit',
    'Sair de tela cheia',
    () => h.onExitFullScreen(),
    22
  );
  addRegex(
    /\b(?:entrar\s+(?:em\s+|na\s+)?|ativar\s+(?:a\s+|o\s+)?|abrir\s+(?:em\s+)?|colocar\s+(?:em\s+)?)?(?:modo\s+)?(?:tela\s+cheia|tela\s+inteira|fullscreen|maximizar\s+tela|ocupar\s+tela)\b/,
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
    ['pausar leitura', 'pausar', 'pausa', 'dar pausa', 'parar', 'interromper', 'silenciar', 'silencio', 'pause', 'stop', 'espera', 'aguarda'],
    'tts-pause',
    'Pausar',
    () => h.onPause(),
    14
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
    ['proxima pagina', 'avancar pagina', 'pagina seguinte', 'virar pagina', 'virar a pagina', 'passar pagina', 'passa a pagina', 'proximo capitulo', 'avancar capitulo', 'ir para frente', 'vai pra frente', 'proxima', 'proximo', 'avancar', 'seguir'],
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

  // Sort to pick the LATEST command spoken in the transcript;
  // when two commands end at the same position (e.g. "sair do modo tv" vs "modo tv"),
  // prefer the LONGER (more specific) phrase, then higher priority.
  candidates.sort((a, b) => {
    if (b.end !== a.end) return b.end - a.end;
    if (b.length !== a.length) return b.length - a.length;
    return b.priority - a.priority;
  });

  return candidates[0];
}
