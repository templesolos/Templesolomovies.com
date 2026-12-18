import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AGORA_TOKEN_TTL_SECONDS, handleAgoraTokenRequest } from '../server/agoraToken.ts';
import { handleSendCallPushRequest } from '../server/callNotifications.ts';
import { registerGameRoomMembers, unregisterGameRoom } from '../server/gameRoomRegistry.ts';

function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void> | void) {
  return async () => {
    const prev: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(vars)) {
      prev[k] = process.env[k];
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
    try {
      await fn();
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) {
          delete process.env[k];
        } else {
          process.env[k] = v;
        }
      }
    }
  };
}

function makeFakeJwt(uid: string, name = 'Caller User'): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ user_id: uid, sub: uid, name })).toString('base64url');
  return `${header}.${payload}.sig`;
}

async function withMockedFirebaseRest(
  opts: {
    verifiedUid?: string | null;
    callDoc?: Record<string, unknown> | null;
    callStatusCode?: number;
  },
  fn: () => Promise<void>
) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('identitytoolkit.googleapis.com/v1/accounts:lookup')) {
      if (!opts.verifiedUid) {
        return new Response(JSON.stringify({ error: { message: 'INVALID_ID_TOKEN' } }), { status: 400 });
      }
      return new Response(
        JSON.stringify({
          users: [{ localId: opts.verifiedUid, displayName: 'Verified Caller', email: 'caller@example.com' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/documents/calls/')) {
      const code = opts.callStatusCode ?? (opts.callDoc ? 200 : 404);
      if (code !== 200 || !opts.callDoc) {
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: code });
      }
      const fields: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(opts.callDoc)) {
        if (typeof v === 'string') fields[k] = { stringValue: v };
        else if (typeof v === 'boolean') fields[k] = { booleanValue: v };
        else if (Array.isArray(v)) {
          fields[k] = { arrayValue: { values: v.map((item) => ({ stringValue: String(item) })) } };
        }
      }
      return new Response(JSON.stringify({ fields }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({}), { status: 404 });
  }) as typeof fetch;

  try {
    await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test(
  'handleAgoraTokenRequest: rejects missing credentials & unauthenticated callers without leaking secrets',
  withEnv(
    {
      AGORA_APP_ID: undefined,
      AGORA_APP_CERTIFICATE: undefined,
    },
    async () => {
      const missingCreds = await handleAgoraTokenRequest({
        authHeader: 'Bearer fake',
        body: { channelName: 'call_1234', channelType: 'call' },
      });
      assert.equal(missingCreds.status, 503);
      assert.equal(missingCreds.body.code, 'agora/not-configured');

      process.env.AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
      process.env.AGORA_APP_CERTIFICATE = 'super_secret_cert_never_expose';

      const noAuth = await handleAgoraTokenRequest({
        authHeader: undefined,
        body: { channelName: 'call_1234', channelType: 'call' },
      });
      assert.equal(noAuth.status, 401);
      assert.equal(JSON.stringify(noAuth).includes('super_secret_cert_never_expose'), false);
    }
  )
);

test(
  'handleAgoraTokenRequest: enforces call participation, active status, 1h TTL, and binds channelName for calls',
  withEnv(
    {
      AGORA_APP_ID: '0123456789abcdef0123456789abcdef',
      AGORA_APP_CERTIFICATE: 'fedcba9876543210fedcba9876543210',
    },
    async () => {
      const uid = 'uid_caller_1';
      const token = makeFakeJwt(uid);

      // Mismatched UID -> 403
      await withMockedFirebaseRest({ verifiedUid: uid }, async () => {
        const mismatch = await handleAgoraTokenRequest({
          authHeader: `Bearer ${token}`,
          body: { callId: 'call_test_1', channelName: 'call_test_1', channelType: 'call', userId: 'uid_other' },
        });
        assert.equal(mismatch.status, 403);
        assert.equal(mismatch.body.code, 'auth/user-mismatch');
      });

      // Not found -> 404
      await withMockedFirebaseRest({ verifiedUid: uid, callDoc: null }, async () => {
        const missing = await handleAgoraTokenRequest({
          authHeader: `Bearer ${token}`,
          body: { callId: 'call_missing_99', channelName: 'call_missing_99', channelType: 'call', userId: uid },
        });
        assert.equal(missing.status, 404);
        assert.equal(missing.body.code, 'call/not-found');
      });

      // Non-participant -> 403
      await withMockedFirebaseRest(
        {
          verifiedUid: uid,
          callDoc: {
            initiatorUid: 'uid_a',
            receiverId: 'uid_b',
            participantUids: ['uid_a', 'uid_b'],
            status: 'ringing',
            channel: 'call_private_1',
          },
        },
        async () => {
          const forbidden = await handleAgoraTokenRequest({
            authHeader: `Bearer ${token}`,
            body: { callId: 'call_private_1', channelName: 'call_private_1', channelType: 'call', userId: uid },
          });
          assert.equal(forbidden.status, 403);
          assert.equal(forbidden.body.code, 'call/not-participant');
        }
      );

      // Already ended/missed -> 409
      await withMockedFirebaseRest(
        {
          verifiedUid: uid,
          callDoc: {
            initiatorUid: uid,
            receiverId: 'uid_receiver_2',
            participantUids: [uid, 'uid_receiver_2'],
            status: 'missed',
            channel: 'call_missed_1',
          },
        },
        async () => {
          const ended = await handleAgoraTokenRequest({
            authHeader: `Bearer ${token}`,
            body: { callId: 'call_missed_1', channelName: 'call_missed_1', channelType: 'call', userId: uid },
          });
          assert.equal(ended.status, 409);
          assert.equal(ended.body.code, 'call/already-ended');
        }
      );

      // Valid active call -> 200 with 3600s token & exact channel
      await withMockedFirebaseRest(
        {
          verifiedUid: uid,
          callDoc: {
            initiatorUid: uid,
            receiverId: 'uid_receiver_2',
            participantUids: [uid, 'uid_receiver_2'],
            status: 'accepted',
            channel: 'call_live_42',
          },
        },
        async () => {
          const ok = await handleAgoraTokenRequest({
            authHeader: `Bearer ${token}`,
            body: { callId: 'call_live_42', channelName: 'call_live_42', channelType: 'call', userId: uid },
          });
          assert.equal(ok.status, 200);
          assert.equal(ok.body.channelName, 'call_live_42');
          assert.equal(ok.body.uid, uid);
          assert.equal(ok.body.expiresInSeconds, AGORA_TOKEN_TTL_SECONDS);
          assert.equal(AGORA_TOKEN_TTL_SECONDS, 3600);
          assert.ok(typeof ok.body.token === 'string' && ok.body.token.length > 20);
          assert.equal(JSON.stringify(ok.body).includes('fedcba9876543210fedcba9876543210'), false);
        }
      );

      // Game room flow remains intact
      registerGameRoomMembers('mafia', 'MAFIA99', [uid]);
      try {
        await withMockedFirebaseRest({ verifiedUid: uid }, async () => {
          const roomToken = await handleAgoraTokenRequest({
            authHeader: `Bearer ${token}`,
            body: { channelName: 'MAFIA99', roomId: 'MAFIA99', userId: uid, gameType: 'mafia' },
          });
          assert.equal(roomToken.status, 200);
          assert.equal(roomToken.body.channelName, 'MAFIA99');
          assert.equal(roomToken.body.expiresInSeconds, 3600);
        });
      } finally {
        unregisterGameRoom('mafia', 'MAFIA99');
      }
    }
  )
);

test(
  'handleSendCallPushRequest: validates auth, callId, participants, and missing Vercel Admin config',
  withEnv(
    {
      VERCEL: '1',
      FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
    },
    async () => {
      const noAuth = await handleSendCallPushRequest({
        authHeader: undefined,
        body: { callId: 'call_1' },
      });
      assert.equal(noAuth.status, 401);

      const uid = 'uid_caller_9';
      const token = makeFakeJwt(uid);

      await withMockedFirebaseRest({ verifiedUid: uid }, async () => {
        const badCallId = await handleSendCallPushRequest({
          authHeader: `Bearer ${token}`,
          body: { callId: 'invalid id with spaces!' },
        });
        assert.equal(badCallId.status, 400);
        assert.equal(badCallId.body.code, 'call/invalid-id');

        const testCallMissingAdmin = await handleSendCallPushRequest({
          authHeader: `Bearer ${token}`,
          body: { event: 'test_call' },
        });
        assert.equal(testCallMissingAdmin.status, 200);
        assert.equal(testCallMissingAdmin.body.skipped, true);
        assert.equal(testCallMissingAdmin.body.reason, 'firebase/admin-not-configured');
      });

      await withMockedFirebaseRest(
        {
          verifiedUid: uid,
          callDoc: {
            initiatorUid: 'uid_other_a',
            receiverId: 'uid_other_b',
            participantUids: ['uid_other_a', 'uid_other_b'],
            status: 'ringing',
          },
        },
        async () => {
          const nonParticipant = await handleSendCallPushRequest({
            authHeader: `Bearer ${token}`,
            body: { callId: 'call_other_people', event: 'incoming_call' },
          });
          assert.equal(nonParticipant.status, 403);
          assert.equal(nonParticipant.body.code, 'call/not-participant');
        }
      );
    }
  )
);

test('secrets hygiene & PWA service worker requirements hold', () => {
  const swSource = fs.readFileSync(path.resolve(process.cwd(), 'public/firebase-messaging-sw.js'), 'utf8');
  assert.ok(swSource.includes('requireInteraction: true'));
  assert.ok(swSource.includes('vibrate'));
  assert.ok(swSource.includes("action: 'accept'"));
  assert.ok(swSource.includes("action: 'decline'"));
  assert.ok(swSource.includes('call_ended'));
  assert.ok(swSource.includes('missed_call'));

  const manifestPath = path.resolve(process.cwd(), 'public/manifest.webmanifest');
  assert.equal(fs.existsSync(manifestPath), true);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    display?: string;
    name?: string;
    short_name?: string;
    start_url?: string;
    icons?: Array<{ sizes?: string; purpose?: string }>;
  };
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.ok(manifest.name && manifest.name.toLowerCase().includes('temple'));
  assert.ok(manifest.short_name && manifest.short_name.toLowerCase().includes('temple'));
  assert.ok(manifest.icons?.some((icon) => icon.sizes === '192x192'));
  assert.ok(manifest.icons?.some((icon) => icon.sizes === '512x512' && icon.purpose === 'any'));
  assert.ok(manifest.icons?.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'));

  const viteCfg = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
  assert.ok(viteCfg.includes("'index.html'"), 'vite.config.ts must precache index.html so the installed icon app opens the app shell rather than an offline view');
  assert.ok(viteCfg.includes("caches.match('/index.html'"), 'Navigation error handler must check cached app shell before offline fallback');

  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (/\.(ts|tsx|js)$/.test(entry.name)) out.push(full);
    }
    return out;
  };

  for (const file of [...walk(path.resolve(process.cwd(), 'src')), ...walk(path.resolve(process.cwd(), 'public'))]) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(content.includes('AGORA_APP_CERTIFICATE'), false, `Secret reference found in client file ${file}`);
    assert.equal(content.includes('FIREBASE_SERVICE_ACCOUNT_JSON'), false, `Secret reference found in client file ${file}`);
    assert.equal(content.includes('VAPID_PRIVATE_KEY'), false, `Secret reference found in client file ${file}`);
  }
});

