import { inferMediaMimeType, resolveApiUrl, type UploadSpeedStats } from '../services/cloudinary';
import type { Movie } from '../types/cinema';
import { formatFileSize } from './format';
import { safeReadJson } from './safeJson';

export class UploadPausedError extends Error {
  constructor(message = 'Upload paused.') {
    super(message);
    this.name = 'UploadPausedError';
  }
}

export class StaticHostUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaticHostUploadError';
  }
}

export class UploadHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'UploadHttpError';
    this.status = status;
  }
}

const VAULT_RESUME_PREFIX = 'tsm_vault_resume_v1::';

interface VaultResumeRecord {
  uploadId: string;
  chunkSizeBytes: number;
  totalChunks: number;
  fileSizeBytes: number;
  fileName: string;
  updatedAt: number;
}

function getVaultResumeKey(file: File): string {
  return `${VAULT_RESUME_PREFIX}${file.name}::${file.size}::${file.lastModified}`;
}

export function readVaultResumeState(file: File): VaultResumeRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getVaultResumeKey(file));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VaultResumeRecord;
    if (
      !parsed?.uploadId ||
      parsed.fileSizeBytes !== file.size ||
      typeof parsed.chunkSizeBytes !== 'number' ||
      Date.now() - Number(parsed.updatedAt || 0) > 24 * 60 * 60 * 1000
    ) {
      window.localStorage.removeItem(getVaultResumeKey(file));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveVaultResumeState(file: File, record: VaultResumeRecord): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getVaultResumeKey(file), JSON.stringify(record));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearVaultResumeState(file: File): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getVaultResumeKey(file));
  } catch {
    // Ignore storage errors
  }
}

