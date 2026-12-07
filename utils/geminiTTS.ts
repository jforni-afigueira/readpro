export type TTSEngine = 'browser' | 'gemini';

export type GeminiTTSModel =
  | 'gemini-3.8-flash-tts'
  | 'gemini-3.8-flash-lite-tts'
  | 'gemini-2.5-flash-preview-tts';

export interface GeminiTTSVoice {
  id: string;
  label: string;
  gender: 'female' | 'male';
  description: string;
}

export interface GeminiTTSStylePreset {
  id: string;
  label: string;
  instruction: string;
}

export interface GeminiTTSConfig {
  apiKey: string;
  model: GeminiTTSModel;
  voiceName: string;
  stylePresetId: string;
  customStyle: string;
}

export const GEMINI_TTS_STORAGE_KEY = 'leitor_pro_gemini_tts_v1';

export const DEFAULT_GEMINI_TTS_CONFIG: GeminiTTSConfig = {
  apiKey: '',
  model: 'gemini-3.8-flash-tts',
  voiceName: 'Kore',
  stylePresetId: 'audiobook',
  customStyle: '',
};

export const GEMINI_TTS_MODELS: Array<{
  id: GeminiTTSModel;
  name: string;
  badge: string;
  description: string;
}> = [
  {
    id: 'gemini-3.8-flash-tts',
    name: 'Gemini 3.8 Flash TTS',
    badge: 'Mais novo',
    description: 'Máxima fidelidade de estúdio, expressividade literária e estabilidade em textos longos.',
  },
  {
    id: 'gemini-3.8-flash-lite-tts',
    name: 'Gemini 3.8 Flash Lite TTS',
    badge: 'Rápido & Econômico',
    description: 'Menor latência e menor custo por página mantendo alta naturalidade.',
  },
  {
    id: 'gemini-2.5-flash-preview-tts',
    name: 'Gemini 2.5 Flash TTS',
    badge: 'Compatibilidade',
    description: 'Versão anterior estável caso sua conta ainda não tenha acesso à série 3.8.',
  },
];

export const GEMINI_TTS_VOICES: GeminiTTSVoice[] = [
  { id: 'Kore', label: 'Kore', gender: 'female', description: 'Firme, clara e natural' },
  { id: 'Aoede', label: 'Aoede', gender: 'female', description: 'Calorosa e fluida' },
  { id: 'Zephyr', label: 'Zephyr', gender: 'female', description: 'Leve e brilhante' },
  { id: 'Leda', label: 'Leda', gender: 'female', description: 'Jovem e expressiva' },
  { id: 'Sulafat', label: 'Sulafat', gender: 'female', description: 'Suave e acolhedora' },
  { id: 'Vindemiatrix', label: 'Vindemiatrix', gender: 'female', description: 'Calma e gentil' },
  { id: 'Charon', label: 'Charon', gender: 'male', description: 'Profunda e informativa' },
  { id: 'Puck', label: 'Puck', gender: 'male', description: 'Dinâmica e envolvente' },
  { id: 'Fenrir', label: 'Fenrir', gender: 'male', description: 'Expressiva e marcante' },
  { id: 'Orus', label: 'Orus', gender: 'male', description: 'Firme e equilibrada' },
  { id: 'Alnilam', label: 'Alnilam', gender: 'male', description: 'Nítida e sóbria' },
  { id: 'Gacrux', label: 'Gacrux', gender: 'male', description: 'Madura, estilo audiolivro' },
];

export const GEMINI_TTS_STYLES: GeminiTTSStylePreset[] = [
  {
    id: 'audiobook',
    label: 'Audiolivro (Natural)',
    instruction: 'Narrador de audiolivro em português do Brasil, calmo, natural e envolvente',
  },
  {
    id: 'study',
    label: 'Estudo (Didático)',
    instruction: 'Dicção clara, articulada e didática em português do Brasil, ritmo equilibrado',
  },
  {
    id: 'dramatic',
    label: 'Literário (Expressivo)',
    instruction: 'Entonação literária expressiva, calorosa e envolvente em português do Brasil',
  },
  {
    id: 'raw',
    label: 'Direto (Sem direção)',
    instruction: '',
  },
];

export function loadGeminiTTSConfig(): GeminiTTSConfig {
  try {
    const raw = localStorage.getItem(GEMINI_TTS_STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_GEMINI_TTS_CONFIG, ...JSON.parse(raw) };
    }
  } catch {}
  return { ...DEFAULT_GEMINI_TTS_CONFIG };
}

export function saveGeminiTTSConfig(cfg: GeminiTTSConfig): void {
  try {
    localStorage.setItem(GEMINI_TTS_STORAGE_KEY, JSON.stringify(cfg));
  } catch {}
}

// In-memory LRU audio cache so replaying/rewinding paragraphs costs 0 extra API calls
const MAX_CACHE_ENTRIES = 45;
const audioBlobCache = new Map<string, string>();
// Deduplicate concurrent fetches (e.g. background prefetch + immediate playback of same chunk)
const inFlightRequests = new Map<string, Promise<string>>();
// Track per-model REST support for speechMetadata ('sibling' | 'inline' | 'none')
const modelStyleMode = new Map<string, 'sibling' | 'inline' | 'none'>();

