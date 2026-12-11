import type {
  DraughtsApplyResult,
  DraughtsCoord,
  DraughtsGameOver,
  DraughtsMove,
  DraughtsOwner,
  DraughtsPiece,
  DraughtsState,
  DraughtsVariant,
} from './types';

const DIAGONAL_DIRS: ReadonlyArray<[number, number]> = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

function coordKey(c: DraughtsCoord): string {
  return `${c.r},${c.c}`;
}

function inBounds(size: number, r: number, c: number): boolean {
  return r >= 0 && r < size && c >= 0 && c < size;
}

export function isDarkSquare(r: number, c: number): boolean {
  return (r + c) % 2 === 1;
}

function cloneBoard(board: (DraughtsPiece | null)[][]): (DraughtsPiece | null)[][] {
  return board.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
}

function cloneState(state: DraughtsState): DraughtsState {
  return {
    ...state,
    board: cloneBoard(state.board),
    positionCounts: { ...state.positionCounts },
    seenMoveIds: [...state.seenMoveIds],
  };
}

export function getDraughtsPositionKey(
  board: (DraughtsPiece | null)[][],
  turn: DraughtsOwner,
  variant: DraughtsVariant
): string {
  const rows = board.map((row) =>
    row.map((p) => (!p ? '.' : p.owner === 'white' ? (p.king ? 'W' : 'w') : p.king ? 'B' : 'b')).join('')
  );
  return `${variant}:${turn}:${rows.join('/')}`;
}

export function createInitialDraughtsState(options?: {
  variant?: DraughtsVariant;
  customBoard?: (DraughtsPiece | null)[][];
  startingPlayer?: DraughtsOwner;
}): DraughtsState {
  const variant: DraughtsVariant =
    options?.variant === 'english_8x8' ? 'english_8x8' : 'international_10x10';
  const size: 10 | 8 = variant === 'international_10x10' ? 10 : 8;
  const startingRows = variant === 'international_10x10' ? 4 : 3;
  const turn: DraughtsOwner = options?.startingPlayer === 'black' ? 'black' : 'white';

  let board: (DraughtsPiece | null)[][];
  if (options?.customBoard) {
    board = cloneBoard(options.customBoard);
  } else {
    board = Array.from({ length: size }, (_, r) =>
      Array.from({ length: size }, (_, c) => {
        if (!isDarkSquare(r, c)) return null;
        if (r < startingRows) return { owner: 'black', king: false };
        if (r >= size - startingRows) return { owner: 'white', king: false };
        return null;
      })
    );
  }

  const key = getDraughtsPositionKey(board, turn, variant);
  return {
    variant,
    size,
    board,
    turn,
    status: 'playing',
    winner: null,
    endReason: null,
    drawOfferedBy: null,
    moveCount: 0,
    positionCounts: { [key]: 1 },
    lastMove: null,
    seenMoveIds: [],
  };
}

function getPromotionRow(owner: DraughtsOwner, size: number): number {
  return owner === 'white' ? 0 : size - 1;
}

function getForwardDir(owner: DraughtsOwner): number {
  return owner === 'white' ? -1 : 1;
}

interface CaptureSequence {
  path: DraughtsCoord[];
  captures: DraughtsCoord[];
}

