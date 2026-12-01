export interface GeminiSseSource {
  title: string;
  uri: string;
}

export interface StreamGeminiChatOptions {
  message: string;
  history?: Array<{ role: 'user' | 'model'; text: string }>;
  mode?: 'default' | 'concierge';
  signal?: AbortSignal;
  timeoutMs?: number;
  onConnecting?: () => void;
  onChunk?: (fullText: string, delta: string) => void;
}

export interface StreamGeminiChatResult {
  reply: string;
  sources: GeminiSseSource[];
  model?: string;
}

export const GEMINI_STREAM_TIMEOUT_MS = 30_000;

export async function streamGeminiChat(
  options: StreamGeminiChatOptions
): Promise<StreamGeminiChatResult> {
  const {
    message,
    signal,
    timeoutMs = GEMINI_STREAM_TIMEOUT_MS,
    onConnecting,
    onChunk,
  } = options;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error("You're offline. Check your connection and try again.");
  }

  onConnecting?.();

  const requestController = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    requestController.abort();
  }, timeoutMs);

  const onParentAbort = () => requestController.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const prompt = message.trim();
    const resp = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
      signal: requestController.signal,
    });

    const rawText = await resp.text();
    let data: {
      text?: string;
      reply?: string;
      sources?: GeminiSseSource[];
      error?: string;
      model?: string;
    } = {};
    try {
      data = rawText ? (JSON.parse(rawText) as typeof data) : {};
    } catch {
      data = {};
    }

    if (!resp.ok) {
      const isHtmlFallback =
        rawText.toLowerCase().includes('<!doctype html') || rawText.includes('<div id="root">');
      const errMsg =
        data?.error ||
        (!isHtmlFallback && rawText.trim() ? rawText.trim() : '') ||
        `Gemini AI request failed (${resp.status}).`;
      throw new Error(errMsg);
    }

    const reply = (data?.text ?? data?.reply ?? '').trim();
    if (!reply) {
      throw new Error(data?.error || 'Gemini AI returned an empty response.');
    }

    onChunk?.(reply, reply);
    return {
      reply,
      sources: Array.isArray(data.sources) ? data.sources : [],
      model: data.model,
    };
  } catch (err) {
    if (timedOut) {
      const timeoutErr = new Error('Connection timed out after 30s. Tap Retry to reconnect.');
      console.error('Gemini AI request failed:', timeoutErr);
      throw timeoutErr;
    }
    if (signal?.aborted) {
      throw err;
    }
    console.error('Gemini AI request failed:', err);
    throw err;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onParentAbort);
  }
}