function getCacheKey(text: string, cfg: GeminiTTSConfig): string {
  const style = resolveStyleInstruction(cfg);
  return `v2|${cfg.model}|${cfg.voiceName}|${style}|${text}`;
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

export function clearGeminiAudioCache(): void {
  audioBlobCache.forEach((url) => {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  });
  audioBlobCache.clear();
  inFlightRequests.clear();
}

export function resolveStyleInstruction(cfg: GeminiTTSConfig): string {
  if (cfg.customStyle && cfg.customStyle.trim()) {
    return cfg.customStyle.trim();
  }
  const preset = GEMINI_TTS_STYLES.find((s) => s.id === cfg.stylePresetId);
  return preset ? preset.instruction : '';
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Wraps raw signed 16-bit little-endian mono PCM (standard Gemini TTS output: audio/L16;rate=24000)
 * in a valid 44-byte RIFF/WAVE header so any HTMLAudioElement plays it natively across iOS, Android & Desktop.
 */
function pcm16ToWavBlob(pcmBytes: Uint8Array, sampleRate = 24000, numChannels = 1): Blob {
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBytes.byteLength;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  new Uint8Array(buffer, 44).set(pcmBytes);
  return new Blob([buffer], { type: 'audio/wav' });
}

function parseSampleRate(mimeType: string): number {
  const match = mimeType.match(/rate=(\d+)/i);
  if (match) {
    const parsed = parseInt(match[1], 10);
    if (parsed >= 8000 && parsed <= 96000) return parsed;
  }
  return 24000;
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

function buildGeminiPayload(
  cleanedText: string,
  cfg: GeminiTTSConfig,
  styleInstruction: string,
  styleMode: 'sibling' | 'inline' | 'none'
) {
  let parts: Array<Record<string, any>>;
  if (styleInstruction && styleMode === 'sibling') {
    parts = [
      { text: cleanedText },
      { speechMetadata: { style: styleInstruction } },
    ];
  } else if (styleInstruction && styleMode === 'inline') {
    parts = [
      { text: cleanedText, speechMetadata: { style: styleInstruction } },
    ];
  } else {
    parts = [{ text: cleanedText }];
  }

  return {
    contents: [
      {
        role: 'user',
        parts,
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: cfg.voiceName || 'Kore',
          },
        },
      },
    },
  };
}

async function fetchGeminiAudioUrl(
  cleaned: string,
  cfg: GeminiTTSConfig,
  cacheKey: string
): Promise<string> {
  const styleInstruction = resolveStyleInstruction(cfg);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    cfg.model
  )}:generateContent`;

  // Only Gemini 3.8 TTS supports structured speechMetadata; never prepend instructions into text!
  const supportsStructuredStyle = cfg.model.startsWith('gemini-3.8') && Boolean(styleInstruction);
  const initialMode: 'sibling' | 'inline' | 'none' = supportsStructuredStyle
    ? modelStyleMode.get(cfg.model) ?? 'sibling'
    : 'none';

  const modeOrder: Array<'sibling' | 'inline' | 'none'> =
    initialMode === 'sibling'
      ? ['sibling', 'inline', 'none']
      : initialMode === 'inline'
      ? ['inline', 'none']
      : ['none'];

  let response: Response | null = null;
  let lastErrMsg = '';

  for (let i = 0; i < modeOrder.length; i++) {
    const mode = modeOrder[i];
    const payload = buildGeminiPayload(cleaned, cfg, styleInstruction, mode);

    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cfg.apiKey.trim(),
      },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      if (supportsStructuredStyle) {
        modelStyleMode.set(cfg.model, mode);
      }
      break;
    }

    lastErrMsg = `Erro HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      if (errJson?.error?.message) {
        lastErrMsg = errJson.error.message;
      }
    } catch {}

    // If HTTP 400 rejected speechMetadata schema, fall back to next style mode automatically
    const isMetadataSchemaError =
      response.status === 400 &&
      mode !== 'none' &&
      /speechMetadata|speech_metadata|unknown name|invalid json payload|oneof/i.test(lastErrMsg);

    if (isMetadataSchemaError && i < modeOrder.length - 1) {
      continue;
    }

    throw new Error(lastErrMsg);
  }

  if (!response || !response.ok) {
    throw new Error(lastErrMsg || 'Erro ao chamar a API Gemini TTS.');
  }

  const data = await response.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((p: any) => p?.inlineData?.data);

  if (!audioPart?.inlineData?.data) {
    throw new Error('A API Gemini não retornou dados de áudio para este trecho.');
  }

  const mimeType: string = audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000';
  const rawBytes = base64ToUint8Array(audioPart.inlineData.data);

  let blob: Blob;
  if (/pcm|l16/i.test(mimeType)) {
    const sampleRate = parseSampleRate(mimeType);
    blob = pcm16ToWavBlob(rawBytes, sampleRate, 1);
  } else {
    blob = new Blob([rawBytes.buffer as ArrayBuffer], { type: mimeType });
  }

  const objectUrl = URL.createObjectURL(blob);
  setCacheEntry(cacheKey, objectUrl);
  return objectUrl;
}

/**
 * Calls the Gemini REST API generateContent endpoint with AUDIO response modality,
 * keeps `text` strictly verbatim (never prepending instructions), converts PCM to WAV,
 * deduplicates concurrent fetches, caches the resulting Blob URL, and returns it.
 */
export async function synthesizeWithGeminiTTS(
  text: string,
  cfg: GeminiTTSConfig,
  signal?: AbortSignal
): Promise<string> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const cleaned = text.trim();
  if (!cleaned) {
    throw new Error('Texto vazio para síntese.');
  }
  if (!cfg.apiKey || !cfg.apiKey.trim()) {
    throw new Error('Chave da Gemini API não configurada.');
  }

  const cacheKey = getCacheKey(cleaned, cfg);
  const cached = audioBlobCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  let sharedPromise = inFlightRequests.get(cacheKey);
  if (!sharedPromise) {
    sharedPromise = fetchGeminiAudioUrl(cleaned, cfg, cacheKey).finally(() => {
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
