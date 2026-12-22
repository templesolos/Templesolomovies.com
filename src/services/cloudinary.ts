import { isLowDataModeActive } from '../utils/lowDataMode';

export interface CloudinaryConfig {
  cloudName: string;
  uploadPreset: string;
  isConfigured: boolean;
  signedAvailable?: boolean;
  missingVars: string[];
  source: 'env' | 'server' | 'local' | 'default' | 'none';
}

export interface CloudinaryUploadResult {
  secure_url: string;
  public_id: string;
  resource_type: string;
  format?: string;
  bytes?: number;
  duration?: number;
  width?: number;
  height?: number;
}

export interface UploadSpeedStats {
  bytesPerSec: number;
  etaSeconds: number | null;
  loadedBytes: number;
  totalBytes: number;
}

export interface UnsignedUploadOptions {
  folder?: string;
  chunkSizeBytes?: number;
  onProgress?: (percent: number) => void;
  onStatus?: (statusText: string) => void;
  onStats?: (stats: UploadSpeedStats) => void;
  signal?: AbortSignal;
  pauseSignal?: AbortSignal;
  getAuthToken?: (forceRefresh?: boolean) => Promise<string | null>;
}

const LOCAL_CLOUDINARY_STORAGE_KEY = 'tsm_cloudinary_unsigned_v1';

interface ServerCloudinaryConfig {
  cloudName: string;
  uploadPreset: string;
  signedAvailable: boolean;
}

const DEFAULT_PUBLIC_CLOUD_NAME = 'vf22y3nx';
const DEFAULT_PUBLIC_UPLOAD_PRESET = 'Movie_upload';
const DISCOVERED_API_BASE_KEY = 'tsm_api_base_url_v1';

let cachedServerCloudinaryConfig: ServerCloudinaryConfig | null = null;
let serverCloudinaryFetchPromise: Promise<ServerCloudinaryConfig> | null = null;

export const MAX_POSTER_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export const CLOUDINARY_FREE_VIDEO_LIMIT_BYTES = 100 * 1024 * 1024; // 100 MB Cloudinary Free plan video cap
const CLOUDINARY_STALL_TIMEOUT_MS = 90_000;

interface NetworkConnHint {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
}

function getCloudinaryTransferProfile(): {
  chunkThresholdBytes: number;
  chunkSizeBytes: number;
  isSlow: boolean;
} {
  // Cloudinary Content-Range minimum non-final chunk size is 5 MB (5,242,880 bytes)
  const FIVE_MB = 5 * 1024 * 1024;
  if (typeof navigator === 'undefined') {
    return {
      chunkThresholdBytes: 6 * 1024 * 1024,
      chunkSizeBytes: 6 * 1024 * 1024,
      isSlow: false,
    };
  }
  const conn = (navigator as Navigator & { connection?: NetworkConnHint }).connection;
  const eff = conn?.effectiveType || '';
  const downlink = typeof conn?.downlink === 'number' ? conn.downlink : undefined;
  const isSlow =
    Boolean(conn?.saveData) ||
    eff === '2g' ||
    eff === 'slow-2g' ||
    eff === '3g' ||
    (downlink !== undefined && downlink > 0 && downlink < 2.5);

  if (isSlow) {
    return {
      chunkThresholdBytes: FIVE_MB,
      chunkSizeBytes: FIVE_MB,
      isSlow: true,
    };
  }

  const isFast = eff === '4g' && (downlink === undefined || downlink >= 6);
  if (isFast) {
    return {
      chunkThresholdBytes: 8 * 1024 * 1024,
      chunkSizeBytes: 8 * 1024 * 1024,
      isSlow: false,
    };
  }

  return {
    chunkThresholdBytes: 6 * 1024 * 1024,
    chunkSizeBytes: 6 * 1024 * 1024,
    isSlow: false,
  };
}

const ALLOWED_POSTER_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif',
  'image/heic',
  'image/heif',
]);
const ALLOWED_POSTER_EXT = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;

const ALLOWED_VIDEO_MIME = new Set([
  'video/mp4',
  'video/webm',
  'video/x-matroska',
  'video/matroska',
  'video/quicktime',
  'video/3gpp',
  'video/x-m4v',
  'video/x-msvideo',
  'video/avi',
  'video/mpeg',
  'video/mp2t',
  'video/x-flv',
  'video/x-ms-wmv',
]);
const ALLOWED_VIDEO_EXT = /\.(mp4|webm|mkv|mov|m4v|3gp|3g2|avi|mpeg|mpg|ts|mts|m2ts|flv|wmv)$/i;

const ALLOWED_AUDIO_MIME = new Set([
  'audio/mpeg',
  'audio/mpeg3',
  'audio/mp3',
  'audio/x-mp3',
  'audio/mp4',
  'audio/mp4a-latm',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/x-aac',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/ogg',
  'audio/flac',
  'audio/x-flac',
  'audio/opus',
  'audio/webm',
  'audio/x-ms-wma',
  'audio/amr',
  'audio/3gpp',
  'audio/aiff',
  'audio/x-aiff',
  'audio/x-caf',
]);
const ALLOWED_AUDIO_EXT = /\.(mp3|m4a|m4b|m4r|aac|wav|ogg|oga|flac|opus|wma|weba|amr|aiff?|caf|mpga)$/i;

export function isAudioUploadFile(file: File): boolean {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  return mime.startsWith('audio/') || ALLOWED_AUDIO_MIME.has(mime) || ALLOWED_AUDIO_EXT.test((file.name || '').trim());
}

export function inferImageMimeType(file: Pick<File, 'name' | 'type'>): string {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  if (mime && mime !== 'application/octet-stream' && mime.startsWith('image/')) {
    return mime === 'image/jpg' ? 'image/jpeg' : mime;
  }
  const cleanName = (file.name || '').trim().toLowerCase();
  if (/\.png$/i.test(cleanName)) return 'image/png';
  if (/\.webp$/i.test(cleanName)) return 'image/webp';
  if (/\.gif$/i.test(cleanName)) return 'image/gif';
  if (/\.avif$/i.test(cleanName)) return 'image/avif';
  if (/\.bmp$/i.test(cleanName)) return 'image/bmp';
  if (/\.heic$/i.test(cleanName)) return 'image/heic';
  if (/\.heif$/i.test(cleanName)) return 'image/heif';
  return 'image/jpeg';
}

