import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  X, Sliders, Volume2, Tv, Command, Sun, Coffee, Moon,
  ZoomIn, ZoomOut, Monitor, RotateCcw, Eraser, Maximize, Minimize,
  BookMarked, Clock, Upload, Mic, Play, Square, Check, Sparkles,
  User, UserCheck, Music, Timer, ChevronDown, EyeOff, Type, Palette, LogOut,
  KeyRound, Eye, Loader2, ExternalLink, AlertCircle, Cpu
} from 'lucide-react';
import { SmartTTSHook, ReadingTheme, TVModeConfig, DocFormat } from '../types';
import { SleepTimerState } from '../hooks/useSleepTimer';
import {
  GEMINI_TTS_MODELS,
  GEMINI_TTS_VOICES,
  GEMINI_TTS_STYLES,
  synthesizeWithGeminiTTS,
} from '../utils/geminiTTS';

export type SettingsTab = 'visual' | 'voice' | 'tv' | 'commands';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  // Core App State
  format: DocFormat;
  fileName: string;
  theme: ReadingTheme;
  onThemeChange: (theme: ReadingTheme) => void;
  // PDF Zoom & EPUB Font / Background
  scale: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitScreen: () => void;
  fontSizeScale: number;
  onFontSizeScaleChange: (scale: number) => void;
  removeEpubBackground: boolean;
  onToggleRemoveEpubBackground: () => void;
  // Quick Actions
  isFullScreen: boolean;
  onToggleFullScreen: () => void;
  bookmarksCount: number;
  onOpenBookmarks: () => void;
  historyCount: number;
  onOpenHistory: () => void;
  onTriggerFileUpload: () => void;
  // TTS & Sleep Timer
  tts: SmartTTSHook;
  sleepTimer: SleepTimerState;
  // TV / Projection Mode
  isTVMode: boolean;
  tvConfig: TVModeConfig;
  onChangeTvConfig: (updates: Partial<TVModeConfig>) => void;
  onResetTvConfig: () => void;
  onActivateTVMode: () => void;
  onExitTVMode: () => void;
}

type VoiceFilter = 'all-pt' | 'female' | 'male' | 'all';