function findCapturesForPiece(
  board: (DraughtsPiece | null)[][],
  size: number,
  variant: DraughtsVariant,
  origin: DraughtsCoord,
  piece: DraughtsPiece
): CaptureSequence[] {
  const results: CaptureSequence[] = [];
  const opp: DraughtsOwner = piece.owner === 'white' ? 'black' : 'white';
  const promoRow = getPromotionRow(piece.owner, size);
  const forwardDr = getForwardDir(piece.owner);

  const dfs = (
    cur: DraughtsCoord,
    path: DraughtsCoord[],
    captures: DraughtsCoord[],
    capturedSet: Set<string>
  ) => {
    let extended = false;

    for (const [dr, dc] of DIAGONAL_DIRS) {
      if (!piece.king && variant === 'english_8x8' && dr !== forwardDr) {
        continue;
      }

      if (variant === 'international_10x10' && piece.king) {
        // Flying king: scan along diagonal for first piece
        let sr = cur.r + dr;
        let sc = cur.c + dc;
        while (inBounds(size, sr, sc)) {
          const cell =
            sr === origin.r && sc === origin.c ? null : board[sr][sc];
          if (cell === null) {
            sr += dr;
            sc += dc;
            continue;
          }
          // Hit a piece at (sr, sc): must be opponent and NOT already jumped
          const capKey = `${sr},${sc}`;
          if (cell.owner === opp && !capturedSet.has(capKey)) {
            let lr = sr + dr;
            let lc = sc + dc;
            while (inBounds(size, lr, lc)) {
              const landCell =
                lr === origin.r && lc === origin.c ? null : board[lr][lc];
              if (landCell !== null) break;
              extended = true;
              const nextCap = { r: sr, c: sc };
              const nextPos = { r: lr, c: lc };
              capturedSet.add(capKey);
              dfs(
                nextPos,
                [...path, nextPos],
                [...captures, nextCap],
                capturedSet
              );
              capturedSet.delete(capKey);
              lr += dr;
              lc += dc;
            }
          }
          // Cannot jump past two pieces in one leap
          break;
        }
      } else {
        // Single-square jump (International man, English man, English king)
        const midR = cur.r + dr;
        const midC = cur.c + dc;
        const landR = cur.r + 2 * dr;
        const landC = cur.c + 2 * dc;
        if (!inBounds(size, landR, landC)) continue;

        const midCell =
          midR === origin.r && midC === origin.c ? null : board[midR][midC];
        const midKey = `${midR},${midC}`;
        const landCell =
          landR === origin.r && landC === origin.c ? null : board[landR][landC];

        if (midCell && midCell.owner === opp && !capturedSet.has(midKey) && landCell === null) {
          extended = true;
          const nextCap = { r: midR, c: midC };
          const nextPos = { r: landR, c: landC };
          const nextPath = [...path, nextPos];
          const nextCaptures = [...captures, nextCap];

          // English 8x8: reaching last row as a man promotes and IMMEDIATELY ends the turn
          if (variant === 'english_8x8' && !piece.king && landR === promoRow) {
            results.push({ path: nextPath, captures: nextCaptures });
          } else {
            capturedSet.add(midKey);
            dfs(nextPos, nextPath, nextCaptures, capturedSet);
            capturedSet.delete(midKey);
          }
        }
      }
    }

    if (!extended && captures.length > 0) {
      results.push({ path, captures });
    }
  };

  dfs(origin, [origin], [], new Set());
  return results;
}

function findQuietMovesForPiece(
  board: (DraughtsPiece | null)[][],
  size: number,
  variant: DraughtsVariant,
  origin: DraughtsCoord,
  piece: DraughtsPiece
): DraughtsMove[] {
  const moves: DraughtsMove[] = [];
  const promoRow = getPromotionRow(piece.owner, size);
  const forwardDr = getForwardDir(piece.owner);

  for (const [dr, dc] of DIAGONAL_DIRS) {
    if (!piece.king && dr !== forwardDr) continue;

    if (variant === 'international_10x10' && piece.king) {
      // Flying king slides any distance diagonally
      let nr = origin.r + dr;
      let nc = origin.c + dc;
      while (inBounds(size, nr, nc) && board[nr][nc] === null) {
        moves.push({
          player: piece.owner,
          from: origin,
          to: { r: nr, c: nc },
          path: [origin, { r: nr, c: nc }],
          captures: [],
          promotes: false,
        });
        nr += dr;
        nc += dc;
      }
    } else {
      const nr = origin.r + dr;
      const nc = origin.c + dc;
      if (inBounds(size, nr, nc) && board[nr][nc] === null) {
        moves.push({
          player: piece.owner,
          from: origin,
          to: { r: nr, c: nc },
          path: [origin, { r: nr, c: nc }],
          captures: [],
          promotes: !piece.king && nr === promoRow,
        });
      }
    }
  }

  return moves;
}