export function inferMediaMimeType(file: File): string {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  if (mime && mime !== 'application/octet-stream' && (mime.startsWith('video/') || mime.startsWith('audio/'))) {
    return mime;
  }
  const cleanName = (file.name || '').trim().toLowerCase();
  if (/\.mp3$|\.mpga$/i.test(cleanName)) return 'audio/mpeg';
  if (/\.(m4a|m4b|m4r)$/i.test(cleanName)) return 'audio/mp4';
  if (/\.wav$/i.test(cleanName)) return 'audio/wav';
  if (/\.aac$/i.test(cleanName)) return 'audio/aac';
  if (/\.(ogg|oga|opus)$/i.test(cleanName)) return 'audio/ogg';
  if (/\.flac$/i.test(cleanName)) return 'audio/flac';
  if (/\.weba$/i.test(cleanName)) return 'audio/webm';
  if (/\.wma$/i.test(cleanName)) return 'audio/x-ms-wma';
  if (/\.amr$/i.test(cleanName)) return 'audio/amr';
  if (/\.aiff?$/i.test(cleanName)) return 'audio/aiff';
  if (/\.caf$/i.test(cleanName)) return 'audio/x-caf';
  if (/\.webm$/i.test(cleanName)) return 'video/webm';
  if (/\.mkv$/i.test(cleanName)) return 'video/x-matroska';
  if (/\.mov$/i.test(cleanName)) return 'video/quicktime';
  if (/\.(3gp|3g2)$/i.test(cleanName)) return 'video/3gpp';
  if (/\.avi$/i.test(cleanName)) return 'video/x-msvideo';
  if (/\.(ts|mts|m2ts)$/i.test(cleanName)) return 'video/mp2t';
  if (/\.m4v$/i.test(cleanName)) return 'video/mp4';
  return isAudioUploadFile(file) ? 'audio/mpeg' : 'video/mp4';
}

export function inferUploadMimeType(file: File): string {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  if (mime && mime !== 'application/octet-stream') {
    if (mime.startsWith('image/')) return inferImageMimeType(file);
    if (mime.startsWith('video/') || mime.startsWith('audio/')) return mime;
  }
  const cleanName = (file.name || '').trim();
  if (ALLOWED_POSTER_EXT.test(cleanName)) {
    return inferImageMimeType(file);
  }
  return inferMediaMimeType(file);
}

export function setDiscoveredApiBaseUrl(origin: string): void {
  if (typeof window === 'undefined') return;
  const clean = origin.trim().replace(/\/+$/, '');
  if (!clean.startsWith('https://')) return;
  if (/localhost|127\.0\.0\.1|ais-dev-/i.test(clean)) return;
  try {
    window.localStorage.setItem(DISCOVERED_API_BASE_KEY, clean);
  } catch {
    // Ignore storage quota errors
  }
}

export function getApiBaseUrl(): string {
  const envBase = String(
    (import.meta.env as Record<string, string | undefined> | undefined)?.VITE_API_BASE_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
  if (envBase) return envBase;
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    // On static hosts (like *.vercel.app) allow discovered live HTTPS vault origin
    if (host.endsWith('.vercel.app')) {
      try {
        const stored = (window.localStorage.getItem(DISCOVERED_API_BASE_KEY) || '').trim().replace(/\/+$/, '');
        if (stored.startsWith('https://') && !/localhost|127\.0\.0\.1|ais-dev-/i.test(stored)) {
          return stored;
        }
      } catch {
        // Ignore storage read errors
      }
    }
  }
  return '';
}

