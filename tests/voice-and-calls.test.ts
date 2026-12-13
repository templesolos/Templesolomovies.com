import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  AGORA_TOKEN_TTL_SECONDS,
  handleAgoraTokenRequest,
} from '../server/agoraToken.ts';
import {
  registerGameRoomMembers,
  unregisterGameRoom,
} from '../server/gameRoomRegistry.ts';

function buildUnsignedMockFirebaseJwt(uid: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      user_id: uid,
      sub: uid,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  ).toString('base64url');
  return `${header}.${payload}.`;
}

function makeFakeHex32(): string {
  return crypto.randomBytes(16).toString('hex');
}

async function withMockedAuthAndRemoteServer(
  opts: {
    verifiedUid?: string | null;
    remoteMembership?: { found: boolean; isMember: boolean };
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
          users: [{ localId: opts.verifiedUid, displayName: 'Player', email: 'player@example.com' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/api/game-rooms/membership')) {
      return new Response(
        JSON.stringify(opts.remoteMembership || { found: false, isMember: false }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
  }) as typeof fetch;

  try {
    await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('Agora token route returns 503 when AGORA_APP_ID / AGORA_APP_CERTIFICATE are missing', async () => {
  const prevId = process.env.AGORA_APP_ID;
  const prevCert = process.env.AGORA_APP_CERTIFICATE;
  delete process.env.AGORA_APP_ID;
  delete process.env.AGORA_APP_CERTIFICATE;

  try {
    const res = await handleAgoraTokenRequest({
      authHeader: `Bearer ${buildUnsignedMockFirebaseJwt('uid_alpha')}`,
      body: { channelName: 'TESTRM', roomCode: 'TESTRM', gameType: 'mafia' },
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'agora/not-configured');
  } finally {
    if (prevId !== undefined) process.env.AGORA_APP_ID = prevId;
    if (prevCert !== undefined) process.env.AGORA_APP_CERTIFICATE = prevCert;
  }
});

test('Agora token route enforces auth, user match, room membership across all 10 games, remote game server fallback, and never leaks certificate', async () => {
  const prevId = process.env.AGORA_APP_ID;
  const prevCert = process.env.AGORA_APP_CERTIFICATE;
  const prevGameUrl = process.env.GAME_SERVER_URL;
  const fakeAppId = makeFakeHex32();
  const fakeCert = makeFakeHex32();
  process.env.AGORA_APP_ID = fakeAppId;
  process.env.AGORA_APP_CERTIFICATE = fakeCert;

  const games = [
    'ludo',
    'whot',
    'football',
    'blocks',
    'ayo',
    'draughts',
    'dominoes',
    'pool',
    'mafia',
    'drawguess',
  ] as const;

  try {
    // 1. Unauthenticated caller rejected
    const unauthRes = await handleAgoraTokenRequest({
      authHeader: undefined,
      body: { channelName: 'MAFIATST', gameType: 'mafia' },
    });
    assert.equal(unauthRes.status, 401);

    // 2. Spoofed userId rejected
    await withMockedAuthAndRemoteServer({ verifiedUid: 'player_one' }, async () => {
      const mismatchRes = await handleAgoraTokenRequest({
        authHeader: `Bearer ${buildUnsignedMockFirebaseJwt('player_one')}`,
        body: { channelName: 'MAFIATST', userId: 'player_two', gameType: 'mafia' },
      });
      assert.equal(mismatchRes.status, 403);
      assert.equal(mismatchRes.body.code, 'auth/user-mismatch');
    });

    // 3. All 10 games succeed for registered member & deny outsiders
    for (const game of games) {
      const code = `${game.slice(0, 4).toUpperCase()}99`;
      registerGameRoomMembers(game, code, ['member_uid_1', 'member_uid_2']);

      await withMockedAuthAndRemoteServer({ verifiedUid: 'member_uid_1' }, async () => {
        const okRes = await handleAgoraTokenRequest({
          authHeader: `Bearer ${buildUnsignedMockFirebaseJwt('member_uid_1')}`,
          body: {
            channelName: code,
            roomId: code,
            roomCode: code,
            gameType: game,
            userId: 'member_uid_1',
          },
        });

        assert.equal(okRes.status, 200, `Expected 200 for ${game}`);
        assert.equal(okRes.body.appId, fakeAppId);
        assert.equal(okRes.body.channelName, code);
        assert.equal(okRes.body.uid, 'member_uid_1');
        assert.equal(okRes.body.expiresInSeconds, AGORA_TOKEN_TTL_SECONDS);
        assert.ok(typeof okRes.body.token === 'string' && okRes.body.token.length > 20);
        assert.ok(!JSON.stringify(okRes.body).includes(fakeCert), 'Certificate must NEVER be serialized');
      });

      await withMockedAuthAndRemoteServer({ verifiedUid: 'intruder_uid' }, async () => {
        const outsiderRes = await handleAgoraTokenRequest({
          authHeader: `Bearer ${buildUnsignedMockFirebaseJwt('intruder_uid')}`,
          body: { channelName: code, roomCode: code, gameType: game },
        });
        assert.equal(outsiderRes.status, 403);
        assert.equal(outsiderRes.body.code, 'room/not-member');
      });

      unregisterGameRoom(game, code);
    }

    // 4. Split-deployment GAME_SERVER_URL lookup verifies Socket.IO rooms even when in-memory map is empty
    process.env.GAME_SERVER_URL = 'https://games.templesolosmovies.com';
    await withMockedAuthAndRemoteServer(
      { verifiedUid: 'member_uid_remote', remoteMembership: { found: true, isMember: true } },
      async () => {
        const remoteOk = await handleAgoraTokenRequest({
          authHeader: `Bearer ${buildUnsignedMockFirebaseJwt('member_uid_remote')}`,
          body: { channelName: 'REMOT9', roomCode: 'REMOT9', gameType: 'drawguess' },
        });
        assert.equal(remoteOk.status, 200);
        assert.equal(remoteOk.body.channelName, 'REMOT9');
      }
    );
    delete process.env.GAME_SERVER_URL;

    // 5. Ended/unregistered room returns 404
    await withMockedAuthAndRemoteServer({ verifiedUid: 'member_uid_1' }, async () => {
      const missingRes = await handleAgoraTokenRequest({
        authHeader: `Bearer ${buildUnsignedMockFirebaseJwt('member_uid_1')}`,
        body: { channelName: 'GONE99', roomCode: 'GONE99', gameType: 'pool' },
      });
      assert.equal(missingRes.status, 404);
      assert.equal(missingRes.body.code, 'room/not-found');
    });
  } finally {
    if (prevId !== undefined) process.env.AGORA_APP_ID = prevId;
    else delete process.env.AGORA_APP_ID;
    if (prevCert !== undefined) process.env.AGORA_APP_CERTIFICATE = prevCert;
    else delete process.env.AGORA_APP_CERTIFICATE;
    if (prevGameUrl !== undefined) process.env.GAME_SERVER_URL = prevGameUrl;
    else delete process.env.GAME_SERVER_URL;
  }
});
