export const STANDARD_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
];

const ICE_CACHE_TTL_MS = 4 * 60 * 1000;
let cachedResolvedTurnServers: RTCIceServer[] = [];
let cachedResolvedTurnAt = 0;

function isValidWebRtcIceUri(uri: string): boolean {
  const lower = uri.trim().toLowerCase();
  return lower.startsWith('stun:') || lower.startsWith('stuns:') || lower.startsWith('turn:') || lower.startsWith('turns:');
}

function isHttpEndpoint(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return lower.startsWith('https://') || lower.startsWith('http://');
}

export function normalizeIceServerList(raw: unknown): RTCIceServer[] {
  let candidateList: unknown[] = [];
  if (Array.isArray(raw)) {
    candidateList = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.iceServers)) {
      candidateList = obj.iceServers;
    } else if (obj.v && typeof obj.v === 'object' && Array.isArray((obj.v as Record<string, unknown>).iceServers)) {
      candidateList = (obj.v as Record<string, unknown>).iceServers as unknown[];
    } else if (obj.urls) {
      candidateList = [obj];
    }
  }

  const normalized: RTCIceServer[] = [];
  for (const item of candidateList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawUrls = rec.urls ?? rec.url;
    const urlList = (Array.isArray(rawUrls) ? rawUrls : typeof rawUrls === 'string' ? rawUrls.split(',') : [])
      .map((u) => (typeof u === 'string' ? u.trim() : ''))
      .filter((u) => u && isValidWebRtcIceUri(u));

    if (urlList.length === 0) continue;
    const username = typeof rec.username === 'string' && rec.username.trim() ? rec.username.trim() : undefined;
    const credential = typeof rec.credential === 'string' && rec.credential.trim() ? rec.credential.trim() : undefined;
    normalized.push({
      urls: urlList.length === 1 ? urlList[0] : urlList,
      ...(username ? { username } : {}),
      ...(credential ? { credential } : {}),
    });
  }
  return normalized;
}

function buildClientTurnApiEndpoint(): string | null {
  const env = (import.meta.env || {}) as Record<string, string | undefined>;
  const rawTurnApi = String(env.VITE_TURN_API || env.VITE_TURN_API_URL || '').trim();
  const rawTurnUrl = String(env.VITE_TURN_URL || '').trim();
  const apiKey = String(env.VITE_TURN_API_KEY || env.VITE_METERED_API_KEY || '').trim();
  const meteredDomain = String(env.VITE_METERED_DOMAIN || '').trim();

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

export function getClientConfiguredIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = STANDARD_STUN_SERVERS.map((entry) => ({ ...entry }));
  const env = (import.meta.env || {}) as Record<string, string | undefined>;
  const rawTurnUrl = String(env.VITE_TURN_URL || '').trim();
  const rawTurnApi = String(env.VITE_TURN_API || '').trim();
  const username = String(env.VITE_TURN_USERNAME || '').trim();
  const credential = String(env.VITE_TURN_CREDENTIAL || '').trim();

  const directSources = [rawTurnUrl, !isHttpEndpoint(rawTurnApi) ? rawTurnApi : ''].filter(Boolean);
  for (const src of directSources) {
    const urls = src
      .split(',')
      .map((u: string) => u.trim())
      .filter((u: string) => u && isValidWebRtcIceUri(u));

    if (urls.length > 0) {
      servers.push({
        urls: urls.length === 1 ? urls[0] : urls,
        ...(username ? { username } : {}),
        ...(credential ? { credential } : {}),
      });
    }
  }

  if (cachedResolvedTurnServers.length > 0 && Date.now() - cachedResolvedTurnAt < ICE_CACHE_TTL_MS) {
    return mergeIceServers(servers, cachedResolvedTurnServers);
  }

  return servers;
}

export async function resolveClientIceServers(): Promise<RTCIceServer[]> {
  const base = getClientConfiguredIceServers();
  if (cachedResolvedTurnServers.length > 0 && Date.now() - cachedResolvedTurnAt < ICE_CACHE_TTL_MS) {
    return mergeIceServers(base, cachedResolvedTurnServers);
  }

  const endpoint = buildClientTurnApiEndpoint();
  if (!endpoint) {
    return base;
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 4500);
  try {
    const resp = await fetch(endpoint, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!resp.ok) {
      return base;
    }
    const data = (await resp.json()) as unknown;
    const dynamicServers = normalizeIceServerList(data);
    if (dynamicServers.length > 0) {
      cachedResolvedTurnServers = dynamicServers;
      cachedResolvedTurnAt = Date.now();
      return mergeIceServers(base, dynamicServers);
    }
  } catch {
    // Fall back gracefully to configured STUN/static TURN servers
  } finally {
    window.clearTimeout(timeoutId);
  }

  return base;
}

export function mergeIceServers(...lists: RTCIceServer[][]): RTCIceServer[] {
  const seen = new Set<string>();
  const merged: RTCIceServer[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (!item || !item.urls) continue;
      const urlList = (Array.isArray(item.urls) ? item.urls : [item.urls])
        .map((u) => String(u).trim())
        .filter((u) => u && isValidWebRtcIceUri(u));
      if (urlList.length === 0) continue;
      const sanitizedItem: RTCIceServer = {
        ...item,
        urls: urlList.length === 1 ? urlList[0] : urlList,
      };
      const key = `${urlList.join(',')}|${sanitizedItem.username || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(sanitizedItem);
    }
  }
  return merged.length > 0 ? merged : STANDARD_STUN_SERVERS.map((entry) => ({ ...entry }));
}
