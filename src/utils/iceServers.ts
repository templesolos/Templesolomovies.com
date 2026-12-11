export const STANDARD_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
];

export const CLIENT_ICE_CACHE_TTL_MS = 4 * 60 * 1000;
const MAX_ICE_LOGS = 60;

export type WebRtcIceConnectionMode = 'unknown' | 'direct' | 'turn';

export interface WebRtcIceLogEntry {
  id: string;
  ts: number;
  step: string;
  detail: string;
  level: 'info' | 'warn' | 'error';
}

export interface WebRtcIceDiagnosticsSnapshot {
  iceServerSource: 'unfetched' | 'turn-credentials' | 'stun-fallback' | 'cache';
  turnServerCount: number;
  stunServerCount: number;
  iceConnectionState: string;
  connectionType: WebRtcIceConnectionMode;
  localCandidateType: string | null;
  remoteCandidateType: string | null;
  relayProtocol: string | null;
  activePeerLabel: string | null;
  lastError: string | null;
  logs: WebRtcIceLogEntry[];
  updatedAt: number;
}

let cachedIceServers: RTCIceServer[] = [];
let cachedIceAt = 0;
let inFlightTurnFetch: Promise<RTCIceServer[]> | null = null;

const iceDiagnosticsListeners = new Set<(snap: WebRtcIceDiagnosticsSnapshot) => void>();

let iceDiagnosticsState: WebRtcIceDiagnosticsSnapshot = {
  iceServerSource: 'unfetched',
  turnServerCount: 0,
  stunServerCount: STANDARD_STUN_SERVERS.length,
  iceConnectionState: 'idle',
  connectionType: 'unknown',
  localCandidateType: null,
  remoteCandidateType: null,
  relayProtocol: null,
  activePeerLabel: null,
  lastError: null,
  logs: [],
  updatedAt: Date.now(),
};

function emitIceDiagnostics(): void {
  const snapshot: WebRtcIceDiagnosticsSnapshot = {
    ...iceDiagnosticsState,
    logs: [...iceDiagnosticsState.logs],
  };
  iceDiagnosticsListeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {
      // Ignore subscriber error
    }
  });
}

