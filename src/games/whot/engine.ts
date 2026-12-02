import {
  DEFAULT_WHOT_CARD_EFFECTS,
  DEFAULT_WHOT_IMPORTANT_CARDS,
  type WhotAuthoritativeState,
  type WhotBotDifficulty,
  type WhotCallableShape,
  type WhotCard,
  type WhotCardEffect,
  type WhotHouseRules,
  type WhotLastAction,
  type WhotPendingPenalty,
  type WhotPublicPlayer,
  type WhotPublicState,
  type WhotScoreboardEntry,
} from './types';

export const WHOT_CALLABLE_SHAPES: WhotCallableShape[] = [
  'circle',
  'triangle',
  'cross',
  'square',
  'star',
];

export const WHOT_SHAPE_LABELS: Record<WhotCallableShape | 'whot', string> = {
  circle: 'Circle',
  triangle: 'Triangle',
  cross: 'Cross',
  square: 'Square',
  star: 'Star',
  whot: 'Whot',
};

export const WHOT_EFFECT_LABELS: Record<WhotCardEffect, string> = {
  none: 'Normal Card',
  hold_on: 'Hold On (Play Again)',
  pick_two: 'Pick Two',
  pick_three: 'Pick Three',
  suspension: 'Suspension (Skip)',
  general_market: 'General Market',
  whot_wild: 'Whot (Choose Shape)',
};

const DECK_SPEC: Array<{ shape: WhotCallableShape; numbers: number[] }> = [
  { shape: 'circle', numbers: [1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14] },
  { shape: 'triangle', numbers: [1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14] },
  { shape: 'cross', numbers: [1, 2, 3, 5, 7, 10, 11, 13, 14] },
  { shape: 'square', numbers: [1, 2, 3, 5, 7, 10, 11, 13, 14] },
  { shape: 'star', numbers: [1, 2, 3, 4, 5, 7, 8] },
];

export function getEffectiveCardEffect(
  cardNumber: number,
  rules: WhotHouseRules
): WhotCardEffect {
  const mapped: WhotCardEffect =
    rules.cardEffects?.[cardNumber] ??
    (rules.cardEffects as unknown as Record<string, WhotCardEffect> | undefined)?.[
      String(cardNumber)
    ] ??
    DEFAULT_WHOT_CARD_EFFECTS[cardNumber] ??
    'none';

  switch (mapped) {
    case 'hold_on':
      return rules.holdOn ? 'hold_on' : 'none';
    case 'pick_two':
      return rules.pickTwo ? 'pick_two' : 'none';
    case 'pick_three':
      return rules.pickThree ? 'pick_three' : 'none';
    case 'suspension':
      return rules.suspension ? 'suspension' : 'none';
    case 'general_market':
      return rules.generalMarket ? 'general_market' : 'none';
    case 'whot_wild':
      return rules.whotWild ? 'whot_wild' : 'none';
    default:
      return 'none';
  }
}

export function isImportantWhotCard(
  cardNumber: number,
  rules: WhotHouseRules
): boolean {
  const list = rules.importantCards ?? DEFAULT_WHOT_IMPORTANT_CARDS;
  return list.includes(cardNumber);
}

export function createWhotDeck(extraWhotCards = true): WhotCard[] {
  const cards: WhotCard[] = [];
  for (const group of DECK_SPEC) {
    for (const num of group.numbers) {
      cards.push({
        id: `${group.shape}-${num}`,
        shape: group.shape,
        number: num,
      });
    }
  }
  // 5 Whot (20) wild cards (54-card deck) OR 1 Whot (20) card (50-card deck without extras)
  const whotCount = extraWhotCards ? 5 : 1;
  for (let i = 1; i <= whotCount; i += 1) {
    cards.push({
      id: `whot-20-${i}`,
      shape: 'whot',
      number: 20,
    });
  }
  return cards;
}

