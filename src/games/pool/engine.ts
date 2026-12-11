import type {
  PoolApplyResult,
  PoolBall,
  PoolBallGroup,
  PoolPlayerIndex,
  PoolShotEvent,
  PoolShotInput,
  PoolState,
} from './types';

export const POOL_TABLE = {
  width: 2000,
  height: 1000,
  cushion: 84,
  ballRadius: 27,
  cornerPocketRadius: 56,
  sidePocketRadius: 52,
  headstringX: 540,
  footSpotX: 1460,
  centerY: 500,
} as const;

export const POOL_POCKETS: ReadonlyArray<{ x: number; y: number; r: number; label: string }> = [
  { x: 84, y: 84, r: POOL_TABLE.cornerPocketRadius, label: 'Top-Left' },
  { x: 1000, y: 66, r: POOL_TABLE.sidePocketRadius, label: 'Top-Center' },
  { x: 1916, y: 84, r: POOL_TABLE.cornerPocketRadius, label: 'Top-Right' },
  { x: 84, y: 916, r: POOL_TABLE.cornerPocketRadius, label: 'Bottom-Left' },
  { x: 1000, y: 934, r: POOL_TABLE.sidePocketRadius, label: 'Bottom-Center' },
  { x: 1916, y: 916, r: POOL_TABLE.cornerPocketRadius, label: 'Bottom-Right' },
];

export function q4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function getBallGroup(ballId: number): PoolBallGroup | null {
  if (ballId >= 1 && ballId <= 7) return 'solid';
  if (ballId >= 9 && ballId <= 15) return 'stripe';
  return null;
}

export function isGroupCleared(balls: PoolBall[], group: PoolBallGroup | null): boolean {
  if (!group) return false;
  return !balls.some((b) => !b.pocketed && getBallGroup(b.id) === group);
}

export function createInitialPoolState(customBalls?: PoolBall[]): PoolState {
  if (customBalls) {
    return {
      balls: customBalls.map((b) => ({ ...b, vx: 0, vy: 0 })),
      turn: 0,
      groups: [null, null],
      isBreakShot: false,
      ballInHand: false,
      shotCount: 1,
      status: 'playing',
      winner: null,
      endReason: null,
      lastShotInput: null,
      lastShotEvent: null,
      seenMoveIds: [],
    };
  }

  const balls: PoolBall[] = [
    { id: 0, x: 520, y: 500, vx: 0, vy: 0, pocketed: false },
  ];

  // Standard 15-ball rack with 8-ball in middle of row 3, 1 corner solid & 1 corner stripe
  const rackIds = [
    1,
    9, 2,
    3, 8, 10,
    11, 4, 12, 5,
    6, 13, 7, 14, 15,
  ];

  const r = POOL_TABLE.ballRadius + 0.6;
  const dx = r * Math.sqrt(3);
  const dy = r * 2;
  let idx = 0;

  for (let row = 0; row < 5; row += 1) {
    const startY = POOL_TABLE.centerY - row * r;
    const x = q4(POOL_TABLE.footSpotX + row * dx);
    for (let col = 0; col <= row; col += 1) {
      const id = rackIds[idx++];
      balls.push({
        id,
        x,
        y: q4(startY + col * dy),
        vx: 0,
        vy: 0,
        pocketed: false,
      });
    }
  }

  return {
    balls,
    turn: 0,
    groups: [null, null],
    isBreakShot: true,
    ballInHand: false,
    shotCount: 0,
    status: 'playing',
    winner: null,
    endReason: null,
    lastShotInput: null,
    lastShotEvent: null,
    seenMoveIds: [],
  };
}

export function isValidCuePlacement(balls: PoolBall[], x: number, y: number): boolean {
  const minX = POOL_TABLE.cushion + POOL_TABLE.ballRadius + 1;
  const maxX = POOL_TABLE.width - POOL_TABLE.cushion - POOL_TABLE.ballRadius - 1;
  const minY = POOL_TABLE.cushion + POOL_TABLE.ballRadius + 1;
  const maxY = POOL_TABLE.height - POOL_TABLE.cushion - POOL_TABLE.ballRadius - 1;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (x < minX || x > maxX || y < minY || y > maxY) return false;

  const minDistSq = (POOL_TABLE.ballRadius * 2 + 1) ** 2;
  for (const b of balls) {
    if (b.id === 0 || b.pocketed) continue;
    const dx = b.x - x;
    const dy = b.y - y;
    if (dx * dx + dy * dy < minDistSq) return false;
  }
  return true;
}

