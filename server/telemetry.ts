export interface SanitizedTelemetryPayload {
  type: 'error' | 'unhandledrejection' | 'vital';
  name: string;
  value?: number;
  message?: string;
  path?: string;
  ts: number;
}

const ALLOWED_TYPES = new Set(['error', 'unhandledrejection', 'vital']);
const RATE_WINDOW_MS = 60_000;
const MAX_EVENTS_PER_IP_PER_WINDOW = 30;
const ipBuckets = new Map<string, { count: number; resetAt: number }>();

function cleanText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, maxLen);
}

export function sanitizeTelemetryPayload(
  raw: unknown
): SanitizedTelemetryPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const type = typeof record.type === 'string' ? record.type.trim() : '';
  if (!ALLOWED_TYPES.has(type)) return null;

  const name = cleanText(record.name, 80);
  if (!name) return null;

  const numericValue =
    typeof record.value === 'number' && Number.isFinite(record.value) && record.value >= 0
      ? Math.min(record.value, 600_000)
      : undefined;
  const ts =
    typeof record.ts === 'number' && Number.isFinite(record.ts) && record.ts > 0
      ? Math.round(record.ts)
      : Date.now();

  return {
    type: type as SanitizedTelemetryPayload['type'],
    name,
    ...(numericValue !== undefined ? { value: numericValue } : {}),
    ...(cleanText(record.message, 300) ? { message: cleanText(record.message, 300) } : {}),
    ...(cleanText(record.path, 200) ? { path: cleanText(record.path, 200) } : {}),
    ts,
  };
}

export function checkTelemetryRateLimit(ipKey: string, nowMs = Date.now()): boolean {
  const key = ipKey || 'unknown';
  const existing = ipBuckets.get(key);
  if (!existing || nowMs >= existing.resetAt) {
    if (ipBuckets.size > 2000) ipBuckets.clear();
    ipBuckets.set(key, { count: 1, resetAt: nowMs + RATE_WINDOW_MS });
    return true;
  }
  if (existing.count >= MAX_EVENTS_PER_IP_PER_WINDOW) {
    return false;
  }
  existing.count += 1;
  return true;
}

export function resetTelemetryRateLimitsForTest(): void {
  ipBuckets.clear();
}

export function handleClientTelemetryRequest(
  req: { method?: string; body?: unknown; headers?: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } },
  res: { status: (code: number) => { json: (body: unknown) => void; end?: () => void }; setHeader?: (k: string, v: string) => void }
): void {
  res.setHeader?.('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const forwarded = req.headers?.['x-forwarded-for'];
  const rawIp = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0]?.trim()
      : req.socket?.remoteAddress || 'unknown';

  if (!checkTelemetryRateLimit(rawIp || 'unknown')) {
    res.status(429).json({ error: 'Rate limit exceeded' });
    return;
  }

  let bodyObj: unknown = req.body;
  if (typeof bodyObj === 'string') {
    try {
      bodyObj = JSON.parse(bodyObj);
    } catch {
      res.status(400).json({ error: 'Invalid JSON payload' });
      return;
    }
  }

  const sanitized = sanitizeTelemetryPayload(bodyObj);
  if (!sanitized) {
    res.status(400).json({ error: 'Invalid telemetry payload' });
    return;
  }

  if (sanitized.type === 'vital') {
    console.info('[Telemetry Vital]', JSON.stringify(sanitized));
  } else {
    console.warn('[Telemetry Error]', JSON.stringify(sanitized));
  }
  res.status(202).json({ ok: true });
}
