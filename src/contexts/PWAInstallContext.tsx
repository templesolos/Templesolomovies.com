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
import { resolveApiUrl } from '../services/cloudinary';
import { safeReadJson } from '../utils/safeJson';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type AppBusyActivitySource = 'playback' | 'upload' | 'mic';

const DISMISS_STORAGE_KEY = 'tsm_pwa_dismissed_until_v1';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const APK_DOWNLOAD_URL = '/downloads/temple-cinema.apk';
const APK_MIME_TYPE = 'application/vnd.android.package-archive';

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
  hasApkFile: boolean;
  apkSizeBytes: number;
  apkUrl: string;
  apkMimeType: string;
  directDownloadUrl: string;
  directDownloadFilename: string;
  isSheetOpen: boolean;
  triggerDownloadApp: () => Promise<void>;
  notifyDownloadStarted: () => void;
  refreshApkStatus: () => Promise<void>;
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
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function PWAInstallProvider({ children }: { children: ReactNode }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => checkIsStandalone());
  const [isIOS, setIsIOS] = useState(false);
  const [isIOSSafari, setIsIOSSafari] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [isInIframe, setIsInIframe] = useState(false);
  const [isDismissed, setIsDismissed] = useState<boolean>(() => readDismissedState());
  const [hasApkFile, setHasApkFile] = useState(false);
  const [apkSizeBytes, setApkSizeBytes] = useState(0);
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
    setIsInstalled(checkIsStandalone());

    const ua = window.navigator.userAgent;
    const appleMobile =
      /iphone|ipad|ipod/i.test(ua) ||
      (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
    const safariEngine = /safari/i.test(ua);
    const nonSafariIOSBrowser = /crios|fxios|edgios|opios|duckduckgo/i.test(ua);

    setIsIOS(appleMobile);
    setIsIOSSafari(appleMobile && safariEngine && !nonSafariIOSBrowser);
    setIsAndroid(/android/i.test(ua));
    try {
      setIsInIframe(window.self !== window.top);
    } catch {
      setIsInIframe(true);
    }

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setIsInstalled(true);
        setDeferredPrompt(null);
        setIsSheetOpen(false);
      }
    };

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      if (!checkIsStandalone()) {
        setDeferredPrompt(e as BeforeInstallPromptEvent);
      }
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setIsSheetOpen(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    mediaQuery.addEventListener?.('change', handleDisplayModeChange);

    // Check APK availability via lightweight JSON API so startup produces zero 404 console errors
    const controller = new AbortController();
    fetch(resolveApiUrl('/api/apk-status'), { signal: controller.signal })
      .then((res) => (res.ok ? safeReadJson<{ available?: boolean; sizeBytes?: number }>(res) : null))
      .then((data) => {
        setHasApkFile(Boolean(data?.available));
        setApkSizeBytes(typeof data?.sizeBytes === 'number' ? data.sizeBytes : 0);
      })
      .catch(() => {
        // Ignore when offline or API unreachable
      });

    return () => {
      controller.abort();
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mediaQuery.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, []);

  const refreshApkStatus = useCallback(async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/apk-status'));
      if (!res.ok) return;
      const data = await safeReadJson<{ available?: boolean; sizeBytes?: number }>(res);
      if (!data) return;
      setHasApkFile(Boolean(data?.available));
      setApkSizeBytes(typeof data?.sizeBytes === 'number' ? data.sizeBytes : 0);
    } catch {
      // Ignore network errors
    }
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

  const directDownloadUrl = resolveApiUrl(APK_DOWNLOAD_URL);
  const directDownloadFilename = 'temple-cinema.apk';

  const notifyDownloadStarted = useCallback(() => {
    if (typeof window === 'undefined') return;
    const message = hasApkFile
      ? 'Downloading Temple Cinema APK (temple-cinema.apk)...'
      : 'Installing Temple Cinema App...';
    window.dispatchEvent(new CustomEvent('temple-app-notice', { detail: message }));
  }, [hasApkFile]);

  const runNativeInstallPrompt = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt || isInstalled || isBusy) return false;
    const promptEvent = deferredPrompt;
    setDeferredPrompt(null);
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setIsSheetOpen(false);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [deferredPrompt, isInstalled, isBusy]);

  const triggerDownloadApp = useCallback(async () => {
    if (typeof document === 'undefined' || isInstalled || isBusy) return;
    if (hasApkFile && !isIOS) {
      const link = document.createElement('a');
      link.href = directDownloadUrl;
      link.type = APK_MIME_TYPE;
      link.setAttribute('download', directDownloadFilename);
      link.rel = 'noopener';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      notifyDownloadStarted();
      return;
    }

    if (deferredPrompt && !isIOS) {
      await runNativeInstallPrompt();
      return;
    }

    setIsSheetOpen(true);
  }, [
    isInstalled,
    isBusy,
    isIOS,
    hasApkFile,
    directDownloadUrl,
    directDownloadFilename,
    notifyDownloadStarted,
    deferredPrompt,
    runNativeInstallPrompt,
  ]);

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

  const value = useMemo<PWAInstallContextValue>(
    () => ({
      isInstallable: Boolean(deferredPrompt),
      isInstalled,
      isIOS,
      isIOSSafari,
      isAndroid,
      isDismissed,
      isBusy,
      isMicBusy,
      isInIframe,
      hasApkFile,
      apkSizeBytes,
      apkUrl: resolveApiUrl(APK_DOWNLOAD_URL),
      apkMimeType: APK_MIME_TYPE,
      directDownloadUrl,
      directDownloadFilename,
      isSheetOpen,
      triggerDownloadApp,
      notifyDownloadStarted,
      refreshApkStatus,
      openSheet,
      closeSheet,
      dismissForSevenDays,
      setBusyActivity,
    }),
    [
      deferredPrompt,
      isInstalled,
      isIOS,
      isIOSSafari,
      isAndroid,
      isDismissed,
      isBusy,
      isMicBusy,
      isInIframe,
      hasApkFile,
      apkSizeBytes,
      directDownloadUrl,
      directDownloadFilename,
      isSheetOpen,
      triggerDownloadApp,
      notifyDownloadStarted,
      refreshApkStatus,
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
                    Standalone phone app · Home screen icon · Offline ready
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
              {hasApkFile && !isIOS && (
                <a
                  href={directDownloadUrl}
                  type={APK_MIME_TYPE}
                  download={directDownloadFilename}
                  onClick={() => {
                    notifyDownloadStarted();
                    closeSheet();
                  }}
                  className="min-h-[48px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#E5A93B] px-4 py-3 text-sm font-bold text-[#09090B] hover:bg-[#F0B84F] active:scale-[0.98] transition-all touch-manipulation"
                >
                  <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Download Android APK</span>
                </a>
              )}

              {deferredPrompt && !isIOS && (
                <button
                  type="button"
                  onClick={() => void runNativeInstallPrompt()}
                  className="min-h-[48px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#E5A93B] px-4 py-3 text-sm font-bold text-[#09090B] hover:bg-[#F0B84F] active:scale-[0.98] transition-all touch-manipulation cursor-pointer"
                >
                  <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Install App to Phone</span>
                </button>
              )}

              {isIOS ? (
                <div className="rounded-xl border border-[#E5A93B]/35 bg-[#111114] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#E5A93B]">
                      Install App on iPhone &amp; iPad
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
                  <p className="text-sm leading-relaxed text-[#FAFAFA]">
                    In {isIOSSafari ? 'Safari' : 'Safari (or your iOS browser Share menu)'}, tap{' '}
                    <span className="inline-flex items-center gap-1 rounded border border-[#E5A93B]/40 bg-black px-1.5 py-0.5 text-xs font-semibold text-[#E5A93B]">
                      <Share className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Share</span>
                    </span>{' '}
                    then <span className="font-semibold text-[#E5A93B]">&apos;Add to Home Screen&apos;</span>{' '}
                    to install Temple Cinema as a standalone app.
                  </p>
                  {!isIOSSafari && (
                    <p className="text-xs leading-relaxed text-[#A1A1AA]">
                      Tip: Apple gives the cleanest fullscreen Home Screen app experience when opened in <span className="font-semibold text-[#FAFAFA]">Safari</span>.
                    </p>
                  )}
                </div>
              ) : (
                !hasApkFile &&
                !deferredPrompt && (
                  <div className="rounded-xl border border-[#27272A] bg-[#111114] p-4 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#E5A93B]">
                      <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        {isInIframe
                          ? 'Open Full Window to Install App'
                          : 'Install Temple Cinema on Your Device'}
                      </span>
                    </div>
                    {isInIframe ? (
                      <>
                        <p className="text-xs leading-relaxed text-[#D4D4D8]">
                          Embedded previews block direct phone app installation. Open Temple Cinema in its standalone tab so your phone installs it directly as an app.
                        </p>
                        <a
                          href={typeof window !== 'undefined' ? window.location.href : '/'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#E5A93B] px-4 py-2.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] transition-colors"
                        >
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Open Standalone App Tab</span>
                        </a>
                      </>
                    ) : (
                      <p className="text-xs leading-relaxed text-[#D4D4D8]">
                        Tap <span className="font-semibold text-[#FAFAFA]">Add to Home screen / Install app</span> in your phone&apos;s address bar or menu to install Temple Cinema as an app (or upload a signed <span className="font-mono text-[#E5A93B]">.apk</span> in Admin Studio for direct APK download).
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