export function findSafeCueRespawn(balls: PoolBall[]): { x: number; y: number } {
  const candidates = [
    { x: 520, y: 500 },
    { x: 520, y: 360 },
    { x: 520, y: 640 },
    { x: 380, y: 500 },
    { x: 660, y: 500 },
    { x: 380, y: 300 },
    { x: 380, y: 700 },
  ];
  for (const c of candidates) {
    if (isValidCuePlacement(balls, c.x, c.y)) return c;
  }
  for (let x = 220; x <= 1780; x += 64) {
    for (let y = 200; y <= 800; y += 64) {
      if (isValidCuePlacement(balls, x, y)) return { x, y };
    }
  }
  return { x: 520, y: 500 };
}

export function getLegalMoves(state: PoolState, player: PoolPlayerIndex): PoolShotInput[] {
  if (state.status !== 'playing' || state.turn !== player) return [];
  const cue = state.balls.find((b) => b.id === 0);
  if (!cue) return [];

  const myGroup = state.groups[player];
  const cleared = isGroupCleared(state.balls, myGroup);
  const targets = state.balls.filter((b) => {
    if (b.id === 0 || b.pocketed) return false;
    if (cleared) return b.id === 8;
    if (!myGroup) return b.id !== 8;
    return getBallGroup(b.id) === myGroup;
  });

  const shots: PoolShotInput[] = [];
  for (const t of targets.slice(0, 4)) {
    const angle = q4(Math.atan2(t.y - cue.y, t.x - cue.x));
    shots.push({
      player,
      angle,
      power: 0.72,
      spinX: 0,
      spinY: 0,
      calledPocket: cleared ? 2 : null,
      cuePlacement: state.ballInHand ? findSafeCueRespawn(state.balls) : null,
    });
  }
  if (shots.length === 0) {
    shots.push({
      player,
      angle: 0,
      power: 0.6,
      calledPocket: cleared ? 2 : null,
    });
  }
  return shots;
}

export function checkGameOver(state: PoolState): {
  finished: boolean;
  winner: PoolPlayerIndex | null;
  reason: string | null;
} {
  return {
    finished: state.status === 'finished',
    winner: state.winner,
    reason: state.endReason,
  };
}

export interface PoolSimulationStepResult {
  finalBalls: PoolBall[];
  firstHitBallId: number | null;
  cushionHitAfterContact: boolean;
  cueCushionCount: number;
  pocketed: Array<{ id: number; pocketIndex: number }>;
  cueLeftTable: boolean;
  /** Downsampled frame snapshots for optional smooth playback */
  frames: Array<{ balls: Array<{ id: number; x: number; y: number; pocketed: boolean }> }>;
}

/**
 * Pure deterministic fixed-timestep 2D billiard physics engine.
 * Quantizes positions & velocities every step so Node.js & every phone browser
 * compute identical outcomes for identical inputs.
 */
