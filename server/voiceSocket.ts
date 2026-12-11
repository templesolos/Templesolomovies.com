import crypto from 'crypto';
import type express from 'express';
import type { Server as SocketIOServer, Socket } from 'socket.io';
import { resolveIceServersFromEnv } from './iceServers.ts';

export type VoiceGameType =
  | 'ludo'
  | 'whot'
  | 'football'
  | 'blocks'
  | 'ayo'
  | 'draughts'
  | 'dominoes'
  | 'pool'
  | 'mafia'
  | 'drawguess';
export type VoiceRoomMode = '1on1' | 'group' | 'team';
export type VoiceChannelScope = 'all' | 'team';
export type VoiceMicMode = 'open' | 'ptt';

export interface VerifiedCallerIdentity {
  uid: string;
  displayName?: string;
  email?: string;
}

export interface VoiceTokenPayload {
  uid: string;
  displayName: string;
  roomId: string;
  gameType: VoiceGameType;
  roomCode: string;
  mode: VoiceRoomMode;
  teamId: string | null;
  maxParticipants: number;
  isGuest: boolean;
  iat: number;
  exp: number;
}

export interface VoiceParticipantPublic {
  uid: string;
  displayName: string;
  teamId: string | null;
  channel: VoiceChannelScope;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  micMode: VoiceMicMode;
  joinedAt: number;
}

interface InternalVoiceParticipant extends VoiceParticipantPublic {
  socketId: string;
}

interface InternalVoiceRoom {
  roomId: string;
  gameType: VoiceGameType;
  roomCode: string;
  mode: VoiceRoomMode;
  participants: Map<string, InternalVoiceParticipant>;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
}

const VALID_GAME_TYPES = new Set<VoiceGameType>([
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
]);
const VALID_MODES = new Set<VoiceRoomMode>(['1on1', 'group', 'team']);
const ROOM_CODE_REGEX = /^[A-Z0-9_-]{3,32}$/;
const PLAYER_ID_REGEX = /^[a-zA-Z0-9:_-]{3,72}$/;
const TOKEN_TTL_MS = 15 * 60 * 1000;

