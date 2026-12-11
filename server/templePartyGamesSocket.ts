import type { Namespace, Server as SocketIOServer, Socket } from 'socket.io';
import { registerGameRoomMembers, unregisterGameRoom } from './gameRoomRegistry.ts';
import * as mafiaEngine from '../src/games/mafia/engine.ts';
import type { MafiaGameState, MafiaMove } from '../src/games/mafia/types.ts';
import * as drawEngine from '../src/games/drawguess/engine.ts';
import type {
  DrawGuessGameState,
  DrawGuessMove,
  DrawGuessStroke,
} from '../src/games/drawguess/types.ts';

const RECONNECT_GRACE_MS = 60_000;
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface PartyMember {
  uid: string;
  name: string;
  seat: number;
  socketId: string | null;
  connected: boolean;
  isBot: boolean;
  disconnectedAt: number | null;
}

interface MafiaRoom {
  code: string;
  hostUid: string;
  isPublic: boolean;
  status: 'waiting' | 'playing' | 'finished';
  members: PartyMember[];
  kickedUids: Set<string>;
  options: {
    nightSeconds: number;
    discussionSeconds: number;
    voteSeconds: number;
  };
  state: MafiaGameState | null;
  phaseDeadlineMs: number | null;
  phaseTimer: ReturnType<typeof setTimeout> | null;
  botTimer: ReturnType<typeof setTimeout> | null;
  reconnectTimers: Map<string, ReturnType<typeof setTimeout>>;
}

interface DrawGuessRoom {
  code: string;
  hostUid: string;
  isPublic: boolean;
  status: 'waiting' | 'playing' | 'finished';
  members: PartyMember[];
  kickedUids: Set<string>;
  options: {
    roundsPerPlayer: number;
    turnSeconds: number;
  };
  state: DrawGuessGameState | null;
  phaseDeadlineMs: number | null;
  tickInterval: ReturnType<typeof setInterval> | null;
  phaseTimer: ReturnType<typeof setTimeout> | null;
  botTimers: ReturnType<typeof setTimeout>[];
  reconnectTimers: Map<string, ReturnType<typeof setTimeout>>;
}

