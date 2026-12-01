const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const SYSTEM_INSTRUCTION =
  'You are Gemini AI, the Temple Cinema movie assistant. Help users with movie recommendations, plot summaries, cast and director info, and finding what to watch next. Keep answers clear, accurate, and nicely formatted in Markdown.';

function applyCorsHeaders(res) {
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    res.setHeader(key, value);
  }
}

export default async function handler(req, res) {
  applyCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    res.status(500).json({
      error: 'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to your environment variables.',
    });
    return;
  }

  let body = {};
  try {
    if (typeof req.body === 'string') {
      body = req.body ? JSON.parse(req.body) : {};
    } else if (req.body && typeof req.body === 'object') {
      body = req.body;
    }
  } catch {
    res.status(400).json({ error: 'Invalid JSON request body.' });
    return;
  }

  const rawPrompt = typeof body.prompt === 'string' ? body.prompt : typeof body.message === 'string' ? body.message : '';
  const prompt = rawPrompt.trim().slice(0, 12000);
  if (!prompt) {
    res.status(400).json({ error: 'Prompt is required.' });
    return;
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
      console.error('[Vercel /api/gemini] Upstream error:', upstreamResp.status, upstreamMsg);
      res.status(upstreamResp.status).json({ error: upstreamMsg });
      return;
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
      res.status(502).json({ error: errMsg });
      return;
    }

    res.status(200).json({ text });
  } catch (err) {
    console.error('[Vercel /api/gemini] Unexpected error:', err);
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to reach Gemini API.',
    });
  }
}
