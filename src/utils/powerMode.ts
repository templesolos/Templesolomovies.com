import { useCallback, useEffect, useState } from 'react';

export type PowerProfile = 'auto' | 'eco' | 'performance';

export interface PowerModeSettings {
  profile: PowerProfile;
  throttleChatSync: boolean;
  pauseBackgroundCarousel: boolean;
  capResolutionOnBattery: boolean;
}

export const POWER_MODE_STORAGE_KEY = 'tsm_power_mode_v1';
export const POWER_MODE_EVENT = 'tsm-power-mode-change';

export const DEFAULT_POWER_MODE_SETTINGS: PowerModeSettings = {
  profile: 'auto',
  throttleChatSync: true,
  pauseBackgroundCarousel: true,
  capResolutionOnBattery: true,
};

function normalizePowerModeSettings(raw: unknown): PowerModeSettings {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_POWER_MODE_SETTINGS;
  }
  const obj = raw as Partial<PowerModeSettings>;
  const profile: PowerProfile =
    obj.profile === 'eco' || obj.profile === 'performance' || obj.profile === 'auto'
      ? obj.profile
      : DEFAULT_POWER_MODE_SETTINGS.profile;

  return {
    profile,
    throttleChatSync:
      typeof obj.throttleChatSync === 'boolean'
        ? obj.throttleChatSync
        : DEFAULT_POWER_MODE_SETTINGS.throttleChatSync,
    pauseBackgroundCarousel:
      typeof obj.pauseBackgroundCarousel === 'boolean'
        ? obj.pauseBackgroundCarousel
        : DEFAULT_POWER_MODE_SETTINGS.pauseBackgroundCarousel,
    capResolutionOnBattery:
      typeof obj.capResolutionOnBattery === 'boolean'
        ? obj.capResolutionOnBattery
        : DEFAULT_POWER_MODE_SETTINGS.capResolutionOnBattery,
  };
}

export function loadPowerModeSettings(): PowerModeSettings {
  if (typeof window === 'undefined') return DEFAULT_POWER_MODE_SETTINGS;
  try {
    const raw = window.localStorage.getItem(POWER_MODE_STORAGE_KEY);
    if (!raw) return DEFAULT_POWER_MODE_SETTINGS;
    return normalizePowerModeSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_POWER_MODE_SETTINGS;
  }
}

export function savePowerModeSettings(next: PowerModeSettings): void {
  const normalized = normalizePowerModeSettings(next);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(POWER_MODE_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota errors
  }
  window.dispatchEvent(
    new CustomEvent<PowerModeSettings>(POWER_MODE_EVENT, { detail: normalized })
  );
}

export function resetPowerModeSettings(): PowerModeSettings {
  savePowerModeSettings(DEFAULT_POWER_MODE_SETTINGS);
  return DEFAULT_POWER_MODE_SETTINGS;
}

export function usePowerModeSettings() {
  const [powerMode, setPowerModeState] = useState<PowerModeSettings>(() =>
    loadPowerModeSettings()
  );

  useEffect(() => {
    const onPowerEvent = (e: Event) => {
      const detail = (e as CustomEvent<PowerModeSettings>).detail;
      setPowerModeState(
        detail ? normalizePowerModeSettings(detail) : loadPowerModeSettings()
      );
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === POWER_MODE_STORAGE_KEY) {
        setPowerModeState(loadPowerModeSettings());
      }
    };

    window.addEventListener(POWER_MODE_EVENT, onPowerEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(POWER_MODE_EVENT, onPowerEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updatePowerMode = useCallback((patch: Partial<PowerModeSettings>) => {
    setPowerModeState((prev) => {
      const next = normalizePowerModeSettings({ ...prev, ...patch });
      savePowerModeSettings(next);
      return next;
    });
  }, []);

  return {
    powerMode,
    updatePowerMode,
  };
}

export function formatBatteryDuration(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  const totalMinutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours <= 0) {
    return `${mins}m`;
  }
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}