export function simulatePoolPhysics(
  initialBalls: PoolBall[],
  rawInput: PoolShotInput,
  recordFrames = false
): PoolSimulationStepResult {
  const balls: PoolBall[] = initialBalls.map((b) => ({
    id: b.id,
    x: q4(b.x),
    y: q4(b.y),
    vx: 0,
    vy: 0,
    pocketed: Boolean(b.pocketed),
  }));

  const cue = balls.find((b) => b.id === 0)!;
  if (rawInput.cuePlacement) {
    cue.x = q4(rawInput.cuePlacement.x);
    cue.y = q4(rawInput.cuePlacement.y);
    cue.pocketed = false;
  }

  const angle = q4(rawInput.angle);
  const power = Math.max(0.1, Math.min(1.0, q4(rawInput.power)));
  const spinX = Math.max(-1, Math.min(1, q4(rawInput.spinX ?? 0)));
  const spinY = Math.max(-1, Math.min(1, q4(rawInput.spinY ?? 0)));

  // Max shot velocity ~2650 units/s
  const speed = q4(2650 * Math.pow(power, 1.15));
  cue.vx = q4(Math.cos(angle) * speed);
  cue.vy = q4(Math.sin(angle) * speed);

  let remainingTopSpin = q4(spinY * speed * 0.24);
  const sideEnglish = q4(spinX * 0.12);

  const dt = 1 / 120;
  const maxSteps = 900;
  const frictionPerStep = 0.9895;
  const minSpeedSq = 16; // 4 units/sec stop cutoff
  const R = POOL_TABLE.ballRadius;
  const minX = POOL_TABLE.cushion + R;
  const maxX = POOL_TABLE.width - POOL_TABLE.cushion - R;
  const minY = POOL_TABLE.cushion + R;
  const maxY = POOL_TABLE.height - POOL_TABLE.cushion - R;

  let firstHitBallId: number | null = null;
  let cushionHitAfterContact = false;
  let cueCushionCount = 0;
  let cueLeftTable = false;
  const pocketed: Array<{ id: number; pocketIndex: number }> = [];
  const frames: Array<{ balls: Array<{ id: number; x: number; y: number; pocketed: boolean }> }> = [];

  for (let step = 0; step < maxSteps; step += 1) {
    let anyMoving = false;

    for (const b of balls) {
      if (b.pocketed) continue;
      if (b.vx * b.vx + b.vy * b.vy > minSpeedSq) {
        anyMoving = true;
        b.x = q4(b.x + b.vx * dt);
        b.y = q4(b.y + b.vy * dt);

        // Apply cue-ball follow/draw spin gradually after first contact or along travel
        if (b.id === 0 && Math.abs(remainingTopSpin) > 0.5) {
          const sp = Math.hypot(b.vx, b.vy);
          if (sp > 5) {
            const impulse = remainingTopSpin * 0.04;
            b.vx = q4(b.vx + (b.vx / sp) * impulse);
            b.vy = q4(b.vy + (b.vy / sp) * impulse);
            remainingTopSpin = q4(remainingTopSpin * 0.96);
          }
        }

        b.vx = q4(b.vx * frictionPerStep);
        b.vy = q4(b.vy * frictionPerStep);
        if (b.vx * b.vx + b.vy * b.vy <= minSpeedSq) {
          b.vx = 0;
          b.vy = 0;
        }
      } else {
        b.vx = 0;
        b.vy = 0;
      }
    }

    if (!anyMoving && step > 0) break;

    // Check pocket drops FIRST so balls near pocket jaws sink instead of bouncing
    for (const b of balls) {
      if (b.pocketed) continue;
      for (let pIdx = 0; pIdx < POOL_POCKETS.length; pIdx += 1) {
        const pk = POOL_POCKETS[pIdx];
        const dx = b.x - pk.x;
        const dy = b.y - pk.y;
        if (dx * dx + dy * dy <= pk.r * pk.r) {
          b.pocketed = true;
          b.vx = 0;
          b.vy = 0;
          pocketed.push({ id: b.id, pocketIndex: pIdx });
          break;
        }
      }
    }

    // Cushion collisions
    for (const b of balls) {
      if (b.pocketed) continue;
      if (
        b.x < -100 ||
        b.x > POOL_TABLE.width + 100 ||
        b.y < -100 ||
        b.y > POOL_TABLE.height + 100
      ) {
        if (b.id === 0) cueLeftTable = true;
        b.pocketed = true;
        b.vx = 0;
        b.vy = 0;
        continue;
      }

      let hitWall = false;
      if (b.x < minX) {
        b.x = minX;
        b.vx = q4(Math.abs(b.vx) * 0.84);
        if (b.id === 0) b.vy = q4(b.vy + sideEnglish * Math.abs(b.vx));
        hitWall = true;
      } else if (b.x > maxX) {
        b.x = maxX;
        b.vx = q4(-Math.abs(b.vx) * 0.84);
        if (b.id === 0) b.vy = q4(b.vy - sideEnglish * Math.abs(b.vx));
        hitWall = true;
      }

      if (b.y < minY) {
        b.y = minY;
        b.vy = q4(Math.abs(b.vy) * 0.84);
        if (b.id === 0) b.vx = q4(b.vx - sideEnglish * Math.abs(b.vy));
        hitWall = true;
      } else if (b.y > maxY) {
        b.y = maxY;
        b.vy = q4(-Math.abs(b.vy) * 0.84);
        if (b.id === 0) b.vx = q4(b.vx + sideEnglish * Math.abs(b.vy));
        hitWall = true;
      }

      if (hitWall) {
        if (firstHitBallId !== null) {
          cushionHitAfterContact = true;
        }
        if (b.id === 0) cueCushionCount += 1;
      }
    }

    // Pairwise elastic ball-to-ball collisions
    const diam = R * 2;
    const diamSq = diam * diam;
    for (let i = 0; i < balls.length; i += 1) {
      const a = balls[i];
      if (a.pocketed) continue;
      for (let j = i + 1; j < balls.length; j += 1) {
        const b = balls[j];
        if (b.pocketed) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy;
        if (distSq >= diamSq || distSq < 0.0001) continue;

        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const ny = dy / dist;

        // Track first object ball hit by cue ball
        if (firstHitBallId === null) {
          if (a.id === 0) firstHitBallId = b.id;
          else if (b.id === 0) firstHitBallId = a.id;
        }

        // Separate overlap symmetrically
        const overlap = (diam - dist) * 0.501;
        a.x = q4(a.x - nx * overlap);
        a.y = q4(a.y - ny * overlap);
        b.x = q4(b.x + nx * overlap);
        b.y = q4(b.y + ny * overlap);

        const dvx = a.vx - b.vx;
        const dvy = a.vy - b.vy;
        const relVel = dvx * nx + dvy * ny;
        if (relVel > 0) {
          const restitution = 0.94;
          const imp = q4(relVel * restitution);
          a.vx = q4(a.vx - imp * nx);
          a.vy = q4(a.vy - imp * ny);
          b.vx = q4(b.vx + imp * nx);
          b.vy = q4(b.vy + imp * ny);
        }
      }
    }

    if (recordFrames && step % 2 === 0) {
      frames.push({
        balls: balls.map((b) => ({ id: b.id, x: b.x, y: b.y, pocketed: b.pocketed })),
      });
    }
  }

  for (const b of balls) {
    b.vx = 0;
    b.vy = 0;
  }

  if (recordFrames) {
    frames.push({
      balls: balls.map((b) => ({ id: b.id, x: b.x, y: b.y, pocketed: b.pocketed })),
    });
  }

  return {
    finalBalls: balls,
    firstHitBallId,
    cushionHitAfterContact,
    cueCushionCount,
    pocketed,
    cueLeftTable,
    frames,
  };
}

