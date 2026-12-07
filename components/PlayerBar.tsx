import React, { useState, useRef } from 'react';
import {
  Mic, MicOff, Bookmark as BookmarkIcon, Settings, ChevronDown,
  Upload, Clock, Tv, Timer
} from 'lucide-react';
import { SmartTTSHook, ReadingTheme } from '../types';
import { SleepTimerState } from '../hooks/useSleepTimer';
import { PlaybackControls } from './PlaybackControls';
import { PageNavigator } from './PageNavigator';

interface PlayerBarProps {
  tts: SmartTTSHook;
  fileName: string;
  currentPage: number;
  totalPages: number;
  onPrevPage: () => void;
  onNextPage: () => void;
  onPageJump: (page: number) => void;
  onTogglePlay: () => void;
  isListening?: boolean;
  onToggleListening?: () => void;
  // Library & Bookmarks
  onFileUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenHistory?: () => void;
  historyCount?: number;
  isBookmarked?: boolean;
  onToggleBookmark?: () => void;
  // Unified Settings & Sleep Timer Indicator
  onOpenSettings: () => void;
  sleepTimer?: SleepTimerState;
  // TV / Projection Mode
  isTVMode?: boolean;
  onToggleTVMode?: () => void;
  // Theme & Collapse
  theme?: ReadingTheme;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

export const PlayerBar: React.FC<PlayerBarProps> = ({
  tts,
  fileName,
  currentPage,
  totalPages,
  onPrevPage,
  onNextPage,
  onPageJump,
  onTogglePlay,
  isListening = false,
  onToggleListening,
  onFileUpload,
  onOpenHistory,
  historyCount = 0,
  isBookmarked = false,
  onToggleBookmark,
  onOpenSettings,
  sleepTimer,
  isTVMode = false,
  onToggleTVMode,
  theme = 'clean',
  isCollapsed = false,
  onToggleCollapse,
}) => {
  // Gesture & Drag state for pulling handle up / down
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const startYRef = useRef<number | null>(null);
  const hasMovedRef = useRef<boolean>(false);

  const handleTouchStart = (e: React.TouchEvent) => {
    startYRef.current = e.touches[0].clientY;
    hasMovedRef.current = false;
    setIsDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (startYRef.current === null) return;
    const deltaY = e.touches[0].clientY - startYRef.current;
    if (Math.abs(deltaY) > 8) hasMovedRef.current = true;
    if (isCollapsed) {
      if (deltaY < 0) setDragOffset(Math.max(-110, deltaY));
    } else {
      if (deltaY > 0) setDragOffset(Math.min(110, deltaY));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (startYRef.current !== null) {
      const deltaY = e.changedTouches[0].clientY - startYRef.current;
      if (!hasMovedRef.current || Math.abs(deltaY) < 12) {
        onToggleCollapse?.();
      } else if (isCollapsed && deltaY < -20) {
        onToggleCollapse?.();
      } else if (!isCollapsed && deltaY > 20) {
        onToggleCollapse?.();
      }
    }
    startYRef.current = null;
    hasMovedRef.current = false;
    setIsDragging(false);
    setDragOffset(0);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    startYRef.current = e.clientY;
    hasMovedRef.current = false;
    setIsDragging(true);

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (startYRef.current === null) return;
      const deltaY = moveEvent.clientY - startYRef.current;
      if (Math.abs(deltaY) > 6) hasMovedRef.current = true;
      if (isCollapsed) {
        if (deltaY < 0) setDragOffset(Math.max(-110, deltaY));
      } else {
        if (deltaY > 0) setDragOffset(Math.min(110, deltaY));
      }
    };

    const onMouseUp = (upEvent: MouseEvent) => {
      if (startYRef.current !== null && hasMovedRef.current) {
        const deltaY = upEvent.clientY - startYRef.current;
        if (isCollapsed && deltaY < -20) onToggleCollapse?.();
        else if (!isCollapsed && deltaY > 20) onToggleCollapse?.();
      }
      startYRef.current = null;
      setIsDragging(false);
      setDragOffset(0);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      setTimeout(() => {
        hasMovedRef.current = false;
      }, 50);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const progress = tts.totalLength > 0 ? Math.min(100, (tts.currentGlobalIndex / tts.totalLength) * 100) : 0;

  const getTransformStyle = () => {
    if (isDragging) {
      if (isCollapsed) {
        return `translateY(calc(100% + 16px + ${Math.min(0, dragOffset)}px))`;
      }
      return `translateY(${Math.max(0, dragOffset)}px)`;
    }
    return isCollapsed ? 'translateY(calc(100% + 16px))' : 'translateY(0)';
  };

  const iconBtn =
    theme === 'dark'
      ? 'text-stone-300 hover:text-white hover:bg-white/10'
      : theme === 'sepia'
      ? 'text-[#4c3823] hover:text-[#24160a] hover:bg-[#9a5b25]/15'
      : 'text-stone-600 hover:text-stone-950 hover:bg-stone-900/8';

  const dividerColor =
    theme === 'dark' ? 'bg-white/10' : theme === 'sepia' ? 'bg-[#d5c19e]' : 'bg-stone-200';

  return (
    <footer
      style={{ transform: getTransformStyle() }}
      className="fixed bottom-3 sm:bottom-4 left-0 right-0 z-40 px-2.5 sm:px-4 pointer-events-none transition-transform duration-300 ease-out will-change-transform flex justify-center"
    >
      <div className="relative w-full max-w-2xl pointer-events-auto">
        {/* Discreet Floating Pull Handle */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (hasMovedRef.current) return;
            onToggleCollapse?.();
          }}
          onMouseDown={handleMouseDown}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          className={`absolute -top-6 left-1/2 -translate-x-1/2 w-28 h-6 flex items-center justify-center cursor-pointer touch-none group z-30 transition-opacity duration-300 ${
            isTVMode && isCollapsed ? 'opacity-10 hover:opacity-100' : 'opacity-100'
          }`}
          title={isCollapsed ? "Expandir controles (Alt+P)" : "Recolher controles (Alt+P)"}
          aria-label={isCollapsed ? "Expandir barra de leitura" : "Recolher barra de leitura"}
        >
          <div
            className={`w-12 h-1.5 rounded-full transition-all duration-200 shadow-sm ${
              theme === 'dark'
                ? 'bg-stone-500/80 group-hover:bg-amber-400 group-hover:w-16'
                : theme === 'sepia'
                ? 'bg-[#b59c74] group-hover:bg-[#9a5b25] group-hover:w-16'
                : 'bg-stone-400/80 group-hover:bg-stone-800 group-hover:w-16'
            }`}
          />
        </button>

        {/* Focus / Cinema Translucent Floating Pill Dock */}
        <div
          className={`rounded-3xl sm:rounded-full border shadow-2xl backdrop-blur-xl overflow-hidden transition-colors ${
            theme === 'dark'
              ? 'bg-[#13161f]/88 border-white/12 text-[#e8e6df] shadow-black/60'
              : theme === 'sepia'
              ? 'bg-[#f8f1e2]/92 border-[#d8c5a3] text-[#2e2115] shadow-[#594126]/15'
              : 'bg-white/90 border-stone-200/90 text-stone-900 shadow-stone-900/10'
          }`}
        >
          {/* Clickable Slim Audio Progress Track inside Top Edge of Pill */}
          <div
            className={`w-full h-1 cursor-pointer overflow-hidden ${
              theme === 'dark' ? 'bg-white/5' : theme === 'sepia' ? 'bg-[#e3d3b8]' : 'bg-stone-200/70'
            }`}
            onClick={(e) => {
              if (tts.totalLength > 0) {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                tts.jumpToIndex(Math.floor(ratio * tts.totalLength));
              }
            }}
            title="Clique para saltar no áudio da página"
          >
            <div
              className={`h-full transition-all duration-150 ${
                theme === 'dark' ? 'bg-amber-400' : theme === 'sepia' ? 'bg-[#9a5b25]' : 'bg-stone-900'
              }`}
              style={{ width: `${progress}%` }}
            />
          </div>

          {/* Essential Controls Row */}
          <div className="px-2.5 sm:px-4 py-2 flex items-center justify-between gap-2 overflow-x-auto flex-nowrap touch-pan-x [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
            {/* LEFT: Open, History & Page Navigator */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <label
                className={`p-2 rounded-full transition cursor-pointer active:scale-95 shrink-0 ${iconBtn}`}
                title="Abrir livro (PDF ou EPUB)"
                aria-label="Abrir livro ou documento"
              >
                <Upload size={16} />
                <input
                  type="file"
                  accept=".pdf,.epub"
                  onChange={onFileUpload}
                  className="hidden"
                />
              </label>

              {onOpenHistory && (
                <button
                  type="button"
                  onClick={onOpenHistory}
                  className={`p-2 rounded-full transition active:scale-95 relative shrink-0 ${iconBtn}`}
                  title={`Histórico de leituras (${historyCount}) • Alt+H`}
                  aria-label="Abrir histórico de leituras"
                >
                  <Clock size={16} />
                  {historyCount > 0 && (
                    <span
                      className={`absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-mono font-bold flex items-center justify-center ${
                        theme === 'dark'
                          ? 'bg-amber-400 text-stone-950'
                          : theme === 'sepia'
                          ? 'bg-[#9a5b25] text-white'
                          : 'bg-stone-900 text-white'
                      }`}
                    >
                      {historyCount}
                    </span>
                  )}
                </button>
              )}

              <PageNavigator
                currentPage={currentPage}
                totalPages={totalPages}
                theme={theme}
                onPrevPage={onPrevPage}
                onNextPage={onNextPage}
                onPageChange={onPageJump}
              />
            </div>

            {/* CENTER: Protagonist Playback Controls */}
            <div className="flex items-center justify-center shrink-0">
              <PlaybackControls
                isPlaying={tts.state.isPlaying}
                isPaused={tts.state.isPaused}
                isLoadingAudio={tts.state.isLoadingAudio}
                theme={theme}
                onPlayPause={onTogglePlay}
                onStop={tts.stop}
                onPrevious={() => tts.skipParagraph('prev')}
                onNext={() => tts.skipParagraph('next')}
                hasPrevious={tts.totalLength > 0 && tts.currentGlobalIndex > 0}
                hasNext={tts.totalLength > 0 && tts.currentGlobalIndex < tts.totalLength - 1}
              />
            </div>

            {/* RIGHT: Bookmark, Mic, TV Mode, Unified Settings & Collapse */}
            <div className="flex items-center gap-1 shrink-0">
              {onToggleBookmark && (
                <button
                  type="button"
                  onClick={onToggleBookmark}
                  className={`p-2 rounded-full transition active:scale-95 shrink-0 ${
                    isBookmarked
                      ? 'bg-amber-500 text-stone-950 shadow-sm'
                      : iconBtn
                  }`}
                  title={isBookmarked ? "Remover marcador (Alt+M)" : "Marcar página (Alt+M)"}
                  aria-label={isBookmarked ? "Remover marcador" : "Adicionar marcador"}
                >
                  <BookmarkIcon size={16} className={isBookmarked ? 'fill-current' : ''} />
                </button>
              )}

              {onToggleListening && (
                <button
                  type="button"
                  onClick={onToggleListening}
                  className={`p-2 rounded-full transition active:scale-95 shrink-0 ${
                    isListening
                      ? 'bg-rose-500 text-white animate-pulse shadow-sm'
                      : iconBtn
                  }`}
                  title={isListening ? "Desativar comandos por voz" : "Ativar comandos por voz"}
                  aria-label={isListening ? "Desativar microfone" : "Ativar microfone"}
                >
                  {isListening ? <Mic size={16} /> : <MicOff size={16} />}
                </button>
              )}

              {onToggleTVMode && (
                <button
                  type="button"
                  onClick={onToggleTVMode}
                  className={`p-2 rounded-full transition active:scale-95 shrink-0 ${
                    isTVMode
                      ? 'bg-emerald-500 text-stone-950 shadow-sm'
                      : iconBtn
                  }`}
                  title={isTVMode ? "Sair do Modo TV (Alt+T)" : "Ativar Modo TV / Projeção (Alt+T)"}
                  aria-label={isTVMode ? "Sair do Modo TV" : "Ativar Modo TV"}
                  aria-pressed={isTVMode}
                >
                  <Tv size={16} />
                </button>
              )}

              <div className={`w-px h-5 mx-0.5 shrink-0 ${dividerColor}`} />

              {/* Unified Settings Hub Button */}
              <button
                type="button"
                onClick={onOpenSettings}
                className={`p-2 rounded-full transition active:scale-95 relative flex items-center gap-1 shrink-0 ${
                  sleepTimer?.isActive
                    ? theme === 'dark'
                      ? 'bg-amber-400/20 text-amber-300'
                      : theme === 'sepia'
                      ? 'bg-[#9a5b25]/20 text-[#8a4d19]'
                      : 'bg-stone-900/10 text-stone-900'
                    : iconBtn
                }`}
                title={`Configurações (Visual, Voz ${tts.state.rate.toFixed(1)}x, TV, Comandos) • Alt+V`}
                aria-label="Abrir configurações completas"
              >
                <Settings size={16} />
                {sleepTimer?.isActive && (
                  <span className="font-mono text-[10px] font-bold flex items-center gap-0.5 pr-0.5">
                    <Timer size={10} />
                    {sleepTimer.formattedRemaining}
                  </span>
                )}
              </button>

              {onToggleCollapse && (
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  className={`p-2 rounded-full transition active:scale-95 shrink-0 ${iconBtn}`}
                  title="Recolher barra (Alt+P)"
                  aria-label="Recolher barra de controles"
                >
                  <ChevronDown size={16} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
};
