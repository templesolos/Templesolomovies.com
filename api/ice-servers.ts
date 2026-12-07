import { resolveIceServersFromEnv } from '../server/iceServers';
import { verifyFirebaseBearerUser } from '../server/callNotifications';
import { getErrorCode } from '../server/firebaseAdmin';

interface VercelLikeRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed', code: 'http/method-not-allowed' });
    return;
  }

  try {
    const rawAuth = req.headers?.authorization;
    const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
    const verified = await verifyFirebaseBearerUser(authHeader);
    if (!verified) {
      res.status(401).json({
        error: 'Authentication required to fetch ICE servers.',
        code: 'auth/unauthorized',
      });
      return;
    }

    const iceServers = await resolveIceServersFromEnv();
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ iceServers });
  } catch (err) {
    const code = getErrorCode(err);
    console.error('[Vercel ice-servers] Unexpected error:', code, err);
    res.status(500).json({ error: 'Internal server error', code });
  }
}
