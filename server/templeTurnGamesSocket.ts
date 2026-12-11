import type { Namespace, Server as SocketIOServer, Socket } from 'socket.io';
import { registerGameRoomMembers, unregisterGameRoom } from './gameRoomRegistry.ts';
import * as ayoEngine from '../src/games/ayo/engine.ts';
import type { AyoMove, AyoRuleVariant, AyoState } from '../src/games/ayo/types.ts';
import * as draughtsEngine from '../src/games/draughts/engine.ts';
import type {
  DraughtsMove,
  DraughtsOwner,
  DraughtsState,
  DraughtsVariant,
} from '../src/games/draughts/types.ts';
import * as dominoesEngine from '../src/games/dominoes/engine.ts';
import type {
  DominoMove,
  DominoesMode,
  DominoesState,
} from '../src/games/dominoes/types.ts';
import * as poolEngine from '../src/games/pool/engine.ts';
import type { PoolShotEvent, PoolShotInput, PoolState } from '../src/games/pool/types.ts';

type TurnGameId = 'ayo' | 'draughts' | 'dominoes' | 'pool';

const TURN_TIMER_MS = 30_000;
const RECONNECT_GRACE_MS = 60_000;
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface TurnSeat {
  seat: number;
  uid: string;
  name: string;
  socketId: string | null;
  connected: boolean;
  isBot: boolean;
  disconnectedAt: number | null;
}

interface TurnRoom {
  code: string;
  game: TurnGameId;
  hostUid: string;
  maxPlayers: number;
  isPublic: boolean;
  status: 'waiting' | 'playing' | 'finished';
  seats: TurnSeat[];
  options: {
    ayoVariant?: AyoRuleVariant;
    draughtsVariant?: DraughtsVariant;
    dominoesMode?: DominoesMode;
    dominoesPlayerCount?: 2 | 3 | 4;
    dominoesTeamMode?: boolean;
    dominoesTargetScore?: number;
  };
  state: AyoState | DraughtsState | DominoesState | PoolState | null;
  turnDeadlineMs: number | null;
  turnTimer: ReturnType<typeof setTimeout> | null;
  reconnectTimers: Map<string, ReturnType<typeof setTimeout>>;
  botThinkTimer: ReturnType<typeof setTimeout> | null;
  lastPoolShot: { input: PoolShotInput; event: PoolShotEvent } | null;
  createdAt: number;
}

interface MatchQueueEntry {
  socket: Socket;
  uid: string;
  name: string;
  queueKey: string;
  options: TurnRoom['options'];
  enqueuedAt: number;
}

