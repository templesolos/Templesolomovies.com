import { createRequire } from 'module';
import agoraTokenPkg from 'agora-token';
import { getAdminDb, getErrorCode } from './firebaseAdmin.ts';
import {
  extractBearerToken,
  getClientFirebaseMeta,
  verifyFirebaseBearerUser,
} from './firebaseAuth.ts';
import { checkRegisteredRoomMembership } from './gameRoomRegistry.ts';

type AgoraTokenModule = typeof agoraTokenPkg;

function resolveAgoraTokenModule(): AgoraTokenModule {
  const candidates: Array<unknown> = [
    agoraTokenPkg,
    (agoraTokenPkg as unknown as { default?: unknown })?.default,
  ];
  for (const candidate of candidates) {
    if (
      candidate &&
      typeof candidate === 'object' &&
      'RtcTokenBuilder' in candidate &&
      'RtcRole' in candidate
    ) {
      return candidate as AgoraTokenModule;
    }
  }

  try {
    const metaUrl = import.meta.url;
    if (metaUrl) {
      const req = createRequire(metaUrl);
      const loaded = req('agora-token') as AgoraTokenModule;
      if (loaded?.RtcTokenBuilder && loaded?.RtcRole) {
        return loaded;
      }
    }
  } catch {
    // Fall through to error
  }

  throw new Error('Agora token SDK failed to initialize on the server.');
}

function normalizeEnvSecret(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .trim();
}

export const AGORA_TOKEN_TTL_SECONDS = 3600; // 1 hour

const VALID_CHANNEL_REGEX = /^[a-zA-Z0-9!#$%&()+\-:;<=.>?@[\]^_{}|~, ]{1,64}$/;
const VALID_ROOM_ID_REGEX = /^[A-Z0-9_-]{3,32}$/;

function readFirebaseProjectMeta() {
  return getClientFirebaseMeta();
}

function decodeFirestoreStringList(field: unknown): string[] {
  if (!field || typeof field !== 'object') return [];
  const arr = (field as { arrayValue?: { values?: Array<{ stringValue?: string }> } }).arrayValue
    ?.values;
  if (!Array.isArray(arr)) return [];
  return arr.map((v) => String(v?.stringValue || '').trim()).filter(Boolean);
}

function decodeFirestoreParticipantUids(field: unknown): string[] {
  if (!field || typeof field !== 'object') return [];
  const arr = (
    field as {
      arrayValue?: {
        values?: Array<{
          mapValue?: { fields?: Record<string, { stringValue?: string }> };
        }>;
      };
    }
  ).arrayValue?.values;
  if (!Array.isArray(arr)) return [];
  return arr
    .map((entry) => String(entry?.mapValue?.fields?.userId?.stringValue || '').trim())
    .filter(Boolean);
}

const VALID_CALL_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;

const ENDED_CALL_STATUSES = new Set([
  'ended',
  'missed',
  'declined',
  'cancelled',
  'busy',
  'failed',
]);

async function verifyFirestoreCallMembership(
  callId: string,
  uid: string,
  callerIdToken: string
): Promise<{
  found: boolean;
  isParticipant: boolean;
  ended: boolean;
  channelName: string;
  lookupFailed?: boolean;
}> {
  if (!VALID_CALL_ID_REGEX.test(callId)) {
    return { found: false, isParticipant: false, ended: false, channelName: callId };
  }

  const { projectId, firestoreDatabaseId } = readFirebaseProjectMeta();
  if (projectId && firestoreDatabaseId && callerIdToken) {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(
        firestoreDatabaseId
      )}/documents/calls/${encodeURIComponent(callId)}`;

      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${callerIdToken}`,
        },
      });

      if (resp.ok) {
        const docJson = (await resp.json()) as {
          fields?: Record<string, unknown>;
        };
        const fields = docJson.fields || {};
        const initiatorUid = String(
          (fields.initiatorUid as { stringValue?: string } | undefined)?.stringValue || ''
        ).trim();
        const receiverId = String(
          (fields.receiverId as { stringValue?: string } | undefined)?.stringValue || ''
        ).trim();
        const isGroup = Boolean(
          (fields.isGroup as { booleanValue?: boolean } | undefined)?.booleanValue
        );
        const status = String(
          (fields.status as { stringValue?: string } | undefined)?.stringValue || ''
        )
          .trim()
          .toLowerCase();
        const channel = String(
          (fields.channel as { stringValue?: string } | undefined)?.stringValue || callId
        ).trim();
        const participantUids = decodeFirestoreStringList(fields.participantUids);
        const isParticipant =
          initiatorUid === uid ||
          receiverId === uid ||
          (isGroup && participantUids.includes(uid)) ||
          participantUids.includes(uid);
        return {
          found: true,
          isParticipant,
          ended: ENDED_CALL_STATUSES.has(status),
          channelName: channel || callId,
        };
      }

      if (resp.status === 404) {
        return { found: false, isParticipant: false, ended: false, channelName: callId };
      }
      if (resp.status === 403) {
        return { found: true, isParticipant: false, ended: false, channelName: callId };
      }
    } catch (err) {
      console.warn('[AgoraToken] Firestore REST call lookup warning:', getErrorCode(err));
    }
  }

  try {
    const snap = await getAdminDb().collection('calls').doc(callId).get();
    if (!snap.exists) {
      return { found: false, isParticipant: false, ended: false, channelName: callId };
    }
    const data = snap.data() as Record<string, unknown> | undefined;
    if (!data) {
      return { found: false, isParticipant: false, ended: false, channelName: callId };
    }
    const initiatorUid = String(data.initiatorUid || '').trim();
    const receiverId = String(data.receiverId || '').trim();
    const participantUids = Array.isArray(data.participantUids)
      ? data.participantUids.map((v) => String(v || '').trim()).filter(Boolean)
      : [];
    const status = String(data.status || '').trim().toLowerCase();
    const channel = String(data.channel || callId).trim();
    const isParticipant =
      initiatorUid === uid || receiverId === uid || participantUids.includes(uid);
    return {
      found: true,
      isParticipant,
      ended: ENDED_CALL_STATUSES.has(status),
      channelName: channel || callId,
    };
  } catch (err) {
    console.warn('[AgoraToken] Admin SDK call lookup fallback failed:', getErrorCode(err));
    return {
      found: false,
      isParticipant: false,
      ended: false,
      channelName: callId,
      lookupFailed: true,
    };
  }
}

