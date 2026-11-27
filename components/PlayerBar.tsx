import React, { useState, useRef } from 'react';
import {
  Mic, MicOff, Maximize, Minimize, ZoomIn, ZoomOut, HelpCircle, Monitor,
  Bookmark as BookmarkIcon, BookMarked, Sliders, ChevronDown,
  Upload, Clock, RotateCcw, Timer, Eraser, Tv, Settings2
} from 'lucide-react';
import { SmartTTSHook, ReadingTheme } from '../types';
import { SleepTimerState } from '../hooks/useSleepTimer';
import { PlaybackControls } from './PlaybackControls';
import { PageNavigator } from './PageNavigator';
import { SpeedSlider } from './SpeedSlider';
import { ThemePicker } from './ThemePicker';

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
  // File Upload & History Controls
  onFileUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenHistory?: () => void;
  historyCount?: number;
  // Bookmark Controls
  isBookmarked?: boolean;
  bookmarksCount?: number;
  onToggleBookmark?: () => void;
  onOpenBookmarks?: () => void;
  // TTS Settings Modal & Sleep Timer
  onOpenTTSSettings?: () => void;
  sleepTimer?: SleepTimerState;
  // View & Theme Controls
  scale: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitScreen: () => void;
  isFullScreen: boolean;
  onToggleFullScreen: () => void;
  onOpenHelp: () => void;
  theme?: ReadingTheme;
  onThemeChange?: (theme: ReadingTheme) => void;
  fontSizeScale?: number;
  onFontSizeScaleChange?: (scale: number) => void;
  removeEpubBackground?: boolean;
  onToggleRemoveEpubBackground?: () => void;
  // TV / Projection Mode Controls
  isTVMode?: boolean;
  onToggleTVMode?: () => void;
  onOpenTVModeConfig?: () => void;
  // Collapse / Expand Controls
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
  bookmarksCount = 0,
  onToggleBookmark,
  onOpenBookmarks,
  onOpenTTSSettings,
  sleepTimer,
  scale,
  onZoomIn,
  onZoomOut,
  onFitScreen,
  isFullScreen,
  onToggleFullScreen,
  onOpenHelp,
  theme = 'clean',
  onThemeChange,
  fontSizeScale = 1.15,
  onFontSizeScaleChange,
  removeEpubBackground = false,
  onToggleRemoveEpubBackground,
  isTVMode = false,
  onToggleTVMode,
  onOpenTVModeConfig,
  isCollapsed = false,
  onToggleCollapse
}) => {
  const [showSleepMenu, setShowSleepMenu] = useState(false);
  const isEpub = fileName.toLowerCase().endsWith('.epub');
  const isPdf = fileName.toLowerCase().endsWith('.pdf');

  // Gesture & Drag state for pulling up / down
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const startYRef = useRef<number | null>(null);
  const hasMovedRef = useRef<boolean>(false);

  // Touch Gesture: Dragging handle to collapse/expand
  const handleTouchStart = (e: React.TouchEvent) => {
    startYRef.current = e.touches[0].clientY;
    hasMovedRef.current = false;
    setIsDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (startYRef.current === null) return;
    const currentY = e.touches[0].clientY;
    const deltaY = currentY - startYRef.current;

    if (Math.abs(deltaY) > 8) {
      hasMovedRef.current = true;
    }

    if (isCollapsed) {
      if (deltaY < 0) setDragOffset(Math.max(-120, deltaY));
    } else {
      if (deltaY > 0) setDragOffset(Math.min(120, deltaY));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (startYRef.current !== null) {
      const endY = e.changedTouches[0].clientY;
      const deltaY = endY - startYRef.current;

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

  // Mouse drag handler for desktop handle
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
        if (deltaY < 0) setDragOffset(Math.max(-120, deltaY));
      } else {
        if (deltaY > 0) setDragOffset(Math.min(120, deltaY));
      }
    };

    const onMouseUp = (upEvent: MouseEvent) => {
      if (startYRef.current !== null && hasMovedRef.current) {
        const deltaY = upEvent.clientY - startYRef.current;
        if (isCollapsed && deltaY < -20) {
          onToggleCollapse?.();
        } else if (!isCollapsed && deltaY > 20) {
          onToggleCollapse?.();
        }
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
        return `translateY(calc(100% - 14px + ${Math.min(0, dragOffset)}px))`;
      } else {
        return `translateY(${Math.max(0, dragOffset)}px)`;
      }
    }
    return isCollapsed ? 'translateY(calc(100% - 14px))' : 'translateY(0)';
  };

  const btnBase =
    theme === 'dark'
      ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
      : theme === 'sepia'
      ? 'bg-[#ede0c8] text-[#554029] border-[#d8c5a4] hover:bg-[#e4d4b8]'
      : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200';

  return (
    <>
      {/* Sleep Timer Popover (Rendered outside overflow-x-auto so it never clips) */}
      {showSleepMenu && sleepTimer && (
        <div className="fixed inset-0 z-[55]" onClick={() => setShowSleepMenu(false)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className={`fixed bottom-20 right-4 w-52 rounded-2xl shadow-2xl border p-3 animate-in fade-in slide-in-from-bottom-2 duration-150 ${
              theme === 'dark'
                ? 'bg-[#1a1d26] border-slate-700 text-slate-100'
                : theme === 'sepia'
                ? 'bg-[#fbf0d9] border-[#d8c5a4] text-[#3d2e1e]'
                : 'bg-white border-slate-200 text-slate-800'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold flex items-center gap-1.5">
                <Timer size={14} className="text-blue-500" />
                Temporizador de Sono
              </span>
              {sleepTimer.isActive && (
                <span className="text-[11px] font-mono font-bold text-blue-500">
                  {sleepTimer.formattedRemaining}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {[15, 30, 45, 60].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => {
                    sleepTimer.setMinutes(mins);
                    setShowSleepMenu(false);
                  }}
                  className={`py-1.5 px-2 rounded-lg text-xs font-semibold border transition active:scale-95 ${btnBase}`}
                >
                  {mins} min
                </button>
              ))}
            </div>
            {sleepTimer.isActive && (
              <button
                type="button"
                onClick={() => {
                  sleepTimer.cancel();
                  setShowSleepMenu(false);
                }}
                className="w-full mt-2 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 transition"
              >
                Desativar temporizador
              </button>
            )}
          </div>
        </div>
      )}

      {/* Primary Sticky Bottom Player Bar */}
      <footer
        style={{ transform: getTransformStyle() }}
        className={`fixed bottom-0 left-0 right-0 z-40 backdrop-blur-md border-t shadow-2xl transition-transform duration-300 ease-out will-change-transform ${
          theme === 'dark'
            ? 'bg-[#13151b]/95 border-slate-800 text-slate-100'
            : theme === 'sepia'
            ? 'bg-[#f8eedb]/95 border-[#decbb0] text-[#3b2d1d]'
            : 'bg-white/95 border-slate-200/90 text-slate-800'
        }`}
      >
        {/* Drag / Expand / Collapse Handle on top of Player Bar */}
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
          className={`absolute -top-5 left-1/2 -translate-x-1/2 w-36 h-6 flex items-center justify-center cursor-pointer touch-none group z-30 transition-opacity duration-300 ${
            isTVMode && isCollapsed ? 'opacity-10 hover:opacity-100' : 'opacity-100'
          }`}
          title={isCollapsed ? "Clique para expandir a barra de leitura (Alt+P)" : "Clique para recolher a barra (Alt+P)"}
          aria-label={isCollapsed ? "Expandir barra de leitura" : "Recolher barra de leitura"}
        >
          <div
            className={`w-14 h-2 rounded-full transition-all duration-200 shadow-sm ${
              theme === 'dark'
                ? 'bg-slate-500/90 group-hover:bg-blue-400 group-hover:w-20 group-hover:h-2.5'
                : theme === 'sepia'
                ? 'bg-[#bfa780] group-hover:bg-[#8c6b40] group-hover:w-20 group-hover:h-2.5'
                : 'bg-slate-400 group-hover:bg-blue-600 group-hover:w-20 group-hover:h-2.5'
            }`}
          />
        </button>

        {/* Top Reading Progress Bar */}
        <div
          className="w-full h-1.5 bg-slate-200/60 dark:bg-slate-700/60 cursor-pointer overflow-hidden group"
          onClick={(e) => {
            if (tts.totalLength > 0) {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const targetIndex = Math.floor(ratio * tts.totalLength);
              tts.jumpToIndex(targetIndex);
            }
          }}
          title="Clique para saltar no áudio da página"
        >
          <div
            className="h-full bg-blue-600 dark:bg-blue-400 group-hover:bg-blue-500 transition-all duration-150"
            style={{ width: `${progress}%` }}
          />
        </div>

        <div className="w-full max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex items-center justify-between gap-3 overflow-x-auto flex-nowrap touch-pan-x [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
          {/* SECTION 1: Open Document, History & Page Navigator */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Open / Upload Document Button */}
            <label
              className={`p-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer border shadow-2xs active:scale-95 shrink-0 ${
                theme === 'dark'
                  ? 'bg-blue-600/25 hover:bg-blue-600/40 text-blue-300 border-blue-500/40 hover:border-blue-400'
                  : theme === 'sepia'
                  ? 'bg-[#e8d7bb] hover:bg-[#dfcca8] text-[#4a3520] border-[#c8b390]'
                  : 'bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200'
              }`}
              title="Abrir livro ou documento (PDF ou EPUB)"
              aria-label="Abrir livro ou documento"
            >
              <Upload size={15} className="shrink-0" />
              <span className="hidden sm:inline">Abrir</span>
              <input
                type="file"
                accept=".pdf,.epub"
                onChange={onFileUpload}
                className="hidden"
              />
            </label>

            {/* History Button */}
            {onOpenHistory && (
              <button
                type="button"
                onClick={onOpenHistory}
                className={`p-1.5 px-2 rounded-lg text-xs font-semibold flex items-center gap-1 transition border shadow-2xs active:scale-95 shrink-0 ${btnBase}`}
                title="Histórico de leituras (Alt+H)"
                aria-label="Abrir histórico de leituras"
              >
                <Clock size={15} className={theme === 'dark' ? 'text-indigo-400' : 'text-indigo-600'} />
                {historyCount > 0 && (
                  <span className="font-mono text-[10px] font-bold opacity-80">
                    {historyCount}
                  </span>
                )}
              </button>
            )}

            <div className="min-w-0 hidden lg:block">
              <p className="text-xs font-semibold truncate max-w-[130px]" title={fileName}>
                {fileName || "Nenhum arquivo"}
              </p>
            </div>

            {/* Interactive Page Navigator (with direct page jump input) */}
            <PageNavigator
              currentPage={currentPage}
              totalPages={totalPages}
              theme={theme}
              onPrevPage={onPrevPage}
              onNextPage={onNextPage}
              onPageChange={onPageJump}
            />
          </div>

          {/* SECTION 2: Center Speech Controls */}
          <div className="flex items-center justify-center shrink-0">
            <PlaybackControls
              isPlaying={tts.state.isPlaying}
              isPaused={tts.state.isPaused}
              theme={theme}
              onPlayPause={onTogglePlay}
              onStop={tts.stop}
              onPrevious={() => tts.skipParagraph('prev')}
              onNext={() => tts.skipParagraph('next')}
              hasPrevious={tts.totalLength > 0 && tts.currentGlobalIndex > 0}
              hasNext={tts.totalLength > 0 && tts.currentGlobalIndex < tts.totalLength - 1}
            />
          </div>

          {/* SECTION 3: Right Controls & Modular Theme/Speed Pickers */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Speed Slider */}
            <div className="flex items-center shrink-0">
              <SpeedSlider
                rate={tts.state.rate}
                theme={theme}
                onRateChange={tts.setRate}
              />
            </div>

            {/* Compact Voice Settings Icon */}
            {onOpenTTSSettings && (
              <button
                type="button"
                onClick={onOpenTTSSettings}
                className={`p-1.5 rounded-lg text-xs font-semibold flex items-center justify-center transition border shadow-2xs active:scale-95 shrink-0 ${
                  theme === 'dark'
                    ? 'bg-slate-800 hover:bg-slate-700 text-indigo-400 border-slate-700 hover:text-indigo-300'
                    : theme === 'sepia'
                    ? 'bg-[#ede0c8] hover:bg-[#e4d4b8] text-[#704d1c] border-[#d8c5a4]'
                    : 'bg-slate-100 hover:bg-slate-200/80 text-indigo-600 border-slate-200'
                }`}
                title="Configurações de Voz (Alt+V)"
                aria-label="Abrir configurações de voz"
              >
                <Sliders size={16} />
              </button>
            )}

            {/* Sleep Timer Button */}
            {sleepTimer && (
              <button
                type="button"
                onClick={() => setShowSleepMenu((prev) => !prev)}
                className={`p-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition border shadow-2xs active:scale-95 shrink-0 ${
                  sleepTimer.isActive
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : btnBase
                }`}
                title="Temporizador de sono"
                aria-label="Configurar temporizador de sono"
              >
                <Timer size={15} />
                {sleepTimer.isActive && (
                  <span className="font-mono text-[10px] font-bold">
                    {sleepTimer.formattedRemaining}
                  </span>
                )}
              </button>
            )}

            {/* Compact Themes in Bar */}
            {onThemeChange && (
              <div className="flex shrink-0">
                <ThemePicker theme={theme} onThemeChange={onThemeChange} compact={true} />
              </div>
            )}

            {/* Toggle Bookmark Current Page */}
            {onToggleBookmark && (
              <button
                type="button"
                onClick={onToggleBookmark}
                className={`p-1.5 rounded-lg transition border shadow-2xs active:scale-95 shrink-0 ${
                  isBookmarked ? 'bg-amber-500 border-amber-600 text-white' : btnBase
                }`}
                title={isBookmarked ? "Remover marcador desta página (Alt+M)" : "Marcar esta página (Alt+M)"}
                aria-label={isBookmarked ? "Remover marcador" : "Adicionar marcador"}
              >
                <BookmarkIcon size={16} className={isBookmarked ? "fill-current" : ""} />
              </button>
            )}

            {/* Open Bookmarks List Drawer */}
            {onOpenBookmarks && (
              <button
                type="button"
                onClick={onOpenBookmarks}
                className={`p-1.5 px-2 rounded-lg text-xs font-semibold flex items-center gap-1 transition border shadow-2xs active:scale-95 shrink-0 ${btnBase}`}
                title="Ver lista de marcadores (Alt+B)"
                aria-label="Abrir lista de marcadores"
              >
                <BookMarked size={15} className={theme === 'dark' ? 'text-amber-400' : 'text-amber-600'} />
                {bookmarksCount > 0 && (
                  <span className="font-mono text-[10px] font-bold opacity-80">
                    {bookmarksCount}
                  </span>
                )}
              </button>
            )}

            {/* Voice Command / Mic Button */}
            {onToggleListening && (
              <button
                type="button"
                onClick={onToggleListening}
                className={`p-1.5 rounded-lg transition border shadow-2xs active:scale-95 shrink-0 ${
                  isListening ? 'bg-red-500 border-red-600 text-white animate-pulse' : btnBase
                }`}
                title={isListening ? "Desativar comandos por voz" : "Ativar comandos por voz"}
                aria-label={isListening ? "Desativar microfone" : "Ativar microfone"}
              >
                {isListening ? <Mic size={16} /> : <MicOff size={16} />}
              </button>
            )}

            {/* EPUB Background Removal & Font Size Controls */}
            {isEpub && onToggleRemoveEpubBackground && (
              <button
                type="button"
                onClick={onToggleRemoveEpubBackground}
                className={`p-1.5 rounded-lg transition border shadow-2xs active:scale-95 shrink-0 ${
                  removeEpubBackground
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : btnBase
                }`}
                title={
                  removeEpubBackground
                    ? "Restaurar cor de fundo da página (EPUB)"
                    : "Remover marcação de cor de fundo da página (EPUB)"
                }
                aria-label="Alternar cor de fundo da página EPUB"
                aria-pressed={removeEpubBackground}
              >
                <Eraser size={15} />
              </button>
            )}

            {isEpub && onFontSizeScaleChange && (
              <div
                className={`flex items-center gap-1 p-1 rounded-lg border shrink-0 ${
                  theme === 'dark' ? 'bg-slate-800/50 border-slate-700/80' : 'bg-slate-100 border-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onFontSizeScaleChange(Math.max(0.75, fontSizeScale - 0.15))}
                  className={`p-1 rounded-md transition active:scale-95 ${
                    theme === 'dark' ? 'hover:bg-slate-700 text-slate-300' : 'hover:bg-slate-200 text-slate-700'
                  }`}
                  title="Diminuir tamanho do texto"
                  aria-label="Diminuir fonte"
                >
                  <ZoomOut size={15} />
                </button>

                <span className="font-mono text-[11px] font-bold px-1 min-w-[38px] text-center" title="Tamanho da fonte">
                  {Math.round(fontSizeScale * 105)}%
                </span>

                <button
                  type="button"
                  onClick={() => onFontSizeScaleChange(Math.min(3.5, fontSizeScale + 0.15))}
                  className={`p-1 rounded-md transition active:scale-95 ${
                    theme === 'dark' ? 'hover:bg-slate-700 text-slate-300' : 'hover:bg-slate-200 text-slate-700'
                  }`}
                  title="Aumentar tamanho do texto"
                  aria-label="Aumentar fonte"
                >
                  <ZoomIn size={15} />
                </button>

                <div className={`w-px h-4 self-center mx-0.5 ${theme === 'dark' ? 'bg-slate-700' : 'bg-slate-200'}`} />
                <button
                  type="button"
                  onClick={() => onFontSizeScaleChange(1.15)}
                  className={`p-1 rounded-md transition active:scale-95 ${
                    theme === 'dark' ? 'hover:bg-slate-700 text-slate-300' : 'hover:bg-slate-200 text-slate-700'
                  }`}
                  title="Restaurar tamanho padrão"
                  aria-label="Tamanho padrão"
                >
                  <RotateCcw size={14} />
                </button>
              </div>
            )}

            {/* Zoom Controls for PDF */}
            {(!fileName || isPdf) && (
              <div
                className={`flex items-center gap-1 p-1 rounded-lg border shrink-0 ${
                  theme === 'dark' ? 'bg-slate-800/50 border-slate-700/80' : 'bg-slate-100 border-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={onZoomOut}
                  className={`p-1 rounded-md transition active:scale-95 ${
                    theme === 'dark' ? 'hover:bg-slate-700 text-slate-300' : 'hover:bg-slate-200 text-slate-700'
                  }`}
                  title="Diminuir Zoom (PDF)"
                  aria-label="Diminuir zoom"
                >
                  <ZoomOut size={15} />
                </button>

                <span className="font-mono text-[11px] font-bold px-1 min-w-[38px] text-center" title="Zoom atual">
                  {Math.round(scale * 100)}%
                </span>

                <button
                  type="button"
                  onClick={onZoomIn}
                  className={`p-1 rounded-md transition active:scale-95 ${
                    theme === 'dark' ? 'hover:bg-slate-700 text-slate-300' : 'hover:bg-slate-200 text-slate-700'
                  }`}
                  title="Aumentar Zoom (PDF)"
                  aria-label="Aumentar zoom"
                >
                  <ZoomIn size={15} />
                </button>

                {onFitScreen && (
                  <>
                    <div className={`w-px h-4 self-center mx-0.5 ${theme === 'dark' ? 'bg-slate-700' : 'bg-slate-200'}`} />
                    <button
                      type="button"
                      onClick={onFitScreen}
                      className={`p-1 rounded-md transition active:scale-95 ${
                        theme === 'dark' ? 'hover:bg-slate-700 text-blue-400' : 'hover:bg-slate-200 text-blue-600'
                      }`}
                      title="Ajustar Zoom à Largura da Tela"
                      aria-label="Ajustar zoom à tela"
                    >
                      <Monitor size={14} />
                    </button>
                  </>
                )}
              </div>
            )}

            {/* TV / Projection Mode Quick Toggle + Settings */}
            {onToggleTVMode && (
              <div
                className={`flex items-center rounded-lg border shadow-2xs shrink-0 overflow-hidden ${
                  isTVMode
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : theme === 'dark'
                    ? 'bg-slate-800 border-slate-700 text-slate-300'
                    : theme === 'sepia'
                    ? 'bg-[#ede0c8] border-[#d8c5a4] text-[#554029]'
                    : 'bg-slate-100 border-slate-200 text-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={onToggleTVMode}
                  className={`p-1.5 px-2 text-xs font-semibold flex items-center gap-1 transition active:scale-95 ${
                    isTVMode
                      ? 'hover:bg-emerald-700 text-white'
                      : theme === 'dark'
                      ? 'hover:bg-slate-700'
                      : theme === 'sepia'
                      ? 'hover:bg-[#e4d4b8]'
                      : 'hover:bg-slate-200'
                  }`}
                  title={isTVMode ? "Sair do Modo TV / Projeção (Alt+T)" : "Ativar Modo TV / Projeção (Alt+T)"}
                  aria-label={isTVMode ? "Sair do Modo TV" : "Ativar Modo TV"}
                  aria-pressed={isTVMode}
                >
                  <Tv size={15} />
                  <span className="hidden sm:inline text-[11px]">TV</span>
                </button>
                {onOpenTVModeConfig && (
                  <button
                    type="button"
                    onClick={onOpenTVModeConfig}
                    className={`p-1.5 border-l transition active:scale-95 ${
                      isTVMode
                        ? 'border-emerald-500 hover:bg-emerald-700 text-white'
                        : theme === 'dark'
                        ? 'border-slate-700 hover:bg-slate-700 text-slate-400 hover:text-slate-200'
                        : theme === 'sepia'
                        ? 'border-[#d8c5a4] hover:bg-[#e4d4b8] text-[#705536]'
                        : 'border-slate-200 hover:bg-slate-200 text-slate-500'
                    }`}
                    title="Configurar ajustes do Modo TV / Projeção"
                    aria-label="Configurar Modo TV"
                  >
                    <Settings2 size={13} />
                  </button>
                )}
              </div>
            )}

            {/* Help & Voice Commands Button */}
            <button
              type="button"
              onClick={onOpenHelp}
              className={`p-1.5 rounded-lg transition border shadow-2xs active:scale-95 flex items-center justify-center shrink-0 ${btnBase}`}
              title="Ajuda, Comandos de Voz e Atalhos"
              aria-label="Abrir ajuda e atalhos"
            >
              <HelpCircle size={16} />
            </button>

            {/* Fullscreen Toggle */}
            <button
              type="button"
              onClick={onToggleFullScreen}
              className={`p-1.5 rounded-lg transition border shadow-2xs active:scale-95 flex items-center justify-center shrink-0 ${btnBase}`}
              title={isFullScreen ? "Sair da tela cheia (F11)" : "Tela cheia (F11)"}
              aria-label={isFullScreen ? "Sair de tela cheia" : "Entrar em tela cheia"}
            >
              {isFullScreen ? <Minimize size={16} /> : <Maximize size={16} />}
            </button>

            {/* Retract / Collapse Toggle */}
            {onToggleCollapse && (
              <button
                type="button"
                onClick={onToggleCollapse}
                className={`p-1.5 rounded-lg transition border shadow-2xs active:scale-95 shrink-0 ${btnBase}`}
                title="Recolher barra de leitura (Alt+P)"
                aria-label="Recolher barra de controles"
              >
                <ChevronDown size={16} />
              </button>
            )}
          </div>
        </div>
      </footer>
    </>
  );
};
