export type RegisteredVoiceGameType =
  | 'ludo'
  | 'whot'
  | 'football'
  | 'blocks'
  | 'runner'
  | 'ayo'
  | 'draughts'
  | 'dominoes'
  | 'pool'
  | 'mafia'
  | 'drawguess';

interface RegisteredRoomRecord {
  roomCode: string;
  gameType: string;
  memberUids: Set<string>;
  updatedAt: number;
}

const activeRooms = new Map<string, RegisteredRoomRecord>();

function normalizeRoomCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

function makeRegistryKey(gameType: string, roomCode: string): string {
  return `${String(gameType || 'game').trim().toLowerCase()}:${normalizeRoomCode(roomCode)}`;
}

export function registerGameRoomMembers(
  gameType: RegisteredVoiceGameType | string,
  roomCode: string,
  memberUids: Iterable<string>
): void {
  const cleanCode = normalizeRoomCode(roomCode);
  if (!cleanCode) return;

  const uidSet = new Set<string>();
  for (const raw of memberUids) {
    const clean = String(raw || '').trim();
    if (clean) uidSet.add(clean);
  }

  const key = makeRegistryKey(gameType, cleanCode);
  if (uidSet.size === 0) {
    activeRooms.delete(key);
    return;
  }

  activeRooms.set(key, {
    roomCode: cleanCode,
    gameType: String(gameType || 'game').trim().toLowerCase(),
    memberUids: uidSet,
    updatedAt: Date.now(),
  });
}

export function unregisterGameRoom(
  gameType: RegisteredVoiceGameType | string,
  roomCode: string
): void {
  const cleanCode = normalizeRoomCode(roomCode);
  if (!cleanCode) return;
  activeRooms.delete(makeRegistryKey(gameType, cleanCode));
}

export function checkRegisteredRoomMembership(
  roomCode: string,
  uid: string,
  gameType?: string | null
): { found: boolean; isMember: boolean } {
  const cleanCode = normalizeRoomCode(roomCode);
  const cleanUid = String(uid || '').trim();
  if (!cleanCode || !cleanUid) {
    return { found: false, isMember: false };
  }

  const normalizedType = String(gameType || '').trim().toLowerCase();
  if (normalizedType) {
    const exact = activeRooms.get(makeRegistryKey(normalizedType, cleanCode));
    if (exact) {
      return { found: true, isMember: exact.memberUids.has(cleanUid) };
    }
  }

  let foundAny = false;
  for (const record of activeRooms.values()) {
    if (record.roomCode === cleanCode) {
      foundAny = true;
      if (record.memberUids.has(cleanUid)) {
        return { found: true, isMember: true };
      }
    }
  }

  return { found: foundAny, isMember: false };
}
