import type {
  AyoApplyResult,
  AyoGameOverResult,
  AyoMove,
  AyoPlayerIndex,
  AyoRuleVariant,
  AyoState,
} from './types';

function cloneState(state: AyoState): AyoState {
  return {
    ...state,
    pits: [...state.pits],
    stores: [state.stores[0], state.stores[1]],
    positionCounts: { ...state.positionCounts },
    lastMove: state.lastMove
      ? {
          ...state.lastMove,
          sowPath: [...state.lastMove.sowPath],
          capturedPits: [...state.lastMove.capturedPits],
        }
      : null,
    seenMoveIds: [...state.seenMoveIds],
  };
}

export function getPositionKey(pits: number[], turn: AyoPlayerIndex): string {
  return `${turn}:${pits.join(',')}`;
}

export function isPlayerPit(player: AyoPlayerIndex, pitIndex: number): boolean {
  if (!Number.isInteger(pitIndex)) return false;
  return player === 0 ? pitIndex >= 0 && pitIndex <= 5 : pitIndex >= 6 && pitIndex <= 11;
}

export function getSideSum(pits: number[], player: AyoPlayerIndex): number {
  const start = player === 0 ? 0 : 6;
  let sum = 0;
  for (let i = start; i < start + 6; i += 1) {
    sum += pits[i] || 0;
  }
  return sum;
}

export function createInitialAyoState(options?: {
  variant?: AyoRuleVariant;
  startingPlayer?: AyoPlayerIndex;
  customPits?: number[];
}): AyoState {
  const variant: AyoRuleVariant =
    options?.variant === 'ayo_temple_four' ? 'ayo_temple_four' : 'oware_abapa';
  const turn: AyoPlayerIndex = options?.startingPlayer === 1 ? 1 : 0;
  const pits =
    options?.customPits && options.customPits.length === 12
      ? options.customPits.map((n) => Math.max(0, Math.floor(n)))
      : Array.from({ length: 12 }, () => 4);

  const key = getPositionKey(pits, turn);
  return {
    variant,
    pits,
    stores: [0, 0],
    turn,
    moveCount: 0,
    movesSinceCapture: 0,
    positionCounts: { [key]: 1 },
    status: 'playing',
    winner: null,
    endReason: null,
    lastMove: null,
    seenMoveIds: [],
  };
}

function isCapturableCount(count: number, variant: AyoRuleVariant): boolean {
  if (variant === 'ayo_temple_four') {
    return count === 2 || count === 3 || count === 4;
  }
  return count === 2 || count === 3;
}

/**
 * Simulates sowing from `pitIndex` without modifying `state`.
 */
function simulateSow(
  pits: number[],
  player: AyoPlayerIndex,
  pitIndex: number,
  variant: AyoRuleVariant
): {
  nextPits: number[];
  sowPath: number[];
  capturedPits: number[];
  capturedCount: number;
  grandSlamBlocked: boolean;
} {
  const nextPits = [...pits];
  const seeds = nextPits[pitIndex];
  nextPits[pitIndex] = 0;

  const sowPath: number[] = [];
  let cursor = pitIndex;
  let remaining = seeds;
  const skipOrigin = seeds >= 12;

  while (remaining > 0) {
    cursor = (cursor + 1) % 12;
    if (skipOrigin && cursor === pitIndex) {
      continue;
    }
    nextPits[cursor] += 1;
    sowPath.push(cursor);
    remaining -= 1;
  }

  const opponent: AyoPlayerIndex = player === 0 ? 1 : 0;
  const capturedPits: number[] = [];
  let checkIdx = cursor;

  // Check capture backwards along opponent's side
  while (!isPlayerPit(player, checkIdx) && isCapturableCount(nextPits[checkIdx], variant)) {
    capturedPits.push(checkIdx);
    checkIdx = (checkIdx + 11) % 12;
  }

  let capturedCount = 0;
  let grandSlamBlocked = false;

  if (capturedPits.length > 0) {
    // Check Grand Slam: would this capture remove ALL seeds from opponent's side?
    const capturedSet = new Set(capturedPits);
    let oppRemainingAfter = 0;
    const oppStart = opponent === 0 ? 0 : 6;
    for (let i = oppStart; i < oppStart + 6; i += 1) {
      if (!capturedSet.has(i)) {
        oppRemainingAfter += nextPits[i];
      }
    }

    if (oppRemainingAfter === 0) {
      // Grand Slam rule: move is allowed, but NO seeds are captured
      grandSlamBlocked = true;
      capturedPits.length = 0;
    } else {
      for (const pit of capturedPits) {
        capturedCount += nextPits[pit];
        nextPits[pit] = 0;
      }
    }
  }

  return {
    nextPits,
    sowPath,
    capturedPits,
    capturedCount,
    grandSlamBlocked,
  };
}

/**
 * Returns all legal pit indices for `player` under Oware Abapa feeding & turn rules.
 */
