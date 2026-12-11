import { handleAgoraTokenRequest } from '../server/agoraToken';
import { getErrorCode } from '../server/firebaseAdmin';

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
    res.status(405).json({ error: 'Method not allowed. Use POST.', code: 'http/method-not-allowed' });
    return;
  }

  try {
    const rawAuth = req.headers?.authorization;
    const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;

    let body: Record<string, unknown> = {};
    if (typeof req.body === 'string') {
      try {
        body = JSON.parse(req.body || '{}') as Record<string, unknown>;
      } catch {
        res.status(400).json({ error: 'Invalid JSON request body.', code: 'http/invalid-json' });
        return;
      }
    } else if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
      body = req.body as Record<string, unknown>;
    }

    const result = await handleAgoraTokenRequest({ authHeader, body });
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.status).json(result.body);
  } catch (err) {
    const code = getErrorCode(err);
    console.error('[Vercel agora-token] Unexpected error:', code, err);
    res.status(500).json({
      error: 'Internal server error while creating voice token.',
      code,
    });
  }
}
