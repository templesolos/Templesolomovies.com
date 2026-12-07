export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const STANDARD_STUN_SERVERS: IceServerConfig[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
];

const ICE_CACHE_TTL_MS = 4 * 60 * 1000;
let cachedDynamicTurnServers: IceServerConfig[] = [];
let cachedDynamicTurnAt = 0;

function isValidIceUri(uri: string): boolean {
  const lower = uri.trim().toLowerCase();
  return (
    lower.startsWith('stun:') ||
    lower.startsWith('stuns:') ||
    lower.startsWith('turn:') ||
    lower.startsWith('turns:')
  );
}

function isHttpEndpoint(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return lower.startsWith('https://') || lower.startsWith('http://');
}

export function normalizeIceServerPayload(raw: unknown): IceServerConfig[] {
  let candidateList: unknown[] = [];
  if (Array.isArray(raw)) {
    candidateList = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.iceServers)) {
      candidateList = obj.iceServers;
    } else if (
      obj.v &&
      typeof obj.v === 'object' &&
      Array.isArray((obj.v as Record<string, unknown>).iceServers)
    ) {
      candidateList = (obj.v as Record<string, unknown>).iceServers as unknown[];
    } else if (obj.urls || obj.url) {
      candidateList = [obj];
    }
  }

  const normalized: IceServerConfig[] = [];
  for (const item of candidateList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawUrls = rec.urls ?? rec.url;
    const urls = (Array.isArray(rawUrls) ? rawUrls : typeof rawUrls === 'string' ? rawUrls.split(',') : [])
      .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
      .filter((entry) => entry && isValidIceUri(entry));
    if (urls.length === 0) continue;
    const username =
      typeof rec.username === 'string' && rec.username.trim() ? rec.username.trim() : undefined;
    const credential =
      typeof rec.credential === 'string' && rec.credential.trim() ? rec.credential.trim() : undefined;
    normalized.push({
      urls: urls.length === 1 ? urls[0] : urls,
      ...(username ? { username } : {}),
      ...(credential ? { credential } : {}),
    });
  }
  return normalized;
}

function mergeServerLists(...lists: IceServerConfig[][]): IceServerConfig[] {
  const seen = new Set<string>();
  const merged: IceServerConfig[] = [];
  for (const list of lists) {
    for (const item of list) {
      const urls = (Array.isArray(item.urls) ? item.urls : [item.urls])
        .map((u) => String(u).trim())
        .filter((u) => u && isValidIceUri(u));
      if (urls.length === 0) continue;
      const key = `${urls.join(',')}|${item.username || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({
        urls: urls.length === 1 ? urls[0] : urls,
        ...(item.username ? { username: item.username } : {}),
        ...(item.credential ? { credential: item.credential } : {}),
      });
    }
  }
  return merged.length > 0 ? merged : STANDARD_STUN_SERVERS.map((entry) => ({ ...entry }));
}

function resolveTurnApiEndpointFromEnv(): string | null {
  const rawTurnApi = String(
    process.env.TURN_API ||
      process.env.TURN_API_URL ||
      process.env.VITE_TURN_API ||
      process.env.VITE_TURN_API_URL ||
      ''
  ).trim();
  const rawTurnUrl = String(process.env.TURN_URL || process.env.VITE_TURN_URL || '').trim();
  const apiKey = String(
    process.env.TURN_API_KEY ||
      process.env.VITE_TURN_API_KEY ||
      process.env.METERED_API_KEY ||
      process.env.VITE_METERED_API_KEY ||
      ''
  ).trim();
  const meteredDomain = String(
    process.env.METERED_DOMAIN || process.env.VITE_METERED_DOMAIN || ''
  ).trim();

  if (rawTurnApi && isHttpEndpoint(rawTurnApi)) {
    if (apiKey && !rawTurnApi.includes('apiKey=')) {
      const sep = rawTurnApi.includes('?') ? '&' : '?';
      return `${rawTurnApi}${sep}apiKey=${encodeURIComponent(apiKey)}`;
    }
    return rawTurnApi;
  }

  if (rawTurnUrl && isHttpEndpoint(rawTurnUrl)) {
    if (apiKey && !rawTurnUrl.includes('apiKey=')) {
      const sep = rawTurnUrl.includes('?') ? '&' : '?';
      return `${rawTurnUrl}${sep}apiKey=${encodeURIComponent(apiKey)}`;
    }
    return rawTurnUrl;
  }

  if (meteredDomain && apiKey) {
    const cleanDomain = meteredDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    return `https://${cleanDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`;
  }

  return null;
}

export function getIceServersFromEnv(): IceServerConfig[] {
  const turnUrl = String(process.env.TURN_URL || process.env.VITE_TURN_URL || '').trim();
  const turnApiRaw = String(process.env.TURN_API || process.env.VITE_TURN_API || '').trim();
  const turnUsername = String(
    process.env.TURN_USERNAME || process.env.VITE_TURN_USERNAME || ''
  ).trim();
  const turnCredential = String(
    process.env.TURN_CREDENTIAL || process.env.VITE_TURN_CREDENTIAL || ''
  ).trim();

  const staticTurn: IceServerConfig[] = [];
  const rawSources = [turnUrl, !isHttpEndpoint(turnApiRaw) ? turnApiRaw : ''].filter(Boolean);
  for (const src of rawSources) {
    const parsedUrls = src
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry && isValidIceUri(entry));
    for (const urls of parsedUrls) {
      staticTurn.push({
        urls,
        ...(turnUsername ? { username: turnUsername } : {}),
        ...(turnCredential ? { credential: turnCredential } : {}),
      });
    }
  }

  const cached =
    cachedDynamicTurnServers.length > 0 && Date.now() - cachedDynamicTurnAt < ICE_CACHE_TTL_MS
      ? cachedDynamicTurnServers
      : [];

  return mergeServerLists(STANDARD_STUN_SERVERS, staticTurn, cached);
}

export async function resolveIceServersFromEnv(): Promise<IceServerConfig[]> {
  const base = getIceServersFromEnv();
  if (cachedDynamicTurnServers.length > 0 && Date.now() - cachedDynamicTurnAt < ICE_CACHE_TTL_MS) {
    return mergeServerLists(base, cachedDynamicTurnServers);
  }

  const endpoint = resolveTurnApiEndpointFromEnv();
  if (!endpoint) {
    return base;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) {
      console.warn('[IceServers] TURN API endpoint returned HTTP', response.status);
      return base;
    }
    const payload = (await response.json()) as unknown;
    const dynamic = normalizeIceServerPayload(payload);
    if (dynamic.length > 0) {
      cachedDynamicTurnServers = dynamic;
      cachedDynamicTurnAt = Date.now();
      return mergeServerLists(base, dynamic);
    }
  } catch (err) {
    console.warn(
      '[IceServers] Failed resolving TURN_API / VITE_TURN_API:',
      err instanceof Error ? err.message : 'unknown'
    );
  } finally {
    clearTimeout(timer);
  }

  return base;
}
