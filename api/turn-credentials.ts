import { handleTurnCredentialsRequest } from '../server/iceServers';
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
    res.status(405).json({ error: 'Method not allowed. Use GET.', code: 'http/method-not-allowed' });
    return;
  }

  try {
    const rawAuth = req.headers?.authorization;
    const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
    const result = await handleTurnCredentialsRequest({ authHeader });
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.status).json(result.body);
  } catch (err) {
    const code = getErrorCode(err);
    console.error('[Vercel turn-credentials] Unexpected error:', code);
    res.status(500).json({ error: 'Internal server error', code });
  }
}
