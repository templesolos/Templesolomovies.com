export type AyoPlayerIndex = 0 | 1;

export type AyoRuleVariant = 'oware_abapa' | 'ayo_temple_four';

export interface AyoMove {
  player: AyoPlayerIndex;
  pitIndex: number;
  clientMoveId?: string;
}

export interface AyoMoveStepEvent {
  sowPath: number[];
  capturedPits: number[];
  capturedCount: number;
  grandSlamBlocked: boolean;
  starvationEnded: boolean;
  loopEnded: boolean;
}

export interface AyoState {
  variant: AyoRuleVariant;
  /**
   * 12 pits counter-clockwise:
   * 0..5 = Player 0 (South, bottom left -> right)
   * 6..11 = Player 1 (North, top right -> left)
   */
  pits: number[];
  stores: [number, number];
  turn: AyoPlayerIndex;
  moveCount: number;
  movesSinceCapture: number;
  positionCounts: Record<string, number>;
  status: 'playing' | 'finished';
  winner: AyoPlayerIndex | 'draw' | null;
  endReason:
    | 'capture_25'
    | 'starvation_sweep'
    | 'endless_loop_sweep'
    | 'forfeit'
    | null;
  lastMove: {
    player: AyoPlayerIndex;
    pitIndex: number;
    sowPath: number[];
    capturedPits: number[];
    capturedCount: number;
    grandSlamBlocked: boolean;
  } | null;
  seenMoveIds: string[];
}

export interface AyoGameOverResult {
  finished: boolean;
  winner: AyoPlayerIndex | 'draw' | null;
  reason: AyoState['endReason'];
}

export type AyoApplyResult =
  | { ok: true; state: AyoState; event: AyoMoveStepEvent }
  | { ok: false; error: string };