export function shuffleWhotCards(cards: WhotCard[]): WhotCard[] {
  const copy = [...cards];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function computeWhotHandPoints(
  hand: WhotCard[],
  rules?: WhotHouseRules
): number {
  let total = 0;
  const valuesMap = rules?.cardValues;
  for (const c of hand) {
    if (valuesMap) {
      const configured =
        valuesMap[c.number] ??
        (valuesMap as unknown as Record<string, number>)[String(c.number)];
      total += typeof configured === 'number' && Number.isFinite(configured) ? configured : c.number;
    } else if (c.shape === 'star') {
      total += c.number * 2;
    } else {
      total += c.number;
    }
  }
  return total;
}

export function isWhotCardPlayable(
  card: WhotCard,
  topCard: WhotCard,
  calledShape: WhotCallableShape | null,
  pendingPenalty: WhotPendingPenalty | null,
  rules: WhotHouseRules
): boolean {
  const effect = getEffectiveCardEffect(card.number, rules);

  if (pendingPenalty && pendingPenalty.count > 0) {
    if (!rules.allowStackingDefense) return false;
    if (pendingPenalty.type === 'pick2') {
      return effect === 'pick_two';
    }
    if (pendingPenalty.type === 'pick3') {
      return effect === 'pick_three';
    }
    return false;
  }

  if (effect === 'whot_wild') {
    return true;
  }

  if (calledShape) {
    return card.shape === calledShape;
  }

  return card.shape === topCard.shape || card.number === topCard.number;
}

export function getPlayableWhotCards(
  hand: WhotCard[],
  topCard: WhotCard,
  calledShape: WhotCallableShape | null,
  pendingPenalty: WhotPendingPenalty | null,
  rules: WhotHouseRules
): WhotCard[] {
  return hand.filter((card) =>
    isWhotCardPlayable(card, topCard, calledShape, pendingPenalty, rules)
  );
}

function makeActionId(): string {
  return `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function getActiveEligiblePlayers(players: WhotPublicPlayer[]): WhotPublicPlayer[] {
  const active = players.filter((p) => !p.skippedByDisconnect);
  return active.length > 0 ? active : players;
}

export function getNextPlayerUid(
  players: WhotPublicPlayer[],
  fromUid: string,
  steps = 1
): string {
  if (players.length === 0) return fromUid;
  const eligible = getActiveEligiblePlayers(players);
  if (eligible.length === 1) return eligible[0].uid;

  const fromIdxAll = players.findIndex((p) => p.uid === fromUid);
  let cursor = fromIdxAll >= 0 ? fromIdxAll : 0;
  let moved = 0;
  let guard = 0;

  while (moved < steps && guard < players.length * 4) {
    cursor = (cursor + 1) % players.length;
    guard += 1;
    if (!players[cursor].skippedByDisconnect) {
      moved += 1;
    }
  }
  return players[cursor].uid;
}

function syncPlayersTelemetry(
  players: WhotPublicPlayer[],
  hands: Record<string, WhotCard[]>,
  rules?: WhotHouseRules
): WhotPublicPlayer[] {
  return players.map((p) => {
    const h = hands[p.uid] || [];
    return {
      ...p,
      cardCount: h.length,
      handPoints: computeWhotHandPoints(h, rules),
    };
  });
}

function buildScoreboard(
  players: WhotPublicPlayer[],
  hands: Record<string, WhotCard[]>,
  winnerUid: string | null,
  rules?: WhotHouseRules
): WhotScoreboardEntry[] {
  const isLowestPts = rules?.winCondition === 'lowest_points';
  return players
    .map((p) => {
      const hand = hands[p.uid] || [];
      return {
        uid: p.uid,
        name: p.name,
        isWinner: p.uid === winnerUid,
        cardsLeft: hand.length,
        handPoints: computeWhotHandPoints(hand, rules),
        sessionWins: p.sessionWins,
        cumulativePoints: p.cumulativePoints ?? 0,
      };
    })
    .sort((a, b) => {
      if (a.isWinner && !b.isWinner) return -1;
      if (!a.isWinner && b.isWinner) return 1;
      if (isLowestPts && (a.cumulativePoints ?? 0) !== (b.cumulativePoints ?? 0)) {
        return (a.cumulativePoints ?? 0) - (b.cumulativePoints ?? 0);
      }
      if (a.cardsLeft !== b.cardsLeft) return a.cardsLeft - b.cardsLeft;
      return a.handPoints - b.handPoints;
    });
}

function drawCardsFromMarket(
  market: WhotCard[],
  playedPile: WhotCard[],
  count: number
): { drawn: WhotCard[]; nextMarket: WhotCard[]; nextPlayedPile: WhotCard[]; reshuffled: boolean } {
  let curMarket = [...market];
  let curPlayed = [...playedPile];
  const drawn: WhotCard[] = [];
  let reshuffled = false;

  for (let i = 0; i < count; i += 1) {
    if (curMarket.length === 0) {
      if (curPlayed.length > 1) {
        const top = curPlayed[curPlayed.length - 1];
        const recycled = curPlayed.slice(0, -1);
        curMarket = shuffleWhotCards(recycled);
        curPlayed = [top];
        reshuffled = true;
      } else {
        break;
      }
    }
    const card = curMarket.shift();
    if (card) drawn.push(card);
  }

  return {
    drawn,
    nextMarket: curMarket,
    nextPlayedPile: curPlayed,
    reshuffled,
  };
}

export function extractPublicWhotState(authState: WhotAuthoritativeState): WhotPublicState {
  const topCard = authState.playedPile[authState.playedPile.length - 1] || {
    id: 'circle-1',
    shape: 'circle',
    number: 1,
  };
  return {
    matchId: authState.matchId,
    seq: authState.seq,
    roundNumber: authState.roundNumber,
    phase: authState.phase,
    rules: { ...authState.rules },
    players: authState.players.map((p) => ({ ...p })),
    topCard,
    playedCount: authState.playedPile.length,
    marketCount: authState.market.length,
    currentTurnUid: authState.currentTurnUid,
    calledShape: authState.calledShape,
    pendingPenalty: authState.pendingPenalty ? { ...authState.pendingPenalty } : null,
    winnerUid: authState.winnerUid,
    winnerName: authState.winnerName,
    roundWinnerUid: authState.roundWinnerUid ?? null,
    roundWinnerName: authState.roundWinnerName ?? null,
    isSeriesComplete: authState.isSeriesComplete ?? authState.phase === 'finished',
    scoreboard: authState.scoreboard.map((s) => ({ ...s })),
    lastAction: { ...authState.lastAction },
  };
}

export function createInitialWhotMatch(params: {
  players: Array<{
    uid: string;
    name: string;
    isBot: boolean;
    sessionWins?: number;
    cumulativePoints?: number;
  }>;
  rules: WhotHouseRules;
  roundNumber?: number;
}): WhotAuthoritativeState {
  const extraWhot = params.rules.extraWhotCards ?? true;
  const handSize = Math.max(4, Math.min(8, Math.round(params.rules.startingHandSize ?? 5)));
  const deck = shuffleWhotCards(createWhotDeck(extraWhot));
  const hands: Record<string, WhotCard[]> = {};

  const roster: WhotPublicPlayer[] = params.players.slice(0, 4).map((p, idx) => ({
    uid: p.uid,
    name: p.name,
    seatIndex: idx,
    isBot: p.isBot,
    cardCount: handSize,
    saidLastCard: false,
    forgotLastCard: false,
    connected: true,
    disconnectedAtMs: null,
    reconnectDeadlineAtMs: null,
    skippedByDisconnect: false,
    sessionWins: p.sessionWins ?? 0,
    handPoints: 0,
    cumulativePoints: p.cumulativePoints ?? 0,
  }));

  for (const player of roster) {
    hands[player.uid] = [];
  }

  // Deal `handSize` cards round-robin to each player
  for (let round = 0; round < handSize; round += 1) {
    for (const player of roster) {
      const card = deck.shift();
      if (card) hands[player.uid].push(card);
    }
  }

  // Pick a clean non-special card to start the played pile
  let startIdx = deck.findIndex(
    (c) => c.number !== 20 && getEffectiveCardEffect(c.number, params.rules) === 'none'
  );
  if (startIdx < 0) startIdx = deck.findIndex((c) => c.number !== 20);
  if (startIdx < 0) startIdx = 0;
  const [starterCard] = deck.splice(startIdx, 1);
  const playedPile = [starterCard];

  const syncedPlayers = syncPlayersTelemetry(roster, hands, params.rules);
  const matchId = `whot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const lastAction: WhotLastAction = {
    id: makeActionId(),
    actorUid: syncedPlayers[0]?.uid || '',
    actorName: syncedPlayers[0]?.name || 'Host',
    kind: 'deal',
    card: starterCard,
    summary: `Dealt ${handSize} cards each · ${WHOT_SHAPE_LABELS[starterCard.shape]} ${starterCard.number} starts!`,
    timestampMs: Date.now(),
  };

  return {
    matchId,
    seq: 1,
    roundNumber: params.roundNumber ?? 1,
    phase: 'playing',
    rules: { ...params.rules },
    players: syncedPlayers,
    hands,
    market: deck,
    playedPile,
    currentTurnUid: syncedPlayers[0]?.uid || '',
    calledShape: null,
    pendingPenalty: null,
    winnerUid: null,
    winnerName: null,
    roundWinnerUid: null,
    roundWinnerName: null,
    isSeriesComplete: false,
    scoreboard: buildScoreboard(syncedPlayers, hands, null, params.rules),
    lastAction,
  };
}

export function validateAndApplyCallLastCard(
  state: WhotAuthoritativeState,
  actorUid: string
): { state: WhotAuthoritativeState; error?: string } {
  if (state.phase !== 'playing') {
    return { state, error: 'Match has already finished.' };
  }
  const hand = state.hands[actorUid];
  if (!hand) return { state, error: 'Player not found in match.' };
  if (hand.length > 2 || hand.length === 0) {
    return { state, error: 'You can only call Last Card when holding 1 or 2 cards.' };
  }

  const nextPlayers = state.players.map((p) =>
    p.uid === actorUid ? { ...p, saidLastCard: true, forgotLastCard: false } : p
  );
  const actor = nextPlayers.find((p) => p.uid === actorUid);

  return {
    state: {
      ...state,
      seq: state.seq + 1,
      players: nextPlayers,
      lastAction: {
        id: makeActionId(),
        actorUid,
        actorName: actor?.name || 'Player',
        kind: 'last_card',
        summary: `${actor?.name || 'Player'} called "LAST CARD!"`,
        timestampMs: Date.now(),
      },
    },
  };
}

export function validateAndApplyCatchForgotLastCard(
  state: WhotAuthoritativeState,
  challengerUid: string,
  targetUid: string
): { state: WhotAuthoritativeState; error?: string } {
  if (state.phase !== 'playing') {
    return { state, error: 'Match has already finished.' };
  }
  if (!state.rules.lastCardPenalty) {
    return { state, error: 'Last Card penalty is turned off in House Rules.' };
  }
  const targetPlayer = state.players.find((p) => p.uid === targetUid);
  const targetHand = state.hands[targetUid] || [];
  if (!targetPlayer || targetHand.length !== 1 || !targetPlayer.forgotLastCard) {
    return { state, error: 'This player already called Last Card or has more than 1 card.' };
  }

  const penaltyCards = Math.max(1, Math.min(3, Math.round(state.rules.lastCardPenaltyCount ?? 2)));
  const { drawn, nextMarket, nextPlayedPile } = drawCardsFromMarket(
    state.market,
    state.playedPile,
    penaltyCards
  );
  const nextHands: Record<string, WhotCard[]> = {
    ...state.hands,
    [targetUid]: [...targetHand, ...drawn],
  };

  const nextPlayers = syncPlayersTelemetry(
    state.players.map((p) =>
      p.uid === targetUid ? { ...p, saidLastCard: false, forgotLastCard: false } : p
    ),
    nextHands,
    state.rules
  );
  const challenger = nextPlayers.find((p) => p.uid === challengerUid);

  return {
    state: {
      ...state,
      seq: state.seq + 1,
      players: nextPlayers,
      hands: nextHands,
      market: nextMarket,
      playedPile: nextPlayedPile,
      scoreboard: buildScoreboard(nextPlayers, nextHands, null, state.rules),
      lastAction: {
        id: makeActionId(),
        actorUid: challengerUid,
        actorName: challenger?.name || 'Player',
        kind: 'forgot_last_card',
        summary: `${challenger?.name || 'Opponent'} caught ${targetPlayer.name} forgetting Last Card! +${drawn.length} cards.`,
        timestampMs: Date.now(),
      },
    },
  };
}

export function validateAndApplyPlayCard(
  state: WhotAuthoritativeState,
  actorUid: string,
  cardId: string,
  chosenShape?: WhotCallableShape,
  declaredLastCard?: boolean
): { state: WhotAuthoritativeState; error?: string } {
  if (state.phase !== 'playing') {
    return { state, error: 'Match has already finished.' };
  }
  if (state.currentTurnUid !== actorUid) {
    return { state, error: 'It is not your turn right now.' };
  }

  const hand = state.hands[actorUid];
  const actor = state.players.find((p) => p.uid === actorUid);
  if (!hand || !actor) {
    return { state, error: 'Player hand not found.' };
  }

  const cardIdx = hand.findIndex((c) => c.id === cardId);
  if (cardIdx < 0) {
    return { state, error: 'Selected card is no longer in your hand.' };
  }

  const card = hand[cardIdx];
  const topCard = state.playedPile[state.playedPile.length - 1];
  if (
    !isWhotCardPlayable(card, topCard, state.calledShape, state.pendingPenalty, state.rules)
  ) {
    return {
      state,
      error: state.pendingPenalty
        ? `Pick ${state.pendingPenalty.count} cards or defend with a matching card.`
        : state.calledShape
          ? `Play a ${WHOT_SHAPE_LABELS[state.calledShape]} or a Whot wild card.`
          : `Card must match ${WHOT_SHAPE_LABELS[topCard.shape]} or ${topCard.number}.`,
    };
  }

  const cardEffect = getEffectiveCardEffect(card.number, state.rules);

  if (cardEffect === 'whot_wild' && hand.length > 1) {
    if (!chosenShape || !WHOT_CALLABLE_SHAPES.includes(chosenShape)) {
      return { state, error: 'Choose a shape when playing a Whot wild card.' };
    }
  }

  // If playing final card (hand.length === 1) while holding an uncalled Last Card penalty flag
  if (
    hand.length === 1 &&
    state.rules.lastCardPenalty &&
    actor.forgotLastCard &&
    !declaredLastCard &&
    !actor.saidLastCard
  ) {
    const penaltyCards = Math.max(
      1,
      Math.min(3, Math.round(state.rules.lastCardPenaltyCount ?? 2))
    );
    const { drawn, nextMarket, nextPlayedPile } = drawCardsFromMarket(
      state.market,
      state.playedPile,
      penaltyCards
    );
    const penalizedHands = {
      ...state.hands,
      [actorUid]: [...hand, ...drawn],
    };
    const penalizedPlayers = syncPlayersTelemetry(
      state.players.map((p) =>
        p.uid === actorUid ? { ...p, saidLastCard: false, forgotLastCard: false } : p
      ),
      penalizedHands,
      state.rules
    );
    return {
      state: {
        ...state,
        seq: state.seq + 1,
        players: penalizedPlayers,
        hands: penalizedHands,
        market: nextMarket,
        playedPile: nextPlayedPile,
        currentTurnUid: getNextPlayerUid(penalizedPlayers, actorUid, 1),
        scoreboard: buildScoreboard(penalizedPlayers, penalizedHands, null, state.rules),
        lastAction: {
          id: makeActionId(),
          actorUid,
          actorName: actor.name,
          kind: 'forgot_last_card',
          summary: `${actor.name} forgot to call "Last Card"! Picked ${drawn.length} penalty card${drawn.length === 1 ? '' : 's'}.`,
          timestampMs: Date.now(),
        },
      },
    };
  }

  const remainingHand = hand.filter((c) => c.id !== cardId);
  let nextMarket = [...state.market];
  let nextPlayedPile = [...state.playedPile, card];
  let nextHands: Record<string, WhotCard[]> = {
    ...state.hands,
    [actorUid]: remainingHand,
  };

  // Track Last Card status when dropping from 2 -> 1
  let nextPlayers = state.players.map((p) => {
    if (p.uid !== actorUid) return p;
    if (remainingHand.length === 1) {
      const called = Boolean(declaredLastCard || p.saidLastCard);
      return {
        ...p,
        saidLastCard: called,
        forgotLastCard: state.rules.lastCardPenalty ? !called : false,
      };
    }
    return {
      ...p,
      saidLastCard: false,
      forgotLastCard: false,
    };
  });

  // Check immediate win (Check Up!)
  if (remainingHand.length === 0) {
    const winCondition = state.rules.winCondition ?? 'first_empty';
    const totalRounds = Math.max(2, Math.min(10, Math.round(state.rules.totalRounds ?? 3)));

    const withTelemetry = syncPlayersTelemetry(nextPlayers, nextHands, state.rules).map((p) => ({
      ...p,
      cumulativePoints: (p.cumulativePoints ?? 0) + p.handPoints,
    }));

    if (winCondition === 'lowest_points') {
      const seriesDone = state.roundNumber >= totalRounds;
      let winnerUid = actorUid;
      let winnerName = actor.name;

      if (seriesDone) {
        const sortedByTotal = [...withTelemetry].sort((a, b) => {
          const diff = (a.cumulativePoints ?? 0) - (b.cumulativePoints ?? 0);
          if (diff !== 0) return diff;
          if (a.uid === actorUid) return -1;
          if (b.uid === actorUid) return 1;
          return a.handPoints - b.handPoints;
        });
        winnerUid = sortedByTotal[0]?.uid || actorUid;
        winnerName = sortedByTotal[0]?.name || actor.name;
      }

      const finalPlayers = seriesDone
        ? withTelemetry.map((p) =>
            p.uid === winnerUid ? { ...p, sessionWins: p.sessionWins + 1 } : p
          )
        : withTelemetry;

      return {
        state: {
          ...state,
          seq: state.seq + 1,
          phase: 'finished',
          players: finalPlayers,
          hands: nextHands,
          market: nextMarket,
          playedPile: nextPlayedPile,
          calledShape: null,
          pendingPenalty: null,
          winnerUid,
          winnerName,
          roundWinnerUid: actorUid,
          roundWinnerName: actor.name,
          isSeriesComplete: seriesDone,
          scoreboard: buildScoreboard(finalPlayers, nextHands, winnerUid, state.rules),
          lastAction: {
            id: makeActionId(),
            actorUid,
            actorName: actor.name,
            kind: 'win',
            card,
            summary: seriesDone
              ? `SERIES COMPLETE (${totalRounds} rounds)! ${winnerName} wins with lowest total points!`
              : `Round ${state.roundNumber}/${totalRounds} CHECK UP! ${actor.name} empties hand!`,
            timestampMs: Date.now(),
          },
        },
      };
    }

    nextPlayers = withTelemetry.map((p) =>
      p.uid === actorUid ? { ...p, sessionWins: p.sessionWins + 1 } : p
    );
    return {
      state: {
        ...state,
        seq: state.seq + 1,
        phase: 'finished',
        players: nextPlayers,
        hands: nextHands,
        market: nextMarket,
        playedPile: nextPlayedPile,
        calledShape: null,
        pendingPenalty: null,
        winnerUid: actorUid,
        winnerName: actor.name,
        roundWinnerUid: actorUid,
        roundWinnerName: actor.name,
        isSeriesComplete: true,
        scoreboard: buildScoreboard(nextPlayers, nextHands, actorUid, state.rules),
        lastAction: {
          id: makeActionId(),
          actorUid,
          actorName: actor.name,
          kind: 'win',
          card,
          summary: `CHECK UP! ${actor.name} wins with ${WHOT_SHAPE_LABELS[card.shape]} ${card.number}!`,
          timestampMs: Date.now(),
        },
      },
    };
  }

  let nextCalledShape: WhotCallableShape | null = null;
  let nextPenalty: WhotPendingPenalty | null = null;
  let nextTurnUid = getNextPlayerUid(nextPlayers, actorUid, 1);
  let summary = `${actor.name} played ${WHOT_SHAPE_LABELS[card.shape]} ${card.number}`;
  let actionKind: WhotLastAction['kind'] = 'play';

  if (cardEffect === 'hold_on') {
    nextTurnUid = actorUid;
    summary = `${actor.name} played Hold On (${card.number}) — plays again!`;
  } else if (cardEffect === 'pick_two') {
    const prevCount = state.pendingPenalty?.type === 'pick2' ? state.pendingPenalty.count : 0;
    nextPenalty = { type: 'pick2', count: prevCount + 2 };
    summary =
      prevCount > 0
        ? `${actor.name} stacked Pick Two! Next player faces Pick ${nextPenalty.count}!`
        : `${actor.name} played Pick Two (${card.number})!`;
  } else if (cardEffect === 'pick_three') {
    const prevCount = state.pendingPenalty?.type === 'pick3' ? state.pendingPenalty.count : 0;
    nextPenalty = { type: 'pick3', count: prevCount + 3 };
    summary =
      prevCount > 0
        ? `${actor.name} stacked Pick Three! Next player faces Pick ${nextPenalty.count}!`
        : `${actor.name} played Pick Three (${card.number})!`;
  } else if (cardEffect === 'suspension') {
    const skippedUid = getNextPlayerUid(nextPlayers, actorUid, 1);
    const skippedPlayer = nextPlayers.find((p) => p.uid === skippedUid);
    nextTurnUid = getNextPlayerUid(nextPlayers, actorUid, 2);
    summary = `${actor.name} played Suspension (${card.number}) — ${skippedPlayer?.name || 'next player'} skipped!`;
  } else if (cardEffect === 'general_market') {
    actionKind = 'general_market';
    const updatedHands = { ...nextHands };
    for (const p of nextPlayers) {
      if (p.uid === actorUid || p.skippedByDisconnect) continue;
      const drawRes = drawCardsFromMarket(nextMarket, nextPlayedPile, 1);
      nextMarket = drawRes.nextMarket;
      nextPlayedPile = drawRes.nextPlayedPile;
      updatedHands[p.uid] = [...(updatedHands[p.uid] || []), ...drawRes.drawn];
      p.saidLastCard = false;
      p.forgotLastCard = false;
    }
    nextHands = updatedHands;
    summary = `${actor.name} called General Market (${card.number}) — everyone else picks 1!`;
  } else if (cardEffect === 'whot_wild' && chosenShape) {
    nextCalledShape = chosenShape;
    summary = `${actor.name} played Whot (${card.number}) and called ${WHOT_SHAPE_LABELS[chosenShape]}!`;
  }

  if (remainingHand.length === 1 && (declaredLastCard || actor.saidLastCard)) {
    summary += ' · LAST CARD!';
  }

  nextPlayers = syncPlayersTelemetry(nextPlayers, nextHands, state.rules);

  return {
    state: {
      ...state,
      seq: state.seq + 1,
      players: nextPlayers,
      hands: nextHands,
      market: nextMarket,
      playedPile: nextPlayedPile,
      currentTurnUid: nextTurnUid,
      calledShape: nextCalledShape,
      pendingPenalty: nextPenalty,
      scoreboard: buildScoreboard(nextPlayers, nextHands, null, state.rules),
      lastAction: {
        id: makeActionId(),
        actorUid,
        actorName: actor.name,
        kind: actionKind,
        card,
        calledShape: nextCalledShape,
        summary,
        timestampMs: Date.now(),
      },
    },
  };
}

export function validateAndApplyDraw(
  state: WhotAuthoritativeState,
  actorUid: string
): { state: WhotAuthoritativeState; error?: string } {
  if (state.phase !== 'playing') {
    return { state, error: 'Match has already finished.' };
  }
  if (state.currentTurnUid !== actorUid) {
    return { state, error: 'It is not your turn right now.' };
  }

  const hand = state.hands[actorUid];
  const actor = state.players.find((p) => p.uid === actorUid);
  if (!hand || !actor) {
    return { state, error: 'Player hand not found.' };
  }

  const penaltyCount = state.pendingPenalty?.count || 0;
  const pickAmount = penaltyCount > 0 ? penaltyCount : 1;

  const { drawn, nextMarket, nextPlayedPile, reshuffled } = drawCardsFromMarket(
    state.market,
    state.playedPile,
    pickAmount
  );

  const nextHands: Record<string, WhotCard[]> = {
    ...state.hands,
    [actorUid]: [...hand, ...drawn],
  };

  const nextPlayers = syncPlayersTelemetry(
    state.players.map((p) =>
      p.uid === actorUid ? { ...p, saidLastCard: false, forgotLastCard: false } : p
    ),
    nextHands,
    state.rules
  );

  const nextTurnUid = getNextPlayerUid(nextPlayers, actorUid, 1);

  let summary = '';
  if (drawn.length === 0) {
    summary = `${actor.name} tried to draw, but no cards remain in market — turn passed.`;
  } else if (penaltyCount > 0) {
    summary = `${actor.name} picked ${drawn.length} penalty card${drawn.length === 1 ? '' : 's'}!`;
  } else {
    summary = `${actor.name} picked 1 card from the market${reshuffled ? ' (pile reshuffled)' : ''}.`;
  }

  return {
    state: {
      ...state,
      seq: state.seq + 1,
      players: nextPlayers,
      hands: nextHands,
      market: nextMarket,
      playedPile: nextPlayedPile,
      currentTurnUid: nextTurnUid,
      pendingPenalty: null,
      scoreboard: buildScoreboard(nextPlayers, nextHands, null, state.rules),
      lastAction: {
        id: makeActionId(),
        actorUid,
        actorName: actor.name,
        kind: reshuffled ? 'reshuffle' : penaltyCount > 0 ? 'penalty_draw' : 'draw',
        summary,
        timestampMs: Date.now(),
      },
    },
  };
}

export function chooseBotWhotAction(
  hand: WhotCard[],
  state: WhotPublicState,
  difficulty: WhotBotDifficulty
):
  | { type: 'play'; card: WhotCard; chosenShape?: WhotCallableShape; declaredLastCard: boolean }
  | { type: 'draw' } {
  const playable = getPlayableWhotCards(
    hand,
    state.topCard,
    state.calledShape,
    state.pendingPenalty,
    state.rules
  );

  if (playable.length === 0) {
    return { type: 'draw' };
  }

  const pickBestShapeForHand = (excludeCardId: string): WhotCallableShape => {
    const counts: Record<WhotCallableShape, number> = {
      circle: 0,
      triangle: 0,
      cross: 0,
      square: 0,
      star: 0,
    };
    for (const c of hand) {
      if (c.id === excludeCardId || c.shape === 'whot') continue;
      counts[c.shape] += 1;
    }
    let bestShape: WhotCallableShape = 'circle';
    let bestCount = -1;
    for (const shape of WHOT_CALLABLE_SHAPES) {
      if (counts[shape] > bestCount) {
        bestCount = counts[shape];
        bestShape = shape;
      }
    }
    return bestShape;
  };

  const tier: 'easy' | 'normal' | 'hard' =
    difficulty === 'casual' || difficulty === 'easy'
      ? 'easy'
      : difficulty === 'normal'
        ? 'normal'
        : 'hard';

  let chosen = playable[0];
  if (tier === 'hard' || tier === 'normal') {
    const scored = [...playable].sort((a, b) => {
      const scoreCard = (c: WhotCard): number => {
        const eff = getEffectiveCardEffect(c.number, state.rules);
        if (eff === 'whot_wild') return -20; // save wild until needed
        if (eff === 'pick_three' || eff === 'pick_two' || eff === 'general_market') {
          return tier === 'hard' ? 45 + c.number : 28 + c.number;
        }
        if (eff === 'hold_on' || eff === 'suspension') {
          return tier === 'hard' ? 32 : 20;
        }
        return computeWhotHandPoints([c], state.rules);
      };
      return scoreCard(b) - scoreCard(a);
    });
    chosen = scored[0];
  } else {
    const nonWild = playable.find(
      (c) => getEffectiveCardEffect(c.number, state.rules) !== 'whot_wild'
    );
    chosen = nonWild || playable[0];
  }

  const chosenEffect = getEffectiveCardEffect(chosen.number, state.rules);

  // Bots occasionally forget Last Card on Easy (25%) or Normal (10%) so player can catch them!
  const remembersLastCard =
    hand.length > 2
      ? false
      : tier === 'hard'
        ? true
        : tier === 'normal'
          ? Math.random() > 0.1
          : Math.random() > 0.25;

  return {
    type: 'play',
    card: chosen,
    chosenShape: chosenEffect === 'whot_wild' ? pickBestShapeForHand(chosen.id) : undefined,
    declaredLastCard: remembersLastCard,
  };
}

export function buildWhotActiveRulesSummary(
  rules: WhotHouseRules,
  playerCount?: number
): string[] {
  const badges: string[] = [];
  if (playerCount) badges.push(`${playerCount} Players`);
  badges.push(`${rules.startingHandSize ?? 5} Cards Dealt`);
  badges.push(rules.extraWhotCards === false ? '50-Card Deck' : '54-Card Deck');

  const activeEffects: string[] = [];
  for (const num of [1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14, 20]) {
    const eff = getEffectiveCardEffect(num, rules);
    if (eff === 'hold_on') activeEffects.push(`${num}=Hold On`);
    else if (eff === 'pick_two') activeEffects.push(`${num}=Pick 2`);
    else if (eff === 'pick_three') activeEffects.push(`${num}=Pick 3`);
    else if (eff === 'suspension') activeEffects.push(`${num}=Skip`);
    else if (eff === 'general_market') activeEffects.push(`${num}=Market`);
    else if (eff === 'whot_wild') activeEffects.push(`${num}=Whot`);
  }
  if (activeEffects.length > 0) {
    badges.push(activeEffects.join(' · '));
  } else {
    badges.push('No Special Effects');
  }

  badges.push(rules.allowStackingDefense ? 'Stacking ON' : 'Stacking OFF');
  badges.push(
    rules.lastCardPenalty
      ? `Last Card (+${rules.lastCardPenaltyCount ?? 2})`
      : 'Last Card Free'
  );
  badges.push(
    rules.winCondition === 'lowest_points'
      ? `Lowest Pts (${rules.totalRounds ?? 3} Rounds)`
      : 'First Empty Wins'
  );
  return badges;
}