async function verifyRemoteGameServerMembership(
  roomCode: string,
  callerIdToken: string,
  gameType?: string | null
): Promise<{ found: boolean; isMember: boolean }> {
  const rawBase = String(
    process.env.GAME_SERVER_URL || process.env.VITE_GAME_SERVER_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
  if (!rawBase || !callerIdToken) {
    return { found: false, isMember: false };
  }
  if (!/^https:\/\//i.test(rawBase) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawBase)) {
    return { found: false, isMember: false };
  }

  try {
    const qs = new URLSearchParams({ roomCode });
    if (gameType) qs.set('gameType', gameType);
    const resp = await fetch(`${rawBase}/api/game-rooms/membership?${qs.toString()}`, {
      headers: {
        Authorization: `Bearer ${callerIdToken}`,
      },
      cache: 'no-store',
    });
    if (!resp.ok) {
      return { found: false, isMember: false };
    }
    const payload = (await resp.json().catch(() => ({}))) as {
      found?: boolean;
      isMember?: boolean;
    };
    return {
      found: Boolean(payload.found),
      isMember: Boolean(payload.isMember),
    };
  } catch (err) {
    console.warn('[AgoraToken] Remote game server membership check failed:', getErrorCode(err));
    return { found: false, isMember: false };
  }
}

async function verifyFirestoreRoomMembership(
  roomCode: string,
  uid: string,
  callerIdToken: string
): Promise<{ found: boolean; isMember: boolean; lookupFailed?: boolean }> {
  if (!VALID_ROOM_ID_REGEX.test(roomCode)) {
    return { found: false, isMember: false };
  }

  // 1. Try Firestore REST API with the caller's own verified Firebase ID token.
  //    firestore.rules grants signed-in users `get` on /gameRooms/{roomId}, so this works
  //    both on Vercel Serverless and Starter-Tier Firebase projects without Admin IAM.
  const { projectId, firestoreDatabaseId } = readFirebaseProjectMeta();
  if (projectId && firestoreDatabaseId && callerIdToken) {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(
        firestoreDatabaseId
      )}/documents/gameRooms/${encodeURIComponent(roomCode)}`;

      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${callerIdToken}`,
        },
      });

      if (resp.ok) {
        const docJson = (await resp.json()) as {
          fields?: Record<string, unknown>;
        };
        const fields = docJson.fields || {};
        const hostUid = String(
          (fields.hostUserId as { stringValue?: string } | undefined)?.stringValue || ''
        ).trim();
        const participantUids = decodeFirestoreStringList(fields.participantUids);
        const participantRecordUids = decodeFirestoreParticipantUids(fields.participants);
        const allMembers = new Set<string>([
          ...(hostUid ? [hostUid] : []),
          ...participantUids,
          ...participantRecordUids,
        ]);
        return { found: true, isMember: allMembers.has(uid) };
      }

      if (resp.status === 404) {
        return { found: false, isMember: false };
      }
    } catch (err) {
      console.warn('[AgoraToken] Firestore REST room lookup warning:', getErrorCode(err));
    }
  }

  // 2. Fallback to Firebase Admin SDK if configured with service account / ADC
  try {
    const snap = await getAdminDb().collection('gameRooms').doc(roomCode).get();
    if (!snap.exists) {
      return { found: false, isMember: false };
    }
    const data = snap.data() as Record<string, unknown> | undefined;
    if (!data) {
      return { found: false, isMember: false };
    }
    const hostUid = String(data.hostUserId || '').trim();
    const participantUids = Array.isArray(data.participantUids)
      ? data.participantUids.map((v) => String(v || '').trim()).filter(Boolean)
      : [];
    const participants = Array.isArray(data.participants)
      ? data.participants
          .map((p) =>
            p && typeof p === 'object'
              ? String((p as { userId?: unknown }).userId || '').trim()
              : ''
          )
          .filter(Boolean)
      : [];
    const allMembers = new Set<string>([
      ...(hostUid ? [hostUid] : []),
      ...participantUids,
      ...participants,
    ]);
    return { found: true, isMember: allMembers.has(uid) };
  } catch (err) {
    console.warn('[AgoraToken] Admin SDK room lookup fallback failed:', getErrorCode(err));
    return { found: false, isMember: false, lookupFailed: true };
  }
}

