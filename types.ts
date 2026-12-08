export type DocFormat = 'pdf' | 'epub' | null;

export type ReadingTheme = 'clean' | 'sepia' | 'dark';
export type ThemeMode = ReadingTheme;

export interface TVModeConfig {
  useFullScreen: boolean;
  collapseBar: boolean;
  removeBackground: boolean;
  hideChrome: boolean;
  epubFontScale: number;
  pdfZoomScale: number; // 0 = auto fit full TV width
  preferredTheme: 'keep' | ReadingTheme;
}

export interface Bookmark {
  id: string;
  bookId: string;
  page: number;
  title: string;
  note?: string;
  snippet?: string;
  createdAt: number;
}

export interface ReadingHistoryItem {
  id: string;
  fileName: string;
  fileType: 'pdf' | 'epub';
  fileSize: number;
  currentPage: number;
  totalPages: number;
  charOffset?: number;
  lastReadAt: number;
}

// Map a text range to a specific DOM element for highlighting
export interface TextMapItem {
  start: number;
  end: number;
  element: HTMLElement;
}

import type { TTSEngine, PiperTTSConfig, PiperDownloadProgress } from './utils/piperTTS';

export type { TTSEngine, PiperTTSConfig, PiperDownloadProgress };

export interface TTSState {
  isPlaying: boolean;
  isPaused: boolean;
  isLoadingAudio: boolean;
  rate: number;
  pitch: number;
  voiceURI: string | null;
  volume: number;
  engine: TTSEngine;
  piperConfig: PiperTTSConfig;
  piperDownloadProgress: PiperDownloadProgress | null;
  lastError: string | null;
}

export interface SmartTTSHook {
  play: (text?: string, startOffset?: number, onComplete?: () => void) => void;
  setPageContext: (text: string, onComplete?: () => void) => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  skip: (charOffset: number) => void;
  skipParagraph: (direction: 'prev' | 'next' | -1 | 1) => void;
  jumpToIndex: (index: number) => void;
  setRate: (rate: number) => void;
  setPitch: (pitch: number) => void;
  setVoice: (voiceURI: string) => void;
  setEngine: (engine: TTSEngine) => void;
  updatePiperConfig: (updates: Partial<PiperTTSConfig>) => void;
  clearError: () => void;
  getVoices: () => SpeechSynthesisVoice[];
  state: TTSState;
  currentGlobalIndex: number;
  totalLength: number;
}

declare global {
  interface Window {
    pdfjsLib: any;
    ePub: any;
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
  }
}