export function getGameServerUrl(): string {
  return String(
    (import.meta.env as Record<string, string | undefined> | undefined)?.VITE_GAME_SERVER_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
}

export function resolveApiUrl(apiPath: string): string {
  if (/^https?:\/\//i.test(apiPath)) return apiPath;
  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const envBase = getApiBaseUrl();
  return envBase ? `${envBase}${normalizedPath}` : normalizedPath;
}

export function resolveWsUrl(wsPath: string): string {
  if (/^wss?:\/\//i.test(wsPath)) return wsPath;
  const normalizedPath = wsPath.startsWith('/') ? wsPath : `/${wsPath}`;
  const envBase = getApiBaseUrl();
  if (envBase) {
    return `${envBase.replace(/^http/i, 'ws')}${normalizedPath}`;
  }
  const proto = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = typeof window !== 'undefined' ? window.location.host : 'localhost:3000';
  return `${proto}//${host}${normalizedPath}`;
}

export async function compressPosterIfNeeded(
  file: File,
  maxBytes = 600 * 1024,
  forceJpgConversion = false,
  maxWidth = 960
): Promise<File> {
  const isStandardPoster =
    ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes((file.type || '').toLowerCase()) &&
    /\.(jpe?g|png|webp)$/i.test(file.name || '');

  if (
    !file ||
    (!forceJpgConversion && file.size <= maxBytes) ||
    (file.size <= maxBytes && isStandardPoster) ||
    typeof document === 'undefined'
  ) {
    return file;
  }

  const encodeCanvas = (canvas: HTMLCanvasElement, quality: number) =>
    new Promise<Blob | null>((resolveBlob) => {
      canvas.toBlob((blob) => resolveBlob(blob), 'image/jpeg', quality);
    });

  return new Promise<File>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = async () => {
      try {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        let chosenBlob: Blob | null = null;
        for (const q of [0.84, 0.72, 0.58, 0.45]) {
          const candidate = await encodeCanvas(canvas, q);
          if (!candidate) break;
          chosenBlob = candidate;
          if (candidate.size <= maxBytes) break;
        }

        URL.revokeObjectURL(objectUrl);
        if (!chosenBlob || (!forceJpgConversion && chosenBlob.size >= file.size && file.size <= maxBytes)) {
          resolve(file);
          return;
        }
        const cleanBase = (file.name || 'poster').replace(/\.[^/.]+$/, '');
        resolve(new File([chosenBlob], `${cleanBase}.jpg`, { type: 'image/jpeg' }));
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

export function normalizeCloudName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  // Accept accidental full URLs like https://res.cloudinary.com/<cloud>/... or cloudinary://key:secret@<cloud>
  const resMatch = trimmed.match(/res\.cloudinary\.com\/([^/?#\s]+)/i);
  if (resMatch?.[1]) return resMatch[1].trim();
  const apiMatch = trimmed.match(/api\.cloudinary\.com\/v1_1\/([^/?#\s]+)/i);
  if (apiMatch?.[1]) return apiMatch[1].trim();
  const atMatch = trimmed.match(/@([a-z0-9_-]+)/i);
  if (trimmed.toLowerCase().startsWith('cloudinary://') && atMatch?.[1]) return atMatch[1].trim();
  return trimmed.replace(/^\/+|\/+$/g, '');
}

function readLocalCloudinaryConfig(): { cloudName: string; uploadPreset: string } {
  if (typeof window === 'undefined') return { cloudName: '', uploadPreset: '' };
  try {
    const raw = window.localStorage.getItem(LOCAL_CLOUDINARY_STORAGE_KEY);
    if (!raw) return { cloudName: '', uploadPreset: '' };
    const parsed = JSON.parse(raw) as { cloudName?: unknown; uploadPreset?: unknown };
    return {
      cloudName: typeof parsed.cloudName === 'string' ? normalizeCloudName(parsed.cloudName) : '',
      uploadPreset: typeof parsed.uploadPreset === 'string' ? parsed.uploadPreset.trim() : '',
    };
  } catch {
    return { cloudName: '', uploadPreset: '' };
  }
}

export function saveLocalCloudinaryConfig(cloudName: string, uploadPreset: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      LOCAL_CLOUDINARY_STORAGE_KEY,
      JSON.stringify({
        cloudName: normalizeCloudName(cloudName),
        uploadPreset: uploadPreset.trim(),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearLocalCloudinaryConfig(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LOCAL_CLOUDINARY_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function hydrateCloudinaryConfigFromServer(force = false): Promise<CloudinaryConfig> {
  if (!force && cachedServerCloudinaryConfig) {
    return getCloudinaryConfig();
  }
  if (!force && serverCloudinaryFetchPromise) {
    await serverCloudinaryFetchPromise.catch(() => null);
    return getCloudinaryConfig();
  }
  serverCloudinaryFetchPromise = (async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/cloudinary/config'), { cache: 'no-store' });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        cachedServerCloudinaryConfig = cachedServerCloudinaryConfig || {
          cloudName: '',
          uploadPreset: '',
          signedAvailable: false,
        };
        return cachedServerCloudinaryConfig;
      }
      const text = await res.text().catch(() => '');
      const parsed = text ? (JSON.parse(text) as Partial<ServerCloudinaryConfig>) : {};
      cachedServerCloudinaryConfig = {
        cloudName: typeof parsed.cloudName === 'string' ? normalizeCloudName(parsed.cloudName) : '',
        uploadPreset: typeof parsed.uploadPreset === 'string' ? parsed.uploadPreset.trim() : '',
        signedAvailable: Boolean(parsed.signedAvailable),
      };
    } catch {
      cachedServerCloudinaryConfig = cachedServerCloudinaryConfig || {
        cloudName: '',
        uploadPreset: '',
        signedAvailable: false,
      };
    } finally {
      serverCloudinaryFetchPromise = null;
    }
    return cachedServerCloudinaryConfig;
  })();

  await serverCloudinaryFetchPromise;
  return getCloudinaryConfig();
}

export function getCloudinaryConfig(): CloudinaryConfig {
  const env = (import.meta.env ?? {}) as Record<string, string | undefined>;
  const envCloud = normalizeCloudName(String(env.VITE_CLOUDINARY_CLOUD_NAME || ''));
  const envPreset = String(env.VITE_CLOUDINARY_UPLOAD_PRESET || '').trim();
  const serverCfg = cachedServerCloudinaryConfig;
  const localCfg = readLocalCloudinaryConfig();

  const hasExplicitCloud = Boolean(envCloud || localCfg.cloudName || serverCfg?.cloudName);
  const hasExplicitPreset = Boolean(envPreset || localCfg.uploadPreset || serverCfg?.uploadPreset);

  const cloudName =
    envCloud || localCfg.cloudName || serverCfg?.cloudName || DEFAULT_PUBLIC_CLOUD_NAME;
  const uploadPreset =
    envPreset || localCfg.uploadPreset || serverCfg?.uploadPreset || DEFAULT_PUBLIC_UPLOAD_PRESET;
  const signedAvailable = Boolean(serverCfg?.signedAvailable && cloudName);

  const missingVars: string[] = [];
  if (!cloudName) missingVars.push('VITE_CLOUDINARY_CLOUD_NAME');
  if (!uploadPreset && !signedAvailable) missingVars.push('VITE_CLOUDINARY_UPLOAD_PRESET');

  let source: CloudinaryConfig['source'] = 'none';
  if (missingVars.length === 0) {
    if (envCloud && envPreset) source = 'env';
    else if (localCfg.cloudName || localCfg.uploadPreset) source = 'local';
    else if (hasExplicitCloud || hasExplicitPreset) source = 'server';
    else source = 'default';
  }

  return {
    cloudName,
    uploadPreset,
    isConfigured: missingVars.length === 0,
    signedAvailable,
    missingVars,
    source,
  };
}

export function validatePosterFile(file: File): string | null {
  const mime = (file.type || '').toLowerCase();
  const validType =
    mime.startsWith('image/') ||
    ALLOWED_POSTER_MIME.has(mime) ||
    ALLOWED_POSTER_EXT.test(file.name || '');
  if (!validType) {
    return 'Poster must be an image file (JPG, PNG, WEBP, GIF, or AVIF).';
  }
  if (file.size > MAX_POSTER_BYTES) {
    return `Poster image is too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maximum allowed is 10 MB.`;
  }
  return null;
}

export function validateMediaFile(file: File, options?: { allowAudio?: boolean }): string | null {
  const allowAudio = options?.allowAudio ?? true;
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) {
    return allowAudio
      ? 'Please choose a video or audio file (images are not allowed here).'
      : 'Please choose a video file (images are not allowed here).';
  }
  const validVideo =
    mime.startsWith('video/') ||
    ALLOWED_VIDEO_MIME.has(mime) ||
    ALLOWED_VIDEO_EXT.test(file.name || '');
  const validAudio = allowAudio && isAudioUploadFile(file);

  if (!validVideo && !validAudio) {
    return allowAudio
      ? 'Please choose a valid video or music file (MP4, WEBM, MKV, MOV, MP3, M4A, WAV, FLAC, or OGG).'
      : 'Please choose a video file (MP4, WEBM, MKV, MOV, M4V, AVI, or 3GP).';
  }
  if (file.size <= 0) {
    return 'Selected media file is empty.';
  }
  if (file.size > MAX_VIDEO_BYTES) {
    return `Media file is too large (${(file.size / (1024 * 1024 * 1024)).toFixed(2)} GB). Maximum allowed is 2 GB.`;
  }
  return null;
}

export function validateVideoFile(file: File, allowAudio = true): string | null {
  return validateMediaFile(file, { allowAudio });
}

export class CloudinaryUploadPausedError extends Error {
  constructor(message = 'Upload paused. You can resume anytime.') {
    super(message);
    this.name = 'CloudinaryUploadPausedError';
  }
}

export class CloudinaryStorageRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CloudinaryStorageRejectedError';
  }
}

export class CloudinaryFileTooLargeError extends CloudinaryStorageRejectedError {
  constructor(message: string) {
    super(message);
    this.name = 'CloudinaryFileTooLargeError';
  }
}

const CLOUDINARY_RESUME_PREFIX = 'tsm_cld_resume_v1::';

export interface CloudinaryResumeRecord {
  uniqueUploadId: string;
  chunkSizeBytes: number;
  totalChunks: number;
  nextChunkIndex: number;
  fileSizeBytes: number;
  updatedAt: number;
}

function getCloudinaryResumeKey(file: File): string {
  return `${CLOUDINARY_RESUME_PREFIX}${file.name}::${file.size}::${file.lastModified}`;
}

export function readCloudinaryResumeState(file: File): CloudinaryResumeRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getCloudinaryResumeKey(file));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CloudinaryResumeRecord;
    if (
      !parsed?.uniqueUploadId ||
      parsed.fileSizeBytes !== file.size ||
      typeof parsed.chunkSizeBytes !== 'number' ||
      typeof parsed.nextChunkIndex !== 'number' ||
      Date.now() - Number(parsed.updatedAt || 0) > 24 * 60 * 60 * 1000
    ) {
      window.localStorage.removeItem(getCloudinaryResumeKey(file));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hasCloudinaryResumeState(file: File): boolean {
  const rec = readCloudinaryResumeState(file);
  return Boolean(rec && rec.nextChunkIndex > 0 && rec.nextChunkIndex < rec.totalChunks);
}

function saveCloudinaryResumeState(file: File, record: CloudinaryResumeRecord): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getCloudinaryResumeKey(file), JSON.stringify(record));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearCloudinaryResumeState(file: File): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getCloudinaryResumeKey(file));
  } catch {
    // Ignore storage errors
  }
}

class CloudinaryRetryableError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

function sendCloudinaryXhr(params: {
  endpoint: string;
  formData: FormData;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  pauseSignal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
}): Promise<Partial<CloudinaryUploadResult>> {
  const { endpoint, formData, headers, signal, pauseSignal, onProgress } = params;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    let stallTimer: number | null = null;

    const clearStallTimer = () => {
      if (stallTimer !== null) {
        window.clearTimeout(stallTimer);
        stallTimer = null;
      }
    };

    const cleanup = () => {
      clearStallTimer();
      signal?.removeEventListener('abort', onAbort);
      pauseSignal?.removeEventListener('abort', onPauseAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const resetStallTimer = () => {
      clearStallTimer();
      stallTimer = window.setTimeout(() => {
        try {
          xhr.abort();
        } catch {
          // Ignore abort errors
        }
        fail(
          new CloudinaryRetryableError(
            'Upload stalled with no data transferred for 90s — retrying...',
            408
          )
        );
      }, CLOUDINARY_STALL_TIMEOUT_MS);
    };

    const onAbort = () => {
      try {
        xhr.abort();
      } catch {
        // Ignore abort errors
      }
      fail(new Error('Upload cancelled.'));
    };

    const onPauseAbort = () => {
      try {
        xhr.abort();
      } catch {
        // Ignore abort errors
      }
      fail(new CloudinaryUploadPausedError('Upload paused. You can resume anytime.'));
    };

    if (pauseSignal?.aborted) {
      fail(new CloudinaryUploadPausedError('Upload paused. You can resume anytime.'));
      return;
    }
    if (signal?.aborted) {
      fail(new Error('Upload cancelled.'));
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    pauseSignal?.addEventListener('abort', onPauseAbort, { once: true });

    xhr.open('POST', endpoint, true);
    if (headers) {
      for (const [k, v] of Object.entries(headers)) {
        xhr.setRequestHeader(k, v);
      }
    }

    resetStallTimer();

    xhr.upload.onprogress = (event) => {
      resetStallTimer();
      if (event.lengthComputable && event.total > 0 && onProgress) {
        onProgress(event.loaded, event.total);
      }
    };

    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();

      let parsed: Partial<CloudinaryUploadResult> & {
        done?: boolean;
        error?: { message?: string };
      } = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}') as Partial<CloudinaryUploadResult> & {
          done?: boolean;
          error?: { message?: string };
        };
      } catch {
        // Fallback for non-JSON error body
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(parsed);
        return;
      }

      const apiErr = parsed.error?.message || '';
      const isTooLarge =
        xhr.status === 413 ||
        /file\s*size\s*too\s*large|maximum\s*is\s*\d+|max\s*file\s*size|exceeds\s*maximum/i.test(
          apiErr
        );
      if (isTooLarge) {
        reject(
          new CloudinaryFileTooLargeError(
            `Cloudinary rejected this file (${apiErr || 'File size too large'}). Switching automatically to Temple Vault Server...`
          )
        );
        return;
      }

      const isStorageOrQuotaRejected =
        xhr.status === 402 ||
        xhr.status === 420 ||
        xhr.status === 507 ||
        /storage\s*(limit|full|exceeded|quota)|quota\s*(exceeded|limit|reached)|bandwidth\s*(limit|exceeded)|credits?\s*(exhausted|exceeded|limit|insufficient)|account\s*(suspended|disabled|over\s*limit)|plan\s*limit|out\s*of\s*(storage|space|credits)/i.test(
          apiErr
        );
      if (isStorageOrQuotaRejected) {
        reject(
          new CloudinaryStorageRejectedError(
            `Cloudinary storage/quota rejected upload (${apiErr || `HTTP ${xhr.status}`}). Switching automatically to Temple Vault Server...`
          )
        );
        return;
      }

      const errMsg = apiErr
        ? `Cloudinary upload failed: ${apiErr}`
        : `Cloudinary upload failed (HTTP ${xhr.status || 0}). Verify your Cloud Name and Unsigned Upload Preset.`;

      if (xhr.status === 0 || xhr.status === 408 || xhr.status === 429 || xhr.status >= 500) {
        reject(new CloudinaryRetryableError(errMsg, xhr.status));
      } else {
        reject(new Error(errMsg));
      }
    };

    xhr.onerror = () => {
      fail(
        new CloudinaryRetryableError(
          'Network error while uploading to Cloudinary. Retrying chunk...'
        )
      );
    };

    xhr.ontimeout = () => {
      fail(
        new CloudinaryRetryableError(
          'Cloudinary request timed out on slow network. Retrying chunk...',
          408
        )
      );
    };

    xhr.onabort = () => {
      if (pauseSignal?.aborted) {
        fail(new CloudinaryUploadPausedError('Upload paused. You can resume anytime.'));
      } else {
        fail(new Error('Upload cancelled.'));
      }
    };

    xhr.send(formData);
  });
}

async function waitForAbortableDelay(
  ms: number,
  signal?: AbortSignal,
  pauseSignal?: AbortSignal
): Promise<void> {
  if (pauseSignal?.aborted) {
    throw new CloudinaryUploadPausedError('Upload paused. You can resume anytime.');
  }
  if (signal?.aborted) {
    throw new Error('Upload cancelled.');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const onAbort = () => {
      cleanup();
      reject(new Error('Upload cancelled.'));
    };

    const onPause = () => {
      cleanup();
      reject(new CloudinaryUploadPausedError('Upload paused. You can resume anytime.'));
    };

    const cleanup = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      pauseSignal?.removeEventListener('abort', onPause);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    pauseSignal?.addEventListener('abort', onPause, { once: true });
  });
}

