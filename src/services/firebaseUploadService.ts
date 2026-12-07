import {
  getDownloadURL,
  ref,
  uploadBytesResumable,
  type StorageError,
  type UploadTask,
} from 'firebase/storage';
import { storage } from '../lib/firebase';
import { inferUploadMimeType } from './cloudinary';

export const MAX_MOVIE_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export const UPLOAD_STALL_TIMEOUT_MS = 30_000;

export type ResumableUploadStatus =
  | 'running'
  | 'paused'
  | 'stalled'
  | 'completed'
  | 'canceled'
  | 'error';

export interface ResumableUploadProgress {
  bytesTransferred: number;
  totalBytes: number;
  pct: number;
  speedBps: number;
  etaSeconds: number | null;
  status: ResumableUploadStatus;
  storagePath: string;
  errorMessage?: string;
}

export interface ResumableUploadController {
  storagePath: string;
  pause: () => boolean;
  resume: () => boolean;
  cancel: () => boolean;
  promise: Promise<{ downloadUrl: string; storagePath: string; bytes: number }>;
}

export function sanitizeStorageFileName(fileName: string): string {
  const cleaned = String(fileName || 'video.mp4')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
  return cleaned || 'video.mp4';
}

export function mapFirebaseStorageError(err: unknown): string {
  const code = (err as StorageError | undefined)?.code || '';
  switch (code) {
    case 'storage/unauthorized':
      return 'Upload permission denied. Sign in again or verify Firebase Storage rules.';
    case 'storage/unauthenticated':
      return 'Please sign in before uploading files.';
    case 'storage/canceled':
      return 'Upload canceled.';
    case 'storage/quota-exceeded':
      return 'Storage quota exceeded. Please try again later or contact an admin.';
    case 'storage/retry-limit-exceeded':
      return 'Network unstable — upload retry limit exceeded. Tap retry when connected.';
    case 'storage/invalid-checksum':
      return 'File checksum mismatch during upload. Please retry.';
    case 'storage/server-file-wrong-size':
      return 'Upload size mismatch detected. Please retry.';
    default: {
      const msg = err instanceof Error ? err.message : String(err || '');
      if (msg.toLowerCase().includes('network') || msg.toLowerCase().includes('offline')) {
        return 'Network connection interrupted. Upload will resume when online.';
      }
      return msg || 'Upload failed. Tap to retry.';
    }
  }
}

