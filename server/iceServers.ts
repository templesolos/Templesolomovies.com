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

export function getIceServersFromEnv(): IceServerConfig[] {
  const turnUrl = String(process.env.TURN_URL || process.env.VITE_TURN_URL || '').trim();
  const turnUsername = String(process.env.TURN_USERNAME || process.env.VITE_TURN_USERNAME || '').trim();
  const turnCredential = String(
    process.env.TURN_CREDENTIAL || process.env.VITE_TURN_CREDENTIAL || ''
  ).trim();

  const servers: IceServerConfig[] = STANDARD_STUN_SERVERS.map((entry) => ({ ...entry }));

  if (turnUrl) {
    const parsedUrls = turnUrl
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);

    for (const urls of parsedUrls) {
      servers.push({
        urls,
        ...(turnUsername ? { username: turnUsername } : {}),
        ...(turnCredential ? { credential: turnCredential } : {}),
      });
    }
  }

  return servers;
}
