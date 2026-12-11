export type DominoesMode = 'block' | 'draw';

export interface DominoTile {
  id: string; // canonical "low-high", e.g. "2-5"
  a: number; // 0..6
  b: number; // 0..6
}

export interface PlacedDominoTile {
  id: string;
  /** Left-facing pip as oriented in the chain */
  left: number;
  /** Right-facing pip as oriented in the chain */
  right: number;
  isDouble: boolean;
  playedBy: number;
}

export type DominoMove =
  | {
      type: 'play';
      player: number;
      tileId: string;
      side: 'left' | 'right';
      clientMoveId?: string;
    }
  | {
      type: 'draw';
      player: number;
      clientMoveId?: string;
    }
  | {
      type: 'pass';
      player: number;
      clientMoveId?: string;
    };

export interface DominoesState {
  mode: DominoesMode;
  playerCount: 2 | 3 | 4;
  teamMode: boolean; // valid when playerCount === 4 (0+2 vs 1+3)
  targetScore: number; // default 100
  roundNumber: number;
  hands: DominoTile[][];
  boneyard: DominoTile[];
  chain: PlacedDominoTile[];
  leftEnd: number | null;
  rightEnd: number | null;
  turn: number;
  consecutivePasses: number;
  scores: number[]; // per player in solo; [team0+2, team1+3] mirrored into [s0,s1,s0,s1] in teamMode
  previousRoundWinner: number | null;
  status: 'playing' | 'round_over' | 'finished';
  roundEndReason: 'domino' | 'blocked' | 'forfeit' | null;
  lastRoundWinner: number | null; // player index or team winning player index
  lastRoundPointsAwarded: number;
  winner: number | null; // winning player index, or in teamMode: 0 (Team A: 0&2) or 1 (Team B: 1&3)
  seenMoveIds: string[];
}

export interface DominoesPublicState {
  mode: DominoesMode;
  playerCount: 2 | 3 | 4;
  teamMode: boolean;
  targetScore: number;
  roundNumber: number;
  viewerSeat: number;
  viewerHand: DominoTile[];
  handCounts: number[];
  boneyardCount: number;
  chain: PlacedDominoTile[];
  leftEnd: number | null;
  rightEnd: number | null;
  turn: number;
  consecutivePasses: number;
  scores: number[];
  status: 'playing' | 'round_over' | 'finished';
  roundEndReason: DominoesState['roundEndReason'];
  lastRoundWinner: number | null;
  lastRoundPointsAwarded: number;
  winner: number | null;
  /** Revealed hands ONLY when round is over or match is finished */
  revealedHands: DominoTile[][] | null;
}

export type DominoApplyResult =
  | { ok: true; state: DominoesState }
  | { ok: false; error: string };
