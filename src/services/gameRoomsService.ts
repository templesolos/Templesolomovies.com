import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, getFreshIdToken, waitForAuthReady } from '../lib/firebase';
import { getGameServerUrl, resolveApiUrl } from './cloudinary';
import type { ArcadeGameId, ArcadeRoomParticipant } from '../types/cinema';

export type GameRoomTransport = 'online' | 'bluetooth';
export type GameRoomEventKind = 'state' | 'signal';

export interface GameRoomParticipantRecord extends ArcadeRoomParticipant {
  avatarId?: string;
}

export interface GameRoomDocument {
  roomCode: string;
  gameId: ArcadeGameId;
  hostUserId: string;
  hostName: string;
  participantUids: string[];
  participants: GameRoomParticipantRecord[];
  transport: GameRoomTransport;
  offerSdp?: string;
  answerSdp?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface GameRoomEventRecord {
  eventId: string;
  roomCode: string;
  gameId: ArcadeGameId;
  senderUid: string;
  senderName: string;
  kind: GameRoomEventKind;
  payloadJson: string;
  createdAtMs: number;
}

export interface CodedGameError extends Error {
  code: string;
}

const VALID_GAME_IDS = new Set<ArcadeGameId>(['ludo', 'runner', 'football', 'blocks', 'whot']);
const ROOM_CODE_REGEX = /^[A-Z0-9_-]{4,24}$/;
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DEFAULT_GAME_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.relay.metered.ca:80' },
];

export function shouldUseFirestoreGameMode(): boolean {
  return !getGameServerUrl();
}

export function normalizeGameRoomCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
}

export function isValidGameRoomCode(code: string): boolean {
  return ROOM_CODE_REGEX.test(code);
}

export function generateGameRoomCode(length = 4): string {
  const safeLen = Math.max(4, Math.min(24, length));
  let out = '';
  for (let i = 0; i < safeLen; i += 1) {
    out += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return out;
}

export function createCodedGameError(code: string, message: string): CodedGameError {
  const err = new Error(message) as CodedGameError;
  err.code = code || 'unknown';
  return err;
}

export function extractGameErrorDetails(err: unknown): { code: string; message: string } {
  if (err && typeof err === 'object') {
    const rawCode = (err as { code?: unknown }).code;
    const rawMessage = (err as { message?: unknown }).message;
    const code = typeof rawCode === 'string' && rawCode.trim() ? rawCode.trim() : 'unknown';
    let message =
      typeof rawMessage === 'string' && rawMessage.trim()
        ? rawMessage.trim()
        : 'Game room operation failed.';

    // Map common Firestore / Auth error codes to clear player messages while preserving real error info
    if (code === 'permission-denied' || /missing or insufficient permissions/i.test(message)) {
      message =
        'Room access denied (permission-denied). Make sure you are signed in and listed in this room.';
    } else if (code === 'unavailable') {
      message = 'Game network temporarily unavailable. Check your connection and retry.';
    } else if (code === 'unauthenticated' || code === 'auth/not-authenticated') {
      message = 'Please log in to your Temple Cinema account to use Online 2-Player rooms.';
    }
    return { code, message };
  }
  const fallback = typeof err === 'string' && err.trim() ? err.trim() : 'Game room operation failed.';
  return { code: 'unknown', message: fallback };
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    try {
      return (val as { toMillis: () => number }).toMillis();
    } catch {
      return Date.now();
    }
  }
  return Date.now();
}

function sanitizeDisplayName(name: string, fallback = 'Player'): string {
  const cleaned = String(name || '').trim().slice(0, 40);
  return cleaned.length >= 1 ? cleaned : fallback;
}

function sanitizeEventId(): string {
  const rand = Math.random().toString(36).replace(/[^a-z0-9]/g, '').slice(0, 8) || 'ev';
  return `evt_${Date.now()}_${rand}`.slice(0, 64);
}