export function getLegalMoves(state: DraughtsState, player: DraughtsOwner): DraughtsMove[] {
  if (state.status !== 'playing' || state.turn !== player) return [];

  const captureMoves: DraughtsMove[] = [];
  const quietMoves: DraughtsMove[] = [];
  const promoRow = getPromotionRow(player, state.size);

  for (let r = 0; r < state.size; r += 1) {
    for (let c = 0; c < state.size; c += 1) {
      const piece = state.board[r][c];
      if (!piece || piece.owner !== player) continue;
      const origin = { r, c };
      const caps = findCapturesForPiece(state.board, state.size, state.variant, origin, piece);
      for (const seq of caps) {
        const end = seq.path[seq.path.length - 1];
        captureMoves.push({
          player,
          from: origin,
          to: end,
          path: seq.path,
          captures: seq.captures,
          promotes: !piece.king && end.r === promoRow,
        });
      }
      if (captureMoves.length === 0) {
        quietMoves.push(
          ...findQuietMovesForPiece(state.board, state.size, state.variant, origin, piece)
        );
      }
    }
  }

  if (captureMoves.length > 0) {
    if (state.variant === 'international_10x10') {
      const maxCap = captureMoves.reduce((m, mv) => Math.max(m, mv.captures.length), 0);
      return captureMoves.filter((mv) => mv.captures.length === maxCap);
    }
    return captureMoves;
  }

  return quietMoves;
}

export function checkGameOver(state: DraughtsState): DraughtsGameOver {
  if (state.status === 'finished') {
    return { finished: true, winner: state.winner, reason: state.endReason };
  }
  const counts = { white: 0, black: 0 };
  for (let r = 0; r < state.size; r += 1) {
    for (let c = 0; c < state.size; c += 1) {
      const p = state.board[r][c];
      if (p) counts[p.owner] += 1;
    }
  }
  if (counts.white === 0) return { finished: true, winner: 'black', reason: 'capture_all' };
  if (counts.black === 0) return { finished: true, winner: 'white', reason: 'capture_all' };

  const key = getDraughtsPositionKey(state.board, state.turn, state.variant);
  if ((state.positionCounts[key] || 0) >= 3) {
    return { finished: true, winner: 'draw', reason: 'threefold_repetition' };
  }

  const legal = getLegalMoves(state, state.turn);
  if (legal.length === 0) {
    return {
      finished: true,
      winner: state.turn === 'white' ? 'black' : 'white',
      reason: 'no_legal_moves',
    };
  }
  return { finished: false, winner: null, reason: null };
}

function samePath(a: DraughtsCoord[], b: DraughtsCoord[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].r !== b[i].r || a[i].c !== b[i].c) return false;
  }
  return true;
}

export function applyMove(state: DraughtsState, move: DraughtsMove): DraughtsApplyResult {
  if (state.status !== 'playing') {
    return { ok: false, error: 'Match is already finished.' };
  }
  if (move.player !== state.turn) {
    return { ok: false, error: 'It is not your turn.' };
  }
  if (move.clientMoveId && state.seenMoveIds.includes(move.clientMoveId)) {
    return { ok: false, error: 'Duplicate move ignored.' };
  }

  const legal = getLegalMoves(state, move.player);
  const matched = legal.find((lm) => {
    if (move.path && move.path.length >= 2) {
      return samePath(lm.path, move.path);
    }
    return coordKey(lm.from) === coordKey(move.from) && coordKey(lm.to) === coordKey(move.to);
  });

  if (!matched) {
    const mustCapture = legal.some((m) => m.captures.length > 0);
    return {
      ok: false,
      error: mustCapture
        ? state.variant === 'international_10x10'
          ? 'Illegal move — capture is compulsory and you must take the maximum capture sequence.'
          : 'Illegal move — capture is compulsory.'
        : 'Illegal move for that piece.',
    };
  }

  const next = cloneState(state);
  if (move.clientMoveId) {
    next.seenMoveIds.push(move.clientMoveId);
    if (next.seenMoveIds.length > 40) next.seenMoveIds.shift();
  }

  const movingPiece = next.board[matched.from.r][matched.from.c];
  if (!movingPiece) return { ok: false, error: 'Missing piece.' };

  next.board[matched.from.r][matched.from.c] = null;
  for (const cap of matched.captures) {
    next.board[cap.r][cap.c] = null;
  }

  const promoRow = getPromotionRow(move.player, next.size);
  const endedOnPromo = matched.to.r === promoRow;
  const shouldCrown = !movingPiece.king && endedOnPromo;

  next.board[matched.to.r][matched.to.c] = {
    owner: movingPiece.owner,
    king: movingPiece.king || shouldCrown,
  };

  next.turn = move.player === 'white' ? 'black' : 'white';
  next.drawOfferedBy = null;
  next.moveCount += 1;
  next.lastMove = { ...matched, promotes: shouldCrown };

  const key = getDraughtsPositionKey(next.board, next.turn, next.variant);
  next.positionCounts[key] = (next.positionCounts[key] || 0) + 1;

  const over = checkGameOver(next);
  if (over.finished) {
    next.status = 'finished';
    next.winner = over.winner;
    next.endReason = over.reason;
  }

  return { ok: true, state: next };
}

