import { verifyFirebaseBearerUser } from './callNotifications.ts';

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export const STANDARD_STUN_SERVERS: IceServerConfig[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
];

export const ICE_CACHE_TTL_MS = 4 * 60 * 1000; // Cache Metered credentials for 4 minutes to protect quota

let cachedDynamicTurnServers: IceServerConfig[] = [];
let cachedDynamicTurnAt = 0;
let cachedEnvFingerprint = '';
let inFlightTurnFetch: Promise<IceServerConfig[]> | null = null;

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
    const urls = (
      Array.isArray(rawUrls)
        ? rawUrls
        : typeof rawUrls === 'string'
          ? rawUrls.split(',')
          : []
    )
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

function buildMeteredTurnCredentialsEndpoint(
  rawAppNameOrDomain: string,
  apiKey: string
): string | null {
  if (!rawAppNameOrDomain || !apiKey) return null;
  const cleaned = rawAppNameOrDomain
    .trim()
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .replace(/\.metered\.live$/i, '')
    .trim();
  // Restrict strictly to safe Metered app slug characters (blocks SSRF/host spoofing)
  if (!/^[a-zA-Z0-9-]{1,63}$/.test(cleaned)) {
    return null;
  }
  return `https://${cleaned}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`;
}

function resolveTurnApiEndpointFromEnv(): { url: string; fingerprint: string } | null {
  const meteredAppName = String(
    process.env.METERED_APP_NAME || process.env.METERED_DOMAIN || ''
  ).trim();
  const meteredApiKey = String(
    process.env.METERED_API_KEY || process.env.TURN_API_KEY || ''
  ).trim();

  if (meteredAppName && meteredApiKey) {
    const meteredUrl = buildMeteredTurnCredentialsEndpoint(meteredAppName, meteredApiKey);
    if (meteredUrl) {
      return {
        url: meteredUrl,
        fingerprint: `metered:${meteredAppName}`,
      };
    }
  }

  const rawTurnApi = String(process.env.TURN_API || process.env.TURN_API_URL || '').trim();
  const rawTurnUrl = String(process.env.TURN_URL || '').trim();

  if (rawTurnApi && isHttpEndpoint(rawTurnApi)) {
    const url =
      meteredApiKey && !rawTurnApi.includes('apiKey=')
        ? `${rawTurnApi}${rawTurnApi.includes('?') ? '&' : '?'}apiKey=${encodeURIComponent(meteredApiKey)}`
        : rawTurnApi;
    return { url, fingerprint: `custom:${rawTurnApi.split('?')[0]}` };
  }

  if (rawTurnUrl && isHttpEndpoint(rawTurnUrl)) {
    const url =
      meteredApiKey && !rawTurnUrl.includes('apiKey=')
        ? `${rawTurnUrl}${rawTurnUrl.includes('?') ? '&' : '?'}apiKey=${encodeURIComponent(meteredApiKey)}`
        : rawTurnUrl;
    return { url, fingerprint: `custom:${rawTurnUrl.split('?')[0]}` };
  }

  return null;
}

export function getIceServersFromEnv(): IceServerConfig[] {
  const turnUrl = String(process.env.TURN_URL || '').trim();
  const turnApiRaw = String(process.env.TURN_API || '').trim();
  const turnUsername = String(process.env.TURN_USERNAME || '').trim();
  const turnCredential = String(process.env.TURN_CREDENTIAL || '').trim();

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

  const endpoint = resolveTurnApiEndpointFromEnv();
  const envFingerprint = endpoint?.fingerprint || '';
  const cacheValid =
    cachedDynamicTurnServers.length > 0 &&
    cachedEnvFingerprint === envFingerprint &&
    Date.now() - cachedDynamicTurnAt < ICE_CACHE_TTL_MS;

  const cached = cacheValid ? cachedDynamicTurnServers : [];
  return mergeServerLists(STANDARD_STUN_SERVERS, staticTurn, cached);
}

export function resetIceServerCacheForTests(): void {
  cachedDynamicTurnServers = [];
  cachedDynamicTurnAt = 0;
  cachedEnvFingerprint = '';
  inFlightTurnFetch = null;
}

export async function resolveIceServersFromEnv(): Promise<IceServerConfig[]> {
  const base = getIceServersFromEnv();
  const endpoint = resolveTurnApiEndpointFromEnv();
  if (!endpoint) {
    return base;
  }

  const cacheValid =
    cachedDynamicTurnServers.length > 0 &&
    cachedEnvFingerprint === endpoint.fingerprint &&
    Date.now() - cachedDynamicTurnAt < ICE_CACHE_TTL_MS;

  if (cacheValid) {
    return mergeServerLists(base, cachedDynamicTurnServers);
  }

  if (!inFlightTurnFetch) {
    inFlightTurnFetch = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(endpoint.url, {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) {
          console.warn('[IceServers] Metered TURN endpoint returned HTTP', response.status);
          return base;
        }
        const payload = (await response.json()) as unknown;
        const dynamic = normalizeIceServerPayload(payload);
        if (dynamic.length > 0) {
          cachedDynamicTurnServers = dynamic;
          cachedDynamicTurnAt = Date.now();
          cachedEnvFingerprint = endpoint.fingerprint;
          return mergeServerLists(base, dynamic);
        }
      } catch (err) {
        // Log only sanitized error message (never log endpoint URL containing apiKey)
        console.warn(
          '[IceServers] Failed resolving Metered TURN credentials:',
          err instanceof Error ? err.message : 'unknown'
        );
      } finally {
        clearTimeout(timer);
        inFlightTurnFetch = null;
      }
      return base;
    })();
  }

  return inFlightTurnFetch;
}

export interface TurnCredentialsHandlerResult {
  status: number;
  body: Record<string, unknown>;
}

export async function handleTurnCredentialsRequest(params: {
  authHeader: string | undefined;
}): Promise<TurnCredentialsHandlerResult> {
  const verified = await verifyFirebaseBearerUser(params.authHeader);
  if (!verified?.uid) {
    return {
      status: 401,
      body: {
        error: 'Authentication required to fetch TURN credentials.',
        code: 'auth/unauthorized',
      },
    };
  }

  const iceServers = await resolveIceServersFromEnv();
  // Return strictly the sanitized iceServers array (never include API keys or secrets)
  return {
    status: 200,
    body: {
      iceServers,
    },
  };
}
