import * as ayoEngine from '../ayo/engine';
import type { AyoMove, AyoRuleVariant, AyoState } from '../ayo/types';
import * as draughtsEngine from '../draughts/engine';
import type {
  DraughtsMove,
  DraughtsOwner,
  DraughtsState,
  DraughtsVariant,
} from '../draughts/types';
import * as dominoesEngine from '../dominoes/engine';
import type { DominoMove, DominoesMode, DominoesState } from '../dominoes/types';
import * as poolEngine from '../pool/engine';
import type { PoolShotEvent, PoolShotInput, PoolState } from '../pool/types';
import * as mafiaEngine from '../mafia/engine';
import type { MafiaGameState, MafiaMove } from '../mafia/types';
import * as drawEngine from '../drawguess/engine';
import type { DrawGuessGameState, DrawGuessMove, DrawGuessStroke } from '../drawguess/types';
import {
  createGameRoom,
  findOrCreateQuickMatchRoom,
  joinGameRoom,
  leaveOrDeleteGameRoom,
  publishGameRoomEvent,
  subscribeGameRoom,
  subscribeGameRoomEvents,
  type GameRoomDocument,
  type GameRoomEventRecord,
} from '../../services/gameRoomsService';
import type { ArcadeGameId } from '../../types/cinema';

export type TempleRelayNamespace =
  | 'ayo'
  | 'draughts'
  | 'dominoes'
  | 'pool'
  | 'mafia'
  | 'drawguess';

export interface RelaySeatOrMember {
  seat: number;
  uid: string;
  name: string;
  connected: boolean;
  isBot: boolean;
  disconnectedAt: number | null;
}

export interface RelayCallbacks {
  onRoomSnapshot: (snapshot: Record<string, unknown>) => void;
  onError: (message: string) => void;
  onSearching: (searching: boolean) => void;
  onCustomEvent: (event: string, payload: Record<string, unknown>) => void;
  onKicked: (message: string) => void;
}

interface RelayInternalRoom {
  code: string;
  namespace: TempleRelayNamespace;
  hostUid: string;
  isPublic: boolean;
  maxPlayers: number;
  status: 'waiting' | 'playing' | 'finished';
  options: Record<string, unknown>;
  participants: RelaySeatOrMember[];
  kickedUids: Set<string>;
  rawState: unknown;
  deadlineMs: number | null;
  lastPoolShot: { input: PoolShotInput; event: PoolShotEvent } | null;
}

type RelayActionPayload =
  | { kind: 'client_action'; action: 'move'; uid: string; playerName: string; move: unknown }
  | { kind: 'client_action'; action: 'draw_offer'; uid: string }
  | { kind: 'client_action'; action: 'draw_respond'; uid: string; accept: boolean }
  | { kind: 'client_action'; action: 'next_round'; uid: string }
  | { kind: 'client_action'; action: 'rematch'; uid: string }
  | { kind: 'draw_stroke'; uid: string; stroke: DrawGuessStroke };

function cleanName(raw: unknown, fallback = 'Player'): string {
  return String(raw || '').trim().slice(0, 28) || fallback;
}

function getTurnSeatIndex(ns: TempleRelayNamespace, rawState: unknown): number {
  if (!rawState) return 0;
  if (ns === 'ayo') return (rawState as AyoState).turn;
  if (ns === 'draughts') return (rawState as DraughtsState).turn === 'white' ? 0 : 1;
  if (ns === 'dominoes') return (rawState as DominoesState).turn;
  if (ns === 'pool') return (rawState as PoolState).turn;
  return 0;
}

function isTurnGameFinished(rawState: unknown): boolean {
  if (!rawState || typeof rawState !== 'object') return false;
  return (rawState as { status?: string }).status === 'finished';
}

export class FirestoreGameRelay {
  private readonly namespace: TempleRelayNamespace;
  private readonly playerId: string;
  private readonly playerName: string;
  private readonly callbacks: RelayCallbacks;

  private room: RelayInternalRoom | null = null;
  private unsubRoom: (() => void) | null = null;
  private unsubEvents: (() => void) | null = null;
  private seenEventIds = new Set<string>();
  private matchmakingCancelled = false;
  private activeMatchSlotCode: string | null = null;

  private turnTimer: number | null = null;
  private botTimer: number | null = null;
  private phaseTimer: number | null = null;
  private drawTickInterval: number | null = null;
  private botTimers: number[] = [];

  constructor(params: {
    namespace: TempleRelayNamespace;
    playerId: string;
    playerName: string;
    callbacks: RelayCallbacks;
  }) {
    this.namespace = params.namespace;
    this.playerId = params.playerId;
    this.playerName = cleanName(params.playerName, 'Player');
    this.callbacks = params.callbacks;
  }

