export type DraughtsVariant = 'international_10x10' | 'english_8x8';
export type DraughtsOwner = 'white' | 'black';

export interface DraughtsCoord {
  r: number;
  c: number;
}

export interface DraughtsPiece {
  owner: DraughtsOwner;
  king: boolean;
}

export interface DraughtsMove {
  player: DraughtsOwner;
  from: DraughtsCoord;
  to: DraughtsCoord;
  /** Full path of landing squares including `from` and `to` */
  path: DraughtsCoord[];
  /** Opponent squares jumped during this turn (removed only at end of sequence) */
  captures: DraughtsCoord[];
  promotes: boolean;
  clientMoveId?: string;
}

export interface DraughtsState {
  variant: DraughtsVariant;
  size: 10 | 8;
  board: (DraughtsPiece | null)[][];
  turn: DraughtsOwner;
  status: 'playing' | 'finished';
  winner: DraughtsOwner | 'draw' | null;
  endReason:
    | 'capture_all'
    | 'no_legal_moves'
    | 'threefold_repetition'
    | 'draw_agreed'
    | 'forfeit'
    | null;
  drawOfferedBy: DraughtsOwner | null;
  moveCount: number;
  positionCounts: Record<string, number>;
  lastMove: DraughtsMove | null;
  seenMoveIds: string[];
}

export interface DraughtsGameOver {
  finished: boolean;
  winner: DraughtsOwner | 'draw' | null;
  reason: DraughtsState['endReason'];
}

export type DraughtsApplyResult =
  | { ok: true; state: DraughtsState }
  | { ok: false; error: string };
