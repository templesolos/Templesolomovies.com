export const CURRENT_APP_BUILD_ID =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'v13-local';
export const CURRENT_CACHE_VERSION =
  typeof __APP_CACHE_VERSION__ !== 'undefined' ? __APP_CACHE_VERSION__ : 'v13';

const OFFLINE_DOWNLOADS_CACHE = 'temple-offline-downloads-v1';

interface RemoteVersionManifest {
  version?: string;
  cacheVersion?: string;
  builtAt?: string;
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
        } catch {
          // Ignore transient SW update fetch errors
        }
      })
    );
  } catch {
    // Ignore SW enumeration failures
  }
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

  await refreshServiceWorkers();

  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return { status: 'skipped' };

    const data = (await res.json()) as RemoteVersionManifest;
    const remoteVersion = typeof data.version === 'string' ? data.version.trim() : '';
    if (!remoteVersion || remoteVersion === 'dev') {
      return { status: 'up-to-date', remoteVersion: CURRENT_APP_BUILD_ID };
    }

    if (remoteVersion === CURRENT_APP_BUILD_ID) {
      return { status: 'up-to-date', remoteVersion };
    }

    // New deployment detected on current domain (Netlify, Vercel, Cloud Run, custom domain, or PWA)
    await clearAppShellCaches(false);
    await refreshServiceWorkers();

    if (options?.forceReloadIfChanged) {
      try {
        const reloadGuardKey = `tsm_version_reloaded_${remoteVersion}`;
        if (!window.sessionStorage.getItem(reloadGuardKey)) {
          window.sessionStorage.setItem(reloadGuardKey, '1');
          window.location.reload();
        }
      } catch {
        window.location.reload();
      }
    }

    return { status: 'updated', remoteVersion };
  } catch {
    return { status: 'skipped' };
  }
}

export async function forceRefreshToLatestVersion(): Promise<void> {
  if (typeof window === 'undefined') return;
  await clearAppShellCaches(false);

  if ('serviceWorker' in navigator) {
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
      // Ignore SW errors
    }
  }

  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set('_u', String(Date.now()));
  window.location.replace(nextUrl.toString());
}