test(
  'Vercel /api/*.js endpoints are standalone ESM modules and api/agora-token.js issues tokens end-to-end',
  withEnv(
    {
      AGORA_APP_ID: '0123456789abcdef0123456789abcdef',
      AGORA_APP_CERTIFICATE: 'fedcba9876543210fedcba9876543210',
    },
    async () => {
      const apiFiles = [
        'api/agora-token.js',
        'api/turn-credentials.js',
        'api/ice-servers.js',
        'api/send-call-push.js',
        'api/notify-call.js',
        'api/decline-call.js',
        'api/messages/push.js',
      ];
      for (const rel of apiFiles) {
        const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
        const relativeImports = [...src.matchAll(/from\s+['"](\.[^'"]+)['"]/g)];
        assert.equal(
          relativeImports.length,
          0,
          `Expected standalone ESM bundle with no relative imports in ${rel}, found ${relativeImports.map((m) => m[1]).join(', ')}`
        );
      }

      const agoraServerSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'server/agoraToken.ts'),
        'utf8'
      );
      assert.equal(
        agoraServerSrc.includes('callNotifications'),
        false,
        'server/agoraToken.ts must stay decoupled from callNotifications/web-push'
      );
      assert.equal(
        agoraServerSrc.includes('./firebaseAdmin.ts'),
        true,
        'server/agoraToken.ts must use .ts import extensions for Cloud Run node server.ts'
      );

      const { default: agoraHandler } = await import('../api/agora-token.js');

      // Malformed JSON -> 400
      let status = 0;
      let payload: Record<string, unknown> = {};
      const makeMockRes = () => {
        const res = {
          setHeader() {},
          status(code: number) {
            status = code;
            return res;
          },
          json(body: unknown) {
            payload = body as Record<string, unknown>;
          },
        };
        return res;
      };

      await agoraHandler(
        { method: 'POST', headers: {}, body: '{bad json' },
        makeMockRes()
      );
      assert.equal(status, 400);
      assert.equal(payload.code, 'http/invalid-json');

      // Valid pickup call -> 200 with Agora token
      const receiverUid = 'uid_receiver_pickup';
      const receiverToken = makeFakeJwt(receiverUid, 'Joseph Achebe');
      await withMockedFirebaseRest(
        {
          verifiedUid: receiverUid,
          callDoc: {
            initiatorUid: 'uid_caller_1',
            receiverId: receiverUid,
            participantUids: ['uid_caller_1', receiverUid],
            status: 'accepted',
            channel: 'call_pickup_77',
          },
        },
        async () => {
          status = 0;
          payload = {};
          await agoraHandler(
            {
              method: 'POST',
              headers: { authorization: `Bearer ${receiverToken}` },
              body: {
                callId: 'call_pickup_77',
                channelName: 'call_pickup_77',
                channelType: 'call',
                userId: receiverUid,
              },
            },
            makeMockRes()
          );
          assert.equal(status, 200);
          assert.equal(payload.channelName, 'call_pickup_77');
          assert.equal(payload.uid, receiverUid);
          assert.ok(typeof payload.token === 'string' && payload.token.length > 20);
        }
      );
    }
  )
);

