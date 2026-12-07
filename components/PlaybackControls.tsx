import React from 'react';
import { Play, Pause, Square, SkipBack, SkipForward, Loader2 } from 'lucide-react';
import { ThemeMode } from '../types';

interface PlaybackControlsProps {
  isPlaying: boolean;
  isPaused: boolean;
  isLoadingAudio?: boolean;
  theme: ThemeMode;
  onPlayPause: () => void;
  onStop: () => void;
  onPrevious: () => void;
  onNext: () => void;
  hasPrevious?: boolean;
  hasNext?: boolean;
}

export const PlaybackControls: React.FC<PlaybackControlsProps> = ({
  isPlaying,
  isPaused,
  isLoadingAudio = false,
  theme,
  onPlayPause,
  onStop,
  onPrevious,
  onNext,
  hasPrevious = true,
  hasNext = true,
}) => {
  const isPlayingActive = isPlaying && !isPaused;

  const iconBtn =
    theme === 'dark'
      ? 'text-stone-300 hover:text-white hover:bg-white/10'
      : theme === 'sepia'
      ? 'text-[#4c3823] hover:text-[#24160a] hover:bg-[#9a5b25]/15'
      : 'text-stone-600 hover:text-stone-950 hover:bg-stone-900/8';

  const mainBtn = isPlayingActive
    ? theme === 'dark'
      ? 'bg-amber-400 hover:bg-amber-300 text-stone-950 shadow-amber-500/25'
      : theme === 'sepia'
      ? 'bg-[#9a5b25] hover:bg-[#844c1d] text-white shadow-[#9a5b25]/25'
      : 'bg-amber-500 hover:bg-amber-600 text-white shadow-amber-500/25'
    : theme === 'dark'
    ? 'bg-[#f3f1ea] hover:bg-white text-stone-950 shadow-black/40'
    : theme === 'sepia'
    ? 'bg-[#2e2115] hover:bg-[#1e150d] text-[#f6eedd] shadow-black/20'
    : 'bg-stone-900 hover:bg-stone-800 text-white shadow-stone-900/25';

  return (
    <div className="flex items-center gap-1 sm:gap-1.5">
      {/* Previous Paragraph */}
      <button
        type="button"
        onClick={onPrevious}
        disabled={!hasPrevious}
        className={`p-2 rounded-full transition active:scale-95 disabled:opacity-25 disabled:pointer-events-none ${iconBtn}`}
        title="Parágrafo Anterior (←)"
        aria-label="Voltar para o parágrafo anterior"
      >
        <SkipBack size={16} />
      </button>

      {/* Main Play / Pause Button */}
      <button
        type="button"
        onClick={onPlayPause}
        className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full shadow-lg flex items-center justify-center transition-all duration-150 transform active:scale-90 ${mainBtn}`}
        title={isPlayingActive ? "Pausar leitura (Espaço ou Alt+K)" : "Iniciar / Retomar leitura (Espaço ou Alt+K)"}
        aria-label={isPlayingActive ? "Pausar leitura de voz" : "Iniciar leitura de voz"}
      >
        {isLoadingAudio ? (
          <Loader2 size={18} className="animate-spin" />
        ) : isPlayingActive ? (
          <Pause size={18} className="fill-current" />
        ) : (
          <Play size={18} className="fill-current ml-0.5" />
        )}
      </button>

      {/* Stop Button */}
      <button
        type="button"
        onClick={onStop}
        disabled={!isPlaying && !isPaused}
        className={`p-2 rounded-full transition active:scale-95 disabled:opacity-20 disabled:pointer-events-none ${
          theme === 'dark'
            ? 'text-rose-400 hover:bg-rose-500/15'
            : theme === 'sepia'
            ? 'text-rose-800 hover:bg-rose-900/10'
            : 'text-rose-600 hover:bg-rose-500/10'
        }`}
        title="Parar Leitura (Esc)"
        aria-label="Parar leitura"
      >
        <Square size={14} className="fill-current" />
      </button>

      {/* Next Paragraph */}
      <button
        type="button"
        onClick={onNext}
        disabled={!hasNext}
        className={`p-2 rounded-full transition active:scale-95 disabled:opacity-25 disabled:pointer-events-none ${iconBtn}`}
        title="Próximo Parágrafo (→)"
        aria-label="Avançar para o próximo parágrafo"
      >
        <SkipForward size={16} />
      </button>
    </div>
  );
};
