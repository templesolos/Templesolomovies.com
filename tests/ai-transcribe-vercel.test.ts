import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function makeMockRes() {
  let statusCode = 0;
  let payload: Record<string, unknown> = {};
  const res = {
    setHeader() {},
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(data: unknown) {
      payload = data as Record<string, unknown>;
    },
    end() {},
    getStatus: () => statusCode,
    getBody: () => payload,
  };
  return res;
}

test('Vercel api/ai/transcribe.js is standalone ESM and rejects missing key / empty audio', async () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), 'api/ai/transcribe.js'), 'utf8');
  const relativeImports = [...source.matchAll(/from\s+['"](\.[^'"]+)['"]/g)];
  assert.equal(relativeImports.length, 0, 'api/ai/transcribe.js must have zero relative imports');

  const { default: handler } = await import('../api/ai/transcribe.js');
  const prevKey = process.env.GEMINI_API_KEY;
  const prevGoogleKey = process.env.GOOGLE_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;

  try {
    const missingKeyRes = makeMockRes();
    await handler({ method: 'POST', body: { audioBase64: 'AAA=' } }, missingKeyRes);
    assert.equal(missingKeyRes.getStatus(), 503);

    process.env.GEMINI_API_KEY = 'test-gemini-key';
    const emptyAudioRes = makeMockRes();
    await handler({ method: 'POST', body: {} }, emptyAudioRes);
    assert.equal(emptyAudioRes.getStatus(), 400);
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    if (prevGoogleKey === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = prevGoogleKey;
  }
});

test('Vercel api/ai/transcribe.js transcribes base64 audio via Gemini v1beta interactions API', async () => {
  const { default: handler } = await import('../api/ai/transcribe.js');
  const prevKey = process.env.GEMINI_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-gemini-key';

  let calledUrl = '';
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calledUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return new Response(
      JSON.stringify({
        output_text: 'Hello from Temple Cinema.',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const res = makeMockRes();
    await handler(
      {
        method: 'POST',
        body: {
          audioBase64: 'data:audio/webm;base64,SGVsbG8=',
          mimeType: 'audio/webm;codecs=opus',
          fileName: 'clip.webm',
        },
      },
      res
    );
    assert.ok(calledUrl.includes('/v1beta/interactions'));
    assert.equal(res.getStatus(), 200);
    assert.equal(res.getBody().transcript, 'Hello from Temple Cinema.');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});
