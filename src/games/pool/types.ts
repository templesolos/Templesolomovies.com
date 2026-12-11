export type PoolBallGroup = 'solid' | 'stripe';
export type PoolPlayerIndex = 0 | 1;

export interface PoolBall {
  id: number; // 0 = cue, 1..7 = solid, 8 = eight-ball, 9..15 = stripe
  x: number;
  y: number;
  vx: number;
  vy: number;
  pocketed: boolean;
}

export interface PoolShotInput {
  player: PoolPlayerIndex;
  angle: number; // radians
  power: number; // 0.12 .. 1.0
  spinX?: number; // -1 .. 1 (side English)
  spinY?: number; // -1 .. 1 (backspin .. topspin)
  calledPocket?: number | null; // 0..5 required when shooting at 8-ball
  cuePlacement?: { x: number; y: number } | null; // allowed when ballInHand === true
  clientMoveId?: string;
}

export interface PoolShotEvent {
  firstHitBallId: number | null;
  cushionHitAfterContact: boolean;
  pocketedBalls: Array<{ id: number; pocketIndex: number }>;
  foulReason: string | null;
  groupAssigned: [PoolBallGroup | null, PoolBallGroup | null];
  continueTurn: boolean;
  winner: PoolPlayerIndex | null;
  lossReason: string | null;
}

export interface PoolState {
  balls: PoolBall[];
  turn: PoolPlayerIndex;
  groups: [PoolBallGroup | null, PoolBallGroup | null]; // [P0 group, P1 group]
  isBreakShot: boolean;
  ballInHand: boolean;
  shotCount: number;
  status: 'playing' | 'finished';
  winner: PoolPlayerIndex | null;
  endReason: string | null;
  lastShotInput: PoolShotInput | null;
  lastShotEvent: PoolShotEvent | null;
  seenMoveIds: string[];
}

export type PoolApplyResult =
  | { ok: true; state: PoolState; event: PoolShotEvent }
  | { ok: false; error: string };
