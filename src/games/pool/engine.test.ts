import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMove,
  createInitialPoolState,
  POOL_POCKETS,
  simulatePoolPhysics,
} from './engine.ts';

test('Initial rack places 15 object balls + cue ball and starts on open break', () => {
  const s = createInitialPoolState();
  assert.equal(s.balls.length, 16);
  assert.equal(s.isBreakShot, true);
  assert.deepEqual(s.groups, [null, null]);
  assert.equal(s.turn, 0);
});

test('Physics engine is strictly deterministic across repeated runs', () => {
  const s = createInitialPoolState();
  const simA = simulatePoolPhysics(s.balls, {
    player: 0,
    angle: 0.0123,
    power: 0.92,
    spinX: 0.25,
    spinY: 0.4,
  });
  const simB = simulatePoolPhysics(s.balls, {
    player: 0,
    angle: 0.0123,
    power: 0.92,
    spinX: 0.25,
    spinY: 0.4,
  });
  assert.deepEqual(simA.finalBalls, simB.finalBalls);
  assert.deepEqual(simA.pocketed, simB.pocketed);
});

test('Missing all balls awards foul and ball-in-hand anywhere', () => {
  const s = createInitialPoolState([
    { id: 0, x: 500, y: 500, vx: 0, vy: 0, pocketed: false },
    { id: 1, x: 1600, y: 200, vx: 0, vy: 0, pocketed: false },
    { id: 8, x: 1400, y: 700, vx: 0, vy: 0, pocketed: false },
    { id: 9, x: 1200, y: 250, vx: 0, vy: 0, pocketed: false },
  ]);
  // Shoot straight left away from all balls
  const res = applyMove(s, { player: 0, angle: Math.PI, power: 0.55 });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.ok(res.event.foulReason);
  assert.equal(res.state.ballInHand, true);
  assert.equal(res.state.turn, 1);
});

test('Open table assigns group on clean non-break pot and keeps turn', () => {
  const pk = POOL_POCKETS[2]; // Top-Right (1916, 84)
  const s = createInitialPoolState([
    { id: 0, x: 1500, y: 350, vx: 0, vy: 0, pocketed: false },
    { id: 2, x: 1740, y: 196, vx: 0, vy: 0, pocketed: false },
    { id: 8, x: 1200, y: 700, vx: 0, vy: 0, pocketed: false },
    { id: 10, x: 900, y: 700, vx: 0, vy: 0, pocketed: false },
  ]);
  const angle = Math.atan2(196 - 350, 1740 - 1500);
  // Adjust slightly toward pocket line (target -> pk)
  const ux = pk.x - 1740;
  const uy = pk.y - 196;
  const d = Math.hypot(ux, uy);
  const ghostX = 1740 - (ux / d) * 54;
  const ghostY = 196 - (uy / d) * 54;
  const ghostAngle = Math.atan2(ghostY - 350, ghostX - 1500);

  const res = applyMove(s, { player: 0, angle: Number.isFinite(ghostAngle) ? ghostAngle : angle, power: 0.72 });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.event.foulReason, null);
  assert.equal(res.event.pocketedBalls.some((p) => p.id === 2), true);
  assert.deepEqual(res.state.groups, ['solid', 'stripe']);
  assert.equal(res.state.turn, 0);
});

test('Requires calling pocket when shooting 8-ball and loses if sunk before group cleared or wrong pocket', () => {
  // P0 clears solids? Wait: ball 1 still exists -> pocketing 8 causes instant loss!
  const sEarly = createInitialPoolState([
    { id: 0, x: 1650, y: 260, vx: 0, vy: 0, pocketed: false },
    { id: 1, x: 400, y: 300, vx: 0, vy: 0, pocketed: false },
    { id: 8, x: 1810, y: 155, vx: 0, vy: 0, pocketed: false },
    { id: 10, x: 900, y: 700, vx: 0, vy: 0, pocketed: false },
  ]);
  sEarly.groups = ['solid', 'stripe'];
  const pk2 = POOL_POCKETS[2];
  const ux = pk2.x - 1810;
  const uy = pk2.y - 155;
  const d = Math.hypot(ux, uy);
  const gx = 1810 - (ux / d) * 54;
  const gy = 155 - (uy / d) * 54;
  const resEarly = applyMove(sEarly, {
    player: 0,
    angle: Math.atan2(gy - 260, gx - 1650),
    power: 0.7,
  });
  assert.equal(resEarly.ok, true);
  if (!resEarly.ok) return;
  assert.equal(resEarly.state.status, 'finished');
  assert.equal(resEarly.state.winner, 1);

  // Now group IS cleared: must call pocket, and calling wrong pocket (0 instead of 2) causes loss!
  const sCleared = createInitialPoolState([
    { id: 0, x: 1650, y: 260, vx: 0, vy: 0, pocketed: false },
    { id: 8, x: 1810, y: 155, vx: 0, vy: 0, pocketed: false },
    { id: 10, x: 900, y: 700, vx: 0, vy: 0, pocketed: false },
  ]);
  sCleared.groups = ['solid', 'stripe'];
  // Missing calledPocket is rejected
  assert.equal(
    applyMove(sCleared, { player: 0, angle: Math.atan2(gy - 260, gx - 1650), power: 0.7 }).ok,
    false
  );
  // Wrong pocket -> loss
  const wrongPk = applyMove(sCleared, {
    player: 0,
    angle: Math.atan2(gy - 260, gx - 1650),
    power: 0.7,
    calledPocket: 0,
  });
  assert.equal(wrongPk.ok, true);
  if (!wrongPk.ok) return;
  assert.equal(wrongPk.state.winner, 1);

  // Right pocket -> win!
  const rightPk = applyMove(sCleared, {
    player: 0,
    angle: Math.atan2(gy - 260, gx - 1650),
    power: 0.7,
    calledPocket: 2,
  });
  assert.equal(rightPk.ok, true);
  if (!rightPk.ok) return;
  assert.equal(rightPk.state.winner, 0);
});