async function waitForNetworkOnline(
  maxWaitMs: number,
  signal?: AbortSignal,
  pauseSignal?: AbortSignal
): Promise<void> {
  if (typeof navigator === 'undefined' || navigator.onLine !== false || typeof window === 'undefined') {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      resolve();
    }, maxWaitMs);

    const onOnline = () => {
      cleanup();
      resolve();
    };

    const onAbort = () => {
      cleanup();
      reject(new Error('Upload cancelled.'));
    };

    const onPause = () => {
      cleanup();
      reject(new CloudinaryUploadPausedError('Upload paused. You can resume anytime.'));
    };

    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      signal?.removeEventListener('abort', onAbort);
      pauseSignal?.removeEventListener('abort', onPause);
    };

    window.addEventListener('online', onOnline, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    pauseSignal?.addEventListener('abort', onPause, { once: true });
  });
}

async function withChunkRetry<T>(
  task: () => Promise<T>,
  signal?: AbortSignal,
  pauseSignal?: AbortSignal,
  maxAttempts = 6,
  onRetryStatus?: (attempt: number, maxAttempts: number, waitSec: number, offline: boolean) => void
): Promise<T> {
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (pauseSignal?.aborted) {
      throw new CloudinaryUploadPausedError('Upload paused. You can resume anytime.');
    }
    if (signal?.aborted) {
      throw new Error('Upload cancelled.');
    }
    try {
      return await task();
    } catch (err) {
      if (err instanceof CloudinaryUploadPausedError || pauseSignal?.aborted) {
        throw err instanceof CloudinaryUploadPausedError
          ? err
          : new CloudinaryUploadPausedError('Upload paused. You can resume anytime.');
      }
      if (signal?.aborted) throw err;
      const isRetryable = err instanceof CloudinaryRetryableError;
      lastError = err instanceof Error ? err : new Error('Upload chunk failed.');
      if (!isRetryable || attempt >= maxAttempts) {
        throw lastError;
      }
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const baseDelayMs = Math.min(12_000, 900 * Math.pow(2, attempt - 1));
      const jitterMs = Math.round(Math.random() * 450);
      const waitMs = baseDelayMs + jitterMs;
      onRetryStatus?.(attempt + 1, maxAttempts, Math.max(1, Math.round(waitMs / 1000)), isOffline);
      if (isOffline) {
        await waitForNetworkOnline(30_000, signal, pauseSignal);
      } else {
        await waitForAbortableDelay(waitMs, signal, pauseSignal);
      }
    }
  }
  throw lastError || new Error('Upload failed after retries.');
}

