// Standalone Vercel Serverless Function for AI audio transcription.
// Zero relative imports so Vercel Node ESM executes cleanly out of the box.

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const MIME_BY_EXT = {
  '.mp3': 'audio/mp3',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
};

const ALLOWED_MIMES = new Set([
  'audio/mp3',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/opus',
  'audio/webm',
  'audio/flac',
]);

function applyCors(res) {
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    res.setHeader(k, v);
  }
}

function resolveMimeType(rawMime, fileName) {
  const cleaned = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (cleaned === 'audio/mpeg') return 'audio/mp3';
  if (cleaned === 'audio/m4a' || cleaned === 'audio/x-m4a') return 'audio/mp4';
  if (cleaned === 'audio/x-wav') return 'audio/wav';
  if (cleaned === 'audio/opus') return 'audio/ogg';
  if (ALLOWED_MIMES.has(cleaned)) return cleaned;

  const nameLower = String(fileName || '').toLowerCase();
  const dotIdx = nameLower.lastIndexOf('.');
  if (dotIdx >= 0) {
    const ext = nameLower.slice(dotIdx);
    if (MIME_BY_EXT[ext]) return MIME_BY_EXT[ext];
  }
  return 'audio/webm';
}

function extractInteractionText(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }
  if (Array.isArray(data?.steps)) {
    const parts = [];
    for (const step of data.steps) {
      if (step?.type !== 'model_output') continue;
      if (Array.isArray(step.content)) {
        for (const item of step.content) {
          if (item?.type === 'text' && typeof item.text === 'string') {
            parts.push(item.text);
          }
        }
      } else if (typeof step.text === 'string') {
        parts.push(step.text);
      }
    }
    const joined = parts.join('').trim();
    if (joined) return joined;
  }
  return '';
}

function extractGenerateContentText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

export default async function handler(req, res) {
  applyCors(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (!apiKey) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured in Vercel environment variables.',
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

  const rawBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
  if (!rawBase64) {
    res.status(400).json({
      error: 'Please send audio as base64 JSON (clips up to ~3 MB are supported on Vercel serverless).',
    });
    return;
  }

  const cleanedBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleanedBase64) {
    res.status(400).json({ error: 'Audio clip data is empty.' });
    return;
  }

  // Approximate decoded byte count (guard against oversized payloads)
  const approxBytes = Math.floor((cleanedBase64.length * 3) / 4);
  if (approxBytes > 3.5 * 1024 * 1024) {
    res.status(413).json({
      error: 'Audio clip is too large for Vercel serverless (max ~3 MB). Upload a shorter clip or connect a dedicated Node server via VITE_API_BASE_URL.',
    });
    return;
  }

  const mimeType = resolveMimeType(body.mimeType, body.fileName);
  const promptText =
    typeof body.prompt === 'string' && body.prompt.trim()
      ? body.prompt.trim().slice(0, 500)
      : 'Transcribe this audio accurately, preserving punctuation and speaker turns if discernible.';

  const headers = {
    'Content-Type': 'application/json',
    'x-goog-api-key': apiKey,
    'User-Agent': 'aistudio-build',
  };

  let lastStatus = 502;
  let lastError = 'Unable to transcribe audio with Gemini.';

  // 1) Preferred Interactions API on v1beta for gemini-3.5-transcribe
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            mime_type: mimeType,
            data: cleanedBase64,
          },
          {
            type: 'text',
            text: promptText,
          },
        ],
        store: false,
      }),
    });
    const rawText = await resp.text();
    let data = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = {};
    }
    if (resp.ok) {
      const transcript = extractInteractionText(data);
      res.status(200).json({ transcript, model: 'gemini-3.5-transcribe' });
      return;
    }
    lastStatus = resp.status >= 400 ? resp.status : 502;
    lastError = data?.error?.message || lastError;
  } catch (err) {
    lastError = err instanceof Error ? err.message : lastError;
  }

  // 2) Fallback generateContent models on v1beta
  const fallbackModels = ['gemini-3.5-transcribe', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
  for (const model of fallbackModels) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      mimeType,
                      data: cleanedBase64,
                    },
                  },
                  { text: promptText },
                ],
              },
            ],
          }),
        }
      );
      const rawText = await resp.text();
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = {};
      }
      if (resp.ok) {
        const transcript = extractGenerateContentText(data);
        res.status(200).json({ transcript, model });
        return;
      }
      lastStatus = resp.status >= 400 ? resp.status : 502;
      lastError = data?.error?.message || lastError;
      if (resp.status === 403 || resp.status === 401) {
        break;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
    }
  }

  res.status(lastStatus).json({ error: lastError });
}
