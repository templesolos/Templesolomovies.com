export type WhotCallableShape = 'circle' | 'triangle' | 'cross' | 'square' | 'star';
export type WhotShape = WhotCallableShape | 'whot';

export interface WhotCard {
  id: string;
  shape: WhotShape;
  number: number;
}

export type WhotCardEffect =
  | 'none'
  | 'hold_on'
  | 'pick_two'
  | 'pick_three'
  | 'suspension'
  | 'general_market'
  | 'whot_wild';

export type WhotPresetId = 'classic' | 'casual' | 'custom';
export type WhotWinCondition = 'first_empty' | 'lowest_points';

export const WHOT_CARD_NUMBERS: number[] = [1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14, 20];

export const DEFAULT_WHOT_CARD_EFFECTS: Record<number, WhotCardEffect> = {
  1: 'hold_on',
  2: 'pick_two',
  3: 'none',
  4: 'none',
  5: 'pick_three',
  7: 'none',
  8: 'suspension',
  10: 'none',
  11: 'none',
  12: 'none',
  13: 'none',
  14: 'general_market',
  20: 'whot_wild',
};

export const DEFAULT_WHOT_CARD_VALUES: Record<number, number> = {
  1: 1,
  2: 2,
  3: 3,
  4: 4,
  5: 5,
  7: 7,
  8: 8,
  10: 10,
  11: 11,
  12: 12,
  13: 13,
  14: 14,
  20: 20,
};

export const DEFAULT_WHOT_IMPORTANT_CARDS: number[] = [1, 2, 5, 8, 14, 20];

export interface WhotHouseRules {
  holdOn: boolean; // Hold On (play again)
  pickTwo: boolean; // Pick Two
  pickThree: boolean; // Pick Three
  suspension: boolean; // Suspension (next player skipped)
  generalMarket: boolean; // General Market (everyone else picks 1)
  whotWild: boolean; // Whot wild (call any shape)
  allowStackingDefense: boolean; // Defend/stack Pick 2 & Pick 3
  lastCardPenalty: boolean; // Last card call required + penalty if forgotten
  preset?: WhotPresetId;
  cardEffects?: Record<number, WhotCardEffect>;
  cardValues?: Record<number, number>;
  importantCards?: number[];
  startingHandSize?: number; // 4..8
  extraWhotCards?: boolean; // true = 54 cards (5 Whot 20s), false = 50 cards (1 Whot 20)
  lastCardPenaltyCount?: number; // 1..3
  winCondition?: WhotWinCondition; // 'first_empty' | 'lowest_points'
  totalRounds?: number; // used when winCondition === 'lowest_points'
}

export const DEFAULT_WHOT_HOUSE_RULES: WhotHouseRules = {
  holdOn: true,
  pickTwo: true,
  pickThree: true,
  suspension: true,
  generalMarket: true,
  whotWild: true,
  allowStackingDefense: true,
  lastCardPenalty: true,
  preset: 'classic',
  cardEffects: { ...DEFAULT_WHOT_CARD_EFFECTS },
  cardValues: { ...DEFAULT_WHOT_CARD_VALUES },
  importantCards: [...DEFAULT_WHOT_IMPORTANT_CARDS],
  startingHandSize: 5,
  extraWhotCards: true,
  lastCardPenaltyCount: 2,
  winCondition: 'first_empty',
  totalRounds: 3,
};

export type WhotPlayMode = 'bots' | 'online' | 'p2p';
export type WhotBotDifficulty = 'easy' | 'normal' | 'hard' | 'casual' | 'sharp';

export interface WhotPendingPenalty {
  type: 'pick2' | 'pick3';
  count: number;
}

export interface WhotLastAction {
  id: string;
  actorUid: string;
  actorName: string;
  kind:
    | 'deal'
    | 'play'
    | 'draw'
    | 'penalty_draw'
    | 'general_market'
    | 'last_card'
    | 'forgot_last_card'
    | 'reshuffle'
    | 'skip_disconnected'
    | 'win';
  card?: WhotCard | null;
  calledShape?: WhotCallableShape | null;
  summary: string;
  timestampMs: number;
}

export interface WhotPublicPlayer {
  uid: string;
  name: string;
  seatIndex: number;
  isBot: boolean;
  cardCount: number;
  saidLastCard: boolean;
  forgotLastCard: boolean;
  connected: boolean;
  disconnectedAtMs: number | null;
  reconnectDeadlineAtMs: number | null;
  skippedByDisconnect: boolean;
  sessionWins: number;
  handPoints: number;
  cumulativePoints?: number;
}

export interface WhotScoreboardEntry {
  uid: string;
  name: string;
  isWinner: boolean;
  cardsLeft: number;
  handPoints: number;
  sessionWins: number;
  cumulativePoints?: number;
}

export interface WhotPublicState {
  matchId: string;
  seq: number;
  roundNumber: number;
  phase: 'playing' | 'finished';
  rules: WhotHouseRules;
  players: WhotPublicPlayer[];
  topCard: WhotCard;
  playedCount: number;
  marketCount: number;
  currentTurnUid: string;
  calledShape: WhotCallableShape | null;
  pendingPenalty: WhotPendingPenalty | null;
  winnerUid: string | null;
  winnerName: string | null;
  roundWinnerUid?: string | null;
  roundWinnerName?: string | null;
  isSeriesComplete?: boolean;
  scoreboard: WhotScoreboardEntry[];
  lastAction: WhotLastAction;
}

export interface WhotAuthoritativeState {
  matchId: string;
  seq: number;
  roundNumber: number;
  phase: 'playing' | 'finished';
  rules: WhotHouseRules;
  players: WhotPublicPlayer[];
  hands: Record<string, WhotCard[]>;
  market: WhotCard[];
  playedPile: WhotCard[];
  currentTurnUid: string;
  calledShape: WhotCallableShape | null;
  pendingPenalty: WhotPendingPenalty | null;
  winnerUid: string | null;
  winnerName: string | null;
  roundWinnerUid?: string | null;
  roundWinnerName?: string | null;
  isSeriesComplete?: boolean;
  scoreboard: WhotScoreboardEntry[];
  lastAction: WhotLastAction;
}

export type WhotWireMessage =
  | {
      msgId: string;
      type: 'whot_public_state';
      state: WhotPublicState;
    }
  | {
      msgId: string;
      type: 'whot_private_hand';
      targetUid: string;
      matchId: string;
      seq: number;
      hand: WhotCard[];
    }
  | {
      msgId: string;
      type: 'whot_action_play';
      senderUid: string;
      cardId: string;
      chosenShape?: WhotCallableShape;
      declaredLastCard?: boolean;
    }
  | {
      msgId: string;
      type: 'whot_action_draw';
      senderUid: string;
    }
  | {
      msgId: string;
      type: 'whot_action_last_card';
      senderUid: string;
    }
  | {
      msgId: string;
      type: 'whot_action_catch';
      senderUid: string;
      targetUid: string;
    }
  | {
      msgId: string;
      type: 'whot_action_rejoin';
      senderUid: string;
      senderName: string;
    }
  | {
      msgId: string;
      type: 'whot_error';
      targetUid: string;
      message: string;
    }
  | {
      msgId: string;
      type: 'whot_ping';
      senderUid: string;
      ts: number;
    }
  | {
      msgId: string;
      type: 'whot_assign_seat';
      seatUid: string;
    }
  | {
      msgId: string;
      type: 'whot_leave';
      senderUid: string;
    };
