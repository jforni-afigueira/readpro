export type TTSEngine = 'browser' | 'piper';

export interface PiperTTSVoice {
  id: string;
  label: string;
  lang: 'pt-BR' | 'pt-PT' | 'en-US';
  gender: 'male' | 'female';
  quality: string;
  sizeLabel: string;
  description: string;
  recommended?: boolean;
}

export interface PiperTTSConfig {
  voiceId: string;
}

export interface PiperDownloadProgress {
  voiceId: string;
  percent: number; // 0-100
  loadedMB: number;
  totalMB: number;
}

export const PIPER_TTS_STORAGE_KEY = 'leitor_pro_piper_tts_v1';

export const DEFAULT_PIPER_TTS_CONFIG: PiperTTSConfig = {
  voiceId: 'pt_BR-faber-medium',
};

export const PIPER_TTS_VOICES: PiperTTSVoice[] = [
  {
    id: 'pt_BR-faber-medium',
    label: 'Faber (Brasil)',
    lang: 'pt-BR',
    gender: 'male',
    quality: 'Natural',
    sizeLabel: '~63 MB',
    description: 'Voz neural brasileira equilibrada e clara, ideal para livros longos',
    recommended: true,
  },
  {
    id: 'pt_PT-tugão-medium',
    label: 'Tugão (Portugal)',
    lang: 'pt-PT',
    gender: 'male',
    quality: 'Natural',
    sizeLabel: '~63 MB',
    description: 'Voz neural em Português de Portugal para obras lusófonas',
  },
  {
    id: 'en_US-lessac-medium',
    label: 'Lessac (Inglês)',
    lang: 'en-US',
    gender: 'female',
    quality: 'Natural',
    sizeLabel: '~63 MB',
    description: 'Voz feminina neural natural para leitura de livros em inglês',
  },
  {
    id: 'en_US-ryan-medium',
    label: 'Ryan (Inglês)',
    lang: 'en-US',
    gender: 'male',
    quality: 'Natural',
    sizeLabel: '~63 MB',
    description: 'Voz masculina neural expressiva para livros em inglês',
  },
];

export function loadPiperTTSConfig(): PiperTTSConfig {
  try {
    const raw = localStorage.getItem(PIPER_TTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.voiceId && PIPER_TTS_VOICES.some((v) => v.id === parsed.voiceId)) {
        return { voiceId: parsed.voiceId };
      }
    }
  } catch {}
  return { ...DEFAULT_PIPER_TTS_CONFIG };
}

export function savePiperTTSConfig(cfg: PiperTTSConfig): void {
  try {
    localStorage.setItem(PIPER_TTS_STORAGE_KEY, JSON.stringify(cfg));
  } catch {}
}

// In-memory LRU WAV Blob URL cache so replaying/rewinding chunks is instant
const MAX_CACHE_ENTRIES = 45;
const audioBlobCache = new Map<string, string>();
const inFlightRequests = new Map<string, Promise<string>>();

// Strictly serialize ONNX Runtime Web inference calls (concurrent session.run crashes WASM)
let inferenceQueue: Promise<any> = Promise.resolve();
let activeSessionVoiceId: string | null = null;
let piperModulePromise: Promise<typeof import('@mintplex-labs/piper-tts-web')> | null = null;

function loadPiperModule() {
  if (!piperModulePromise) {
    piperModulePromise = import('@mintplex-labs/piper-tts-web');
  }
  return piperModulePromise;
}

function getCacheKey(text: string, voiceId: string): string {
  return `piper-v1|${voiceId}|${text}`;
}

function setCacheEntry(key: string, objectUrl: string) {
  if (audioBlobCache.has(key)) {
    audioBlobCache.delete(key);
  } else if (audioBlobCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = audioBlobCache.keys().next().value;
    if (oldestKey) {
      const oldUrl = audioBlobCache.get(oldestKey);
      if (oldUrl) {
        try {
          URL.revokeObjectURL(oldUrl);
        } catch {}
      }
      audioBlobCache.delete(oldestKey);
    }
  }
  audioBlobCache.set(key, objectUrl);
}

export function clearPiperAudioCache(): void {
  audioBlobCache.forEach((url) => {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  });
  audioBlobCache.clear();
  inFlightRequests.clear();
}

function createAbortError(): Error {
  try {
    return new DOMException('The operation was aborted.', 'AbortError');
  } catch {
    const err = new Error('The operation was aborted.');
    err.name = 'AbortError';
    return err;
  }
}

function enqueueInference<T>(task: () => Promise<T>): Promise<T> {
  const next = inferenceQueue.then(task, task);
  inferenceQueue = next.catch(() => {});
  return next;
}

/**
 * Ensures the Piper TtsSession singleton matches the requested voiceId.
 * Fixes @mintplex-labs/piper-tts-web's singleton bug where changing voiceId
 * reuses the old ONNX session instead of loading the new voice model.
 */
