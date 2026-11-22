import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DownloadQualityTier, DownloadTask, Movie } from '../types/cinema';
import { resolveApiUrl } from '../services/cloudinary';
import { estimateTierFileSize } from '../utils/movieMetadata';

const DOWNLOADS_META_KEY = 'tsm_downloads_meta_v1';
export const OFFLINE_CACHE_NAME = 'temple-offline-downloads-v1';
const MAX_IN_MEMORY_CACHE_BYTES = 180 * 1024 * 1024; // 180 MB cap prevents mobile browser RAM OOM crashes

export async function resolveOfflineMovieUrl(movieId: string): Promise<string | null> {
  if (!movieId || typeof window === 'undefined' || typeof caches === 'undefined') {
    return null;
  }
  try {
    const cache = await caches.open(OFFLINE_CACHE_NAME);
    const match = await cache.match(`/offline/movie/${encodeURIComponent(movieId)}`);
    if (!match) return null;
    const blob = await match.blob();
    if (!blob || blob.size === 0) return null;
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function triggerBrowserSave(href: string, fileName: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function loadSavedTasks(): DownloadTask[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(DOWNLOADS_META_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is DownloadTask => Boolean(item && typeof item === 'object' && 'id' in item))
      .map((item) => ({
        ...item,
        // Any in-flight download across a page reload resumes cleanly in paused state
        status: item.status === 'downloading' ? 'paused' : item.status,
        speedBps: 0,
      }));
  } catch {
    return [];
  }
}

function persistTasks(tasks: DownloadTask[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DOWNLOADS_META_KEY, JSON.stringify(tasks.slice(0, 40)));
  } catch {
    // Ignore storage quota errors
  }
}

export function useDownloadManager() {
  const [tasks, setTasks] = useState<DownloadTask[]>(() => loadSavedTasks());
  const [storageEstimate, setStorageEstimate] = useState<{ usageBytes: number; quotaBytes: number } | null>(null);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const chunksRef = useRef<Map<string, Uint8Array[]>>(new Map());

  const refreshStorageEstimate = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return;
    try {
      const est = await navigator.storage.estimate();
      setStorageEstimate({
        usageBytes: typeof est.usage === 'number' ? est.usage : 0,
        quotaBytes: typeof est.quota === 'number' ? est.quota : 0,
      });
    } catch {
      // Ignore storage estimate failures
    }
  }, []);

  useEffect(() => {
    persistTasks(tasks);
  }, [tasks]);

  useEffect(() => {
    void refreshStorageEstimate();
  }, [refreshStorageEstimate, tasks.length]);

  const storageUsedBytes = useMemo(
    () =>
      tasks.reduce((sum, task) => {
        if (task.status === 'completed' || task.offlineAvailable) {
          return sum + Math.max(task.receivedBytes, task.totalBytes);
        }
        return sum + task.receivedBytes;
      }, 0),
    [tasks]
  );

  const updateTask = useCallback(
    (taskId: string, updater: (prev: DownloadTask) => DownloadTask) => {
      setTasks((prev) => prev.map((t) => (t.id === taskId ? updater(t) : t)));
    },
    []
  );

  const runFetchLoop = useCallback(
    async (task: DownloadTask, resumeFromByte: number) => {
      const controller = new AbortController();
      controllersRef.current.set(task.id, controller);

      const url =
        task.sourceUrl && /^https?:\/\//i.test(task.sourceUrl)
          ? task.sourceUrl
          : resolveApiUrl(
              `/api/movies/${encodeURIComponent(task.movieId)}/download?quality=${encodeURIComponent(task.quality)}`
            );
      const fileName = task.fileName || `${task.title}-${task.quality}.mp4`;

      // For very large files (>180 MB), stream straight via native browser download to prevent Android RAM crashes
      if (task.totalBytes > MAX_IN_MEMORY_CACHE_BYTES) {
        triggerBrowserSave(url, fileName);
        controllersRef.current.delete(task.id);
        chunksRef.current.delete(task.id);
        updateTask(task.id, (prev) => ({
          ...prev,
          status: 'completed',
          receivedBytes: task.totalBytes,
          totalBytes: task.totalBytes,
          speedBps: 0,
          offlineAvailable: false,
          updatedAt: Date.now(),
        }));
        return;
      }

      const headers: Record<string, string> = {};
      if (resumeFromByte > 0) {
        headers.Range = `bytes=${resumeFromByte}-`;
      }

      try {
        const res = await fetch(url, { headers, signal: controller.signal });
        if (!res.ok && res.status !== 206) {
          throw new Error(`HTTP ${res.status}`);
        }

        const isPartial = res.status === 206;
        const contentLengthHeader = Number(res.headers.get('Content-Length') || 0);
        let expectedTotal = task.totalBytes;
        if (isPartial) {
          const rangeHeader = res.headers.get('Content-Range') || '';
          const totalMatch = rangeHeader.match(/\/(\d+)$/);
          if (totalMatch) expectedTotal = Number(totalMatch[1]);
        } else if (contentLengthHeader > 0) {
          expectedTotal = contentLengthHeader;
        }

        // Abort JS heap buffering if Content-Length exceeds 180 MB; hand off to browser Download Manager
        if (expectedTotal > MAX_IN_MEMORY_CACHE_BYTES) {
          controller.abort();
          chunksRef.current.delete(task.id);
          controllersRef.current.delete(task.id);
          triggerBrowserSave(url, fileName);
          updateTask(task.id, (prev) => ({
            ...prev,
            status: 'completed',
            receivedBytes: expectedTotal,
            totalBytes: expectedTotal,
            speedBps: 0,
            offlineAvailable: false,
            updatedAt: Date.now(),
          }));
          return;
        }

        const existingChunks = isPartial ? chunksRef.current.get(task.id) || [] : [];
        let received = isPartial ? resumeFromByte : 0;
        const nextChunks = [...existingChunks];

        if (!res.body) {
          const buf = new Uint8Array(await res.arrayBuffer());
          nextChunks.push(buf);
          received += buf.byteLength;
          chunksRef.current.set(task.id, nextChunks);
        } else {
          const reader = res.body.getReader();
          let lastSampleAt = performance.now();
          let bytesSinceSample = 0;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              received += value.byteLength;
              if (received > MAX_IN_MEMORY_CACHE_BYTES) {
                try {
                  await reader.cancel();
                } catch {
                  // Ignore cancel errors
                }
                chunksRef.current.delete(task.id);
                controllersRef.current.delete(task.id);
                triggerBrowserSave(url, fileName);
                updateTask(task.id, (prev) => ({
                  ...prev,
                  status: 'completed',
                  receivedBytes: Math.max(expectedTotal, received),
                  totalBytes: Math.max(expectedTotal, received),
                  speedBps: 0,
                  offlineAvailable: false,
                  updatedAt: Date.now(),
                }));
                return;
              }

              nextChunks.push(value);
              chunksRef.current.set(task.id, nextChunks);
              bytesSinceSample += value.byteLength;

              const now = performance.now();
              const elapsedSec = (now - lastSampleAt) / 1000;
              if (elapsedSec >= 0.15) {
                const speedBps = Math.round(bytesSinceSample / elapsedSec);
                lastSampleAt = now;
                bytesSinceSample = 0;
                const finalReceived = received;
                const finalExpected = Math.max(expectedTotal, finalReceived);
                updateTask(task.id, (prev) => ({
                  ...prev,
                  status: 'downloading',
                  receivedBytes: finalReceived,
                  totalBytes: finalExpected,
                  speedBps,
                  updatedAt: Date.now(),
                }));
              }
            }
          }
        }

        const mergedBlob = new Blob(nextChunks as BlobPart[], { type: 'video/mp4' });
        const finalSize = mergedBlob.size || received;

        // Save into Cache API so offline playback works inside MovieDetailModal
        let savedOffline = false;
        if (typeof caches !== 'undefined') {
          try {
            const cache = await caches.open(OFFLINE_CACHE_NAME);
            await cache.put(
              `/offline/movie/${encodeURIComponent(task.movieId)}`,
              new Response(mergedBlob, {
                headers: {
                  'Content-Type': 'video/mp4',
                  'Content-Length': String(finalSize),
                },
              })
            );
            savedOffline = true;
          } catch {
            savedOffline = false;
          }
        }

        // Trigger device browser save
        const blobUrl = URL.createObjectURL(mergedBlob);
        triggerBrowserSave(blobUrl, fileName);
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 8000);

        chunksRef.current.delete(task.id);
        controllersRef.current.delete(task.id);

        updateTask(task.id, (prev) => ({
          ...prev,
          status: 'completed',
          receivedBytes: finalSize,
          totalBytes: finalSize,
          speedBps: 0,
          offlineAvailable: savedOffline,
          updatedAt: Date.now(),
        }));
        void refreshStorageEstimate();
      } catch (err) {
        controllersRef.current.delete(task.id);
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        updateTask(task.id, (prev) => ({
          ...prev,
          status: 'error',
          speedBps: 0,
          errorMessage: err instanceof Error ? err.message : 'Download interrupted',
          updatedAt: Date.now(),
        }));
      }
    },
    [refreshStorageEstimate, updateTask]
  );

  const startDownload = useCallback(
    (movie: Movie, quality: DownloadQualityTier) => {
      const id = `dl-${movie.id}-${quality}`;
      const existingController = controllersRef.current.get(id);
      if (existingController) {
        existingController.abort();
        controllersRef.current.delete(id);
      }

      const estimatedTotal =
        movie.fileSizeBytes > 0
          ? movie.fileSizeBytes
          : estimateTierFileSize(movie.fileSizeBytes, quality);

      const newTask: DownloadTask = {
        id,
        movieId: movie.id,
        title: movie.title,
        posterUrl: movie.posterUrl,
        fileName: movie.fileName || `${movie.title}-${quality}.mp4`,
        quality,
        status: 'downloading',
        receivedBytes: 0,
        totalBytes: estimatedTotal,
        speedBps: 0,
        ...(movie.videoUrl && /^https?:\/\//i.test(movie.videoUrl) ? { sourceUrl: movie.videoUrl } : {}),
        offlineAvailable: false,
        updatedAt: Date.now(),
      };

      chunksRef.current.set(id, []);
      setTasks((prev) => [newTask, ...prev.filter((t) => t.id !== id)]);
      void runFetchLoop(newTask, 0);
      return newTask;
    },
    [runFetchLoop]
  );

  const pauseDownload = useCallback(
    (taskId: string) => {
      const ctrl = controllersRef.current.get(taskId);
      if (ctrl) {
        ctrl.abort();
        controllersRef.current.delete(taskId);
      }
      updateTask(taskId, (prev) => ({
        ...prev,
        status: prev.status === 'downloading' ? 'paused' : prev.status,
        speedBps: 0,
        updatedAt: Date.now(),
      }));
    },
    [updateTask]
  );

  const resumeDownload = useCallback(
    (taskId: string) => {
      const target = tasks.find((t) => t.id === taskId);
      if (!target || target.status === 'downloading') return;
      const storedChunks = chunksRef.current.get(taskId);
      const resumeByte =
        storedChunks && storedChunks.length > 0 ? target.receivedBytes : 0;
      const resumed: DownloadTask = {
        ...target,
        status: 'downloading',
        receivedBytes: resumeByte,
        errorMessage: undefined,
        updatedAt: Date.now(),
      };
      updateTask(taskId, () => resumed);
      void runFetchLoop(resumed, resumeByte);
    },
    [tasks, updateTask, runFetchLoop]
  );

  const removeDownload = useCallback(
    async (taskId: string) => {
      const ctrl = controllersRef.current.get(taskId);
      if (ctrl) {
        ctrl.abort();
        controllersRef.current.delete(taskId);
      }
      chunksRef.current.delete(taskId);

      const target = tasks.find((t) => t.id === taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));

      if (target && typeof caches !== 'undefined') {
        try {
          const cache = await caches.open(OFFLINE_CACHE_NAME);
          await cache.delete(`/offline/movie/${encodeURIComponent(target.movieId)}`);
        } catch {
          // Ignore cache cleanup errors
        }
      }
      void refreshStorageEstimate();
    },
    [refreshStorageEstimate, tasks]
  );

  const clearOfflineCache = useCallback(async () => {
    for (const ctrl of controllersRef.current.values()) {
      ctrl.abort();
    }
    controllersRef.current.clear();
    chunksRef.current.clear();
    setTasks([]);
    if (typeof caches !== 'undefined') {
      try {
        await caches.delete(OFFLINE_CACHE_NAME);
      } catch {
        // Ignore cache deletion error
      }
    }
    void refreshStorageEstimate();
  }, [refreshStorageEstimate]);

  return {
    tasks,
    storageUsedBytes,
    storageEstimate,
    startDownload,
    pauseDownload,
    resumeDownload,
    removeDownload,
    clearOfflineCache,
  };
}
