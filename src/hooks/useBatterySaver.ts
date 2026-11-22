import { useEffect, useState } from 'react';

interface BatteryManagerLike extends EventTarget {
  charging: boolean;
  level: number;
}

interface NavigatorWithBatteryAndConnection extends Navigator {
  getBattery?: () => Promise<BatteryManagerLike>;
  connection?: EventTarget & {
    saveData?: boolean;
  };
}

export interface BatterySaverState {
  isDeviceLowPower: boolean;
  batteryLevel: number | null;
  isCharging: boolean | null;
  isBackground: boolean;
  isThrottlingActive: boolean;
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
  const saveData = Boolean(nav.connection?.saveData);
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

  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [isCharging, setIsCharging] = useState<boolean | null>(null);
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
      setBatteryLevel(batteryRef.level);
      setIsCharging(batteryRef.charging);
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
        })
        .catch(() => {
          // Battery Status API unavailable on this browser
        });
    }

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

    const handleVisibility = () => {
      if (!active) return;
      setIsDocumentHidden(document.visibilityState !== 'visible');
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      if (batteryRef) {
        batteryRef.removeEventListener('levelchange', syncBattery);
        batteryRef.removeEventListener('chargingchange', syncBattery);
      }
      motionQuery?.removeEventListener?.('change', syncSystemHints);
      nav.connection?.removeEventListener?.('change', syncSystemHints);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const isLowBattery =
    batteryLevel !== null && isCharging === false && batteryLevel <= LOW_BATTERY_THRESHOLD;
  const isDeviceLowPower = isLowBattery || systemSaverHint;
  const isBackground = isDocumentHidden || !inLounge;
  const isThrottlingActive = enabled && isDeviceLowPower;

  return {
    isDeviceLowPower,
    batteryLevel,
    isCharging,
    isBackground,
    isThrottlingActive,
    wsRefreshIntervalMs: isThrottlingActive && isBackground ? BATTERY_SAVER_WS_REFRESH_MS : 0,
    httpPollIntervalMs: isThrottlingActive ? BATTERY_SAVER_HTTP_POLL_MS : NORMAL_HTTP_POLL_MS,
  };
}
