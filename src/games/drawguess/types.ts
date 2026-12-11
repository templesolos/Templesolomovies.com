export type DrawGuessPhase = 'choosing_word' | 'drawing' | 'round_reveal' | 'finished';

export interface DrawGuessPlayer {
  uid: string;
  name: string;
  seat: number;
  score: number;
  isBot?: boolean;
  connected?: boolean;
}

export interface DrawGuessStroke {
  id: string;
  color: string;
  size: number;
  points: Array<{ x: number; y: number }>; // normalized 0..1 coordinates
  isEraser?: boolean;
}

export interface DrawGuessFeedEntry {
  id: string;
  uid: string;
  name: string;
  text: string;
  kind: 'guess' | 'correct' | 'system';
}

export interface DrawGuessConfig {
  players: Array<{ uid: string; name: string; isBot?: boolean }>;
  roundsPerPlayer?: number;
  turnSeconds?: number; // default 80
  seed?: number;
}

export interface DrawGuessGameState {
  game: 'drawguess';
  turnIndex: number; // 0 .. totalTurns - 1
  totalTurns: number;
  roundNumber: number;
  totalRounds: number;
  phase: DrawGuessPhase;
  players: DrawGuessPlayer[];
  drawerUid: string;
  /** 3 candidate secret words for drawer only. */
  wordChoices: string[];
  /** Hidden secret word while drawing/choosing. */
  secretWord: string | null;
  /** Indices into secretWord already revealed as progressive hints. */
  revealedHintIndices: number[];
  /** Guesser UIDs who solved the current word. */
  solvedUids: string[];
  strokes: DrawGuessStroke[];
  feed: DrawGuessFeedEntry[];
  usedWords: string[];
  turnSeconds: number;
  secondsRemaining: number;
  winnerUid: string | null;
  moveCount: number;
  seed: number;
}

export interface PublicDrawGuessState {
  game: 'drawguess';
  turnIndex: number;
  totalTurns: number;
  roundNumber: number;
  totalRounds: number;
  phase: DrawGuessPhase;
  players: DrawGuessPlayer[];
  drawerUid: string;
  /** Non-empty ONLY to the current drawer during choosing_word. */
  wordChoices: string[];
  /** Strictly null to guessers during choosing_word & drawing; revealed at round_reveal/finished or to drawer. */
  secretWord: string | null;
  wordHint: string;
  wordLength: number;
  solvedUids: string[];
  strokes: DrawGuessStroke[];
  feed: DrawGuessFeedEntry[];
  turnSeconds: number;
  secondsRemaining: number;
  winnerUid: string | null;
  moveCount: number;
}

export type DrawGuessMove =
  | { type: 'pick_word'; playerUid: string; word: string }
  | { type: 'submit_guess'; playerUid: string; text: string }
  | { type: 'add_stroke'; playerUid: string; stroke: DrawGuessStroke }
  | { type: 'undo_stroke'; playerUid: string }
  | { type: 'clear_canvas'; playerUid: string }
  | { type: 'tick_timer'; playerUid: string; secondsRemaining: number }
  | { type: 'advance_turn'; playerUid: string };