function generateRoomCode(existing: Map<string, TurnRoom>): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
    }
    if (!existing.has(code)) return code;
  }
  return `T${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

function cleanName(raw: unknown, fallback = 'Player'): string {
  const s = String(raw || '').trim().slice(0, 28);
  return s || fallback;
}

function cleanUid(raw: unknown, socketId: string): string {
  const s = String(raw || '').trim().slice(0, 80);
  return s || `guest-${socketId.slice(0, 8)}`;
}

function getCurrentTurnSeatIndex(room: TurnRoom): number {
  if (!room.state) return 0;
  if (room.game === 'ayo') return (room.state as AyoState).turn;
  if (room.game === 'draughts') {
    return (room.state as DraughtsState).turn === 'white' ? 0 : 1;
  }
  if (room.game === 'dominoes') return (room.state as DominoesState).turn;
  return (room.state as PoolState).turn;
}

function isStateFinished(room: TurnRoom): boolean {
  if (!room.state) return false;
  return room.state.status === 'finished';
}

export function attachTempleTurnGamesServer(io: SocketIOServer): void {
  const roomsByGame: Record<TurnGameId, Map<string, TurnRoom>> = {
    ayo: new Map(),
    draughts: new Map(),
    dominoes: new Map(),
    pool: new Map(),
  };

  const queuesByGame: Record<TurnGameId, MatchQueueEntry[]> = {
    ayo: [],
    draughts: [],
    dominoes: [],
    pool: [],
  };

  const namespaces: Record<TurnGameId, Namespace> = {
    ayo: io.of('/ayo'),
    draughts: io.of('/draughts'),
    dominoes: io.of('/dominoes'),
    pool: io.of('/pool'),
  };

  function clearRoomTimers(room: TurnRoom) {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    if (room.botThinkTimer) {
      clearTimeout(room.botThinkTimer);
      room.botThinkTimer = null;
    }
    for (const t of room.reconnectTimers.values()) {
      clearTimeout(t);
    }
    room.reconnectTimers.clear();
  }

  function emitPublicRoomsList(game: TurnGameId) {
    const rooms = Array.from(roomsByGame[game].values())
      .filter((r) => r.isPublic && r.status === 'waiting')
      .slice(0, 20)
      .map((r) => ({
        code: r.code,
        game: r.game,
        hostName: r.seats[0]?.name || 'Host',
        playerCount: r.seats.length,
        maxPlayers: r.maxPlayers,
        options: r.options,
      }));
    namespaces[game].emit('rooms:public_list', rooms);
  }

  function buildRoomSnapshotForSeat(room: TurnRoom, viewerSeatIndex: number) {
    let publicState: unknown = room.state;
    if (room.game === 'dominoes' && room.state) {
      publicState = dominoesEngine.sanitizePublicDominoesState(
        room.state as DominoesState,
        viewerSeatIndex >= 0 ? viewerSeatIndex : 0
      );
    }
    return {
      code: room.code,
      game: room.game,
      hostUid: room.hostUid,
      maxPlayers: room.maxPlayers,
      isPublic: room.isPublic,
      status: room.status,
      options: room.options,
      seats: room.seats.map((s) => ({
        seat: s.seat,
        uid: s.uid,
        name: s.name,
        connected: s.connected,
        isBot: s.isBot,
        disconnectedAt: s.disconnectedAt,
      })),
      turnDeadlineMs: room.turnDeadlineMs,
      state: publicState,
      lastPoolShot: room.game === 'pool' ? room.lastPoolShot : null,
    };
  }

  function broadcastRoomState(room: TurnRoom, extraNotice?: string) {
    registerGameRoomMembers(
      room.game,
      room.code,
      room.seats.filter((s) => !s.isBot).map((s) => s.uid)
    );
    const nsp = namespaces[room.game];
    for (const seat of room.seats) {
      if (!seat.socketId || seat.isBot) continue;
      const targetSocket = nsp.sockets.get(seat.socketId);
      if (!targetSocket) continue;
      targetSocket.emit('room:state', {
        ...buildRoomSnapshotForSeat(room, seat.seat),
        notice: extraNotice || null,
      });
    }
  }

  function createInitialGameState(room: TurnRoom): AyoState | DraughtsState | DominoesState | PoolState {
    if (room.game === 'ayo') {
      return ayoEngine.createInitialAyoState({
        variant: room.options.ayoVariant || 'oware_abapa',
      });
    }
    if (room.game === 'draughts') {
      return draughtsEngine.createInitialDraughtsState({
        variant: room.options.draughtsVariant || 'international_10x10',
      });
    }
    if (room.game === 'dominoes') {
      const count = (room.seats.length === 4 ? 4 : room.seats.length === 3 ? 3 : 2) as 2 | 3 | 4;
      return dominoesEngine.createInitialDominoesState({
        mode: room.options.dominoesMode || 'block',
        playerCount: count,
        teamMode: count === 4 && Boolean(room.options.dominoesTeamMode),
        targetScore: room.options.dominoesTargetScore || 100,
      });
    }
    return poolEngine.createInitialPoolState();
  }

  function scheduleNextTurnOrBot(room: TurnRoom) {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    if (room.botThinkTimer) {
      clearTimeout(room.botThinkTimer);
      room.botThinkTimer = null;
    }

    if (!room.state || room.status !== 'playing') {
      room.turnDeadlineMs = null;
      return;
    }

    if (isStateFinished(room)) {
      room.status = 'finished';
      room.turnDeadlineMs = null;
      return;
    }

    if (room.game === 'dominoes' && (room.state as DominoesState).status === 'round_over') {
      room.turnDeadlineMs = null;
      return;
    }

    const turnSeatIdx = getCurrentTurnSeatIndex(room);
    const activeSeat = room.seats[turnSeatIdx];
    room.turnDeadlineMs = Date.now() + TURN_TIMER_MS;

    // If seat was taken over by a bot, execute bot move quickly
    if (activeSeat?.isBot) {
      room.botThinkTimer = setTimeout(() => {
        executeSafeAutoMove(room, turnSeatIdx, 'Bot played automatically.');
      }, 900);
      return;
    }

    room.turnTimer = setTimeout(() => {
      executeSafeAutoMove(room, turnSeatIdx, 'Turn timer (30s) expired — safe auto-move played.');
    }, TURN_TIMER_MS);
  }

  function executeSafeAutoMove(room: TurnRoom, seatIdx: number, notice: string) {
    if (!room.state || room.status !== 'playing') return;
    if (getCurrentTurnSeatIndex(room) !== seatIdx) return;

    if (room.game === 'ayo') {
      const st = room.state as AyoState;
      const move = ayoEngine.pickAiMove(st, 'medium');
      if (!move) return;
      const res = ayoEngine.applyMove(st, { ...move, clientMoveId: `auto-${Date.now()}` });
      if (!res.ok) return;
      room.state = res.state;
    } else if (room.game === 'draughts') {
      const st = room.state as DraughtsState;
      const move = draughtsEngine.pickAiMove(st, 'medium');
      if (!move) return;
      const res = draughtsEngine.applyMove(st, { ...move, clientMoveId: `auto-${Date.now()}` });
      if (!res.ok) return;
      room.state = res.state;
    } else if (room.game === 'dominoes') {
      const st = room.state as DominoesState;
      if (st.status !== 'playing') return;
      const move = dominoesEngine.pickAiMove(st, 'medium');
      if (!move) return;
      const res = dominoesEngine.applyMove(st, { ...move, clientMoveId: `auto-${Date.now()}` });
      if (!res.ok) return;
      room.state = res.state;
    } else if (room.game === 'pool') {
      const st = room.state as PoolState;
      const shot = poolEngine.pickAiMove(st, 'easy');
      if (!shot) return;
      const res = poolEngine.applyMove(st, { ...shot, clientMoveId: `auto-${Date.now()}` });
      if (!res.ok) return;
      room.state = res.state;
      room.lastPoolShot = { input: shot, event: res.event };
    }

    scheduleNextTurnOrBot(room);
    broadcastRoomState(room, notice);
  }

  function startMatchInRoom(room: TurnRoom) {
    room.state = createInitialGameState(room);
    room.status = 'playing';
    room.lastPoolShot = null;
    scheduleNextTurnOrBot(room);
    broadcastRoomState(room, 'Match started!');
    emitPublicRoomsList(room.game);
  }

  function handleForfeitOrBotTakeover(room: TurnRoom, disconnectedUid: string) {
    const seat = room.seats.find((s) => s.uid === disconnectedUid);
    if (!seat || seat.connected || room.status !== 'playing' || !room.state) return;

    const connectedHumans = room.seats.filter((s) => !s.isBot && s.connected);
    if (connectedHumans.length === 0) {
      clearRoomTimers(room);
      roomsByGame[room.game].delete(room.code);
      unregisterGameRoom(room.game, room.code);
      return;
    }

    if (room.game === 'ayo' && room.state) {
      const st = room.state as AyoState;
      const winnerIdx = (seat.seat === 0 ? 1 : 0) as 0 | 1;
      room.state = {
        ...st,
        status: 'finished',
        winner: winnerIdx,
        endReason: 'forfeit',
      };
      room.status = 'finished';
      room.turnDeadlineMs = null;
      broadcastRoomState(room, `${seat.name} did not reconnect within 60s — forfeit victory.`);
      return;
    }

    if (room.game === 'draughts' && room.state) {
      const st = room.state as DraughtsState;
      const winnerOwner: DraughtsOwner = seat.seat === 0 ? 'black' : 'white';
      room.state = {
        ...st,
        status: 'finished',
        winner: winnerOwner,
        endReason: 'forfeit',
      };
      room.status = 'finished';
      room.turnDeadlineMs = null;
      broadcastRoomState(room, `${seat.name} did not reconnect within 60s — forfeit victory.`);
      return;
    }

    if (room.game === 'pool' && room.state) {
      const st = room.state as PoolState;
      const winnerIdx = (seat.seat === 0 ? 1 : 0) as 0 | 1;
      room.state = {
        ...st,
        status: 'finished',
        winner: winnerIdx,
        endReason: `${seat.name} disconnected for 60s (Forfeit)`,
      };
      room.status = 'finished';
      room.turnDeadlineMs = null;
      broadcastRoomState(room, `${seat.name} did not reconnect within 60s — forfeit victory.`);
      return;
    }

    // Dominoes (2-4P): AI Bot seamlessly takes over disconnected player's seat
    seat.isBot = true;
    seat.name = `${seat.name} (Bot)`;
    scheduleNextTurnOrBot(room);
    broadcastRoomState(room, `${seat.name} took over after 60s disconnect.`);
  }

  (['ayo', 'draughts', 'dominoes', 'pool'] as TurnGameId[]).forEach((game) => {
    const nsp = namespaces[game];
    const rooms = roomsByGame[game];
    const queue = queuesByGame[game];

    nsp.on('connection', (socket: Socket) => {
      const removeFromQueue = () => {
        for (let i = queue.length - 1; i >= 0; i--) {
          if (queue[i].socket.id === socket.id) queue.splice(i, 1);
        }
      };

      socket.on('rooms:get_public', () => {
        emitPublicRoomsList(game);
      });

      socket.on(
        'room:create',
        (payload: {
          uid?: string;
          playerName?: string;
          isPublic?: boolean;
          options?: TurnRoom['options'];
        }) => {
          removeFromQueue();
          const uid = cleanUid(payload?.uid, socket.id);
          const name = cleanName(payload?.playerName, 'Host');
          const options = payload?.options || {};
          const maxPlayers =
            game === 'dominoes'
              ? Math.min(4, Math.max(2, Number(options.dominoesPlayerCount) || 2))
              : 2;

          const code = generateRoomCode(rooms);
          const room: TurnRoom = {
            code,
            game,
            hostUid: uid,
            maxPlayers,
            isPublic: Boolean(payload?.isPublic),
            status: 'waiting',
            seats: [
              {
                seat: 0,
                uid,
                name,
                socketId: socket.id,
                connected: true,
                isBot: false,
                disconnectedAt: null,
              },
            ],
            options: {
              ...options,
              dominoesPlayerCount: maxPlayers as 2 | 3 | 4,
            },
            state: null,
            turnDeadlineMs: null,
            turnTimer: null,
            reconnectTimers: new Map(),
            botThinkTimer: null,
            lastPoolShot: null,
            createdAt: Date.now(),
          };
          rooms.set(code, room);
          socket.join(code);
          socket.data.roomCode = code;
          socket.data.uid = uid;
          broadcastRoomState(room, 'Room created. Share the room code to invite your opponent.');
          emitPublicRoomsList(game);
        }
      );

      socket.on(
        'room:join',
        (payload: { code?: string; uid?: string; playerName?: string }) => {
          removeFromQueue();
          const code = String(payload?.code || '')
            .trim()
            .toUpperCase();
          const uid = cleanUid(payload?.uid, socket.id);
          const name = cleanName(payload?.playerName, 'Challenger');
          const room = rooms.get(code);
          if (!room) {
            socket.emit('room:error', { message: `Room ${code} was not found.` });
            return;
          }

          // Reconnect check by UID
          const existing = room.seats.find((s) => s.uid === uid);
          if (existing) {
            existing.socketId = socket.id;
            existing.connected = true;
            existing.isBot = false;
            existing.disconnectedAt = null;
            existing.name = name || existing.name.replace(/ \(Bot\)$/, '');
            const timer = room.reconnectTimers.get(uid);
            if (timer) {
              clearTimeout(timer);
              room.reconnectTimers.delete(uid);
            }
            socket.join(code);
            socket.data.roomCode = code;
            socket.data.uid = uid;
            scheduleNextTurnOrBot(room);
            broadcastRoomState(room, `${existing.name} reconnected!`);
            return;
          }

          if (room.status !== 'waiting') {
            socket.emit('room:error', { message: 'This match is already underway.' });
            return;
          }
          if (room.seats.length >= room.maxPlayers) {
            socket.emit('room:error', { message: 'Room is already full.' });
            return;
          }

          const newSeat: TurnSeat = {
            seat: room.seats.length,
            uid,
            name,
            socketId: socket.id,
            connected: true,
            isBot: false,
            disconnectedAt: null,
          };
          room.seats.push(newSeat);
          socket.join(code);
          socket.data.roomCode = code;
          socket.data.uid = uid;

          if (room.seats.length === room.maxPlayers) {
            startMatchInRoom(room);
          } else {
            broadcastRoomState(room, `${name} joined the room.`);
            emitPublicRoomsList(game);
          }
        }
      );

      socket.on('room:fill_bots_and_start', () => {
        const code = socket.data.roomCode as string | undefined;
        const uid = socket.data.uid as string | undefined;
        const room = code ? rooms.get(code) : undefined;
        if (!room || room.status !== 'waiting' || room.hostUid !== uid) return;
        let idx = 1;
        while (room.seats.length < room.maxPlayers) {
          room.seats.push({
            seat: room.seats.length,
            uid: `bot-${room.code}-${idx}`,
            name: `Temple Bot ${idx}`,
            socketId: null,
            connected: true,
            isBot: true,
            disconnectedAt: null,
          });
          idx++;
        }
        startMatchInRoom(room);
      });

      socket.on(
        'matchmaking:join',
        (payload: { uid?: string; playerName?: string; options?: TurnRoom['options'] }) => {
          removeFromQueue();
          const uid = cleanUid(payload?.uid, socket.id);
          const name = cleanName(payload?.playerName, 'Player');
          const options = payload?.options || {};

          const maxPlayers =
            game === 'dominoes'
              ? Math.min(4, Math.max(2, Number(options.dominoesPlayerCount) || 2))
              : 2;

          const queueKey = JSON.stringify({
            ayoVariant: options.ayoVariant || 'oware_abapa',
            draughtsVariant: options.draughtsVariant || 'international_10x10',
            dominoesMode: options.dominoesMode || 'block',
            maxPlayers,
            dominoesTeamMode: Boolean(options.dominoesTeamMode),
          });

          const entry: MatchQueueEntry = {
            socket,
            uid,
            name,
            queueKey,
            options: { ...options, dominoesPlayerCount: maxPlayers as 2 | 3 | 4 },
            enqueuedAt: Date.now(),
          };
          queue.push(entry);
          socket.emit('matchmaking:searching', { queueSize: queue.length });

          const sameKey = queue.filter((q) => q.queueKey === queueKey && q.socket.connected);
          if (sameKey.length >= maxPlayers) {
            const matched = sameKey.slice(0, maxPlayers);
            for (const m of matched) {
              const i = queue.indexOf(m);
              if (i >= 0) queue.splice(i, 1);
            }

            const code = generateRoomCode(rooms);
            const room: TurnRoom = {
              code,
              game,
              hostUid: matched[0].uid,
              maxPlayers,
              isPublic: false,
              status: 'waiting',
              seats: matched.map((m, idx) => ({
                seat: idx,
                uid: m.uid,
                name: m.name,
                socketId: m.socket.id,
                connected: true,
                isBot: false,
                disconnectedAt: null,
              })),
              options: matched[0].options,
              state: null,
              turnDeadlineMs: null,
              turnTimer: null,
              reconnectTimers: new Map(),
              botThinkTimer: null,
              lastPoolShot: null,
              createdAt: Date.now(),
            };
            rooms.set(code, room);
            matched.forEach((m) => {
              m.socket.join(code);
              m.socket.data.roomCode = code;
              m.socket.data.uid = m.uid;
            });
            startMatchInRoom(room);
          }
        }
      );

      socket.on('matchmaking:cancel', () => {
        removeFromQueue();
        socket.emit('matchmaking:cancelled');
      });

      socket.on('game:move', (payload: { move?: unknown }) => {
        const code = socket.data.roomCode as string | undefined;
        const uid = socket.data.uid as string | undefined;
        const room = code ? rooms.get(code) : undefined;
        if (!room || !room.state || room.status !== 'playing' || !uid) return;

        const seat = room.seats.find((s) => s.uid === uid);
        if (!seat) {
          socket.emit('game:error', { message: 'You are not seated in this match.' });
          return;
        }

        if (game === 'ayo') {
          const rawMove = payload?.move as Partial<AyoMove> | undefined;
          if (!rawMove || typeof rawMove.pitIndex !== 'number') {
            socket.emit('game:error', { message: 'Invalid Ayo move payload.' });
            return;
          }
          const res = ayoEngine.applyMove(room.state as AyoState, {
            player: seat.seat as 0 | 1,
            pitIndex: rawMove.pitIndex,
            clientMoveId: rawMove.clientMoveId,
          });
          if (!res.ok) {
            socket.emit('game:error', { message: res.error });
            return;
          }
          room.state = res.state;
        } else if (game === 'draughts') {
          const rawMove = payload?.move as Partial<DraughtsMove> | undefined;
          const owner: DraughtsOwner = seat.seat === 0 ? 'white' : 'black';
          if (!rawMove || !rawMove.from || !rawMove.to) {
            socket.emit('game:error', { message: 'Invalid Draughts move payload.' });
            return;
          }
          const res = draughtsEngine.applyMove(room.state as DraughtsState, {
            player: owner,
            from: rawMove.from,
            to: rawMove.to,
            path: Array.isArray(rawMove.path) ? rawMove.path : [rawMove.from, rawMove.to],
            captures: Array.isArray(rawMove.captures) ? rawMove.captures : [],
            promotes: Boolean(rawMove.promotes),
            clientMoveId: rawMove.clientMoveId,
          });
          if (!res.ok) {
            socket.emit('game:error', { message: res.error });
            return;
          }
          room.state = res.state;
        } else if (game === 'dominoes') {
          const rawMove = payload?.move as Partial<DominoMove> | undefined;
          if (!rawMove || !rawMove.type) {
            socket.emit('game:error', { message: 'Invalid Dominoes move payload.' });
            return;
          }
          const enforcedMove = { ...rawMove, player: seat.seat } as DominoMove;
          const res = dominoesEngine.applyMove(room.state as DominoesState, enforcedMove);
          if (!res.ok) {
            socket.emit('game:error', { message: res.error });
            return;
          }
          room.state = res.state;
        } else if (game === 'pool') {
          const rawShot = payload?.move as Partial<PoolShotInput> | undefined;
          if (!rawShot || typeof rawShot.angle !== 'number' || typeof rawShot.power !== 'number') {
            socket.emit('game:error', { message: 'Invalid Pool shot input.' });
            return;
          }
          const enforcedShot: PoolShotInput = {
            player: seat.seat as 0 | 1,
            angle: rawShot.angle,
            power: rawShot.power,
            spinX: rawShot.spinX ?? 0,
            spinY: rawShot.spinY ?? 0,
            calledPocket: rawShot.calledPocket ?? null,
            cuePlacement: rawShot.cuePlacement ?? null,
            clientMoveId: rawShot.clientMoveId,
          };
          const res = poolEngine.applyMove(room.state as PoolState, enforcedShot);
          if (!res.ok) {
            socket.emit('game:error', { message: res.error });
            return;
          }
          room.state = res.state;
          room.lastPoolShot = { input: enforcedShot, event: res.event };
        }

        scheduleNextTurnOrBot(room);
        broadcastRoomState(room);
      });

      socket.on('game:draw_offer', () => {
        if (game !== 'draughts') return;
        const code = socket.data.roomCode as string | undefined;
        const uid = socket.data.uid as string | undefined;
        const room = code ? rooms.get(code) : undefined;
        if (!room || !room.state || !uid) return;
        const seat = room.seats.find((s) => s.uid === uid);
        if (!seat) return;
        const owner: DraughtsOwner = seat.seat === 0 ? 'white' : 'black';
        const res = draughtsEngine.offerDraughtsDraw(room.state as DraughtsState, owner);
        if (!res.ok) {
          socket.emit('game:error', { message: res.error });
          return;
        }
        room.state = res.state;
        broadcastRoomState(room, `${seat.name} offered a draw.`);
      });

      socket.on('game:draw_respond', (payload: { accept?: boolean }) => {
        if (game !== 'draughts') return;
        const code = socket.data.roomCode as string | undefined;
        const uid = socket.data.uid as string | undefined;
        const room = code ? rooms.get(code) : undefined;
        if (!room || !room.state || !uid) return;
        const seat = room.seats.find((s) => s.uid === uid);
        if (!seat) return;
        const owner: DraughtsOwner = seat.seat === 0 ? 'white' : 'black';
        const res = draughtsEngine.respondDraughtsDraw(
          room.state as DraughtsState,
          owner,
          Boolean(payload?.accept)
        );
        if (!res.ok) {
          socket.emit('game:error', { message: res.error });
          return;
        }
        room.state = res.state;
        scheduleNextTurnOrBot(room);
        broadcastRoomState(
          room,
          payload?.accept ? 'Draw accepted.' : `${seat.name} declined the draw offer.`
        );
      });

      socket.on('game:next_round', () => {
        if (game !== 'dominoes') return;
        const code = socket.data.roomCode as string | undefined;
        const room = code ? rooms.get(code) : undefined;
        if (!room || !room.state) return;
        const st = room.state as DominoesState;
        if (st.status !== 'round_over') return;
        room.state = dominoesEngine.startNextDominoesRound(st);
        scheduleNextTurnOrBot(room);
        broadcastRoomState(room, `Round ${room.state.roundNumber} began!`);
      });

      socket.on('game:rematch', () => {
        const code = socket.data.roomCode as string | undefined;
        const room = code ? rooms.get(code) : undefined;
        if (!room) return;
        startMatchInRoom(room);
      });

      const handleDisconnect = (isVoluntaryLeave: boolean) => {
        removeFromQueue();
        const code = socket.data.roomCode as string | undefined;
        const uid = socket.data.uid as string | undefined;
        if (!code || !uid) return;
        const room = rooms.get(code);
        if (!room) return;

        const seat = room.seats.find((s) => s.uid === uid);
        if (!seat) return;

        if (room.status === 'waiting' || isVoluntaryLeave) {
          if (room.status === 'waiting') {
            room.seats = room.seats.filter((s) => s.uid !== uid);
            room.seats.forEach((s, idx) => {
              s.seat = idx;
            });
            if (room.seats.length === 0) {
              clearRoomTimers(room);
              rooms.delete(code);
              unregisterGameRoom(game, code);
            } else {
              if (room.hostUid === uid) room.hostUid = room.seats[0].uid;
              broadcastRoomState(room, `${seat.name} left the room.`);
            }
            emitPublicRoomsList(game);
            return;
          }
          // Voluntary leave during match triggers forfeit/bot immediately
          seat.connected = false;
          handleForfeitOrBotTakeover(room, uid);
          return;
        }

        // Unintentional socket disconnect during active match: start 60s grace timer
        seat.connected = false;
        seat.socketId = null;
        seat.disconnectedAt = Date.now();
        broadcastRoomState(room, `${seat.name} disconnected — 60s reconnect window active.`);

        const existingTimer = room.reconnectTimers.get(uid);
        if (existingTimer) clearTimeout(existingTimer);
        const timer = setTimeout(() => {
          room.reconnectTimers.delete(uid);
          handleForfeitOrBotTakeover(room, uid);
        }, RECONNECT_GRACE_MS);
        room.reconnectTimers.set(uid, timer);
      };

      socket.on('room:leave', () => {
        handleDisconnect(true);
        if (socket.data.roomCode) {
          socket.leave(socket.data.roomCode as string);
          socket.data.roomCode = undefined;
        }
      });

      socket.on('disconnect', () => {
        handleDisconnect(false);
      });
    });
  });
}
