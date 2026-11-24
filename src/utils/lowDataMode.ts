import { useCallback, useEffect, useState } from 'react';

export type LowDataPreference = 'auto' | 'on' | 'off';

export const LOW_DATA_MODE_STORAGE_KEY = 'tsm_low_data_mode_v1';
export const LOW_DATA_MODE_EVENT = 'tsm-low-data-mode-change';

interface NetworkConnectionLike extends EventTarget {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
}

function getNavigatorConnection(): NetworkConnectionLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as Navigator & { connection?: NetworkConnectionLike }).connection;
}

export function loadLowDataPreference(): LowDataPreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(LOW_DATA_MODE_STORAGE_KEY);
    if (raw === 'on' || raw === 'off' || raw === 'auto') {
      return raw;
    }
  } catch {
    // Ignore storage read errors
  }
  return 'auto';
}

export function saveLowDataPreference(pref: LowDataPreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOW_DATA_MODE_STORAGE_KEY, pref);
  } catch {
    // Ignore storage quota errors
  }
  window.dispatchEvent(new CustomEvent<LowDataPreference>(LOW_DATA_MODE_EVENT, { detail: pref }));
}

export function isDeviceConnectionSlow(): boolean {
  const conn = getNavigatorConnection();
  if (!conn) return false;
  if (conn.saveData) return true;
  const eff = (conn.effectiveType || '').toLowerCase();
  if (eff === 'slow-2g' || eff === '2g' || eff === '3g') {
    return true;
  }
  if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.8) {
    return true;
  }
  if (typeof conn.rtt === 'number' && conn.rtt >= 450) {
    return true;
  }
  return false;
}

export function getConnectionSpeedLabel(): string {
  const conn = getNavigatorConnection();
  if (!conn) return 'Standard';
  if (conn.saveData) return 'Device Data Saver';
  const eff = (conn.effectiveType || '').toLowerCase();
  if (eff === 'slow-2g') return 'Slow 2G';
  if (eff === '2g') return '2G';
  if (eff === '3g') return '3G';
  if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.8) {
    return `${conn.downlink.toFixed(1)} Mbps (Slow)`;
  }
  if (eff === '4g') return '4G / Fast';
  return 'Standard';
}

export function isLowDataModeActive(pref: LowDataPreference = loadLowDataPreference()): boolean {
  if (pref === 'on') return true;
  if (pref === 'off') return false;
  return isDeviceConnectionSlow();
}

export function useLowDataMode() {
  const [preference, setPreferenceState] = useState<LowDataPreference>(() =>
    loadLowDataPreference()
  );
  const [isDeviceSlow, setIsDeviceSlow] = useState<boolean>(() => isDeviceConnectionSlow());
  const [connectionLabel, setConnectionLabel] = useState<string>(() => getConnectionSpeedLabel());

  useEffect(() => {
    const syncNetwork = () => {
      setIsDeviceSlow(isDeviceConnectionSlow());
      setConnectionLabel(getConnectionSpeedLabel());
    };
    const onPrefEvent = (e: Event) => {
      const detail = (e as CustomEvent<LowDataPreference>).detail;
      setPreferenceState(
        detail === 'on' || detail === 'off' || detail === 'auto'
          ? detail
          : loadLowDataPreference()
      );
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LOW_DATA_MODE_STORAGE_KEY) {
        setPreferenceState(loadLowDataPreference());
      }
    };

    const conn = getNavigatorConnection();
    window.addEventListener(LOW_DATA_MODE_EVENT, onPrefEvent);
    window.addEventListener('storage', onStorage);
    window.addEventListener('online', syncNetwork);
    conn?.addEventListener?.('change', syncNetwork);

    return () => {
      window.removeEventListener(LOW_DATA_MODE_EVENT, onPrefEvent);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('online', syncNetwork);
      conn?.removeEventListener?.('change', syncNetwork);
    };
  }, []);

  const setPreference = useCallback((next: LowDataPreference) => {
    setPreferenceState(next);
    saveLowDataPreference(next);
  }, []);

  const isLowDataActive = preference === 'on' || (preference === 'auto' && isDeviceSlow);

  return {
    preference,
    isDeviceSlow,
    isLowDataActive,
    connectionLabel,
    setPreference,
  };
}
