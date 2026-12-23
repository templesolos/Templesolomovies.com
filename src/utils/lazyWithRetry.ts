import { lazy, type ComponentType } from 'react';

const CHUNK_RECOVER_KEY = 'tsm_lazy_chunk_recover_ts';
const CHUNK_RECOVER_COOLDOWN_MS = 45_000;
const OFFLINE_CACHE_NAME = 'temple-offline-downloads-v1';

export function isChunkLoadError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : String(err ?? '');
  return /failed to fetch dynamically imported module|error loading dynamically imported module|loading chunk|importing a module script failed|unexpected token '<'/i.test(
    msg
  );
}

async function clearStaleShellCaches(): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const keys = await window.caches.keys();
    await Promise.all(
      keys
        .filter((k) => k !== OFFLINE_CACHE_NAME)
        .map((k) => window.caches.delete(k).catch(() => false))
    );
  } catch {
    // Ignore cache clear failures
  }
}

export function shouldTriggerChunkReload(now = Date.now()): boolean {
  if (typeof window === 'undefined' || typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  try {
    const raw = window.sessionStorage.getItem(CHUNK_RECOVER_KEY);
    const lastTs = raw ? Number(raw) : 0;
    if (!Number.isFinite(lastTs) || lastTs <= 0 || now - lastTs > CHUNK_RECOVER_COOLDOWN_MS) {
      window.sessionStorage.setItem(CHUNK_RECOVER_KEY, String(now));
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        if (attempt < 2) {
          await new Promise((resolve) => window.setTimeout(resolve, 250 * (attempt + 1)));
        }
      }
    }

    if (isChunkLoadError(lastError) && shouldTriggerChunkReload()) {
      await clearStaleShellCaches();
      try {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set('_cr', String(Date.now()));
        window.location.replace(nextUrl.toString());
        // Keep Suspense mounted briefly while the fresh navigation takes over
        return new Promise<{ default: T }>(() => {});
      } catch {
        window.location.reload();
        return new Promise<{ default: T }>(() => {});
      }
    }

    throw lastError;
  });
}
