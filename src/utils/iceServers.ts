export const STANDARD_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
];

export function getClientConfiguredIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = STANDARD_STUN_SERVERS.map((entry) => ({ ...entry }));
  const rawTurnUrl = String(import.meta.env.VITE_TURN_URL || '').trim();
  const username = String(import.meta.env.VITE_TURN_USERNAME || '').trim();
  const credential = String(import.meta.env.VITE_TURN_CREDENTIAL || '').trim();

  if (rawTurnUrl) {
    const urls = rawTurnUrl
      .split(',')
      .map((u: string) => u.trim())
      .filter(Boolean);

    if (urls.length > 0) {
      servers.push({
        urls: urls.length === 1 ? urls[0] : urls,
        ...(username ? { username } : {}),
        ...(credential ? { credential } : {}),
      });
    }
  }

  return servers;
}

export function mergeIceServers(...lists: RTCIceServer[][]): RTCIceServer[] {
  const seen = new Set<string>();
  const merged: RTCIceServer[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (!item || !item.urls) continue;
      const key = `${Array.isArray(item.urls) ? item.urls.join(',') : item.urls}|${item.username || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  return merged.length > 0 ? merged : STANDARD_STUN_SERVERS.map((entry) => ({ ...entry }));
}
