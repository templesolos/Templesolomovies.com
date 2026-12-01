import { resolveApiUrl } from '../services/cloudinary';

export interface GeminiSseSource {
  title: string;
  uri: string;
}

export interface StreamGeminiChatOptions {
  message: string;
  history: Array<{ role: 'user' | 'model'; text: string }>;
  mode?: 'default' | 'concierge';
  signal?: AbortSignal;
  timeoutMs?: number;
  onConnecting?: () => void;
  onChunk: (fullText: string, delta: string) => void;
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
    history,
    mode = 'default',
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
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const resetTimer = () => {
    if (timeoutId !== null) clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      timedOut = true;
      requestController.abort();
    }, timeoutMs);
  };

  const onParentAbort = () => requestController.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });
  resetTimer();

  try {
    const resp = await fetch(resolveApiUrl('/api/gemini/stream'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
      },
      body: JSON.stringify({
        message,
        history,
        ...(mode === 'concierge' ? { mode: 'concierge' } : {}),
      }),
      signal: requestController.signal,
    });

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();

    if (!resp.ok) {
      let errMsg = `Gemini AI returned an error (${resp.status}).`;
      try {
        const bodyText = await resp.text();
        if (bodyText.includes('<!doctype html') || bodyText.includes('<div id="root">')) {
          errMsg =
            'The live AI server is unreachable from this host. Please try again shortly.';
        } else {
          const parsed = JSON.parse(bodyText) as { error?: string };
          if (parsed?.error) errMsg = parsed.error;
        }
      } catch {
        // Keep status message
      }
      throw new Error(errMsg);
    }

    // Fallback if upstream responded with standard JSON instead of SSE
    if (contentType.includes('application/json')) {
      const data = (await resp.json()) as {
        reply?: string;
        sources?: GeminiSseSource[];
        error?: string;
        model?: string;
      };
      if (!data?.reply) {
        throw new Error(data?.error || 'Gemini AI returned an empty response.');
      }
      onChunk(data.reply, data.reply);
      return {
        reply: data.reply,
        sources: Array.isArray(data.sources) ? data.sources : [],
        model: data.model,
      };
    }

    if (contentType.includes('text/html')) {
      throw new Error(
        'The live AI server is unreachable from this static host. Check your connection and tap Retry.'
      );
    }

    if (!resp.body) {
      throw new Error('Streaming response body unavailable. Tap Retry to try again.');
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulatedText = '';
    let finalReply = '';
    let finalSources: GeminiSseSource[] = [];
    let finalModel: string | undefined;
    let currentEvent = 'message';
    let dataLines: string[] = [];

    const dispatchEvent = () => {
      if (dataLines.length === 0) {
        currentEvent = 'message';
        return;
      }
      const rawData = dataLines.join('\n').trim();
      const eventName = currentEvent;
      currentEvent = 'message';
      dataLines = [];
      if (!rawData) return;

      let parsed: {
        text?: string;
        reply?: string;
        sources?: GeminiSseSource[];
        model?: string;
        error?: string;
      } = {};
      try {
        parsed = JSON.parse(rawData) as typeof parsed;
      } catch {
        if (eventName === 'chunk') {
          accumulatedText += rawData;
          onChunk(accumulatedText, rawData);
        }
        return;
      }

      if (eventName === 'error') {
        throw new Error(parsed.error || 'Gemini AI stream interrupted. Tap Retry.');
      }

      if (eventName === 'chunk') {
        const delta = parsed.text || '';
        if (delta) {
          accumulatedText += delta;
          onChunk(accumulatedText, delta);
        }
        if (parsed.model) finalModel = parsed.model;
        return;
      }

      if (eventName === 'done') {
        finalReply = parsed.reply || accumulatedText;
        if (Array.isArray(parsed.sources)) {
          finalSources = parsed.sources;
        }
        if (parsed.model) finalModel = parsed.model;
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      resetTimer();
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (line === '') {
          dispatchEvent();
        } else if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim() || 'message';
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
    }

    // Flush any remaining buffered SSE lines
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim() || 'message';
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
    }
    dispatchEvent();

    const resolvedReply = (finalReply || accumulatedText).trim();
    if (!resolvedReply) {
      throw new Error('EMPTY_SSE_STREAM');
    }

    return {
      reply: resolvedReply,
      sources: finalSources,
      model: finalModel,
    };
  } catch (err) {
    if (timedOut) {
      throw new Error('Connection timed out after 30s. Tap Retry to reconnect.');
    }
    if (signal?.aborted) {
      throw err;
    }

    const msg = err instanceof Error ? err.message : String(err || '');
    const canFallbackToJson =
      msg === 'EMPTY_SSE_STREAM' ||
      err instanceof TypeError ||
      /stream interrupted|Response body unavailable/i.test(msg);

    if (canFallbackToJson && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      try {
        const fallbackEndpoint = mode === 'concierge' ? '/api/ai/chat' : '/api/gemini';
        const fallbackResp = await fetch(resolveApiUrl(fallbackEndpoint), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ message, history }),
          signal,
        });
        if (fallbackResp.ok) {
          const fallbackData = (await fallbackResp.json()) as {
            reply?: string;
            sources?: GeminiSseSource[];
            model?: string;
          };
          if (fallbackData?.reply?.trim()) {
            onChunk(fallbackData.reply, fallbackData.reply);
            return {
              reply: fallbackData.reply,
              sources: Array.isArray(fallbackData.sources) ? fallbackData.sources : [],
              model: fallbackData.model,
            };
          }
        }
      } catch {
        // Surface standard connectivity error below
      }
    }

    if (msg === 'EMPTY_SSE_STREAM') {
      throw new Error('Gemini AI returned an empty response. Tap Retry to ask again.');
    }
    if (err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      throw new Error("Connection lost. Check your network and tap Retry.");
    }
    throw err;
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onParentAbort);
  }
}
