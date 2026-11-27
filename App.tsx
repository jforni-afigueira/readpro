import React, { useState, useCallback, useEffect, useRef } from 'react';
import { 
  Upload, BookOpen, CheckCircle2, Clock, Tv, Settings, LogOut, Sun, Coffee, Moon, Sparkles, Maximize, X
} from 'lucide-react';
import { PDFViewer } from './components/PDFViewer';
import { EpubViewer } from './components/EpubViewer';
import { PlayerBar } from './components/PlayerBar';
import { BookmarksDrawer } from './components/BookmarksDrawer';
import { HistoryDrawer } from './components/HistoryDrawer';
import { SettingsModal, SettingsTab } from './components/SettingsModal';
import { DEFAULT_TV_MODE_CONFIG } from './components/TVModeModal';
import { useSmartTTS } from './hooks/useSmartTTS';
import { useVoiceCommands } from './hooks/useVoiceCommands';
import { useBookmarks } from './hooks/useBookmarks';
import { useWakeLock } from './hooks/useWakeLock';
import { useSleepTimer } from './hooks/useSleepTimer';
import { DocFormat, ReadingTheme, TVModeConfig } from './types';
import { 
  getLastReadBook, 
  saveBookToHistory, 
  updateReadingProgress, 
  loadBookFromHistory,
  getHistoryCount 
} from './utils/indexedDBStorage';

