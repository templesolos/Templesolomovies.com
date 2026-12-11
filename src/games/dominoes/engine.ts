import type {
  DominoApplyResult,
  DominoMove,
  DominoTile,
  DominoesMode,
  DominoesPublicState,
  DominoesState,
  PlacedDominoTile,
} from './types';

export function createDoubleSixSet(): DominoTile[] {
  const deck: DominoTile[] = [];
  for (let a = 0; a <= 6; a += 1) {
    for (let b = a; b <= 6; b += 1) {
      deck.push({ id: `${a}-${b}`, a, b });
    }
  }
  return deck;
}

export function shuffleTiles(tiles: DominoTile[], rng: () => number = Math.random): DominoTile[] {
  const copy = tiles.map((t) => ({ ...t }));
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function tilePips(tile: DominoTile): number {
  return tile.a + tile.b;
}

export function handPips(hand: DominoTile[]): number {
  return hand.reduce((sum, t) => sum + t.a + t.b, 0);
}

function findStartingPlayerForRound1(hands: DominoTile[][]): number {
  let bestPlayer = 0;
  let bestDouble = -1;
  for (let p = 0; p < hands.length; p += 1) {
    for (const t of hands[p]) {
      if (t.a === t.b && t.a > bestDouble) {
        bestDouble = t.a;
        bestPlayer = p;
      }
    }
  }
  if (bestDouble >= 0) return bestPlayer;

  // Fallback if no doubles were dealt in 2-3P game: highest total pip tile
  let bestTilePips = -1;
  for (let p = 0; p < hands.length; p += 1) {
    for (const t of hands[p]) {
      const pips = tilePips(t);
      if (pips > bestTilePips) {
        bestTilePips = pips;
        bestPlayer = p;
      }
    }
  }
  return bestPlayer;
}

function cloneState(s: DominoesState): DominoesState {
  return {
    ...s,
    hands: s.hands.map((h) => h.map((t) => ({ ...t }))),
    boneyard: s.boneyard.map((t) => ({ ...t })),
    chain: s.chain.map((c) => ({ ...c })),
    scores: [...s.scores],
    seenMoveIds: [...s.seenMoveIds],
  };
}

export function createInitialDominoesState(options?: {
  mode?: DominoesMode;
  playerCount?: 2 | 3 | 4;
  teamMode?: boolean;
  targetScore?: number;
  customHands?: DominoTile[][];
  customBoneyard?: DominoTile[];
  startingPlayer?: number;
  rng?: () => number;
}): DominoesState {
  const mode: DominoesMode = options?.mode === 'draw' ? 'draw' : 'block';
  const playerCount: 2 | 3 | 4 =
    options?.playerCount === 3 ? 3 : options?.playerCount === 4 ? 4 : 2;
  const teamMode = playerCount === 4 ? Boolean(options?.teamMode) : false;
  const targetScore = Math.max(10, Math.min(500, Math.round(options?.targetScore ?? 100)));

  let hands: DominoTile[][];
  let boneyard: DominoTile[];

  if (options?.customHands) {
    hands = options.customHands.map((h) => h.map((t) => ({ ...t })));
    boneyard = (options.customBoneyard || []).map((t) => ({ ...t }));
  } else {
    const deck = shuffleTiles(createDoubleSixSet(), options?.rng);
    hands = [];
    let offset = 0;
    for (let p = 0; p < playerCount; p += 1) {
      hands.push(deck.slice(offset, offset + 7));
      offset += 7;
    }
    boneyard = deck.slice(offset);
  }

  const turn =
    typeof options?.startingPlayer === 'number' &&
    options.startingPlayer >= 0 &&
    options.startingPlayer < playerCount
      ? options.startingPlayer
      : findStartingPlayerForRound1(hands);

  return {
    mode,
    playerCount,
    teamMode,
    targetScore,
    roundNumber: 1,
    hands,
    boneyard,
    chain: [],
    leftEnd: null,
    rightEnd: null,
    turn,
    consecutivePasses: 0,
    scores: Array.from({ length: playerCount }, () => 0),
    previousRoundWinner: null,
    status: 'playing',
    roundEndReason: null,
    lastRoundWinner: null,
    lastRoundPointsAwarded: 0,
    winner: null,
    seenMoveIds: [],
  };
}

export function startNextDominoesRound(
  state: DominoesState,
  rng: () => number = Math.random
): DominoesState {
  if (state.status === 'finished') return state;
  const deck = shuffleTiles(createDoubleSixSet(), rng);
  const hands: DominoTile[][] = [];
  let offset = 0;
  for (let p = 0; p < state.playerCount; p += 1) {
    hands.push(deck.slice(offset, offset + 7));
    offset += 7;
  }
  const boneyard = deck.slice(offset);
  const starter =
    state.previousRoundWinner !== null &&
    state.previousRoundWinner >= 0 &&
    state.previousRoundWinner < state.playerCount
      ? state.previousRoundWinner
      : findStartingPlayerForRound1(hands);

  return {
    ...cloneState(state),
    roundNumber: state.roundNumber + 1,
    hands,
    boneyard,
    chain: [],
    leftEnd: null,
    rightEnd: null,
    turn: starter,
    consecutivePasses: 0,
    status: 'playing',
    roundEndReason: null,
    lastRoundWinner: null,
    lastRoundPointsAwarded: 0,
    seenMoveIds: [],
  };
}

export function getLegalMoves(state: DominoesState, player: number): DominoMove[] {
  if (state.status !== 'playing' || state.turn !== player) return [];
  const hand = state.hands[player] || [];
  const plays: DominoMove[] = [];

  if (state.chain.length === 0) {
    for (const tile of hand) {
      plays.push({ type: 'play', player, tileId: tile.id, side: 'right' });
    }
    return plays;
  }

  const leftEnd = state.leftEnd!;
  const rightEnd = state.rightEnd!;

  for (const tile of hand) {
    if (tile.a === leftEnd || tile.b === leftEnd) {
      plays.push({ type: 'play', player, tileId: tile.id, side: 'left' });
    }
    if (leftEnd !== rightEnd || tile.a === rightEnd || tile.b === rightEnd) {
      if (
        (tile.a === rightEnd || tile.b === rightEnd) &&
        !(leftEnd === rightEnd && (tile.a === leftEnd || tile.b === leftEnd))
      ) {
        plays.push({ type: 'play', player, tileId: tile.id, side: 'right' });
      } else if (leftEnd === rightEnd && (tile.a === rightEnd || tile.b === rightEnd)) {
        // Also allow selecting 'right' when both ends are equal
        plays.push({ type: 'play', player, tileId: tile.id, side: 'right' });
      }
    }
  }

  if (plays.length > 0) return plays;

  if (state.mode === 'draw' && state.boneyard.length > 0) {
    return [{ type: 'draw', player }];
  }

  return [{ type: 'pass', player }];
}

export function checkGameOver(state: DominoesState): {
  finished: boolean;
  roundOver: boolean;
  winner: number | null;
} {
  return {
    finished: state.status === 'finished',
    roundOver: state.status === 'round_over' || state.status === 'finished',
    winner: state.winner,
  };
}

function resolveRoundOutcome(
  next: DominoesState,
  reason: 'domino' | 'blocked',
  winningPlayer: number | null
): void {
  next.status = 'round_over';
  next.roundEndReason = reason;
  next.lastRoundWinner = winningPlayer;
  next.lastRoundPointsAwarded = 0;

  if (winningPlayer === null) {
    // Tied blocked round: 0 points awarded
    return;
  }

  const winningTeam = winningPlayer % 2;
  let points = 0;
  for (let p = 0; p < next.playerCount; p += 1) {
    if (next.teamMode) {
      if (p % 2 !== winningTeam) {
        points += handPips(next.hands[p]);
      }
    } else if (p !== winningPlayer) {
      points += handPips(next.hands[p]);
    }
  }

  next.lastRoundPointsAwarded = points;
  next.previousRoundWinner = winningPlayer;

  if (next.teamMode) {
    // Add to team score (mirrored across team seats 0&2 or 1&3)
    const teamIdx = winningTeam;
    next.scores[teamIdx] += points;
    next.scores[teamIdx + 2] = next.scores[teamIdx];
    if (next.scores[teamIdx] >= next.targetScore) {
      next.status = 'finished';
      next.winner = teamIdx; // 0 = Team A (0&2), 1 = Team B (1&3)
    }
  } else {
    next.scores[winningPlayer] += points;
    if (next.scores[winningPlayer] >= next.targetScore) {
      next.status = 'finished';
      next.winner = winningPlayer;
    }
  }
}

export function applyMove(state: DominoesState, move: DominoMove): DominoApplyResult {
  if (state.status !== 'playing') {
    return { ok: false, error: 'Round is not currently active.' };
  }
  if (move.player !== state.turn) {
    return { ok: false, error: 'It is not your turn.' };
  }
  if (move.clientMoveId && state.seenMoveIds.includes(move.clientMoveId)) {
    return { ok: false, error: 'Duplicate move ignored.' };
  }

  const next = cloneState(state);
  if (move.clientMoveId) {
    next.seenMoveIds.push(move.clientMoveId);
    if (next.seenMoveIds.length > 40) next.seenMoveIds.shift();
  }

  const legal = getLegalMoves(next, move.player);

  if (move.type === 'play') {
    const hand = next.hands[move.player];
    const tileIdx = hand.findIndex((t) => t.id === move.tileId);
    if (tileIdx === -1) {
      return { ok: false, error: 'You do not hold that domino tile.' };
    }
    const tile = hand[tileIdx];

    let placed: PlacedDominoTile;
    if (next.chain.length === 0) {
      placed = {
        id: tile.id,
        left: tile.a,
        right: tile.b,
        isDouble: tile.a === tile.b,
        playedBy: move.player,
      };
      next.chain.push(placed);
      next.leftEnd = placed.left;
      next.rightEnd = placed.right;
    } else if (move.side === 'left') {
      const target = next.leftEnd!;
      if (tile.a !== target && tile.b !== target) {
        return { ok: false, error: `Tile ${tile.id} does not match left end (${target}).` };
      }
      // Orient so `right` touches `target` and `left` becomes the new open leftEnd
      const leftPip = tile.b === target ? tile.a : tile.b;
      placed = {
        id: tile.id,
        left: leftPip,
        right: target,
        isDouble: tile.a === tile.b,
        playedBy: move.player,
      };
      next.chain.unshift(placed);
      next.leftEnd = leftPip;
    } else {
      const target = next.rightEnd!;
      if (tile.a !== target && tile.b !== target) {
        return { ok: false, error: `Tile ${tile.id} does not match right end (${target}).` };
      }
      // Orient so `left` touches `target` and `right` becomes the new open rightEnd
      const rightPip = tile.a === target ? tile.b : tile.a;
      placed = {
        id: tile.id,
        left: target,
        right: rightPip,
        isDouble: tile.a === tile.b,
        playedBy: move.player,
      };
      next.chain.push(placed);
      next.rightEnd = rightPip;
    }

    hand.splice(tileIdx, 1);
    next.consecutivePasses = 0;

    if (hand.length === 0) {
      resolveRoundOutcome(next, 'domino', move.player);
    } else {
      next.turn = (move.player + 1) % next.playerCount;
    }
    return { ok: true, state: next };
  }

  if (move.type === 'draw') {
    if (!legal.some((m) => m.type === 'draw')) {
      return {
        ok: false,
        error:
          next.mode === 'block'
            ? 'Drawing is not allowed in Block mode.'
            : next.boneyard.length === 0
              ? 'Boneyard is empty — you must pass.'
              : 'You already have a playable tile.',
      };
    }
    const drawn = next.boneyard.pop()!;
    next.hands[move.player].push(drawn);
    // Keep same player's turn so they draw until playable or empty
    return { ok: true, state: next };
  }

  // Pass
  if (!legal.some((m) => m.type === 'pass')) {
    return {
      ok: false,
      error:
        next.mode === 'draw' && next.boneyard.length > 0
          ? 'You must draw from the boneyard before passing.'
          : 'You have a legal tile to play and cannot pass.',
    };
  }

  next.consecutivePasses += 1;
  if (next.consecutivePasses >= next.playerCount) {
    // Blocked game: player with lowest total pips wins the round (tie -> null)
    const totals = next.hands.map((h) => handPips(h));
    const minPips = Math.min(...totals);
    const contenders = totals
      .map((pips, idx) => ({ pips, idx }))
      .filter((x) => x.pips === minPips);
    let roundWinner: number | null = null;
    if (contenders.length === 1) {
      roundWinner = contenders[0].idx;
    } else if (next.teamMode) {
      const teams = new Set(contenders.map((c) => c.idx % 2));
      if (teams.size === 1) roundWinner = contenders[0].idx;
    }
    resolveRoundOutcome(next, 'blocked', roundWinner);
  } else {
    next.turn = (move.player + 1) % next.playerCount;
  }

  return { ok: true, state: next };
}

export function sanitizePublicDominoesState(
  state: DominoesState,
  viewerSeat: number
): DominoesPublicState {
  const revealAll = state.status === 'round_over' || state.status === 'finished';
  const safeSeat = viewerSeat >= 0 && viewerSeat < state.playerCount ? viewerSeat : 0;
  return {
    mode: state.mode,
    playerCount: state.playerCount,
    teamMode: state.teamMode,
    targetScore: state.targetScore,
    roundNumber: state.roundNumber,
    viewerSeat: safeSeat,
    viewerHand: (state.hands[safeSeat] || []).map((t) => ({ ...t })),
    handCounts: state.hands.map((h) => h.length),
    boneyardCount: state.boneyard.length,
    chain: state.chain.map((c) => ({ ...c })),
    leftEnd: state.leftEnd,
    rightEnd: state.rightEnd,
    turn: state.turn,
    consecutivePasses: state.consecutivePasses,
    scores: [...state.scores],
    status: state.status,
    roundEndReason: state.roundEndReason,
    lastRoundWinner: state.lastRoundWinner,
    lastRoundPointsAwarded: state.lastRoundPointsAwarded,
    winner: state.winner,
    revealedHands: revealAll
      ? state.hands.map((h) => h.map((t) => ({ ...t })))
      : null,
  };
}

export function pickAiMove(
  state: DominoesState,
  difficulty: 'easy' | 'medium' | 'hard'
): DominoMove | null {
  const legal = getLegalMoves(state, state.turn);
  if (legal.length === 0) return null;
  if (legal.length === 1) return legal[0];
  if (difficulty === 'easy') {
    return legal[Math.floor(Math.random() * legal.length)];
  }

  const hand = state.hands[state.turn];
  const tileMap = new Map(hand.map((t) => [t.id, t]));

  const scoreMove = (m: DominoMove): number => {
    if (m.type !== 'play') return 0;
    const t = tileMap.get(m.tileId);
    if (!t) return 0;
    let s = tilePips(t) * 2; // shed heavy pips
    if (t.a === t.b) s += 6; // shed doubles
    if (difficulty === 'hard') {
      // Favor leaving ends that we also hold in our remaining hand
      const res = applyMove(state, m);
      if (res.ok) {
        const rem = res.state.hands[m.player];
        const lEnd = res.state.leftEnd;
        const rEnd = res.state.rightEnd;
        for (const ot of rem) {
          if (ot.a === lEnd || ot.b === lEnd) s += 3;
          if (ot.a === rEnd || ot.b === rEnd) s += 3;
        }
      }
    }
    return s;
  };

  let best = legal[0];
  let bestScore = -Infinity;
  for (const m of legal) {
    const sc = scoreMove(m) + (difficulty === 'medium' ? Math.random() * 4 : 0);
    if (sc > bestScore) {
      bestScore = sc;
      best = m;
    }
  }
  return best;
}