export async function discardSavedVaultUpload(
  file: File,
  token?: string | null
): Promise<void> {
  const saved = readVaultResumeState(file);
  clearVaultResumeState(file);
  if (saved?.uploadId && token) {
    await fetch(resolveApiUrl(`/api/movies/chunked/${encodeURIComponent(saved.uploadId)}/abort`), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }
}

interface NetworkConnHint {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
}

export interface VaultUploadStats extends UploadSpeedStats {
  chunkSizeBytes: number;
  concurrency: number;
}

const CHUNK_SIZE_LADDER = [
  4 * 1024 * 1024, // 4 MB (fast networks)
  2 * 1024 * 1024, // 2 MB (standard broadband/4G)
  1024 * 1024, // 1 MB (slow/mobile 3G/2G)
  512 * 1024, // 512 KB (strict proxy fallback)
  256 * 1024, // 256 KB (ultra-strict proxy fallback)
] as const;

const STALL_TIMEOUT_MS = 90_000;

export function getAdaptiveVaultTransferProfile(): {
  initialChunkSizeBytes: number;
  concurrency: number;
  directMaxBytes: number;
  isSlowNetwork: boolean;
} {
  if (typeof navigator === 'undefined') {
    return {
      initialChunkSizeBytes: 2 * 1024 * 1024,
      concurrency: 4,
      directMaxBytes: 2 * 1024 * 1024,
      isSlowNetwork: false,
    };
  }
  const conn = (navigator as Navigator & { connection?: NetworkConnHint }).connection;
  const eff = conn?.effectiveType || '';
  const downlink = typeof conn?.downlink === 'number' ? conn.downlink : undefined;
  const isSlowNetwork =
    Boolean(conn?.saveData) ||
    eff === '2g' ||
    eff === 'slow-2g' ||
    eff === '3g' ||
    (downlink !== undefined && downlink > 0 && downlink < 2);

  if (isSlowNetwork) {
    return {
      initialChunkSizeBytes: 1024 * 1024,
      concurrency: 3,
      directMaxBytes: 1024 * 1024,
      isSlowNetwork: true,
    };
  }

  const isFastNetwork = eff === '4g' && (downlink === undefined || downlink >= 4);
  if (isFastNetwork) {
    return {
      initialChunkSizeBytes: 4 * 1024 * 1024,
      concurrency: 5,
      directMaxBytes: 4 * 1024 * 1024,
      isSlowNetwork: false,
    };
  }

  return {
    initialChunkSizeBytes: 2 * 1024 * 1024,
    concurrency: 4,
    directMaxBytes: 2 * 1024 * 1024,
    isSlowNetwork: false,
  };
}

export function formatUploadTelemetry(stats: UploadSpeedStats | null): string {
  if (!stats || stats.bytesPerSec <= 0) return '';
  const speedText =
    stats.bytesPerSec >= 1024 * 1024
      ? `${(stats.bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`
      : `${Math.max(1, Math.round(stats.bytesPerSec / 1024))} KB/s`;

  if (stats.etaSeconds === null || !Number.isFinite(stats.etaSeconds)) {
    return speedText;
  }
  const eta = Math.max(1, stats.etaSeconds);
  const mins = Math.floor(eta / 60);
  const secs = eta % 60;
  const etaText = mins > 0 ? `~${mins}m ${secs}s left` : `~${secs}s left`;
  return `${speedText} · ${etaText}`;
}

function mapHttpStatusFallback(status: number, rawText: string): string {
  if (status === 413) {
    return 'File chunk exceeded proxy body size limit (HTTP 413 Payload Too Large).';
  }
  if (status === 401) {
    return 'Administrator sign-in expired (HTTP 401). Please log in again and retry.';
  }
  if (status === 403) {
    return 'Access denied (HTTP 403): Only the administrator account can upload movies.';
  }
  if (status === 404) {
    return 'Upload endpoint or session not found (HTTP 404). Please retry.';
  }
  if (status >= 502 && status <= 504) {
    return `Server gateway timeout or temporary unavailability (HTTP ${status}). Please try again.`;
  }
  const cleanSnippet = rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
  return cleanSnippet
    ? `Upload failed (HTTP ${status}): ${cleanSnippet}`
    : `Upload failed with server status HTTP ${status}.`;
}

function isSpaHtmlFallback(status: number, contentType: string, rawText: string): boolean {
  if (!contentType.includes('text/html')) {
    return status === 404 || status === 405;
  }
  if (status === 413 || status >= 500) {
    return false;
  }
  return status === 200 || status === 404 || status === 405 || rawText.includes('<div id="root">');
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();

  if (contentType.includes('application/json')) {
    let parsed: (T & { error?: string }) | null = null;
    try {
      parsed = JSON.parse(rawText || '{}') as T & { error?: string };
    } catch {
      throw new UploadHttpError(res.status, `Upload server returned malformed JSON (HTTP ${res.status}).`);
    }
    if (!res.ok) {
      throw new UploadHttpError(res.status, parsed?.error || mapHttpStatusFallback(res.status, rawText));
    }
    return parsed as T;
  }

  if (isSpaHtmlFallback(res.status, contentType, rawText)) {
    throw new StaticHostUploadError(
      'Static hosting detected (no Node upload server at /api/movies).'
    );
  }

  throw new UploadHttpError(
    res.status || 500,
    res.ok
      ? `Upload server returned non-JSON response (${contentType || 'unknown content type'}).`
      : mapHttpStatusFallback(res.status, rawText)
  );
}

export function sendVaultXhr<T>(params: {
  url: string;
  body: FormData | Blob;
  contentType?: string;
  token: string | null;
  signal: AbortSignal;
  pauseSignal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
}): Promise<T> {
  const { url, body, contentType, token, signal, pauseSignal, onProgress } = params;

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    let stallTimer: number | null = null;

    const clearStall = () => {
      if (stallTimer !== null) {
        window.clearTimeout(stallTimer);
        stallTimer = null;
      }
    };

    const cleanup = () => {
      clearStall();
      signal.removeEventListener('abort', onAbort);
      pauseSignal?.removeEventListener('abort', onPauseAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const resetStallTimer = () => {
      clearStall();
      stallTimer = window.setTimeout(() => {
        try {
          xhr.abort();
        } catch {
          // Ignore abort errors
        }
        fail(
          new UploadHttpError(
            408,
            'Upload connection stalled for 90s without data transfer — retrying chunk...'
          )
        );
      }, STALL_TIMEOUT_MS);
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
      fail(new UploadPausedError('Upload paused. You can resume anytime.'));
    };

    if (pauseSignal?.aborted) {
      fail(new UploadPausedError('Upload paused. You can resume anytime.'));
      return;
    }
    if (signal.aborted) {
      fail(new Error('Upload cancelled.'));
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    pauseSignal?.addEventListener('abort', onPauseAbort, { once: true });

    xhr.open('POST', url, true);
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }
    if (contentType) {
      xhr.setRequestHeader('Content-Type', contentType);
    }

    resetStallTimer();

    xhr.upload.onprogress = (event) => {
      resetStallTimer();
      if (event.lengthComputable && onProgress) {
        onProgress(event.loaded, event.total);
      }
    };

    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();

      const respCt = (xhr.getResponseHeader('content-type') || '').toLowerCase();
      const rawText = xhr.responseText || '';

      if (!respCt.includes('application/json')) {
        if (isSpaHtmlFallback(xhr.status, respCt, rawText)) {
          reject(
            new StaticHostUploadError(
              'Static hosting detected (no Node upload server at /api/movies).'
            )
          );
          return;
        }
        reject(
          new UploadHttpError(
            xhr.status || 500,
            xhr.status >= 200 && xhr.status < 300
              ? `Upload server returned non-JSON response (${respCt || 'text/html'}).`
              : mapHttpStatusFallback(xhr.status, rawText)
          )
        );
        return;
      }

      let parsed: (T & { error?: string }) | null = null;
      try {
        parsed = JSON.parse(rawText || '{}') as T & { error?: string };
      } catch {
        reject(
          new UploadHttpError(
            xhr.status,
            `Upload server returned unreadable JSON (HTTP ${xhr.status}).`
          )
        );
        return;
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(parsed as T);
      } else {
        reject(
          new UploadHttpError(
            xhr.status,
            parsed?.error || mapHttpStatusFallback(xhr.status, rawText)
          )
        );
      }
    };

    xhr.onerror = () => {
      fail(
        new UploadHttpError(
          0,
          'Network connection dropped while uploading. Retrying automatically...'
        )
      );
    };

    xhr.onabort = () => {
      if (pauseSignal?.aborted) {
        fail(new UploadPausedError('Upload paused. You can resume anytime.'));
      } else {
        fail(new Error('Upload cancelled.'));
      }
    };

    xhr.send(body);
  });
}