function mapGameRoomDoc(id: string, data: Record<string, unknown>): GameRoomDocument {
  const rawGameId = String(data.gameId || 'football');
  const gameId: ArcadeGameId = VALID_GAME_IDS.has(rawGameId as ArcadeGameId)
    ? (rawGameId as ArcadeGameId)
    : 'football';
  const rawParticipants = Array.isArray(data.participants) ? data.participants : [];
  const participants: GameRoomParticipantRecord[] = rawParticipants
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
    .map((p, idx): GameRoomParticipantRecord => {
      const transport: GameRoomTransport = p.transport === 'bluetooth' ? 'bluetooth' : 'online';
      return {
        userId: String(p.userId || ''),
        username: sanitizeDisplayName(String(p.username || 'Player')),
        seatIndex: typeof p.seatIndex === 'number' ? p.seatIndex : idx,
        transport,
        ...(typeof p.avatarId === 'string' && p.avatarId ? { avatarId: p.avatarId } : {}),
      };
    })
    .slice(0, 4);

  const participantUids = Array.isArray(data.participantUids)
    ? data.participantUids.map((u) => String(u)).filter(Boolean).slice(0, 4)
    : [];

  return {
    roomCode: String(data.roomCode || id),
    gameId,
    hostUserId: String(data.hostUserId || ''),
    hostName: sanitizeDisplayName(String(data.hostName || 'Host')),
    participantUids,
    participants,
    transport: data.transport === 'bluetooth' ? 'bluetooth' : 'online',
    ...(typeof data.offerSdp === 'string' ? { offerSdp: data.offerSdp } : {}),
    ...(typeof data.answerSdp === 'string' ? { answerSdp: data.answerSdp } : {}),
    createdAtMs: toMillis(data.createdAt),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

function mapGameEventDoc(id: string, data: Record<string, unknown>): GameRoomEventRecord {
  const rawGameId = String(data.gameId || 'football');
  const gameId: ArcadeGameId = VALID_GAME_IDS.has(rawGameId as ArcadeGameId)
    ? (rawGameId as ArcadeGameId)
    : 'football';
  return {
    eventId: String(data.eventId || id),
    roomCode: String(data.roomCode || ''),
    gameId,
    senderUid: String(data.senderUid || ''),
    senderName: sanitizeDisplayName(String(data.senderName || 'Player')),
    kind: data.kind === 'signal' ? 'signal' : 'state',
    payloadJson: typeof data.payloadJson === 'string' ? data.payloadJson : '{}',
    createdAtMs: toMillis(data.createdAt),
  };
}

async function requireSignedInUid(): Promise<string> {
  await waitForAuthReady();
  const user = auth.currentUser;
  if (!user?.uid) {
    throw createCodedGameError(
      'auth/not-authenticated',
      'Please log in to your Temple Cinema account to play Online 2-Player rooms.'
    );
  }
  await getFreshIdToken(false).catch(() => null);
  return user.uid;
}

export async function createGameRoom(params: {
  roomCode?: string;
  gameId: ArcadeGameId;
  hostName: string;
  avatarId?: string;
  transport?: GameRoomTransport;
  offerSdp?: string;
}): Promise<GameRoomDocument> {
  try {
    const uid = await requireSignedInUid();
    const hostName = sanitizeDisplayName(params.hostName, 'Striker');
    const transport: GameRoomTransport = params.transport === 'bluetooth' ? 'bluetooth' : 'online';

    let chosenCode = params.roomCode ? normalizeGameRoomCode(params.roomCode) : '';
    if (chosenCode && !isValidGameRoomCode(chosenCode)) {
      throw createCodedGameError(
        'game/invalid-room-code',
        'Room code must be 4 to 24 characters (uppercase letters, numbers, _ or -).'
      );
    }

    if (!chosenCode) {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const candidate = generateGameRoomCode(4);
        const snap = await getDoc(doc(db, 'gameRooms', candidate));
        if (!snap.exists()) {
          chosenCode = candidate;
          break;
        }
      }
      if (!chosenCode) {
        chosenCode = `${generateGameRoomCode(3)}${Math.floor(10 + Math.random() * 89)}`;
      }
    }

    const participant: GameRoomParticipantRecord = {
      userId: uid,
      username: hostName,
      seatIndex: 0,
      transport,
      ...(params.avatarId ? { avatarId: params.avatarId } : {}),
    };

    const payload: Record<string, unknown> = {
      roomCode: chosenCode,
      gameId: params.gameId,
      hostUserId: uid,
      hostName,
      participantUids: [uid],
      participants: [participant],
      transport,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (typeof params.offerSdp === 'string' && params.offerSdp.length > 0) {
      if (params.offerSdp.length > 16000) {
        throw createCodedGameError('game/sdp-too-large', 'WebRTC offer exceeds 16,000 characters.');
      }
      payload.offerSdp = params.offerSdp;
    }

    await setDoc(doc(db, 'gameRooms', chosenCode), payload);

    return {
      roomCode: chosenCode,
      gameId: params.gameId,
      hostUserId: uid,
      hostName,
      participantUids: [uid],
      participants: [participant],
      transport,
      ...(typeof params.offerSdp === 'string' && params.offerSdp ? { offerSdp: params.offerSdp } : {}),
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    };
  } catch (err) {
    const { code, message } = extractGameErrorDetails(err);
    console.error(code, message);
    throw createCodedGameError(code, message);
  }
}

export async function joinGameRoom(params: {
  roomCode: string;
  expectedGameId: ArcadeGameId;
  playerName: string;
  avatarId?: string;
  transport?: GameRoomTransport;
  maxPlayers?: number;
}): Promise<GameRoomDocument> {
  try {
    const uid = await requireSignedInUid();
    const cleanCode = normalizeGameRoomCode(params.roomCode);
    if (!isValidGameRoomCode(cleanCode)) {
      throw createCodedGameError(
        'game/invalid-room-code',
        'Enter a valid room code (4–24 characters: letters, numbers, _ or -).'
      );
    }

    const roomRef = doc(db, 'gameRooms', cleanCode);
    const snap = await getDoc(roomRef);
    if (!snap.exists()) {
      throw createCodedGameError('not-found', `Room "${cleanCode}" was not found or has ended.`);
    }

    const existing = mapGameRoomDoc(snap.id, snap.data() as Record<string, unknown>);
    if (existing.gameId !== params.expectedGameId) {
      throw createCodedGameError(
        'game/wrong-game',
        `Room "${cleanCode}" is for ${existing.gameId}, not ${params.expectedGameId}.`
      );
    }

    const maxPlayers = Math.max(2, Math.min(4, params.maxPlayers ?? 4));
    const cleanPlayerName = sanitizeDisplayName(params.playerName, 'Player');
    const transport: GameRoomTransport = params.transport === 'bluetooth' ? 'bluetooth' : 'online';

    const alreadyIdx = existing.participants.findIndex((p) => p.userId === uid);
    const alreadyInUids = existing.participantUids.includes(uid);

    if (!alreadyInUids && existing.participantUids.length >= maxPlayers) {
      throw createCodedGameError('game/room-full', `Room "${cleanCode}" is already full.`);
    }

    const nextUids = alreadyInUids
      ? existing.participantUids.slice(0, 4)
      : [...existing.participantUids, uid].slice(0, 4);

    let nextParticipants: GameRoomParticipantRecord[];
    if (alreadyIdx >= 0) {
      nextParticipants = existing.participants.map((p, idx) =>
        idx === alreadyIdx
          ? {
              ...p,
              username: cleanPlayerName,
              transport,
              ...(params.avatarId ? { avatarId: params.avatarId } : {}),
            }
          : p
      );
    } else {
      nextParticipants = [
        ...existing.participants,
        {
          userId: uid,
          username: cleanPlayerName,
          seatIndex: existing.participants.length,
          transport,
          ...(params.avatarId ? { avatarId: params.avatarId } : {}),
        },
      ].slice(0, 4);
    }

    // Preserve createdAt, roomCode, gameId untouched per firestore.rules; update only participants + updatedAt
    await updateDoc(roomRef, {
      participantUids: nextUids,
      participants: nextParticipants,
      updatedAt: serverTimestamp(),
    });

    return {
      ...existing,
      participantUids: nextUids,
      participants: nextParticipants,
      updatedAtMs: Date.now(),
    };
  } catch (err) {
    const { code, message } = extractGameErrorDetails(err);
    console.error(code, message);
    throw createCodedGameError(code, message);
  }
}

export async function updateGameRoomSdp(params: {
  roomCode: string;
  offerSdp?: string;
  answerSdp?: string;
}): Promise<void> {
  try {
    await requireSignedInUid();
    const cleanCode = normalizeGameRoomCode(params.roomCode);
    if (!isValidGameRoomCode(cleanCode)) {
      throw createCodedGameError('game/invalid-room-code', 'Invalid room code.');
    }

    const updateFields: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (typeof params.offerSdp === 'string') {
      if (params.offerSdp.length > 16000) {
        throw createCodedGameError('game/sdp-too-large', 'offerSdp exceeds 16,000 characters.');
      }
      updateFields.offerSdp = params.offerSdp;
    }
    if (typeof params.answerSdp === 'string') {
      if (params.answerSdp.length > 16000) {
        throw createCodedGameError('game/sdp-too-large', 'answerSdp exceeds 16,000 characters.');
      }
      updateFields.answerSdp = params.answerSdp;
    }

    // Keep createdAt, roomCode, gameId unchanged
    await updateDoc(doc(db, 'gameRooms', cleanCode), updateFields);
  } catch (err) {
    const { code, message } = extractGameErrorDetails(err);
    console.error(code, message);
    throw createCodedGameError(code, message);
  }
}

export async function leaveOrDeleteGameRoom(roomCode: string): Promise<void> {
  try {
    await waitForAuthReady();
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const cleanCode = normalizeGameRoomCode(roomCode);
    if (!isValidGameRoomCode(cleanCode)) return;

    const roomRef = doc(db, 'gameRooms', cleanCode);
    const snap = await getDoc(roomRef);
    if (!snap.exists()) return;

    const room = mapGameRoomDoc(snap.id, snap.data() as Record<string, unknown>);
    const remainingUids = room.participantUids.filter((id) => id !== uid);
    const remainingParticipants = room.participants.filter((p) => p.userId !== uid);

    if (room.hostUserId === uid || remainingUids.length === 0) {
      if (room.hostUserId === uid) {
        await deleteDoc(roomRef);
      }
      return;
    }

    await updateDoc(roomRef, {
      participantUids: remainingUids,
      participants: remainingParticipants,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    const { code, message } = extractGameErrorDetails(err);
    console.error(code, message);
  }
}

export async function publishGameRoomEvent(params: {
  roomCode: string;
  gameId: ArcadeGameId;
  senderName: string;
  kind: GameRoomEventKind;
  payload: Record<string, unknown>;
}): Promise<string> {
  try {
    const uid = await requireSignedInUid();
    const cleanCode = normalizeGameRoomCode(params.roomCode);
    if (!isValidGameRoomCode(cleanCode)) {
      throw createCodedGameError('game/invalid-room-code', 'Invalid room code.');
    }

    const payloadJson = JSON.stringify(params.payload);
    if (payloadJson.length < 2 || payloadJson.length > 16000) {
      throw createCodedGameError(
        'game/invalid-payload-size',
        `Event payload (${payloadJson.length} chars) must be between 2 and 16,000 characters.`
      );
    }

    const eventId = sanitizeEventId();
    const senderName = sanitizeDisplayName(params.senderName, 'Player');

    await setDoc(doc(db, 'gameRooms', cleanCode, 'events', eventId), {
      eventId,
      roomCode: cleanCode,
      gameId: params.gameId,
      senderUid: uid,
      senderName,
      kind: params.kind,
      payloadJson,
      createdAt: serverTimestamp(),
    });

    return eventId;
  } catch (err) {
    const { code, message } = extractGameErrorDetails(err);
    console.error(code, message);
    throw createCodedGameError(code, message);
  }
}

export function subscribeGameRoom(
  roomCode: string,
  onData: (room: GameRoomDocument | null) => void,
  onError: (err: CodedGameError) => void
): () => void {
  const cleanCode = normalizeGameRoomCode(roomCode);
  if (!isValidGameRoomCode(cleanCode)) {
    onError(createCodedGameError('game/invalid-room-code', 'Invalid room code.'));
    return () => {};
  }

  return onSnapshot(
    doc(db, 'gameRooms', cleanCode),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(mapGameRoomDoc(snap.id, snap.data() as Record<string, unknown>));
    },
    (err) => {
      const { code, message } = extractGameErrorDetails(err);
      console.error(code, message);
      onError(createCodedGameError(code, message));
    }
  );
}

export function subscribeGameRoomEvents(
  roomCode: string,
  onEvents: (events: GameRoomEventRecord[]) => void,
  onError: (err: CodedGameError) => void
): () => void {
  const cleanCode = normalizeGameRoomCode(roomCode);
  if (!isValidGameRoomCode(cleanCode)) {
    onError(createCodedGameError('game/invalid-room-code', 'Invalid room code.'));
    return () => {};
  }

  const q = query(
    collection(db, 'gameRooms', cleanCode, 'events'),
    orderBy('createdAt', 'asc')
  );

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => mapGameEventDoc(d.id, d.data() as Record<string, unknown>));
      onEvents(list);
    },
    (err) => {
      const { code, message } = extractGameErrorDetails(err);
      console.error(code, message);
      onError(createCodedGameError(code, message));
    }
  );
}

