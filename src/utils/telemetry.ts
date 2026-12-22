export interface TelemetryEvent {
  type: 'error' | 'unhandledrejection' | 'vital';
  name: string;
  value?: number;
  message?: string;
  path?: string;
  ts: number;
}

const MAX_BUFFERED_EVENTS = 25;
let telemetryInitialized = false;
const bufferedEvents: TelemetryEvent[] = [];

function getTelemetryEndpoint(): string | null {
  try {
    const raw = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env
      ?.VITE_TELEMETRY_ENDPOINT;
    if (typeof raw === 'string' && /^https?:\/\//i.test(raw.trim())) {
      return raw.trim();
    }
  } catch {
    // Ignore env access errors in non-Vite test runtimes
  }
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    return '/api/client-error';
  }
  return null;
}

export function getRecordedTelemetryEvents(): TelemetryEvent[] {
  return [...bufferedEvents];
}

export function recordTelemetryEvent(event: TelemetryEvent): void {
  bufferedEvents.push(event);
  if (bufferedEvents.length > MAX_BUFFERED_EVENTS) {
    bufferedEvents.shift();
  }

  const endpoint = getTelemetryEndpoint();
  if (!endpoint || typeof window === 'undefined') return;

  try {
    const body = JSON.stringify(event);
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      navigator.sendBeacon(endpoint, blob);
    } else {
      void fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    // Telemetry must never break app execution
  }
}

export function initClientTelemetry(): void {
  if (telemetryInitialized || typeof window === 'undefined') return;
  telemetryInitialized = true;

  const currentPath = () => `${window.location.pathname}${window.location.search}`.slice(0, 200);

  window.addEventListener('error', (event) => {
    const msg = event.message || event.error?.message || 'Runtime error';
    if (!msg || msg.includes('ResizeObserver loop')) return;
    recordTelemetryEvent({
      type: 'error',
      name: event.error?.name || 'Error',
      message: String(msg).slice(0, 300),
      path: currentPath(),
      ts: Date.now(),
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : 'Promise rejected';
    recordTelemetryEvent({
      type: 'unhandledrejection',
      name: reason instanceof Error ? reason.name : 'UnhandledRejection',
      message: String(msg).slice(0, 300),
      path: currentPath(),
      ts: Date.now(),
    });
  });

  if (typeof PerformanceObserver === 'undefined') return;

  // Navigation timing (TTFB)
  try {
    const navEntries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    const nav = navEntries[0];
    if (nav && Number.isFinite(nav.responseStart) && nav.responseStart > 0) {
      recordTelemetryEvent({
        type: 'vital',
        name: 'TTFB',
        value: Math.round(nav.responseStart),
        path: currentPath(),
        ts: Date.now(),
      });
    }
  } catch {
    // Ignore unsupported navigation timing
  }

  // Largest Contentful Paint (LCP)
  try {
    let lastLcp = 0;
    const lcpObserver = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const latest = entries[entries.length - 1];
      if (latest && Number.isFinite(latest.startTime)) {
        lastLcp = Math.round(latest.startTime);
      }
    });
    lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden' && lastLcp > 0) {
          recordTelemetryEvent({
            type: 'vital',
            name: 'LCP',
            value: lastLcp,
            path: currentPath(),
            ts: Date.now(),
          });
          lcpObserver.disconnect();
        }
      },
      { once: true }
    );
  } catch {
    // Ignore unsupported LCP observer
  }

  // Cumulative Layout Shift (CLS)
  try {
    let clsScore = 0;
    const clsObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { hadRecentInput?: boolean; value?: number };
        if (!shift.hadRecentInput && typeof shift.value === 'number') {
          clsScore += shift.value;
        }
      }
    });
    clsObserver.observe({ type: 'layout-shift', buffered: true });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') {
          recordTelemetryEvent({
            type: 'vital',
            name: 'CLS',
            value: Number(clsScore.toFixed(4)),
            path: currentPath(),
            ts: Date.now(),
          });
          clsObserver.disconnect();
        }
      },
      { once: true }
    );
  } catch {
    // Ignore unsupported CLS observer
  }
}
