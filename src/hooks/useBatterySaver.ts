import { useEffect, useRef, useState } from 'react';
import { isLowDataModeActive, LOW_DATA_MODE_EVENT } from '../utils/lowDataMode';
import { usePowerModeSettings, type PowerModeSettings } from '../utils/powerMode';

interface BatteryManagerLike extends EventTarget {
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
  level: number;
}

interface NavigatorWithBatteryAndConnection extends Navigator {
  getBattery?: () => Promise<BatteryManagerLike>;
  connection?: EventTarget & {
    saveData?: boolean;
  };
}

export interface BatterySaverState {
  apiSupported: boolean;
  isDeviceLowPower: boolean;
  batteryLevel: number | null;
  isCharging: boolean | null;
  chargingTimeSec: number | null;
  dischargingTimeSec: number | null;
  sessionDeltaPct: number | null;
  sessionDurationMin: number;
  isBackground: boolean;
  powerMode: PowerModeSettings;
  isPowerThrottleWanted: boolean;
  isThrottlingActive: boolean;
  isCarouselThrottled: boolean;
  isCapResolutionActive: boolean;
  wsRefreshIntervalMs: number;
  httpPollIntervalMs: number;
}

const LOW_BATTERY_THRESHOLD = 0.25;
export const NORMAL_HTTP_POLL_MS = 5000;
export const BATTERY_SAVER_WS_REFRESH_MS = 15000;
export const BATTERY_SAVER_HTTP_POLL_MS = 20000;

function readInitialLowPowerSignals(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as NavigatorWithBatteryAndConnection;
  const saveData = Boolean(nav.connection?.saveData) || isLowDataModeActive();
  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return saveData || reducedMotion;
}

export function useBatterySaver(options: {
  enabled: boolean;
  inLounge: boolean;
}): BatterySaverState {
  const { enabled, inLounge } = options;
  const { powerMode } = usePowerModeSettings();

  const [apiSupported, setApiSupported] = useState<boolean>(false);
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [isCharging, setIsCharging] = useState<boolean | null>(null);
  const [chargingTimeSec, setChargingTimeSec] = useState<number | null>(null);
  const [dischargingTimeSec, setDischargingTimeSec] = useState<number | null>(null);
  const [sessionDeltaPct, setSessionDeltaPct] = useState<number | null>(null);
  const [sessionDurationMin, setSessionDurationMin] = useState<number>(0);

  const sessionStartTimeRef = useRef<number>(Date.now());
  const sessionStartLevelRef = useRef<number | null>(null);

  const [systemSaverHint, setSystemSaverHint] = useState<boolean>(() =>
    readInitialLowPowerSignals()
  );
  const [isDocumentHidden, setIsDocumentHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState !== 'visible' : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let active = true;
    let batteryRef: BatteryManagerLike | null = null;

    const nav = window.navigator as NavigatorWithBatteryAndConnection;

    const syncBattery = () => {
      if (!active || !batteryRef) return;
      const lvl = typeof batteryRef.level === 'number' ? batteryRef.level : null;
      setApiSupported(true);
      setBatteryLevel(lvl);
      setIsCharging(Boolean(batteryRef.charging));
      setChargingTimeSec(
        typeof batteryRef.chargingTime === 'number' && Number.isFinite(batteryRef.chargingTime)
          ? batteryRef.chargingTime
          : null
      );
      setDischargingTimeSec(
        typeof batteryRef.dischargingTime === 'number' &&
          Number.isFinite(batteryRef.dischargingTime)
          ? batteryRef.dischargingTime
          : null
      );

      if (lvl !== null) {
        if (sessionStartLevelRef.current === null) {
          sessionStartLevelRef.current = lvl;
        }
        const delta = Math.round((lvl - sessionStartLevelRef.current) * 100);
        setSessionDeltaPct(delta);
      }
      setSessionDurationMin(
        Math.max(0, Math.floor((Date.now() - sessionStartTimeRef.current) / 60000))
      );
    };

    if (typeof nav.getBattery === 'function') {
      void nav
        .getBattery()
        .then((battery) => {
          if (!active) return;
          batteryRef = battery;
          syncBattery();
          battery.addEventListener('levelchange', syncBattery);
          battery.addEventListener('chargingchange', syncBattery);
          battery.addEventListener('chargingtimechange', syncBattery);
          battery.addEventListener('dischargingtimechange', syncBattery);
        })
        .catch(() => {
          if (active) setApiSupported(false);
        });
    }

    const sessionTimer = window.setInterval(() => {
      if (!active) return;
      setSessionDurationMin(
        Math.max(0, Math.floor((Date.now() - sessionStartTimeRef.current) / 60000))
      );
    }, 30000);

    const syncSystemHints = () => {
      if (!active) return;
      setSystemSaverHint(readInitialLowPowerSignals());
    };

    const motionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    motionQuery?.addEventListener?.('change', syncSystemHints);
    nav.connection?.addEventListener?.('change', syncSystemHints);
    window.addEventListener(LOW_DATA_MODE_EVENT, syncSystemHints);

    const handleVisibility = () => {
      if (!active) return;
      setIsDocumentHidden(document.visibilityState !== 'visible');
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      window.clearInterval(sessionTimer);
      if (batteryRef) {
        batteryRef.removeEventListener('levelchange', syncBattery);
        batteryRef.removeEventListener('chargingchange', syncBattery);
        batteryRef.removeEventListener('chargingtimechange', syncBattery);
        batteryRef.removeEventListener('dischargingtimechange', syncBattery);
      }
      motionQuery?.removeEventListener?.('change', syncSystemHints);
      nav.connection?.removeEventListener?.('change', syncSystemHints);
      window.removeEventListener(LOW_DATA_MODE_EVENT, syncSystemHints);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const isLowBattery =
    batteryLevel !== null && isCharging === false && batteryLevel <= LOW_BATTERY_THRESHOLD;
  const isDeviceLowPower = isLowBattery || systemSaverHint;
  const isBackground = isDocumentHidden || !inLounge;

  const isPowerThrottleWanted =
    powerMode.profile === 'eco'
      ? true
      : powerMode.profile === 'performance'
        ? false
        : enabled && isDeviceLowPower;

  const isThrottlingActive = isPowerThrottleWanted && powerMode.throttleChatSync;
  const isCarouselThrottled = isPowerThrottleWanted && powerMode.pauseBackgroundCarousel;
  const isCapResolutionActive = isPowerThrottleWanted && powerMode.capResolutionOnBattery;

  return {
    apiSupported,
    isDeviceLowPower,
    batteryLevel,
    isCharging,
    chargingTimeSec,
    dischargingTimeSec,
    sessionDeltaPct,
    sessionDurationMin,
    isBackground,
    powerMode,
    isPowerThrottleWanted,
    isThrottlingActive,
    isCarouselThrottled,
    isCapResolutionActive,
    wsRefreshIntervalMs: isThrottlingActive && isBackground ? BATTERY_SAVER_WS_REFRESH_MS : 0,
    httpPollIntervalMs: isThrottlingActive ? BATTERY_SAVER_HTTP_POLL_MS : NORMAL_HTTP_POLL_MS,
  };
}