async function ensurePiperSession(
  voiceId: string,
  onDownloadProgress?: (p: PiperDownloadProgress) => void
) {
  const mod = await loadPiperModule();
  const TtsSessionCtor = mod.TtsSession as any;

  if (activeSessionVoiceId && activeSessionVoiceId !== voiceId) {
    TtsSessionCtor._instance = null;
    activeSessionVoiceId = null;
  }

  const progressCb = (progress: { url: string; total: number; loaded: number }) => {
    if (!onDownloadProgress) return;
    if (!progress || !progress.url || progress.url.startsWith('tts://')) return;
    if (progress.total > 0) {
      const percent = Math.max(0, Math.min(100, Math.round((progress.loaded / progress.total) * 100)));
      onDownloadProgress({
        voiceId,
        percent,
        loadedMB: Number((progress.loaded / (1024 * 1024)).toFixed(1)),
        totalMB: Number((progress.total / (1024 * 1024)).toFixed(1)),
      });
    }
  };

  try {
    const session = await mod.TtsSession.create({
      voiceId: voiceId as any,
      progress: progressCb,
    });
    activeSessionVoiceId = voiceId;
    return session;
  } catch (err) {
    // Reset failed singleton so retries work cleanly
    TtsSessionCtor._instance = null;
    activeSessionVoiceId = null;
    throw err;
  }
}

/**
 * Lists voice IDs already downloaded and persisted in the browser's OPFS cache.
 * Automatically purges legacy incompatible 130-symbol models (e.g. pt_BR-edresson-low).
 */
export async function getStoredPiperVoices(): Promise<string[]> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
      return [];
    }
    const mod = await loadPiperModule();
    const list = await mod.stored();
    if (list.includes('pt_BR-edresson-low')) {
      mod.remove('pt_BR-edresson-low' as any).catch(() => {});
    }
    const allowed = new Set(PIPER_TTS_VOICES.map((v) => v.id));
    return list.filter((id) => allowed.has(id));
  } catch {
    return [];
  }
}

/**
 * Downloads (if not cached in OPFS) and initializes the ONNX session for a Piper voice.
 */
export async function preparePiperVoice(
  voiceId: string,
  onDownloadProgress?: (p: PiperDownloadProgress) => void
): Promise<void> {
  await enqueueInference(async () => {
    await ensurePiperSession(voiceId, onDownloadProgress);
  });
}

/**
 * Removes a downloaded Piper voice model from browser OPFS storage to free space.
 */
export async function removeStoredPiperVoice(voiceId: string): Promise<void> {
  await enqueueInference(async () => {
    const mod = await loadPiperModule();
    const TtsSessionCtor = mod.TtsSession as any;
    if (activeSessionVoiceId === voiceId) {
      TtsSessionCtor._instance = null;
      activeSessionVoiceId = null;
    }
    await mod.remove(voiceId as any);
  });
  clearPiperAudioCache();
}

/**
 * Cleans book text slightly for cleaner espeak-ng / Piper Brazilian Portuguese prosody.
 */
function sanitizeForPiper(text: string): string {
  return text
    .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Synthesizes speech 100% locally in Chrome/browser using Piper ONNX Neural TTS.
 * Unlimited, free, works offline after the one-time ~63 MB voice cache download.
 */
export async function synthesizeWithPiperTTS(
  text: string,
  cfg: PiperTTSConfig,
  signal?: AbortSignal,
  onDownloadProgress?: (p: PiperDownloadProgress) => void
): Promise<string> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const cleaned = sanitizeForPiper(text);
  if (!cleaned) {
    throw new Error('Texto vazio para síntese local.');
  }

  const requestedVoiceId = cfg.voiceId || DEFAULT_PIPER_TTS_CONFIG.voiceId;
  const voiceId = PIPER_TTS_VOICES.some((v) => v.id === requestedVoiceId)
    ? requestedVoiceId
    : DEFAULT_PIPER_TTS_CONFIG.voiceId;
  const cacheKey = getCacheKey(cleaned, voiceId);
  const cached = audioBlobCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  let sharedPromise = inFlightRequests.get(cacheKey);
  if (!sharedPromise) {
    sharedPromise = enqueueInference(async () => {
      // Re-check cache in case an earlier queued job already populated it
      const existing = audioBlobCache.get(cacheKey);
      if (existing) return existing;

      // Skip running ONNX if the sole requester already aborted while waiting in queue
      if (signal?.aborted) {
        throw createAbortError();
      }

      const session = await ensurePiperSession(voiceId, onDownloadProgress);
      const wavBlob = await session.predict(cleaned);
      const objectUrl = URL.createObjectURL(wavBlob);
      setCacheEntry(cacheKey, objectUrl);
      return objectUrl;
    }).finally(() => {
      inFlightRequests.delete(cacheKey);
    });
    inFlightRequests.set(cacheKey, sharedPromise);
  }

  if (!signal) {
    return sharedPromise;
  }

  return new Promise<string>((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    if (signal.aborted) {
      reject(createAbortError());
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    sharedPromise!.then(
      (url) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) {
          reject(createAbortError());
        } else {
          resolve(url);
        }
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(signal.aborted ? createAbortError() : err);
      }
    );
  });
}