export function startResumableMovieUpload(params: {
  uid: string;
  file: File;
  folderPrefix?: string;
  signal?: AbortSignal;
  onProgress: (progress: ResumableUploadProgress) => void;
}): ResumableUploadController {
  const { uid, file, folderPrefix = 'uploads', signal, onProgress } = params;

  if (!uid) {
    throw new Error('You must be signed in to upload.');
  }
  if (!file || file.size <= 0) {
    throw new Error('Selected file is empty.');
  }
  if (file.size > MAX_MOVIE_UPLOAD_BYTES) {
    throw new Error('File exceeds the 2 GB upload limit.');
  }

  const safeName = sanitizeStorageFileName(file.name);
  const resolvedContentType = inferUploadMimeType(file);
  const storagePath = `${folderPrefix}/${uid}/${Date.now()}_${safeName}`;
  const storageRef = ref(storage, storagePath);

  console.info('[FirebaseUpload] Starting resumable upload', {
    bucket: storage.app.options.storageBucket || '(default)',
    path: storagePath,
    sizeBytes: file.size,
    contentType: resolvedContentType,
  });

  const task: UploadTask = uploadBytesResumable(storageRef, file, {
    contentType: resolvedContentType,
    customMetadata: {
      uploaderUid: uid,
      originalName: safeName,
    },
  });

  let lastBytes = 0;
  let lastTickAt = Date.now();
  let lastProgressAt = Date.now();
  let pausedByOffline = false;
  let settled = false;
  let lastEmittedPct = 0;

  onProgress({
    bytesTransferred: 0,
    totalBytes: file.size,
    pct: 0,
    speedBps: 0,
    etaSeconds: null,
    status: 'running',
    storagePath,
  });

  const promise = new Promise<{ downloadUrl: string; storagePath: string; bytes: number }>(
    (resolve, reject) => {
      const handleAbortSignal = () => {
        if (!settled) {
          task.cancel();
        }
      };

      const cleanup = () => {
        window.clearInterval(stallInterval);
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        signal?.removeEventListener('abort', handleAbortSignal);
      };

      if (signal) {
        if (signal.aborted) {
          task.cancel();
          const abortErr = new Error('Upload canceled.') as Error & { code?: string };
          abortErr.code = 'storage/canceled';
          reject(abortErr);
          return;
        }
        signal.addEventListener('abort', handleAbortSignal, { once: true });
      }

      const handleOnline = () => {
        if (settled) return;
        if (pausedByOffline || task.snapshot.state === 'paused') {
          pausedByOffline = false;
          lastProgressAt = Date.now();
          console.info('[FirebaseUpload] Network online — resuming upload', { storagePath });
          task.resume();
        }
      };

      const handleOffline = () => {
        if (settled) return;
        if (task.snapshot.state === 'running') {
          pausedByOffline = true;
          task.pause();
          const total = task.snapshot.totalBytes || file.size;
          const bytes = task.snapshot.bytesTransferred || 0;
          onProgress({
            bytesTransferred: bytes,
            totalBytes: total,
            pct: total > 0 ? Math.min(99, Math.round((bytes / total) * 100)) : lastEmittedPct,
            speedBps: 0,
            etaSeconds: null,
            status: 'paused',
            storagePath,
            errorMessage: 'Network offline — paused until reconnected.',
          });
        }
      };

      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);

      const stallInterval = window.setInterval(() => {
        if (settled) return;
        const state = task.snapshot.state;
        if (state === 'running' && Date.now() - lastProgressAt >= UPLOAD_STALL_TIMEOUT_MS) {
          const total = task.snapshot.totalBytes || file.size;
          const bytes = task.snapshot.bytesTransferred || 0;
          console.warn('[FirebaseUpload] Upload stalled (no byte progress for 30s)', {
            storagePath,
            bytesTransferred: bytes,
            totalBytes: total,
          });
          task.pause();
          onProgress({
            bytesTransferred: bytes,
            totalBytes: total,
            pct: total > 0 ? Math.min(99, Math.round((bytes / total) * 100)) : lastEmittedPct,
            speedBps: 0,
            etaSeconds: null,
            status: 'stalled',
            storagePath,
            errorMessage: 'Upload stalled. Tap to retry.',
          });
        }
      }, 3000);

      task.on(
        'state_changed',
        (snapshot) => {
          const now = Date.now();
          const bytes = snapshot.bytesTransferred;
          const total = snapshot.totalBytes || file.size;
          const pct = total > 0 ? Math.min(100, Math.round((bytes / total) * 100)) : 0;

          if (bytes > lastBytes) {
            lastProgressAt = now;
          }

          const dtSec = Math.max(0.25, (now - lastTickAt) / 1000);
          const deltaBytes = Math.max(0, bytes - lastBytes);
          const speedBps = deltaBytes / dtSec;
          const remaining = Math.max(0, total - bytes);
          const etaSeconds = speedBps > 1024 ? Math.ceil(remaining / speedBps) : null;

          if (bytes > lastBytes || now - lastTickAt >= 1000) {
            lastBytes = bytes;
            lastTickAt = now;
          }

          if (pct !== lastEmittedPct || snapshot.state !== 'running') {
            lastEmittedPct = pct;
            console.debug('[FirebaseUpload] Progress', {
              storagePath,
              state: snapshot.state,
              bytesTransferred: bytes,
              totalBytes: total,
              pct,
            });
          }

          onProgress({
            bytesTransferred: bytes,
            totalBytes: total,
            pct,
            speedBps,
            etaSeconds,
            status: snapshot.state === 'paused' ? 'paused' : 'running',
            storagePath,
          });
        },
        (error) => {
          if (settled) return;
          settled = true;
          cleanup();
          const code = (error as StorageError)?.code || 'storage/unknown';
          const mapped = mapFirebaseStorageError(error);
          const isCanceled = code === 'storage/canceled';
          const total = task.snapshot.totalBytes || file.size;
          const bytes = task.snapshot.bytesTransferred || 0;
          const currentPct = total > 0 ? Math.min(99, Math.round((bytes / total) * 100)) : lastEmittedPct;
          console.error('[FirebaseUpload] Upload failed', {
            storagePath,
            code,
            message: mapped,
          });
          onProgress({
            bytesTransferred: bytes,
            totalBytes: total,
            pct: currentPct,
            speedBps: 0,
            etaSeconds: null,
            status: isCanceled ? 'canceled' : 'error',
            storagePath,
            errorMessage: mapped,
          });
          const rejected = new Error(mapped) as Error & { code?: string };
          rejected.code = code;
          reject(rejected);
        },
        async () => {
          if (settled) return;
          settled = true;
          cleanup();
          try {
            const downloadUrl = await getDownloadURL(task.snapshot.ref);
            console.info('[FirebaseUpload] Upload completed', {
              storagePath,
              bytes: task.snapshot.totalBytes || file.size,
            });
            onProgress({
              bytesTransferred: task.snapshot.totalBytes || file.size,
              totalBytes: task.snapshot.totalBytes || file.size,
              pct: 100,
              speedBps: 0,
              etaSeconds: 0,
              status: 'completed',
              storagePath,
            });
            resolve({
              downloadUrl,
              storagePath,
              bytes: task.snapshot.totalBytes || file.size,
            });
          } catch (dlErr) {
            const msg = mapFirebaseStorageError(dlErr);
            const rejected = new Error(msg) as Error & { code?: string };
            rejected.code = (dlErr as StorageError)?.code || 'storage/download-url-failed';
            reject(rejected);
          }
        }
      );
    }
  );

  return {
    storagePath,
    pause: () => task.pause(),
    resume: () => {
      lastProgressAt = Date.now();
      return task.resume();
    },
    cancel: () => task.cancel(),
    promise,
  };
}
