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

interface MatchResult {
  actionKey: string;
  actionLabel: string;
  allowInterim: boolean;
  execute: () => void;
}

/**
 * Normalizes Brazilian Portuguese speech transcripts:
 * - lowercases
 * - removes accents/diacritics (e.g., "próxima" -> "proxima", "página" -> "pagina")
 * - strips punctuation and collapses extra whitespace
 */
function normalizeTranscript(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,!?;:"'()\[\]{}-]/g, ' ')
    // Normalize common PT-BR speech variants of "TV" ("t v", "teve", "televisao", "televisor")
    .replace(/\bt\s+v\b/g, 'tv')
    .replace(/\bteve\b/g, 'tv')
    .replace(/\btelevisao\b/g, 'tv')
    .replace(/\btelevisor\b/g, 'tv')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Converts common spoken Portuguese numbers (1..999) to digits so commands like
 * "pagina vinte e cinco" or "capitulo tres" work reliably.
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

/**
 * Word-boundary phrase matcher: prevents false substring collisions
 * (e.g. "esc" matching "escuro", or "ler" matching "acelerar").
 */
function hasPhrase(normalizedText: string, phrases: string[]): boolean {
  const padded = ` ${normalizedText} `;
  return phrases.some(p => padded.includes(` ${p} `));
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

  // Smart deduplication: prevents firing the same interim+final utterance twice
  // while still allowing rapid consecutive distinct commands (e.g. "proxima" then "ler")
  const consumedResultIndexRef = useRef<number>(-1);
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
    consumedResultIndexRef.current = -1;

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

      consumedResultIndexRef.current = -1;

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
        consumedResultIndexRef.current = -1;

        if (isListeningRef.current) {
          setMicStatus('reconnecting');
          const backoffMs = Math.min(250 + consecutiveErrorsRef.current * 350, 2200);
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

          // If this utterance slot already triggered a command during interim, skip its final duplicate
          if (i <= consumedResultIndexRef.current) {
            continue;
          }

          const isFinal = Boolean(result.isFinal);

          // Test all returned recognition alternatives (up to 3) so minor mishearings still work
          let matched: MatchResult | null = null;
          let matchedRawText = '';

          for (let alt = 0; alt < result.length; alt++) {
            const rawAlt = result[alt]?.transcript;
            if (!rawAlt || typeof rawAlt !== 'string') continue;
            const candidate = matchCommand(rawAlt, handlersRef.current);
            if (candidate) {
              // Only fire interim matches for unambiguous commands (not numbered jumps like "pagina 1" before "125")
              if (isFinal || candidate.allowInterim) {
                matched = candidate;
                matchedRawText = rawAlt.trim();
                break;
              }
            }
          }

          if (matched) {
            const now = Date.now();
            const isSameRecent =
              lastActionRef.current.key === matched.actionKey &&
              now - lastActionRef.current.time < 1300;
            const isTooRapidAny = now - lastActionRef.current.time < 420;

            if (!isSameRecent && !isTooRapidAny) {
              consumedResultIndexRef.current = i;
              lastActionRef.current = { key: matched.actionKey, time: now };
              matched.execute();
              showFeedback(matchedRawText, true, matched.actionLabel);
              break;
            }
          } else if (isFinal) {
            const primaryRaw = (result[0]?.transcript || '').trim();
            if (primaryRaw) {
              showFeedback(primaryRaw, false);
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
        }, 650);
      }
    }
  }, [clearRestartTimer, showFeedback]);

  // Robustness listeners: watchdog, visibility change, fullscreen transitions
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
    }, 2000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isListeningRef.current) {
        stopRecognition();
        restartTimerRef.current = setTimeout(() => {
          restartTimerRef.current = null;
          if (isListeningRef.current) startRecognition();
        }, 350);
      }
    };

    const handleFullScreenChange = () => {
      if (isListeningRef.current) {
        stopRecognition();
        restartTimerRef.current = setTimeout(() => {
          restartTimerRef.current = null;
          if (isListeningRef.current) startRecognition();
        }, 550);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('fullscreenchange', handleFullScreenChange);

    return () => {
      clearInterval(watchdogInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('fullscreenchange', handleFullScreenChange);
    };
  }, [startRecognition, stopRecognition]);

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
// HIGH-PRECISION COMMAND MATCHER (Accent-free, Word-Boundary Safe, PT-BR Aware)
// ============================================================================
function matchCommand(rawTranscript: string, h: VoiceCommandHandlers): MatchResult | null {
  const t = normalizeTranscript(rawTranscript);
  if (!t) return null;

  const has = (phrases: string[]) => hasPhrase(t, phrases);

  // --- 1. SLEEP TIMER (Final only so full number is captured) ---
  if (h.onSetSleepTimer) {
    if (has(['desativar temporizador', 'cancelar temporizador', 'desligar temporizador', 'parar temporizador'])) {
      return {
        actionKey: 'sleep-off',
        actionLabel: 'Temporizador desativado',
        allowInterim: true,
        execute: () => h.onSetSleepTimer?.(null),
      };
    }
    const timerMatch = t.match(/(?:temporizador|dormir|sono|desligar em|pausar em)\s+(?:de\s+|em\s+|para\s+)?(.+?)(?:\s+minutos?|\s+min)?$/);
    if (timerMatch) {
      const mins = parseSpokenPortugueseNumber(timerMatch[1]);
      if (mins && mins >= 1 && mins <= 240) {
        return {
          actionKey: `sleep-${mins}`,
          actionLabel: `Temporizador: ${mins} min`,
          allowInterim: false,
          execute: () => h.onSetSleepTimer?.(mins),
        };
      }
    }
  }

  // --- 2. JUMP TO SPECIFIC PAGE / CHAPTER (Final only so "pagina 125" isn't cut at "1") ---
  const pageJumpMatch = t.match(
    /(?:ir para|va para|vai para|pular para|pule para|acessar|abrir|mostrar)?\s*(?:a\s+|o\s+)?(?:pagina|capitulo)\s+(.+)$/
  );
  if (pageJumpMatch) {
    const pageNum = parseSpokenPortugueseNumber(pageJumpMatch[1]);
    if (pageNum && pageNum > 0) {
      return {
        actionKey: `goto-${pageNum}`,
        actionLabel: `Ir para pág. ${pageNum}`,
        allowInterim: false,
        execute: () => h.onGoToPage(pageNum),
      };
    }
  }

  // --- 3. TV / PROJECTION MODE (Must precede generic Screen Modes) ---
  // Intent-based detection so phrases like "sair modo tv", "tirar o modo tv", "desligar tv",
  // "encerrar projecao", "voltar ao normal" ALWAYS exit instead of accidentally matching "modo tv"!
  const mentionsTV = has(['tv', 'projecao', 'projetar', 'cinema']);
  const hasExitIntent = has([
    'sair', 'sai', 'saia', 'desativar', 'desativa', 'desligar', 'desliga',
    'fechar', 'fecha', 'tirar', 'tira', 'cancelar', 'cancela', 'encerrar',
    'encerra', 'parar', 'finalizar', 'remover', 'normal',
  ]);

  if (
    h.onExitTVMode &&
    ((mentionsTV && hasExitIntent) ||
      has(['modo normal', 'leitura normal', 'voltar ao normal', 'sair do modo']))
  ) {
    return {
      actionKey: 'tv-exit',
      actionLabel: 'Sair do Modo TV',
      allowInterim: true,
      execute: () => h.onExitTVMode?.(),
    };
  }
  if (
    h.onEnterTVMode &&
    !hasExitIntent &&
    has([
      'modo tv', 'ativar tv', 'ativar modo tv', 'ligar tv', 'ligar modo tv',
      'abrir modo tv', 'entrar no modo tv', 'entrar modo tv', 'colocar na tv',
      'jogar na tv', 'exibir na tv', 'tela da tv', 'modo projecao',
      'ativar projecao', 'modo cinema', 'projetar na tv', 'projetar', 'projecao na tv',
    ])
  ) {
    return {
      actionKey: 'tv-enter',
      actionLabel: 'Ativar Modo TV',
      allowInterim: true,
      execute: () => h.onEnterTVMode?.(),
    };
  }

  // --- 4. READING THEMES (Must precede Screen Modes so "escuro" never conflicts!) ---
  if (h.onSetTheme) {
    if (has(['modo sepia', 'tema sepia', 'ativar sepia', 'leitura sepia', 'cor sepia', 'sepia'])) {
      return {
        actionKey: 'theme-sepia',
        actionLabel: 'Tema Sépia',
        allowInterim: true,
        execute: () => h.onSetTheme?.('sepia'),
      };
    }
    if (has(['modo escuro', 'tema escuro', 'modo dark', 'tema dark', 'ativar dark', 'modo noturno', 'tema noturno', 'ativar modo escuro', 'escuro'])) {
      return {
        actionKey: 'theme-dark',
        actionLabel: 'Tema Escuro',
        allowInterim: true,
        execute: () => h.onSetTheme?.('dark'),
      };
    }
    if (has(['modo clean', 'tema clean', 'modo claro', 'tema claro', 'modo branco', 'tema branco', 'ativar claro', 'modo papel', 'tema papel'])) {
      return {
        actionKey: 'theme-clean',
        actionLabel: 'Tema Claro',
        allowInterim: true,
        execute: () => h.onSetTheme?.('clean'),
      };
    }
  }

  // --- 5. EPUB BACKGROUND REMOVAL ---
  if (h.onToggleRemoveBackground) {
    if (has(['remover fundo', 'limpar fundo', 'sem fundo', 'tirar fundo', 'remover cor de fundo', 'tirar cor de fundo'])) {
      return {
        actionKey: 'bg-remove',
        actionLabel: 'Remover fundo',
        allowInterim: true,
        execute: () => h.onToggleRemoveBackground?.(true),
      };
    }
    if (has(['restaurar fundo', 'colocar fundo', 'mostrar fundo', 'com fundo', 'voltar fundo'])) {
      return {
        actionKey: 'bg-restore',
        actionLabel: 'Restaurar fundo',
        allowInterim: true,
        execute: () => h.onToggleRemoveBackground?.(false),
      };
    }
  }

  // --- 6. BOOKMARKS ---
  if (h.onRemoveBookmark && has(['remover marcador', 'excluir marcador', 'apagar marcador', 'desmarcar pagina', 'desmarcar'])) {
    return {
      actionKey: 'bm-remove',
      actionLabel: 'Remover marcador',
      allowInterim: true,
      execute: () => h.onRemoveBookmark?.(),
    };
  }
  if (h.onNextBookmark && has(['proximo marcador', 'avancar marcador', 'seguir marcador'])) {
    return {
      actionKey: 'bm-next',
      actionLabel: 'Próximo marcador',
      allowInterim: true,
      execute: () => h.onNextBookmark?.(),
    };
  }
  if (h.onPrevBookmark && has(['marcador anterior', 'voltar marcador', 'recuar marcador'])) {
    return {
      actionKey: 'bm-prev',
      actionLabel: 'Marcador anterior',
      allowInterim: true,
      execute: () => h.onPrevBookmark?.(),
    };
  }
  if (h.onCloseBookmarks && has(['fechar marcadores', 'ocultar marcadores', 'esconder marcadores', 'sair dos marcadores'])) {
    return {
      actionKey: 'bm-close',
      actionLabel: 'Fechar marcadores',
      allowInterim: true,
      execute: () => h.onCloseBookmarks?.(),
    };
  }
  if (h.onOpenBookmarks && has(['abrir marcadores', 'ver marcadores', 'mostrar marcadores', 'meus marcadores', 'listar marcadores', 'painel de marcadores', 'exibir marcadores', 'marcadores'])) {
    return {
      actionKey: 'bm-open',
      actionLabel: 'Abrir marcadores',
      allowInterim: true,
      execute: () => h.onOpenBookmarks?.(),
    };
  }
  if (h.onToggleBookmark && has(['salvar marcador', 'adicionar marcador', 'criar marcador', 'marcar pagina', 'marcar esta pagina', 'novo marcador', 'salvar esta pagina', 'marcar'])) {
    return {
      actionKey: 'bm-toggle',
      actionLabel: 'Marcar página',
      allowInterim: true,
      execute: () => h.onToggleBookmark?.(),
    };
  }

  // --- 7. HISTORY & UNIFIED SETTINGS ---
  if (h.onCloseHistory && has(['fechar historico', 'ocultar historico', 'esconder historico'])) {
    return {
      actionKey: 'hist-close',
      actionLabel: 'Fechar histórico',
      allowInterim: true,
      execute: () => h.onCloseHistory?.(),
    };
  }
  if (h.onOpenHistory && has(['abrir historico', 'ver historico', 'mostrar historico', 'meus livros', 'livros recentes', 'historico de leitura', 'historico'])) {
    return {
      actionKey: 'hist-open',
      actionLabel: 'Abrir histórico',
      allowInterim: true,
      execute: () => h.onOpenHistory?.(),
    };
  }
  if ((h.onCloseSettings || h.onCloseTTSSettings) && has(['fechar configuracoes', 'fechar ajustes', 'fechar voz', 'fechar vozes', 'fechar configuracoes de voz', 'ocultar voz'])) {
    return {
      actionKey: 'settings-close',
      actionLabel: 'Fechar configurações',
      allowInterim: true,
      execute: () => (h.onCloseSettings || h.onCloseTTSSettings)?.(),
    };
  }
  if (h.onOpenTTSSettings && has(['configurar voz', 'ajustar tom', 'mudar voz', 'trocar voz', 'abrir voz', 'opcoes de voz', 'configuracoes de voz', 'ajustar voz', 'tom da voz', 'voz do narrador'])) {
    return {
      actionKey: 'voice-settings-open',
      actionLabel: 'Configurações de voz',
      allowInterim: true,
      execute: () => h.onOpenTTSSettings?.(),
    };
  }
  if (h.onOpenSettings && has(['abrir configuracoes', 'configuracoes', 'abrir ajustes', 'ajustes', 'menu de configuracoes'])) {
    return {
      actionKey: 'settings-open',
      actionLabel: 'Abrir configurações',
      allowInterim: true,
      execute: () => h.onOpenSettings?.(),
    };
  }

  // --- 8. BAR COLLAPSE / EXPAND ---
  if (
    h.onCollapseFooter &&
    has([
      'recolher barra', 'contrair barra', 'minimizar barra', 'ocultar barra', 'esconder barra', 'fechar barra',
      'recolher player', 'contrair player', 'minimizar player', 'ocultar player', 'esconder player',
      'recolher rodape', 'contrair rodape', 'ocultar rodape', 'esconder rodape',
      'recolher controles', 'esconder controles', 'ocultar controles',
    ])
  ) {
    return {
      actionKey: 'bar-collapse',
      actionLabel: 'Recolher barra',
      allowInterim: true,
      execute: () => h.onCollapseFooter?.(),
    };
  }
  if (
    h.onExpandFooter &&
    has([
      'expandir barra', 'mostrar barra', 'exibir barra', 'abrir barra', 'revelar barra',
      'expandir player', 'mostrar player', 'exibir player', 'revelar player',
      'expandir rodape', 'mostrar rodape', 'exibir rodape',
      'mostrar controles', 'exibir controles',
    ])
  ) {
    return {
      actionKey: 'bar-expand',
      actionLabel: 'Mostrar barra',
      allowInterim: true,
      execute: () => h.onExpandFooter?.(),
    };
  }
  if (h.onImmersiveMode && has(['modo imersivo', 'alternar barra', 'ocultar barras', 'mostrar barras'])) {
    return {
      actionKey: 'bar-toggle',
      actionLabel: 'Alternar barra',
      allowInterim: true,
      execute: () => h.onImmersiveMode?.(),
    };
  }

  // --- 9. SCREEN MODES (Word-boundary safe: NO bare "esc" substring!) ---
  if (has(['sair da tela cheia', 'sair de tela cheia', 'sair da tela', 'fechar tela cheia', 'janela normal', 'voltar ao normal', 'desativar tela cheia'])) {
    return {
      actionKey: 'fs-exit',
      actionLabel: 'Sair de tela cheia',
      allowInterim: true,
      execute: () => h.onExitFullScreen(),
    };
  }
  if (has(['tela cheia', 'modo tela cheia', 'ativar tela cheia', 'tela inteira', 'maximizar tela', 'ocupar tela'])) {
    return {
      actionKey: 'fs-enter',
      actionLabel: 'Tela cheia',
      allowInterim: true,
      execute: () => h.onFullScreen(),
    };
  }
  if (has(['ajustar tela', 'ajustar a tela', 'ajuste de tela', 'tamanho normal', 'resetar zoom', 'caber na tela', 'enquadrar'])) {
    return {
      actionKey: 'fit-screen',
      actionLabel: 'Ajustar à tela',
      allowInterim: true,
      execute: () => h.onFitScreen(),
    };
  }

  // --- 10. FONT SIZE & ZOOM ---
  if (h.onIncreaseFontSize && has(['aumentar fonte', 'letra maior', 'fonte maior', 'aumentar texto', 'texto maior', 'aumentar letra', 'letra grande'])) {
    return {
      actionKey: 'font-up',
      actionLabel: 'Aumentar fonte',
      allowInterim: true,
      execute: () => h.onIncreaseFontSize?.(),
    };
  }
  if (h.onDecreaseFontSize && has(['diminuir fonte', 'letra menor', 'fonte menor', 'diminuir texto', 'texto menor', 'diminuir letra', 'letra pequena'])) {
    return {
      actionKey: 'font-down',
      actionLabel: 'Diminuir fonte',
      allowInterim: true,
      execute: () => h.onDecreaseFontSize?.(),
    };
  }
  if (has(['aumentar zoom', 'mais zoom', 'aproximar', 'ampliar', 'zoom in', 'dar zoom'])) {
    return {
      actionKey: 'zoom-in',
      actionLabel: 'Aumentar zoom',
      allowInterim: true,
      execute: () => h.onZoomIn(),
    };
  }
  if (has(['diminuir zoom', 'menos zoom', 'afastar', 'reduzir zoom', 'zoom out', 'tirar zoom'])) {
    return {
      actionKey: 'zoom-out',
      actionLabel: 'Diminuir zoom',
      allowInterim: true,
      execute: () => h.onZoomOut(),
    };
  }

  // --- 11. SPEED CONTROLS ---
  if (has(['aumentar velocidade', 'mais rapido', 'acelerar', 'agilizar', 'aumentar ritmo', 'falar mais rapido', 'fala mais rapido', 'leitura mais rapida'])) {
    return {
      actionKey: 'speed-up',
      actionLabel: 'Mais rápido',
      allowInterim: true,
      execute: () => h.onIncreaseSpeed(),
    };
  }
  if (has(['diminuir velocidade', 'mais devagar', 'desacelerar', 'reduzir ritmo', 'reduzir velocidade', 'falar mais devagar', 'fala mais devagar', 'mais lento'])) {
    return {
      actionKey: 'speed-down',
      actionLabel: 'Mais devagar',
      allowInterim: true,
      execute: () => h.onDecreaseSpeed(),
    };
  }

  // --- 12. PARAGRAPH NAVIGATION (Strictly before generic Next/Prev Page!) ---
  if (
    h.onNextParagraph &&
    has([
      'proximo paragrafo', 'avancar paragrafo', 'seguir paragrafo', 'pular paragrafo',
      'outro paragrafo', 'paragrafo seguinte', 'ir para proximo paragrafo',
    ])
  ) {
    return {
      actionKey: 'para-next',
      actionLabel: 'Próximo parágrafo',
      allowInterim: true,
      execute: () => h.onNextParagraph?.(),
    };
  }
  if (
    h.onPrevParagraph &&
    has([
      'paragrafo anterior', 'voltar paragrafo', 'recuar paragrafo', 'retornar paragrafo',
      'repetir paragrafo', 'releia o paragrafo', 'reler paragrafo',
    ])
  ) {
    return {
      actionKey: 'para-prev',
      actionLabel: 'Parágrafo anterior',
      allowInterim: true,
      execute: () => h.onPrevParagraph?.(),
    };
  }

  // --- 13. PLAYBACK CONTROLS (High Priority & Instant Interim Response) ---
  if (has(['parar leitura', 'encerrar leitura', 'cancelar leitura', 'stop reading', 'parar tudo', 'resetar leitura', 'zerar leitura'])) {
    return {
      actionKey: 'tts-stop',
      actionLabel: 'Parar leitura',
      allowInterim: true,
      execute: () => h.onStop(),
    };
  }
  if (has(['pausar', 'pausa', 'dar pausa', 'pausar leitura', 'parar', 'interromper', 'silenciar', 'silencio', 'pause', 'stop', 'espera', 'aguarda'])) {
    return {
      actionKey: 'tts-pause',
      actionLabel: 'Pausar',
      allowInterim: true,
      execute: () => h.onPause(),
    };
  }
  if (has(['ler', 'leia', 'continuar', 'continuar leitura', 'tocar', 'reproduzir', 'iniciar', 'iniciar leitura', 'retomar', 'retomar leitura', 'prosseguir', 'comecar', 'comecar a ler', 'play', 'volta a ler', 'voltar a ler'])) {
    return {
      actionKey: 'tts-resume',
      actionLabel: 'Ler / Continuar',
      allowInterim: true,
      execute: () => h.onResume(),
    };
  }

  // --- 14. PAGE / CHAPTER NAVIGATION ---
  if (
    has([
      'proxima pagina', 'avancar pagina', 'pagina seguinte', 'virar pagina', 'virar a pagina',
      'passar pagina', 'passa a pagina', 'proximo capitulo', 'avancar capitulo',
      'proxima', 'proximo', 'avancar', 'seguir', 'ir para frente', 'vai pra frente',
    ])
  ) {
    return {
      actionKey: 'page-next',
      actionLabel: 'Próxima página',
      allowInterim: true,
      execute: () => h.onNextPage(),
    };
  }
  if (
    has([
      'pagina anterior', 'voltar pagina', 'voltar a pagina', 'volta a pagina', 'recuar pagina',
      'capitulo anterior', 'voltar capitulo', 'anterior', 'voltar', 'retornar', 'recuar',
    ])
  ) {
    return {
      actionKey: 'page-prev',
      actionLabel: 'Página anterior',
      allowInterim: true,
      execute: () => h.onPrevPage(),
    };
  }

  return null;
}
