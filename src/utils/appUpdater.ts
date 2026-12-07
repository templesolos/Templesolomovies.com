import { safeReadJson } from './safeJson';

export const CURRENT_APP_VERSION =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'v1.0.1';
export const CURRENT_APP_BUILD_ID =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'v18-local';
export const CURRENT_CACHE_VERSION =
  typeof __APP_CACHE_VERSION__ !== 'undefined' ? __APP_CACHE_VERSION__ : 'v18';

export const APP_UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;
const JUST_OPENED_GRACE_MS = 15 * 1000;
const RELOAD_COOLDOWN_MS = 30 * 1000;
const TOAST_BEFORE_RELOAD_MS = 1050;
const OFFLINE_DOWNLOADS_CACHE = 'temple-offline-downloads-v1';
const RELOAD_COOLDOWN_KEY = 'tsm_last_auto_reload_at';

export type AppUpdateBlocker = 'upload' | 'call' | 'game' | 'video';

interface RemoteVersionManifest {
  displayVersion?: string;
  version?: string;
  cacheVersion?: string;
  builtAt?: string;
}

const APP_BOOT_TS = Date.now();
const activeBlockers = new Set<AppUpdateBlocker>();

let inflightUpdateCheck: Promise<{
  status: 'up-to-date' | 'updated' | 'offline' | 'skipped';
  remoteVersion?: string;
}> | null = null;

let pendingUpdateReady = false;
let pendingRemoteVersion: string | null = null;
let blockedWhilePending = false;
let wasHiddenWhilePending = false;
let reloadScheduled = false;
let blockerClearDebounceTimer: number | null = null;
let domListenersAttached = false;
let deferredMusicUpdate = false;

function isFirebaseMessagingRegistration(reg: ServiceWorkerRegistration): boolean {
  const scriptUrl =
    reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
  return (
    scriptUrl.includes('firebase-messaging-sw.js') ||
    (reg.scope || '').includes('firebase-cloud-messaging-push-scope')
  );
}

function isTypingInField(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') {
    const area = el as HTMLTextAreaElement;
    return !area.readOnly && !area.disabled;
  }
  if (tag === 'INPUT') {
    const input = el as HTMLInputElement;
    if (input.readOnly || input.disabled) return false;
    const type = (input.type || 'text').toLowerCase();
    return ![
      'button',
      'submit',
      'reset',
      'checkbox',
      'radio',
      'file',
      'range',
      'color',
      'hidden',
    ].includes(type);
  }
  return false;
}

function isAnyDomVideoPlaying(): boolean {
  if (typeof document === 'undefined') return false;
  const videos = document.querySelectorAll('video');
  for (let i = 0; i < videos.length; i += 1) {
    const v = videos[i];
    if (!v.paused && !v.ended && v.readyState >= 2) {
      return true;
    }
  }
  return false;
}

export function isAppUpdateBlocked(): boolean {
  if (activeBlockers.size > 0) return true;
  if (isTypingInField()) return true;
  if (isAnyDomVideoPlaying()) return true;
  return false;
}

function canAttemptImmediateReload(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_COOLDOWN_KEY) || '0');
    if (last && Date.now() - last < RELOAD_COOLDOWN_MS) {
      return false;
    }
    if (pendingRemoteVersion) {
      const verKey = `tsm_version_reloaded_${pendingRemoteVersion}`;
      if (window.sessionStorage.getItem(verKey)) {
        return false;
      }
    }
  } catch {
    // Ignore restricted storage
  }
  return true;
}

function showUpdatingToastOverlay(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('temple-app-notice', { detail: 'Updating Temple Cinema...' })
  );

  // Fallback pill if React is not mounted yet during cold boot update
  const isMounted = Boolean(
    (window as Window & { __TEMPLE_APP_MOUNTED__?: boolean }).__TEMPLE_APP_MOUNTED__
  );
  if (isMounted || document.getElementById('tsm-pwa-updating-toast')) return;

  const toast = document.createElement('div');
  toast.id = 'tsm-pwa-updating-toast';
  toast.setAttribute('role', 'status');
  toast.style.cssText = [
    'position:fixed',
    'bottom:24px',
    'left:50%',
    'transform:translateX(-50%)',
    'z-index:99999',
    'display:inline-flex',
    'align-items:center',
    'gap:8px',
    'padding:10px 16px',
    'border-radius:12px',
    'border:1px solid rgba(230,169,60,0.45)',
    'background:rgba(17,17,24,0.96)',
    'color:#FAFAFA',
    'font-family:system-ui,-apple-system,sans-serif',
    'font-size:12px',
    'font-weight:600',
    'box-shadow:0 14px 34px rgba(0,0,0,0.65)',
  ].join(';');
  toast.textContent = 'Updating Temple Cinema...';
  document.body?.appendChild(toast);
}

function triggerToastAndReload(): void {
  if (typeof window === 'undefined' || reloadScheduled) return;
  if (isAppUpdateBlocked()) {
    blockedWhilePending = true;
    return;
  }
  if (!canAttemptImmediateReload()) {
    pendingUpdateReady = false;
    return;
  }

  reloadScheduled = true;
  pendingUpdateReady = false;
  blockedWhilePending = false;
  wasHiddenWhilePending = false;

  try {
    window.sessionStorage.setItem(RELOAD_COOLDOWN_KEY, String(Date.now()));
    if (pendingRemoteVersion) {
      window.sessionStorage.setItem(`tsm_version_reloaded_${pendingRemoteVersion}`, '1');
    }
  } catch {
    // Ignore storage restrictions
  }

  showUpdatingToastOverlay();

  window.setTimeout(() => {
    void clearAppShellCaches(true)
      .then(() => fetch('/index.html', { cache: 'reload' }).catch(() => undefined))
      .finally(() => {
        window.location.reload();
      });
  }, TOAST_BEFORE_RELOAD_MS);
}