export function getLegalMoves(state: AyoState, player: AyoPlayerIndex): AyoMove[] {
  if (state.status !== 'playing' || state.turn !== player) {
    return [];
  }

  const start = player === 0 ? 0 : 6;
  const opponent: AyoPlayerIndex = player === 0 ? 1 : 0;
  const opponentEmpty = getSideSum(state.pits, opponent) === 0;

  const nonEmptyMoves: AyoMove[] = [];
  const feedingMoves: AyoMove[] = [];

  for (let pit = start; pit < start + 6; pit += 1) {
    if ((state.pits[pit] || 0) <= 0) continue;
    const move: AyoMove = { player, pitIndex: pit };
    nonEmptyMoves.push(move);

    if (opponentEmpty) {
      const sim = simulateSow(state.pits, player, pit, state.variant);
      if (getSideSum(sim.nextPits, opponent) > 0) {
        feedingMoves.push(move);
      }
    }
  }

  if (opponentEmpty) {
    // Must feed opponent if at least one feeding move exists;
    // if none exists, any non-empty move isn't needed (auto-sweep) OR returning empty triggers sweep.
    return feedingMoves;
  }

  return nonEmptyMoves;
}

function finalizeScoresAndWinner(stores: [number, number]): AyoPlayerIndex | 'draw' {
  if (stores[0] > stores[1]) return 0;
  if (stores[1] > stores[0]) return 1;
  return 'draw';
}

function sweepRemainingSeeds(state: AyoState, reason: 'starvation_sweep' | 'endless_loop_sweep'): void {
  const s0 = getSideSum(state.pits, 0);
  const s1 = getSideSum(state.pits, 1);
  for (let i = 0; i < 12; i += 1) state.pits[i] = 0;
  state.stores[0] += s0;
  state.stores[1] += s1;
  state.status = 'finished';
  state.endReason = reason;
  state.winner = finalizeScoresAndWinner(state.stores);
}

export function checkGameOver(state: AyoState): AyoGameOverResult {
  if (state.status === 'finished') {
    return {
      finished: true,
      winner: state.winner,
      reason: state.endReason,
    };
  }
  if (state.stores[0] >= 25) {
    return { finished: true, winner: 0, reason: 'capture_25' };
  }
  if (state.stores[1] >= 25) {
    return { finished: true, winner: 1, reason: 'capture_25' };
  }
  if (state.stores[0] === 24 && state.stores[1] === 24) {
    return { finished: true, winner: 'draw', reason: 'capture_25' };
  }
  return { finished: false, winner: null, reason: null };
}

export function applyMove(state: AyoState, move: AyoMove): AyoApplyResult {
  if (state.status !== 'playing') {
    return { ok: false, error: 'Game has already ended.' };
  }
  if (move.player !== state.turn) {
    return { ok: false, error: 'It is not your turn.' };
  }
  if (move.clientMoveId && state.seenMoveIds.includes(move.clientMoveId)) {
    return { ok: false, error: 'Duplicate move ignored.' };
  }
  if (!isPlayerPit(move.player, move.pitIndex)) {
    return { ok: false, error: 'You must pick a pit on your own row.' };
  }
  if ((state.pits[move.pitIndex] || 0) <= 0) {
    return { ok: false, error: 'Cannot sow from an empty pit.' };
  }

  const legal = getLegalMoves(state, move.player);
  if (legal.length > 0 && !legal.some((m) => m.pitIndex === move.pitIndex)) {
    return {
      ok: false,
      error: 'Opponent has 0 seeds — you must make a move that feeds their row.',
    };
  }

  const next = cloneState(state);
  if (move.clientMoveId) {
    next.seenMoveIds.push(move.clientMoveId);
    if (next.seenMoveIds.length > 40) next.seenMoveIds.shift();
  }

  const sim = simulateSow(next.pits, move.player, move.pitIndex, next.variant);
  next.pits = sim.nextPits;
  next.stores[move.player] += sim.capturedCount;
  next.moveCount += 1;
  next.movesSinceCapture = sim.capturedCount > 0 ? 0 : next.movesSinceCapture + 1;
  next.lastMove = {
    player: move.player,
    pitIndex: move.pitIndex,
    sowPath: sim.sowPath,
    capturedPits: sim.capturedPits,
    capturedCount: sim.capturedCount,
    grandSlamBlocked: sim.grandSlamBlocked,
  };

  const nextPlayer: AyoPlayerIndex = move.player === 0 ? 1 : 0;
  next.turn = nextPlayer;

  let starvationEnded = false;
  let loopEnded = false;

  // 1. Check 25+ seeds or 24-24 draw
  if (next.stores[0] >= 25) {
    next.status = 'finished';
    next.winner = 0;
    next.endReason = 'capture_25';
  } else if (next.stores[1] >= 25) {
    next.status = 'finished';
    next.winner = 1;
    next.endReason = 'capture_25';
  } else if (next.stores[0] === 24 && next.stores[1] === 24) {
    next.status = 'finished';
    next.winner = 'draw';
    next.endReason = 'capture_25';
  } else {
    // 2. Check if next player has NO legal move (either 0 seeds and cannot move, OR current player has 0 seeds & opp cannot feed)
    const oppMoves = getLegalMoves(next, nextPlayer);
    if (oppMoves.length === 0) {
      sweepRemainingSeeds(next, 'starvation_sweep');
      starvationEnded = true;
    } else {
      // 3. Endless loop detection: position repeated 3 times OR 48 moves with no capture
      const key = getPositionKey(next.pits, next.turn);
      const count = (next.positionCounts[key] || 0) + 1;
      next.positionCounts[key] = count;

      const totalBoardSeeds = next.pits.reduce((acc, v) => acc + v, 0);
      if (count >= 3 || (next.movesSinceCapture >= 48 && totalBoardSeeds <= 16) || next.movesSinceCapture >= 80) {
        sweepRemainingSeeds(next, 'endless_loop_sweep');
        loopEnded = true;
      }
    }
  }

  return {
    ok: true,
    state: next,
    event: {
      sowPath: sim.sowPath,
      capturedPits: sim.capturedPits,
      capturedCount: sim.capturedCount,
      grandSlamBlocked: sim.grandSlamBlocked,
      starvationEnded,
      loopEnded,
    },
  };
}