export async function uploadMovieToVaultServer(params: {
  videoFile: File;
  posterFile: File | null;
  appendMetadata: (formData: FormData) => void;
  initialToken: string;
  refreshToken: () => Promise<string | null>;
  signal: AbortSignal;
  pauseSignal?: AbortSignal;
  onProgress: (percent: number) => void;
  onStatus: (statusText: string) => void;
  onStats?: (stats: VaultUploadStats) => void;
}): Promise<Movie> {
  const {
    videoFile,
    posterFile,
    appendMetadata,
    initialToken,
    refreshToken,
    signal,
    pauseSignal,
    onProgress,
    onStatus,
    onStats,
  } = params;

  const profile = getAdaptiveVaultTransferProfile();
  let activeToken = initialToken;
  let activeUploadId: string | null = null;

  const abortRemoteSession = async (uploadId: string | null) => {
    clearVaultResumeState(videoFile);
    if (!uploadId) return;
    await fetch(resolveApiUrl(`/api/movies/chunked/${encodeURIComponent(uploadId)}/abort`), {
      method: 'POST',
      headers: { Authorization: `Bearer ${activeToken}` },
    }).catch(() => {});
  };

  // Single-request fast path ONLY for tiny files <= 512 KB (anything larger uses resumable chunks so Pause/Resume works anytime)
  const tinyDirectThreshold = Math.min(profile.directMaxBytes, 512 * 1024);
  if (videoFile.size <= tinyDirectThreshold) {
    try {
      const startedAt = Date.now();
      onStatus('Uploading media file to Temple Vault Server...');
      const sendDirectOnce = async (tokenToUse: string) => {
        const fd = new FormData();
        fd.append('video', videoFile);
        if (posterFile) fd.append('poster', posterFile);
        appendMetadata(fd);

        return sendVaultXhr<{ movie: Movie }>({
          url: resolveApiUrl('/api/movies'),
          body: fd,
          token: tokenToUse,
          signal,
          pauseSignal,
          onProgress: (loaded, total) => {
            if (total > 0) {
              onProgress(Math.min(99, Math.round((loaded / total) * 100)));
              if (onStats) {
                const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
                const bytesPerSec = loaded / elapsedSec;
                const etaSeconds =
                  bytesPerSec > 1024 ? Math.round(Math.max(0, total - loaded) / bytesPerSec) : null;
                onStats({
                  bytesPerSec,
                  etaSeconds,
                  loadedBytes: loaded,
                  totalBytes: total,
                  chunkSizeBytes: videoFile.size,
                  concurrency: 1,
                });
              }
            }
          },
        });
      };

      let parsed: { movie: Movie };
      try {
        parsed = await sendDirectOnce(activeToken);
      } catch (firstDirectErr) {
        if (firstDirectErr instanceof UploadHttpError && firstDirectErr.status === 401) {
          const refreshed = await refreshToken();
          if (refreshed) {
            activeToken = refreshed;
            parsed = await sendDirectOnce(activeToken);
          } else {
            throw firstDirectErr;
          }
        } else {
          throw firstDirectErr;
        }
      }
      onProgress(100);
      return parsed.movie;
    } catch (directErr) {
      if (
        directErr instanceof StaticHostUploadError ||
        directErr instanceof UploadPausedError ||
        pauseSignal?.aborted ||
        signal.aborted
      ) {
        throw directErr;
      }
      if (!(directErr instanceof UploadHttpError && directErr.status === 413)) {
        throw directErr;
      }
      onStatus('Switching to adaptive chunked upload...');
    }
  }

  const runChunkedAtSize = async (
    chunkSizeBytes: number,
    resumeSession?: VaultResumeRecord | null
  ): Promise<Movie> => {
    const totalChunks = Math.ceil(videoFile.size / chunkSizeBytes);
    const chunkLabel = formatFileSize(chunkSizeBytes).replace(/\.0\s/, ' ');
    let uploadId = '';
    const uploadedSet = new Set<number>();

    if (
      resumeSession &&
      resumeSession.chunkSizeBytes === chunkSizeBytes &&
      resumeSession.totalChunks === totalChunks
    ) {
      try {
        onStatus('Resuming upload — checking parts already saved on server...');
        let statusRes = await fetch(
          resolveApiUrl(`/api/movies/chunked/${encodeURIComponent(resumeSession.uploadId)}/status`),
          {
            headers: { Authorization: `Bearer ${activeToken}` },
            signal,
          }
        );
        if (statusRes.status === 401) {
          const refreshed = await refreshToken();
          if (refreshed) {
            activeToken = refreshed;
            statusRes = await fetch(
              resolveApiUrl(`/api/movies/chunked/${encodeURIComponent(resumeSession.uploadId)}/status`),
              {
                headers: { Authorization: `Bearer ${activeToken}` },
                signal,
              }
            );
          }
        }
        if (statusRes.ok) {
          const statusData = await safeReadJson<{
            uploadId?: string;
            uploadedIndices?: number[];
          }>(statusRes);
          if (statusData?.uploadId && Array.isArray(statusData.uploadedIndices)) {
            uploadId = statusData.uploadId;
            for (const idx of statusData.uploadedIndices) {
              if (Number.isInteger(idx) && idx >= 0 && idx < totalChunks) {
                uploadedSet.add(idx);
              }
            }
          }
        }
      } catch {
        // Ignore resume probe error and initialize fresh session below
      }
    }

    if (!uploadId) {
      onStatus(
        `Initializing fast upload (${totalChunks} × ${chunkLabel}${
          profile.isSlowNetwork ? ', slow-link mode' : ''
        })...`
      );
      const initBody = JSON.stringify({
        fileName: videoFile.name,
        mimeType: inferMediaMimeType(videoFile),
        fileSizeBytes: videoFile.size,
        totalChunks,
      });
      let initRes = await fetch(resolveApiUrl('/api/movies/chunked/init'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${activeToken}`,
        },
        signal,
        body: initBody,
      });
      if (initRes.status === 401) {
        const refreshed = await refreshToken();
        if (refreshed) {
          activeToken = refreshed;
          initRes = await fetch(resolveApiUrl('/api/movies/chunked/init'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${activeToken}`,
            },
            signal,
            body: initBody,
          });
        }
      }
      const initData = await parseJsonResponse<{ uploadId: string }>(initRes);
      uploadId = initData.uploadId;
    }

    activeUploadId = uploadId;
    saveVaultResumeState(videoFile, {
      uploadId,
      chunkSizeBytes,
      totalChunks,
      fileSizeBytes: videoFile.size,
      fileName: videoFile.name,
      updatedAt: Date.now(),
    });

    const partLoadedBytes = new Array<number>(totalChunks).fill(0);
    let preloadedBytes = 0;
    let completedChunks = 0;
    for (const idx of uploadedSet) {
      const start = idx * chunkSizeBytes;
      const end = Math.min(videoFile.size, start + chunkSizeBytes);
      const sz = Math.max(0, end - start);
      partLoadedBytes[idx] = sz;
      preloadedBytes += sz;
      completedChunks += 1;
    }

    const startedAt = Date.now();
    const concurrency = Math.min(profile.concurrency, Math.max(1, totalChunks - completedChunks));

    const emitProgress = () => {
      const totalLoaded = partLoadedBytes.reduce((sum, b) => sum + b, 0);
      const frac = videoFile.size > 0 ? totalLoaded / videoFile.size : 0;
      onProgress(Math.min(95, Math.round(frac * 95)));
      if (onStats) {
        const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
        const deltaLoaded = Math.max(0, totalLoaded - preloadedBytes);
        const bytesPerSec = deltaLoaded / elapsedSec;
        const remainingBytes = Math.max(0, videoFile.size - totalLoaded);
        const etaSeconds =
          bytesPerSec > 1024 ? Math.round(remainingBytes / bytesPerSec) : null;
        onStats({
          bytesPerSec,
          etaSeconds,
          loadedBytes: totalLoaded,
          totalBytes: videoFile.size,
          chunkSizeBytes,
          concurrency,
        });
      }
    };

    if (completedChunks > 0) {
      emitProgress();
      onStatus(`Resuming from ${completedChunks}/${totalChunks} saved parts...`);
    }

    const uploadSingleChunk = async (i: number) => {
      const start = i * chunkSizeBytes;
      const end = Math.min(videoFile.size, start + chunkSizeBytes);
      const chunkBlob = videoFile.slice(start, end);

      let lastErr: Error | null = null;
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        if (pauseSignal?.aborted) {
          throw new UploadPausedError('Upload paused. You can resume anytime.');
        }
        if (signal.aborted) throw new Error('Upload cancelled.');
        try {
          if (attempt > 1) {
            onStatus(`Retrying part ${i + 1}/${totalChunks} (attempt ${attempt})...`);
          }
          await sendVaultXhr<{ received: boolean }>({
            url: resolveApiUrl(
              `/api/movies/chunked/${encodeURIComponent(uploadId)}/part?chunkIndex=${i}`
            ),
            body: chunkBlob,
            contentType: 'application/octet-stream',
            token: activeToken,
            signal,
            pauseSignal,
            onProgress: (loaded) => {
              partLoadedBytes[i] = Math.min(chunkBlob.size, loaded);
              emitProgress();
            },
          });
          partLoadedBytes[i] = chunkBlob.size;
          completedChunks += 1;
          saveVaultResumeState(videoFile, {
            uploadId,
            chunkSizeBytes,
            totalChunks,
            fileSizeBytes: videoFile.size,
            fileName: videoFile.name,
            updatedAt: Date.now(),
          });
          onStatus(
            `Uploading (${completedChunks}/${totalChunks} parts · ${concurrency}× parallel)...`
          );
          emitProgress();
          return;
        } catch (chunkErr) {
          if (
            chunkErr instanceof UploadPausedError ||
            pauseSignal?.aborted
          ) {
            partLoadedBytes[i] = 0;
            throw chunkErr instanceof UploadPausedError
              ? chunkErr
              : new UploadPausedError('Upload paused. You can resume anytime.');
          }
          if (signal.aborted) throw chunkErr;
          if (chunkErr instanceof StaticHostUploadError) throw chunkErr;
          if (chunkErr instanceof UploadHttpError && chunkErr.status === 413) {
            throw chunkErr;
          }
          if (chunkErr instanceof UploadHttpError && chunkErr.status === 401) {
            const refreshed = await refreshToken();
            if (refreshed) activeToken = refreshed;
          }
          partLoadedBytes[i] = 0;
          lastErr = chunkErr instanceof Error ? chunkErr : new Error('Chunk upload failed.');
          await new Promise((r) => setTimeout(r, Math.min(5000, 500 * attempt)));
        }
      }
      throw lastErr || new Error(`Failed uploading part ${i + 1} of ${totalChunks}.`);
    };

    try {
      const pendingIndices: number[] = [];
      for (let i = 0; i < totalChunks; i += 1) {
        if (!uploadedSet.has(i)) {
          pendingIndices.push(i);
        }
      }

      let cursor = 0;
      // Probe first pending chunk when chunks > 512 KB on a fresh session so a strict proxy 413 steps down in 1 RTT
      if (uploadedSet.size === 0 && pendingIndices.length > 1 && chunkSizeBytes > 512 * 1024) {
        onStatus(`Testing optimal ${chunkLabel} chunk speed...`);
        await uploadSingleChunk(pendingIndices[0]);
        cursor = 1;
      }

      if (cursor < pendingIndices.length) {
        const worker = async () => {
          while (true) {
            if (pauseSignal?.aborted) {
              throw new UploadPausedError('Upload paused. You can resume anytime.');
            }
            if (signal.aborted) throw new Error('Upload cancelled.');
            const idxPos = cursor;
            if (idxPos >= pendingIndices.length) return;
            cursor += 1;
            await uploadSingleChunk(pendingIndices[idxPos]);
          }
        };
        const remaining = pendingIndices.length - cursor;
        await Promise.all(
          Array.from({ length: Math.min(concurrency, remaining) }, () => worker())
        );
      }

      if (pauseSignal?.aborted) {
        throw new UploadPausedError('Upload paused. You can resume anytime.');
      }

      onStatus('Finalizing file on Temple Vault Server...');
      onProgress(96);

      let completed: { movie: Movie } | null = null;
      let completeErr: Error | null = null;
      let finalToken = (await refreshToken()) || activeToken;

      for (let attempt = 1; attempt <= 3; attempt += 1) {
        if (signal.aborted) throw new Error('Upload cancelled.');
        try {
          const completeForm = new FormData();
          if (posterFile) {
            completeForm.append('poster', posterFile);
          }
          appendMetadata(completeForm);

          completed = await sendVaultXhr<{ movie: Movie }>({
            url: resolveApiUrl(`/api/movies/chunked/${encodeURIComponent(uploadId)}/complete`),
            body: completeForm,
            token: finalToken,
            signal,
          });
          break;
        } catch (err) {
          completeErr = err instanceof Error ? err : new Error('Failed to finalize upload.');
          if (signal.aborted || err instanceof StaticHostUploadError) throw err;
          if (err instanceof UploadHttpError && err.status === 401) {
            const refreshed = await refreshToken();
            if (refreshed) {
              activeToken = refreshed;
              finalToken = refreshed;
            }
          }
          const retryable =
            err instanceof UploadHttpError &&
            (err.status === 0 ||
              err.status === 401 ||
              err.status === 408 ||
              err.status === 502 ||
              err.status === 503 ||
              err.status === 504);
          if (!retryable || attempt >= 3) {
            throw completeErr;
          }
          onStatus(`Retrying server finalization (attempt ${attempt + 1}/3)...`);
          await new Promise((r) => setTimeout(r, 900 * attempt));
        }
      }

      if (!completed?.movie) {
        throw completeErr || new Error('Upload completion failed.');
      }
      clearVaultResumeState(videoFile);
      activeUploadId = null;
      return completed.movie;
    } catch (err) {
      if (err instanceof UploadPausedError || pauseSignal?.aborted) {
        // Keep uploaded chunks intact on the server and preserve localStorage resume cursor
        saveVaultResumeState(videoFile, {
          uploadId,
          chunkSizeBytes,
          totalChunks,
          fileSizeBytes: videoFile.size,
          fileName: videoFile.name,
          updatedAt: Date.now(),
        });
        throw err instanceof UploadPausedError
          ? err
          : new UploadPausedError('Upload paused. You can resume anytime.');
      }
      await abortRemoteSession(activeUploadId);
      activeUploadId = null;
      throw err;
    }
  };

  const savedResume = readVaultResumeState(videoFile);
  if (savedResume) {
    try {
      return await runChunkedAtSize(savedResume.chunkSizeBytes, savedResume);
    } catch (err) {
      if (
        err instanceof UploadPausedError ||
        err instanceof StaticHostUploadError ||
        pauseSignal?.aborted ||
        signal.aborted
      ) {
        throw err;
      }
      clearVaultResumeState(videoFile);
    }
  }

  const startIdx = Math.max(
    0,
    CHUNK_SIZE_LADDER.findIndex((size) => size <= profile.initialChunkSizeBytes)
  );
  const candidateSizes = CHUNK_SIZE_LADDER.slice(startIdx);

  for (let i = 0; i < candidateSizes.length; i += 1) {
    const chunkSize = candidateSizes[i];
    try {
      return await runChunkedAtSize(chunkSize);
    } catch (err) {
      if (err instanceof UploadPausedError || pauseSignal?.aborted) {
        throw err;
      }
      const hasSmallerFallback = i + 1 < candidateSizes.length;
      if (err instanceof UploadHttpError && err.status === 413 && hasSmallerFallback) {
        onProgress(0);
        onStatus(
          `Proxy limited ${formatFileSize(chunkSize)} chunks — stepping down to ${formatFileSize(
            candidateSizes[i + 1]
          )}...`
        );
        continue;
      }
      throw err;
    }
  }

  throw new Error('Could not upload movie chunks under the host body limit.');
}