interface VoiceInfo {
  voice: SpeechSynthesisVoice;
  gender: 'female' | 'male' | 'neutral';
  isPT: boolean;
  isNatural: boolean;
  displayName: string;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  initialTab = 'visual',
  onClose,
  format,
  fileName,
  theme,
  onThemeChange,
  scale,
  onZoomIn,
  onZoomOut,
  onFitScreen,
  fontSizeScale,
  onFontSizeScaleChange,
  removeEpubBackground,
  onToggleRemoveEpubBackground,
  isFullScreen,
  onToggleFullScreen,
  bookmarksCount,
  onOpenBookmarks,
  historyCount,
  onOpenHistory,
  onTriggerFileUpload,
  tts,
  sleepTimer,
  isTVMode,
  tvConfig,
  onChangeTvConfig,
  onResetTvConfig,
  onActivateTVMode,
  onExitTVMode,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [voiceFilter, setVoiceFilter] = useState<VoiceFilter>('all-pt');
  const [geminiVoiceFilter, setGeminiVoiceFilter] = useState<'all' | 'female' | 'male'>('all');
  const [showApiKey, setShowApiKey] = useState(false);
  const [isPlayingSample, setIsPlayingSample] = useState(false);
  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const sampleUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null);
  const sampleAbortRef = useRef<AbortController | null>(null);
  const isOpenRef = useRef<boolean>(isOpen);
  isOpenRef.current = isOpen;
  const bookPlayingRef = useRef<boolean>(tts.state.isPlaying);
  bookPlayingRef.current = tts.state.isPlaying;

  // Debounced sliders for smooth voice adjustments
  const [draftPitch, setDraftPitch] = useState(tts.state.pitch);
  const [draftRate, setDraftRate] = useState(tts.state.rate);
  const pitchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rateDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopSamplePlayback = React.useCallback(() => {
    if (sampleAbortRef.current) {
      sampleAbortRef.current.abort();
      sampleAbortRef.current = null;
    }
    if (sampleAudioRef.current) {
      sampleAudioRef.current.onended = null;
      sampleAudioRef.current.onerror = null;
      sampleAudioRef.current.pause();
      try {
        sampleAudioRef.current.currentTime = 0;
        sampleAudioRef.current.removeAttribute('src');
        sampleAudioRef.current.load();
      } catch {}
    }
    if (sampleUtteranceRef.current) {
      sampleUtteranceRef.current.onend = null;
      sampleUtteranceRef.current.onerror = null;
      sampleUtteranceRef.current = null;
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
        }
      } catch {}
    }
    setIsPlayingSample(false);
    setIsLoadingSample(false);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    setDraftPitch(tts.state.pitch);
  }, [tts.state.pitch]);

  useEffect(() => {
    setDraftRate(tts.state.rate);
  }, [tts.state.rate]);

  useEffect(() => {
    return () => {
      if (pitchDebounceRef.current) clearTimeout(pitchDebounceRef.current);
      if (rateDebounceRef.current) clearTimeout(rateDebounceRef.current);
      stopSamplePlayback();
    };
  }, [stopSamplePlayback]);

  // Immediately stop/abort any voice sample if modal closes OR if book reading starts
  useEffect(() => {
    if (!isOpen || tts.state.isPlaying) {
      stopSamplePlayback();
    }
  }, [isOpen, tts.state.isPlaying, stopSamplePlayback]);

  // Stop active sample if user switches TTS engine/voice/model inside settings
  useEffect(() => {
    if (isPlayingSample || isLoadingSample) {
      stopSamplePlayback();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tts.state.engine, tts.state.geminiConfig.model, tts.state.geminiConfig.voiceName]);

  const handlePitchSliderChange = (val: number) => {
    setDraftPitch(val);
    if (pitchDebounceRef.current) clearTimeout(pitchDebounceRef.current);
    pitchDebounceRef.current = setTimeout(() => tts.setPitch(val), 180);
  };

  const handleRateSliderChange = (val: number) => {
    setDraftRate(val);
    if (rateDebounceRef.current) clearTimeout(rateDebounceRef.current);
    rateDebounceRef.current = setTimeout(() => tts.setRate(val), 180);
  };

  const voices = tts.getVoices();

  const categorizedVoices = useMemo<VoiceInfo[]>(() => {
    const femaleKeywords = [
      'luciana', 'maria', 'francisca', 'vitória', 'vitoria', 'letícia', 'leticia',
      'helena', 'camila', 'raquel', 'fernanda', 'thalita', 'female', 'zira', 'samantha',
      'yara', 'joana', 'ines', 'inês', 'celia', 'catarina', 'clara', 'eva'
    ];
    const maleKeywords = [
      'daniel', 'felipe', 'ricardo', 'antonio', 'antônio', 'male', 'david',
      'george', 'jorge', 'manuel', 'lucas', 'dinis', 'duarte', 'tiago', 'carlos'
    ];

    return voices.filter(Boolean).map((v) => {
      const lowerName = (v.name || '').toLowerCase();
      const lang = (v.lang || '').replace('_', '-').toLowerCase();
      const isPT = lang.startsWith('pt');
      let gender: 'female' | 'male' | 'neutral' = 'neutral';

      if (femaleKeywords.some(kw => lowerName.includes(kw))) gender = 'female';
      else if (maleKeywords.some(kw => lowerName.includes(kw))) gender = 'male';

      const isNatural = /natural|neural|online|premium/i.test(v.name || '');
      const displayName = (v.name || '')
        .replace(/Microsoft |Google |Apple |Natural |Neural /gi, '')
        .replace(/\(pt-[A-Z]+\)/gi, '')
        .trim();

      return {
        voice: v,
        gender,
        isPT,
        isNatural,
        displayName: displayName || v.name || 'Voz',
      };
    });
  }, [voices]);

  const visibleVoices = useMemo(() => {
    let list = categorizedVoices;
    if (voiceFilter === 'all-pt') list = list.filter(v => v.isPT);
    else if (voiceFilter === 'female') list = list.filter(v => v.gender === 'female');
    else if (voiceFilter === 'male') list = list.filter(v => v.gender === 'male');

    return list.sort((a, b) => {
      if (a.isPT !== b.isPT) return a.isPT ? -1 : 1;
      if (a.isNatural !== b.isNatural) return a.isNatural ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });
  }, [categorizedVoices, voiceFilter]);

  const handlePlaySample = async (e?: React.MouseEvent<HTMLButtonElement>) => {
    // Blur button so pressing Space later cannot accidentally re-trigger the voice test
    e?.currentTarget?.blur();
    setSampleError(null);

    if (isPlayingSample || isLoadingSample) {
      stopSamplePlayback();
      return;
    }

    stopSamplePlayback();

    if (tts.state.isPlaying) {
      tts.pause();
    } else {
      window.speechSynthesis.cancel();
    }

    const samplePhrase =
      'Olá! Esta é uma demonstração da voz configurada para a leitura dos seus livros no ReadPro.';

    if (tts.state.engine === 'gemini') {
      if (!tts.state.geminiConfig.apiKey.trim()) {
        setSampleError('Cole sua chave da Gemini API acima para testar a voz Gemini 3.8.');
        return;
      }
      const controller = new AbortController();
      sampleAbortRef.current = controller;
      try {
        setIsLoadingSample(true);
        const audioUrl = await synthesizeWithGeminiTTS(
          samplePhrase,
          tts.state.geminiConfig,
          controller.signal
        );
        // Never start sample audio if user closed Settings, aborted, or started book playback
        if (controller.signal.aborted || !isOpenRef.current || bookPlayingRef.current) {
          setIsLoadingSample(false);
          setIsPlayingSample(false);
          return;
        }
        const audio = sampleAudioRef.current || new Audio();
        sampleAudioRef.current = audio;
        audio.loop = false;
        audio.onended = null;
        audio.onerror = null;
        audio.src = audioUrl;
        audio.playbackRate = tts.state.rate;
        audio.onended = () => {
          setIsPlayingSample(false);
        };
        audio.onerror = () => {
          setIsPlayingSample(false);
          setSampleError('Falha ao reproduzir o áudio retornado.');
        };
        setIsLoadingSample(false);
        setIsPlayingSample(true);
        await audio.play();
      } catch (err: any) {
        setIsLoadingSample(false);
        setIsPlayingSample(false);
        if (err?.name !== 'AbortError') {
          setSampleError(err?.message || 'Erro ao chamar a API Gemini TTS.');
        }
      } finally {
        if (sampleAbortRef.current === controller) {
          sampleAbortRef.current = null;
        }
      }
      return;
    }

    const voice = voices.find(v => v.voiceURI === tts.state.voiceURI);
    const u = new SpeechSynthesisUtterance(samplePhrase);
    u.rate = tts.state.rate;
    u.pitch = tts.state.pitch;
    u.volume = 1.0;
    u.lang = voice?.lang || 'pt-BR';
    if (voice) u.voice = voice;

    u.onend = () => {
      if (sampleUtteranceRef.current === u) sampleUtteranceRef.current = null;
      setIsPlayingSample(false);
    };
    u.onerror = () => {
      if (sampleUtteranceRef.current === u) sampleUtteranceRef.current = null;
      setIsPlayingSample(false);
    };

    sampleUtteranceRef.current = u;
    setIsPlayingSample(true);
    window.speechSynthesis.speak(u);
  };

  const visibleGeminiVoices = useMemo(() => {
    if (geminiVoiceFilter === 'all') return GEMINI_TTS_VOICES;
    return GEMINI_TTS_VOICES.filter((v) => v.gender === geminiVoiceFilter);
  }, [geminiVoiceFilter]);

  if (!isOpen) return null;

  const isDark = theme === 'dark';
  const isSepia = theme === 'sepia';
  const isEpub = format === 'epub' || fileName.toLowerCase().endsWith('.epub');
  const isPdf = format === 'pdf' || fileName.toLowerCase().endsWith('.pdf');

  // Cinema / Focus refined styling tokens
  const surfaceBg = isDark
    ? 'bg-[#11131a] border-white/10 text-[#e8e6df]'
    : isSepia
    ? 'bg-[#f6eedd] border-[#dfd0b3] text-[#2e2115]'
    : 'bg-[#fcfbf8] border-stone-200/90 text-stone-900';

  const headerBg = isDark
    ? 'bg-[#0b0d12] border-white/8'
    : isSepia
    ? 'bg-[#ede2cc] border-[#dfd0b3]'
    : 'bg-[#f4f2ec] border-stone-200/80';

  const sectionCard = isDark
    ? 'bg-[#171a24] border-white/8'
    : isSepia
    ? 'bg-[#efe4ce] border-[#decba8]'
    : 'bg-white border-stone-200/80';

  const pillBtn = isDark
    ? 'bg-[#1e2230] hover:bg-[#262b3d] border-white/10 text-[#e8e6df]'
    : isSepia
    ? 'bg-[#fbf5e7] hover:bg-[#f2e6cf] border-[#d6c29d] text-[#2e2115]'
    : 'bg-stone-100 hover:bg-stone-200/80 border-stone-200 text-stone-800';

  const accentActive = isDark
    ? 'bg-amber-500 text-stone-950 border-amber-400 font-bold'
    : isSepia
    ? 'bg-[#9a5b25] text-white border-[#824b1c] font-bold'
    : 'bg-stone-900 text-white border-stone-900 font-bold';

  const mutedText = isDark ? 'text-stone-400' : isSepia ? 'text-[#735b42]' : 'text-stone-500';
  const headingText = isDark ? 'text-[#f3f1ea]' : isSepia ? 'text-[#281b0f]' : 'text-stone-900';

  // Build a crisp high-contrast filled track gradient for range sliders across all 3 themes
  const sliderTrackStyle = (value: number, min: number, max: number): React.CSSProperties => {
    const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
    const fill = isDark ? '#f59e0b' : isSepia ? '#9a5b25' : '#18181b';
    const track = isDark ? 'rgba(255, 255, 255, 0.18)' : isSepia ? '#d8c5a3' : '#d6d3d1';
    return {
      background: `linear-gradient(to right, ${fill} 0%, ${fill} ${pct}%, ${track} ${pct}%, ${track} 100%)`,
    };
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'visual', label: 'Visual & Leitura', icon: <Sliders size={15} /> },
    { id: 'voice', label: 'Voz & Áudio', icon: <Volume2 size={15} /> },
    { id: 'tv', label: 'Modo TV', icon: <Tv size={15} /> },
    { id: 'commands', label: 'Comandos', icon: <Command size={15} /> },
  ];

  const voiceCommandsList = [
    { cat: 'Projeção & TV', cmd: 'Modo TV / Modo projeção', desc: 'Ativa projeção limpa na TV com seu mix de ajustes (Alt+T).' },
    { cat: 'Projeção & TV', cmd: 'Sair do modo TV', desc: 'Encerra a projeção e restaura sua configuração anterior (Esc).' },
    { cat: 'Leitura', cmd: 'Ler / Continuar / Tocar', desc: 'Inicia ou retoma a narração (Espaço ou Alt+K).' },
    { cat: 'Leitura', cmd: 'Pausar / Parar leitura', desc: 'Pausa ou interrompe a narração (Esc).' },
    { cat: 'Parágrafos', cmd: 'Próximo parágrafo / Parágrafo anterior', desc: 'Salta entre parágrafos na página atual (← / →).' },
    { cat: 'Páginas', cmd: 'Próxima / Anterior / Página [Nº]', desc: 'Avança, recua ou pula para uma página específica (PageUp / PageDown).' },
    { cat: 'Voz & Velocidade', cmd: 'Aumentar / Diminuir velocidade', desc: 'Ajusta o ritmo da fala durante a leitura.' },
    { cat: 'Aparência', cmd: 'Modo escuro / Modo sépia / Modo claro', desc: 'Alterna o tema visual instantaneamente.' },
    { cat: 'Aparência', cmd: 'Remover fundo / Restaurar fundo', desc: 'Remove ou restaura a cor de fundo da página em arquivos EPUB.' },
    { cat: 'Zoom & Fonte', cmd: 'Aumentar / Diminuir zoom ou fonte', desc: 'Amplia ou reduz PDF/EPUB; diga "Ajustar tela" no PDF.' },
    { cat: 'Temporizador', cmd: 'Temporizador 15 minutos / Desativar temporizador', desc: 'Define ou cancela o temporizador de sono por voz.' },
    { cat: 'Marcadores', cmd: 'Marcar página / Abrir marcadores / Próximo marcador', desc: 'Salva ou navega entre seus marcadores (Alt+M / Alt+B).' },
    { cat: 'Painéis', cmd: 'Abrir configurações / Abrir histórico / Recolher barra', desc: 'Controla painéis e barra flutuante (Alt+H / Alt+V / Alt+P).' },
  ];

  const tvToggles: Array<{
    key: 'useFullScreen' | 'collapseBar' | 'removeBackground' | 'hideChrome';
    label: string;
    desc: string;
    icon: React.ReactNode;
  }> = [
    {
      key: 'useFullScreen',
      label: 'Tela cheia (sem barra do navegador)',
      desc: 'Expande o leitor para ocupar 100% da tela ou TV.',
      icon: <Maximize size={14} />,
    },
    {
      key: 'collapseBar',
      label: 'Retrair barra de controle automaticamente',
      desc: 'Recolhe a pílula inferior deixando apenas o texto em destaque.',
      icon: <ChevronDown size={14} />,
    },
    {
      key: 'removeBackground',
      label: 'Remover cor de fundo da página (EPUB)',
      desc: 'Retira o cartão e fundos embutidos do arquivo EPUB.',
      icon: <Eraser size={14} />,
    },
    {
      key: 'hideChrome',
      label: 'Ocultar cabeçalho e botões extras na tela',
      desc: 'Esconde título, índice e navegação de rodapé para projeção limpa.',
      icon: <EyeOff size={14} />,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-5 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unified-settings-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-2xl max-h-[90vh] rounded-3xl border shadow-2xl flex flex-col overflow-hidden transition-colors ${surfaceBg}`}
      >
        {/* Top Header */}
        <div className={`px-5 pt-4 pb-3 border-b shrink-0 ${headerBg}`}>
          <div className="flex items-center justify-between gap-3 mb-3">
            <div>
              <h2 id="unified-settings-title" className={`text-base sm:text-lg font-bold tracking-tight ${headingText}`}>
                Configurações do Leitor
              </h2>
              <p className={`text-xs truncate max-w-[260px] sm:max-w-md ${mutedText}`}>
                {fileName || 'Preferências gerais de leitura, voz e projeção'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className={`p-2 rounded-full transition ${
                isDark ? 'text-stone-400 hover:text-white hover:bg-white/10' : 'text-stone-500 hover:text-stone-900 hover:bg-black/5'
              }`}
              aria-label="Fechar configurações"
            >
              <X size={20} />
            </button>
          </div>

          {/* Segmented Tab Bar */}
          <div
            className="grid grid-cols-4 gap-1.5"
            role="tablist"
            aria-label="Categorias de configuração"
          >
            {tabs.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-2.5 py-2 rounded-xl text-xs flex items-center justify-center gap-1.5 border transition active:scale-[0.98] ${
                    selected ? accentActive : `${pillBtn} font-medium`
                  }`}
                >
                  {tab.icon}
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Tab Content */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* ================= TAB 1: VISUAL & LEITURA ================= */}
          {activeTab === 'visual' && (
            <>
              {/* Theme Picker */}
              <div className={`rounded-2xl p-4 border space-y-3 ${sectionCard}`}>
                <div className="flex items-center justify-between">
                  <span className={`text-xs font-bold uppercase tracking-wider ${mutedText}`}>
                    Tema de Leitura
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'clean' as ReadingTheme, label: 'Claro Papel', icon: <Sun size={15} /> },
                    { id: 'sepia' as ReadingTheme, label: 'Sépia Editorial', icon: <Coffee size={15} /> },
                    { id: 'dark' as ReadingTheme, label: 'Escuro Cinema', icon: <Moon size={15} /> },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onThemeChange(opt.id)}
                      className={`py-2.5 px-3 rounded-xl border text-xs flex items-center justify-center gap-2 transition active:scale-95 ${
                        theme === opt.id ? accentActive : pillBtn
                      }`}
                    >
                      {opt.icon}
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Zoom (PDF) OR Font Size + Background (EPUB) */}
              {isEpub ? (
                <div className={`rounded-2xl p-4 border space-y-4 ${sectionCard}`}>
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-bold uppercase tracking-wider ${mutedText}`}>
                      Tipografia & Página (EPUB)
                    </span>
                    <span className="font-mono text-xs font-bold">
                      {Math.round(fontSizeScale * 105)}%
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onFontSizeScaleChange(Math.max(0.75, fontSizeScale - 0.15))}
                      className={`p-2 rounded-xl border transition active:scale-95 ${pillBtn}`}
                      aria-label="Diminuir fonte"
                    >
                      <ZoomOut size={16} />
                    </button>
                    <input
                      type="range"
                      min="0.75"
                      max="3.5"
                      step="0.05"
                      value={fontSizeScale}
                      onChange={(e) => onFontSizeScaleChange(parseFloat(e.target.value))}
                      style={sliderTrackStyle(fontSizeScale, 0.75, 3.5)}
                      className="flex-1 h-2 rounded-full appearance-none cursor-pointer"
                      aria-label="Tamanho da fonte EPUB"
                    />
                    <button
                      type="button"
                      onClick={() => onFontSizeScaleChange(Math.min(3.5, fontSizeScale + 0.15))}
                      className={`p-2 rounded-xl border transition active:scale-95 ${pillBtn}`}
                      aria-label="Aumentar fonte"
                    >
                      <ZoomIn size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onFontSizeScaleChange(1.15)}
                      className={`p-2 rounded-xl border transition active:scale-95 ${pillBtn}`}
                      title="Restaurar tamanho padrão"
                      aria-label="Restaurar tamanho padrão"
                    >
                      <RotateCcw size={15} />
                    </button>
                  </div>

                  <label className="flex items-center justify-between gap-3 pt-2 border-t border-black/10 dark:border-white/10 cursor-pointer select-none">
                    <div className="flex items-start gap-2.5">
                      <Eraser size={16} className="mt-0.5 shrink-0 text-amber-500" />
                      <div>
                        <span className={`block text-xs sm:text-sm font-semibold ${headingText}`}>
                          Remover cor de fundo da página
                        </span>
                        <span className={`block text-[11px] ${mutedText}`}>
                          Exibe apenas o texto puro sem cartão de fundo, sombra ou cores embutidas do EPUB.
                        </span>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={removeEpubBackground}
                      onChange={onToggleRemoveEpubBackground}
                      className="w-4 h-4 accent-amber-500 cursor-pointer shrink-0"
                    />
                  </label>
                </div>
              ) : (
                <div className={`rounded-2xl p-4 border space-y-3 ${sectionCard}`}>
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-bold uppercase tracking-wider ${mutedText}`}>
                      Zoom do Documento {isPdf ? '(PDF)' : ''}
                    </span>
                    <span className="font-mono text-xs font-bold">
                      {Math.round(scale * 100)}%
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onZoomOut}
                      className={`flex-1 py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition active:scale-95 ${pillBtn}`}
                    >
                      <ZoomOut size={15} />
                      <span>Reduzir</span>
                    </button>
                    <button
                      type="button"
                      onClick={onFitScreen}
                      className={`flex-1 py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition active:scale-95 ${pillBtn}`}
                    >
                      <Monitor size={15} />
                      <span>Ajustar à Tela</span>
                    </button>
                    <button
                      type="button"
                      onClick={onZoomIn}
                      className={`flex-1 py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition active:scale-95 ${pillBtn}`}
                    >
                      <ZoomIn size={15} />
                      <span>Ampliar</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Quick Actions Hub (All secondary tools preserved & 1-click accessible) */}
              <div className={`rounded-2xl p-4 border space-y-3 ${sectionCard}`}>
                <span className={`block text-xs font-bold uppercase tracking-wider ${mutedText}`}>
                  Ferramentas & Biblioteca
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenBookmarks();
                    }}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-semibold flex items-center justify-between transition active:scale-95 ${pillBtn}`}
                  >
                    <span className="flex items-center gap-2">
                      <BookMarked size={15} className="text-amber-500" />
                      Marcadores
                    </span>
                    <span className="font-mono text-[11px] opacity-75">{bookmarksCount}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenHistory();
                    }}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-semibold flex items-center justify-between transition active:scale-95 ${pillBtn}`}
                  >
                    <span className="flex items-center gap-2">
                      <Clock size={15} className="text-indigo-400" />
                      Histórico
                    </span>
                    <span className="font-mono text-[11px] opacity-75">{historyCount}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onToggleFullScreen();
                    }}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-semibold flex items-center gap-2 transition active:scale-95 ${
                      isFullScreen ? accentActive : pillBtn
                    }`}
                  >
                    {isFullScreen ? <Minimize size={15} /> : <Maximize size={15} />}
                    <span>{isFullScreen ? 'Sair de Tela Cheia' : 'Tela Cheia'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onTriggerFileUpload();
                    }}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-semibold flex items-center gap-2 transition active:scale-95 ${pillBtn}`}
                  >
                    <Upload size={15} />
                    <span>Abrir Novo Livro</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* ================= TAB 2: VOZ & ÁUDIO ================= */}
          {activeTab === 'voice' && (
            <>
              {/* Hybrid Voice Engine Selector */}
              <div className={`rounded-2xl p-4 border space-y-3 ${sectionCard}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 ${mutedText}`}>
                    <Cpu size={14} className="text-amber-500" />
                    Motor de Síntese de Voz
                  </span>
                  {tts.state.engine === 'gemini' && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-500 border border-amber-500/30">
                      {tts.state.geminiConfig.model}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => tts.setEngine('browser')}
                    className={`p-3 rounded-xl border text-left transition active:scale-[0.99] ${
                      tts.state.engine === 'browser' ? accentActive : pillBtn
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">Voz Nativa do Navegador</span>
                      {tts.state.engine === 'browser' && <Check size={14} strokeWidth={3} />}
                    </div>
                    <p className="text-[11px] opacity-80 mt-0.5">
                      Gratuita, instantânea e 100% offline.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => tts.setEngine('gemini')}
                    className={`p-3 rounded-xl border text-left transition active:scale-[0.99] ${
                      tts.state.engine === 'gemini' ? accentActive : pillBtn
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold flex items-center gap-1.5">
                        <Sparkles size={13} />
                        Gemini 3.8 TTS (IA)
                      </span>
                      {tts.state.engine === 'gemini' && <Check size={14} strokeWidth={3} />}
                    </div>
                    <p className="text-[11px] opacity-80 mt-0.5">
                      Qualidade de audiolivro com fallback automático offline.
                    </p>
                  </button>
                </div>

                {/* Gemini API Key, Model & Style Config */}
                {tts.state.engine === 'gemini' && (
                  <div className="pt-3 border-t border-black/10 dark:border-white/10 space-y-3">
                    {/* API Key Input */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="gemini-api-key" className={`text-xs font-bold flex items-center gap-1.5 ${headingText}`}>
                          <KeyRound size={13} className="text-amber-500" />
                          Chave da Gemini API
                        </label>
                        <a
                          href="https://aistudio.google.com/apikey"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-semibold text-amber-500 hover:underline flex items-center gap-1"
                        >
                          Obter no AI Studio
                          <ExternalLink size={11} />
                        </a>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                          <input
                            id="gemini-api-key"
                            type={showApiKey ? 'text' : 'password'}
                            value={tts.state.geminiConfig.apiKey}
                            onChange={(e) => tts.updateGeminiConfig({ apiKey: e.target.value })}
                            placeholder="AIzaSy..."
                            autoComplete="off"
                            className={`w-full pl-3 pr-9 py-2 rounded-xl text-xs font-mono border outline-none focus:ring-2 focus:ring-amber-500 ${
                              isDark
                                ? 'bg-[#0b0d12] border-white/12 text-[#e8e6df] placeholder:text-stone-600'
                                : isSepia
                                ? 'bg-[#fbf5e7] border-[#d6c29d] text-[#2e2115]'
                                : 'bg-stone-50 border-stone-300 text-stone-900'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowApiKey((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-60 hover:opacity-100"
                            aria-label={showApiKey ? 'Ocultar chave' : 'Mostrar chave'}
                          >
                            {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                          </button>
                        </div>
                        {tts.state.geminiConfig.apiKey && (
                          <button
                            type="button"
                            onClick={() => tts.updateGeminiConfig({ apiKey: '' })}
                            className={`px-2.5 py-2 rounded-xl text-xs border transition ${pillBtn}`}
                            title="Remover chave deste navegador"
                          >
                            Limpar
                          </button>
                        )}
                      </div>
                      <p className={`text-[11px] ${mutedText}`}>
                        Salva apenas no armazenamento local deste dispositivo (nunca enviada ao GitHub).
                      </p>
                    </div>

                    {/* Model Selection */}
                    <div className="space-y-1.5">
                      <span className={`block text-xs font-bold ${headingText}`}>Modelo Gemini TTS</span>
                      <div className="grid grid-cols-1 gap-1.5">
                        {GEMINI_TTS_MODELS.map((m) => {
                          const selected = tts.state.geminiConfig.model === m.id;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => tts.updateGeminiConfig({ model: m.id })}
                              className={`p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition ${
                                selected ? accentActive : pillBtn
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-bold">{m.name}</span>
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/15">
                                    {m.badge}
                                  </span>
                                </div>
                                <p className="text-[11px] opacity-80 mt-0.5">{m.description}</p>
                              </div>
                              {selected && <Check size={15} strokeWidth={3} className="shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Style / Direction Presets */}
                    <div className="space-y-1.5">
                      <span className={`block text-xs font-bold ${headingText}`}>Estilo da Narração</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {GEMINI_TTS_STYLES.map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => tts.updateGeminiConfig({ stylePresetId: st.id, customStyle: '' })}
                            className={`py-1.5 px-2.5 rounded-lg text-xs border transition ${
                              tts.state.geminiConfig.stylePresetId === st.id && !tts.state.geminiConfig.customStyle
                                ? accentActive
                                : pillBtn
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={tts.state.geminiConfig.customStyle}
                        onChange={(e) => tts.updateGeminiConfig({ customStyle: e.target.value })}
                        placeholder="Opcional: direção personalizada (ex.: leia com suspense suave)..."
                        className={`w-full px-3 py-1.5 rounded-xl text-xs border outline-none focus:ring-2 focus:ring-amber-500 ${
                          isDark
                            ? 'bg-[#0b0d12] border-white/12 text-[#e8e6df] placeholder:text-stone-600'
                            : isSepia
                            ? 'bg-[#fbf5e7] border-[#d6c29d] text-[#2e2115]'
                            : 'bg-stone-50 border-stone-300 text-stone-900'
                        }`}
                      />
                    </div>
                  </div>
                )}

                {tts.state.lastError && (
                  <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 text-xs flex items-start gap-2">
                    <AlertCircle size={14} className="mt-0.5 shrink-0" />
                    <span className="flex-1">{tts.state.lastError}</span>
                  </div>
                )}
              </div>

              {/* Speed */}
              <div className={`rounded-2xl p-4 border space-y-3 ${sectionCard}`}>
                <div className="flex items-center justify-between">
                  <span className={`text-xs sm:text-sm font-bold flex items-center gap-2 ${headingText}`}>
                    <Sliders size={15} className="text-amber-500" />
                    Velocidade de Leitura
                  </span>
                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500">
                    {Number(draftRate.toFixed(2))}x
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => tts.setRate(Math.max(0.5, Number((tts.state.rate - 0.1).toFixed(2))))}
                    className={`px-2.5 py-1.5 rounded-xl border text-xs font-mono font-bold transition active:scale-95 shrink-0 ${pillBtn}`}
                    title="Diminuir 0.1x"
                    aria-label="Diminuir velocidade em 0.1x"
                  >
                    −0.1
                  </button>
                  <input
                    type="range"
                    min="0.5"
                    max="4.0"
                    step="0.05"
                    value={draftRate}
                    onChange={(e) => handleRateSliderChange(parseFloat(e.target.value))}
                    onPointerUp={() => {
                      if (rateDebounceRef.current) clearTimeout(rateDebounceRef.current);
                      tts.setRate(draftRate);
                    }}
                    onTouchEnd={() => {
                      if (rateDebounceRef.current) clearTimeout(rateDebounceRef.current);
                      tts.setRate(draftRate);
                    }}
                    style={sliderTrackStyle(draftRate, 0.5, 4.0)}
                    className="flex-1 h-2 rounded-full appearance-none cursor-pointer"
                    aria-label="Velocidade de leitura"
                  />
                  <button
                    type="button"
                    onClick={() => tts.setRate(Math.min(4.0, Number((tts.state.rate + 0.1).toFixed(2))))}
                    className={`px-2.5 py-1.5 rounded-xl border text-xs font-mono font-bold transition active:scale-95 shrink-0 ${pillBtn}`}
                    title="Aumentar 0.1x"
                    aria-label="Aumentar velocidade em 0.1x"
                  >
                    +0.1
                  </button>
                </div>

                <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                  {[0.75, 1.0, 1.15, 1.25, 1.4, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0, 3.5, 4.0].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => tts.setRate(r)}
                      className={`py-1.5 px-1 rounded-lg text-[11px] font-mono border transition active:scale-95 ${
                        Math.abs(draftRate - r) < 0.03 ? accentActive : pillBtn
                      }`}
                    >
                      {r}x
                    </button>
                  ))}
                </div>
              </div>

              {/* Pitch (Browser Native Engine Only) */}
              {tts.state.engine === 'browser' && (
              <div className={`rounded-2xl p-4 border space-y-2.5 ${sectionCard}`}>
                <div className="flex items-center justify-between">
                  <span className={`text-xs sm:text-sm font-bold flex items-center gap-2 ${headingText}`}>
                    <Music size={15} className="text-amber-500" />
                    Tom da Voz (Pitch)
                  </span>
                  <span className="font-mono text-xs font-bold">
                    {draftPitch.toFixed(2)}x {draftPitch < 0.95 ? '(Grave)' : draftPitch > 1.05 ? '(Agudo)' : '(Natural)'}
                  </span>
                </div>
                <input
                  type="range"
                  min="0.5"
                  max="1.6"
                  step="0.05"
                  value={draftPitch}
                  onChange={(e) => handlePitchSliderChange(parseFloat(e.target.value))}
                  onPointerUp={() => {
                    if (pitchDebounceRef.current) clearTimeout(pitchDebounceRef.current);
                    tts.setPitch(draftPitch);
                  }}
                  onTouchEnd={() => {
                    if (pitchDebounceRef.current) clearTimeout(pitchDebounceRef.current);
                    tts.setPitch(draftPitch);
                  }}
                  style={sliderTrackStyle(draftPitch, 0.5, 1.6)}
                  className="w-full h-2 rounded-full appearance-none cursor-pointer"
                  aria-label="Tom da voz"
                />
                <div className="flex items-center gap-1.5">
                  {[
                    { label: 'Grave (0.8x)', val: 0.8 },
                    { label: 'Normal (1.0x)', val: 1.0 },
                    { label: 'Agudo (1.2x)', val: 1.2 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => tts.setPitch(p.val)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] border transition ${
                        Math.abs(draftPitch - p.val) < 0.04 ? accentActive : pillBtn
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              )}

              {/* Sleep Timer */}
              <div className={`rounded-2xl p-4 border space-y-2.5 ${sectionCard}`}>
                <div className="flex items-center justify-between">
                  <span className={`text-xs sm:text-sm font-bold flex items-center gap-2 ${headingText}`}>
                    <Timer size={15} className="text-amber-500" />
                    Temporizador de Sono
                  </span>
                  {sleepTimer.isActive ? (
                    <span className="font-mono text-xs font-bold text-amber-500">
                      Restam {sleepTimer.formattedRemaining}
                    </span>
                  ) : (
                    <span className={`text-xs ${mutedText}`}>Desativado</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[15, 30, 45, 60].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => sleepTimer.setMinutes(mins)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition active:scale-95 ${pillBtn}`}
                    >
                      {mins} min
                    </button>
                  ))}
                  {sleepTimer.isActive && (
                    <button
                      type="button"
                      onClick={sleepTimer.cancel}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 transition"
                    >
                      Desativar
                    </button>
                  )}
                </div>
              </div>

              {/* Voice Selection (Gemini Studio Voices OR Browser Native Voices) */}
              {tts.state.engine === 'gemini' ? (
                <div className={`rounded-2xl p-4 border space-y-3 ${sectionCard}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={`text-xs sm:text-sm font-bold flex items-center gap-2 ${headingText}`}>
                      <Sparkles size={15} className="text-amber-500" />
                      Vozes Gemini 3.8 ({visibleGeminiVoices.length})
                    </span>
                    <div className="flex items-center gap-1">
                      {([
                        { id: 'all', label: 'Todas' },
                        { id: 'female', label: 'Fem' },
                        { id: 'male', label: 'Masc' },
                      ] as Array<{ id: 'all' | 'female' | 'male'; label: string }>).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setGeminiVoiceFilter(f.id)}
                          className={`px-2 py-1 rounded-lg text-[11px] border transition ${
                            geminiVoiceFilter === f.id ? accentActive : pillBtn
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto pr-1">
                    {visibleGeminiVoices.map((v) => {
                      const isSelected = tts.state.geminiConfig.voiceName === v.id;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => tts.updateGeminiConfig({ voiceName: v.id })}
                          className={`p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition ${
                            isSelected ? accentActive : pillBtn
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="shrink-0 opacity-80">
                              {v.gender === 'female' ? <User size={14} /> : <UserCheck size={14} />}
                            </span>
                            <div className="min-w-0">
                              <span className="text-xs font-bold block truncate">{v.label}</span>
                              <span className="text-[10px] opacity-75 block truncate">{v.description}</span>
                            </div>
                          </div>
                          {isSelected && <Check size={14} strokeWidth={3} className="shrink-0" />}
                        </button>
                      );
                    })}
                  </div>

                  {sampleError && (
                    <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 text-xs flex items-start gap-2">
                      <AlertCircle size={14} className="mt-0.5 shrink-0" />
                      <span>{sampleError}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-black/10 dark:border-white/10">
                    <span className={`text-[11px] ${mutedText}`}>
                      Velocidade aplicada ao vivo sem custo extra
                    </span>
                    <button
                      type="button"
                      onClick={handlePlaySample}
                      disabled={isLoadingSample}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition disabled:opacity-60 ${
                        isPlayingSample ? 'bg-amber-600 text-white border-amber-500' : accentActive
                      }`}
                    >
                      {isLoadingSample ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : isPlayingSample ? (
                        <Square size={12} fill="currentColor" />
                      ) : (
                        <Play size={12} fill="currentColor" />
                      )}
                      <span>
                        {isLoadingSample ? 'Gerando...' : isPlayingSample ? 'Parar Teste' : 'Testar Voz Gemini'}
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
              <div className={`rounded-2xl p-4 border space-y-3 ${sectionCard}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`text-xs sm:text-sm font-bold flex items-center gap-2 ${headingText}`}>
                    <Mic size={15} className="text-amber-500" />
                    Voz do Narrador ({visibleVoices.length})
                  </span>
                  <div className="flex items-center gap-1">
                    {([
                      { id: 'all-pt', label: 'PT' },
                      { id: 'female', label: 'Fem' },
                      { id: 'male', label: 'Masc' },
                      { id: 'all', label: 'Todas' },
                    ] as Array<{ id: VoiceFilter; label: string }>).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setVoiceFilter(f.id)}
                        className={`px-2 py-1 rounded-lg text-[11px] border transition ${
                          voiceFilter === f.id ? accentActive : pillBtn
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                  {visibleVoices.length === 0 && (
                    <div className={`col-span-2 text-center py-4 text-xs ${mutedText}`}>
                      Nenhuma voz encontrada para este filtro.
                    </div>
                  )}
                  {visibleVoices.map((item) => {
                    const isSelected = tts.state.voiceURI === item.voice.voiceURI;
                    return (
                      <button
                        key={item.voice.voiceURI}
                        type="button"
                        onClick={() => tts.setVoice(item.voice.voiceURI)}
                        className={`p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition ${
                          isSelected ? accentActive : pillBtn
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="shrink-0 opacity-80">
                            {item.gender === 'female' ? <User size={14} /> : <UserCheck size={14} />}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <span className="text-xs font-semibold truncate block">{item.displayName}</span>
                              {item.isNatural && <Sparkles size={10} className="shrink-0 opacity-80" />}
                            </div>
                            <span className="text-[10px] font-mono opacity-70">{item.voice.lang}</span>
                          </div>
                        </div>
                        {isSelected && <Check size={14} strokeWidth={3} className="shrink-0" />}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-black/10 dark:border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      tts.setRate(1.2);
                      tts.setPitch(1.0);
                    }}
                    className={`text-xs font-medium flex items-center gap-1.5 ${mutedText} hover:opacity-100`}
                  >
                    <RotateCcw size={13} />
                    Restaurar padrão
                  </button>
                  <button
                    type="button"
                    onClick={handlePlaySample}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition ${
                      isPlayingSample ? 'bg-amber-600 text-white border-amber-500' : accentActive
                    }`}
                  >
                    {isPlayingSample ? <Square size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
                    <span>{isPlayingSample ? 'Parar Teste' : 'Testar Voz'}</span>
                  </button>
                </div>
              </div>
              )}
            </>
          )}

          {/* ================= TAB 3: MODO TV / PROJEÇÃO ================= */}
          {activeTab === 'tv' && (
            <>
              <div className={`rounded-2xl p-4 border space-y-3 ${sectionCard}`}>
                <div className="flex items-center justify-between">
                  <span className={`text-xs font-bold uppercase tracking-wider ${mutedText}`}>
                    Mix de Projeção Limpa (Alt+T)
                  </span>
                  {isTVMode && (
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-500 border border-emerald-500/30">
                      Ativo
                    </span>
                  )}
                </div>
                {tvToggles.map((item) => (
                  <label
                    key={item.key}
                    className="flex items-start justify-between gap-3 cursor-pointer select-none"
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 text-amber-500 shrink-0">{item.icon}</span>
                      <div>
                        <span className={`block text-xs sm:text-sm font-semibold ${headingText}`}>
                          {item.label}
                        </span>
                        <span className={`block text-[11px] ${mutedText}`}>{item.desc}</span>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={tvConfig[item.key]}
                      onChange={(e) => onChangeTvConfig({ [item.key]: e.target.checked })}
                      className="mt-1 w-4 h-4 accent-amber-500 cursor-pointer shrink-0"
                    />
                  </label>
                ))}
              </div>

              <div className={`rounded-2xl p-4 border space-y-2.5 ${sectionCard}`}>
                <div className="flex items-center justify-between">
                  <span className={`text-xs sm:text-sm font-bold flex items-center gap-2 ${headingText}`}>
                    <Type size={15} className="text-amber-500" />
                    Tamanho da Fonte na TV (EPUB)
                  </span>
                  <span className="font-mono text-xs font-bold">
                    {Math.round(tvConfig.epubFontScale * 105)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="1.3"
                  max="3.2"
                  step="0.1"
                  value={tvConfig.epubFontScale}
                  onChange={(e) => onChangeTvConfig({ epubFontScale: parseFloat(e.target.value) })}
                  style={sliderTrackStyle(tvConfig.epubFontScale, 1.3, 3.2)}
                  className="w-full h-2 rounded-full appearance-none cursor-pointer"
                  aria-label="Tamanho da fonte na TV"
                />
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { label: '160%', val: 1.52 },
                    { label: '210%', val: 2.0 },
                    { label: '250%', val: 2.38 },
                    { label: '300%', val: 2.86 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => onChangeTvConfig({ epubFontScale: p.val })}
                      className={`px-2.5 py-1 rounded-lg text-[11px] border transition ${
                        Math.abs(tvConfig.epubFontScale - p.val) < 0.08 ? accentActive : pillBtn
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={`rounded-2xl p-4 border space-y-2.5 ${sectionCard}`}>
                <div className="flex items-center justify-between">
                  <span className={`text-xs sm:text-sm font-bold flex items-center gap-2 ${headingText}`}>
                    <ZoomIn size={15} className="text-amber-500" />
                    Zoom na TV (PDF)
                  </span>
                  <span className="font-mono text-xs font-bold">
                    {tvConfig.pdfZoomScale === 0 ? 'Auto (Largura TV)' : `${Math.round(tvConfig.pdfZoomScale * 100)}%`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => onChangeTvConfig({ pdfZoomScale: 0 })}
                    className={`px-2.5 py-1 rounded-lg text-[11px] border transition ${
                      tvConfig.pdfZoomScale === 0 ? accentActive : pillBtn
                    }`}
                  >
                    Auto (Preencher TV)
                  </button>
                  {[1.5, 2.0, 2.5, 3.0].map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => onChangeTvConfig({ pdfZoomScale: z })}
                      className={`px-2.5 py-1 rounded-lg text-[11px] border transition ${
                        Math.abs(tvConfig.pdfZoomScale - z) < 0.05 ? accentActive : pillBtn
                      }`}
                    >
                      {Math.round(z * 100)}%
                    </button>
                  ))}
                </div>
              </div>

              <div className={`rounded-2xl p-4 border space-y-2.5 ${sectionCard}`}>
                <span className={`text-xs sm:text-sm font-bold flex items-center gap-2 ${headingText}`}>
                  <Palette size={15} className="text-amber-500" />
                  Tema durante a Projeção
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {([
                    { id: 'keep', label: 'Manter atual' },
                    { id: 'dark', label: 'Escuro (TV)' },
                    { id: 'sepia', label: 'Sépia' },
                    { id: 'clean', label: 'Claro' },
                  ] as Array<{ id: 'keep' | ReadingTheme; label: string }>).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeTvConfig({ preferredTheme: opt.id })}
                      className={`py-1.5 px-2 rounded-lg text-xs border transition ${
                        tvConfig.preferredTheme === opt.id ? accentActive : pillBtn
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={onResetTvConfig}
                  className={`text-xs font-medium flex items-center gap-1.5 ${mutedText} hover:opacity-100`}
                >
                  <RotateCcw size={13} />
                  Restaurar padrão
                </button>
                <div className="flex items-center gap-2">
                  {isTVMode && (
                    <button
                      type="button"
                      onClick={() => {
                        onExitTVMode();
                        onClose();
                      }}
                      className="px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white flex items-center gap-1.5 transition"
                    >
                      <LogOut size={13} />
                      Sair do Modo TV
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onActivateTVMode();
                      onClose();
                    }}
                    className={`px-4 py-2 rounded-xl text-xs border flex items-center gap-1.5 transition ${accentActive}`}
                  >
                    <Tv size={14} />
                    <span>{isTVMode ? 'Aplicar Ajustes' : 'Ativar Modo TV'}</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* ================= TAB 4: COMANDOS & ATALHOS ================= */}
          {activeTab === 'commands' && (
            <div className={`rounded-2xl p-4 border space-y-3 ${sectionCard}`}>
              <p className={`text-xs leading-relaxed ${mutedText}`}>
                Ative o microfone na barra flutuante para usar os comandos de voz abaixo, ou utilize os atalhos de teclado correspondentes.
              </p>
              <div className="space-y-2.5">
                {voiceCommandsList.map((item, idx) => (
                  <div
                    key={idx}
                    className="pb-2.5 border-b border-black/10 dark:border-white/10 last:border-0 last:pb-0 flex items-start gap-2.5"
                  >
                    <Mic size={14} className="mt-1 shrink-0 text-amber-500" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong className={`text-xs sm:text-sm ${headingText}`}>{item.cmd}</strong>
                        <span className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md ${pillBtn}`}>
                          {item.cat}
                        </span>
                      </div>
                      <p className={`text-xs mt-0.5 ${mutedText}`}>{item.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
