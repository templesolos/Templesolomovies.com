import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMove, checkGameOver, createInitialAyoState, getLegalMoves } from './engine.ts';

test('Initial Oware Abapa board has 48 seeds (4 per pit) and South starts', () => {
  const s = createInitialAyoState();
  assert.equal(s.pits.length, 12);
  assert.equal(s.pits.reduce((a, b) => a + b, 0), 48);
  assert.deepEqual(s.stores, [0, 0]);
  assert.equal(s.turn, 0);
  assert.equal(getLegalMoves(s, 0).length, 6);
  assert.equal(getLegalMoves(s, 1).length, 0);
});

test('Sowing pit with 12+ seeds skips the starting pit', () => {
  const s = createInitialAyoState({
    customPits: [13, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1],
    startingPlayer: 0,
  });
  const res = applyMove(s, { player: 0, pitIndex: 0 });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  // Starting pit 0 must remain 0 after sowing 13 seeds around 11 other pits
  assert.equal(res.state.pits[0], 0);
  // Pit 1 received 2 seeds (one on pass 1, one on pass 2)
  assert.equal(res.state.pits[1], 2);
  // Pit 2 received 2 seeds
  assert.equal(res.state.pits[2], 2);
});

test('Backwards chain capture collects consecutive 2 or 3 pits on opponent side only', () => {
  // South sows 3 seeds from pit 4 -> drops on 5 (+1), 6 (was 1->2), 7 (was 2->3). Pit 8 has 1 -> stops.
  // Keep pit 9 with 2 seeds so it is NOT a Grand Slam.
  const s = createInitialAyoState({
    customPits: [1, 0, 0, 0, 3, 0, 1, 2, 1, 2, 0, 0],
    startingPlayer: 0,
  });
  const res = applyMove(s, { player: 0, pitIndex: 4 });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.event.grandSlamBlocked, false);
  assert.deepEqual(res.event.capturedPits, [7, 6]);
  assert.equal(res.event.capturedCount, 5);
  assert.equal(res.state.stores[0], 5);
  assert.equal(res.state.pits[6], 0);
  assert.equal(res.state.pits[7], 0);
  assert.equal(res.state.pits[9], 2);
});

test('Grand Slam move is allowed but captures zero seeds', () => {
  // Opponent only has seeds in pits 6 (1->2) and 7 (2->3). Capturing both would leave North with 0.
  const s = createInitialAyoState({
    customPits: [1, 0, 0, 0, 3, 0, 1, 2, 0, 0, 0, 0],
    startingPlayer: 0,
  });
  const res = applyMove(s, { player: 0, pitIndex: 4 });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.event.grandSlamBlocked, true);
  assert.equal(res.event.capturedCount, 0);
  assert.equal(res.state.stores[0], 0);
  // Seeds remain in pits 6 and 7
  assert.equal(res.state.pits[6], 2);
  assert.equal(res.state.pits[7], 3);
});

test('Feeding rule rejects non-feeding moves when opponent has 0 seeds', () => {
  // North has 0 seeds. South pit 0 has 1 seed (does not feed North), pit 5 has 2 seeds (feeds North).
  const s = createInitialAyoState({
    customPits: [1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0],
    startingPlayer: 0,
  });
  const legal = getLegalMoves(s, 0);
  assert.deepEqual(legal.map((m) => m.pitIndex), [5]);

  const illegal = applyMove(s, { player: 0, pitIndex: 0 });
  assert.equal(illegal.ok, false);

  const good = applyMove(s, { player: 0, pitIndex: 5 });
  assert.equal(good.ok, true);
});

