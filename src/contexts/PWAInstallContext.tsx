import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { ArrowDown, ArrowUpRight, Download, ExternalLink, Share, Smartphone, X } from 'lucide-react';
import { setAppUpdateBlocker } from '../utils/appUpdater';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

type InstallPromptWindow = Window & {
  __TEMPLE_DEFERRED_INSTALL_PROMPT__?: BeforeInstallPromptEvent | null;
  __TEMPLE_APP_INSTALLED__?: boolean;
};

export type AppBusyActivitySource = 'playback' | 'upload' | 'mic';

const DISMISS_STORAGE_KEY = 'tsm_pwa_dismissed_until_v1';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

interface PWAInstallContextValue {
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  isIOSSafari: boolean;
  isAndroid: boolean;
  isDismissed: boolean;
  isBusy: boolean;
  isMicBusy: boolean;
  isInIframe: boolean;
  isSheetOpen: boolean;
  triggerDownloadApp: () => Promise<void>;
  openSheet: () => void;
  closeSheet: () => void;
  dismissForSevenDays: () => void;
  setBusyActivity: (source: AppBusyActivitySource, active: boolean) => void;
}

const PWAInstallContext = createContext<PWAInstallContextValue | null>(null);

function readDismissedState(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const until = Number(raw);
    if (!Number.isFinite(until) || until <= Date.now()) {
      window.localStorage.removeItem(DISMISS_STORAGE_KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function checkIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as InstallPromptWindow;
  return (
    Boolean(win.__TEMPLE_APP_INSTALLED__) ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function getStandaloneInstallHref(): string {
  if (typeof window === 'undefined') return '/?install=1';
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('install', '1');
    return url.toString();
  } catch {
    return '/?install=1';
  }
}

export function PWAInstallProvider({ children }: { children: ReactNode }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() => {
    if (typeof window === 'undefined') return null;
    return (window as InstallPromptWindow).__TEMPLE_DEFERRED_INSTALL_PROMPT__ ?? null;
  });
  const [isInstalled, setIsInstalled] = useState<boolean>(() => checkIsStandalone());
  const [isIOS, setIsIOS] = useState(false);
  const [isIOSSafari, setIsIOSSafari] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [isInIframe, setIsInIframe] = useState(false);
  const [isDismissed, setIsDismissed] = useState<boolean>(() => readDismissedState());
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [busyFlags, setBusyFlags] = useState<Record<AppBusyActivitySource, boolean>>({
    playback: false,
    upload: false,
    mic: false,
  });
  const [mediaElementPlaying, setMediaElementPlaying] = useState(false);

  const isMicBusy = busyFlags.mic;
  const isBusy =
    busyFlags.playback || busyFlags.upload || isMicBusy || mediaElementPlaying;

  const setBusyActivity = useCallback((source: AppBusyActivitySource, active: boolean) => {
    setBusyFlags((prev) => {
      if (prev[source] === active) return prev;
      return { ...prev, [source]: active };
    });
  }, []);

  useEffect(() => {
    setAppUpdateBlocker('upload', busyFlags.upload);
  }, [busyFlags.upload]);

  // Automatically close any open install sheet whenever playback, upload, or mic starts
  useEffect(() => {
    if ((isBusy || isInstalled) && isSheetOpen) {
      setIsSheetOpen(false);
    }
  }, [isBusy, isInstalled, isSheetOpen]);

  // Listen to native media playback anywhere in the DOM so prompt never overlaps playing video/audio
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncPlayingMedia = () => {
      const media = document.querySelectorAll('video, audio');
      let anyPlaying = false;
      media.forEach((el) => {
        const m = el as HTMLMediaElement;
        if (!m.paused && !m.ended && m.readyState >= 2) {
          anyPlaying = true;
        }
      });
      setMediaElementPlaying(anyPlaying);
    };

    document.addEventListener('play', syncPlayingMedia, true);
    document.addEventListener('pause', syncPlayingMedia, true);
    document.addEventListener('ended', syncPlayingMedia, true);
    return () => {
      document.removeEventListener('play', syncPlayingMedia, true);
      document.removeEventListener('pause', syncPlayingMedia, true);
      document.removeEventListener('ended', syncPlayingMedia, true);
    };
  }, []);

  useEffect(() => {
    const win = window as InstallPromptWindow;
    setIsInstalled(checkIsStandalone());

    if (win.__TEMPLE_DEFERRED_INSTALL_PROMPT__ && !checkIsStandalone()) {
      setDeferredPrompt(win.__TEMPLE_DEFERRED_INSTALL_PROMPT__);
    }

    const ua = window.navigator.userAgent;
    const appleMobile =
      /iphone|ipad|ipod/i.test(ua) ||
      (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
    const safariEngine = /safari/i.test(ua);
    const nonSafariIOSBrowser = /crios|fxios|edgios|opios|duckduckgo/i.test(ua);

    setIsIOS(appleMobile);
    setIsIOSSafari(appleMobile && safariEngine && !nonSafariIOSBrowser);
    setIsAndroid(/android/i.test(ua));

    let inFrame = false;
    try {
      inFrame = window.self !== window.top;
    } catch {
      inFrame = true;
    }
    setIsInIframe(inFrame);

    // If opened via /api/download-app or "Open Full Window to Install App" (?install=1), open install sheet cleanly
    try {
      const currentUrl = new URL(window.location.href);
      if (currentUrl.searchParams.get('install') === '1') {
        currentUrl.searchParams.delete('install');
        window.history.replaceState({}, '', `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`);
        if (!checkIsStandalone() && !inFrame) {
          setIsSheetOpen(true);
        }
      }
    } catch {
      // Ignore URL parse errors
    }

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        win.__TEMPLE_APP_INSTALLED__ = true;
        win.__TEMPLE_DEFERRED_INSTALL_PROMPT__ = null;
        setIsInstalled(true);
        setDeferredPrompt(null);
        setIsSheetOpen(false);
      }
    };

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEv = e as BeforeInstallPromptEvent;
      win.__TEMPLE_DEFERRED_INSTALL_PROMPT__ = promptEv;
      if (!checkIsStandalone()) {
        setDeferredPrompt(promptEv);
      }
    };

    const handleEarlyCapturedPrompt = () => {
      if (win.__TEMPLE_DEFERRED_INSTALL_PROMPT__ && !checkIsStandalone()) {
        setDeferredPrompt(win.__TEMPLE_DEFERRED_INSTALL_PROMPT__);
      }
    };

    const handleAppInstalled = () => {
      win.__TEMPLE_APP_INSTALLED__ = true;
      win.__TEMPLE_DEFERRED_INSTALL_PROMPT__ = null;
      setIsInstalled(true);
      setDeferredPrompt(null);
      setIsSheetOpen(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('temple-beforeinstallprompt', handleEarlyCapturedPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    mediaQuery.addEventListener?.('change', handleDisplayModeChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('temple-beforeinstallprompt', handleEarlyCapturedPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mediaQuery.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, []);

  const dismissForSevenDays = useCallback(() => {
    setIsSheetOpen(false);
    setIsDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now() + SEVEN_DAYS_MS));
    } catch {
      // Ignore storage quota restrictions
    }
  }, []);

  const closeSheet = useCallback(() => {
    setIsSheetOpen(false);
  }, []);

  const runNativeInstallPrompt = useCallback(async (): Promise<boolean> => {
    const win = window as InstallPromptWindow;
    const promptEvent = deferredPrompt ?? win.__TEMPLE_DEFERRED_INSTALL_PROMPT__ ?? null;
    if (!promptEvent || isInstalled || isBusy) return false;

    setDeferredPrompt(null);
    win.__TEMPLE_DEFERRED_INSTALL_PROMPT__ = null;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        win.__TEMPLE_APP_INSTALLED__ = true;
        setIsInstalled(true);
        setIsSheetOpen(false);
        window.dispatchEvent(
          new CustomEvent('temple-app-notice', {
            detail: 'Temple Cinema installed! Launch it anytime from your Home screen.',
          })
        );
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [deferredPrompt, isInstalled, isBusy]);

  const triggerDownloadApp = useCallback(async () => {
    if (typeof document === 'undefined' || isInstalled || isBusy) return;
    const win = window as InstallPromptWindow;
    const activePrompt = deferredPrompt ?? win.__TEMPLE_DEFERRED_INSTALL_PROMPT__ ?? null;

    if (activePrompt && !isIOS) {
      await runNativeInstallPrompt();
      return;
    }

    setIsSheetOpen(true);
  }, [isInstalled, isBusy, isIOS, deferredPrompt, runNativeInstallPrompt]);

  const openSheet = useCallback(() => {
    if (isInstalled || isBusy) return;
    setIsSheetOpen(true);
  }, [isInstalled, isBusy]);

  useEffect(() => {
    if (!isSheetOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsSheetOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSheetOpen]);

  const hasNativePrompt = Boolean(
    deferredPrompt ||
      (typeof window !== 'undefined' &&
        (window as InstallPromptWindow).__TEMPLE_DEFERRED_INSTALL_PROMPT__)
  );

  const value = useMemo<PWAInstallContextValue>(
    () => ({
      isInstallable: hasNativePrompt,
      isInstalled,
      isIOS,
      isIOSSafari,
      isAndroid,
      isDismissed,
      isBusy,
      isMicBusy,
      isInIframe,
      isSheetOpen,
      triggerDownloadApp,
      openSheet,
      closeSheet,
      dismissForSevenDays,
      setBusyActivity,
    }),
    [
      hasNativePrompt,
      isInstalled,
      isIOS,
      isIOSSafari,
      isAndroid,
      isDismissed,
      isBusy,
      isMicBusy,
      isInIframe,
      isSheetOpen,
      triggerDownloadApp,
      openSheet,
      closeSheet,
      dismissForSevenDays,
      setBusyActivity,
    ]
  );

  return (
    <PWAInstallContext.Provider value={value}>
      {children}

      {isSheetOpen && !isInstalled && !isBusy && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="temple-install-sheet-title"
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/90 md:bg-black/75 md:backdrop-blur-sm p-0 sm:p-4 touch-manipulation overflow-y-auto"
          onClick={closeSheet}
        >
          <div
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-[#E5A93B]/45 bg-[#09090B] shadow-2xl px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6 max-h-[92dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#3F3F46]" />

            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src="/icons/icon-192.png"
                  alt="Temple Cinema"
                  className="h-12 w-12 rounded-xl border border-[#E5A93B]/50 bg-black object-contain shrink-0"
                />
                <div className="min-w-0">
                  <h2
                    id="temple-install-sheet-title"
                    className="font-display text-base font-bold text-[#FAFAFA] truncate"
                  >
                    Install Temple Cinema App
                  </h2>
                  <p className="text-xs text-[#A1A1AA] truncate">
                    Standalone app icon · Fullscreen launch · Push alerts
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={closeSheet}
                aria-label="Close app install dialog"
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 flex items-center justify-center rounded-xl text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] touch-manipulation cursor-pointer shrink-0"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              {hasNativePrompt && !isIOS && (
                <button
                  type="button"
                  onClick={() => void runNativeInstallPrompt()}
                  className="min-h-[48px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#E5A93B] px-4 py-3 text-sm font-bold text-[#09090B] hover:bg-[#F0B84F] active:scale-[0.98] transition-all touch-manipulation cursor-pointer"
                >
                  <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Install Temple Cinema Icon App</span>
                </button>
              )}

              {isIOS ? (
                <div className="rounded-xl border border-[#E5A93B]/35 bg-[#111114] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#E5A93B]">
                      Install App Icon on iPhone &amp; iPad
                    </span>
                    <span
                      aria-hidden="true"
                      className="inline-flex items-center gap-1 rounded-lg bg-[#E5A93B]/15 px-2 py-1 text-[11px] font-medium text-[#E5A93B]"
                    >
                      <Share className="h-3.5 w-3.5" />
                      <ArrowDown className="h-3.5 w-3.5 md:hidden animate-bounce" />
                      <ArrowUpRight className="hidden md:inline h-3.5 w-3.5 animate-bounce" />
                    </span>
                  </div>
                  <ol className="space-y-1.5 text-xs leading-relaxed text-[#FAFAFA] list-decimal list-inside">
                    <li>
                      Open this page in{' '}
                      <span className="font-semibold text-[#E5A93B]">
                        {isIOSSafari ? 'Safari' : 'Safari (required by Apple)'}
                      </span>{' '}
                      and tap{' '}
                      <span className="inline-flex items-center gap-1 rounded border border-[#E5A93B]/40 bg-black px-1.5 py-0.5 text-[11px] font-semibold text-[#E5A93B]">
                        <Share className="h-3 w-3" aria-hidden="true" />
                        <span>Share</span>
                      </span>
                      .
                    </li>
                    <li>
                      Scroll down and tap{' '}
                      <span className="font-semibold text-[#E5A93B]">&apos;Add to Home Screen&apos;</span>
                      , then tap <span className="font-semibold text-[#FAFAFA]">Add</span>.
                    </li>
                    <li>
                      Open the <span className="font-semibold text-[#FAFAFA]">Temple Cinema</span> app icon from your Home Screen, then enable call alerts in Settings or Chat.
                    </li>
                  </ol>
                  <p className="text-[11px] leading-relaxed text-[#A1A1AA]">
                    iOS only delivers Web Push notifications (iOS 16.4+) to apps installed on your Home Screen. Normal Safari tabs cannot receive background push alerts.
                  </p>
                </div>
              ) : (
                !hasNativePrompt && (
                  <div className="rounded-xl border border-[#27272A] bg-[#111114] p-4 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#E5A93B]">
                      <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        {isInIframe
                          ? 'Open Browser Tab to Install App Icon'
                          : isAndroid
                            ? 'Install as Home Screen App Icon'
                            : 'Install Temple Cinema App Icon'}
                      </span>
                    </div>
                    {isInIframe ? (
                      <>
                        <p className="text-xs leading-relaxed text-[#D4D4D8]">
                          Embedded previews block native app installation. Open Temple Cinema in its own browser tab to install the Temple Cinema app icon onto your home screen or desktop.
                        </p>
                        <a
                          href={getStandaloneInstallHref()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#E5A93B] px-4 py-2.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] transition-colors"
                        >
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Open Browser Tab to Install</span>
                        </a>
                      </>
                    ) : isAndroid ? (
                      <div className="space-y-2">
                        <ol className="space-y-1.5 text-xs leading-relaxed text-[#FAFAFA] list-decimal list-inside">
                          <li>
                            Tap your browser menu (<span className="font-semibold text-[#FAFAFA]">⋮</span>) in the top corner.
                          </li>
                          <li>
                            Tap <span className="font-semibold text-[#E5A93B]">Add to Home screen</span> → <span className="font-semibold text-[#E5A93B]">Install</span> (or <span className="font-semibold text-[#E5A93B]">Install app</span>).
                          </li>
                          <li>
                            Confirm <span className="font-semibold text-[#FAFAFA]">Install</span> to place the <span className="font-semibold text-[#FAFAFA]">Temple Cinema</span> app icon on your phone.
                          </li>
                        </ol>
                        <p className="text-[11px] leading-relaxed text-[#A1A1AA]">
                          Do not use the browser &quot;Download page&quot; arrow icon—that saves an offline webpage view instead of installing the standalone icon app.
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs leading-relaxed text-[#D4D4D8]">
                        Click the <span className="font-semibold text-[#FAFAFA]">Install</span> icon on the right side of your browser&apos;s address bar, or open menu (<span className="font-semibold text-[#FAFAFA]">⋮</span>) →{' '}
                        <span className="font-semibold text-[#E5A93B]">Cast, save, and share</span> →{' '}
                        <span className="font-semibold text-[#E5A93B]">Install Temple Cinema</span> to add the standalone app icon.
                      </p>
                    )}
                  </div>
                )
              )}

              <button
                type="button"
                onClick={dismissForSevenDays}
                className="min-h-[44px] w-full rounded-xl border border-[#27272A] bg-[#111114] px-4 py-2.5 text-xs font-medium text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-[#3F3F46] touch-manipulation transition-colors cursor-pointer"
              >
                Not now
              </button>
            </div>
          </div>
        </div>
      )}
    </PWAInstallContext.Provider>
  );
}

export function usePWAInstallContext(): PWAInstallContextValue {
  const ctx = useContext(PWAInstallContext);
  if (!ctx) {
    throw new Error('usePWAInstallContext must be used inside PWAInstallProvider');
  }
  return ctx;
}