function normalizeRoomLookupId(rawChannelOrRoom: string): string {
  const trimmed = String(rawChannelOrRoom || '').trim();
  // Support either plain roomCode ("ABCD") or prefixed channel ("ludo:ABCD" / "voice:ludo:ABCD")
  const lastSegment = trimmed.includes(':') ? trimmed.split(':').pop() || trimmed : trimmed;
  return lastSegment
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

export interface AgoraTokenHandlerResult {
  status: number;
  body: Record<string, unknown>;
}

export async function handleAgoraTokenRequest(params: {
  authHeader: string | undefined;
  body: Record<string, unknown>;
}): Promise<AgoraTokenHandlerResult> {
  // 1. Validate server-side Agora credentials (never expose appCertificate!)
  const appId = normalizeEnvSecret(process.env.AGORA_APP_ID);
  const appCertificate = normalizeEnvSecret(process.env.AGORA_APP_CERTIFICATE);

  if (!appId || !appCertificate) {
    return {
      status: 503,
      body: {
        error:
          'Voice & video calls are not configured on the server yet (missing AGORA_APP_ID or AGORA_APP_CERTIFICATE).',
        code: 'agora/not-configured',
      },
    };
  }

  // 2. Authenticate caller: only logged-in Firebase users may obtain an RTC token
  const rawToken = extractBearerToken(params.authHeader);
  if (!rawToken) {
    return {
      status: 401,
      body: {
        error: 'Please log in to your Temple Cinema account to join calls or voice chat.',
        code: 'auth/unauthorized',
      },
    };
  }

  const verifiedUser = await verifyFirebaseBearerUser(params.authHeader);
  if (!verifiedUser?.uid) {
    return {
      status: 401,
      body: {
        error: 'Your login session expired. Please sign in again to use calls or voice chat.',
        code: 'auth/invalid-token',
      },
    };
  }

  const requestedUserId = String(params.body.userId || params.body.uid || '').trim();
  if (requestedUserId && requestedUserId !== verifiedUser.uid) {
    return {
      status: 403,
      body: {
        error: 'Voice token request rejected: user ID does not match the signed-in account.',
        code: 'auth/user-mismatch',
      },
    };
  }

  // 3. Support 1:1 & group calls (`calls/{callId}`) cleanly alongside game rooms (`gameRooms/{roomId}`)
  const explicitCallId = String(params.body.callId || '').trim();
  const rawChannel = String(
    params.body.channelName ||
      params.body.channel ||
      explicitCallId ||
      params.body.roomId ||
      params.body.roomCode ||
      ''
  ).trim();
  const channelType = String(params.body.channelType || '').trim().toLowerCase();
  const isCallRequest =
    channelType === 'call' ||
    Boolean(explicitCallId) ||
    /^call_[a-zA-Z0-9_-]{3,120}$/.test(rawChannel) ||
    /^test_call_[a-zA-Z0-9_-]{3,120}$/.test(rawChannel);

  if (isCallRequest) {
    const targetCallId = explicitCallId || rawChannel;
    if (!VALID_CALL_ID_REGEX.test(targetCallId) || !VALID_CHANNEL_REGEX.test(rawChannel)) {
      return {
        status: 400,
        body: {
          error: 'A valid call ID and Agora channel are required.',
          code: 'agora/invalid-call-channel',
        },
      };
    }

    const callCheck = await verifyFirestoreCallMembership(
      targetCallId,
      verifiedUser.uid,
      rawToken
    );

    if (callCheck.lookupFailed && !callCheck.found) {
      return {
        status: 503,
        body: {
          error: 'Could not verify call participation right now. Please try again.',
          code: 'call/verification-unavailable',
        },
      };
    }

    if (!callCheck.found) {
      return {
        status: 404,
        body: {
          error: 'This call session was not found or has expired.',
          code: 'call/not-found',
        },
      };
    }

    if (!callCheck.isParticipant) {
      return {
        status: 403,
        body: {
          error: 'Access denied: only call participants can join this Agora channel.',
          code: 'call/not-participant',
        },
      };
    }

    if (callCheck.ended) {
      return {
        status: 409,
        body: {
          error: 'This call has already ended.',
          code: 'call/already-ended',
        },
      };
    }

    try {
      const { RtcRole, RtcTokenBuilder } = resolveAgoraTokenModule();
      const channelName = (rawChannel || callCheck.channelName || targetCallId).slice(0, 64);
      const token = RtcTokenBuilder.buildTokenWithUserAccount(
        appId,
        appCertificate,
        channelName,
        verifiedUser.uid,
        RtcRole.PUBLISHER,
        AGORA_TOKEN_TTL_SECONDS,
        AGORA_TOKEN_TTL_SECONDS
      );

      const expiresAt = Date.now() + AGORA_TOKEN_TTL_SECONDS * 1000;
      return {
        status: 200,
        body: {
          token,
          appId,
          channelName,
          callId: targetCallId,
          uid: verifiedUser.uid,
          userId: verifiedUser.uid,
          expiresInSeconds: AGORA_TOKEN_TTL_SECONDS,
          expiresAt,
        },
      };
    } catch (err) {
      console.error('[AgoraToken] Call token generation failed:', getErrorCode(err));
      return {
        status: 500,
        body: {
          error: 'Failed to generate call token on the server.',
          code: 'agora/token-generation-failed',
        },
      };
    }
  }

  // 4. Validate channelName (game room ID)
  if (!rawChannel || !VALID_CHANNEL_REGEX.test(rawChannel)) {
    return {
      status: 400,
      body: {
        error: 'A valid game room ID is required to join voice chat.',
        code: 'agora/invalid-channel',
      },
    };
  }

  const roomLookupId = normalizeRoomLookupId(rawChannel);
  if (!roomLookupId || !VALID_ROOM_ID_REGEX.test(roomLookupId)) {
    return {
      status: 400,
      body: {
        error: 'A valid game room ID is required to join voice chat.',
        code: 'agora/invalid-channel',
      },
    };
  }

  const explicitRoomRef = String(params.body.roomId || params.body.roomCode || '').trim();
  if (explicitRoomRef && normalizeRoomLookupId(explicitRoomRef) !== roomLookupId) {
    return {
      status: 400,
      body: {
        error: 'Channel name must match the target game room ID.',
        code: 'agora/channel-room-mismatch',
      },
    };
  }

  const gameType = String(params.body.gameType || '').trim().toLowerCase() || null;

  // 5. Verify caller is actually a player in that game room
  const inMemoryCheck = checkRegisteredRoomMembership(
    roomLookupId,
    verifiedUser.uid,
    gameType
  );

  let authorizedInRoom = inMemoryCheck.isMember;
  let roomFound = inMemoryCheck.found;

  if (!authorizedInRoom) {
    const remoteCheck = await verifyRemoteGameServerMembership(roomLookupId, rawToken, gameType);
    if (remoteCheck.found) {
      roomFound = true;
      authorizedInRoom = remoteCheck.isMember;
    }
  }

  if (!authorizedInRoom) {
    const firestoreCheck = await verifyFirestoreRoomMembership(
      roomLookupId,
      verifiedUser.uid,
      rawToken
    );
    if (firestoreCheck.found) {
      roomFound = true;
      authorizedInRoom = firestoreCheck.isMember;
    } else if (firestoreCheck.lookupFailed && !roomFound) {
      return {
        status: 503,
        body: {
          error: 'Could not verify game room membership right now. Please try again.',
          code: 'room/verification-unavailable',
        },
      };
    }
  }

  if (!roomFound) {
    return {
      status: 404,
      body: {
        error: `Game room "${roomLookupId || rawChannel}" was not found or has already ended.`,
        code: 'room/not-found',
      },
    };
  }

  if (!authorizedInRoom) {
    return {
      status: 403,
      body: {
        error: 'Access denied: only players inside this game room can get a voice token.',
        code: 'room/not-member',
      },
    };
  }

  // 6. Build 1-hour Agora RTC token bound strictly to the verified game room ID and Firebase UID
  try {
    const { RtcRole, RtcTokenBuilder } = resolveAgoraTokenModule();
    const channelName = roomLookupId;
    const token = RtcTokenBuilder.buildTokenWithUserAccount(
      appId,
      appCertificate,
      channelName,
      verifiedUser.uid,
      RtcRole.PUBLISHER,
      AGORA_TOKEN_TTL_SECONDS,
      AGORA_TOKEN_TTL_SECONDS
    );

    const expiresAt = Date.now() + AGORA_TOKEN_TTL_SECONDS * 1000;

    return {
      status: 200,
      body: {
        token,
        appId,
        channelName,
        roomId: roomLookupId,
        uid: verifiedUser.uid,
        userId: verifiedUser.uid,
        expiresInSeconds: AGORA_TOKEN_TTL_SECONDS,
        expiresAt,
      },
    };
  } catch (err) {
    console.error('[AgoraToken] Token generation failed:', getErrorCode(err));
    return {
      status: 500,
      body: {
        error: 'Failed to generate voice chat token on the server.',
        code: 'agora/token-generation-failed',
      },
    };
  }
}