function resolveCloudinaryResourceType(file: File): 'image' | 'video' | 'auto' {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/') || ALLOWED_POSTER_EXT.test(file.name || '')) {
    return 'image';
  }
  // Cloudinary serves and ingests BOTH audio and video via the 'video' resource endpoint (required for chunked Content-Range uploads)
  if (
    isAudioUploadFile(file) ||
    mime.startsWith('video/') ||
    ALLOWED_VIDEO_MIME.has(mime) ||
    ALLOWED_VIDEO_EXT.test(file.name || '')
  ) {
    return 'video';
  }
  return 'auto';
}

interface SignedUploadParams {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder?: string;
}

async function requestSignedCloudinaryParams(
  folder?: string,
  getAuthToken?: (forceRefresh?: boolean) => Promise<string | null>
): Promise<SignedUploadParams | null> {
  if (!getAuthToken) return null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const token = await getAuthToken(attempt > 1);
      if (!token) return null;
      const res = await fetch(resolveApiUrl('/api/cloudinary/sign'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ folder }),
      });
      if (res.status === 401 && attempt === 1) {
        continue;
      }
      if (!res.ok) return null;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('application/json')) return null;
      const text = await res.text().catch(() => '');
      const data = text ? (JSON.parse(text) as Partial<SignedUploadParams>) : {};
      if (!data.signature || !data.apiKey || !data.timestamp || !data.cloudName) return null;
      return {
        cloudName: data.cloudName,
        apiKey: data.apiKey,
        timestamp: data.timestamp,
        signature: data.signature,
        folder: data.folder || folder,
      };
    } catch {
      if (attempt === 2) return null;
    }
  }
  return null;
}