/**
 * Matchmaking helper that pairs 2 players without requiring `list` on `gameRooms`
 * (since firestore.rules sets `allow list: if false` on `/gameRooms/{roomId}`).
 * Uses a deterministic lobby slot doc (`FB_QM_PENALTY` / `FB_QM_FREEKICK`) to hand off
 * a fresh 4-letter private room code.
 */
export async function findOrCreateQuickMatchRoom(params: {
  lobbySlotCode: string;
  gameId: ArcadeGameId;
  playerName: string;
  avatarId?: string;
}): Promise<{ status: 'matched' | 'waiting'; room: GameRoomDocument; lobbySlotCode: string }> {
  try {
    const uid = await requireSignedInUid();
    const slotCode = normalizeGameRoomCode(params.lobbySlotCode);
    if (!isValidGameRoomCode(slotCode)) {
      throw createCodedGameError('game/invalid-room-code', 'Invalid matchmaking slot code.');
    }

    const playerName = sanitizeDisplayName(params.playerName, 'Striker');
    const slotRef = doc(db, 'gameRooms', slotCode);
    const slotSnap = await getDoc(slotRef);

    if (slotSnap.exists()) {
      const slotData = mapGameRoomDoc(slotSnap.id, slotSnap.data() as Record<string, unknown>);
      const isFresh = Date.now() - slotData.updatedAtMs < 90_000;
      const waitingHost = slotData.participantUids.length === 1 && slotData.participantUids[0] !== uid;

      if (isFresh && waitingHost && slotData.offerSdp) {
        let advertisedCode = '';
        try {
          const parsed = JSON.parse(slotData.offerSdp) as { matchRoomCode?: unknown };
          if (typeof parsed.matchRoomCode === 'string') {
            advertisedCode = normalizeGameRoomCode(parsed.matchRoomCode);
          }
        } catch {
          advertisedCode = '';
        }

        if (isValidGameRoomCode(advertisedCode)) {
          const targetSnap = await getDoc(doc(db, 'gameRooms', advertisedCode));
          if (targetSnap.exists()) {
            const targetRoom = mapGameRoomDoc(
              targetSnap.id,
              targetSnap.data() as Record<string, unknown>
            );
            if (targetRoom.participantUids.length === 1 && !targetRoom.participantUids.includes(uid)) {
              // Claim the lobby slot first so a 3rd player won't race into the same room
              await updateDoc(slotRef, {
                participantUids: [...slotData.participantUids, uid].slice(0, 4),
                participants: [
                  ...slotData.participants,
                  {
                    userId: uid,
                    username: playerName,
                    seatIndex: 1,
                    transport: 'online',
                    ...(params.avatarId ? { avatarId: params.avatarId } : {}),
                  },
                ].slice(0, 4),
                updatedAt: serverTimestamp(),
              }).catch(() => {});

              const joinedRoom = await joinGameRoom({
                roomCode: advertisedCode,
                expectedGameId: params.gameId,
                playerName,
                avatarId: params.avatarId,
                maxPlayers: 2,
              });
              return { status: 'matched', room: joinedRoom, lobbySlotCode: slotCode };
            }
          }
        }
      }
    }

    // No active waiting opponent -> create a clean private room and advertise it in the lobby slot
    const newRoom = await createGameRoom({
      gameId: params.gameId,
      hostName: playerName,
      avatarId: params.avatarId,
      transport: 'online',
    });

    const offerPayload = JSON.stringify({
      matchRoomCode: newRoom.roomCode,
      createdAtMs: Date.now(),
    });

    const myParticipant: GameRoomParticipantRecord = {
      userId: uid,
      username: playerName,
      seatIndex: 0,
      transport: 'online',
      ...(params.avatarId ? { avatarId: params.avatarId } : {}),
    };

    if (!slotSnap.exists()) {
      await setDoc(slotRef, {
        roomCode: slotCode,
        gameId: params.gameId,
        hostUserId: uid,
        hostName: playerName,
        participantUids: [uid],
        participants: [myParticipant],
        transport: 'online',
        offerSdp: offerPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      // Preserve createdAt, roomCode, gameId unchanged
      await updateDoc(slotRef, {
        hostUserId: uid,
        hostName: playerName,
        participantUids: [uid],
        participants: [myParticipant],
        transport: 'online',
        offerSdp: offerPayload,
        answerSdp: deleteField(),
        updatedAt: serverTimestamp(),
      });
    }

    return { status: 'waiting', room: newRoom, lobbySlotCode: slotCode };
  } catch (err) {
    const { code, message } = extractGameErrorDetails(err);
    console.error(code, message);
    throw createCodedGameError(code, message);
  }
}

export async function fetchGameIceServers(): Promise<RTCIceServer[]> {
  try {
    const token = await getFreshIdToken(false).catch(() => null);
    if (!token) return DEFAULT_GAME_ICE_SERVERS;
    const res = await fetch(resolveApiUrl('/api/ice-servers'), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return DEFAULT_GAME_ICE_SERVERS;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return DEFAULT_GAME_ICE_SERVERS;
    const data = (await res.json()) as { iceServers?: RTCIceServer[] };
    if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
      return data.iceServers;
    }
  } catch {
    // Gracefully fall back to public STUN servers when /api/ice-servers is unavailable
  }
  return DEFAULT_GAME_ICE_SERVERS;
}

export class GameWebRtcPeer {
  private readonly roomCode: string;
  private readonly gameId: ArcadeGameId;
  private readonly myUid: string;
  private readonly myName: string;
  private readonly isHost: boolean;
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private pendingRemoteCandidates: RTCIceCandidateInit[] = [];
  private remoteDescriptionSet = false;
  private offerSent = false;
  private answerSent = false;
  private closed = false;
  private seenSignalIds = new Set<string>();
  private onMessageCb: (rawJson: string) => void;
  private onStateCb?: (connected: boolean) => void;
  private onErrorCb?: (err: CodedGameError) => void;

  constructor(params: {
    roomCode: string;
    gameId: ArcadeGameId;
    myUid: string;
    myName: string;
    isHost: boolean;
    onMessage: (rawJson: string) => void;
    onConnectionChange?: (connected: boolean) => void;
    onError?: (err: CodedGameError) => void;
  }) {
    this.roomCode = normalizeGameRoomCode(params.roomCode);
    this.gameId = params.gameId;
    this.myUid = params.myUid;
    this.myName = sanitizeDisplayName(params.myName, 'Player');
    this.isHost = params.isHost;
    this.onMessageCb = params.onMessage;
    this.onStateCb = params.onConnectionChange;
    this.onErrorCb = params.onError;
  }

  public isDataChannelOpen(): boolean {
    return this.channel?.readyState === 'open';
  }

  private async ensurePeerConnection(): Promise<RTCPeerConnection | null> {
    if (this.closed || typeof RTCPeerConnection === 'undefined') return null;
    if (this.pc) return this.pc;

    const iceServers = await fetchGameIceServers();
    if (this.closed) return null;

    const pc = new RTCPeerConnection({ iceServers });
    this.pc = pc;

    pc.onicecandidate = (ev) => {
      if (!ev.candidate || this.closed) return;
      const candJson = ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate;
      void publishGameRoomEvent({
        roomCode: this.roomCode,
        gameId: this.gameId,
        senderName: this.myName,
        kind: 'signal',
        payload: {
          signalType: 'ice',
          candidate: candJson,
        },
      }).catch((err) => {
        const { code, message } = extractGameErrorDetails(err);
        console.error(code, message);
      });
    };

    pc.onconnectionstatechange = () => {
      if (this.closed) return;
      if (pc.connectionState === 'connected') {
        this.onStateCb?.(true);
      } else if (
        pc.connectionState === 'failed' ||
        pc.connectionState === 'closed' ||
        pc.connectionState === 'disconnected'
      ) {
        this.onStateCb?.(false);
      }
    };

    if (this.isHost) {
      const dc = pc.createDataChannel(`temple-${this.gameId}`, { ordered: true });
      this.wireChannel(dc);
    } else {
      pc.ondatachannel = (ev) => {
        this.wireChannel(ev.channel);
      };
    }

    return pc;
  }

  private wireChannel(dc: RTCDataChannel) {
    this.channel = dc;
    dc.onopen = () => {
      if (!this.closed) this.onStateCb?.(true);
    };
    dc.onclose = () => {
      if (!this.closed) this.onStateCb?.(false);
    };
    dc.onerror = () => {
      if (!this.closed) this.onStateCb?.(false);
    };
    dc.onmessage = (ev) => {
      if (this.closed) return;
      const raw = typeof ev.data === 'string' ? ev.data : '';
      if (raw) this.onMessageCb(raw);
    };
  }

  private async flushCandidateQueue() {
    if (!this.pc || !this.remoteDescriptionSet) return;
    const queued = [...this.pendingRemoteCandidates];
    this.pendingRemoteCandidates = [];
    for (const c of queued) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore stale candidate
      }
    }
  }

  public async handleRoomUpdate(room: GameRoomDocument): Promise<void> {
    if (this.closed) return;
    try {
      // Only start WebRTC negotiation once at least 2 players are in the room
      if (room.participantUids.length < 2) return;

      if (this.isHost) {
        if (!this.offerSent && !room.offerSdp) {
          this.offerSent = true;
          const pc = await this.ensurePeerConnection();
          if (!pc || this.closed) return;
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          const sdpJson = JSON.stringify({ type: offer.type, sdp: offer.sdp });
          if (sdpJson.length <= 16000) {
            await updateGameRoomSdp({
              roomCode: this.roomCode,
              offerSdp: sdpJson,
            });
          }
        } else if (room.answerSdp && !this.remoteDescriptionSet && this.pc) {
          const answer = JSON.parse(room.answerSdp) as RTCSessionDescriptionInit;
          await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
          this.remoteDescriptionSet = true;
          await this.flushCandidateQueue();
        }
      } else if (room.offerSdp && !this.answerSent) {
        this.answerSent = true;
        const pc = await this.ensurePeerConnection();
        if (!pc || this.closed) return;
        const offer = JSON.parse(room.offerSdp) as RTCSessionDescriptionInit;
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        this.remoteDescriptionSet = true;
        await this.flushCandidateQueue();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        const sdpJson = JSON.stringify({ type: answer.type, sdp: answer.sdp });
        if (sdpJson.length <= 16000) {
          await updateGameRoomSdp({
            roomCode: this.roomCode,
            answerSdp: sdpJson,
          });
        }
      }
    } catch (err) {
      const { code, message } = extractGameErrorDetails(err);
      console.error(code, message);
      this.onErrorCb?.(createCodedGameError(code, message));
    }
  }

  public async handleSignalEvent(event: GameRoomEventRecord): Promise<void> {
    if (this.closed || event.kind !== 'signal' || event.senderUid === this.myUid) return;
    if (this.seenSignalIds.has(event.eventId)) return;
    this.seenSignalIds.add(event.eventId);

    try {
      const parsed = JSON.parse(event.payloadJson) as {
        signalType?: string;
        candidate?: RTCIceCandidateInit;
      };
      if (parsed?.signalType === 'ice' && parsed.candidate) {
        if (this.pc && this.remoteDescriptionSet) {
          await this.pc.addIceCandidate(new RTCIceCandidate(parsed.candidate)).catch(() => {});
        } else {
          this.pendingRemoteCandidates.push(parsed.candidate);
        }
      }
    } catch {
      // Ignore malformed signal payload
    }
  }

  public sendData(payload: Record<string, unknown>): boolean {
    if (this.closed || this.channel?.readyState !== 'open') return false;
    try {
      this.channel.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  public close(): void {
    this.closed = true;
    try {
      this.channel?.close();
    } catch {
      // ignore
    }
    this.channel = null;
    try {
      this.pc?.close();
    } catch {
      // ignore
    }
    this.pc = null;
    this.pendingRemoteCandidates = [];
    this.seenSignalIds.clear();
  }
}