  private clearTimers(): void {
    if (this.turnTimer !== null) {
      window.clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    if (this.botTimer !== null) {
      window.clearTimeout(this.botTimer);
      this.botTimer = null;
    }
    if (this.phaseTimer !== null) {
      window.clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
    if (this.drawTickInterval !== null) {
      window.clearInterval(this.drawTickInterval);
      this.drawTickInterval = null;
    }
    for (const t of this.botTimers) {
      window.clearTimeout(t);
    }
    this.botTimers = [];
  }

  private cleanupSubscriptions(): void {
    this.clearTimers();
    this.unsubRoom?.();
    this.unsubRoom = null;
    this.unsubEvents?.();
    this.unsubEvents = null;
    this.seenEventIds.clear();
  }

  public destroy(): void {
    this.matchmakingCancelled = true;
    this.cleanupSubscriptions();
    this.room = null;
  }

  private isPartyGame(): boolean {
    return this.namespace === 'mafia' || this.namespace === 'drawguess';
  }

  private isHost(): boolean {
    return Boolean(this.room && this.room.hostUid === this.playerId);
  }

  private buildViewerSnapshot(
    room: RelayInternalRoom,
    viewerUid: string,
    notice?: string | null
  ): Record<string, unknown> {
    if (this.namespace === 'mafia') {
      const state = room.rawState as MafiaGameState | null;
      const publicState = state ? mafiaEngine.sanitizePublicMafiaState(state, viewerUid) : null;
      const alivePlayer = publicState?.players.find((p) => p.uid === viewerUid);
      const forceMuted = Boolean(publicState && (publicState.phase === 'night' || !alivePlayer?.alive));
      const forceMuteReason =
        publicState?.phase === 'night'
          ? 'Night falls — all voices silenced'
          : !alivePlayer?.alive && publicState
            ? 'Eliminated spirits are muted'
            : null;
      return {
        code: room.code,
        hostUid: room.hostUid,
        isPublic: room.isPublic,
        status: room.status,
        options: room.options,
        members: room.participants,
        phaseDeadlineMs: room.deadlineMs,
        forceMuted,
        forceMuteReason,
        state: publicState,
        notice: notice || null,
      };
    }

    if (this.namespace === 'drawguess') {
      const state = room.rawState as DrawGuessGameState | null;
      const publicState = state ? drawEngine.sanitizePublicDrawGuessState(state, viewerUid) : null;
      return {
        code: room.code,
        hostUid: room.hostUid,
        isPublic: room.isPublic,
        status: room.status,
        options: room.options,
        members: room.participants,
        phaseDeadlineMs: room.deadlineMs,
        state: publicState,
        notice: notice || null,
      };
    }

    let publicTurnState: unknown = room.rawState;
    if (this.namespace === 'dominoes' && room.rawState) {
      const seatIdx = room.participants.findIndex((p) => p.uid === viewerUid);
      publicTurnState = dominoesEngine.sanitizePublicDominoesState(
        room.rawState as DominoesState,
        seatIdx >= 0 ? seatIdx : 0
      );
    }

    return {
      code: room.code,
      game: this.namespace,
      hostUid: room.hostUid,
      maxPlayers: room.maxPlayers,
      isPublic: room.isPublic,
      status: room.status,
      options: room.options,
      seats: room.participants,
      turnDeadlineMs: room.deadlineMs,
      state: publicTurnState,
      lastPoolShot: this.namespace === 'pool' ? room.lastPoolShot : null,
      notice: notice || null,
    };
  }

  private buildBroadcastPayload(notice?: string | null): Record<string, unknown> {
    const room = this.room!;
    const humanParticipants = room.participants.filter((p) => !p.isBot);

    if (this.namespace === 'mafia') {
      const state = room.rawState as MafiaGameState | null;
      const baseState = state ? mafiaEngine.sanitizePublicMafiaState(state, '__base__') : null;
      const privateByUid: Record<string, Record<string, unknown>> = {};
      if (state) {
        for (const p of humanParticipants) {
          const v = mafiaEngine.sanitizePublicMafiaState(state, p.uid);
          const alivePlayer = v.players.find((pl) => pl.uid === p.uid);
          privateByUid[p.uid] = {
            myUid: v.myUid,
            myRole: v.myRole,
            fellowMafiaUids: v.fellowMafiaUids,
            myDetectiveChecks: v.myDetectiveChecks,
            myNightActionTarget: v.myNightActionTarget,
            mafiaNightVotes: v.mafiaNightVotes,
            forceMuted: Boolean(v.phase === 'night' || !alivePlayer?.alive),
            forceMuteReason:
              v.phase === 'night'
                ? 'Night falls — all voices silenced'
                : !alivePlayer?.alive
                  ? 'Eliminated spirits are muted'
                  : null,
          };
        }
      }
      return {
        kind: 'room_snapshot',
        game: this.namespace,
        code: room.code,
        hostUid: room.hostUid,
        isPublic: room.isPublic,
        maxPlayers: room.maxPlayers,
        status: room.status,
        options: room.options,
        participants: room.participants,
        kickedUids: Array.from(room.kickedUids),
        deadlineMs: room.deadlineMs,
        baseState,
        privateByUid,
        notice: notice || null,
      };
    }

    if (this.namespace === 'drawguess') {
      const state = room.rawState as DrawGuessGameState | null;
      const sharedStrokes = state ? state.strokes.slice(-120) : [];
      const strippedState = state ? { ...state, strokes: [] } : null;
      const baseState = strippedState
        ? drawEngine.sanitizePublicDrawGuessState(strippedState, '__base__')
        : null;
      const privateByUid: Record<string, Record<string, unknown>> = {};
      if (strippedState) {
        for (const p of humanParticipants) {
          const v = drawEngine.sanitizePublicDrawGuessState(strippedState, p.uid);
          if (v.wordChoices.length > 0 || v.secretWord !== null) {
            privateByUid[p.uid] = {
              wordChoices: v.wordChoices,
              secretWord: v.secretWord,
            };
          }
        }
      }
      return {
        kind: 'room_snapshot',
        game: this.namespace,
        code: room.code,
        hostUid: room.hostUid,
        isPublic: room.isPublic,
        maxPlayers: room.maxPlayers,
        status: room.status,
        options: room.options,
        participants: room.participants,
        kickedUids: Array.from(room.kickedUids),
        deadlineMs: room.deadlineMs,
        baseState,
        sharedStrokes,
        privateByUid,
        notice: notice || null,
      };
    }

    if (this.namespace === 'dominoes') {
      const state = room.rawState as DominoesState | null;
      const rawBase = state ? dominoesEngine.sanitizePublicDominoesState(state, 0) : null;
      const baseState = rawBase ? { ...rawBase, viewerHand: [] } : null;
      const privateByUid: Record<string, Record<string, unknown>> = {};
      if (state) {
        for (const p of humanParticipants) {
          const v = dominoesEngine.sanitizePublicDominoesState(state, p.seat);
          privateByUid[p.uid] = {
            viewerHand: v.viewerHand,
            viewerSeat: v.viewerSeat,
          };
        }
      }
      return {
        kind: 'room_snapshot',
        game: this.namespace,
        code: room.code,
        hostUid: room.hostUid,
        isPublic: room.isPublic,
        maxPlayers: room.maxPlayers,
        status: room.status,
        options: room.options,
        participants: room.participants,
        deadlineMs: room.deadlineMs,
        baseState,
        privateByUid,
        notice: notice || null,
      };
    }

    return {
      kind: 'room_snapshot',
      game: this.namespace,
      code: room.code,
      hostUid: room.hostUid,
      isPublic: room.isPublic,
      maxPlayers: room.maxPlayers,
      status: room.status,
      options: room.options,
      participants: room.participants,
      deadlineMs: room.deadlineMs,
      baseState: room.rawState,
      lastPoolShot: this.namespace === 'pool' ? room.lastPoolShot : null,
      notice: notice || null,
    };
  }

  private broadcastHostState(notice?: string | null): void {
    if (!this.room || !this.isHost()) return;
    // Update local host UI instantaneously
    this.callbacks.onRoomSnapshot(this.buildViewerSnapshot(this.room, this.playerId, notice));
    // Publish shared snapshot to Firestore events for guests
    const payload = this.buildBroadcastPayload(notice);
    void publishGameRoomEvent({
      roomCode: this.room.code,
      gameId: this.namespace as ArcadeGameId,
      senderName: this.playerName,
      kind: 'state',
      payload,
    }).catch((err) => {
      console.warn('[FirestoreGameRelay] publish state warning:', err);
    });
  }

  private applySnapshotFromEvent(payload: Record<string, unknown>): void {
    if (this.isHost()) return;
    const code = String(payload.code || '');
    if (!code) return;
    const kicked = Array.isArray(payload.kickedUids)
      ? payload.kickedUids.map((u) => String(u))
      : [];
    if (kicked.includes(this.playerId)) {
      this.cleanupSubscriptions();
      this.room = null;
      this.callbacks.onKicked('Removed by host.');
      return;
    }

    const participants = Array.isArray(payload.participants)
      ? (payload.participants as RelaySeatOrMember[])
      : [];
    const options =
      payload.options && typeof payload.options === 'object'
        ? (payload.options as Record<string, unknown>)
        : {};
    const status = (payload.status as 'waiting' | 'playing' | 'finished') || 'waiting';
    const deadlineMs = typeof payload.deadlineMs === 'number' ? payload.deadlineMs : null;
    const notice = typeof payload.notice === 'string' ? payload.notice : null;
    const privateByUid =
      payload.privateByUid && typeof payload.privateByUid === 'object'
        ? (payload.privateByUid as Record<string, Record<string, unknown>>)
        : {};
    const myPrivate = privateByUid[this.playerId] || {};

    let mergedState: Record<string, unknown> | null =
      payload.baseState && typeof payload.baseState === 'object'
        ? { ...(payload.baseState as Record<string, unknown>) }
        : null;

    if (mergedState) {
      if (this.namespace === 'drawguess' && Array.isArray(payload.sharedStrokes)) {
        mergedState.strokes = payload.sharedStrokes;
      }
      mergedState = { ...mergedState, ...myPrivate };
    }

    this.room = {
      code,
      namespace: this.namespace,
      hostUid: String(payload.hostUid || ''),
      isPublic: Boolean(payload.isPublic),
      maxPlayers: Number(payload.maxPlayers) || 2,
      status,
      options,
      participants,
      kickedUids: new Set(kicked),
      rawState: mergedState,
      deadlineMs,
      lastPoolShot: (payload.lastPoolShot as { input: PoolShotInput; event: PoolShotEvent } | null) || null,
    };

    if (this.isPartyGame()) {
      this.callbacks.onRoomSnapshot({
        code,
        hostUid: this.room.hostUid,
        isPublic: this.room.isPublic,
        status,
        options,
        members: participants,
        phaseDeadlineMs: deadlineMs,
        forceMuted: Boolean(myPrivate.forceMuted),
        forceMuteReason: (myPrivate.forceMuteReason as string | null) ?? null,
        state: mergedState,
        notice,
      });
    } else {
      this.callbacks.onRoomSnapshot({
        code,
        game: this.namespace,
        hostUid: this.room.hostUid,
        maxPlayers: this.room.maxPlayers,
        isPublic: this.room.isPublic,
        status,
        options,
        seats: participants,
        turnDeadlineMs: deadlineMs,
        state: mergedState,
        lastPoolShot: this.room.lastPoolShot,
        notice,
      });
    }
  }

  private attachRoomListeners(code: string): void {
    this.cleanupSubscriptions();
    this.unsubRoom = subscribeGameRoom(
      code,
      (docRoom) => {
        if (!docRoom) {
          this.cleanupSubscriptions();
          this.room = null;
          this.callbacks.onError('Room closed by host.');
          return;
        }
        this.handleRoomDocUpdate(docRoom);
      },
      (err) => {
        this.callbacks.onError(err.message);
      }
    );

    this.unsubEvents = subscribeGameRoomEvents(
      code,
      (events) => {
        this.handleIncomingEvents(events);
      },
      (err) => {
        this.callbacks.onError(err.message);
      }
    );
  }

  private handleRoomDocUpdate(docRoom: GameRoomDocument): void {
    if (!this.room || !this.isHost()) return;
    if (this.room.status !== 'waiting') return;

    const existingBots = this.room.participants.filter((p) => p.isBot);
    const syncedHumans: RelaySeatOrMember[] = [];
    for (const p of docRoom.participants) {
      if (this.room.kickedUids.has(p.userId)) continue;
      syncedHumans.push({
        seat: syncedHumans.length,
        uid: p.userId,
        name: cleanName(p.username, 'Player'),
        connected: true,
        isBot: false,
        disconnectedAt: null,
      });
    }

    const combined = [...syncedHumans, ...existingBots]
      .slice(0, this.room.maxPlayers)
      .map((m, idx) => ({ ...m, seat: idx }));

    const prevKey = this.room.participants.map((p) => `${p.uid}:${p.name}`).join('|');
    const nextKey = combined.map((p) => `${p.uid}:${p.name}`).join('|');
    if (prevKey === nextKey) return;

    this.room.participants = combined;
    const latest = combined[combined.length - 1];
    if (!this.isPartyGame() && this.room.participants.length >= this.room.maxPlayers) {
      this.startTurnMatch();
    } else {
      this.broadcastHostState(latest ? `${latest.name} joined the room!` : null);
    }
  }

  private handleIncomingEvents(events: GameRoomEventRecord[]): void {
    for (const ev of events) {
      if (this.seenEventIds.has(ev.eventId)) continue;
      this.seenEventIds.add(ev.eventId);

      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(ev.payloadJson) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== 'object') continue;

      if (parsed.kind === 'room_snapshot' && ev.kind === 'state') {
        this.applySnapshotFromEvent(parsed);
        continue;
      }

      if (parsed.kind === 'draw_stroke') {
        const stroke = parsed.stroke as DrawGuessStroke | undefined;
        if (stroke && ev.senderUid !== this.playerId) {
          this.callbacks.onCustomEvent('draw:stroke', { stroke });
        }
        if (this.isHost() && this.room?.rawState && this.namespace === 'drawguess' && stroke) {
          const res = drawEngine.applyMove(this.room.rawState as DrawGuessGameState, {
            type: 'add_stroke',
            playerUid: ev.senderUid,
            stroke,
          });
          if (res.ok) {
            this.room.rawState = res.state;
          }
        }
        continue;
      }

      if (parsed.kind === 'draw_timer' && ev.senderUid !== this.playerId) {
        this.callbacks.onCustomEvent('draw:timer', {
          secondsRemaining: parsed.secondsRemaining,
        });
        continue;
      }

      if (parsed.kind === 'draw_guess_feedback' && parsed.targetUid === this.playerId) {
        this.callbacks.onCustomEvent('draw:guess_feedback', {
          status: parsed.status,
          message: parsed.message,
        });
        continue;
      }

      if (parsed.kind === 'client_action' && this.isHost() && ev.senderUid !== this.playerId) {
        this.processHostClientAction(parsed as RelayActionPayload, ev.senderUid);
      }
    }
  }

  private createInitialTurnState(room: RelayInternalRoom): unknown {
    if (this.namespace === 'ayo') {
      return ayoEngine.createInitialAyoState({
        variant: (room.options.ayoVariant as AyoRuleVariant) || 'oware_abapa',
      });
    }
    if (this.namespace === 'draughts') {
      return draughtsEngine.createInitialDraughtsState({
        variant: (room.options.draughtsVariant as DraughtsVariant) || 'international_10x10',
      });
    }
    if (this.namespace === 'dominoes') {
      const count = (room.participants.length === 4
        ? 4
        : room.participants.length === 3
          ? 3
          : 2) as 2 | 3 | 4;
      return dominoesEngine.createInitialDominoesState({
        mode: (room.options.dominoesMode as DominoesMode) || 'block',
        playerCount: count,
        teamMode: count === 4 && Boolean(room.options.dominoesTeamMode),
        targetScore: Number(room.options.dominoesTargetScore) || 100,
      });
    }
    return poolEngine.createInitialPoolState();
  }

  private startTurnMatch(): void {
    const room = this.room;
    if (!room || !this.isHost()) return;
    room.rawState = this.createInitialTurnState(room);
    room.status = 'playing';
    room.lastPoolShot = null;
    this.scheduleTurnOrBot();
    this.broadcastHostState('Match started! Good luck.');
  }

  private scheduleTurnOrBot(): void {
    if (this.turnTimer !== null) {
      window.clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    if (this.botTimer !== null) {
      window.clearTimeout(this.botTimer);
      this.botTimer = null;
    }
    const room = this.room;
    if (!room || !room.rawState || room.status !== 'playing' || !this.isHost()) {
      if (room) room.deadlineMs = null;
      return;
    }
    if (isTurnGameFinished(room.rawState)) {
      room.status = 'finished';
      room.deadlineMs = null;
      return;
    }
    if (this.namespace === 'dominoes' && (room.rawState as DominoesState).status === 'round_over') {
      room.deadlineMs = null;
      return;
    }

    const turnSeatIdx = getTurnSeatIndex(this.namespace, room.rawState);
    const activeSeat = room.participants[turnSeatIdx];
    room.deadlineMs = Date.now() + 30_000;

    if (activeSeat?.isBot) {
      this.botTimer = window.setTimeout(() => {
        this.executeBotTurn();
      }, 650);
    }
  }

  private executeBotTurn(): void {
    const room = this.room;
    if (!room || !room.rawState || room.status !== 'playing' || !this.isHost()) return;
    const turnIdx = getTurnSeatIndex(this.namespace, room.rawState);
    const activeSeat = room.participants[turnIdx];
    if (!activeSeat?.isBot) return;

    if (this.namespace === 'ayo') {
      const s = room.rawState as AyoState;
      const move = ayoEngine.pickAiMove(s, 'hard');
      if (move) {
        const res = ayoEngine.applyMove(s, { ...move, clientMoveId: `bot-${Date.now()}` });
        if (res.ok) room.rawState = res.state;
      }
    } else if (this.namespace === 'draughts') {
      const s = room.rawState as DraughtsState;
      const move = draughtsEngine.pickAiMove(s, 'hard');
      if (move) {
        const res = draughtsEngine.applyMove(s, { ...move, clientMoveId: `bot-${Date.now()}` });
        if (res.ok) room.rawState = res.state;
      }
    } else if (this.namespace === 'dominoes') {
      const s = room.rawState as DominoesState;
      const move = dominoesEngine.pickAiMove(s, 'hard');
      if (move) {
        const res = dominoesEngine.applyMove(s, { ...move, clientMoveId: `bot-${Date.now()}` });
        if (res.ok) room.rawState = res.state;
      }
    } else if (this.namespace === 'pool') {
      const s = room.rawState as PoolState;
      const shot = poolEngine.pickAiMove(s, 'hard');
      if (shot) {
        const res = poolEngine.applyMove(s, { ...shot, clientMoveId: `bot-${Date.now()}` });
        if (res.ok) {
          room.rawState = res.state;
          room.lastPoolShot = { input: shot, event: res.event };
        }
      }
    }

    this.scheduleTurnOrBot();
    this.broadcastHostState();
  }

  private startMafiaMatch(): void {
    const room = this.room;
    if (!room || !this.isHost()) return;
    if (room.participants.length < 5 || room.participants.length > 12) return;
    room.rawState = mafiaEngine.createMafiaGame({
      players: room.participants.map((m) => ({ uid: m.uid, name: m.name, isBot: m.isBot })),
      nightSeconds: Number(room.options.nightSeconds) || 25,
      discussionSeconds: Number(room.options.discussionSeconds) || 45,
      voteSeconds: Number(room.options.voteSeconds) || 25,
    });
    room.status = 'playing';
    this.scheduleMafiaPhase();
    this.broadcastHostState('Night falls across the Temple. Check your secret role card.');
  }

  private scheduleMafiaPhase(): void {
    if (this.phaseTimer !== null) {
      window.clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
    if (this.botTimer !== null) {
      window.clearTimeout(this.botTimer);
      this.botTimer = null;
    }
    const room = this.room;
    const state = room?.rawState as MafiaGameState | null;
    if (!room || !state || room.status !== 'playing' || !this.isHost()) {
      if (room) room.deadlineMs = null;
      return;
    }
    if (state.phase === 'finished') {
      room.status = 'finished';
      room.deadlineMs = null;
      return;
    }

    const durationSec =
      state.phase === 'night'
        ? state.nightSeconds
        : state.phase === 'day_discuss'
          ? state.discussionSeconds
          : state.voteSeconds;
    room.deadlineMs = Date.now() + durationSec * 1000;

    if (state.phase === 'night' || state.phase === 'day_vote') {
      this.botTimer = window.setTimeout(() => {
        if (!this.room || this.room.status !== 'playing' || !this.isHost()) return;
        let cur = this.room.rawState as MafiaGameState | null;
        if (!cur) return;
        if (cur.phase === 'night') {
          cur = mafiaEngine.fillBotNightActions(cur, true);
          this.room.rawState = cur;
          if (mafiaEngine.areAllNightActionsSubmitted(cur)) {
            const adv = mafiaEngine.applyMove(cur, { type: 'advance_phase', playerUid: 'system' });
            if (adv.ok) {
              this.room.rawState = adv.state;
              this.scheduleMafiaPhase();
              this.broadcastHostState();
              return;
            }
          }
          this.broadcastHostState();
        } else if (cur.phase === 'day_vote') {
          cur = mafiaEngine.fillBotDayVotes(cur, true);
          this.room.rawState = cur;
          if (cur.phase !== 'day_vote') {
            this.scheduleMafiaPhase();
          }
          this.broadcastHostState();
        }
      }, 1500);
    }

    this.phaseTimer = window.setTimeout(() => {
      if (!this.room || this.room.status !== 'playing' || !this.isHost()) return;
      let cur = this.room.rawState as MafiaGameState | null;
      if (!cur) return;
      if (cur.phase === 'night') cur = mafiaEngine.fillBotNightActions(cur, false);
      else if (cur.phase === 'day_vote') cur = mafiaEngine.fillBotDayVotes(cur, false);
      if (cur.phase !== 'finished') {
        const adv = mafiaEngine.applyMove(cur, { type: 'advance_phase', playerUid: 'system' });
        if (adv.ok) cur = adv.state;
      }
      this.room.rawState = cur;
      this.scheduleMafiaPhase();
      this.broadcastHostState();
    }, durationSec * 1000);
  }

  private startDrawGuessMatch(): void {
    const room = this.room;
    if (!room || !this.isHost()) return;
    if (room.participants.length < 3 || room.participants.length > 10) return;
    room.rawState = drawEngine.createDrawGuessGame({
      players: room.participants.map((m) => ({ uid: m.uid, name: m.name, isBot: m.isBot })),
      roundsPerPlayer: Number(room.options.roundsPerPlayer) || 2,
      turnSeconds: Number(room.options.turnSeconds) || 80,
    });
    room.status = 'playing';
    this.scheduleDrawGuessPhase();
    this.broadcastHostState('Canvas open — may the sharpest eye win!');
  }

  private scheduleDrawGuessPhase(): void {
    if (this.phaseTimer !== null) {
      window.clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
    if (this.drawTickInterval !== null) {
      window.clearInterval(this.drawTickInterval);
      this.drawTickInterval = null;
    }
    for (const t of this.botTimers) window.clearTimeout(t);
    this.botTimers = [];

    const room = this.room;
    const state = room?.rawState as DrawGuessGameState | null;
    if (!room || !state || room.status !== 'playing' || !this.isHost()) {
      if (room) room.deadlineMs = null;
      return;
    }
    if (state.phase === 'finished') {
      room.status = 'finished';
      room.deadlineMs = null;
      return;
    }

    const drawerMember = room.participants.find((m) => m.uid === state.drawerUid);

    if (state.phase === 'choosing_word') {
      const waitMs = drawerMember?.isBot ? 900 : 15_000;
      room.deadlineMs = Date.now() + waitMs;
      this.phaseTimer = window.setTimeout(() => {
        const cur = this.room?.rawState as DrawGuessGameState | null;
        if (!cur || cur.phase !== 'choosing_word' || !this.isHost()) return;
        const adv = drawEngine.applyMove(cur, { type: 'advance_turn', playerUid: 'system' });
        if (adv.ok) {
          this.room!.rawState = adv.state;
          this.scheduleDrawGuessPhase();
          this.broadcastHostState();
        }
      }, waitMs);
      return;
    }

    if (state.phase === 'drawing') {
      room.deadlineMs = Date.now() + state.secondsRemaining * 1000;

      if (drawerMember?.isBot && state.secretWord) {
        const botStrokes = drawEngine.buildBotDoodleStrokes(state.secretWord);
        botStrokes.forEach((stroke, idx) => {
          const bt = window.setTimeout(() => {
            const cur = this.room?.rawState as DrawGuessGameState | null;
            if (!cur || cur.phase !== 'drawing' || !this.isHost()) return;
            const res = drawEngine.applyMove(cur, {
              type: 'add_stroke',
              playerUid: drawerMember.uid,
              stroke,
            });
            if (res.ok) {
              this.room!.rawState = res.state;
              const finalStroke = res.state.strokes[res.state.strokes.length - 1];
              this.callbacks.onCustomEvent('draw:stroke', { stroke: finalStroke });
              void publishGameRoomEvent({
                roomCode: this.room!.code,
                gameId: 'drawguess',
                senderName: this.playerName,
                kind: 'signal',
                payload: { kind: 'draw_stroke', stroke: finalStroke },
              }).catch(() => {});
            }
          }, 900 + idx * 950);
          this.botTimers.push(bt);
        });
      }

      this.drawTickInterval = window.setInterval(() => {
        const cur = this.room?.rawState as DrawGuessGameState | null;
        if (!cur || cur.phase !== 'drawing' || !this.isHost()) {
          if (this.drawTickInterval !== null) {
            window.clearInterval(this.drawTickInterval);
            this.drawTickInterval = null;
          }
          return;
        }
        const nextSec = cur.secondsRemaining - 1;
        const prevHints = cur.revealedHintIndices.length;
        const tickRes = drawEngine.applyMove(cur, {
          type: 'tick_timer',
          playerUid: 'system',
          secondsRemaining: nextSec,
        });
        if (!tickRes.ok) return;
        this.room!.rawState = tickRes.state;

        if (tickRes.state.phase !== 'drawing') {
          this.scheduleDrawGuessPhase();
          this.broadcastHostState();
        } else if (tickRes.state.revealedHintIndices.length !== prevHints) {
          this.broadcastHostState();
        } else {
          this.callbacks.onCustomEvent('draw:timer', {
            secondsRemaining: tickRes.state.secondsRemaining,
          });
        }
      }, 1000);
      return;
    }

    if (state.phase === 'round_reveal') {
      const revealMs = 4200;
      room.deadlineMs = Date.now() + revealMs;
      this.phaseTimer = window.setTimeout(() => {
        const cur = this.room?.rawState as DrawGuessGameState | null;
        if (!cur || cur.phase !== 'round_reveal' || !this.isHost()) return;
        const adv = drawEngine.applyMove(cur, { type: 'advance_turn', playerUid: 'system' });
        if (adv.ok) {
          this.room!.rawState = adv.state;
          this.scheduleDrawGuessPhase();
          this.broadcastHostState();
        }
      }, revealMs);
    }
  }

  private processHostClientAction(payload: RelayActionPayload, actorUid: string): void {
    const room = this.room;
    if (!room || !this.isHost()) return;

    if (payload.kind !== 'client_action') return;

    if (payload.action === 'rematch') {
      if (this.namespace === 'mafia') this.startMafiaMatch();
      else if (this.namespace === 'drawguess') this.startDrawGuessMatch();
      else this.startTurnMatch();
      return;
    }

    if (payload.action === 'next_round' && this.namespace === 'dominoes' && room.rawState) {
      const s = room.rawState as DominoesState;
      if (s.status !== 'round_over') return;
      room.rawState = dominoesEngine.startNextDominoesRound(s);
      this.scheduleTurnOrBot();
      this.broadcastHostState('New Dominoes round started!');
      return;
    }

    if (payload.action === 'draw_offer' && this.namespace === 'draughts' && room.rawState) {
      const seatIdx = room.participants.findIndex((p) => p.uid === actorUid);
      const actorOwner: DraughtsOwner = seatIdx === 1 ? 'black' : 'white';
      const res = draughtsEngine.offerDraughtsDraw(room.rawState as DraughtsState, actorOwner);
      if (res.ok) {
        room.rawState = res.state;
        this.broadcastHostState(`${actorOwner === 'white' ? 'White' : 'Black'} offered a draw.`);
      }
      return;
    }

    if (payload.action === 'draw_respond' && this.namespace === 'draughts' && room.rawState) {
      const seatIdx = room.participants.findIndex((p) => p.uid === actorUid);
      const actorOwner: DraughtsOwner = seatIdx === 1 ? 'black' : 'white';
      const res = draughtsEngine.respondDraughtsDraw(
        room.rawState as DraughtsState,
        actorOwner,
        Boolean(payload.accept)
      );
      if (res.ok) {
        room.rawState = res.state;
        if (res.state.status === 'finished') room.status = 'finished';
        this.scheduleTurnOrBot();
        this.broadcastHostState(payload.accept ? 'Draw accepted by agreement.' : 'Draw declined.');
      }
      return;
    }

    if (payload.action === 'move' && room.rawState) {
      this.applyMoveOnHost(actorUid, payload.move);
    }
  }

  private applyMoveOnHost(actorUid: string, rawMove: unknown): void {
    const room = this.room;
    if (!room || !room.rawState || room.status !== 'playing' || !this.isHost()) return;

    if (this.namespace === 'mafia') {
      const cur = room.rawState as MafiaGameState;
      const prevPhase = cur.phase;
      const move = { ...(rawMove as Record<string, unknown>), playerUid: actorUid } as MafiaMove;
      const res = mafiaEngine.applyMove(cur, move);
      if (!res.ok) {
        if (actorUid === this.playerId) this.callbacks.onError(res.error || 'Action rejected.');
        return;
      }
      room.rawState = res.state;
      if (res.state.phase === 'night' && mafiaEngine.areAllNightActionsSubmitted(res.state)) {
        const adv = mafiaEngine.applyMove(res.state, { type: 'advance_phase', playerUid: 'system' });
        if (adv.ok) room.rawState = adv.state;
      }
      if ((room.rawState as MafiaGameState).phase !== prevPhase) {
        this.scheduleMafiaPhase();
      }
      this.broadcastHostState();
      return;
    }

    if (this.namespace === 'drawguess') {
      const cur = room.rawState as DrawGuessGameState;
      const prevPhase = cur.phase;
      const move = { ...(rawMove as Record<string, unknown>), playerUid: actorUid } as DrawGuessMove;
      const res = drawEngine.applyMove(cur, move);
      if (!res.ok) {
        if (actorUid === this.playerId) this.callbacks.onError(res.error || 'Action rejected.');
        return;
      }
      room.rawState = res.state;
      if (res.state.phase !== prevPhase) {
        this.scheduleDrawGuessPhase();
      }
      if (move.type === 'submit_guess') {
        const solvedNow = res.state.solvedUids.includes(actorUid) && !cur.solvedUids.includes(actorUid);
        const feedback = solvedNow
          ? { status: 'correct', message: 'Spot on! You guessed the word!' }
          : res.guessResult === 'close'
            ? { status: 'close', message: 'SO CLOSE! Almost right!' }
            : null;
        if (feedback) {
          if (actorUid === this.playerId) {
            this.callbacks.onCustomEvent('draw:guess_feedback', feedback);
          } else {
            void publishGameRoomEvent({
              roomCode: room.code,
              gameId: 'drawguess',
              senderName: this.playerName,
              kind: 'signal',
              payload: { kind: 'draw_guess_feedback', targetUid: actorUid, ...feedback },
            }).catch(() => {});
          }
        }
      }
      this.broadcastHostState();
      return;
    }

    const seatIdx = room.participants.findIndex((p) => p.uid === actorUid);
    if (seatIdx < 0) return;

    if (this.namespace === 'ayo') {
      const move = { ...(rawMove as Record<string, unknown>), player: seatIdx as 0 | 1 } as AyoMove;
      const res = ayoEngine.applyMove(room.rawState as AyoState, move);
      if (!res.ok) {
        if (actorUid === this.playerId) this.callbacks.onError(res.error || 'Illegal move.');
        return;
      }
      room.rawState = res.state;
    } else if (this.namespace === 'draughts') {
      const move = {
        ...(rawMove as Record<string, unknown>),
        player: (seatIdx === 1 ? 'black' : 'white') as DraughtsOwner,
      } as DraughtsMove;
      const res = draughtsEngine.applyMove(room.rawState as DraughtsState, move);
      if (!res.ok) {
        if (actorUid === this.playerId) this.callbacks.onError(res.error || 'Illegal move.');
        return;
      }
      room.rawState = res.state;
    } else if (this.namespace === 'dominoes') {
      const move = { ...(rawMove as Record<string, unknown>), player: seatIdx } as DominoMove;
      const res = dominoesEngine.applyMove(room.rawState as DominoesState, move);
      if (!res.ok) {
        if (actorUid === this.playerId) this.callbacks.onError(res.error || 'Illegal move.');
        return;
      }
      room.rawState = res.state;
    } else if (this.namespace === 'pool') {
      const shot = {
        ...(rawMove as Record<string, unknown>),
        player: seatIdx as 0 | 1,
      } as PoolShotInput;
      const res = poolEngine.applyMove(room.rawState as PoolState, shot);
      if (!res.ok) {
        if (actorUid === this.playerId) this.callbacks.onError(res.error || 'Illegal shot.');
        return;
      }
      room.rawState = res.state;
      room.lastPoolShot = { input: shot, event: res.event };
    }

    this.scheduleTurnOrBot();
    this.broadcastHostState();
  }

  public async handleEmit(event: string, rawPayload?: unknown): Promise<void> {
    const payload = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
      string,
      unknown
    >;

    if (event === 'rooms:get_public') {
      return;
    }

    if (event === 'room:create') {
      await this.createRoom(payload);
      return;
    }

    if (event === 'room:join') {
      await this.joinRoom(String(payload.code || ''));
      return;
    }

    if (event === 'matchmaking:join') {
      await this.joinQuickMatch(payload);
      return;
    }

    if (event === 'matchmaking:cancel') {
      this.matchmakingCancelled = true;
      this.callbacks.onSearching(false);
      if (this.activeMatchSlotCode) {
        await leaveOrDeleteGameRoom(this.activeMatchSlotCode).catch(() => {});
        this.activeMatchSlotCode = null;
      }
      return;
    }

    if (event === 'room:leave') {
      const code = this.room?.code;
      this.cleanupSubscriptions();
      this.room = null;
      if (code) {
        await leaveOrDeleteGameRoom(code).catch(() => {});
      }
      return;
    }

    if (!this.room) return;

    if (event === 'room:fill_bots') {
      if (!this.isHost() || this.room.status !== 'waiting') return;
      const maxCap = this.namespace === 'mafia' ? 12 : 10;
      const minTarget = this.namespace === 'mafia' ? 5 : 3;
      const desired = Math.min(maxCap, Math.max(minTarget, Number(payload.targetCount) || minTarget));
      let n = 1;
      while (this.room.participants.length < desired) {
        this.room.participants.push({
          seat: this.room.participants.length,
          uid: `bot-${this.room.code}-${n}`,
          name: this.namespace === 'drawguess' ? `Brush Bot ${n}` : `Temple Bot ${n}`,
          connected: true,
          isBot: true,
          disconnectedAt: null,
        });
        n += 1;
      }
      this.broadcastHostState(`Ready with ${this.room.participants.length} players!`);
      return;
    }

    if (event === 'room:fill_bots_and_start') {
      if (!this.isHost() || this.room.status !== 'waiting') return;
      let n = 1;
      while (this.room.participants.length < this.room.maxPlayers) {
        this.room.participants.push({
          seat: this.room.participants.length,
          uid: `bot-${this.room.code}-${n}`,
          name: `Temple Bot ${n}`,
          connected: true,
          isBot: true,
          disconnectedAt: null,
        });
        n += 1;
      }
      this.startTurnMatch();
      return;
    }

    if (event === 'room:kick') {
      if (!this.isHost()) return;
      const targetUid = String(payload.targetUid || '');
      if (!targetUid || targetUid === this.playerId) return;
      const target = this.room.participants.find((m) => m.uid === targetUid);
      if (!target) return;
      this.room.kickedUids.add(targetUid);
      if (this.room.status === 'waiting') {
        this.room.participants = this.room.participants
          .filter((m) => m.uid !== targetUid)
          .map((m, idx) => ({ ...m, seat: idx }));
      } else {
        target.isBot = true;
        target.connected = false;
      }
      this.broadcastHostState(`${target.name} was removed by the host.`);
      return;
    }

    if (event === 'room:start') {
      if (!this.isHost() || this.room.status !== 'waiting') return;
      if (this.namespace === 'mafia') {
        if (this.room.participants.length < 5) {
          this.callbacks.onError('Need at least 5 players (or tap Fill with Bots).');
          return;
        }
        this.startMafiaMatch();
      } else if (this.namespace === 'drawguess') {
        if (this.room.participants.length < 3) {
          this.callbacks.onError('Need at least 3 players (or tap Fill with Bots to start).');
          return;
        }
        this.startDrawGuessMatch();
      } else {
        this.startTurnMatch();
      }
      return;
    }

    if (event === 'draw:stroke' && this.namespace === 'drawguess') {
      const stroke = payload.stroke as DrawGuessStroke | undefined;
      if (!stroke) return;
      if (this.isHost() && this.room.rawState) {
        const res = drawEngine.applyMove(this.room.rawState as DrawGuessGameState, {
          type: 'add_stroke',
          playerUid: this.playerId,
          stroke,
        });
        if (!res.ok) return;
        this.room.rawState = res.state;
        const added = res.state.strokes[res.state.strokes.length - 1];
        void publishGameRoomEvent({
          roomCode: this.room.code,
          gameId: 'drawguess',
          senderName: this.playerName,
          kind: 'signal',
          payload: { kind: 'draw_stroke', stroke: added },
        }).catch(() => {});
      } else {
        await publishGameRoomEvent({
          roomCode: this.room.code,
          gameId: 'drawguess',
          senderName: this.playerName,
          kind: 'signal',
          payload: { kind: 'draw_stroke', stroke },
        }).catch(() => {});
      }
      return;
    }

    if (event === 'game:move') {
      if (this.isHost()) {
        this.applyMoveOnHost(this.playerId, payload.move);
      } else {
        await publishGameRoomEvent({
          roomCode: this.room.code,
          gameId: this.namespace as ArcadeGameId,
          senderName: this.playerName,
          kind: 'signal',
          payload: {
            kind: 'client_action',
            action: 'move',
            uid: this.playerId,
            playerName: this.playerName,
            move: payload.move,
          },
        }).catch((err) => {
          this.callbacks.onError(err instanceof Error ? err.message : 'Failed to send move.');
        });
      }
      return;
    }

    if (event === 'game:draw_offer') {
      if (this.isHost()) {
        this.processHostClientAction({ kind: 'client_action', action: 'draw_offer', uid: this.playerId }, this.playerId);
      } else {
        await publishGameRoomEvent({
          roomCode: this.room.code,
          gameId: this.namespace as ArcadeGameId,
          senderName: this.playerName,
          kind: 'signal',
          payload: { kind: 'client_action', action: 'draw_offer', uid: this.playerId },
        }).catch(() => {});
      }
      return;
    }

    if (event === 'game:draw_respond') {
      const accept = Boolean(payload.accept);
      if (this.isHost()) {
        this.processHostClientAction(
          { kind: 'client_action', action: 'draw_respond', uid: this.playerId, accept },
          this.playerId
        );
      } else {
        await publishGameRoomEvent({
          roomCode: this.room.code,
          gameId: this.namespace as ArcadeGameId,
          senderName: this.playerName,
          kind: 'signal',
          payload: { kind: 'client_action', action: 'draw_respond', uid: this.playerId, accept },
        }).catch(() => {});
      }
      return;
    }

    if (event === 'game:next_round') {
      if (this.isHost()) {
        this.processHostClientAction({ kind: 'client_action', action: 'next_round', uid: this.playerId }, this.playerId);
      } else {
        await publishGameRoomEvent({
          roomCode: this.room.code,
          gameId: this.namespace as ArcadeGameId,
          senderName: this.playerName,
          kind: 'signal',
          payload: { kind: 'client_action', action: 'next_round', uid: this.playerId },
        }).catch(() => {});
      }
      return;
    }

    if (event === 'game:rematch') {
      if (this.isHost()) {
        this.processHostClientAction({ kind: 'client_action', action: 'rematch', uid: this.playerId }, this.playerId);
      } else {
        await publishGameRoomEvent({
          roomCode: this.room.code,
          gameId: this.namespace as ArcadeGameId,
          senderName: this.playerName,
          kind: 'signal',
          payload: { kind: 'client_action', action: 'rematch', uid: this.playerId },
        }).catch(() => {});
      }
    }
  }

  private async createRoom(payload: Record<string, unknown>): Promise<void> {
    try {
      const opts =
        payload.options && typeof payload.options === 'object'
          ? (payload.options as Record<string, unknown>)
          : {};
      const maxPlayers =
        this.namespace === 'mafia'
          ? 12
          : this.namespace === 'drawguess'
            ? 10
            : this.namespace === 'dominoes'
              ? Math.min(4, Math.max(2, Number(opts.dominoesPlayerCount) || 2))
              : 2;

      const created = await createGameRoom({
        gameId: this.namespace as ArcadeGameId,
        hostName: this.playerName,
        transport: 'online',
      });

      this.room = {
        code: created.roomCode,
        namespace: this.namespace,
        hostUid: created.hostUserId,
        isPublic: Boolean(payload.isPublic),
        maxPlayers,
        status: 'waiting',
        options:
          this.namespace === 'drawguess'
            ? {
                roundsPerPlayer: Math.min(4, Math.max(1, Number(opts.roundsPerPlayer) || 2)),
                turnSeconds: Math.min(120, Math.max(40, Number(opts.turnSeconds) || 80)),
              }
            : this.namespace === 'mafia'
              ? {
                  nightSeconds: Math.min(45, Math.max(15, Number(opts.nightSeconds) || 25)),
                  discussionSeconds: Math.min(120, Math.max(25, Number(opts.discussionSeconds) || 45)),
                  voteSeconds: Math.min(45, Math.max(15, Number(opts.voteSeconds) || 25)),
                }
              : opts,
        participants: [
          {
            seat: 0,
            uid: created.hostUserId,
            name: created.hostName,
            connected: true,
            isBot: false,
            disconnectedAt: null,
          },
        ],
        kickedUids: new Set(),
        rawState: null,
        deadlineMs: null,
        lastPoolShot: null,
      };

      this.attachRoomListeners(created.roomCode);
      this.broadcastHostState(
        `Room ${created.roomCode} created! Share this 4-letter code with friends.`
      );
    } catch (err) {
      this.callbacks.onError(err instanceof Error ? err.message : 'Unable to create room code.');
    }
  }

  private async joinRoom(rawCode: string): Promise<void> {
    try {
      const code = String(rawCode || '').trim().toUpperCase();
      const maxPlayers = this.namespace === 'mafia' ? 12 : this.namespace === 'drawguess' ? 10 : 4;
      const joined = await joinGameRoom({
        roomCode: code,
        expectedGameId: this.namespace as ArcadeGameId,
        playerName: this.playerName,
        transport: 'online',
        maxPlayers,
      });

      const participants: RelaySeatOrMember[] = joined.participants.map((p, idx) => ({
        seat: idx,
        uid: p.userId,
        name: p.username,
        connected: true,
        isBot: false,
        disconnectedAt: null,
      }));

      this.room = {
        code: joined.roomCode,
        namespace: this.namespace,
        hostUid: joined.hostUserId,
        isPublic: false,
        maxPlayers,
        status: 'waiting',
        options: {},
        participants,
        kickedUids: new Set(),
        rawState: null,
        deadlineMs: null,
        lastPoolShot: null,
      };

      this.attachRoomListeners(joined.roomCode);
      this.callbacks.onRoomSnapshot(
        this.buildViewerSnapshot(this.room, this.playerId, `Joined room ${joined.roomCode}!`)
      );
    } catch (err) {
      this.callbacks.onError(err instanceof Error ? err.message : 'Unable to join room.');
    }
  }

  private async joinQuickMatch(payload: Record<string, unknown>): Promise<void> {
    this.matchmakingCancelled = false;
    this.callbacks.onSearching(true);
    const slotCode = `QM_${this.namespace.toUpperCase()}`;
    this.activeMatchSlotCode = slotCode;

    try {
      const res = await findOrCreateQuickMatchRoom({
        lobbySlotCode: slotCode,
        gameId: this.namespace as ArcadeGameId,
        playerName: this.playerName,
      });
      if (this.matchmakingCancelled) return;
      this.callbacks.onSearching(false);

      const opts =
        payload.options && typeof payload.options === 'object'
          ? (payload.options as Record<string, unknown>)
          : {};
      const maxPlayers =
        this.namespace === 'dominoes'
          ? Math.min(4, Math.max(2, Number(opts.dominoesPlayerCount) || 2))
          : 2;

      const participants: RelaySeatOrMember[] = res.room.participants.map((p, idx) => ({
        seat: idx,
        uid: p.userId,
        name: p.username,
        connected: true,
        isBot: false,
        disconnectedAt: null,
      }));

      this.room = {
        code: res.room.roomCode,
        namespace: this.namespace,
        hostUid: res.room.hostUserId,
        isPublic: false,
        maxPlayers,
        status: 'waiting',
        options: opts,
        participants,
        kickedUids: new Set(),
        rawState: null,
        deadlineMs: null,
        lastPoolShot: null,
      };

      this.attachRoomListeners(res.room.roomCode);
      if (this.isHost() && participants.length >= maxPlayers) {
        this.startTurnMatch();
      } else {
        this.callbacks.onRoomSnapshot(
          this.buildViewerSnapshot(
            this.room,
            this.playerId,
            res.status === 'matched'
              ? `Match found! Room ${res.room.roomCode}`
              : `Waiting for an opponent in room ${res.room.roomCode}...`
          )
        );
      }
    } catch (err) {
      this.callbacks.onSearching(false);
      this.callbacks.onError(err instanceof Error ? err.message : 'Quick Match failed.');
    }
  }
}