// Ephemeral fallback secret prevents hardcoded literals if AGORA_APP_CERTIFICATE is unset
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): Buffer | string {
  const agoraCertificate = String(process.env.AGORA_APP_CERTIFICATE || '').trim();
  if (agoraCertificate.length >= 16) {
    // Derive a domain-separated HMAC key from AGORA_APP_CERTIFICATE so one server secret
    // powers both Agora RTC tokens and internal voice signaling tokens.
    return crypto
      .createHmac('sha256', agoraCertificate)
      .update('temple-cinema:voice-token-secret-v1')
      .digest();
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export function signVoiceRoomToken(payload: VoiceTokenPayload): string {
  const body = toBase64Url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(body).digest();
  return `${body}.${toBase64Url(sig)}`;
}

export function verifyVoiceRoomToken(token: string): VoiceTokenPayload | null {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sigB64] = parts;
  if (!body || !sigB64) return null;

  const expectedSig = crypto.createHmac('sha256', getSigningSecret()).update(body).digest();
  let actualSig: Buffer;
  try {
    actualSig = fromBase64Url(sigB64);
  } catch {
    return null;
  }

  if (actualSig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(actualSig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(fromBase64Url(body).toString('utf8')) as VoiceTokenPayload;
    if (
      !parsed ||
      typeof parsed.uid !== 'string' ||
      typeof parsed.roomId !== 'string' ||
      typeof parsed.exp !== 'number' ||
      !VALID_GAME_TYPES.has(parsed.gameType)
    ) {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sanitizeDisplayName(raw: unknown, fallback = 'Player'): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t<>]/g, ' ')
    .trim()
    .slice(0, 36);
  return cleaned || fallback;
}

function sanitizeRoomCode(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

function sanitizeTeamId(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
  return cleaned || null;
}

export function canParticipantsHearEachOther(
  roomMode: VoiceRoomMode,
  a: Pick<VoiceParticipantPublic, 'teamId' | 'channel'>,
  b: Pick<VoiceParticipantPublic, 'teamId' | 'channel'>
): boolean {
  if (roomMode !== 'team') return true;
  if (a.teamId && b.teamId && a.teamId === b.teamId) return true;
  return a.channel === 'all' && b.channel === 'all';
}

export function attachVoiceServer(
  app: express.Express,
  io: SocketIOServer,
  verifyFirebaseIdToken: (authHeader: string | undefined) => Promise<VerifiedCallerIdentity | null>
): void {
  // 1. Secure Server-Side Voice Token Endpoint
  app.post('/api/voice/token', async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      let verifiedUser: VerifiedCallerIdentity | null = null;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        verifiedUser = await verifyFirebaseIdToken(authHeader).catch(() => null);
        if (!verifiedUser) {
          res.status(401).json({ error: 'Invalid or expired authentication token.' });
          return;
        }
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;

      const rawGameType = String(body.gameType || '').trim().toLowerCase() as VoiceGameType;
      if (!VALID_GAME_TYPES.has(rawGameType)) {
        res.status(400).json({ error: 'Unsupported gameType. Use ludo, whot, football, or blocks.' });
        return;
      }

      const roomCode = sanitizeRoomCode(body.roomCode);
      if (!ROOM_CODE_REGEX.test(roomCode)) {
        res.status(400).json({ error: 'Invalid roomCode (3-32 alphanumeric chars).' });
        return;
      }

      const requestedMode = String(body.mode || 'group').trim().toLowerCase() as VoiceRoomMode;
      const mode: VoiceRoomMode = VALID_MODES.has(requestedMode)
        ? requestedMode
        : rawGameType === 'football'
          ? 'team'
          : 'group';

      const maxParticipants =
        mode === '1on1'
          ? 2
          : rawGameType === 'mafia' || rawGameType === 'drawguess'
            ? 12
            : 6;
      const teamId = mode === 'team' ? sanitizeTeamId(body.teamId) || 'home' : null;
      const defaultChannel: VoiceChannelScope = mode === 'team' ? 'team' : 'all';

      let uid: string;
      let isGuest = false;
      if (verifiedUser?.uid) {
        uid = verifiedUser.uid;
      } else {
        const rawGuestId = String(body.playerId || '').trim();
        if (!PLAYER_ID_REGEX.test(rawGuestId)) {
          res.status(401).json({ error: 'Sign in or provide a valid playerId to join voice.' });
          return;
        }
        uid = rawGuestId.startsWith('guest_') ? rawGuestId : `guest_${rawGuestId}`;
        isGuest = true;
      }

      const displayName = sanitizeDisplayName(
        body.displayName || verifiedUser?.displayName || 'Player'
      );
      const roomId = `voice:${rawGameType}:${roomCode}`;
      const now = Date.now();

      const payload: VoiceTokenPayload = {
        uid,
        displayName,
        roomId,
        gameType: rawGameType,
        roomCode,
        mode,
        teamId,
        maxParticipants,
        isGuest,
        iat: now,
        exp: now + TOKEN_TTL_MS,
      };

      const token = signVoiceRoomToken(payload);
      const iceServers = await resolveIceServersFromEnv();

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        token,
        roomId,
        uid,
        displayName,
        mode,
        teamId,
        defaultChannel,
        maxParticipants,
        expiresAt: payload.exp,
        iceServers,
      });
    } catch (err) {
      console.error('[Voice Token] Error issuing voice token:', err);
      res.status(500).json({ error: 'Failed to issue voice room token.' });
    }
  });

  // 2. Authoritative Socket.IO Voice Signaling Namespace
  const voiceNsp = io.of('/voice');
  const voiceRooms = new Map<string, InternalVoiceRoom>();
  const socketToRoomMap = new Map<string, { roomId: string; uid: string }>();

  function toPublicParticipants(room: InternalVoiceRoom): VoiceParticipantPublic[] {
    return Array.from(room.participants.values()).map((p) => ({
      uid: p.uid,
      displayName: p.displayName,
      teamId: p.teamId,
      channel: p.channel,
      muted: p.muted,
      deafened: p.deafened,
      speaking: p.speaking,
      micMode: p.micMode,
      joinedAt: p.joinedAt,
    }));
  }

  function broadcastParticipants(room: InternalVoiceRoom): void {
    voiceNsp.to(room.roomId).emit('voice:participants', {
      roomId: room.roomId,
      mode: room.mode,
      participants: toPublicParticipants(room),
    });
  }

  function removeSocketFromRoom(socket: Socket, reason: 'left' | 'disconnected' | 'replaced'): void {
    const binding = socketToRoomMap.get(socket.id);
    if (!binding) return;
    socketToRoomMap.delete(socket.id);

    const room = voiceRooms.get(binding.roomId);
    if (!room) return;

    const current = room.participants.get(binding.uid);
    if (current && current.socketId === socket.id) {
      room.participants.delete(binding.uid);
      socket.leave(room.roomId);
      voiceNsp.to(room.roomId).emit('voice:peer-left', {
        roomId: room.roomId,
        uid: binding.uid,
        reason,
      });
      broadcastParticipants(room);
    }

    if (room.participants.size === 0) {
      if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
      room.cleanupTimer = setTimeout(() => {
        const latest = voiceRooms.get(room.roomId);
        if (latest && latest.participants.size === 0) {
          voiceRooms.delete(room.roomId);
        }
      }, 30_000);
    }
  }

  voiceNsp.on('connection', (socket) => {
    socket.on(
      'voice:join',
      (payload: {
        token?: string;
        channel?: VoiceChannelScope;
        muted?: boolean;
        deafened?: boolean;
        micMode?: VoiceMicMode;
      }) => {
        const tokenData = verifyVoiceRoomToken(String(payload?.token || ''));
        if (!tokenData) {
          socket.emit('voice:error', {
            code: 'invalid_token',
            message: 'Voice token invalid or expired. Reconnecting...',
          });
          return;
        }

        // Leave any previous room this socket was holding
        removeSocketFromRoom(socket, 'left');

        let room = voiceRooms.get(tokenData.roomId);
        if (!room) {
          room = {
            roomId: tokenData.roomId,
            gameType: tokenData.gameType,
            roomCode: tokenData.roomCode,
            mode: tokenData.mode,
            participants: new Map(),
            cleanupTimer: null,
          };
          voiceRooms.set(tokenData.roomId, room);
        } else if (room.cleanupTimer) {
          clearTimeout(room.cleanupTimer);
          room.cleanupTimer = null;
        }

        // Room capacity guard (2 for 1v1, up to 6 for group/team)
        const alreadySeated = room.participants.get(tokenData.uid);
        if (!alreadySeated && room.participants.size >= tokenData.maxParticipants) {
          socket.emit('voice:error', {
            code: 'room_full',
            message: `Voice channel is full (max ${tokenData.maxParticipants} players).`,
          });
          return;
        }

        // Evict stale socket if same player reconnected quickly
        if (alreadySeated && alreadySeated.socketId !== socket.id) {
          const oldSock = voiceNsp.sockets.get(alreadySeated.socketId);
          socketToRoomMap.delete(alreadySeated.socketId);
          oldSock?.leave(room.roomId);
          oldSock?.emit('voice:replaced', { roomId: room.roomId });
        }

        const requestedChannel: VoiceChannelScope =
          room.mode === 'team' && payload?.channel === 'all'
            ? 'all'
            : room.mode === 'team'
              ? 'team'
              : 'all';

        const participant: InternalVoiceParticipant = {
          uid: tokenData.uid,
          displayName: tokenData.displayName,
          teamId: tokenData.teamId,
          channel: requestedChannel,
          muted: Boolean(payload?.muted),
          deafened: Boolean(payload?.deafened),
          speaking: false,
          micMode: payload?.micMode === 'ptt' ? 'ptt' : 'open',
          joinedAt: Date.now(),
          socketId: socket.id,
        };

        room.participants.set(tokenData.uid, participant);
        socketToRoomMap.set(socket.id, { roomId: room.roomId, uid: tokenData.uid });
        void socket.join(room.roomId);

        socket.emit('voice:joined', {
          roomId: room.roomId,
          uid: tokenData.uid,
          mode: room.mode,
          teamId: tokenData.teamId,
          channel: participant.channel,
          participants: toPublicParticipants(room),
        });

        broadcastParticipants(room);
      }
    );

    socket.on(
      'voice:state',
      (payload: {
        muted?: boolean;
        deafened?: boolean;
        speaking?: boolean;
        micMode?: VoiceMicMode;
      }) => {
        const binding = socketToRoomMap.get(socket.id);
        if (!binding) return;
        const room = voiceRooms.get(binding.roomId);
        const me = room?.participants.get(binding.uid);
        if (!room || !me) return;

        if (typeof payload?.muted === 'boolean') me.muted = payload.muted;
        if (typeof payload?.deafened === 'boolean') me.deafened = payload.deafened;
        if (typeof payload?.speaking === 'boolean') me.speaking = payload.speaking && !me.muted;
        if (payload?.micMode === 'open' || payload?.micMode === 'ptt') {
          me.micMode = payload.micMode;
        }

        broadcastParticipants(room);
      }
    );

    socket.on('voice:set-channel', (payload: { channel?: VoiceChannelScope }) => {
      const binding = socketToRoomMap.get(socket.id);
      if (!binding) return;
      const room = voiceRooms.get(binding.roomId);
      const me = room?.participants.get(binding.uid);
      if (!room || !me) return;

      const nextChannel: VoiceChannelScope =
        room.mode === 'team' && payload?.channel === 'team' ? 'team' : 'all';
      if (me.channel !== nextChannel) {
        me.channel = nextChannel;
        broadcastParticipants(room);
      }
    });

    socket.on(
      'voice:signal',
      (payload: {
        toUid?: string;
        signalType?: 'offer' | 'answer' | 'ice';
        data?: unknown;
      }) => {
        const binding = socketToRoomMap.get(socket.id);
        if (!binding) return;
        const room = voiceRooms.get(binding.roomId);
        const sender = room?.participants.get(binding.uid);
        if (!room || !sender) return;

        const targetUid = String(payload?.toUid || '').trim();
        if (!targetUid || targetUid === sender.uid) return;
        const target = room.participants.get(targetUid);
        if (!target) return;

        // Enforce Football team-only audio isolation on server signaling
        if (!canParticipantsHearEachOther(room.mode, sender, target)) {
          return;
        }

        if (
          payload?.signalType !== 'offer' &&
          payload?.signalType !== 'answer' &&
          payload?.signalType !== 'ice'
        ) {
          return;
        }

        voiceNsp.to(target.socketId).emit('voice:signal', {
          roomId: room.roomId,
          fromUid: sender.uid,
          signalType: payload.signalType,
          data: payload.data,
        });
      }
    );

    socket.on('voice:leave', () => {
      removeSocketFromRoom(socket, 'left');
    });

    socket.on('disconnect', () => {
      removeSocketFromRoom(socket, 'disconnected');
    });
  });
}
