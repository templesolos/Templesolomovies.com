import { safeReadJson } from './safeJson';

export const CURRENT_APP_BUILD_ID =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'v18-local';
export const CURRENT_CACHE_VERSION =
  typeof __APP_CACHE_VERSION__ !== 'undefined' ? __APP_CACHE_VERSION__ : 'v18';

const OFFLINE_DOWNLOADS_CACHE = 'temple-offline-downloads-v1';

interface RemoteVersionManifest {
  version?: string;
  cacheVersion?: string;
  builtAt?: string;
}

let inflightUpdateCheck: Promise<{
  status: 'up-to-date' | 'updated' | 'offline' | 'skipped';
  remoteVersion?: string;
}> | null = null;
let deferredUpdateAvailable = false;

export function isMusicPlaybackActive(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as Window & { __templeMusicActive?: boolean }).__templeMusicActive);
}

export function setMusicPlaybackActiveFlag(active: boolean): void {
  if (typeof window === 'undefined') return;
  (window as Window & { __templeMusicActive?: boolean }).__templeMusicActive = active;
  if (!active && deferredUpdateAvailable) {
    deferredUpdateAvailable = false;
    void checkForAppUpdate({ forceReloadIfChanged: true });
  }
}

export function hasDeferredAppUpdate(): boolean {
  return deferredUpdateAvailable;
}

export async function clearAppShellCaches(keepCurrentVersion = false): Promise<number> {
  if (typeof window === 'undefined' || !('caches' in window)) return 0;
  try {
    const keys = await window.caches.keys();
    const targets = keys.filter((key) => {
      if (key === OFFLINE_DOWNLOADS_CACHE) return false;
      if (keepCurrentVersion && key.includes(CURRENT_CACHE_VERSION)) return false;
      return (
        key.includes('precache') ||
        key.includes('temple-cinema') ||
        key.includes('workbox') ||
        key.includes('cinema-api-catalog-cache')
      );
    });
    await Promise.all(targets.map((key) => window.caches.delete(key)));
    return targets.length;
  } catch {
    return 0;
  }
}

export async function refreshServiceWorkers(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      registrations.map(async (reg) => {
        try {
          await reg.update();
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
        } catch {
          // Ignore transient SW update fetch errors
        }
      })
    );
  } catch {
    // Ignore SW enumeration failures
  }
}

export async function unregisterAllServiceWorkers(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      registrations.map(async (reg) => {
        try {
          await reg.unregister();
        } catch {
          // Ignore unregister errors
        }
      })
    );
  } catch {
    // Ignore SW enumeration failures
  }
}

async function fetchLatestRemoteVersion(): Promise<RemoteVersionManifest | null> {
  const endpoints = [`/version.json?t=${Date.now()}`, `/api/version?t=${Date.now()}`];
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (!res.ok) continue;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json') && !endpoint.startsWith('/version.json')) {
        continue;
      }
      const data = await safeReadJson<RemoteVersionManifest>(res);
      if (typeof data?.version === 'string' && data.version.trim()) {
        return data;
      }
    } catch {
      // Try next version endpoint
    }
  }
  return null;
}

export async function checkForAppUpdate(options?: {
  forceReloadIfChanged?: boolean;
}): Promise<{
  status: 'up-to-date' | 'updated' | 'offline' | 'skipped';
  remoteVersion?: string;
}> {
  if (typeof window === 'undefined' || import.meta.env.DEV) {
    return { status: 'skipped' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { status: 'offline' };
  }
  if (inflightUpdateCheck) {
    return inflightUpdateCheck;
  }

  inflightUpdateCheck = (async () => {
    await refreshServiceWorkers();

    try {
      const data = await fetchLatestRemoteVersion();
      if (!data) return { status: 'skipped' as const };

      const remoteVersion = typeof data.version === 'string' ? data.version.trim() : '';
      if (!remoteVersion || remoteVersion === 'dev') {
        return { status: 'up-to-date' as const, remoteVersion: CURRENT_APP_BUILD_ID };
      }

      if (remoteVersion === CURRENT_APP_BUILD_ID) {
        return { status: 'up-to-date' as const, remoteVersion };
      }

      // New deployment detected on current domain (Netlify, Vercel, Cloud Run, custom domain, or PWA)
      if (options?.forceReloadIfChanged && isMusicPlaybackActive()) {
        deferredUpdateAvailable = true;
        return { status: 'updated' as const, remoteVersion };
      }

      await clearAppShellCaches(false);
      await unregisterAllServiceWorkers();
      try {
        await fetch('/index.html', { cache: 'reload' });
      } catch {
        // Ignore cache-reload prefetch failure when offline/static
      }

      if (options?.forceReloadIfChanged) {
        deferredUpdateAvailable = false;
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set('_u', String(Date.now()));
        try {
          const reloadGuardKey = `tsm_version_reloaded_${remoteVersion}`;
          if (!window.sessionStorage.getItem(reloadGuardKey)) {
            window.sessionStorage.setItem(reloadGuardKey, '1');
            window.location.replace(nextUrl.toString());
          }
        } catch {
          window.location.replace(nextUrl.toString());
        }
      }

      return { status: 'updated' as const, remoteVersion };
    } catch {
      return { status: 'skipped' as const };
    }
  })();

  try {
    return await inflightUpdateCheck;
  } finally {
    inflightUpdateCheck = null;
  }
}

export async function forceRefreshToLatestVersion(): Promise<void> {
  if (typeof window === 'undefined') return;
  await clearAppShellCaches(false);
  await unregisterAllServiceWorkers();

  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set('_u', String(Date.now()));
  window.location.replace(nextUrl.toString());
}

export function getPublicShareOrigin(): string {
  if (typeof window === 'undefined') return 'https://templesolosmovies.com';
  const url = new URL(window.location.origin);
  if (url.hostname.startsWith('ais-dev-')) {
    url.hostname = `ais-pre-${url.hostname.slice('ais-dev-'.length)}`;
  }
  return url.origin;
}

export function buildPublicShareUrl(
  params?: Record<string, string>,
  basePath?: string
): string {
  const origin = getPublicShareOrigin();
  const resolvedPath =
    basePath ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
  const url = new URL(`${origin}${resolvedPath.startsWith('/') ? resolvedPath : `/${resolvedPath}`}`);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }
  }
  url.searchParams.delete('__aistudio_auth_token');
  url.searchParams.delete('__storage_access_granted');
  url.searchParams.delete('__auto_close');
  url.searchParams.delete('_u');
  return url.toString();
}