function isCloudinaryFormatRejectedError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /unsupported|invalid\s+(video|audio|image|media)|format\s+not\s+supported|resource_type|cannot\s+process/i.test(
    err.message
  );
}

export async function uploadToCloudinaryUnsigned(
  file: File,
  options: UnsignedUploadOptions = {}
): Promise<CloudinaryUploadResult> {
  let cfg = getCloudinaryConfig();
  if (!cfg.isConfigured) {
    cfg = await hydrateCloudinaryConfigFromServer();
  }

  const { cloudName, uploadPreset, isConfigured, signedAvailable, missingVars } = cfg;

  if (!isConfigured) {
    throw new Error(
      `Cloudinary configuration missing: set ${missingVars.join(' and ')} first.`
    );
  }

  const resourceType = resolveCloudinaryResourceType(file);
  const endpointForType = (rType: 'image' | 'video' | 'auto' | 'raw') =>
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${rType}/upload`;
  // Chunked uploads on Cloudinary require an explicit resource type ('image' | 'video' | 'raw')
  const primaryChunkResourceType: 'image' | 'video' | 'raw' =
    resourceType === 'auto' ? 'video' : resourceType;

  let signedParams: SignedUploadParams | null = null;
  if (!uploadPreset && signedAvailable) {
    signedParams = await requestSignedCloudinaryParams(options.folder, options.getAuthToken);
  }
  if (!uploadPreset && !signedParams) {
    throw new Error(
      'Cloudinary unsigned upload preset is missing. Enter an Unsigned Upload Preset or sign in as Admin for signed uploads.'
    );
  }

  const appendAuthFields = (formData: FormData, activeSigned: SignedUploadParams | null) => {
    if (activeSigned) {
      formData.append('api_key', activeSigned.apiKey);
      formData.append('timestamp', String(activeSigned.timestamp));
      formData.append('signature', activeSigned.signature);
      if (activeSigned.folder) {
        formData.append('folder', activeSigned.folder);
      }
    } else {
      formData.append('upload_preset', uploadPreset);
      if (options.folder) {
        formData.append('folder', options.folder);
      }
    }
  };

  const profile = getCloudinaryTransferProfile();
  const startedAt = Date.now();

  const emitSpeedStats = (loadedBytes: number, totalBytes: number, baseLoaded = 0) => {
    if (!options.onStats) return;
    const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
    const deltaLoaded = Math.max(0, loadedBytes - baseLoaded);
    const bytesPerSec = deltaLoaded / elapsedSec;
    const remainingBytes = Math.max(0, totalBytes - loadedBytes);
    const etaSeconds = bytesPerSec > 1024 ? Math.round(remainingBytes / bytesPerSec) : null;
    options.onStats({ bytesPerSec, etaSeconds, loadedBytes, totalBytes });
  };

  const requestedChunkSize =
    options.chunkSizeBytes && options.chunkSizeBytes >= 5 * 1024 * 1024
      ? options.chunkSizeBytes
      : profile.chunkSizeBytes;
  const effectiveChunkThreshold = Math.min(profile.chunkThresholdBytes, requestedChunkSize);

  if (file.size <= effectiveChunkThreshold) {
    const candidateResourceTypes: Array<'image' | 'video' | 'auto' | 'raw'> =
      resourceType === 'image'
        ? ['image']
        : resourceType === 'video'
          ? ['video', 'auto', 'raw']
          : ['auto', 'video', 'raw'];

    const sendDirectAtEndpoint = async (rType: 'image' | 'video' | 'auto' | 'raw') => {
      const endpoint = endpointForType(rType);
      try {
        return await withChunkRetry(
          () => {
            const formData = new FormData();
            formData.append('file', file);
            appendAuthFields(formData, signedParams);

            return sendCloudinaryXhr({
              endpoint,
              formData,
              signal: options.signal,
              pauseSignal: options.pauseSignal,
              onProgress: (loaded, total) => {
                if (total > 0) {
                  options.onProgress?.(Math.min(100, Math.max(0, Math.round((loaded / total) * 100))));
                  emitSpeedStats(loaded, total);
                }
              },
            });
          },
          options.signal,
          options.pauseSignal,
          6,
          (attempt, maxAttempts, waitSec, isOffline) => {
            options.onStatus?.(
              isOffline
                ? 'Connection dropped — waiting for internet to resume Cloudinary upload...'
                : `Unstable connection — retrying Cloudinary upload (${attempt}/${maxAttempts}) in ${waitSec}s...`
            );
          }
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        const shouldRetrySigned =
          !signedParams &&
          signedAvailable &&
          Boolean(options.getAuthToken) &&
          /whitelisted|unsigned|preset|signature|api_key/i.test(msg);
        if (!shouldRetrySigned) throw err;

        signedParams = await requestSignedCloudinaryParams(options.folder, options.getAuthToken);
        if (!signedParams) throw err;

        return withChunkRetry(
          () => {
            const formData = new FormData();
            formData.append('file', file);
            appendAuthFields(formData, signedParams);

            return sendCloudinaryXhr({
              endpoint,
              formData,
              signal: options.signal,
              pauseSignal: options.pauseSignal,
              onProgress: (loaded, total) => {
                if (total > 0) {
                  options.onProgress?.(Math.min(100, Math.max(0, Math.round((loaded / total) * 100))));
                  emitSpeedStats(loaded, total);
                }
              },
            });
          },
          options.signal,
          options.pauseSignal,
          6
        );
      }
    };

    let parsed: Partial<CloudinaryUploadResult> | null = null;
    let lastDirectErr: unknown = null;
    for (let idx = 0; idx < candidateResourceTypes.length; idx += 1) {
      const rType = candidateResourceTypes[idx];
      try {
        parsed = await sendDirectAtEndpoint(rType);
        break;
      } catch (err) {
        lastDirectErr = err;
        const canFallbackFormat =
          idx + 1 < candidateResourceTypes.length &&
          !(err instanceof CloudinaryUploadPausedError) &&
          !(err instanceof CloudinaryStorageRejectedError) &&
          !options.signal?.aborted &&
          !options.pauseSignal?.aborted &&
          isCloudinaryFormatRejectedError(err);
        if (!canFallbackFormat) {
          throw err;
        }
      }
    }

    if (!parsed) {
      throw (lastDirectErr instanceof Error ? lastDirectErr : new Error('Cloudinary upload failed.'));
    }

    if (!parsed.secure_url || !parsed.public_id) {
      throw new Error('Cloudinary did not return a valid media URL. Verify that the upload preset is set to Unsigned.');
    }

    options.onProgress?.(100);
    return {
      secure_url: parsed.secure_url,
      public_id: parsed.public_id,
      resource_type: parsed.resource_type || resourceType,
      format: parsed.format,
      bytes: parsed.bytes,
      duration: parsed.duration,
      width: parsed.width,
      height: parsed.height,
    };
  }

  // Adaptive resumable chunked upload for large video/reel files (5 MB on slow/unstable links, 6–8 MB on fast links)
  const chunkResourceCandidates: Array<'image' | 'video' | 'raw'> =
    primaryChunkResourceType === 'image' ? ['image'] : ['video', 'raw'];

  const runChunkedUploadForType = async (
    chunkResourceType: 'image' | 'video' | 'raw'
  ): Promise<CloudinaryUploadResult> => {
    const chunkEndpoint = endpointForType(chunkResourceType);
    const totalBytes = file.size;
    const savedResume = readCloudinaryResumeState(file);
    const chunkSizeBytes = savedResume?.chunkSizeBytes || requestedChunkSize;
    const totalChunks = Math.ceil(totalBytes / chunkSizeBytes);
    const uniqueUploadId =
      savedResume && savedResume.totalChunks === totalChunks
        ? savedResume.uniqueUploadId
        : `tsm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const startIndex =
      savedResume && savedResume.totalChunks === totalChunks
        ? Math.max(0, Math.min(totalChunks - 1, savedResume.nextChunkIndex))
        : 0;
    const preloadedBytes = startIndex * chunkSizeBytes;
    let peakUploadedBytes = preloadedBytes;

    if (startIndex > 0) {
      const resumedPct = Math.min(99, Math.round((preloadedBytes / totalBytes) * 100));
      options.onProgress?.(resumedPct);
      options.onStatus?.(
        `Resuming Cloudinary chunk ${startIndex + 1}/${totalChunks} (${resumedPct}% saved)...`
      );
    }

    let lastResult: Partial<CloudinaryUploadResult> = {};

    for (let i = startIndex; i < totalChunks; i += 1) {
      if (options.pauseSignal?.aborted) {
        throw new CloudinaryUploadPausedError('Upload paused. You can resume anytime.');
      }
      if (options.signal?.aborted) {
        throw new Error('Upload cancelled.');
      }

      const start = i * chunkSizeBytes;
      const end = Math.min(totalBytes, start + chunkSizeBytes) - 1;
      const chunkBlob = file.slice(start, end + 1);
      options.onStatus?.(
        `Uploading chunk ${i + 1} of ${totalChunks} to Cloudinary...`
      );

      const notifyChunkRetry = (
        attempt: number,
        maxAttempts: number,
        waitSec: number,
        isOffline: boolean
      ) => {
        options.onStatus?.(
          isOffline
            ? `Connection lost on chunk ${i + 1}/${totalChunks} — waiting for internet to resume...`
            : `Unstable connection on chunk ${i + 1}/${totalChunks} — retrying (${attempt}/${maxAttempts}) in ${waitSec}s...`
        );
      };

      try {
        lastResult = await withChunkRetry(
          () => {
            const formData = new FormData();
            formData.append('file', chunkBlob, file.name);
            appendAuthFields(formData, signedParams);

            return sendCloudinaryXhr({
              endpoint: chunkEndpoint,
              formData,
              headers: {
                'X-Unique-Upload-Id': uniqueUploadId,
                'Content-Range': `bytes ${start}-${end}/${totalBytes}`,
              },
              signal: options.signal,
              pauseSignal: options.pauseSignal,
              onProgress: (loaded, chunkTotal) => {
                const uploadedSoFar = start + (chunkTotal > 0 ? Math.min(chunkBlob.size, loaded) : 0);
                peakUploadedBytes = Math.max(peakUploadedBytes, uploadedSoFar);
                const pct = Math.min(99, Math.max(0, Math.round((peakUploadedBytes / totalBytes) * 100)));
                options.onProgress?.(pct);
                emitSpeedStats(peakUploadedBytes, totalBytes, preloadedBytes);
              },
            });
          },
          options.signal,
          options.pauseSignal,
          6,
          notifyChunkRetry
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        const shouldRetrySigned =
          i === 0 &&
          !signedParams &&
          signedAvailable &&
          Boolean(options.getAuthToken) &&
          /whitelisted|unsigned|preset|signature|api_key/i.test(msg);
        if (!shouldRetrySigned) throw err;

        signedParams = await requestSignedCloudinaryParams(options.folder, options.getAuthToken);
        if (!signedParams) throw err;

        lastResult = await withChunkRetry(
          () => {
            const formData = new FormData();
            formData.append('file', chunkBlob, file.name);
            appendAuthFields(formData, signedParams);

            return sendCloudinaryXhr({
              endpoint: chunkEndpoint,
              formData,
              headers: {
                'X-Unique-Upload-Id': uniqueUploadId,
                'Content-Range': `bytes ${start}-${end}/${totalBytes}`,
              },
              signal: options.signal,
              pauseSignal: options.pauseSignal,
              onProgress: (loaded, chunkTotal) => {
                const uploadedSoFar = start + (chunkTotal > 0 ? Math.min(chunkBlob.size, loaded) : 0);
                peakUploadedBytes = Math.max(peakUploadedBytes, uploadedSoFar);
                const pct = Math.min(99, Math.max(0, Math.round((peakUploadedBytes / totalBytes) * 100)));
                options.onProgress?.(pct);
                emitSpeedStats(peakUploadedBytes, totalBytes, preloadedBytes);
              },
            });
          },
          options.signal,
          options.pauseSignal,
          6,
          notifyChunkRetry
        );
      }

      saveCloudinaryResumeState(file, {
        uniqueUploadId,
        chunkSizeBytes,
        totalChunks,
        nextChunkIndex: i + 1,
        fileSizeBytes: totalBytes,
        updatedAt: Date.now(),
      });
    }

    clearCloudinaryResumeState(file);

    if (!lastResult.secure_url || !lastResult.public_id) {
      throw new Error('Cloudinary chunked upload completed without returning a media URL.');
    }

    options.onProgress?.(100);
    return {
      secure_url: lastResult.secure_url,
      public_id: lastResult.public_id,
      resource_type: lastResult.resource_type || chunkResourceType,
      format: lastResult.format,
      bytes: lastResult.bytes,
      duration: lastResult.duration,
      width: lastResult.width,
      height: lastResult.height,
    };
  };

  let lastChunkErr: unknown = null;
  for (let idx = 0; idx < chunkResourceCandidates.length; idx += 1) {
    try {
      return await runChunkedUploadForType(chunkResourceCandidates[idx]);
    } catch (err) {
      lastChunkErr = err;
      const canFallbackFormat =
        idx + 1 < chunkResourceCandidates.length &&
        !(err instanceof CloudinaryUploadPausedError) &&
        !(err instanceof CloudinaryStorageRejectedError) &&
        !options.signal?.aborted &&
        !options.pauseSignal?.aborted &&
        isCloudinaryFormatRejectedError(err);
      if (!canFallbackFormat) throw err;
      clearCloudinaryResumeState(file);
    }
  }
  throw (lastChunkErr instanceof Error ? lastChunkErr : new Error('Cloudinary upload failed.'));
}

