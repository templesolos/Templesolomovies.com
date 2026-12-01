import { handleDeclineCallRequest } from '../../server/callNotifications';
import { getErrorCode } from '../../server/firebaseAdmin';

interface NetlifyEvent {
  httpMethod?: string;
  headers?: Record<string, string | undefined>;
  body?: string | null;
}

export async function handler(event: NetlifyEvent) {
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json', Allow: 'POST' },
      body: JSON.stringify({ error: 'Method not allowed', code: 'http/method-not-allowed' }),
    };
  }

  try {
    const headers = event.headers || {};
    const authHeader = headers.authorization || headers.Authorization;
    const body = event.body ? (JSON.parse(event.body) as Record<string, unknown>) : {};
    const result = await handleDeclineCallRequest({ authHeader, body });
    return {
      statusCode: result.status,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(result.body),
    };
  } catch (err) {
    const code = getErrorCode(err);
    console.error('[Netlify decline-call] Unexpected error:', code, err);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Internal server error', code }),
    };
  }
}