export function offerDraughtsDraw(state: DraughtsState, player: DraughtsOwner): DraughtsApplyResult {
  if (state.status !== 'playing') return { ok: false, error: 'Match already ended.' };
  const next = cloneState(state);
  next.drawOfferedBy = player;
  return { ok: true, state: next };
}

export function respondDraughtsDraw(
  state: DraughtsState,
  player: DraughtsOwner,
  accept: boolean
): DraughtsApplyResult {
  if (state.status !== 'playing') return { ok: false, error: 'Match already ended.' };
  if (!state.drawOfferedBy || state.drawOfferedBy === player) {
    return { ok: false, error: 'No pending draw offer from opponent.' };
  }
  const next = cloneState(state);
  if (accept) {
    next.status = 'finished';
    next.winner = 'draw';
    next.endReason = 'draw_agreed';
    next.drawOfferedBy = null;
  } else {
    next.drawOfferedBy = null;
  }
  return { ok: true, state: next };
}

export function pickAiMove(
  state: DraughtsState,
  difficulty: 'easy' | 'medium' | 'hard'
): DraughtsMove | null {
  const legal = getLegalMoves(state, state.turn);
  if (legal.length === 0) return null;
  if (difficulty === 'easy') {
    return legal[Math.floor(Math.random() * legal.length)];
  }

  const ai = state.turn;
  const opp: DraughtsOwner = ai === 'white' ? 'black' : 'white';

  const evalBoard = (s: DraughtsState): number => {
    if (s.status === 'finished') {
      if (s.winner === ai) return 10000;
      if (s.winner === opp) return -10000;
      return 0;
    }
    let score = 0;
    const center = (s.size - 1) / 2;
    for (let r = 0; r < s.size; r += 1) {
      for (let c = 0; c < s.size; c += 1) {
        const p = s.board[r][c];
        if (!p) continue;
        const val = p.king ? 3.4 : 1.0;
        const adv = p.owner === 'white' ? (s.size - 1 - r) * 0.08 : r * 0.08;
        const centerBonus = (s.size / 2 - Math.abs(c - center)) * 0.04;
        const total = val + adv + centerBonus;
        score += p.owner === ai ? total : -total;
      }
    }
    return score;
  };

  if (difficulty === 'medium') {
    let best = legal[0];
    let bestVal = -Infinity;
    for (const m of legal) {
      const r = applyMove(state, m);
      if (!r.ok) continue;
      const v = evalBoard(r.state) + m.captures.length * 0.5 + Math.random() * 0.2;
      if (v > bestVal) {
        bestVal = v;
        best = m;
      }
    }
    return best;
  }

  // Hard: Alpha-beta minimax depth 3
  const minimax = (
    s: DraughtsState,
    depth: number,
    alpha: number,
    beta: number,
    maximizing: boolean
  ): number => {
    if (depth === 0 || s.status === 'finished') return evalBoard(s);
    const moves = getLegalMoves(s, s.turn).slice(0, 18);
    if (moves.length === 0) return evalBoard(s);

    if (maximizing) {
      let best = -Infinity;
      for (const m of moves) {
        const res = applyMove(s, m);
        if (!res.ok) continue;
        const v = minimax(res.state, depth - 1, alpha, beta, false);
        if (v > best) best = v;
        if (best > alpha) alpha = best;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = Infinity;
      for (const m of moves) {
        const res = applyMove(s, m);
        if (!res.ok) continue;
        const v = minimax(res.state, depth - 1, alpha, beta, true);
        if (v < best) best = v;
        if (best < beta) beta = best;
        if (beta <= alpha) break;
      }
      return best;
    }
  };

  let bestMove = legal[0];
  let bestVal = -Infinity;
  for (const m of legal.slice(0, 24)) {
    const res = applyMove(state, m);
    if (!res.ok) continue;
    const v = minimax(res.state, 2, -Infinity, Infinity, false);
    if (v > bestVal) {
      bestVal = v;
      bestMove = m;
    }
  }
  return bestMove;
}
