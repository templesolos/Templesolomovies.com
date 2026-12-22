import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  parsePublicOrReelPath,
  resolveMainViewFromLocation,
  toMobileNavTab,
} from '../src/utils/appRouting.ts';
import {
  handleClientTelemetryRequest,
  resetTelemetryRateLimitsForTest,
  sanitizeTelemetryPayload,
} from '../server/telemetry.ts';
import clientErrorHandler from '../api/client-error.js';

function createMockRes() {
  let statusCode = 200;
  let body: unknown = null;
  const headers: Record<string, string> = {};
  return {
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    headers,
    setHeader(k: string, v: string) {
      headers[k] = v;
    },
    status(code: number) {
      statusCode = code;
      return {
        json(payload: unknown) {
          body = payload;
        },
      };
    },
  };
}

test('appRouting resolves shared reel, handle, game, and room deep links accurately', () => {
  assert.deepEqual(parsePublicOrReelPath('/@TempleBoss'), {
    publicHandle: 'templeboss',
    reelId: null,
  });
  assert.deepEqual(parsePublicOrReelPath('/u/Cinema_Fan'), {
    publicHandle: 'cinema_fan',
    reelId: null,
  });
  assert.deepEqual(parsePublicOrReelPath('/reel/abc%20123'), {
    publicHandle: null,
    reelId: 'abc 123',
  });
  assert.equal(resolveMainViewFromLocation('/', '?reel=r1'), 'reels');
  assert.equal(resolveMainViewFromLocation('/reel/r1', ''), 'reels');
  assert.equal(resolveMainViewFromLocation('/', '?game=whot&room=ABCD'), 'games');
  assert.equal(resolveMainViewFromLocation('/', '?room=XYZZ'), 'games');
  assert.equal(resolveMainViewFromLocation('/terms-of-service', ''), 'terms');
  assert.equal(resolveMainViewFromLocation('/', ''), 'home');
  assert.equal(toMobileNavTab('games'), 'menu');
  assert.equal(toMobileNavTab('reels'), 'reels');
});

test('server/telemetry sanitizes payloads, strips newlines, rejects bad shapes, and rate limits', () => {
  resetTelemetryRateLimitsForTest();
  assert.equal(sanitizeTelemetryPayload(null), null);
  assert.equal(sanitizeTelemetryPayload({ type: 'unknown', name: 'x' }), null);
  assert.equal(sanitizeTelemetryPayload({ type: 'error', name: '' }), null);

  const clean = sanitizeTelemetryPayload({
    type: 'error',
    name: 'TypeError\nInjected',
    message: 'Cannot read\r\nfoo',
    value: 999_999_999,
    path: '/reels',
  });
  assert.ok(clean);
  assert.equal(clean.name, 'TypeError Injected');
  assert.equal(clean.message, 'Cannot read foo');
  assert.equal(clean.value, 600_000);

  const badMethod = createMockRes();
  handleClientTelemetryRequest({ method: 'GET' }, badMethod);
  assert.equal(badMethod.statusCode, 405);

  const okRes = createMockRes();
  handleClientTelemetryRequest(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.10' },
      body: { type: 'vital', name: 'LCP', value: 1200, path: '/' },
    },
    okRes
  );
  assert.equal(okRes.statusCode, 202);
  assert.equal(okRes.headers['Cache-Control'], 'no-store');

  let hit429 = false;
  for (let i = 0; i < 35; i += 1) {
    const r = createMockRes();
    handleClientTelemetryRequest(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        body: { type: 'vital', name: 'CLS', value: 0.02 },
      },
      r
    );
    if (r.statusCode === 429) hit429 = true;
  }
  assert.equal(hit429, true);
});

test('Vercel api/client-error.js works standalone and stays within Hobby 12-function limit', async () => {
  const res = createMockRes();
  await clientErrorHandler(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '198.51.100.5' },
      body: { type: 'vital', name: 'TTFB', value: 210, path: '/' },
    },
    res
  );
  assert.equal(res.statusCode, 202);
  assert.deepEqual(res.body, { ok: true });

  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = `${dir}/${entry.name}`;
      return entry.isDirectory() ? walk(full) : full.endsWith('.js') ? [full] : [];
    });
  const apiCount = walk('api').length;
  assert.ok(apiCount <= 12, `Expected <= 12 Vercel API functions, got ${apiCount}`);
});