export function applyMove(state: PoolState, input: PoolShotInput): PoolApplyResult {
  if (state.status !== 'playing') {
    return { ok: false, error: 'Match has already finished.' };
  }
  if (input.player !== state.turn) {
    return { ok: false, error: 'It is not your turn to shoot.' };
  }
  if (input.clientMoveId && state.seenMoveIds.includes(input.clientMoveId)) {
    return { ok: false, error: 'Duplicate shot ignored.' };
  }
  if (!Number.isFinite(input.angle) || !Number.isFinite(input.power)) {
    return { ok: false, error: 'Invalid shot parameters.' };
  }

  if (state.ballInHand && input.cuePlacement) {
    if (!isValidCuePlacement(state.balls, input.cuePlacement.x, input.cuePlacement.y)) {
      return {
        ok: false,
        error: 'Illegal cue ball placement — must sit inside the table without overlapping any ball.',
      };
    }
  }

  const shooter = input.player;
  const opp: PoolPlayerIndex = shooter === 0 ? 1 : 0;
  const myGroup = state.groups[shooter];
  const groupCleared = isGroupCleared(state.balls, myGroup);

  if (groupCleared) {
    if (
      typeof input.calledPocket !== 'number' ||
      input.calledPocket < 0 ||
      input.calledPocket > 5
    ) {
      return {
        ok: false,
        error: 'You are on the 8-ball! Tap a pocket to call your pocket before shooting.',
      };
    }
  }

  const sim = simulatePoolPhysics(state.balls, input, false);
  const nextBalls = sim.finalBalls.map((b) => ({ ...b }));
  const cuePocketed = sim.pocketed.some((p) => p.id === 0);
  const eightPocketedEntry = sim.pocketed.find((p) => p.id === 8) || null;
  const objectPocketed = sim.pocketed.filter((p) => p.id !== 0 && p.id !== 8);

  // Determine fouls
  let foulReason: string | null = null;
  if (cuePocketed || sim.cueLeftTable) {
    foulReason = sim.cueLeftTable ? 'Cue ball left the table' : 'Scratch — cue ball pocketed';
  } else if (sim.firstHitBallId === null) {
    foulReason = 'Foul — cue ball missed all balls';
  } else if (!state.isBreakShot) {
    if (groupCleared) {
      if (sim.firstHitBallId !== 8) {
        foulReason = 'Foul — must hit the 8-ball first';
      }
    } else if (myGroup) {
      if (getBallGroup(sim.firstHitBallId) !== myGroup) {
        foulReason = `Foul — first ball hit was not a ${myGroup}`;
      }
    } else if (sim.firstHitBallId === 8) {
      foulReason = 'Foul — cannot hit the 8-ball first on an open table';
    }
  }

  if (!foulReason && !sim.cushionHitAfterContact && sim.pocketed.length === 0) {
    foulReason = 'Foul — no ball hit a cushion after contact';
  }

  const seenMoveIds = [...state.seenMoveIds];
  if (input.clientMoveId) {
    seenMoveIds.push(input.clientMoveId);
    if (seenMoveIds.length > 40) seenMoveIds.shift();
  }

  // Check 8-ball win/loss rules
  if (eightPocketedEntry) {
    // Wait: on break shot, pocketing 8-ball without foul -> standard causal either spots or wins/loses; prompt says:
    // "LOSS: pocketing the 8 before your group is cleared, pocketing the 8 in the wrong pocket, or fouling while pocketing the 8."
    if (!groupCleared) {
      const lossReason = 'Pocketed the 8-ball before clearing your group';
      return {
        ok: true,
        state: {
          ...state,
          balls: nextBalls,
          shotCount: state.shotCount + 1,
          isBreakShot: false,
          status: 'finished',
          winner: opp,
          endReason: lossReason,
          ballInHand: false,
          lastShotInput: input,
          lastShotEvent: {
            firstHitBallId: sim.firstHitBallId,
            cushionHitAfterContact: sim.cushionHitAfterContact,
            pocketedBalls: sim.pocketed,
            foulReason,
            groupAssigned: [...state.groups] as [PoolBallGroup | null, PoolBallGroup | null],
            continueTurn: false,
            winner: opp,
            lossReason,
          },
          seenMoveIds,
        },
        event: {
          firstHitBallId: sim.firstHitBallId,
          cushionHitAfterContact: sim.cushionHitAfterContact,
          pocketedBalls: sim.pocketed,
          foulReason,
          groupAssigned: [...state.groups] as [PoolBallGroup | null, PoolBallGroup | null],
          continueTurn: false,
          winner: opp,
          lossReason,
        },
      };
    }

    if (foulReason) {
      const lossReason = `Lost while pocketing the 8-ball (${foulReason})`;
      return {
        ok: true,
        state: {
          ...state,
          balls: nextBalls,
          shotCount: state.shotCount + 1,
          isBreakShot: false,
          status: 'finished',
          winner: opp,
          endReason: lossReason,
          ballInHand: false,
          lastShotInput: input,
          lastShotEvent: {
            firstHitBallId: sim.firstHitBallId,
            cushionHitAfterContact: sim.cushionHitAfterContact,
            pocketedBalls: sim.pocketed,
            foulReason,
            groupAssigned: [...state.groups] as [PoolBallGroup | null, PoolBallGroup | null],
            continueTurn: false,
            winner: opp,
            lossReason,
          },
          seenMoveIds,
        },
        event: {
          firstHitBallId: sim.firstHitBallId,
          cushionHitAfterContact: sim.cushionHitAfterContact,
          pocketedBalls: sim.pocketed,
          foulReason,
          groupAssigned: [...state.groups] as [PoolBallGroup | null, PoolBallGroup | null],
          continueTurn: false,
          winner: opp,
          lossReason,
        },
      };
    }

    if (eightPocketedEntry.pocketIndex !== input.calledPocket) {
      const lossReason = 'Pocketed the 8-ball in the wrong pocket';
      return {
        ok: true,
        state: {
          ...state,
          balls: nextBalls,
          shotCount: state.shotCount + 1,
          isBreakShot: false,
          status: 'finished',
          winner: opp,
          endReason: lossReason,
          ballInHand: false,
          lastShotInput: input,
          lastShotEvent: {
            firstHitBallId: sim.firstHitBallId,
            cushionHitAfterContact: sim.cushionHitAfterContact,
            pocketedBalls: sim.pocketed,
            foulReason: null,
            groupAssigned: [...state.groups] as [PoolBallGroup | null, PoolBallGroup | null],
            continueTurn: false,
            winner: opp,
            lossReason,
          },
          seenMoveIds,
        },
        event: {
          firstHitBallId: sim.firstHitBallId,
          cushionHitAfterContact: sim.cushionHitAfterContact,
          pocketedBalls: sim.pocketed,
          foulReason: null,
          groupAssigned: [...state.groups] as [PoolBallGroup | null, PoolBallGroup | null],
          continueTurn: false,
          winner: opp,
          lossReason,
        },
      };
    }

    // Legal 8-ball win!
    return {
      ok: true,
      state: {
        ...state,
        balls: nextBalls,
        shotCount: state.shotCount + 1,
        isBreakShot: false,
        status: 'finished',
        winner: shooter,
        endReason: '8-ball pocketed legally in called pocket',
        ballInHand: false,
        lastShotInput: input,
        lastShotEvent: {
          firstHitBallId: sim.firstHitBallId,
          cushionHitAfterContact: sim.cushionHitAfterContact,
          pocketedBalls: sim.pocketed,
          foulReason: null,
          groupAssigned: [...state.groups] as [PoolBallGroup | null, PoolBallGroup | null],
          continueTurn: false,
          winner: shooter,
          lossReason: null,
        },
        seenMoveIds,
      },
      event: {
        firstHitBallId: sim.firstHitBallId,
        cushionHitAfterContact: sim.cushionHitAfterContact,
        pocketedBalls: sim.pocketed,
        foulReason: null,
        groupAssigned: [...state.groups] as [PoolBallGroup | null, PoolBallGroup | null],
        continueTurn: false,
        winner: shooter,
        lossReason: null,
      },
    };
  }

  // Respawn cue ball if scratched or left table
  if (cuePocketed || sim.cueLeftTable) {
    const respawn = findSafeCueRespawn(nextBalls);
    const cueBall = nextBalls.find((b) => b.id === 0)!;
    cueBall.x = respawn.x;
    cueBall.y = respawn.y;
    cueBall.pocketed = false;
  }

  // Decide open table group assignment (remains open on break shot or if both solid & stripe fell)
  let nextGroups: [PoolBallGroup | null, PoolBallGroup | null] = [...state.groups] as [
    PoolBallGroup | null,
    PoolBallGroup | null,
  ];
  let continueTurn = false;

  if (foulReason) {
    continueTurn = false;
  } else if (state.isBreakShot) {
    // Table stays open after break; breaker keeps shooting if any object ball fell cleanly
    continueTurn = objectPocketed.length > 0;
  } else if (!myGroup) {
    // Open table non-break shot: legally pocketing solid OR stripe (not both) assigns group
    const groupsPocketed = new Set(
      objectPocketed.map((p) => getBallGroup(p.id)).filter((g): g is PoolBallGroup => g !== null)
    );
    if (groupsPocketed.size === 1) {
      const assigned = Array.from(groupsPocketed)[0];
      nextGroups = shooter === 0
        ? [assigned, assigned === 'solid' ? 'stripe' : 'solid']
        : [assigned === 'solid' ? 'stripe' : 'solid', assigned];
    }
    continueTurn = objectPocketed.length > 0;
  } else {
    continueTurn = objectPocketed.some((p) => getBallGroup(p.id) === myGroup);
  }

  const nextTurn: PoolPlayerIndex = continueTurn ? shooter : opp;
  const event: PoolShotEvent = {
    firstHitBallId: sim.firstHitBallId,
    cushionHitAfterContact: sim.cushionHitAfterContact,
    pocketedBalls: sim.pocketed,
    foulReason,
    groupAssigned: nextGroups,
    continueTurn,
    winner: null,
    lossReason: null,
  };

  return {
    ok: true,
    state: {
      balls: nextBalls,
      turn: nextTurn,
      groups: nextGroups,
      isBreakShot: false,
      ballInHand: Boolean(foulReason),
      shotCount: state.shotCount + 1,
      status: 'playing',
      winner: null,
      endReason: null,
      lastShotInput: input,
      lastShotEvent: event,
      seenMoveIds,
    },
    event,
  };
}