function makeRoomCode(existing: Map<string, unknown>): string {
  for (let i = 0; i < 40; i++) {
    let code = '';
    for (let k = 0; k < 5; k++) {
      code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
    }
    if (!existing.has(code)) return code;
  }
  return `P${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

function cleanName(raw: unknown, fallback = 'Player'): string {
  return String(raw || '').trim().slice(0, 28) || fallback;
}

function cleanUid(raw: unknown, socketId: string): string {
  return String(raw || '').trim().slice(0, 80) || `guest-${socketId.slice(0, 8)}`;
}

export function attachTemplePartyGamesServer(io: SocketIOServer): void {
  attachMafiaNamespace(io.of('/mafia'));
  attachDrawGuessNamespace(io.of('/drawguess'));
}

/* ============================================================================
 * TEMPLE MAFIA NAMESPACE (/mafia)
 * ============================================================================ */
function attachMafiaNamespace(nsp: Namespace) {
  const rooms = new Map<string, MafiaRoom>();

  function clearRoomTimers(room: MafiaRoom) {
    if (room.phaseTimer) {
      clearTimeout(room.phaseTimer);
      room.phaseTimer = null;
    }
    if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }
    for (const t of room.reconnectTimers.values()) clearTimeout(t);
    room.reconnectTimers.clear();
  }

  function emitPublicList() {
    const list = Array.from(rooms.values())
      .filter((r) => r.isPublic && r.status === 'waiting')
      .slice(0, 20)
      .map((r) => ({
        code: r.code,
        hostName: r.members[0]?.name || 'Host',
        playerCount: r.members.length,
        maxPlayers: 12,
        options: r.options,
      }));
    nsp.emit('rooms:public_list', list);
  }

  function broadcastMafiaState(room: MafiaRoom, notice?: string) {
    registerGameRoomMembers(
      'mafia',
      room.code,
      room.members.filter((mem) => !mem.isBot).map((mem) => mem.uid)
    );
    for (const m of room.members) {
      if (!m.socketId || m.isBot) continue;
      const target = nsp.sockets.get(m.socketId);
      if (!target) continue;

      const publicState = room.state
        ? mafiaEngine.sanitizePublicMafiaState(room.state, m.uid)
        : null;
      const alivePlayer = room.state?.players.find((p) => p.uid === m.uid);
      const forceMuted =
        Boolean(room.state) &&
        room.state!.phase !== 'finished' &&
        (room.state!.phase === 'night' || !alivePlayer?.alive);

      target.emit('room:state', {
        code: room.code,
        hostUid: room.hostUid,
        isPublic: room.isPublic,
        status: room.status,
        options: room.options,
        members: room.members.map((mem) => ({
          uid: mem.uid,
          name: mem.name,
          seat: mem.seat,
          connected: mem.connected,
          isBot: mem.isBot,
          disconnectedAt: mem.disconnectedAt,
        })),
        phaseDeadlineMs: room.phaseDeadlineMs,
        forceMuted,
        forceMuteReason:
          room.state?.phase === 'night'
            ? 'Night falls — all voices silenced'
            : !alivePlayer?.alive && room.state
              ? 'Eliminated spirits are muted'
              : null,
        state: publicState,
        notice: notice || null,
      });
    }
  }

  function scheduleMafiaPhase(room: MafiaRoom) {
    if (room.phaseTimer) {
      clearTimeout(room.phaseTimer);
      room.phaseTimer = null;
    }
    if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }

    if (!room.state || room.status !== 'playing') {
      room.phaseDeadlineMs = null;
      return;
    }
    if (room.state.phase === 'finished') {
      room.status = 'finished';
      room.phaseDeadlineMs = null;
      return;
    }

    const durationSec =
      room.state.phase === 'night'
        ? room.state.nightSeconds
        : room.state.phase === 'day_discuss'
          ? room.state.discussionSeconds
          : room.state.voteSeconds;

    room.phaseDeadlineMs = Date.now() + durationSec * 1000;

    // Schedule bot actions during Night & Day Vote
    if (room.state.phase === 'night' || room.state.phase === 'day_vote') {
      room.botTimer = setTimeout(() => {
        if (!room.state || room.status !== 'playing') return;
        if (room.state.phase === 'night') {
          room.state = mafiaEngine.fillBotNightActions(room.state, true);
          if (mafiaEngine.areAllNightActionsSubmitted(room.state)) {
            const adv = mafiaEngine.applyMove(room.state, {
              type: 'advance_phase',
              playerUid: 'system',
            });
            if (adv.ok) {
              room.state = adv.state;
              scheduleMafiaPhase(room);
              broadcastMafiaState(room);
              return;
            }
          }
          broadcastMafiaState(room);
        } else if (room.state.phase === 'day_vote') {
          room.state = mafiaEngine.fillBotDayVotes(room.state, true);
          if (room.state.phase !== 'day_vote') {
            scheduleMafiaPhase(room);
          }
          broadcastMafiaState(room);
        }
      }, 1500);
    }

    room.phaseTimer = setTimeout(() => {
      if (!room.state || room.status !== 'playing') return;
      if (room.state.phase === 'night') {
        room.state = mafiaEngine.fillBotNightActions(room.state, false);
      } else if (room.state.phase === 'day_vote') {
        room.state = mafiaEngine.fillBotDayVotes(room.state, false);
      }
      if (room.state.phase !== 'finished') {
        const adv = mafiaEngine.applyMove(room.state, {
          type: 'advance_phase',
          playerUid: 'system',
        });
        if (adv.ok) room.state = adv.state;
      }
      scheduleMafiaPhase(room);
      broadcastMafiaState(room);
    }, durationSec * 1000);
  }

  function startMafiaMatch(room: MafiaRoom) {
    if (room.members.length < 5 || room.members.length > 12) return;
    room.state = mafiaEngine.createMafiaGame({
      players: room.members.map((m) => ({ uid: m.uid, name: m.name, isBot: m.isBot })),
      nightSeconds: room.options.nightSeconds,
      discussionSeconds: room.options.discussionSeconds,
      voteSeconds: room.options.voteSeconds,
    });
    room.status = 'playing';
    scheduleMafiaPhase(room);
    broadcastMafiaState(room, 'Night falls across the Temple. Check your secret role card.');
    emitPublicList();
  }

  nsp.on('connection', (socket: Socket) => {
    socket.on('rooms:get_public', () => emitPublicList());

    socket.on(
      'room:create',
      (payload: {
        uid?: string;
        playerName?: string;
        isPublic?: boolean;
        options?: Partial<MafiaRoom['options']>;
      }) => {
        const uid = cleanUid(payload?.uid, socket.id);
        const name = cleanName(payload?.playerName, 'Host');
        const code = makeRoomCode(rooms);
        const room: MafiaRoom = {
          code,
          hostUid: uid,
          isPublic: Boolean(payload?.isPublic),
          status: 'waiting',
          members: [
            {
              uid,
              name,
              seat: 0,
              socketId: socket.id,
              connected: true,
              isBot: false,
              disconnectedAt: null,
            },
          ],
          kickedUids: new Set(),
          options: {
            nightSeconds: Math.min(60, Math.max(15, Number(payload?.options?.nightSeconds) || 30)),
            discussionSeconds: Math.min(
              180,
              Math.max(20, Number(payload?.options?.discussionSeconds) || 45)
            ),
            voteSeconds: Math.min(60, Math.max(15, Number(payload?.options?.voteSeconds) || 30)),
          },
          state: null,
          phaseDeadlineMs: null,
          phaseTimer: null,
          botTimer: null,
          reconnectTimers: new Map(),
        };
        rooms.set(code, room);
        socket.join(code);
        socket.data.roomCode = code;
        socket.data.uid = uid;
        broadcastMafiaState(room, 'Mafia room created (5–12 players).');
        emitPublicList();
      }
    );

    socket.on('room:join', (payload: { code?: string; uid?: string; playerName?: string }) => {
      const code = String(payload?.code || '').trim().toUpperCase();
      const uid = cleanUid(payload?.uid, socket.id);
      const name = cleanName(payload?.playerName, 'Citizen');
      const room = rooms.get(code);
      if (!room) {
        socket.emit('room:error', { message: `Room ${code} not found.` });
        return;
      }
      if (room.kickedUids.has(uid)) {
        socket.emit('room:error', { message: 'You were removed from this room by the host.' });
        return;
      }

      const existing = room.members.find((m) => m.uid === uid);
      if (existing) {
        existing.socketId = socket.id;
        existing.connected = true;
        existing.isBot = false;
        existing.disconnectedAt = null;
        existing.name = name || existing.name.replace(/ \(Bot\)$/, '');
        const t = room.reconnectTimers.get(uid);
        if (t) {
          clearTimeout(t);
          room.reconnectTimers.delete(uid);
        }
        socket.join(code);
        socket.data.roomCode = code;
        socket.data.uid = uid;
        broadcastMafiaState(room, `${existing.name} reconnected.`);
        return;
      }

      if (room.status !== 'waiting') {
        socket.emit('room:error', { message: 'Game already in progress.' });
        return;
      }
      if (room.members.length >= 12) {
        socket.emit('room:error', { message: 'Room is full (max 12 players).' });
        return;
      }

      room.members.push({
        uid,
        name,
        seat: room.members.length,
        socketId: socket.id,
        connected: true,
        isBot: false,
        disconnectedAt: null,
      });
      socket.join(code);
      socket.data.roomCode = code;
      socket.data.uid = uid;
      broadcastMafiaState(room, `${name} entered the Temple.`);
      emitPublicList();
    });

    socket.on('room:kick', (payload: { targetUid?: string }) => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      const room = code ? rooms.get(code) : undefined;
      if (!room || room.hostUid !== uid || !payload?.targetUid || payload.targetUid === uid) return;
      const target = room.members.find((m) => m.uid === payload.targetUid);
      if (!target) return;
      room.kickedUids.add(target.uid);
      if (target.socketId) {
        const s = nsp.sockets.get(target.socketId);
        if (s) {
          s.emit('room:kicked', { message: 'You were removed by the host.' });
          s.leave(code!);
          s.data.roomCode = undefined;
        }
      }
      if (room.status === 'waiting') {
        room.members = room.members.filter((m) => m.uid !== target.uid);
        room.members.forEach((m, i) => {
          m.seat = i;
        });
      } else {
        target.isBot = true;
        target.connected = false;
        target.socketId = null;
      }
      broadcastMafiaState(room, `${target.name} was removed by the host.`);
      emitPublicList();
    });

    socket.on('room:fill_bots', (payload: { targetCount?: number }) => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      const room = code ? rooms.get(code) : undefined;
      if (!room || room.hostUid !== uid || room.status !== 'waiting') return;
      const desired = Math.min(12, Math.max(5, Number(payload?.targetCount) || 6));
      let n = 1;
      while (room.members.length < desired) {
        room.members.push({
          uid: `mbot-${room.code}-${n}`,
          name: `Temple Bot ${n}`,
          seat: room.members.length,
          socketId: null,
          connected: true,
          isBot: true,
          disconnectedAt: null,
        });
        n++;
      }
      broadcastMafiaState(room, `Filled up to ${room.members.length} players with Temple Bots.`);
      emitPublicList();
    });

    socket.on('room:start', () => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      const room = code ? rooms.get(code) : undefined;
      if (!room || room.hostUid !== uid || room.status !== 'waiting') return;
      if (room.members.length < 5) {
        socket.emit('room:error', {
          message: 'Need at least 5 players (or tap Fill with Bots to start).',
        });
        return;
      }
      startMafiaMatch(room);
    });

    socket.on('game:move', (payload: { move?: Partial<MafiaMove> }) => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      const room = code ? rooms.get(code) : undefined;
      if (!room || !room.state || room.status !== 'playing' || !uid || !payload?.move?.type) return;

      if (payload.move.type === 'advance_phase' && uid !== room.hostUid) {
        socket.emit('game:error', { message: 'Only the host can force-advance the phase.' });
        return;
      }

      const prevPhase = room.state.phase;
      const enforcedMove = { ...payload.move, playerUid: uid } as MafiaMove;
      const res = mafiaEngine.applyMove(room.state, enforcedMove);
      if (!res.ok) {
        socket.emit('game:error', { message: res.error });
        return;
      }
      room.state = res.state;

      // Auto-resolve night if every alive special role has acted
      if (
        room.state.phase === 'night' &&
        mafiaEngine.areAllNightActionsSubmitted(room.state)
      ) {
        const adv = mafiaEngine.applyMove(room.state, {
          type: 'advance_phase',
          playerUid: 'system',
        });
        if (adv.ok) room.state = adv.state;
      }

      if (room.state.phase !== prevPhase) {
        scheduleMafiaPhase(room);
      }
      broadcastMafiaState(room);
    });

    socket.on('game:rematch', () => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      const room = code ? rooms.get(code) : undefined;
      if (!room || room.hostUid !== uid) return;
      startMafiaMatch(room);
    });

    const onLeaveOrDisconnect = (voluntary: boolean) => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      if (!code || !uid) return;
      const room = rooms.get(code);
      if (!room) return;
      const m = room.members.find((x) => x.uid === uid);
      if (!m) return;

      if (room.status === 'waiting') {
        room.members = room.members.filter((x) => x.uid !== uid);
        room.members.forEach((x, idx) => {
          x.seat = idx;
        });
        if (room.members.length === 0 || room.members.every((x) => x.isBot)) {
          clearRoomTimers(room);
          rooms.delete(code);
          unregisterGameRoom('mafia', code);
        } else {
          if (room.hostUid === uid) {
            const firstHuman = room.members.find((x) => !x.isBot) || room.members[0];
            room.hostUid = firstHuman.uid;
          }
          broadcastMafiaState(room, `${m.name} left.`);
        }
        emitPublicList();
        return;
      }

      m.connected = false;
      m.socketId = null;
      m.disconnectedAt = Date.now();

      const takeOverAsBot = () => {
        m.isBot = true;
        if (room.state) {
          room.state = {
            ...room.state,
            players: room.state.players.map((p) =>
              p.uid === uid ? { ...p, isBot: true, connected: false } : p
            ),
          };
        }
        if (room.members.every((mem) => mem.isBot || !mem.connected)) {
          clearRoomTimers(room);
          rooms.delete(code);
          unregisterGameRoom('mafia', code);
          return;
        }
        broadcastMafiaState(room, `${m.name} replaced by bot after disconnect.`);
      };

      if (voluntary) {
        takeOverAsBot();
      } else {
        broadcastMafiaState(room, `${m.name} disconnected — 60s to reconnect.`);
        const timer = setTimeout(() => {
          room.reconnectTimers.delete(uid);
          if (!m.connected) takeOverAsBot();
        }, RECONNECT_GRACE_MS);
        room.reconnectTimers.set(uid, timer);
      }
    };

    socket.on('room:leave', () => {
      onLeaveOrDisconnect(true);
      if (socket.data.roomCode) {
        socket.leave(socket.data.roomCode as string);
        socket.data.roomCode = undefined;
      }
    });

    socket.on('disconnect', () => {
      onLeaveOrDisconnect(false);
    });
  });
}

/* ============================================================================
 * DRAW & GUESS NAMESPACE (/drawguess)
 * ============================================================================ */
function attachDrawGuessNamespace(nsp: Namespace) {
  const rooms = new Map<string, DrawGuessRoom>();

  function clearTimers(room: DrawGuessRoom) {
    if (room.tickInterval) {
      clearInterval(room.tickInterval);
      room.tickInterval = null;
    }
    if (room.phaseTimer) {
      clearTimeout(room.phaseTimer);
      room.phaseTimer = null;
    }
    for (const bt of room.botTimers) clearTimeout(bt);
    room.botTimers = [];
    for (const t of room.reconnectTimers.values()) clearTimeout(t);
    room.reconnectTimers.clear();
  }

  function clearPhaseOnly(room: DrawGuessRoom) {
    if (room.tickInterval) {
      clearInterval(room.tickInterval);
      room.tickInterval = null;
    }
    if (room.phaseTimer) {
      clearTimeout(room.phaseTimer);
      room.phaseTimer = null;
    }
    for (const bt of room.botTimers) clearTimeout(bt);
    room.botTimers = [];
  }

  function emitPublicList() {
    const list = Array.from(rooms.values())
      .filter((r) => r.isPublic && r.status === 'waiting')
      .slice(0, 20)
      .map((r) => ({
        code: r.code,
        hostName: r.members[0]?.name || 'Host',
        playerCount: r.members.length,
        maxPlayers: 10,
        options: r.options,
      }));
    nsp.emit('rooms:public_list', list);
  }

  function broadcastDrawState(room: DrawGuessRoom, notice?: string) {
    registerGameRoomMembers(
      'drawguess',
      room.code,
      room.members.filter((mem) => !mem.isBot).map((mem) => mem.uid)
    );
    for (const m of room.members) {
      if (!m.socketId || m.isBot) continue;
      const target = nsp.sockets.get(m.socketId);
      if (!target) continue;
      target.emit('room:state', {
        code: room.code,
        hostUid: room.hostUid,
        isPublic: room.isPublic,
        status: room.status,
        options: room.options,
        members: room.members.map((mem) => ({
          uid: mem.uid,
          name: mem.name,
          seat: mem.seat,
          connected: mem.connected,
          isBot: mem.isBot,
          disconnectedAt: mem.disconnectedAt,
        })),
        phaseDeadlineMs: room.phaseDeadlineMs,
        state: room.state ? drawEngine.sanitizePublicDrawGuessState(room.state, m.uid) : null,
        notice: notice || null,
      });
    }
  }

  function scheduleDrawPhase(room: DrawGuessRoom) {
    clearPhaseOnly(room);
    if (!room.state || room.status !== 'playing') {
      room.phaseDeadlineMs = null;
      return;
    }
    if (room.state.phase === 'finished') {
      room.status = 'finished';
      room.phaseDeadlineMs = null;
      return;
    }

    const drawerMember = room.members.find((m) => m.uid === room.state!.drawerUid);

    if (room.state.phase === 'choosing_word') {
      const waitMs = drawerMember?.isBot ? 900 : 15_000;
      room.phaseDeadlineMs = Date.now() + waitMs;
      room.phaseTimer = setTimeout(() => {
        if (!room.state || room.state.phase !== 'choosing_word') return;
        const adv = drawEngine.applyMove(room.state, {
          type: 'advance_turn',
          playerUid: 'system',
        });
        if (adv.ok) {
          room.state = adv.state;
          scheduleDrawPhase(room);
          broadcastDrawState(room);
        }
      }, waitMs);
      return;
    }

    if (room.state.phase === 'drawing') {
      room.phaseDeadlineMs = Date.now() + room.state.secondsRemaining * 1000;

      // If drawer is a bot, paint doodle strokes smoothly
      if (drawerMember?.isBot && room.state.secretWord) {
        const botStrokes = drawEngine.buildBotDoodleStrokes(room.state.secretWord);
        botStrokes.forEach((stroke, idx) => {
          const bt = setTimeout(() => {
            if (!room.state || room.state.phase !== 'drawing') return;
            const res = drawEngine.applyMove(room.state, {
              type: 'add_stroke',
              playerUid: drawerMember.uid,
              stroke,
            });
            if (res.ok) {
              room.state = res.state;
              nsp.to(room.code).emit('draw:stroke', { stroke });
            }
          }, 900 + idx * 950);
          room.botTimers.push(bt);
        });
      }

      // 1-second server countdown for hint progression
      room.tickInterval = setInterval(() => {
        if (!room.state || room.state.phase !== 'drawing') {
          clearPhaseOnly(room);
          return;
        }
        const nextSec = room.state.secondsRemaining - 1;
        const prevHintsLen = room.state.revealedHintIndices.length;
        const tickRes = drawEngine.applyMove(room.state, {
          type: 'tick_timer',
          playerUid: 'system',
          secondsRemaining: nextSec,
        });
        if (!tickRes.ok) return;
        room.state = tickRes.state;

        if (room.state.phase !== 'drawing') {
          scheduleDrawPhase(room);
          broadcastDrawState(room);
        } else if (room.state.revealedHintIndices.length !== prevHintsLen) {
          broadcastDrawState(room);
        } else {
          nsp.to(room.code).emit('draw:timer', {
            secondsRemaining: room.state.secondsRemaining,
          });
        }
      }, 1000);
      return;
    }

    if (room.state.phase === 'round_reveal') {
      const revealMs = 4200;
      room.phaseDeadlineMs = Date.now() + revealMs;
      room.phaseTimer = setTimeout(() => {
        if (!room.state || room.state.phase !== 'round_reveal') return;
        const adv = drawEngine.applyMove(room.state, {
          type: 'advance_turn',
          playerUid: 'system',
        });
        if (adv.ok) {
          room.state = adv.state;
          scheduleDrawPhase(room);
          broadcastDrawState(room);
        }
      }, revealMs);
    }
  }

  function startDrawMatch(room: DrawGuessRoom) {
    if (room.members.length < 3 || room.members.length > 10) return;
    room.state = drawEngine.createDrawGuessGame({
      players: room.members.map((m) => ({ uid: m.uid, name: m.name, isBot: m.isBot })),
      roundsPerPlayer: room.options.roundsPerPlayer,
      turnSeconds: room.options.turnSeconds,
    });
    room.status = 'playing';
    scheduleDrawPhase(room);
    broadcastDrawState(room, 'Canvas open — may the sharpest eye win!');
    emitPublicList();
  }

  nsp.on('connection', (socket: Socket) => {
    socket.on('rooms:get_public', () => emitPublicList());

    socket.on(
      'room:create',
      (payload: {
        uid?: string;
        playerName?: string;
        isPublic?: boolean;
        options?: Partial<DrawGuessRoom['options']>;
      }) => {
        const uid = cleanUid(payload?.uid, socket.id);
        const name = cleanName(payload?.playerName, 'Host');
        const code = makeRoomCode(rooms);
        const room: DrawGuessRoom = {
          code,
          hostUid: uid,
          isPublic: Boolean(payload?.isPublic),
          status: 'waiting',
          members: [
            {
              uid,
              name,
              seat: 0,
              socketId: socket.id,
              connected: true,
              isBot: false,
              disconnectedAt: null,
            },
          ],
          kickedUids: new Set(),
          options: {
            roundsPerPlayer: Math.min(
              4,
              Math.max(1, Number(payload?.options?.roundsPerPlayer) || 2)
            ),
            turnSeconds: Math.min(120, Math.max(40, Number(payload?.options?.turnSeconds) || 80)),
          },
          state: null,
          phaseDeadlineMs: null,
          tickInterval: null,
          phaseTimer: null,
          botTimers: [],
          reconnectTimers: new Map(),
        };
        rooms.set(code, room);
        socket.join(code);
        socket.data.roomCode = code;
        socket.data.uid = uid;
        broadcastDrawState(room, 'Draw & Guess room created (3–10 players).');
        emitPublicList();
      }
    );

    socket.on('room:join', (payload: { code?: string; uid?: string; playerName?: string }) => {
      const code = String(payload?.code || '').trim().toUpperCase();
      const uid = cleanUid(payload?.uid, socket.id);
      const name = cleanName(payload?.playerName, 'Artist');
      const room = rooms.get(code);
      if (!room) {
        socket.emit('room:error', { message: `Room ${code} not found.` });
        return;
      }
      if (room.kickedUids.has(uid)) {
        socket.emit('room:error', { message: 'You were removed from this room by the host.' });
        return;
      }

      const existing = room.members.find((m) => m.uid === uid);
      if (existing) {
        existing.socketId = socket.id;
        existing.connected = true;
        existing.isBot = false;
        existing.disconnectedAt = null;
        existing.name = name || existing.name.replace(/ \(Bot\)$/, '');
        const t = room.reconnectTimers.get(uid);
        if (t) {
          clearTimeout(t);
          room.reconnectTimers.delete(uid);
        }
        socket.join(code);
        socket.data.roomCode = code;
        socket.data.uid = uid;
        broadcastDrawState(room, `${existing.name} reconnected!`);
        return;
      }

      if (room.status !== 'waiting') {
        socket.emit('room:error', { message: 'Game already in progress.' });
        return;
      }
      if (room.members.length >= 10) {
        socket.emit('room:error', { message: 'Room is full (max 10 players).' });
        return;
      }

      room.members.push({
        uid,
        name,
        seat: room.members.length,
        socketId: socket.id,
        connected: true,
        isBot: false,
        disconnectedAt: null,
      });
      socket.join(code);
      socket.data.roomCode = code;
      socket.data.uid = uid;
      broadcastDrawState(room, `${name} joined the canvas!`);
      emitPublicList();
    });

    socket.on('room:kick', (payload: { targetUid?: string }) => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      const room = code ? rooms.get(code) : undefined;
      if (!room || room.hostUid !== uid || !payload?.targetUid || payload.targetUid === uid) return;
      const target = room.members.find((m) => m.uid === payload.targetUid);
      if (!target) return;
      room.kickedUids.add(target.uid);
      if (target.socketId) {
        const s = nsp.sockets.get(target.socketId);
        if (s) {
          s.emit('room:kicked', { message: 'Removed by host.' });
          s.leave(code!);
          s.data.roomCode = undefined;
        }
      }
      if (room.status === 'waiting') {
        room.members = room.members.filter((m) => m.uid !== target.uid);
        room.members.forEach((m, i) => {
          m.seat = i;
        });
      } else {
        target.isBot = true;
        target.connected = false;
        target.socketId = null;
      }
      broadcastDrawState(room, `${target.name} was removed by the host.`);
      emitPublicList();
    });

    socket.on('room:fill_bots', (payload: { targetCount?: number }) => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      const room = code ? rooms.get(code) : undefined;
      if (!room || room.hostUid !== uid || room.status !== 'waiting') return;
      const desired = Math.min(10, Math.max(3, Number(payload?.targetCount) || 4));
      let n = 1;
      while (room.members.length < desired) {
        room.members.push({
          uid: `dbot-${room.code}-${n}`,
          name: `Brush Bot ${n}`,
          seat: room.members.length,
          socketId: null,
          connected: true,
          isBot: true,
          disconnectedAt: null,
        });
        n++;
      }
      broadcastDrawState(room, `Ready with ${room.members.length} players!`);
      emitPublicList();
    });

    socket.on('room:start', () => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      const room = code ? rooms.get(code) : undefined;
      if (!room || room.hostUid !== uid || room.status !== 'waiting') return;
      if (room.members.length < 3) {
        socket.emit('room:error', {
          message: 'Need at least 3 players (or tap Fill with Bots to start).',
        });
        return;
      }
      startDrawMatch(room);
    });

    socket.on('draw:stroke', (payload: { stroke?: DrawGuessStroke }) => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      const room = code ? rooms.get(code) : undefined;
      if (!room || !room.state || !uid || !payload?.stroke) return;
      const res = drawEngine.applyMove(room.state, {
        type: 'add_stroke',
        playerUid: uid,
        stroke: payload.stroke,
      });
      if (!res.ok) return;
      room.state = res.state;
      socket.to(room.code).emit('draw:stroke', {
        stroke: room.state.strokes[room.state.strokes.length - 1],
      });
    });

    socket.on('game:move', (payload: { move?: Partial<DrawGuessMove> }) => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      const room = code ? rooms.get(code) : undefined;
      if (!room || !room.state || room.status !== 'playing' || !uid || !payload?.move?.type) return;

      const prevPhase = room.state.phase;
      const enforcedMove = { ...payload.move, playerUid: uid } as DrawGuessMove;
      const res = drawEngine.applyMove(room.state, enforcedMove);
      if (!res.ok) {
        socket.emit('draw:guess_feedback', { status: 'error', message: res.error });
        return;
      }
      room.state = res.state;

      if (enforcedMove.type === 'submit_guess' && res.guessResult === 'close') {
        socket.emit('draw:guess_feedback', {
          status: 'close',
          message: 'Close! You are very near the answer!',
        });
      } else if (enforcedMove.type === 'submit_guess' && res.guessResult === 'correct') {
        socket.emit('draw:guess_feedback', {
          status: 'correct',
          message: 'Spot on! Points awarded!',
        });
      }

      if (room.state.phase !== prevPhase) {
        scheduleDrawPhase(room);
      }
      broadcastDrawState(room);
    });

    socket.on('game:rematch', () => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      const room = code ? rooms.get(code) : undefined;
      if (!room || room.hostUid !== uid) return;
      startDrawMatch(room);
    });

    const onLeaveOrDisconnect = (voluntary: boolean) => {
      const code = socket.data.roomCode as string | undefined;
      const uid = socket.data.uid as string | undefined;
      if (!code || !uid) return;
      const room = rooms.get(code);
      if (!room) return;
      const m = room.members.find((x) => x.uid === uid);
      if (!m) return;

      if (room.status === 'waiting') {
        room.members = room.members.filter((x) => x.uid !== uid);
        room.members.forEach((x, idx) => {
          x.seat = idx;
        });
        if (room.members.length === 0 || room.members.every((x) => x.isBot)) {
          clearTimers(room);
          rooms.delete(code);
          unregisterGameRoom('drawguess', code);
        } else {
          if (room.hostUid === uid) {
            const firstHuman = room.members.find((x) => !x.isBot) || room.members[0];
            room.hostUid = firstHuman.uid;
          }
          broadcastDrawState(room, `${m.name} left.`);
        }
        emitPublicList();
        return;
      }

      m.connected = false;
      m.socketId = null;
      m.disconnectedAt = Date.now();

      const takeOverAsBot = () => {
        m.isBot = true;
        if (room.members.every((mem) => mem.isBot || !mem.connected)) {
          clearTimers(room);
          rooms.delete(code);
          unregisterGameRoom('drawguess', code);
          return;
        }
        broadcastDrawState(room, `${m.name} replaced by bot after disconnect.`);
      };

      if (voluntary) {
        takeOverAsBot();
      } else {
        broadcastDrawState(room, `${m.name} disconnected — 60s reconnect window.`);
        const timer = setTimeout(() => {
          room.reconnectTimers.delete(uid);
          if (!m.connected) takeOverAsBot();
        }, RECONNECT_GRACE_MS);
        room.reconnectTimers.set(uid, timer);
      }
    };

    socket.on('room:leave', () => {
      onLeaveOrDisconnect(true);
      if (socket.data.roomCode) {
        socket.leave(socket.data.roomCode as string);
        socket.data.roomCode = undefined;
      }
    });

    socket.on('disconnect', () => {
      onLeaveOrDisconnect(false);
    });
  });
}