/**
 * Checks whether the current player starts their turn unable to feed an empty opponent.
 * Useful before waiting for input when opponent reaches 0 seeds.
 */
export function resolveTurnStartStarvation(state: AyoState): AyoState {
  if (state.status !== 'playing') return state;
  const legal = getLegalMoves(state, state.turn);
  if (legal.length > 0) return state;
  const next = cloneState(state);
  sweepRemainingSeeds(next, 'starvation_sweep');
  return next;
}

export function pickAiMove(
  state: AyoState,
  difficulty: 'easy' | 'medium' | 'hard'
): AyoMove | null {
  const legal = getLegalMoves(state, state.turn);
  if (legal.length === 0) return null;
  if (difficulty === 'easy') {
    return legal[Math.floor(Math.random() * legal.length)];
  }

  const aiPlayer = state.turn;
  const oppPlayer: AyoPlayerIndex = aiPlayer === 0 ? 1 : 0;

  const evaluateState = (s: AyoState): number => {
    if (s.status === 'finished') {
      if (s.winner === aiPlayer) return 10000;
      if (s.winner === oppPlayer) return -10000;
      return 0;
    }
    const storeDiff = (s.stores[aiPlayer] - s.stores[oppPlayer]) * 25;
    const mySeeds = getSideSum(s.pits, aiPlayer);
    const oppSeeds = getSideSum(s.pits, oppPlayer);
    // Count vulnerable opponent 1s/2s
    let vuln = 0;
    const oppStart = oppPlayer === 0 ? 0 : 6;
    for (let i = oppStart; i < oppStart + 6; i += 1) {
      if (s.pits[i] === 1 || s.pits[i] === 2) vuln += 3;
    }
    return storeDiff + (mySeeds - oppSeeds) * 1.5 + vuln;
  };

  if (difficulty === 'medium') {
    let best = legal[0];
    let bestScore = -Infinity;
    for (const m of legal) {
      const res = applyMove(state, m);
      if (!res.ok) continue;
      const sc = evaluateState(res.state) + Math.random() * 2;
      if (sc > bestScore) {
        bestScore = sc;
        best = m;
      }
    }
    return best;
  }

  // Hard: Alpha-beta depth 4 minimax
  const minimax = (s: AyoState, depth: number, alpha: number, beta: number, maximizing: boolean): number => {
    if (depth === 0 || s.status === 'finished') {
      return evaluateState(s);
    }
    const moves = getLegalMoves(s, s.turn);
    if (moves.length === 0) return evaluateState(s);

    if (maximizing) {
      let best = -Infinity;
      for (const m of moves) {
        const res = applyMove(s, m);
        if (!res.ok) continue;
        const val = minimax(res.state, depth - 1, alpha, beta, false);
        if (val > best) best = val;
        if (best > alpha) alpha = best;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = Infinity;
      for (const m of moves) {
        const res = applyMove(s, m);
        if (!res.ok) continue;
        const val = minimax(res.state, depth - 1, alpha, beta, true);
        if (val < best) best = val;
        if (best < beta) beta = best;
        if (beta <= alpha) break;
      }
      return best;
    }
  };

  let bestMove = legal[0];
  let bestVal = -Infinity;
  for (const m of legal) {
    const res = applyMove(state, m);
    if (!res.ok) continue;
    const v = minimax(res.state, 3, -Infinity, Infinity, false);
    if (v > bestVal) {
      bestVal = v;
      bestMove = m;
    }
  }
  return bestMove;
}
