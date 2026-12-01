import { handleNotifyCallRequest } from '../server/callNotifications';
import { getErrorCode } from '../server/firebaseAdmin';

export const config = {
  maxDuration: 60,
};

interface VercelLikeRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed', code: 'http/method-not-allowed' });
    return;
  }

  try {
    const rawAuth = req.headers?.authorization;
    const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
    let body: Record<string, unknown> = {};
    if (typeof req.body === 'string') {
      body = JSON.parse(req.body || '{}') as Record<string, unknown>;
    } else if (req.body && typeof req.body === 'object') {
      body = req.body as Record<string, unknown>;
    }

    const result = await handleNotifyCallRequest({ authHeader, body });
    res.status(result.status).json(result.body);
  } catch (err) {
    const code = getErrorCode(err);
    console.error('[Vercel notify-call] Unexpected error:', code, err);
    res.status(500).json({ error: 'Internal server error', code });
  }
}
