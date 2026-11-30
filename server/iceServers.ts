export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const FALLBACK_ICE_SERVERS: IceServerConfig[] = [
  { urls: 'stun:stun.relay.metered.ca:80' },
  { urls: 'stun:stun.l.google.com:19302' },
  {
    urls: 'turn:global.relay.metered.ca:80',
    username: '951d9ab5d15537c67abd91ac',
    credential: '64anxuQmcjONkP/n',
  },
  {
    urls: 'turn:global.relay.metered.ca:80?transport=tcp',
    username: '951d9ab5d15537c67abd91ac',
    credential: '64anxuQmcjONkP/n',
  },
  {
    urls: 'turn:global.relay.metered.ca:443',
    username: '951d9ab5d15537c67abd91ac',
    credential: '64anxuQmcjONkP/n',
  },
  {
    urls: 'turns:global.relay.metered.ca:443?transport=tcp',
    username: '951d9ab5d15537c67abd91ac',
    credential: '64anxuQmcjONkP/n',
  },
];

export function getIceServersFromEnv(): IceServerConfig[] {
  const turnUrl = String(process.env.TURN_URL || '').trim();
  const turnUsername = String(process.env.TURN_USERNAME || '').trim();
  const turnCredential = String(process.env.TURN_CREDENTIAL || '').trim();

  if (turnUrl && turnUsername && turnCredential) {
    const parsedUrls = turnUrl
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);

    if (parsedUrls.length > 0) {
      return [
        { urls: 'stun:stun.relay.metered.ca:80' },
        { urls: 'stun:stun.l.google.com:19302' },
        ...parsedUrls.map((urls) => ({
          urls,
          username: turnUsername,
          credential: turnCredential,
        })),
      ];
    }
  }

  return FALLBACK_ICE_SERVERS.map((entry) => ({ ...entry }));
}