function appendIceLog(
  step: string,
  detail: string,
  level: 'info' | 'warn' | 'error' = 'info'
): void {
  const entry: WebRtcIceLogEntry = {
    id: `ice_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ts: Date.now(),
    step,
    detail,
    level,
  };
  iceDiagnosticsState = {
    ...iceDiagnosticsState,
    logs: [entry, ...iceDiagnosticsState.logs].slice(0, MAX_ICE_LOGS),
    updatedAt: Date.now(),
  };
  if (level === 'error') {
    console.warn(`[WebRTC ICE] [${step}] ${detail}`);
  } else {
    console.log(`[WebRTC ICE] [${step}] ${detail}`);
  }
  emitIceDiagnostics();
}

function updateIceDiagnostics(patch: Partial<WebRtcIceDiagnosticsSnapshot>): void {
  iceDiagnosticsState = {
    ...iceDiagnosticsState,
    ...patch,
    updatedAt: Date.now(),
  };
  emitIceDiagnostics();
}

export function getWebRtcIceDiagnosticsSnapshot(): WebRtcIceDiagnosticsSnapshot {
  return {
    ...iceDiagnosticsState,
    logs: [...iceDiagnosticsState.logs],
  };
}

export function subscribeWebRtcIceDiagnostics(
  listener: (snap: WebRtcIceDiagnosticsSnapshot) => void
): () => void {
  iceDiagnosticsListeners.add(listener);
  listener(getWebRtcIceDiagnosticsSnapshot());
  return () => {
    iceDiagnosticsListeners.delete(listener);
  };
}

export function clearWebRtcIceLogs(): void {
  iceDiagnosticsState = {
    ...iceDiagnosticsState,
    logs: [],
    lastError: null,
    updatedAt: Date.now(),
  };
  emitIceDiagnostics();
}

export function resetClientIceCacheForTests(): void {
  cachedIceServers = [];
  cachedIceAt = 0;
  inFlightTurnFetch = null;
}

function isValidWebRtcIceUri(uri: string): boolean {
  const lower = uri.trim().toLowerCase();
  return (
    lower.startsWith('stun:') ||
    lower.startsWith('stuns:') ||
    lower.startsWith('turn:') ||
    lower.startsWith('turns:')
  );
}

function countIceKinds(servers: RTCIceServer[]): { turnCount: number; stunCount: number } {
  let turnCount = 0;
  let stunCount = 0;
  for (const s of servers) {
    const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
    const hasTurn = urls.some((u) => /^turns?:/i.test(String(u).trim()));
    const hasStun = urls.some((u) => /^stuns?:/i.test(String(u).trim()));
    if (hasTurn) turnCount += 1;
    else if (hasStun) stunCount += 1;
  }
  return { turnCount, stunCount };
}

export function normalizeIceServerList(raw: unknown): RTCIceServer[] {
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

  const normalized: RTCIceServer[] = [];
  for (const item of candidateList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawUrls = rec.urls ?? rec.url;
    const urlList = (
      Array.isArray(rawUrls)
        ? rawUrls
        : typeof rawUrls === 'string'
          ? rawUrls.split(',')
          : []
    )
      .map((u) => (typeof u === 'string' ? u.trim() : ''))
      .filter((u) => u && isValidWebRtcIceUri(u));

    if (urlList.length === 0) continue;
    const username =
      typeof rec.username === 'string' && rec.username.trim() ? rec.username.trim() : undefined;
    const credential =
      typeof rec.credential === 'string' && rec.credential.trim() ? rec.credential.trim() : undefined;
    normalized.push({
      urls: urlList.length === 1 ? urlList[0] : urlList,
      ...(username ? { username } : {}),
      ...(credential ? { credential } : {}),
    });
  }
  return normalized;
}

export function getClientConfiguredIceServers(): RTCIceServer[] {
  if (cachedIceServers.length > 0 && Date.now() - cachedIceAt < CLIENT_ICE_CACHE_TTL_MS) {
    return mergeIceServers(STANDARD_STUN_SERVERS, cachedIceServers);
  }
  return STANDARD_STUN_SERVERS.map((entry) => ({ ...entry }));
}

function resolveDefaultTurnCredentialsUrl(): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const rawBase = String(env?.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  return rawBase ? `${rawBase}/api/turn-credentials` : '/api/turn-credentials';
}

export async function resolveClientIceServers(options?: {
  getIdToken?: () => Promise<string | null>;
  endpointUrl?: string;
  forceRefresh?: boolean;
}): Promise<RTCIceServer[]> {
  const fallback = STANDARD_STUN_SERVERS.map((entry) => ({ ...entry }));

  if (
    !options?.forceRefresh &&
    cachedIceServers.length > 0 &&
    Date.now() - cachedIceAt < CLIENT_ICE_CACHE_TTL_MS
  ) {
    const counts = countIceKinds(cachedIceServers);
    updateIceDiagnostics({
      iceServerSource: 'cache',
      turnServerCount: counts.turnCount,
      stunServerCount: counts.stunCount,
    });
    return mergeIceServers(fallback, cachedIceServers);
  }

  if (inFlightTurnFetch && !options?.forceRefresh) {
    return inFlightTurnFetch;
  }

  const runFetch = async (): Promise<RTCIceServer[]> => {
    const endpoint = options?.endpointUrl || resolveDefaultTurnCredentialsUrl();
    const token = options?.getIdToken ? await options.getIdToken().catch(() => null) : null;

    if (!token) {
      updateIceDiagnostics({
        iceServerSource: 'stun-fallback',
        turnServerCount: 0,
        stunServerCount: fallback.length,
        lastError: 'Not signed in — using public STUN servers only',
      });
      appendIceLog('ice-fallback', 'User not signed in; using public STUN servers only.', 'warn');
      return fallback;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId =
      controller && typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), 5000)
        : null;

    try {
      const resp = await fetch(endpoint, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      });

      if (!resp.ok) {
        const msg = `/api/turn-credentials returned HTTP ${resp.status}; falling back to STUN`;
        updateIceDiagnostics({
          iceServerSource: 'stun-fallback',
          turnServerCount: 0,
          stunServerCount: fallback.length,
          lastError: msg,
        });
        appendIceLog('ice-fallback', msg, 'warn');
        return fallback;
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        const msg = 'TURN route returned non-JSON; falling back to STUN';
        updateIceDiagnostics({
          iceServerSource: 'stun-fallback',
          turnServerCount: 0,
          stunServerCount: fallback.length,
          lastError: msg,
        });
        appendIceLog('ice-fallback', msg, 'warn');
        return fallback;
      }

      const data = (await resp.json()) as unknown;
      const resolved = normalizeIceServerList(data);
      if (resolved.length === 0) {
        const msg = 'Empty ICE servers response; falling back to STUN';
        updateIceDiagnostics({
          iceServerSource: 'stun-fallback',
          turnServerCount: 0,
          stunServerCount: fallback.length,
          lastError: msg,
        });
        appendIceLog('ice-fallback', msg, 'warn');
        return fallback;
      }

      const merged = mergeIceServers(fallback, resolved);
      const counts = countIceKinds(merged);
      cachedIceServers = merged;
      cachedIceAt = Date.now();
      updateIceDiagnostics({
        iceServerSource: counts.turnCount > 0 ? 'turn-credentials' : 'stun-fallback',
        turnServerCount: counts.turnCount,
        stunServerCount: counts.stunCount,
        lastError:
          counts.turnCount > 0 ? null : 'TURN credentials unavailable; connected using STUN servers',
      });
      appendIceLog(
        'ice-fetch-ok',
        `Loaded ${counts.turnCount} TURN + ${counts.stunCount} STUN servers from /api/turn-credentials`,
        counts.turnCount > 0 ? 'info' : 'warn'
      );
      return merged;
    } catch (err) {
      const msg =
        err instanceof Error ? `TURN fetch failed (${err.message}); using public STUN` : 'TURN fetch failed; using public STUN';
      updateIceDiagnostics({
        iceServerSource: 'stun-fallback',
        turnServerCount: 0,
        stunServerCount: fallback.length,
        lastError: msg,
      });
      appendIceLog('ice-fallback', msg, 'warn');
      return fallback;
    } finally {
      if (timeoutId !== null && typeof window !== 'undefined') {
        window.clearTimeout(timeoutId);
      }
      inFlightTurnFetch = null;
    }
  };

  inFlightTurnFetch = runFetch();
  return inFlightTurnFetch;
}

async function inspectActiveIceCandidateRoute(
  pc: RTCPeerConnection,
  peerLabel: string
): Promise<void> {
  if (typeof pc.getStats !== 'function') return;
  try {
    const stats = await pc.getStats();
    let selectedPair: Record<string, unknown> | null = null;

    stats.forEach((report) => {
      const rec = report as unknown as Record<string, unknown>;
      if (rec.type === 'transport' && typeof rec.selectedCandidatePairId === 'string') {
        const pair = stats.get(rec.selectedCandidatePairId) as Record<string, unknown> | undefined;
        if (pair) selectedPair = pair;
      }
    });

    if (!selectedPair) {
      stats.forEach((report) => {
        const rec = report as unknown as Record<string, unknown>;
        if (rec.type === 'candidate-pair' && (rec.nominated || rec.state === 'succeeded')) {
          if (!selectedPair) selectedPair = rec;
        }
      });
    }

    if (!selectedPair) return;

    const localId = String((selectedPair as Record<string, unknown>).localCandidateId || '');
    const remoteId = String((selectedPair as Record<string, unknown>).remoteCandidateId || '');
    const localCand = localId
      ? (stats.get(localId) as unknown as Record<string, unknown> | undefined)
      : undefined;
    const remoteCand = remoteId
      ? (stats.get(remoteId) as unknown as Record<string, unknown> | undefined)
      : undefined;

    const localType = typeof localCand?.candidateType === 'string' ? localCand.candidateType : null;
    const remoteType =
      typeof remoteCand?.candidateType === 'string' ? remoteCand.candidateType : null;
    const relayProtocol =
      typeof localCand?.relayProtocol === 'string'
        ? localCand.relayProtocol
        : typeof localCand?.protocol === 'string'
          ? localCand.protocol
          : null;

    const isTurnRelay = localType === 'relay' || remoteType === 'relay';
    const connectionType: WebRtcIceConnectionMode = isTurnRelay
      ? 'turn'
      : localType || remoteType
        ? 'direct'
        : 'unknown';

    updateIceDiagnostics({
      activePeerLabel: peerLabel,
      connectionType,
      localCandidateType: localType,
      remoteCandidateType: remoteType,
      relayProtocol,
    });

    appendIceLog(
      'ice-route',
      isTurnRelay
        ? `${peerLabel}: Using TURN relay (${localType || '?'} -> ${remoteType || '?'}${relayProtocol ? `, ${relayProtocol}` : ''})`
        : `${peerLabel}: Direct P2P (${localType || '?'} -> ${remoteType || '?'})`,
      'info'
    );
  } catch {
    // Ignore browser getStats restrictions
  }
}

export function attachWebRtcIceDiagnostics(pc: RTCPeerConnection, peerLabel: string): void {
  updateIceDiagnostics({
    activePeerLabel: peerLabel,
    iceConnectionState: pc.iceConnectionState || 'new',
    connectionType: 'unknown',
    localCandidateType: null,
    remoteCandidateType: null,
    relayProtocol: null,
  });
  appendIceLog('ice-init', `${peerLabel}: PeerConnection created (state=${pc.iceConnectionState})`);

  const onIceStateChange = () => {
    const state = pc.iceConnectionState;
    updateIceDiagnostics({
      activePeerLabel: peerLabel,
      iceConnectionState: state,
    });
    const level = state === 'failed' ? 'error' : state === 'disconnected' ? 'warn' : 'info';
    appendIceLog('ice-state', `${peerLabel}: iceConnectionState -> ${state}`, level);

    if (state === 'connected' || state === 'completed') {
      void inspectActiveIceCandidateRoute(pc, peerLabel);
    } else if (state === 'failed') {
      updateIceDiagnostics({
        lastError: `${peerLabel}: ICE connection failed`,
      });
    } else if (state === 'closed') {
      pc.removeEventListener('iceconnectionstatechange', onIceStateChange);
      pc.removeEventListener('connectionstatechange', onConnectionStateChange);
    }
  };

  const onConnectionStateChange = () => {
    const connState = pc.connectionState;
    appendIceLog(
      'peer-state',
      `${peerLabel}: connectionState -> ${connState}`,
      connState === 'failed' ? 'error' : 'info'
    );
    if (connState === 'connected') {
      void inspectActiveIceCandidateRoute(pc, peerLabel);
    } else if (connState === 'closed') {
      pc.removeEventListener('iceconnectionstatechange', onIceStateChange);
      pc.removeEventListener('connectionstatechange', onConnectionStateChange);
    }
  };

  pc.addEventListener('iceconnectionstatechange', onIceStateChange);
  pc.addEventListener('connectionstatechange', onConnectionStateChange);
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
