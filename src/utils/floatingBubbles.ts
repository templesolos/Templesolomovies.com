export const FLOATING_BUBBLES_STORAGE_KEY = 'tsm_floating_bubbles_v1';
export const FLOATING_BUBBLES_EVENT = 'tsm-floating-bubbles-change';

export interface FloatingBubblesConfig {
  enabled: boolean;
  edge: 'left' | 'right';
  yPct: number;
  collapsed: boolean;
}

const DEFAULT_CONFIG: FloatingBubblesConfig = {
  enabled: true,
  edge: 'right',
  yPct: 0.56,
  collapsed: false,
};

export function loadFloatingBubblesConfig(): FloatingBubblesConfig {
  if (typeof window === 'undefined') return DEFAULT_CONFIG;
  try {
    const raw = window.localStorage.getItem(FLOATING_BUBBLES_STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<FloatingBubblesConfig>;
    return {
      enabled: parsed.enabled !== false,
      edge: parsed.edge === 'left' ? 'left' : 'right',
      yPct:
        typeof parsed.yPct === 'number' && Number.isFinite(parsed.yPct)
          ? Math.max(0.12, Math.min(0.76, parsed.yPct))
          : DEFAULT_CONFIG.yPct,
      collapsed: Boolean(parsed.collapsed),
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function saveFloatingBubblesConfig(next: FloatingBubblesConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FLOATING_BUBBLES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  window.dispatchEvent(
    new CustomEvent<FloatingBubblesConfig>(FLOATING_BUBBLES_EVENT, { detail: next })
  );
}

export function setFloatingBubblesEnabled(enabled: boolean): void {
  const curr = loadFloatingBubblesConfig();
  saveFloatingBubblesConfig({ ...curr, enabled });
}
