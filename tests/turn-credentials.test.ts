import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  handleTurnCredentialsRequest,
  resetIceServerCacheForTests,
  STANDARD_STUN_SERVERS,
} from '../server/iceServers.ts';
import {
  getWebRtcIceDiagnosticsSnapshot,
  resetClientIceCacheForTests,
  resolveClientIceServers,
} from '../src/utils/iceServers.ts';

function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void> | void) {
  return async () => {
    const prev: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(vars)) {
      prev[k] = process.env[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      await fn();
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      resetIceServerCacheForTests();
      resetClientIceCacheForTests();
    }
  };
}

function makeFakeJwt(uid: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ user_id: uid, sub: uid, name: 'Player' })).toString(
    'base64url'
  );
  return `${header}.${payload}.sig`;
}

test(
  'handleTurnCredentialsRequest: requires Firebase auth, queries Metered endpoint, hides API key, and caches for 4 minutes',
  withEnv(
    {
      METERED_APP_NAME: 'templesolos-test',
      METERED_API_KEY: 'metered_secret_api_key_12345',
    },
    async () => {
      resetIceServerCacheForTests();
      const unauth = await handleTurnCredentialsRequest({ authHeader: undefined });
      assert.equal(unauth.status, 401);
      assert.equal(unauth.body.code, 'auth/unauthorized');

      let meteredHits = 0;
      let lastMeteredUrl = '';
      const originalFetch = globalThis.fetch;

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('identitytoolkit.googleapis.com/v1/accounts:lookup')) {
          return new Response(
            JSON.stringify({ users: [{ localId: 'player_uid_1', email: 'player@example.com' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('metered.live/api/v1/turn/credentials')) {
          meteredHits += 1;
          lastMeteredUrl = url;
          return new Response(
            JSON.stringify([
              { urls: 'stun:stun.relay.metered.ca:80' },
              {
                urls: 'turn:global.relay.metered.ca:80',
                username: 'temp_user_1',
                credential: 'temp_cred_1',
                extraInternalField: 'should-be-stripped',
              },
              {
                urls: 'turns:global.relay.metered.ca:443?transport=tcp',
                username: 'temp_user_1',
                credential: 'temp_cred_1',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({}), { status: 404 });
      }) as typeof fetch;

      try {
        const token = makeFakeJwt('player_uid_1');
        const res1 = await handleTurnCredentialsRequest({ authHeader: `Bearer ${token}` });
        assert.equal(res1.status, 200);
        assert.deepEqual(Object.keys(res1.body), ['iceServers']);
        assert.equal(meteredHits, 1);
        assert.equal(
          lastMeteredUrl,
          'https://templesolos-test.metered.live/api/v1/turn/credentials?apiKey=metered_secret_api_key_12345'
        );

        const serialized = JSON.stringify(res1.body);
        assert.equal(serialized.includes('metered_secret_api_key_12345'), false);
        assert.equal(serialized.includes('extraInternalField'), false);

        const servers = res1.body.iceServers as Array<{ urls: string | string[]; username?: string }>;
        assert.ok(servers.some((s) => String(s.urls).startsWith('turn:')));
        assert.ok(servers.some((s) => String(s.urls).startsWith('turns:')));

        // Second call within 4 minutes hits server cache, not Metered API
        const res2 = await handleTurnCredentialsRequest({ authHeader: `Bearer ${token}` });
        assert.equal(res2.status, 200);
        assert.equal(meteredHits, 1);
      } finally {
        globalThis.fetch = originalFetch;
      }
    }
  )
);

test(
  'handleTurnCredentialsRequest: rejects unsafe METERED_APP_NAME & falls back to public STUN if Metered fails',
  withEnv(
    {
      METERED_APP_NAME: 'evil.example.com/steal',
      METERED_API_KEY: 'secret_key_should_never_leak',
    },
    async () => {
      resetIceServerCacheForTests();
      let externalCalled = false;
      const originalFetch = globalThis.fetch;

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('identitytoolkit.googleapis.com/v1/accounts:lookup')) {
          return new Response(
            JSON.stringify({ users: [{ localId: 'player_uid_2' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        externalCalled = true;
        return new Response('error', { status: 500 });
      }) as typeof fetch;

      try {
        const res = await handleTurnCredentialsRequest({
          authHeader: `Bearer ${makeFakeJwt('player_uid_2')}`,
        });
        assert.equal(res.status, 200);
        assert.equal(externalCalled, false);
        assert.deepEqual(res.body.iceServers, STANDARD_STUN_SERVERS);
        assert.equal(JSON.stringify(res).includes('secret_key_should_never_leak'), false);
      } finally {
        globalThis.fetch = originalFetch;
      }
    }
  )
);

test('resolveClientIceServers: fetches /api/turn-credentials, caches result, and falls back to public STUN', async () => {
  resetClientIceCacheForTests();
  const originalFetch = globalThis.fetch;
  let routeHits = 0;

  globalThis.fetch = (async () => {
    routeHits += 1;
    if (routeHits === 1) {
      return new Response(
        JSON.stringify({
          iceServers: [{ urls: 'turn:global.relay.metered.ca:80', username: 'u', credential: 'p' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: 'Upstream down' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const first = await resolveClientIceServers({
      getIdToken: async () => 'fake_id_token',
      endpointUrl: 'https://example.com/api/turn-credentials',
      forceRefresh: true,
    });
    assert.ok(first.some((s) => s.urls === 'turn:global.relay.metered.ca:80'));
    assert.equal(getWebRtcIceDiagnosticsSnapshot().turnServerCount, 1);

    // Cached hit avoids another network call
    const cached = await resolveClientIceServers({
      getIdToken: async () => 'fake_id_token',
      endpointUrl: 'https://example.com/api/turn-credentials',
    });
    assert.equal(routeHits, 1);
    assert.ok(cached.some((s) => s.urls === 'turn:global.relay.metered.ca:80'));

    // Forced refresh with error falls back cleanly to public STUN servers
    const fallback = await resolveClientIceServers({
      getIdToken: async () => 'fake_id_token',
      endpointUrl: 'https://example.com/api/turn-credentials',
      forceRefresh: true,
    });
    assert.deepEqual(fallback, STANDARD_STUN_SERVERS);
    assert.equal(getWebRtcIceDiagnosticsSnapshot().iceServerSource, 'stun-fallback');
  } finally {
    globalThis.fetch = originalFetch;
    resetClientIceCacheForTests();
  }
});

test('no VITE_TURN_* or VITE_METERED_* variables remain anywhere in codebase', () => {
  const roots = ['src', 'server', 'api', 'public'];
  const scanDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) scanDir(full);
      else if (/\.(ts|tsx|js)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        assert.equal(text.includes('VITE_TURN_'), false, `Found VITE_TURN_ in ${full}`);
        assert.equal(text.includes('VITE_METERED_'), false, `Found VITE_METERED_ in ${full}`);
      }
    }
  };
  for (const r of roots) {
    scanDir(path.resolve(process.cwd(), r));
  }
  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  assert.equal(envExample.includes('VITE_TURN_'), false);
  assert.equal(envExample.includes('VITE_METERED_'), false);
  assert.ok(envExample.includes('METERED_APP_NAME'));
  assert.ok(envExample.includes('METERED_API_KEY'));
});