function scheduleCheckAfterBlockerClears(): void {
  if (!pendingUpdateReady || reloadScheduled) return;
  if (!blockedWhilePending && !wasHiddenWhilePending) return;
  if (blockerClearDebounceTimer) {
    window.clearTimeout(blockerClearDebounceTimer);
  }
  blockerClearDebounceTimer = window.setTimeout(() => {
    blockerClearDebounceTimer = null;
    if (pendingUpdateReady && !isAppUpdateBlocked()) {
      triggerToastAndReload();
    }
  }, 300);
}

export function setAppUpdateBlocker(source: AppUpdateBlocker, active: boolean): void {
  const had = activeBlockers.has(source);
  if (had === active) return;
  if (active) {
    activeBlockers.add(source);
  } else {
    activeBlockers.delete(source);
    scheduleCheckAfterBlockerClears();
  }
}

export function markAppUpdateReady(reason?: string, remoteVersion?: string): void {
  if (typeof window === 'undefined' || import.meta.env.DEV || reloadScheduled) return;
  if (remoteVersion && !pendingRemoteVersion) {
    pendingRemoteVersion = remoteVersion;
  }
  pendingUpdateReady = true;

  if (!canAttemptImmediateReload()) {
    pendingUpdateReady = false;
    return;
  }

  const justOpened = Date.now() - APP_BOOT_TS <= JUST_OPENED_GRACE_MS;
  if (justOpened && !isAppUpdateBlocked()) {
    triggerToastAndReload();
    return;
  }

  if (isAppUpdateBlocked()) {
    blockedWhilePending = true;
    return;
  }

  // Wait for user to switch away & return or navigate to another tab/screen
  if (reason === 'manual') {
    triggerToastAndReload();
  }
}

export function notifyAppNavigationTransition(): void {
  if (!pendingUpdateReady || reloadScheduled) return;
  if (isAppUpdateBlocked()) {
    blockedWhilePending = true;
    return;
  }
  triggerToastAndReload();
}

export function notifyAppVisibilityChange(state: DocumentVisibilityState): void {
  if (state === 'hidden') {
    if (pendingUpdateReady) {
      wasHiddenWhilePending = true;
    }
    return;
  }

  if (state === 'visible') {
    if (pendingUpdateReady && wasHiddenWhilePending) {
      if (isAppUpdateBlocked()) {
        blockedWhilePending = true;
      } else {
        triggerToastAndReload();
        return;
      }
    }
    void checkForAppUpdate({ triggerSafeReload: true });
  }
}

export function attachSafeAutoUpdateDOMListeners(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || domListenersAttached) {
    return () => {};
  }
  domListenersAttached = true;

  const onFocusOut = () => scheduleCheckAfterBlockerClears();
  const onVideoEvent = (e: Event) => {
    const target = e.target as HTMLElement | null;
    if (target && target.tagName === 'VIDEO') {
      scheduleCheckAfterBlockerClears();
    }
  };
  const onVisibility = () => notifyAppVisibilityChange(document.visibilityState);
  const onOnline = () => {
    void checkForAppUpdate({ triggerSafeReload: true });
  };

  document.addEventListener('focusout', onFocusOut, true);
  document.addEventListener('pause', onVideoEvent, true);
  document.addEventListener('ended', onVideoEvent, true);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onOnline);

  return () => {
    domListenersAttached = false;
    document.removeEventListener('focusout', onFocusOut, true);
    document.removeEventListener('pause', onVideoEvent, true);
    document.removeEventListener('ended', onVideoEvent, true);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', onOnline);
  };
}

export function isMusicPlaybackActive(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as Window & { __templeMusicActive?: boolean }).__templeMusicActive);
}

export function setMusicPlaybackActiveFlag(active: boolean): void {
  if (typeof window === 'undefined') return;
  (window as Window & { __templeMusicActive?: boolean }).__templeMusicActive = active;
  if (!active && deferredMusicUpdate) {
    deferredMusicUpdate = false;
    scheduleCheckAfterBlockerClears();
  }
}

export function hasDeferredAppUpdate(): boolean {
  return pendingUpdateReady || deferredMusicUpdate;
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
        if (isFirebaseMessagingRegistration(reg)) return;
        try {
          await reg.update();
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            markAppUpdateReady('sw-waiting');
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
        // Keep the Firebase Cloud Messaging push notification service worker active
        if (isFirebaseMessagingRegistration(reg)) return;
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
  triggerSafeReload?: boolean;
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

      if (options?.forceReloadIfChanged) {
        markAppUpdateReady('manual', remoteVersion);
        return { status: 'updated' as const, remoteVersion };
      }

      if (options?.triggerSafeReload) {
        markAppUpdateReady('version-manifest', remoteVersion);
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
  showUpdatingToastOverlay();
  await clearAppShellCaches(false);
  await unregisterAllServiceWorkers();

  window.setTimeout(() => {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('_u', String(Date.now()));
    window.location.replace(nextUrl.toString());
  }, TOAST_BEFORE_RELOAD_MS);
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
