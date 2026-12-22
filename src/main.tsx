import { registerSW } from 'virtual:pwa-register';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AuthProvider } from './contexts/AuthContext.tsx';
import { CallProvider } from './contexts/CallContext.tsx';
import { LanguageProvider } from './contexts/LanguageContext.tsx';
import { MusicPlayerProvider } from './contexts/MusicPlayerContext.tsx';
import { PWAInstallProvider } from './contexts/PWAInstallContext.tsx';
import {
  APP_UPDATE_CHECK_INTERVAL_MS,
  CURRENT_CACHE_VERSION,
  attachSafeAutoUpdateDOMListeners,
  checkForAppUpdate,
  clearAppShellCaches,
  markAppUpdateReady,
} from './utils/appUpdater.ts';
import { initClientTelemetry } from './utils/telemetry.ts';
import './index.css';

initClientTelemetry();

(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};
const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

const bootWindow = window as unknown as {
  __TEMPLE_APP_MOUNTED__?: boolean;
  __TEMPLE_BOOT_TIMER__?: number;
};

if (typeof window !== 'undefined') {
  if (import.meta.env.DEV) {
    // Only remove any leftover production /sw.js in dev; keep /dev-sw.js and /firebase-messaging-sw.js intact
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const reg of registrations) {
          const scriptUrl = reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
          if (scriptUrl.endsWith('/sw.js')) {
            void reg.unregister();
          }
        }
      });
    }
    void clearAppShellCaches(false);
    if ('serviceWorker' in navigator) {
      registerSW({
        immediate: true,
        onRegisterError(error) {
          console.warn('[PWA] Dev service worker registration skipped:', error);
        },
      });
    }
  } else {
    void clearAppShellCaches(true);
    attachSafeAutoUpdateDOMListeners();

    window.addEventListener('vite:preloadError', (event) => {
      event.preventDefault();
      try {
        const reloadKey = `tsm_preload_reload_${CURRENT_CACHE_VERSION}`;
        if (!window.sessionStorage.getItem(reloadKey)) {
          window.sessionStorage.setItem(reloadKey, '1');
          void clearAppShellCaches(false).finally(() => {
            window.location.reload();
          });
        }
      } catch {
        window.location.reload();
      }
    });

    if ('serviceWorker' in navigator) {
      const initialController = navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        const nextCtrlUrl = navigator.serviceWorker.controller?.scriptURL || '';
        if (!initialController || nextCtrlUrl.includes('firebase-messaging-sw.js')) return;
        markAppUpdateReady('sw-controllerchange');
      });

      registerSW({
        immediate: true,
        onNeedRefresh() {
          markAppUpdateReady('sw-need-refresh');
        },
        onRegisteredSW(_swUrl, registration) {
          const runUpdateCheck = () => {
            if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
            if (registration) {
              void registration.update().catch(() => {});
            }
            void checkForAppUpdate({ triggerSafeReload: true });
          };

          // 1) Check on app launch
          window.setTimeout(runUpdateCheck, 1500);

          // 2) Check every 15 minutes while open
          window.setInterval(runUpdateCheck, APP_UPDATE_CHECK_INTERVAL_MS);

          // 3) Check when returning to foreground or reconnecting
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              runUpdateCheck();
            }
          });
          window.addEventListener('online', runUpdateCheck);
        },
        onRegisterError(error) {
          console.warn('[PWA] Service worker registration skipped:', error);
        },
      });
    } else {
      window.setTimeout(() => {
        void checkForAppUpdate({ triggerSafeReload: true });
      }, 1500);
      window.setInterval(() => {
        void checkForAppUpdate({ triggerSafeReload: true });
      }, APP_UPDATE_CHECK_INTERVAL_MS);
    }
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary sectionName="Temple Cinema">
    <LanguageProvider>
      <AuthProvider>
        <PWAInstallProvider>
          <MusicPlayerProvider>
            <CallProvider>
              <App />
            </CallProvider>
          </MusicPlayerProvider>
        </PWAInstallProvider>
      </AuthProvider>
    </LanguageProvider>
  </ErrorBoundary>
);

bootWindow.__TEMPLE_APP_MOUNTED__ = true;
if (bootWindow.__TEMPLE_BOOT_TIMER__) {
  window.clearTimeout(bootWindow.__TEMPLE_BOOT_TIMER__);
}
try {
  window.sessionStorage.removeItem('tsm_chrome_boot_recover_ts');
} catch {
  // Ignore sessionStorage restrictions
}