function isDeviceSaveDataPreferred(): boolean {
  return isLowDataModeActive();
}

export function getOptimizedPosterUrl(url: string, width = 540, forceDataSaver = false): string {
  if (!url || !url.includes('res.cloudinary.com') || !url.includes('/upload/')) {
    return url;
  }
  const lowData = forceDataSaver || isDeviceSaveDataPreferred();
  const maxWidth = width >= 720 ? 480 : 280;
  const targetWidth = lowData ? Math.min(width, maxWidth) : width;
  const qualityParam = lowData ? 'q_auto:low' : 'q_auto:good';
  return url.replace('/upload/', `/upload/f_auto,${qualityParam},w_${targetWidth},c_limit/`);
}

export function getOptimizedPosterSrcSet(url: string, forceDataSaver = false): string {
  if (!url || !url.includes('res.cloudinary.com') || !url.includes('/upload/')) {
    return '';
  }
  const lowData = forceDataSaver || isDeviceSaveDataPreferred();
  const widths = lowData ? [280, 420] : [320, 540, 800];
  return widths
    .map((w) => `${getOptimizedPosterUrl(url, w, forceDataSaver)} ${w}w`)
    .join(', ');
}

export function getOptimizedVideoUrl(
  url: string,
  qualitySetting: 'auto' | '360p' | '480p' | '720p' | '1080p',
  isLowNetwork = false
): string {
  if (
    !url ||
    !url.includes('res.cloudinary.com') ||
    !url.includes('/video/upload/')
  ) {
    return url;
  }

  let resolved = qualitySetting;
  if (resolved === 'auto') {
    if (isDeviceSaveDataPreferred() || isLowNetwork) {
      resolved = '360p';
    } else {
      return url.replace('/video/upload/', '/video/upload/q_auto:good/');
    }
  }

  if (resolved === '360p') {
    return url.replace('/video/upload/', '/video/upload/f_mp4,vc_auto,h_360,c_limit,q_auto:low/');
  }
  if (resolved === '480p') {
    return url.replace('/video/upload/', '/video/upload/f_mp4,vc_auto,h_480,c_limit,q_auto:eco/');
  }
  if (resolved === '720p') {
    return url.replace('/video/upload/', '/video/upload/f_mp4,vc_auto,h_720,c_limit,q_auto:good/');
  }
  return url;
}

