export async function safeReadJson<T = unknown>(res: Response): Promise<T | null> {
  const text = await res.text().catch(() => '');
  if (!text || !text.trim()) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function extractApiErrorMessage(
  res: Response,
  data: unknown,
  fallback = 'Request failed.'
): string {
  if (data && typeof data === 'object') {
    const rec = data as Record<string, unknown>;
    if (typeof rec.error === 'string' && rec.error.trim()) return rec.error.trim();
    if (typeof rec.message === 'string' && rec.message.trim()) return rec.message.trim();
  }
  if (res.status === 413) {
    return 'Payload is too large for the server. Try a smaller file or upload directly.';
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    return 'Server is waking up or busy right now. Please try again in a moment.';
  }
  if (res.status >= 400) {
    return `${fallback} (HTTP ${res.status})`;
  }
  return fallback;
}