const App: React.FC = () => {
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState("");
  const [format, setFormat] = useState<DocFormat>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  
  // Theme & Font Customization States (with localStorage persistence)
  const [theme, setTheme] = useState<ReadingTheme>(() => {
    try {
      const saved = localStorage.getItem('leitor_reading_theme');
      if (saved === 'sepia' || saved === 'dark' || saved === 'clean') return saved;
    } catch {}
    return 'clean';
  });

  const [fontSizeScale, setFontSizeScale] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('leitor_font_size_scale');
      if (saved) {
        const parsed = parseFloat(saved);
        if (!isNaN(parsed) && parsed >= 0.7 && parsed <= 3.5) return parsed;
      }
    } catch {}
    return 1.15;
  });

  const handleThemeChange = useCallback((newTheme: ReadingTheme) => {
    setTheme(newTheme);
    try {
      localStorage.setItem('leitor_reading_theme', newTheme);
    } catch {}
  }, []);

  const handleFontSizeScaleChange = useCallback((newScale: number) => {
    const clamped = Math.max(0.75, Math.min(3.5, newScale));
    setFontSizeScale(clamped);
    try {
      localStorage.setItem('leitor_font_size_scale', clamped.toString());
    } catch {}
  }, []);

  const [removeEpubBackground, setRemoveEpubBackground] = useState<boolean>(() => {
    try {
      return localStorage.getItem('leitor_epub_remove_bg') === 'true';
    } catch {}
    return false;
  });

  const handleToggleRemoveEpubBackground = useCallback(() => {
    setRemoveEpubBackground(prev => {
      const next = !prev;
      try {
        localStorage.setItem('leitor_epub_remove_bg', String(next));
      } catch {}
      return next;
    });
  }, []);

  // View States & Modals
  const [scale, setScale] = useState(1.25);
  const pdfBaseWidthRef = useRef<number | null>(null);
  const savedCharOffsetRef = useRef<number>(0);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [isFooterCollapsed, setIsFooterCollapsed] = useState(false);
  const [isBookmarksOpen, setIsBookmarksOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('visual');
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isTVMode, setIsTVMode] = useState(false);
  const [showTVOverlay, setShowTVOverlay] = useState(false);
  const [needsTVFullscreenTap, setNeedsTVFullscreenTap] = useState(false);

  const openSettings = useCallback((tab: SettingsTab = 'visual') => {
    setSettingsTab(tab);
    setIsSettingsOpen(true);
  }, []);
  const tvOverlayTimerRef = useRef<number | null>(null);
  const isTVModeRef = useRef(false);
  const tvEnteredFullscreenRef = useRef(false);
  const preTvSnapshotRef = useRef<{
    fontSizeScale: number;
    scale: number;
    removeEpubBackground: boolean;
    isFooterCollapsed: boolean;
    theme: ReadingTheme;
  } | null>(null);

  const [tvConfig, setTvConfig] = useState<TVModeConfig>(() => {
    try {
      const saved = localStorage.getItem('leitor_tv_mode_config_v1');
      if (saved) {
        return { ...DEFAULT_TV_MODE_CONFIG, ...JSON.parse(saved) };
      }
    } catch {}
    return DEFAULT_TV_MODE_CONFIG;
  });

  const handleUpdateTvConfig = useCallback((updates: Partial<TVModeConfig>) => {
    setTvConfig(prev => {
      const next = { ...prev, ...updates };
      try {
        localStorage.setItem('leitor_tv_mode_config_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const handleResetTvConfig = useCallback(() => {
    setTvConfig(DEFAULT_TV_MODE_CONFIG);
    try {
      localStorage.setItem('leitor_tv_mode_config_v1', JSON.stringify(DEFAULT_TV_MODE_CONFIG));
    } catch {}
  }, []);

  useEffect(() => {
    isTVModeRef.current = isTVMode;
  }, [isTVMode]);
  const [historyCount, setHistoryCount] = useState(0);
  const [historyToast, setHistoryToast] = useState<string | null>(null);
  const historyToastTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastTouchTimeRef = useRef(0);
  const lastTouchStartNavigatedTimeRef = useRef(0);

  const tts = useSmartTTS();

  // Keep mobile screen awake while narrating so OS doesn't suspend Web Speech API
  useWakeLock(tts.state.isPlaying && !tts.state.isPaused);

  // Bookmarks management
  const {
    bookmarks,
    isCurrentPageBookmarked,
    currentPageBookmark,
    addBookmark,
    removeBookmark,
    toggleCurrentPageBookmark,
    updateBookmark,
    clearAllBookmarks,
    getNextBookmark,
    getPrevBookmark,
    announcement
  } = useBookmarks(fileName, currentPage);

  const showToast = useCallback((msg: string, duration = 3500) => {
    if (historyToastTimerRef.current) {
      clearTimeout(historyToastTimerRef.current);
    }
    setHistoryToast(msg);
    historyToastTimerRef.current = window.setTimeout(() => {
      setHistoryToast(null);
    }, duration);
  }, []);

  const sleepTimer = useSleepTimer(() => {
    if (tts.state.isPlaying) {
      tts.pause();
    }
    showToast('Temporizador de sono concluído. Leitura pausada.');
  });

  // Update history count in O(1) without loading PDF/EPUB blobs into memory
  const refreshHistoryCount = useCallback(async () => {
    try {
      const count = await getHistoryCount();
      setHistoryCount(count);
    } catch {}
  }, []);

  // 1. Restore last read book, page, and exact character position on mount
  useEffect(() => {
    const restoreLastSession = async () => {
      try {
        const lastSession = await getLastReadBook();
        if (lastSession && lastSession.file) {
          savedCharOffsetRef.current = lastSession.meta.charOffset || 0;
          setFile(lastSession.file);
          setFileName(lastSession.meta.fileName);
          setFormat(lastSession.meta.fileType);
          setCurrentPage(lastSession.meta.currentPage || 1);
          setTotalPages(lastSession.meta.totalPages || 0);

          showToast(`Leitura restaurada: "${lastSession.meta.fileName}" na pág. ${lastSession.meta.currentPage}`);
        }
        await refreshHistoryCount();
      } catch (err) {
        console.warn('Erro ao restaurar última leitura:', err);
      }
    };

    restoreLastSession();
  }, [refreshHistoryCount, showToast]);

  // 2. Automatically save lightweight reading progress when page changes (no blob rewrite!)
  useEffect(() => {
    if (fileName && currentPage > 0) {
      updateReadingProgress(fileName, currentPage, totalPages);
    }
  }, [fileName, currentPage, totalPages]);

  // 2.5 Periodically persist exact charOffset within the page/chapter while reading or paused
  useEffect(() => {
    if (!fileName || currentPage <= 0) return;
    if (!tts.state.isPlaying && !tts.state.isPaused) return;

    const timer = window.setTimeout(() => {
      updateReadingProgress(fileName, currentPage, totalPages, tts.currentGlobalIndex);
    }, 1500);

    return () => clearTimeout(timer);
  }, [fileName, currentPage, totalPages, tts.currentGlobalIndex, tts.state.isPlaying, tts.state.isPaused]);

  // Extract text snippet from current page
  const getCurrentPageSnippet = useCallback(() => {
    const bridge = document.getElementById('pdf-data-bridge');
    const text = bridge?.getAttribute('data-text') || "";
    return text.slice(0, 180);
  }, []);

  const handleFile = useCallback((f: File) => {
    tts.stop();
    savedCharOffsetRef.current = 0;
    pdfBaseWidthRef.current = null;
    setFile(f);
    setFileName(f.name);
    setCurrentPage(1);
    setIsBookmarksOpen(false);
    
    const ext = f.name.split('.').pop()?.toLowerCase();
    if (ext === 'pdf') {
      setFormat('pdf');
      saveBookToHistory(f, 1, 0, 0).then(() => refreshHistoryCount());
    } else if (ext === 'epub') {
      setFormat('epub');
      saveBookToHistory(f, 1, 0, 0).then(() => refreshHistoryCount());
    } else {
      alert("Formato inválido. Por favor, carregue um arquivo PDF ou EPUB.");
    }
  }, [tts, refreshHistoryCount]);

  const handleFileUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      handleFile(f);
      e.target.value = '';
    }
  }, [handleFile]);

  // Load a book selected from History Drawer
  const handleSelectBookFromHistory = useCallback(async (bookId: string) => {
    tts.stop();
    pdfBaseWidthRef.current = null;
    try {
      const bookData = await loadBookFromHistory(bookId);
      if (bookData && bookData.file) {
        savedCharOffsetRef.current = bookData.meta.charOffset || 0;
        setFile(bookData.file);
        setFileName(bookData.meta.fileName);
        setFormat(bookData.meta.fileType);
        setCurrentPage(bookData.meta.currentPage || 1);
        setTotalPages(bookData.meta.totalPages || 0);

        showToast(`Retomando: "${bookData.meta.fileName}" na pág. ${bookData.meta.currentPage}`);
      }
    } catch (err) {
      console.warn('Erro ao carregar livro do histórico:', err);
    }
  }, [tts, showToast]);

  const onPageChange = useCallback((curr: number, total: number) => {
    setCurrentPage(curr);
    setTotalPages(total);
  }, []);

  // Robust Page Jump that respects boundaries
  const handlePageJump = useCallback((page: number) => {
    if (totalPages === 0 && page === 1) {
       tts.stop();
       savedCharOffsetRef.current = 0;
       setCurrentPage(1);
       return;
    }
    if (totalPages > 0) {
      const target = Math.max(1, Math.min(page, totalPages));
      if (target !== currentPage) {
        tts.stop();
        savedCharOffsetRef.current = 0;
        setCurrentPage(target);
        if (fileName) {
          updateReadingProgress(fileName, target, totalPages, 0);
        }
      }
    }
  }, [totalPages, currentPage, tts, fileName]);

  const handleGlobalDoubleClick = useCallback((e: React.MouseEvent) => {
    // Prevent mouse double clicks synthesized from double taps on mobile
    if (Date.now() - lastTouchStartNavigatedTimeRef.current < 1000) {
      return;
    }

    const target = e.target as HTMLElement;
    if (
      target.closest('button') || 
      target.closest('input') || 
      target.closest('a') || 
      target.closest('select') || 
      target.closest('footer') || 
      target.closest('.no-double-click')
    ) {
      return;
    }

    const screenWidth = window.innerWidth;
    const clickX = e.clientX;
    const sideWidth = screenWidth * 0.15;

    if (clickX < sideWidth) {
      e.preventDefault();
      handlePageJump(currentPage - 1);
      showToast("Página Anterior");
    } else if (clickX > screenWidth - sideWidth) {
      e.preventDefault();
      handlePageJump(currentPage + 1);
      showToast("Próxima Página");
    }
  }, [currentPage, handlePageJump, showToast]);

  const handleGlobalTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    
    const now = Date.now();
    const delay = now - lastTouchTimeRef.current;
    
    if (delay > 0 && delay < 300) {
      const touch = e.touches[0];
      const screenWidth = window.innerWidth;
      const clickX = touch.clientX;
      const sideWidth = screenWidth * 0.15;
      
      const target = e.target as HTMLElement;
      if (
        target.closest('button') || 
        target.closest('input') || 
        target.closest('a') || 
        target.closest('select') || 
        target.closest('footer') || 
        target.closest('.no-double-click')
      ) {
        return;
      }
      
      if (clickX < sideWidth) {
        if (e.cancelable) e.preventDefault();
        lastTouchStartNavigatedTimeRef.current = Date.now();
        handlePageJump(currentPage - 1);
        showToast("Página Anterior");
      } else if (clickX > screenWidth - sideWidth) {
        if (e.cancelable) e.preventDefault();
        lastTouchStartNavigatedTimeRef.current = Date.now();
        handlePageJump(currentPage + 1);
        showToast("Próxima Página");
      }
      lastTouchTimeRef.current = 0;
    } else {
      lastTouchTimeRef.current = now;
    }
  }, [currentPage, handlePageJump, showToast]);

  const togglePlay = useCallback(() => {
    if (tts.state.isPlaying && !tts.state.isPaused) {
      tts.pause();
    } else if (tts.state.isPaused) {
      tts.resume();
    } else if (tts.totalLength > 0) {
      // Resume from saved offset if restoring a session on this page/chapter, otherwise start at 0
      const resumeOffset =
        savedCharOffsetRef.current > 0 && savedCharOffsetRef.current < tts.totalLength - 10
          ? savedCharOffsetRef.current
          : 0;
      savedCharOffsetRef.current = 0;
      tts.play(undefined, resumeOffset);
    } else {
      const bridge = document.getElementById('pdf-data-bridge');
      const text = bridge?.getAttribute('data-text') || "";
      if (text) {
        tts.play(text, 0);
      }
    }
  }, [tts]);

  // --- View Control Handlers ---
  const computeFitScale = useCallback((baseWidth: number | null) => {
    if (!baseWidth || baseWidth <= 0) return 1.2;
    const availableWidth = Math.max(280, Math.min(window.innerWidth - 28, 960));
    const ideal = availableWidth / baseWidth;
    return Math.round(Math.max(0.55, Math.min(ideal, 1.8)) * 20) / 20;
  }, []);

  const handlePdfPageMetrics = useCallback((baseWidth: number) => {
    pdfBaseWidthRef.current = baseWidth;
    setScale(computeFitScale(baseWidth));
  }, [computeFitScale]);

  const handleZoomIn = useCallback(() => setScale(s => Math.min(Number((s + 0.2).toFixed(2)), 4.0)), []);
  const handleZoomOut = useCallback(() => setScale(s => Math.max(Number((s - 0.2).toFixed(2)), 0.5)), []);
  const handleFitScreen = useCallback(() => {
    setScale(computeFitScale(pdfBaseWidthRef.current));
  }, [computeFitScale]);
  
  const toggleFullScreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch((err) => {
        console.error(`Error enabling full-screen mode: ${err.message} (${err.name})`);
      });
    } else {
      document.exitFullscreen();
    }
  }, []);

  const flashTVOverlay = useCallback(() => {
    if (!isTVModeRef.current) return;
    setShowTVOverlay(true);
    if (tvOverlayTimerRef.current) {
      clearTimeout(tvOverlayTimerRef.current);
    }
    tvOverlayTimerRef.current = window.setTimeout(() => {
      setShowTVOverlay(false);
    }, 3000);
  }, []);

  const exitTVMode = useCallback(() => {
    if (!isTVModeRef.current) return;
    isTVModeRef.current = false;
    tvEnteredFullscreenRef.current = false;
    setIsTVMode(false);
    setShowTVOverlay(false);
    setNeedsTVFullscreenTap(false);
    if (tvOverlayTimerRef.current) {
      clearTimeout(tvOverlayTimerRef.current);
      tvOverlayTimerRef.current = null;
    }

    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }

    const snap = preTvSnapshotRef.current;
    if (snap) {
      setFontSizeScale(snap.fontSizeScale);
      setScale(snap.scale);
      setRemoveEpubBackground(snap.removeEpubBackground);
      setIsFooterCollapsed(snap.isFooterCollapsed);
      setTheme(snap.theme);
      preTvSnapshotRef.current = null;
    }
    showToast('Modo TV desativado — configurações restauradas.');
  }, [showToast]);

  const activateTVMode = useCallback((overrideConfig?: TVModeConfig) => {
    const cfg = overrideConfig || tvConfig;

    // Save current reading settings once so exiting TV mode restores everything cleanly
    if (!isTVModeRef.current) {
      preTvSnapshotRef.current = {
        fontSizeScale,
        scale,
        removeEpubBackground,
        isFooterCollapsed,
        theme,
      };
    }

    isTVModeRef.current = true;
    setIsTVMode(true);
    setNeedsTVFullscreenTap(false);

    if (cfg.useFullScreen && !document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement
        .requestFullscreen()
        .then(() => {
          tvEnteredFullscreenRef.current = true;
          setNeedsTVFullscreenTap(false);
        })
        .catch(() => {
          // Browsers block requestFullscreen() from asynchronous voice commands (requires user gesture)
          tvEnteredFullscreenRef.current = false;
          setNeedsTVFullscreenTap(true);
        });
    }

    if (cfg.collapseBar) {
      setIsFooterCollapsed(true);
    }

    if (cfg.removeBackground) {
      setRemoveEpubBackground(true);
    }

    if (cfg.preferredTheme !== 'keep') {
      setTheme(cfg.preferredTheme);
    }

    // Apply TV-friendly text size (EPUB) and zoom (PDF)
    setFontSizeScale(Math.max(0.75, Math.min(3.5, cfg.epubFontScale)));

    if (format === 'pdf') {
      if (cfg.pdfZoomScale > 0) {
        setScale(Math.max(0.75, Math.min(4.0, cfg.pdfZoomScale)));
      } else if (pdfBaseWidthRef.current && pdfBaseWidthRef.current > 0) {
        const tvWidth = Math.max(window.innerWidth, window.screen?.width || window.innerWidth) - 48;
        const autoTvScale = Math.round(Math.max(1.2, Math.min(tvWidth / pdfBaseWidthRef.current, 3.2)) * 20) / 20;
        setScale(autoTvScale);
      } else {
        setScale(1.8);
      }
    }

    flashTVOverlay();
    showToast('Modo TV ativado — mova o mouse ou pressione Esc para sair.', 2800);
  }, [tvConfig, fontSizeScale, scale, removeEpubBackground, isFooterCollapsed, theme, format, flashTVOverlay, showToast]);

  const handleQuickToggleTVMode = useCallback(() => {
    if (isTVModeRef.current) {
      exitTVMode();
    } else {
      activateTVMode();
    }
  }, [activateTVMode, exitTVMode]);

  // Sync fullscreen state with browser events; automatically restore settings if user leaves fullscreen via Esc
  useEffect(() => {
    const handler = () => {
      const nowFull = !!document.fullscreenElement;
      setIsFullScreen(nowFull);
      if (nowFull) {
        setNeedsTVFullscreenTap(false);
      }
      if (!nowFull && isTVModeRef.current && tvEnteredFullscreenRef.current) {
        exitTVMode();
      }
    };
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, [exitTVMode]);

  // Show discreet TV exit overlay briefly on pointer move while in TV Mode
  useEffect(() => {
    if (!isTVMode) return;
    const onMove = () => flashTVOverlay();
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMove);
      if (tvOverlayTimerRef.current) {
        clearTimeout(tvOverlayTimerRef.current);
      }
    };
  }, [isTVMode, flashTVOverlay]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyShortcuts = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      if (e.altKey && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        toggleCurrentPageBookmark(getCurrentPageSnippet());
      } else if (e.altKey && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault();
        setIsBookmarksOpen(prev => !prev);
      } else if (e.altKey && (e.key === 'h' || e.key === 'H')) {
        e.preventDefault();
        setIsHistoryOpen(prev => !prev);
      } else if (e.altKey && (e.key === 'v' || e.key === 'V')) {
        e.preventDefault();
        if (isSettingsOpen && settingsTab === 'voice') {
          setIsSettingsOpen(false);
        } else {
          openSettings('voice');
        }
      } else if (e.altKey && (e.key === 'p' || e.key === 'P')) {
        e.preventDefault();
        setIsFooterCollapsed(prev => !prev);
      } else if (e.altKey && (e.key === 't' || e.key === 'T')) {
        e.preventDefault();
        handleQuickToggleTVMode();
      } else if (e.altKey && (e.key === 'u' || e.key === 'U' || e.key === 'l' || e.key === 'L')) {
        e.preventDefault();
        fileInputRef.current?.click();
      } else if (e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        togglePlay();
      } else if (e.key === ' ' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        // Avoid double-triggering if a button currently has focus
        if (!(e.target instanceof HTMLButtonElement) && file) {
          e.preventDefault();
          togglePlay();
        }
      } else if (e.key === 'Escape') {
        if (isSettingsOpen) {
          setIsSettingsOpen(false);
        } else if (isBookmarksOpen) {
          setIsBookmarksOpen(false);
        } else if (isHistoryOpen) {
          setIsHistoryOpen(false);
        } else if (isTVMode) {
          e.preventDefault();
          exitTVMode();
        } else if (tts.state.isPlaying || tts.state.isPaused) {
          e.preventDefault();
          tts.stop();
        }
      } else if (e.key === 'ArrowLeft' && !e.ctrlKey && !e.metaKey && file) {
        e.preventDefault();
        tts.skipParagraph('prev');
      } else if (e.key === 'ArrowRight' && !e.ctrlKey && !e.metaKey && file) {
        e.preventDefault();
        tts.skipParagraph('next');
      } else if ((e.key === 'PageUp' || e.key === '[') && !e.ctrlKey && !e.metaKey && file) {
        e.preventDefault();
        handlePageJump(currentPage - 1);
      } else if ((e.key === 'PageDown' || e.key === ']') && !e.ctrlKey && !e.metaKey && file) {
        e.preventDefault();
        handlePageJump(currentPage + 1);
      }
    };

    window.addEventListener('keydown', handleKeyShortcuts);
    return () => window.removeEventListener('keydown', handleKeyShortcuts);
  }, [
    toggleCurrentPageBookmark,
    getCurrentPageSnippet,
    togglePlay,
    handlePageJump,
    currentPage,
    file,
    tts,
    isSettingsOpen,
    settingsTab,
    openSettings,
    isBookmarksOpen,
    isHistoryOpen,
    isTVMode,
    handleQuickToggleTVMode,
    exitTVMode,
  ]);

  // --- Voice Command Integration ---
  const { isListening, micStatus, toggleListening, lastFeedback } = useVoiceCommands({
    onPause: () => { if (tts.state.isPlaying && !tts.state.isPaused) tts.pause(); },
    onResume: () => { 
      if (tts.state.isPaused) {
         tts.resume();
      } else if (!tts.state.isPlaying) {
         togglePlay(); 
      }
    },
    onStop: () => tts.stop(),
    onNextPage: () => handlePageJump(currentPage + 1),
    onPrevPage: () => handlePageJump(currentPage - 1),
    onGoToPage: (page) => handlePageJump(page),
    
    // Paragraph Navigation Voice Commands
    onNextParagraph: () => tts.skipParagraph('next'),
    onPrevParagraph: () => tts.skipParagraph('prev'),

    // Theme, Background & Font Size Voice Commands
    onSetTheme: (t) => handleThemeChange(t),
    onIncreaseFontSize: () => handleFontSizeScaleChange(fontSizeScale + 0.15),
    onDecreaseFontSize: () => handleFontSizeScaleChange(fontSizeScale - 0.15),
    onToggleRemoveBackground: (force) => {
      setRemoveEpubBackground(prev => {
        const next = typeof force === 'boolean' ? force : !prev;
        try {
          localStorage.setItem('leitor_epub_remove_bg', String(next));
        } catch {}
        return next;
      });
    },

    onIncreaseSpeed: () => {
      const next = Math.min(Number((tts.state.rate + 0.15).toFixed(2)), 4.0);
      tts.setRate(next);
      showToast(`Velocidade: ${next}x`, 2000);
    },
    onDecreaseSpeed: () => {
      const next = Math.max(Number((tts.state.rate - 0.15).toFixed(2)), 0.5);
      tts.setRate(next);
      showToast(`Velocidade: ${next}x`, 2000);
    },
    
    // Smart View Commands (adapts automatically to PDF zoom vs EPUB font size)
    onZoomIn: () => {
      if (format === 'epub') {
        handleFontSizeScaleChange(fontSizeScale + 0.15);
      } else {
        handleZoomIn();
      }
    },
    onZoomOut: () => {
      if (format === 'epub') {
        handleFontSizeScaleChange(fontSizeScale - 0.15);
      } else {
        handleZoomOut();
      }
    },
    onFitScreen: handleFitScreen,
    onFullScreen: () => { 
        if(!document.fullscreenElement) toggleFullScreen(); 
    },
    onExitFullScreen: () => { 
        if (isTVMode) {
          exitTVMode();
        } else if (document.fullscreenElement) {
          toggleFullScreen();
        }
    },

    // History & Unified Settings Voice Commands
    onOpenHistory: () => setIsHistoryOpen(true),
    onCloseHistory: () => setIsHistoryOpen(false),
    onOpenSettings: () => openSettings('visual'),
    onCloseSettings: () => setIsSettingsOpen(false),
    onOpenTTSSettings: () => openSettings('voice'),
    onCloseTTSSettings: () => setIsSettingsOpen(false),

    // Sleep Timer Voice Command
    onSetSleepTimer: (mins) => {
      if (mins === null) {
        sleepTimer.cancel();
        showToast('Temporizador de sono desativado.');
      } else {
        sleepTimer.setMinutes(mins);
        showToast(`Temporizador de sono definido para ${mins} min.`);
      }
    },

    // Footer Collapse Voice Commands
    onToggleHeader: () => setIsFooterCollapsed(prev => !prev),
    onExpandHeader: () => setIsFooterCollapsed(false),
    onCollapseHeader: () => setIsFooterCollapsed(true),
    onToggleFooter: () => setIsFooterCollapsed(prev => !prev),
    onExpandFooter: () => setIsFooterCollapsed(false),
    onCollapseFooter: () => setIsFooterCollapsed(true),
    onImmersiveMode: () => setIsFooterCollapsed(prev => !prev),

    // TV / Projection Mode Voice Commands
    onEnterTVMode: () => activateTVMode(),
    onExitTVMode: () => exitTVMode(),

    // Bookmark Voice Commands
    onToggleBookmark: () => {
      toggleCurrentPageBookmark(getCurrentPageSnippet());
    },
    onRemoveBookmark: () => {
      if (currentPageBookmark) {
        removeBookmark(currentPageBookmark.id);
      }
    },
    onOpenBookmarks: () => setIsBookmarksOpen(true),
    onCloseBookmarks: () => setIsBookmarksOpen(false),
    onNextBookmark: () => {
      const next = getNextBookmark(currentPage);
      if (next) handlePageJump(next.page);
    },
    onPrevBookmark: () => {
      const prev = getPrevBookmark(currentPage);
      if (prev) handlePageJump(prev.page);
    }
  });

  const topProgress =
    tts.totalLength > 0 ? Math.min(100, (tts.currentGlobalIndex / tts.totalLength) * 100) : 0;

  return (
    <div 
      onDoubleClick={handleGlobalDoubleClick}
      onTouchStart={handleGlobalTouchStart}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const dropped = e.dataTransfer?.files?.[0];
        if (dropped) handleFile(dropped);
      }}
      className={`h-screen w-full flex flex-col font-sans overflow-hidden transition-colors duration-300 ${
        theme === 'dark' 
          ? 'bg-[#090a0e] text-[#e8e6df]' 
          : theme === 'sepia'
          ? 'bg-[#efe5d1] text-[#2e2115]'
          : 'bg-[#f7f6f2] text-stone-900'
      }`}
    >
      {/* Hidden Global File Input for Shortcuts & Handlers */}
      <input 
        type="file" 
        ref={fileInputRef} 
        accept=".pdf,.epub" 
        onChange={handleFileUpload} 
        className="hidden" 
      />

      {/* Ultra-slim Top Reading Progress Line (visible even when dock is collapsed or in TV mode) */}
      {file && (
        <div
          className={`fixed top-0 left-0 right-0 h-[2.5px] z-50 cursor-pointer ${
            theme === 'dark' ? 'bg-white/5' : theme === 'sepia' ? 'bg-[#dccaa8]' : 'bg-stone-200/80'
          }`}
          onClick={(e) => {
            if (tts.totalLength > 0) {
              const ratio = Math.max(0, Math.min(1, e.clientX / window.innerWidth));
              tts.jumpToIndex(Math.floor(ratio * tts.totalLength));
            }
          }}
          title="Progresso na página atual (clique para saltar)"
        >
          <div
            className={`h-full transition-all duration-150 ${
              theme === 'dark' ? 'bg-amber-400' : theme === 'sepia' ? 'bg-[#9a5b25]' : 'bg-stone-900'
            }`}
            style={{ width: `${topProgress}%` }}
          />
        </div>
      )}

      {/* Drag & Drop File Overlay */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none">
          <div className="rounded-3xl border-2 border-dashed border-amber-400 bg-[#11131a]/90 text-white px-10 py-8 text-center shadow-2xl">
            <Upload size={36} className="mx-auto mb-3 text-amber-400" />
            <p className="text-lg font-bold">Solte seu livro aqui</p>
            <p className="text-xs text-stone-300 mt-1">Formatos suportados: PDF e EPUB</p>
          </div>
        </div>
      )}

      {/* Unified Settings Modal (Visual & Leitura | Voz & Áudio | Modo TV | Comandos) */}
      <SettingsModal
        isOpen={isSettingsOpen}
        initialTab={settingsTab}
        onClose={() => setIsSettingsOpen(false)}
        format={format}
        fileName={fileName}
        theme={theme}
        onThemeChange={handleThemeChange}
        scale={scale}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onFitScreen={handleFitScreen}
        fontSizeScale={fontSizeScale}
        onFontSizeScaleChange={handleFontSizeScaleChange}
        removeEpubBackground={removeEpubBackground}
        onToggleRemoveEpubBackground={handleToggleRemoveEpubBackground}
        isFullScreen={isFullScreen}
        onToggleFullScreen={toggleFullScreen}
        bookmarksCount={bookmarks.length}
        onOpenBookmarks={() => setIsBookmarksOpen(true)}
        historyCount={historyCount}
        onOpenHistory={() => setIsHistoryOpen(true)}
        onTriggerFileUpload={() => fileInputRef.current?.click()}
        tts={tts}
        sleepTimer={sleepTimer}
        isTVMode={isTVMode}
        tvConfig={tvConfig}
        onChangeTvConfig={handleUpdateTvConfig}
        onResetTvConfig={handleResetTvConfig}
        onActivateTVMode={() => activateTVMode()}
        onExitTVMode={exitTVMode}
      />

      {/* One-Click Fullscreen Prompt when TV Mode was activated via voice (browser gesture policy) */}
      {isTVMode && needsTVFullscreenTap && !isFullScreen && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[70] flex items-center gap-1.5 rounded-full px-3 py-1.5 bg-amber-500 text-stone-950 shadow-2xl text-xs font-bold animate-in fade-in slide-in-from-top-2 duration-200 no-double-click">
          <button
            type="button"
            onClick={() => {
              document.documentElement
                .requestFullscreen()
                .then(() => {
                  tvEnteredFullscreenRef.current = true;
                  setNeedsTVFullscreenTap(false);
                })
                .catch(() => setNeedsTVFullscreenTap(false));
            }}
            className="flex items-center gap-1.5 hover:opacity-80 transition cursor-pointer"
          >
            <Maximize size={14} />
            <span>Toque aqui ou aperte F11 para ocultar a barra do navegador</span>
          </button>
          <button
            type="button"
            onClick={() => setNeedsTVFullscreenTap(false)}
            className="p-0.5 rounded-full hover:bg-black/15 transition"
            aria-label="Dispensar aviso de tela cheia"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Discreet Auto-Hiding TV Mode Exit Pill */}
      {isTVMode && (
        <div
          className={`fixed top-4 right-4 z-[65] flex items-center gap-1.5 rounded-full px-2.5 py-1.5 backdrop-blur-xl border shadow-xl transition-opacity duration-300 no-double-click ${
            showTVOverlay ? 'opacity-95' : 'opacity-0 pointer-events-none'
          } ${
            theme === 'dark'
              ? 'bg-[#13161f]/90 border-white/12 text-[#e8e6df]'
              : theme === 'sepia'
              ? 'bg-[#f8f1e2]/92 border-[#d8c5a3] text-[#2e2115]'
              : 'bg-white/92 border-stone-200 text-stone-900'
          }`}
        >
          <span className="flex items-center gap-1.5 text-[11px] font-bold px-1.5 text-emerald-500">
            <Tv size={13} />
            Modo TV
          </span>
          <button
            type="button"
            onClick={() => openSettings('tv')}
            className="p-1.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 transition"
            title="Configurar Modo TV"
            aria-label="Configurar Modo TV"
          >
            <Settings size={14} />
          </button>
          <button
            type="button"
            onClick={exitTVMode}
            className="px-2.5 py-1 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 transition"
            title="Sair do Modo TV (Esc)"
            aria-label="Sair do Modo TV"
          >
            <LogOut size={12} />
            Sair
          </button>
        </div>
      )}

      {/* Reading History Drawer */}
      <HistoryDrawer
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        currentFileName={fileName}
        onSelectBook={handleSelectBookFromHistory}
        onHistoryCleared={() => {
          refreshHistoryCount();
          showToast('Histórico de leitura limpo com sucesso.');
        }}
        onBookDeleted={() => {
          refreshHistoryCount();
          showToast('Livro removido do histórico.');
        }}
        theme={theme}
      />

      {/* Bookmarks Drawer */}
      <BookmarksDrawer 
        isOpen={isBookmarksOpen}
        onClose={() => setIsBookmarksOpen(false)}
        bookmarks={bookmarks}
        currentPage={currentPage}
        totalPages={totalPages}
        fileName={fileName}
        onJumpToPage={handlePageJump}
        onAddBookmark={addBookmark}
        onRemoveBookmark={removeBookmark}
        onUpdateBookmark={updateBookmark}
        onClearAll={clearAllBookmarks}
        getCurrentPageSnippet={getCurrentPageSnippet}
        theme={theme}
      />

      {/* Screen Reader Live Region for Accessibility */}
      <div 
        role="status" 
        aria-live="polite" 
        className="sr-only"
      >
        {announcement || historyToast}
      </div>

      {/* Toast Notification when Bookmark changes or Session restores */}
      {(announcement || historyToast) && (
        <div 
          role="status" 
          aria-live="polite"
          className="fixed top-6 right-6 z-[80] bg-slate-900 text-white px-4 py-2.5 rounded-2xl shadow-xl border border-slate-700/50 text-xs font-medium flex items-center gap-2 animate-in fade-in slide-in-from-top-4 duration-200"
        >
          <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
          <span>{announcement || historyToast}</span>
        </div>
      )}

      {/* Main Content Area */}
      <main className={`flex-1 overflow-auto relative transition-all duration-300 ${
        theme === 'dark' 
          ? 'bg-[#090a0e]' 
          : theme === 'sepia'
          ? 'bg-[#efe5d1]'
          : 'bg-[#f7f6f2]'
      } ${
        file ? (isFooterCollapsed ? 'pb-12' : 'pb-28') : 'pb-6'
      }`}>
        {!file && (
          <div className="min-h-full w-full flex flex-col items-center justify-center p-6 sm:p-10 relative overflow-hidden">
            {/* Subtle Cinema Ambient Glow */}
            <div
              className={`pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[520px] h-[280px] rounded-full blur-3xl opacity-35 ${
                theme === 'dark'
                  ? 'bg-amber-500/20'
                  : theme === 'sepia'
                  ? 'bg-[#b87b3c]/25'
                  : 'bg-amber-300/30'
              }`}
            />

            {/* Discreet Top Bar on Welcome Screen */}
            <div className="absolute top-5 right-5 flex items-center gap-2">
              <div
                className={`flex items-center rounded-full p-1 border backdrop-blur-md ${
                  theme === 'dark'
                    ? 'bg-white/5 border-white/10'
                    : theme === 'sepia'
                    ? 'bg-[#e6d7bd]/70 border-[#d5c19e]'
                    : 'bg-white/80 border-stone-200'
                }`}
              >
                {([
                  { id: 'clean' as ReadingTheme, icon: <Sun size={14} />, title: 'Claro Papel' },
                  { id: 'sepia' as ReadingTheme, icon: <Coffee size={14} />, title: 'Sépia Editorial' },
                  { id: 'dark' as ReadingTheme, icon: <Moon size={14} />, title: 'Escuro Cinema' },
                ]).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleThemeChange(t.id)}
                    title={t.title}
                    aria-label={t.title}
                    className={`p-1.5 rounded-full transition ${
                      theme === t.id
                        ? theme === 'dark'
                          ? 'bg-amber-400 text-stone-950'
                          : theme === 'sepia'
                          ? 'bg-[#9a5b25] text-white'
                          : 'bg-stone-900 text-white'
                        : 'opacity-55 hover:opacity-100'
                    }`}
                  >
                    {t.icon}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => openSettings('visual')}
                className={`p-2 rounded-full border backdrop-blur-md transition ${
                  theme === 'dark'
                    ? 'bg-white/5 border-white/10 hover:bg-white/10 text-stone-300'
                    : theme === 'sepia'
                    ? 'bg-[#e6d7bd]/70 border-[#d5c19e] text-[#3a2a19]'
                    : 'bg-white/80 border-stone-200 hover:bg-stone-100 text-stone-700'
                }`}
                title="Configurações"
                aria-label="Abrir configurações"
              >
                <Settings size={16} />
              </button>
            </div>

            <div className="relative z-10 max-w-lg w-full text-center">
              <div
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold tracking-wider uppercase mb-5 border ${
                  theme === 'dark'
                    ? 'bg-amber-400/10 text-amber-300 border-amber-400/20'
                    : theme === 'sepia'
                    ? 'bg-[#9a5b25]/10 text-[#8a4d19] border-[#9a5b25]/25'
                    : 'bg-stone-900/5 text-stone-700 border-stone-300/70'
                }`}
              >
                <Sparkles size={12} />
                <span>Leitura Imersiva & Projeção</span>
              </div>

              <h1 className="text-4xl sm:text-5xl font-serif font-bold tracking-tight mb-3">
                ReadPro
              </h1>
              <p
                className={`text-sm sm:text-base max-w-md mx-auto mb-8 leading-relaxed ${
                  theme === 'dark' ? 'text-stone-400' : theme === 'sepia' ? 'text-[#6e563d]' : 'text-stone-500'
                }`}
              >
                Abra seus livros em PDF ou EPUB com foco total no texto, narração inteligente contínua, modo offline e projeção limpa para TV.
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <label
                  className={`w-full sm:w-auto cursor-pointer px-7 py-3.5 rounded-full text-sm font-bold transition shadow-xl flex items-center justify-center gap-2.5 active:scale-95 ${
                    theme === 'dark'
                      ? 'bg-amber-400 hover:bg-amber-300 text-stone-950 shadow-amber-500/15'
                      : theme === 'sepia'
                      ? 'bg-[#2e2115] hover:bg-[#1e150d] text-[#f6eedd]'
                      : 'bg-stone-900 hover:bg-stone-800 text-white'
                  }`}
                >
                  <Upload size={17} />
                  <span>Abrir Livro (PDF / EPUB)</span>
                  <input type="file" accept=".pdf,.epub" onChange={handleFileUpload} className="hidden" />
                </label>

                {historyCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsHistoryOpen(true)}
                    className={`w-full sm:w-auto px-6 py-3.5 rounded-full text-sm font-semibold border flex items-center justify-center gap-2 transition active:scale-95 ${
                      theme === 'dark'
                        ? 'bg-white/5 border-white/12 hover:bg-white/10 text-[#e8e6df]'
                        : theme === 'sepia'
                        ? 'bg-[#f8f1e2] border-[#d5c19e] hover:bg-[#efe4ce] text-[#2e2115]'
                        : 'bg-white border-stone-300 hover:bg-stone-100 text-stone-800'
                    }`}
                  >
                    <Clock size={16} />
                    <span>Continuar Leitura ({historyCount})</span>
                  </button>
                )}
              </div>

              <p
                className={`mt-6 text-xs opacity-60 flex items-center justify-center gap-1.5 ${
                  theme === 'dark' ? 'text-stone-400' : theme === 'sepia' ? 'text-[#6e563d]' : 'text-stone-500'
                }`}
              >
                <BookOpen size={13} />
                <span>Ou arraste e solte um arquivo PDF / EPUB em qualquer lugar da tela</span>
              </p>
            </div>
          </div>
        )}

        {/* Live Voice Status & Command Feedback Pill */}
        {isListening && (
          <div className="fixed top-4 left-4 z-50 flex items-center gap-2 pointer-events-none">
            <div
              className={`px-3 py-1.5 rounded-full text-xs shadow-xl border backdrop-blur-md flex items-center gap-2 transition-all ${
                lastFeedback?.matched
                  ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200'
                  : 'bg-[#11131a]/85 border-white/15 text-stone-200'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  micStatus === 'listening'
                    ? 'bg-emerald-400 animate-pulse'
                    : micStatus === 'reconnecting'
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-rose-400'
                }`}
              />
              {lastFeedback ? (
                lastFeedback.matched ? (
                  <span>
                    <strong className="text-emerald-300">{lastFeedback.actionLabel}</strong>
                    <span className="opacity-70 ml-1.5">("{lastFeedback.transcript}")</span>
                  </span>
                ) : (
                  <span className="opacity-80">Ouvido: "{lastFeedback.transcript}"</span>
                )
              ) : (
                <span className="opacity-85">
                  {micStatus === 'reconnecting' ? 'Reconectando microfone...' : 'Voz ativa — aguardando comando'}
                </span>
              )}
            </div>
          </div>
        )}

        {file && format === 'pdf' && (
          <PDFViewer 
            file={file} 
            tts={tts} 
            currentPage={currentPage}
            onPageChange={onPageChange}
            onPageMetrics={handlePdfPageMetrics}
            scale={scale}
            theme={theme}
          />
        )}

        {file && format === 'epub' && (
          <EpubViewer 
            file={file} 
            tts={tts} 
            currentPage={currentPage}
            onPageChange={onPageChange}
            scale={scale}
            theme={theme}
            fontSizeScale={fontSizeScale}
            onThemeChange={handleThemeChange}
            onFontSizeScaleChange={handleFontSizeScaleChange}
            removePageBackground={removeEpubBackground}
            onToggleRemovePageBackground={handleToggleRemoveEpubBackground}
            hideChrome={isTVMode && tvConfig.hideChrome}
          />
        )}
      </main>

      {/* Sticky Floating Focus / Cinema Pill Dock */}
      {file && (
        <PlayerBar 
           tts={tts} 
           fileName={fileName}
           currentPage={currentPage}
           totalPages={totalPages}
           onPrevPage={() => handlePageJump(currentPage - 1)}
           onNextPage={() => handlePageJump(currentPage + 1)}
           onPageJump={handlePageJump}
           onTogglePlay={togglePlay}
           isListening={isListening}
           onToggleListening={toggleListening}
           onFileUpload={handleFileUpload}
           onOpenHistory={() => setIsHistoryOpen(true)}
           historyCount={historyCount}
           isBookmarked={isCurrentPageBookmarked}
           onToggleBookmark={() => toggleCurrentPageBookmark(getCurrentPageSnippet())}
           onOpenSettings={() => openSettings('visual')}
           sleepTimer={sleepTimer}
           isTVMode={isTVMode}
           onToggleTVMode={handleQuickToggleTVMode}
           theme={theme}
           isCollapsed={isFooterCollapsed}
           onToggleCollapse={() => setIsFooterCollapsed(prev => !prev)}
        />
      )}
    </div>
  );
};

export default App;