export function getDownloadAttachmentUrl(url: string): string {
  if (!url || !url.includes('res.cloudinary.com') || !url.includes('/upload/')) {
    return url;
  }
  if (url.includes('fl_attachment')) return url;
  return url.replace('/upload/', '/upload/fl_attachment/');
}

export function getCloudinaryAutoPosterUrl(videoSecureUrl: string): string | null {
  if (!videoSecureUrl || !videoSecureUrl.includes('/video/upload/')) {
    return null;
  }
  return videoSecureUrl
    .replace('/video/upload/', '/video/upload/so_1,w_540,q_auto,f_jpg/')
    .replace(/\.[^/.?#]+(\?.*)?$/i, '.jpg');
}

export function getAdaptiveMovieHlsUrl(url: string): string | null {
  if (
    !url ||
    !url.includes('res.cloudinary.com') ||
    !url.includes('/video/upload/')
  ) {
    return null;
  }
  const [baseWithQuery] = url.split('#');
  const [cleanPath] = baseWithQuery.split('?');
  if (/\.m3u8$/i.test(cleanPath)) return cleanPath;
  const withProfile = cleanPath.includes('/sp_')
    ? cleanPath
    : cleanPath.replace('/video/upload/', '/video/upload/sp_auto/');
  return withProfile.replace(/\.(mp4|mov|webm|m4v|avi|mkv|3gp)$/i, '.m3u8');
}
