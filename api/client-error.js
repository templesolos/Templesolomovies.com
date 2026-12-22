const ALLOWED_TYPES = new Set(['error', 'unhandledrejection', 'vital']);
const RATE_WINDOW_MS = 60_000;
const MAX_EVENTS_PER_IP = 30;
const ipBuckets = new Map();

function cleanText(raw, maxLen) {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, maxLen) : undefined;
}

function sanitizePayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';
  if (!ALLOWED_TYPES.has(type)) return null;
  const name = cleanText(raw.name, 80);
  if (!name) return null;
  const value =
    typeof raw.value === 'number' && Number.isFinite(raw.value) && raw.value >= 0
      ? Math.min(raw.value, 600_000)
      : undefined;
  const ts =
    typeof raw.ts === 'number' && Number.isFinite(raw.ts) && raw.ts > 0
      ? Math.round(raw.ts)
      : Date.now();
  const message = cleanText(raw.message, 300);
  const path = cleanText(raw.path, 200);
  return {
    type,
    name,
    ...(value !== undefined ? { value } : {}),
    ...(message ? { message } : {}),
    ...(path ? { path } : {}),
    ts,
  };
}

function checkRateLimit(ipKey) {
  const now = Date.now();
  const key = ipKey || 'unknown';
  const entry = ipBuckets.get(key);
  if (!entry || now >= entry.resetAt) {
    if (ipBuckets.size > 2000) ipBuckets.clear();
    ipBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= MAX_EVENTS_PER_IP) return false;
  entry.count += 1;
  return true;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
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

  if (!checkRateLimit(rawIp)) {
    res.status(429).json({ error: 'Rate limit exceeded' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      res.status(400).json({ error: 'Invalid JSON payload' });
      return;
    }
  }

  const sanitized = sanitizePayload(body);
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