test('If opponent cannot be fed, current player sweeps remaining seeds and ends game', () => {
  // South plays pit 5 (1 seed -> pit 6), North has to feed? Suppose North ends turn leaving South empty and North cannot reach South.
  // South has [0,0,0,0,0,1], North has [0,0,0,0,0,1] (pit 11 reaches pit 0! Let's put North [1,0,0,0,0,0] so pit 6 only reaches pit 7)
  const s = createInitialAyoState({
    customPits: [0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0],
    startingPlayer: 0,
  });
  s.stores = [22, 24];
  // South pit 4 drops into 5 (South still), leaving North at 1, wait: North has 1 seed at pit 6, so South didn't starve North, North plays pit 6 -> pit 7, South has 0 seeds? South has pit 5=1!
  // Let's test direct starvation after capture/move where North ends up with 0 seeds and South only has pit 0 = 1 (can't reach North!)
  const s2 = createInitialAyoState({
    customPits: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    startingPlayer: 1,
  });
  s2.stores = [23, 23];
  // Wait: pit 11 -> 0 gives South 2 at pit 0 (still 23-23). Let's set North pit 6=1 (lands pit 7) while South has [1,0,0,0,0,0]:
  // Better: South plays pit 5=1 -> lands pit 6 (was 1 -> 2, North doesn't get captured because 2 -> wait! 2 DOES capture!).
  // Use pit 6 = 0, North empty except... Let's set South [1,0,0,0,0,0], North [1,0,0,0,0,0] with South pit 4=1 -> 5, North pit 6=1 -> 7, now South has pit 5=1, North has pit 7=1.
  // Simpler: Set South [1, 0, 0, 0, 0, 0], North [0, 0, 0, 0, 0, 0] wait—North can't move! Instead, North plays pit 10 -> 11 -> South has 0 seeds? Let's put South [0,0,0,0,0,0] and North [1,0,0,0,0,0], turn 1:
  const s3 = createInitialAyoState({
    customPits: [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0],
    startingPlayer: 1,
  });
  // Actually South already has 0 seeds, so North MUST feed South if possible, else starvation sweep!
  // North pit 6 has 1 seed -> lands on pit 7 (still North). Cannot feed! Wait: pit 6 has 1 seed so legal moves for North is [] ->
  assert.equal(getLegalMoves(s3, 1).length, 0);
  // What if South captures or moves leaving North empty AND South cannot feed on South's next turn?
  // South pit 0=1, pit 5=1; North pit 6=1. Wait: if North plays pit 6(1)->7(1), South can't capture. Let's test via South move capturing? No, Grand Slam blocks capturing ALL.
  // How does starvation sweep occur right after a move? Player A has NO seeds on A's side after A plays AND B has no move to feed A!
  // Example: South [0, 0, 0, 0, 0, 1], North [1, 0, 0, 0, 0, 0], turn = 0.
  // South plays pit 5 -> lands on pit 6 (now 2), captures 2! Wait: Grand Slam!
  // What if North has [3, 0, 0, 0, 0, 0] and South has [0, 0, 0, 0, 0, 1]? South plays pit 5 -> lands on 6 (now 4, not captured!). Now South has 0 seeds on South's side, and North has [4, 0, 0, 0, 0, 0] -> pit 6 reaches pit 10 (can't reach South pit 0!).
  const starveState = createInitialAyoState({
    customPits: [0, 0, 0, 0, 0, 1, 3, 0, 0, 0, 0, 0],
    startingPlayer: 0,
  });
  starveState.stores = [22, 22];
  const res = applyMove(starveState, { player: 0, pitIndex: 5 });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.event.starvationEnded, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.endReason, 'starvation_sweep');
  assert.equal(res.state.stores[1], 26); // North sweeps the 4 seeds on North's side
  assert.equal(res.state.winner, 1);
});

test('First to 25+ seeds wins immediately, and 24-24 triggers draw', () => {
  const s = createInitialAyoState({
    customPits: [1, 0, 0, 0, 2, 0, 2, 2, 0, 0, 0, 0],
    startingPlayer: 0,
  });
  s.stores = [23, 18];
  const res = applyMove(s, { player: 0, pitIndex: 4 });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.state.stores[0], 26);
  const go = checkGameOver(res.state);
  assert.equal(go.finished, true);
  assert.equal(go.winner, 0);

  // 24-24 draw when pit 6 has 1->2 and pit 7 has 1 (not captured):
  const sDraw = createInitialAyoState({
    customPits: [1, 0, 0, 0, 0, 2, 0, 1, 1, 0, 0, 0],
    startingPlayer: 0,
  });
  sDraw.stores = [22, 24];
  const resDraw = applyMove(sDraw, { player: 0, pitIndex: 5 });
  assert.equal(resDraw.ok, true);
  if (!resDraw.ok) return;
  assert.deepEqual(resDraw.state.stores, [24, 24]);
  assert.equal(resDraw.state.winner, 'draw');
});

test('Rejects opponent pit, empty pit, and duplicate clientMoveId', () => {
  const s = createInitialAyoState();
  assert.equal(applyMove(s, { player: 0, pitIndex: 6 }).ok, false);
  const r1 = applyMove(s, { player: 0, pitIndex: 0, clientMoveId: 'm1' });
  assert.equal(r1.ok, true);
  if (!r1.ok) return;
  const r2 = applyMove(r1.state, { player: 1, pitIndex: 6, clientMoveId: 'm1' });
  assert.equal(r2.ok, false);
});
