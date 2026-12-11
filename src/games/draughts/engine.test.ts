import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMove,
  checkGameOver,
  createInitialDraughtsState,
  getLegalMoves,
  offerDraughtsDraw,
  respondDraughtsDraw,
} from './engine.ts';
import type { DraughtsPiece } from './types.ts';

function emptyBoard(size: 10 | 8): (DraughtsPiece | null)[][] {
  return Array.from({ length: size }, () => Array.from({ length: size }, () => null));
}

test('International 10x10 starts with 20 pieces each on dark squares and White moves first', () => {
  const s = createInitialDraughtsState();
  assert.equal(s.variant, 'international_10x10');
  assert.equal(s.size, 10);
  assert.equal(s.turn, 'white');
  let w = 0;
  let b = 0;
  for (let r = 0; r < 10; r += 1) {
    for (let c = 0; c < 10; c += 1) {
      const p = s.board[r][c];
      if (p) {
        assert.equal((r + c) % 2, 1);
        if (p.owner === 'white') w += 1;
        else b += 1;
      }
    }
  }
  assert.equal(w, 20);
  assert.equal(b, 20);
});

test('10x10 International enforces maximum capture rule & deferred removal (cannot jump same piece twice)', () => {
  const b = emptyBoard(10);
  b[6][1] = { owner: 'white', king: false };
  // Path A (left/up): captures 1 black at (5,2) -> lands (4,3)
  b[5][2] = { owner: 'black', king: false };
  // Path B (also from (6,1) if we put white at (6,3)): let's make two capture choices from (6,3):
  const b2 = emptyBoard(10);
  b2[6][3] = { owner: 'white', king: false };
  b2[5][2] = { owner: 'black', king: false }; // 1-capture path -> (4,1)
  b2[5][4] = { owner: 'black', king: false }; // 2-capture path -> (4,5) -> (2,7)
  b2[3][6] = { owner: 'black', king: false };

  const s = createInitialDraughtsState({ variant: 'international_10x10', customBoard: b2 });
  const legal = getLegalMoves(s, 'white');
  assert.equal(legal.length, 1);
  assert.equal(legal[0].captures.length, 2);
  assert.deepEqual(legal[0].to, { r: 2, c: 7 });
});

test('10x10 piece passing through last row mid-capture does NOT become a King', () => {
  const b = emptyBoard(10);
  b[2][1] = { owner: 'white', king: false };
  b[1][2] = { owner: 'black', king: false };
  // Lands on row 0 col 3, then jumps backwards over (1,4) to (2,5)!
  b[1][4] = { owner: 'black', king: false };

  const s = createInitialDraughtsState({ variant: 'international_10x10', customBoard: b });
  const legal = getLegalMoves(s, 'white');
  assert.equal(legal.length, 1);
  assert.equal(legal[0].promotes, false);
  const res = applyMove(s, legal[0]);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.state.board[2][5]?.king, false);
});

test('10x10 Flying King moves and captures diagonally across multiple empty squares', () => {
  const b = emptyBoard(10);
  b[9][0] = { owner: 'white', king: true };
  b[6][3] = { owner: 'black', king: false };
  const s = createInitialDraughtsState({ variant: 'international_10x10', customBoard: b });
  const legal = getLegalMoves(s, 'white');
  // Can land on (5,4), (4,5), (3,6), (2,7), (1,8), (0,9) -> 6 landing squares!
  assert.equal(legal.length, 6);
  const farRes = applyMove(s, legal[5]);
  assert.equal(farRes.ok, true);
  if (!farRes.ok) return;
  assert.equal(farRes.state.winner, 'white');
});

test('8x8 English: normal pieces cannot capture backwards, allows any capture length, and crowning ends turn', () => {
  const b = emptyBoard(8);
  b[2][1] = { owner: 'white', king: false };
  // Black behind white at (3,2) should NOT be capturable by English man
  b[3][2] = { owner: 'black', king: false };
  // Black ahead at (1,2) -> lands on row 0 col 3 (promotion row!), even with another black at (1,4) turn MUST stop!
  b[1][2] = { owner: 'black', king: false };
  b[1][4] = { owner: 'black', king: false };

  const s = createInitialDraughtsState({ variant: 'english_8x8', customBoard: b });
  const legal = getLegalMoves(s, 'white');
  assert.equal(legal.length, 1);
  assert.deepEqual(legal[0].to, { r: 0, c: 3 });
  assert.equal(legal[0].captures.length, 1);

  const res = applyMove(s, legal[0]);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.state.board[0][3]?.king, true);
  assert.equal(res.state.board[1][4]?.owner, 'black');
});

test('3-fold position repetition triggers automatic draw and draw offer works', () => {
  const b = emptyBoard(8);
  b[3][2] = { owner: 'white', king: true };
  b[0][5] = { owner: 'black', king: true };
  let s = createInitialDraughtsState({ variant: 'english_8x8', customBoard: b });

  // Repeat (3,2)<->(2,1) and (0,5)<->(1,4) twice to hit count 3
  for (let cycle = 0; cycle < 2; cycle += 1) {
    const r1 = applyMove(s, { player: 'white', from: { r: 3, c: 2 }, to: { r: 2, c: 1 }, path: [{ r: 3, c: 2 }, { r: 2, c: 1 }], captures: [], promotes: false });
    assert.equal(r1.ok, true);
    if (!r1.ok) return;
    const r2 = applyMove(r1.state, { player: 'black', from: { r: 0, c: 5 }, to: { r: 1, c: 4 }, path: [{ r: 0, c: 5 }, { r: 1, c: 4 }], captures: [], promotes: false });
    assert.equal(r2.ok, true);
    if (!r2.ok) return;
    const r3 = applyMove(r2.state, { player: 'white', from: { r: 2, c: 1 }, to: { r: 3, c: 2 }, path: [{ r: 2, c: 1 }, { r: 3, c: 2 }], captures: [], promotes: false });
    assert.equal(r3.ok, true);
    if (!r3.ok) return;
    const r4 = applyMove(r3.state, { player: 'black', from: { r: 1, c: 4 }, to: { r: 0, c: 5 }, path: [{ r: 1, c: 4 }, { r: 0, c: 5 }], captures: [], promotes: false });
    assert.equal(r4.ok, true);
    if (!r4.ok) return;
    s = r4.state;
  }

  const go = checkGameOver(s);
  assert.equal(go.finished, true);
  assert.equal(go.winner, 'draw');
  assert.equal(go.reason, 'threefold_repetition');

  const sFresh = createInitialDraughtsState({ variant: 'english_8x8', customBoard: b });
  const off = offerDraughtsDraw(sFresh, 'white');
  assert.equal(off.ok, true);
  if (!off.ok) return;
  const acc = respondDraughtsDraw(off.state, 'black', true);
  assert.equal(acc.ok, true);
  if (!acc.ok) return;
  assert.equal(acc.state.winner, 'draw');
  assert.equal(acc.state.endReason, 'draw_agreed');
});