export function pickAiMove(
  state: PoolState,
  difficulty: 'easy' | 'medium' | 'hard'
): PoolShotInput | null {
  if (state.status !== 'playing') return null;
  const ai = state.turn;
  const cue = state.balls.find((b) => b.id === 0);
  if (!cue) return null;

  let workingCueX = cue.x;
  let workingCueY = cue.y;
  let cuePlacement: { x: number; y: number } | null = null;
  if (state.ballInHand) {
    cuePlacement = findSafeCueRespawn(state.balls);
    workingCueX = cuePlacement.x;
    workingCueY = cuePlacement.y;
  }

  const myGroup = state.groups[ai];
  const cleared = isGroupCleared(state.balls, myGroup);

  if (state.isBreakShot) {
    return {
      player: ai,
      angle: difficulty === 'easy' ? 0.04 : 0.01,
      power: 0.94,
      spinX: 0,
      spinY: 0.25,
      cuePlacement,
    };
  }

  const targets = state.balls.filter((b) => {
    if (b.id === 0 || b.pocketed) return false;
    if (cleared) return b.id === 8;
    if (!myGroup) return b.id !== 8;
    return getBallGroup(b.id) === myGroup;
  });

  if (targets.length === 0) {
    return {
      player: ai,
      angle: 0,
      power: 0.5,
      calledPocket: cleared ? 2 : null,
      cuePlacement,
    };
  }

  // Evaluate ghost-ball alignments to pockets for medium/hard bots
  let bestCandidate: PoolShotInput | null = null;
  let bestScore = -Infinity;

  for (const target of targets) {
    for (let pIdx = 0; pIdx < POOL_POCKETS.length; pIdx += 1) {
      const pk = POOL_POCKETS[pIdx];
      const toPocketX = pk.x - target.x;
      const toPocketY = pk.y - target.y;
      const pocketDist = Math.hypot(toPocketX, toPocketY) || 1;
      const ux = toPocketX / pocketDist;
      const uy = toPocketY / pocketDist;

      // Ghost ball center directly behind target along pocket line
      const ghostX = target.x - ux * (POOL_TABLE.ballRadius * 2);
      const ghostY = target.y - uy * (POOL_TABLE.ballRadius * 2);
      const aimAngle = q4(Math.atan2(ghostY - workingCueY, ghostX - workingCueX));

      // Check cut angle feasibility (dot product between cue->ghost and target->pocket > 0.25)
      const cueToGhostX = ghostX - workingCueX;
      const cueToGhostY = ghostY - workingCueY;
      const cgDist = Math.hypot(cueToGhostX, cueToGhostY) || 1;
      const alignment = (cueToGhostX / cgDist) * ux + (cueToGhostY / cgDist) * uy;
      if (alignment < 0.28) continue;

      const candidate: PoolShotInput = {
        player: ai,
        angle: aimAngle,
        power: Math.min(0.92, Math.max(0.45, (cgDist + pocketDist) / 2300 + 0.35)),
        spinX: 0,
        spinY: 0,
        calledPocket: cleared ? pIdx : null,
        cuePlacement,
      };

      if (difficulty === 'easy') {
        const jitter = (Math.random() - 0.5) * 0.14;
        return { ...candidate, angle: q4(candidate.angle + jitter) };
      }

      if (difficulty === 'medium') {
        const sc = alignment * 100 - (cgDist + pocketDist) * 0.04;
        if (sc > bestScore) {
          bestScore = sc;
          bestCandidate = candidate;
        }
      } else {
        // Hard: run actual deterministic simulation to confirm legal pocket without foul!
        const simRes = applyMove(state, candidate);
        if (!simRes.ok) continue;
        let sc = alignment * 40 - (cgDist + pocketDist) * 0.02;
        if (simRes.state.status === 'finished' && simRes.state.winner === ai) sc += 5000;
        else if (simRes.state.status === 'finished' && simRes.state.winner !== ai) sc -= 5000;
        else if (simRes.event.continueTurn && !simRes.event.foulReason) sc += 300;
        else if (simRes.event.foulReason) sc -= 500;
        if (sc > bestScore) {
          bestScore = sc;
          bestCandidate = candidate;
        }
      }
    }
  }

  if (bestCandidate) return bestCandidate;

  // Fallback direct hit on first target
  const t0 = targets[0];
  return {
    player: ai,
    angle: q4(Math.atan2(t0.y - workingCueY, t0.x - workingCueX)),
    power: 0.68,
    calledPocket: cleared ? 0 : null,
    cuePlacement,
  };
}
