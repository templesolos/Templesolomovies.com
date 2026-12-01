const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Content-Type': 'application/json; charset=utf-8',
};

const SYSTEM_INSTRUCTION =
  'You are Gemini AI, the Temple Cinema movie assistant. Help users with movie recommendations, plot summaries, cast and director info, and finding what to watch next. Keep answers clear, accurate, and nicely formatted in Markdown.';

function jsonResponse(statusCode, payload, extraHeaders = {}) {
  return {
    statusCode,
    headers: { ...CORS_HEADERS, ...extraHeaders },
    body: JSON.stringify(payload),
  };
}

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: CORS_HEADERS,
      body: '',
    };
  }

  if (event.httpMethod !== 'POST') {
    return jsonResponse(
      405,
      { error: 'Method not allowed. Use POST.' },
      { Allow: 'POST, OPTIONS' }
    );
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return jsonResponse(500, {
      error: 'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to your environment variables.',
    });
  }

  let body = {};
  try {
    const rawBody = event.isBase64Encoded && event.body
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body;
    body = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return jsonResponse(400, { error: 'Invalid JSON request body.' });
  }

  const rawPrompt = typeof body.prompt === 'string' ? body.prompt : typeof body.message === 'string' ? body.message : '';
  const prompt = rawPrompt.trim().slice(0, 12000);
  if (!prompt) {
    return jsonResponse(400, { error: 'Prompt is required.' });
  }

  const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim() || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  try {
    const upstreamResp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_INSTRUCTION }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: prompt }],
          },
        ],
      }),
    });

    const rawText = await upstreamResp.text();
    let data = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = {};
    }

    if (!upstreamResp.ok) {
      const upstreamMsg =
        data?.error?.message ||
        (rawText && rawText.length < 400 ? rawText : '') ||
        `Gemini API request failed with status ${upstreamResp.status}.`;
      console.error('[Netlify /api/gemini] Upstream error:', upstreamResp.status, upstreamMsg);
      return jsonResponse(upstreamResp.status, { error: upstreamMsg });
    }

    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts
          .map((part) => (typeof part?.text === 'string' ? part.text : ''))
          .join('')
          .trim()
      : '';

    if (!text) {
      const finishReason = data?.candidates?.[0]?.finishReason;
      const errMsg = finishReason
        ? `Gemini returned no text (finishReason: ${finishReason}).`
        : 'Gemini returned an empty response.';
      return jsonResponse(502, { error: errMsg });
    }

    return jsonResponse(200, { text });
  } catch (err) {
    console.error('[Netlify /api/gemini] Unexpected error:', err);
    return jsonResponse(502, {
      error: err instanceof Error ? err.message : 'Failed to reach Gemini API.',
    });
  }
}
