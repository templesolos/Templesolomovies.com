import { useEffect, useRef, useState } from 'react';
import {
  Battery,
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Bell,
  Check,
  Download,
  Film,
  Globe,
  Info,
  MessageCircle,
  PhoneCall,
  RefreshCw,
  RotateCcw,
  Send,
  Settings,
  ShieldCheck,
  Trash2,
  Volume2,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { resolveApiUrl } from '../services/cloudinary';
import {
  enableCallNotifications,
  getFirebaseErrorCode,
  getPushDiagnosticsSnapshot,
  refreshFcmTokenSavedStatus,
  registerPushSubscriptionForUser,
  subscribePushDiagnostics,
  type PushDiagnosticsSnapshot,
} from '../services/pushNotificationsService';
import { SystemReadinessModal, type ReadinessTab } from './SystemReadinessModal';
import {
  CURRENT_APP_BUILD_ID,
  CURRENT_APP_VERSION,
  checkForAppUpdate,
  forceRefreshToLatestVersion,
} from '../utils/appUpdater';
import {
  computePerceptualGainFactor,
  loadAudioBoostSettings,
  resumeAudioBoostContext,
  saveAudioBoostSettings,
  subscribeAudioBoostSettings,
  type AudioBoostSettings,
} from '../utils/audioBoostEngine';
import { useLowDataMode, type LowDataPreference } from '../utils/lowDataMode';
import {
  formatBatteryDuration,
  resetPowerModeSettings,
  usePowerModeSettings,
  type PowerProfile,
} from '../utils/powerMode';
import { LANGUAGES, useLanguage, type AppLanguage } from '../contexts/LanguageContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { BatterySaverState } from '../hooks/useBatterySaver';
import {
  DOWNLOAD_QUALITY_OPTIONS,
  VIDEO_QUALITY_OPTIONS,
  type CacheSummary,
} from '../hooks/useAppSettings';
import { TELEGRAM_CHANNEL_URL, WHATSAPP_CHANNEL_URL, type AppSettings } from '../types/cinema';

interface SettingsModalProps {
  isOpen: boolean;
  settings: AppSettings;
  dailyNotificationSentToday: boolean;
  isBatterySaverThrottling?: boolean;
  batterySaver?: BatterySaverState;
  cacheSummary: CacheSummary;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onChangeLanguage: (lang: AppLanguage) => void;
  onRefreshCacheSummary: () => Promise<void>;
  onClearCache: () => Promise<{ clearedEntries: number }>;
  onResetDefaults: () => void;
  onNotify: (message: string) => void;
  onClose: () => void;
}

export function SettingsModal({
  isOpen,
  settings,
  dailyNotificationSentToday,
  isBatterySaverThrottling = false,
  batterySaver,
  cacheSummary,
  onUpdateSettings,
  onChangeLanguage,
  onRefreshCacheSummary,
  onClearCache,
  onResetDefaults,
  onNotify,
  onClose,
}: SettingsModalProps) {
  const { user, profile, isAdmin, getIdToken } = useAuth();
  const { language, t } = useLanguage();
  const { isIOS, isInstalled, install } = usePWAInstall();
  const {
    preference: lowDataPreference,
    isLowDataActive,
    connectionLabel,
    setPreference: setLowDataPreference,
  } = useLowDataMode();
  const { powerMode, updatePowerMode } = usePowerModeSettings();
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [justClearedCache, setJustClearedCache] = useState(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [isTestingCallPush, setIsTestingCallPush] = useState(false);
  const [enablingCallNotifs, setEnablingCallNotifs] = useState(false);
  const [pushDiag, setPushDiag] = useState<PushDiagnosticsSnapshot>(() =>
    getPushDiagnosticsSnapshot()
  );
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [readinessTab, setReadinessTab] = useState<ReadinessTab>('firebase');
  const [boostSettings, setBoostSettings] = useState<AudioBoostSettings>(() =>
    loadAudioBoostSettings()
  );
  const lastBoostedPctRef = useRef<number>(
    boostSettings.volumePct > 100 ? boostSettings.volumePct : 200
  );
  const onCloseRef = useRef(onClose);
  const onRefreshCacheSummaryRef = useRef(onRefreshCacheSummary);
  onCloseRef.current = onClose;
  onRefreshCacheSummaryRef.current = onRefreshCacheSummary;

  useEffect(() => subscribePushDiagnostics(setPushDiag), []);

  useEffect(() => {
    return subscribeAudioBoostSettings((next) => {
      setBoostSettings(next);
      if (next.volumePct > 100) {
        lastBoostedPctRef.current = next.volumePct;
      }
    });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setJustClearedCache(false);
    setBoostSettings(loadAudioBoostSettings());
    void onRefreshCacheSummaryRef.current();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen]);

  if (!isOpen) return null;

  const isVolumeBoosterEnabled = boostSettings.volumePct > 100;
  const activeGainMultiplier = computePerceptualGainFactor(boostSettings.volumePct);

  const handleToggleVolumeBooster = () => {
    const nextVolumePct = isVolumeBoosterEnabled
      ? 100
      : Math.max(150, lastBoostedPctRef.current || 200);
    if (!isVolumeBoosterEnabled) {
      lastBoostedPctRef.current = nextVolumePct;
    }
    const next: AudioBoostSettings = {
      ...boostSettings,
      volumePct: nextVolumePct,
    };
    setBoostSettings(next);
    saveAudioBoostSettings(next);
    resumeAudioBoostContext();
    onNotify(
      nextVolumePct > 100
        ? `Volume Booster enabled (${nextVolumePct}% Web Audio Gain).`
        : 'Volume Booster turned off (standard 100% output).'
    );
  };

  const handleSelectBoostPreset = (volumePct: number) => {
    lastBoostedPctRef.current = volumePct;
    const next: AudioBoostSettings = {
      ...boostSettings,
      volumePct,
    };
    setBoostSettings(next);
    saveAudioBoostSettings(next);
    resumeAudioBoostContext();
  };

  const handleToggleNotifications = async () => {
    const nextEnabled = !settings.notificationsEnabled;
    onUpdateSettings({ notificationsEnabled: nextEnabled });
    if (
      nextEnabled &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'default'
    ) {
      try {
        await window.Notification.requestPermission();
      } catch {
        // Ignore browser notification permission errors
      }
    }
    if (nextEnabled && user) {
      void registerPushSubscriptionForUser({
        uid: user.uid,
        role: isAdmin ? 'admin' : 'user',
        getIdToken,
        requestPermissionIfDefault: true,
      }).catch(() => {});
    }
  };

  const handleEnableCallNotificationsClick = async () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('temple:unlock-call-audio'));
    }
    if (isIOS && !isInstalled) {
      onNotify(
        'On iPhone, tap Share -> Add to Home Screen first, then open the installed app to enable call notifications.'
      );
      void install();
      return;
    }
    if (!user) {
      onNotify('Please sign in first to enable call notifications on this device.');
      return;
    }
    if (enablingCallNotifs) return;
    setEnablingCallNotifs(true);
    try {
      const result = await enableCallNotifications({
        uid: user.uid,
        role: isAdmin ? 'admin' : 'user',
        getIdToken,
      });
      await refreshFcmTokenSavedStatus(user.uid);
      if (result.ok) {
        onUpdateSettings({ notificationsEnabled: true, callAlertsEnabled: true });
        onNotify('Call notifications and ringtone alerts are active on this device.');
      } else if (result.permission === 'denied') {
        onNotify('Notifications are blocked in browser settings. Enable them to hear calls.');
      } else {
        onNotify(result.error || 'Could not enable call notifications.');
      }
    } finally {
      setEnablingCallNotifs(false);
    }
  };

  const handleTestIncomingCallPush = async () => {
    if (!user) {
      onNotify('Please sign in first to test incoming call push notifications.');
      return;
    }
    if (isTestingCallPush) return;
    setIsTestingCallPush(true);
    try {
      await enableCallNotifications({
        uid: user.uid,
        role: isAdmin ? 'admin' : 'user',
        getIdToken,
      });
      await refreshFcmTokenSavedStatus(user.uid);
      const token = await getIdToken();
      if (!token) {
        onNotify('Could not verify your login session. Please sign in again.');
        return;
      }
      const payload = JSON.stringify({
        event: 'test_call',
        callerName: profile?.displayName || user.displayName || 'Temple Cinema Test',
        callerAvatar: profile?.avatarUrl || user.photoURL || '',
      });
      let res = await fetch(resolveApiUrl('/api/send-call-push'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: payload,
      });
      if (res.status === 404) {
        res = await fetch(resolveApiUrl('/api/notify-call'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: payload,
        });
      }
      const data = (await res.json().catch(() => ({}))) as {
        fcmSent?: number;
        webPushSent?: number;
        tokenCount?: number;
        error?: string;
        errors?: string[];
        code?: string;
      };
      if (!res.ok) {
        onNotify(data.error || `Test call push failed (${data.code || res.status}).`);
        return;
      }
      const totalDelivered = (data.fcmSent || 0) + (data.webPushSent || 0);
      if (totalDelivered > 0) {
        onNotify(
          `Test incoming call push sent (${data.fcmSent || 0} FCM, ${data.webPushSent || 0} Web Push).`
        );
      } else if (data.errors && data.errors.length > 0) {
        onNotify(`Push issue: ${data.errors[0]}`);
      } else if ((data.tokenCount || 0) === 0) {
        onNotify(
          'No registered push token yet — tap Enable Call Notifications above and try again.'
        );
      } else {
        onNotify('Push endpoint reached, but no active notification delivery succeeded.');
      }
    } catch (err) {
      onNotify(`Test call push failed (${getFirebaseErrorCode(err)}).`);
    } finally {
      setIsTestingCallPush(false);
    }
  };

  const handleClearCacheClick = async () => {
    if (isClearingCache) return;
    setIsClearingCache(true);
    try {
      const result = await onClearCache();
      setJustClearedCache(true);
      onNotify(
        result.clearedEntries > 0
          ? `${t('settingsCacheClearedBtn')} (${result.clearedEntries})`
          : t('settingsCacheClearedBtn')
      );
      window.setTimeout(() => setJustClearedCache(false), 2500);
    } finally {
      setIsClearingCache(false);
    }
  };

  const cacheStatusText =
    cacheSummary.cachedEntries > 0
      ? cacheSummary.estimatedMb !== null
        ? `${t('settingsCacheCount', { count: cacheSummary.cachedEntries })} · ${cacheSummary.estimatedMb} MB`
        : t('settingsCacheCount', { count: cacheSummary.cachedEntries })
      : t('settingsCacheEmpty');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#09090B]/95 md:bg-[#09090B]/90 md:backdrop-blur-sm p-4 overflow-y-auto"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-[#27272A] bg-[#111114] shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#27272A] px-6 py-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[#E5A93B] mb-1">
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              <span>TEMPLE CINEMA</span>
            </div>
            <h2
              id="settings-modal-title"
              className="font-display text-xl font-bold text-[#FAFAFA]"
            >
              {t('settingsTitle')}
            </h2>
            <p className="text-xs text-[#A1A1AA] mt-0.5">{t('settingsSubtitle')}</p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('cancelAction')}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93B]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Ordered Settings Rows 1 - 9 */}
        <div className="divide-y divide-[#27272A] px-6 max-h-[72vh] overflow-y-auto">
          {/* Quick 1-Tap Mobile Data Saver & Low Data Mode Card */}
          {(() => {
            const isMaxDataSaver =
              lowDataPreference === 'on' &&
              settings.videoQuality === '360p' &&
              settings.downloadQuality === '360p' &&
              settings.downloadWifiOnly &&
              settings.batterySaverEnabled;
            return (
              <div className="py-4">
                <div className="rounded-xl border border-[#E5A93B]/35 bg-[#09090B] p-3.5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-bold text-[#FAFAFA] flex items-center gap-1.5">
                          <Wifi className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
                          <span>Low Data Mode</span>
                        </p>
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            isLowDataActive
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                              : 'bg-[#18181B] text-[#A1A1AA] border border-[#27272A]'
                          }`}
                        >
                          {isLowDataActive ? `Active · ${connectionLabel}` : `Standby · ${connectionLabel}`}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#A1A1AA] mt-0.5">
                        {isLowDataActive
                          ? 'Saving data: 360p streams, compressed posters, tap-to-load media & paused background preloads.'
                          : 'Automatically shrinks posters and caps streams at 360p on slow connections, or force Always On anytime.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (isMaxDataSaver) {
                          setLowDataPreference('auto');
                          onUpdateSettings({
                            videoQuality: 'auto',
                            downloadQuality: '480p',
                          });
                          onNotify('Switched back to balanced Auto / 480p quality.');
                        } else {
                          setLowDataPreference('on');
                          onUpdateSettings({
                            videoQuality: '360p',
                            downloadQuality: '360p',
                            downloadWifiOnly: true,
                            batterySaverEnabled: true,
                          });
                          onNotify('Low Data Mode & Mobile Data Saver enabled (360p + compressed posters).');
                        }
                      }}
                      className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        isMaxDataSaver
                          ? 'border border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                          : 'bg-[#E5A93B] text-[#09090B] hover:bg-[#F5C563]'
                      }`}
                    >
                      {isMaxDataSaver ? 'Max Data Saver On' : '1-Tap Max Data Saver'}
                    </button>
                  </div>

                  <div
                    role="radiogroup"
                    aria-label="Low Data Mode"
                    className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#111114] p-1"
                  >
                    {(
                      [
                        { id: 'auto', label: 'Auto (Slow Net)' },
                        { id: 'on', label: 'Always On' },
                        { id: 'off', label: 'Off' },
                      ] as Array<{ id: LowDataPreference; label: string }>
                    ).map((opt) => {
                      const active = lowDataPreference === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => {
                            setLowDataPreference(opt.id);
                            onNotify(
                              opt.id === 'on'
                                ? 'Low Data Mode forced On (360p streams & light posters).'
                                : opt.id === 'off'
                                ? 'Low Data Mode turned Off.'
                                : 'Low Data Mode set to Auto (activates on slow connections).'
                            );
                          }}
                          className={`min-h-[34px] flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                            active
                              ? 'bg-[#E5A93B] text-[#09090B] font-semibold'
                              : 'text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-[#18181B]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 1. Video Quality */}
          <div className="py-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="font-mono text-xs font-semibold tabular-nums text-[#E5A93B] pt-0.5">
                  1.
                </span>
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
                    <Film className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                    <span>{t('settingsVideoQualityLabel')}</span>
                  </div>
                  <p className="text-xs text-[#A1A1AA] mt-0.5">
                    {t('settingsVideoQualityDesc')}
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs font-semibold tabular-nums text-[#E5A93B] whitespace-nowrap shrink-0">
                {settings.videoQuality === 'auto'
                  ? t('settingsAutoOption')
                  : settings.videoQuality}
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label={t('settingsVideoQualityLabel')}
              className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#09090B] p-1"
            >
              {VIDEO_QUALITY_OPTIONS.map((option) => {
                const active = settings.videoQuality === option;
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => onUpdateSettings({ videoQuality: option })}
                    className={`min-h-[36px] flex-1 rounded-md px-3 py-1.5 font-mono text-xs tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#E5A93B] text-[#09090B] font-semibold'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-[#18181B]'
                    }`}
                  >
                    {option === 'auto' ? t('settingsAutoOption') : option}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Download Quality */}
          <div className="py-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="font-mono text-xs font-semibold tabular-nums text-[#E5A93B] pt-0.5">
                  2.
                </span>
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
                    <Download className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                    <span>{t('settingsDownloadQualityLabel')}</span>
                  </div>
                  <p className="text-xs text-[#A1A1AA] mt-0.5">
                    {t('settingsDownloadQualityDesc')}
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs font-semibold tabular-nums text-[#E5A93B] whitespace-nowrap shrink-0">
                {settings.downloadQuality}
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label={t('settingsDownloadQualityLabel')}
              className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#09090B] p-1"
            >
              {DOWNLOAD_QUALITY_OPTIONS.map((option) => {
                const active = settings.downloadQuality === option;
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => onUpdateSettings({ downloadQuality: option })}
                    className={`min-h-[36px] flex-1 rounded-md px-3 py-1.5 font-mono text-xs tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#E5A93B] text-[#09090B] font-semibold'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-[#18181B]'
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Download Only On WiFi */}
          <div className="py-5 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <span className="font-mono text-xs font-semibold tabular-nums text-[#E5A93B] pt-0.5">
                3.
              </span>
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
                  <Wifi className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                  <span>{t('settingsWifiOnlyLabel')}</span>
                </div>
                <p className="text-xs text-[#A1A1AA] mt-0.5">
                  {t('settingsWifiOnlyDesc')}
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.downloadWifiOnly}
              aria-label={t('settingsWifiOnlyLabel')}
              onClick={() =>
                onUpdateSettings({ downloadWifiOnly: !settings.downloadWifiOnly })
              }
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93B] ${
                settings.downloadWifiOnly
                  ? 'border-[#E5A93B] bg-[#E5A93B]'
                  : 'border-[#3F3F46] bg-[#18181B]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full transition-transform ${
                  settings.downloadWifiOnly
                    ? 'translate-x-6 bg-[#09090B]'
                    : 'translate-x-1 bg-[#A1A1AA]'
                }`}
              />
            </button>
          </div>

          {/* 4. Notifications & Call/Message Alert Controls */}
          <div className="py-5 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <span className="font-mono text-xs font-semibold tabular-nums text-[#E5A93B] pt-0.5">
                  4.
                </span>
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
                    <Bell className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                    <span>{t('settingsNotificationsLabel')}</span>
                  </div>
                  <p className="text-xs text-[#A1A1AA] mt-0.5">
                    {t('settingsNotificationsDesc')}
                  </p>
                  <p className="text-[11px] text-[#71717A] mt-1">
                    For calls to ring, allow notifications and keep sounds on for Temple Cinema.
                  </p>
                  {settings.notificationsEnabled && (
                    <p className="text-[11px] font-mono tabular-nums text-[#71717A] mt-1">
                      {dailyNotificationSentToday
                        ? t('settingsNotificationsCapActive')
                        : t('settingsNotificationsCapReady')}
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={settings.notificationsEnabled}
                aria-label={t('settingsNotificationsLabel')}
                onClick={() => void handleToggleNotifications()}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93B] ${
                  settings.notificationsEnabled
                    ? 'border-[#E5A93B] bg-[#E5A93B]'
                    : 'border-[#3F3F46] bg-[#18181B]'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full transition-transform ${
                    settings.notificationsEnabled
                      ? 'translate-x-6 bg-[#09090B]'
                      : 'translate-x-1 bg-[#A1A1AA]'
                  }`}
                />
              </button>
            </div>

            <div className="rounded-xl border border-[#27272A] bg-[#09090B] divide-y divide-[#27272A]">
              {/* Explicit User-Tap Enable Call Notifications Button */}
              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-semibold text-[#FAFAFA]">Enable call notifications</p>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                        pushDiag.permission === 'granted' && pushDiag.fcmTokenSaved
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                          : pushDiag.permission === 'denied'
                            ? 'bg-red-500/15 text-red-300 border border-red-500/40'
                            : 'bg-amber-500/15 text-amber-300 border border-amber-500/40'
                      }`}
                    >
                      {pushDiag.permission === 'granted' && pushDiag.fcmTokenSaved
                        ? 'Ready'
                        : pushDiag.permission === 'denied'
                          ? 'Blocked'
                          : 'Tap to enable'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#71717A] mt-0.5">
                    {isIOS && !isInstalled
                      ? 'iPhone requires Add to Home Screen before call push alerts work.'
                      : 'Unlocks ringtone audio, requests permission, and saves your device push token.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={enablingCallNotifs}
                  onClick={() => void handleEnableCallNotificationsClick()}
                  className="min-h-[38px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#E5A93B] px-3.5 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {enablingCallNotifs
                      ? 'Enabling...'
                      : isIOS && !isInstalled
                        ? 'iPhone Install Guide'
                        : pushDiag.permission === 'granted' && pushDiag.fcmTokenSaved
                          ? 'Refresh Call Push'
                          : 'Enable call notifications'}
                  </span>
                </button>
              </div>

              {/* Per-user Call Alerts toggle */}
              <div className="p-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#FAFAFA]">Call alerts</p>
                  <p className="text-[11px] text-[#71717A] mt-0.5">
                    Incoming video/voice call ringtone, background push alerts, and missed-call alerts.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.callAlertsEnabled && settings.notificationsEnabled}
                  aria-label="Call alerts"
                  disabled={!settings.notificationsEnabled}
                  onClick={() => {
                    const nextVal = !settings.callAlertsEnabled;
                    onUpdateSettings({ callAlertsEnabled: nextVal });
                    onNotify(nextVal ? 'Call alerts enabled.' : 'Call alerts muted.');
                  }}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93B] ${
                    settings.callAlertsEnabled && settings.notificationsEnabled
                      ? 'border-[#E5A93B] bg-[#E5A93B]'
                      : 'border-[#3F3F46] bg-[#18181B]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full transition-transform ${
                      settings.callAlertsEnabled && settings.notificationsEnabled
                        ? 'translate-x-6 bg-[#09090B]'
                        : 'translate-x-1 bg-[#A1A1AA]'
                    }`}
                  />
                </button>
              </div>

              {/* Per-user Message Alerts toggle */}
              <div className="p-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#FAFAFA]">Message alerts</p>
                  <p className="text-[11px] text-[#71717A] mt-0.5">
                    Push notifications and sound chimes for new private and group chat messages.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.messageAlertsEnabled && settings.notificationsEnabled}
                  aria-label="Message alerts"
                  disabled={!settings.notificationsEnabled}
                  onClick={() => {
                    const nextVal = !settings.messageAlertsEnabled;
                    onUpdateSettings({ messageAlertsEnabled: nextVal });
                    onNotify(nextVal ? 'Message alerts enabled.' : 'Message alerts muted.');
                  }}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93B] ${
                    settings.messageAlertsEnabled && settings.notificationsEnabled
                      ? 'border-[#E5A93B] bg-[#E5A93B]'
                      : 'border-[#3F3F46] bg-[#18181B]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full transition-transform ${
                      settings.messageAlertsEnabled && settings.notificationsEnabled
                        ? 'translate-x-6 bg-[#09090B]'
                        : 'translate-x-1 bg-[#A1A1AA]'
                    }`}
                  />
                </button>
              </div>

              {/* Test incoming call push button */}
              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#FAFAFA]">Test incoming call push</p>
                  <p className="text-[11px] text-[#71717A] mt-0.5">
                    Sends a real high-priority incoming call notification with Accept & Decline actions to this signed-in device.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isTestingCallPush}
                  onClick={() => void handleTestIncomingCallPush()}
                  className="min-h-[38px] inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5A93B]/60 bg-[#E5A93B]/15 px-3.5 py-2 text-xs font-semibold text-[#E5A93B] hover:bg-[#E5A93B]/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <PhoneCall className={`h-3.5 w-3.5 ${isTestingCallPush ? 'animate-pulse' : ''}`} aria-hidden="true" />
                  <span>{isTestingCallPush ? 'Sending...' : 'Test incoming call'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* 5. Power Mode & Battery Status Dashboard */}
          {(() => {
            const levelPct =
              batterySaver?.batteryLevel !== null && batterySaver?.batteryLevel !== undefined
                ? Math.round(batterySaver.batteryLevel * 100)
                : null;
            const apiSupported = Boolean(batterySaver?.apiSupported);
            const isCharging = batterySaver?.isCharging ?? null;
            const chargingEta = formatBatteryDuration(batterySaver?.chargingTimeSec ?? null);
            const dischargingEta = formatBatteryDuration(batterySaver?.dischargingTimeSec ?? null);
            const isAnyThrottleActive = Boolean(
              batterySaver?.isThrottlingActive ||
                batterySaver?.isCarouselThrottled ||
                batterySaver?.isCapResolutionActive ||
                isBatterySaverThrottling
            );
            const pollSeconds = Math.round((batterySaver?.httpPollIntervalMs ?? 5000) / 1000);
            const sessionDelta = batterySaver?.sessionDeltaPct ?? null;
            const sessionMinutes = batterySaver?.sessionDurationMin ?? 0;

            const BatteryMetricIcon =
              isCharging === true
                ? BatteryCharging
                : levelPct === null
                  ? Battery
                  : levelPct <= 25
                    ? BatteryLow
                    : levelPct <= 60
                      ? BatteryMedium
                      : BatteryFull;

            const levelAccentClass =
              levelPct === null
                ? 'text-[#A1A1AA]'
                : isCharging
                  ? 'text-emerald-400'
                  : levelPct <= 25
                    ? 'text-red-400'
                    : levelPct <= 50
                      ? 'text-[#E5A93B]'
                      : 'text-emerald-400';

            const levelBarClass =
              levelPct === null
                ? 'bg-[#3F3F46]'
                : isCharging
                  ? 'bg-emerald-400'
                  : levelPct <= 25
                    ? 'bg-red-400'
                    : levelPct <= 50
                      ? 'bg-[#E5A93B]'
                      : 'bg-emerald-400';

            const timeEstimateDisplay = !apiSupported
              ? 'API Limited'
              : isCharging
                ? chargingEta
                  ? `${chargingEta} to full`
                  : levelPct === 100
                    ? 'Charged'
                    : 'Charging'
                : dischargingEta
                  ? `${dischargingEta} left`
                  : 'Estimating';

            const powerStateDisplay = !apiSupported
              ? batterySaver?.isDeviceLowPower
                ? 'Low Signal'
                : 'System Fallback'
              : isCharging
                ? 'Plugged In'
                : levelPct !== null && levelPct <= 25
                  ? 'Low Battery'
                  : 'On Battery';

            const handleSelectProfile = (nextProfile: PowerProfile) => {
              updatePowerMode({ profile: nextProfile });
              if (nextProfile === 'performance' && settings.batterySaverEnabled) {
                onUpdateSettings({ batterySaverEnabled: false });
              } else if (nextProfile !== 'performance' && !settings.batterySaverEnabled) {
                onUpdateSettings({ batterySaverEnabled: true });
              }
              onNotify(
                nextProfile === 'eco'
                  ? 'Power Mode: Extend Playtime active (background throttling on).'
                  : nextProfile === 'performance'
                    ? 'Power Mode: Full Speed active (background throttling off).'
                    : 'Power Mode: Balanced Auto active.'
              );
            };

            const throttleToggles: Array<{
              key: 'throttleChatSync' | 'pauseBackgroundCarousel' | 'capResolutionOnBattery';
              label: string;
              detail: string;
              checked: boolean;
            }> = [
              {
                key: 'throttleChatSync',
                label: 'Throttle background chat & socket polling',
                detail: `Slows inactive polling from 5s to 20s and backs off reconnect timers.`,
                checked: powerMode.throttleChatSync,
              },
              {
                key: 'pauseBackgroundCarousel',
                label: 'Pause hero auto-carousel & view preloads',
                detail: 'Stops background slide timers and next-image prefetching.',
                checked: powerMode.pauseBackgroundCarousel,
              },
              {
                key: 'capResolutionOnBattery',
                label: 'Cap Auto stream quality at 480p on battery save',
                detail: 'Reduces video decoder and network radio draw during low power.',
                checked: powerMode.capResolutionOnBattery,
              },
            ];

            return (
              <div className="py-5 space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="font-mono text-xs font-semibold tabular-nums text-[#E5A93B] pt-0.5">
                      5.
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
                        <Zap className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                        <span>Power Mode</span>
                        <span aria-hidden="true" className="text-[#52525B]">
                          ·
                        </span>
                        <span
                          className={`font-mono text-xs font-medium tabular-nums ${
                            isAnyThrottleActive ? 'text-emerald-400' : 'text-[#A1A1AA]'
                          }`}
                        >
                          {powerMode.profile === 'eco'
                            ? 'Extending Playtime'
                            : powerMode.profile === 'performance'
                              ? 'Full Speed'
                              : isAnyThrottleActive
                                ? 'Auto Throttling Active'
                                : 'Balanced Auto'}
                        </span>
                      </div>
                      <p className="text-xs text-[#A1A1AA] mt-0.5">
                        Real-time Battery Status API telemetry and background process throttling to extend device playtime.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.batterySaverEnabled && powerMode.profile !== 'performance'}
                    aria-label={t('settingsBatterySaverLabel')}
                    onClick={() => {
                      const nextEnabled = !(
                        settings.batterySaverEnabled && powerMode.profile !== 'performance'
                      );
                      onUpdateSettings({ batterySaverEnabled: nextEnabled });
                      updatePowerMode({ profile: nextEnabled ? 'auto' : 'performance' });
                    }}
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93B] ${
                      settings.batterySaverEnabled && powerMode.profile !== 'performance'
                        ? 'border-[#E5A93B] bg-[#E5A93B]'
                        : 'border-[#3F3F46] bg-[#18181B]'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 rounded-full transition-transform ${
                        settings.batterySaverEnabled && powerMode.profile !== 'performance'
                          ? 'translate-x-6 bg-[#09090B]'
                          : 'translate-x-1 bg-[#A1A1AA]'
                      }`}
                    />
                  </button>
                </div>

                {/* Single-elevation Power Mode Dashboard Container */}
                <div className="rounded-xl border border-[#27272A] bg-[#09090B] divide-y divide-[#27272A]">
                  {/* Real-time Battery Status API Telemetry Grid */}
                  <div className="p-4 space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                      <div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[#A1A1AA]">
                          <BatteryMetricIcon
                            className={`h-3.5 w-3.5 ${levelAccentClass}`}
                            aria-hidden="true"
                          />
                          <span>Battery Level</span>
                        </div>
                        <p className={`mt-1 font-mono text-lg font-bold tabular-nums ${levelAccentClass}`}>
                          {levelPct !== null ? `${levelPct}%` : 'N/A'}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] text-[#A1A1AA]">Power State</p>
                        <p className="mt-1 font-mono text-sm font-semibold text-[#FAFAFA] tabular-nums">
                          {powerStateDisplay}
                        </p>
                        {sessionDelta !== null && (
                          <p className="text-[11px] font-mono tabular-nums text-[#71717A] mt-0.5">
                            {sessionDelta > 0 ? `+${sessionDelta}%` : `${sessionDelta}%`} / {sessionMinutes}m session
                          </p>
                        )}
                      </div>

                      <div>
                        <p className="text-[11px] text-[#A1A1AA]">
                          {isCharging ? 'Charge ETA' : 'Playtime ETA'}
                        </p>
                        <p className="mt-1 font-mono text-sm font-semibold text-[#FAFAFA] tabular-nums">
                          {timeEstimateDisplay}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] text-[#A1A1AA]">Background Sync</p>
                        <p
                          className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                            batterySaver?.isThrottlingActive ? 'text-emerald-400' : 'text-[#FAFAFA]'
                          }`}
                        >
                          {pollSeconds}s {batterySaver?.isThrottlingActive ? 'Eco' : 'Live'}
                        </p>
                      </div>
                    </div>

                    {/* Live charge level bar */}
                    <div className="space-y-1">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#18181B]">
                        <div
                          className={`h-full transition-all duration-300 ${levelBarClass}`}
                          style={{ width: `${levelPct ?? 0}%` }}
                        />
                      </div>
                      {!apiSupported && (
                        <p className="text-[11px] text-[#71717A]">
                          Battery Status API is restricted by this browser. Using OS Data Saver, reduced-motion, and tab-visibility signals instead.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Power Profile Selector */}
                  <div className="p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#FAFAFA]">Power Profile</span>
                      <span className="text-[11px] text-[#A1A1AA]">
                        {powerMode.profile === 'eco'
                          ? 'Throttles all enabled background tasks now'
                          : powerMode.profile === 'performance'
                            ? 'No background throttling'
                            : 'Triggers at <=25% unplugged or low-power signal'}
                      </span>
                    </div>
                    <div
                      role="radiogroup"
                      aria-label="Power Profile"
                      className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#111114] p-1"
                    >
                      {(
                        [
                          { id: 'auto', label: 'Balanced Auto' },
                          { id: 'eco', label: 'Extend Playtime' },
                          { id: 'performance', label: 'Full Speed' },
                        ] as Array<{ id: PowerProfile; label: string }>
                      ).map((opt) => {
                        const active = powerMode.profile === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => handleSelectProfile(opt.id)}
                            className={`min-h-[34px] flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                              active
                                ? 'bg-[#E5A93B] text-[#09090B] font-semibold'
                                : 'text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-[#18181B]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Background Process Throttling Quick Toggles */}
                  <div className="divide-y divide-[#27272A]/70 px-4">
                    {throttleToggles.map((item) => {
                      const toggleDisabled = powerMode.profile === 'performance';
                      return (
                        <div
                          key={item.key}
                          className="py-3 flex items-center justify-between gap-4"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-[#FAFAFA]">{item.label}</p>
                            <p className="text-[11px] text-[#71717A] mt-0.5">{item.detail}</p>
                          </div>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={item.checked && !toggleDisabled}
                            aria-label={item.label}
                            disabled={toggleDisabled}
                            onClick={() => updatePowerMode({ [item.key]: !item.checked })}
                            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93B] ${
                              item.checked && !toggleDisabled
                                ? 'border-[#E5A93B] bg-[#E5A93B]'
                                : 'border-[#3F3F46] bg-[#18181B]'
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 rounded-full transition-transform ${
                                item.checked && !toggleDisabled
                                  ? 'translate-x-6 bg-[#09090B]'
                                  : 'translate-x-1 bg-[#A1A1AA]'
                              }`}
                            />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 6. Volume Booster (Web Audio API GainNode) */}
          <div className="py-5 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <span className="font-mono text-xs font-semibold tabular-nums text-[#E5A93B] pt-0.5">
                  6.
                </span>
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
                    <Volume2 className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                    <span>Volume Booster</span>
                  </div>
                  <p className="text-xs text-[#A1A1AA] mt-0.5">
                    Uses Web Audio API GainNode amplification to push movies, music, and phone media louder than 100% device volume.
                  </p>
                  <p
                    className={`text-[11px] font-mono tabular-nums mt-1 ${
                      isVolumeBoosterEnabled ? 'text-emerald-400' : 'text-[#71717A]'
                    }`}
                  >
                    {isVolumeBoosterEnabled
                      ? `Active · ${boostSettings.volumePct}% Web Audio Gain (${activeGainMultiplier.toFixed(1)}x amplification)`
                      : 'Off · Standard 100% (1.0x) output'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={isVolumeBoosterEnabled}
                aria-label="Volume Booster"
                onClick={handleToggleVolumeBooster}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93B] ${
                  isVolumeBoosterEnabled
                    ? 'border-[#E5A93B] bg-[#E5A93B]'
                    : 'border-[#3F3F46] bg-[#18181B]'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full transition-transform ${
                    isVolumeBoosterEnabled
                      ? 'translate-x-6 bg-[#09090B]'
                      : 'translate-x-1 bg-[#A1A1AA]'
                  }`}
                />
              </button>
            </div>

            {isVolumeBoosterEnabled && (
              <div className="pl-6 flex flex-wrap items-center gap-2">
                {[120, 150, 200].map((pct) => {
                  const selected = boostSettings.volumePct === pct;
                  return (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => handleSelectBoostPreset(pct)}
                      className={`min-h-[34px] rounded-lg border px-3 py-1 font-mono text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                          : 'border-[#27272A] bg-[#09090B] text-[#A1A1AA] hover:border-[#E5A93B]/60 hover:text-[#FAFAFA]'
                      }`}
                    >
                      {pct === 200 ? '200% MAX' : `${pct}%`}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 7. Language */}
          <div className="py-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="font-mono text-xs font-semibold tabular-nums text-[#E5A93B] pt-0.5">
                  7.
                </span>
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
                    <Globe className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                    <span>{t('settingsLanguageLabel')}</span>
                  </div>
                  <p className="text-xs text-[#A1A1AA] mt-0.5">
                    {t('settingsLanguageDesc')}
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs font-semibold text-[#E5A93B] whitespace-nowrap shrink-0">
                {LANGUAGES.find((l) => l.code === language)?.nativeName || 'English'}
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label={t('settingsLanguageLabel')}
              className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#09090B] p-1"
            >
              {LANGUAGES.map((lang) => {
                const active = language === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => onChangeLanguage(lang.code)}
                    className={`min-h-[36px] flex-1 rounded-md px-3 py-1.5 text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#E5A93B] text-[#09090B] font-semibold'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-[#18181B]'
                    }`}
                  >
                    {lang.nativeName}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 8. Clear Cache */}
          <div className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <span className="font-mono text-xs font-semibold tabular-nums text-[#E5A93B] pt-0.5">
                8.
              </span>
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
                  <Trash2 className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                  <span>{t('settingsClearCacheLabel')}</span>
                </div>
                <p className="text-xs text-[#A1A1AA] mt-0.5">
                  {t('settingsClearCacheDesc')}
                </p>
                <p className="text-[11px] font-mono tabular-nums text-[#71717A] mt-1">
                  {cacheStatusText}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={isClearingCache}
              onClick={() => void handleClearCacheClick()}
              className={`min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                justClearedCache
                  ? 'border-[#E5A93B] bg-[#E5A93B]/15 text-[#E5A93B]'
                  : 'border-[#27272A] bg-[#09090B] text-[#FAFAFA] hover:border-[#E5A93B] hover:text-[#E5A93B]'
              }`}
            >
              {justClearedCache ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {justClearedCache ? t('settingsCacheClearedBtn') : t('settingsClearCacheBtn')}
              </span>
            </button>
          </div>

          {/* 9. About Temple Cinema */}
          <div className="py-5">
            <div className="flex items-start gap-3">
              <span className="font-mono text-xs font-semibold tabular-nums text-[#E5A93B] pt-0.5">
                9.
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
                  <Info className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                  <span>{t('settingsAboutLabel')}</span>
                </div>

                <div className="mt-3 flex items-start gap-3.5">
                  <img
                    src="/app-icon-full.png"
                    alt="Temple Cinema"
                    className="h-12 w-12 rounded-xl object-cover border border-[#E5A93B]/35 shrink-0"
                  />
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-display font-bold tracking-wider text-[#E5A93B]">
                        TEMPLE CINEMA
                      </span>
                      <span aria-hidden="true" className="text-[#52525B]">
                        ·
                      </span>
                      <span className="font-mono text-[#A1A1AA]">
                        templesolosmovies.com
                      </span>
                      <span className="rounded bg-[#18181B] border border-[#27272A] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#E5A93B]">
                        {CURRENT_APP_VERSION}
                      </span>
                      <span className="font-mono text-[10px] text-[#71717A]">
                        ({CURRENT_APP_BUILD_ID})
                      </span>
                    </div>
                    <p className="text-xs text-[#A1A1AA] leading-relaxed">
                      {t('settingsAboutDesc')}
                    </p>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="button"
                        disabled={isCheckingUpdate}
                        onClick={() => {
                          if (isCheckingUpdate) return;
                          setIsCheckingUpdate(true);
                          void checkForAppUpdate({ forceReloadIfChanged: true })
                            .then(async (res) => {
                              if (res.status === 'offline') {
                                onNotify('You are offline. Reconnect to check for a newer app version.');
                                return;
                              }
                              if (res.status === 'updated') {
                                onNotify('New Temple Cinema update found! Reloading...');
                                return;
                              }
                              await forceRefreshToLatestVersion();
                            })
                            .finally(() => {
                              setIsCheckingUpdate(false);
                            });
                        }}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[#E5A93B]/40 bg-[#18181B] px-3.5 py-1.5 text-xs font-semibold text-[#E5A93B] hover:bg-[#E5A93B]/15 transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${isCheckingUpdate ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{isCheckingUpdate ? 'Updating...' : 'Update to Latest Version'}</span>
                      </button>
                      {!isInstalled && (
                        <button
                          type="button"
                          onClick={() => void install()}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#E5A93B] px-3.5 py-1.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] transition-colors cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{isIOS ? 'Install on iPhone / iPad' : 'Install App'}</span>
                        </button>
                      )}
                      <a
                        href={WHATSAPP_CHANNEL_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors"
                      >
                        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('joinWhatsappChannel')}</span>
                      </a>
                      <a
                        href={TELEGRAM_CHANNEL_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors"
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Join Telegram Channel</span>
                      </a>
                    </div>

                    {/* Launch, Firebase Rules, Live Production & Physical Device Check */}
                    <div className="mt-3 rounded-xl border border-[#E5A93B]/30 bg-[#09090B] p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FAFAFA]">
                          <ShieldCheck className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                          <span>Firebase Rules, Live Production &amp; Device Check</span>
                        </span>
                        <span className="font-mono text-[10px] text-emerald-400">100% READY</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setReadinessTab('firebase');
                            setReadinessOpen(true);
                          }}
                          className="min-h-[36px] rounded-lg border border-white/[0.1] bg-[#14141A] px-3 py-1.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] hover:text-[#F5C563] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Firebase Rules Sync
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReadinessTab('production');
                            setReadinessOpen(true);
                          }}
                          className="min-h-[36px] rounded-lg border border-white/[0.1] bg-[#14141A] px-3 py-1.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] hover:text-[#F5C563] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Live Production Check
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReadinessTab('device');
                            setReadinessOpen(true);
                          }}
                          className="min-h-[36px] rounded-lg border border-white/[0.1] bg-[#14141A] px-3 py-1.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] hover:text-[#F5C563] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Physical Device Check
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof window !== 'undefined') {
                              window.dispatchEvent(new CustomEvent('temple:open-call-debug'));
                            }
                            onClose();
                          }}
                          className="min-h-[36px] rounded-lg border border-[#E5A93B]/35 bg-[#14141A] px-3 py-1.5 text-xs font-semibold text-[#E5A93B] hover:border-[#E5A93B] hover:bg-[#E5A93B]/10 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Call &amp; Push Debug Logs
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-[#27272A] bg-[#09090B] px-6 py-3.5">
          <button
            type="button"
            onClick={() => {
              onResetDefaults();
              setLowDataPreference('auto');
              resetPowerModeSettings();
              onNotify(`${t('settingsTitle')}: ${t('settingsResetDefaults')}`);
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1AA] hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('settingsResetDefaults')}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-lg bg-[#E5A93B] px-5 py-2 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>

      <SystemReadinessModal
        isOpen={readinessOpen}
        initialTab={readinessTab}
        onClose={() => setReadinessOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}
