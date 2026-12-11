import type {
  DrawGuessConfig,
  DrawGuessGameState,
  DrawGuessMove,
  DrawGuessPlayer,
  DrawGuessStroke,
  PublicDrawGuessState,
} from './types';

export const DRAW_GUESS_WORDS: readonly string[] = [
  'PYRAMID',
  'CROWN',
  'TORCH',
  'SWORD',
  'SUNSET',
  'LION',
  'DRAGON',
  'BOAT',
  'GUITAR',
  'CAMERA',
  'TEMPLE',
  'DIAMOND',
  'TROPHY',
  'ROCKET',
  'VOLCANO',
  'CASTLE',
  'ANCHOR',
  'COMPASS',
  'MOONLIGHT',
  'RAINBOW',
  'WATERFALL',
  'DRUM',
  'MASK',
  'SHIELD',
  'LIGHTNING',
  'LANTERN',
  'ELEPHANT',
  'DOLPHIN',
  'OCTOPUS',
  'BUTTERFLY',
  'PINEAPPLE',
  'WATERMELON',
  'BURGER',
  'PIZZA',
  'COFFEE',
  'BICYCLE',
  'AIRPLANE',
  'HELICOPTER',
  'TELESCOPE',
  'HOURGLASS',
  'CHALICE',
  'FEATHER',
  'KEY',
  'TREASURE',
  'ISLAND',
  'PALM TREE',
  'MOUNTAIN',
  'CAMPFIRE',
  'SNOWMAN',
  'UMBRELLA',
  'GLASSES',
  'HEADPHONES',
  'MICROPHONE',
  'SOCCER BALL',
  'BASKETBALL',
  'CHESS KING',
  'DOMINO',
  'DICE',
  'CANDLE',
  'STARFISH',
  'EAGLE',
  'COBRA',
  'SCORPION',
  'PHARAOH',
  'GOLDEN GATE',
  'SPACESHIP',
  'GALAXY',
  'ROBOT',
  'WIZARD HAT',
  'GHOST',
  'SPIDERWEB',
  'CACTUS',
  'MUSHROOM',
  'CLOUD',
  'THUNDER',
  'BRIDGE',
  'LIGHTHOUSE',
  'BALLOON',
  'KITE',
  'CLOCK',
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWordChoices(usedWords: string[], rand: () => number): string[] {
  const used = new Set(usedWords);
  let pool = DRAW_GUESS_WORDS.filter((w) => !used.has(w));
  if (pool.length < 3) {
    pool = [...DRAW_GUESS_WORDS];
  }
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, 3);
}

export function normalizeGuess(text: string): string {
  return text
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .slice(0, 48);
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = Math.min(prev, dp[j], dp[j - 1]) + 1;
      }
      prev = temp;
    }
  }
  return dp[n];
}

export function getMaskedWordHint(secretWord: string | null, revealedIndices: number[]): string {
  if (!secretWord) return '';
  const revealed = new Set(revealedIndices);
  return secretWord
    .split('')
    .map((ch, idx) => {
      if (ch === ' ') return '   ';
      return revealed.has(idx) ? ch : '_';
    })
    .join(' ');
}

export function createDrawGuessGame(config: DrawGuessConfig): DrawGuessGameState {
  if (!config.players || config.players.length < 3 || config.players.length > 10) {
    throw new Error('Draw & Guess requires 3 to 10 players.');
  }
  const seed = config.seed ?? Math.floor(Date.now() % 1_000_000_000);
  const rand = mulberry32(seed);
  const totalRounds = Math.min(5, Math.max(1, config.roundsPerPlayer ?? 2));
  const turnSeconds = Math.min(120, Math.max(30, config.turnSeconds ?? 80));

  const players: DrawGuessPlayer[] = config.players.map((p, idx) => ({
    uid: p.uid,
    name: p.name.trim() || `Artist ${idx + 1}`,
    seat: idx,
    score: 0,
    isBot: Boolean(p.isBot),
    connected: true,
  }));

  const totalTurns = players.length * totalRounds;
  const wordChoices = pickWordChoices([], rand);

  return {
    game: 'drawguess',
    turnIndex: 0,
    totalTurns,
    roundNumber: 1,
    totalRounds,
    phase: 'choosing_word',
    players,
    drawerUid: players[0].uid,
    wordChoices,
    secretWord: null,
    revealedHintIndices: [],
    solvedUids: [],
    strokes: [],
    feed: [
      {
        id: 'sys-start',
        uid: 'system',
        name: 'Temple Oracle',
        text: `${players[0].name} is choosing a sacred word to draw...`,
        kind: 'system',
      },
    ],
    usedWords: [],
    turnSeconds,
    secondsRemaining: turnSeconds,
    winnerUid: null,
    moveCount: 0,
    seed,
  };
}

export function checkGameOver(state: DrawGuessGameState): {
  isOver: boolean;
  winnerUid: string | null;
} {
  if (state.phase !== 'finished') {
    return { isOver: false, winnerUid: null };
  }
  if (state.winnerUid) {
    return { isOver: true, winnerUid: state.winnerUid };
  }
  const sorted = [...state.players].sort((a, b) => b.score - a.score || a.seat - b.seat);
  return { isOver: true, winnerUid: sorted[0]?.uid || null };
}

export function getLegalMoves(state: DrawGuessGameState, playerUid: string): DrawGuessMove[] {
  if (state.phase === 'finished') return [];
  const player = state.players.find((p) => p.uid === playerUid);
  if (!player) return [];

  if (state.phase === 'choosing_word') {
    if (playerUid !== state.drawerUid) return [];
    return state.wordChoices.map((word) => ({
      type: 'pick_word',
      playerUid,
      word,
    }));
  }

  if (state.phase === 'drawing') {
    if (playerUid === state.drawerUid) {
      return [
        { type: 'undo_stroke', playerUid },
        { type: 'clear_canvas', playerUid },
      ];
    }
    if (state.solvedUids.includes(playerUid)) return [];
    return [{ type: 'submit_guess', playerUid, text: '' }];
  }

  return [];
}

function appendFeed(
  feed: DrawGuessGameState['feed'],
  entry: DrawGuessGameState['feed'][number]
): DrawGuessGameState['feed'] {
  const next = [...feed, entry];
  return next.length > 50 ? next.slice(next.length - 50) : next;
}

function computeNextHintIndices(
  word: string,
  existing: number[],
  secondsRemaining: number,
  turnSeconds: number,
  seed: number
): number[] {
  const letterIndices = word
    .split('')
    .map((ch, idx) => (ch !== ' ' ? idx : -1))
    .filter((idx) => idx >= 0);

  if (letterIndices.length <= 2) return existing;

  const elapsedFraction = 1 - secondsRemaining / Math.max(1, turnSeconds);
  const maxReveal = Math.max(1, Math.min(3, Math.floor(letterIndices.length * 0.38)));
  let targetCount = 0;
  if (elapsedFraction >= 0.72) targetCount = Math.min(maxReveal, 3);
  else if (elapsedFraction >= 0.5) targetCount = Math.min(maxReveal, 2);
  else if (elapsedFraction >= 0.3) targetCount = 1;

  if (existing.length >= targetCount) return existing;

  const set = new Set(existing);
  const rand = mulberry32(seed + letterIndices.length * 37);
  const candidates = letterIndices.filter((i) => !set.has(i));
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  while (set.size < targetCount && candidates.length > 0) {
    set.add(candidates.pop()!);
  }
  return Array.from(set).sort((a, b) => a - b);
}

function advanceToNextTurnOrReveal(state: DrawGuessGameState): DrawGuessGameState {
  if (state.phase === 'drawing') {
    return {
      ...state,
      phase: 'round_reveal',
      secondsRemaining: 0,
      feed: appendFeed(state.feed, {
        id: `sys-reveal-${state.turnIndex}`,
        uid: 'system',
        name: 'Temple Oracle',
        text: `Time's up! The secret word was "${state.secretWord}".`,
        kind: 'system',
      }),
      moveCount: state.moveCount + 1,
    };
  }

  const nextTurnIndex = state.turnIndex + 1;
  if (nextTurnIndex >= state.totalTurns) {
    const sorted = [...state.players].sort((a, b) => b.score - a.score || a.seat - b.seat);
    return {
      ...state,
      phase: 'finished',
      winnerUid: sorted[0]?.uid || null,
      moveCount: state.moveCount + 1,
    };
  }

  const nextDrawer = state.players[nextTurnIndex % state.players.length];
  const nextRoundNumber = Math.floor(nextTurnIndex / state.players.length) + 1;
  const rand = mulberry32(state.seed + nextTurnIndex * 7919);
  const wordChoices = pickWordChoices(state.usedWords, rand);

  return {
    ...state,
    turnIndex: nextTurnIndex,
    roundNumber: nextRoundNumber,
    phase: 'choosing_word',
    drawerUid: nextDrawer.uid,
    wordChoices,
    secretWord: null,
    revealedHintIndices: [],
    solvedUids: [],
    strokes: [],
    secondsRemaining: state.turnSeconds,
    feed: appendFeed(state.feed, {
      id: `sys-turn-${nextTurnIndex}`,
      uid: 'system',
      name: 'Temple Oracle',
      text: `${nextDrawer.name} is choosing a word (Round ${nextRoundNumber}/${state.totalRounds})...`,
      kind: 'system',
    }),
    moveCount: state.moveCount + 1,
  };
}

export function applyMove(
  state: DrawGuessGameState,
  move: DrawGuessMove
):
  | { ok: true; state: DrawGuessGameState; guessResult?: 'correct' | 'close' | 'miss' }
  | { ok: false; error: string } {
  if (state.phase === 'finished') {
    return { ok: false, error: 'Game has already finished.' };
  }

  if (move.type === 'tick_timer') {
    const clamped = Math.max(0, Math.min(state.turnSeconds, Math.floor(move.secondsRemaining)));
    if (state.phase !== 'drawing') {
      return { ok: true, state: { ...state, secondsRemaining: clamped } };
    }
    if (clamped <= 0) {
      return { ok: true, state: advanceToNextTurnOrReveal(state) };
    }
    const nextHints = state.secretWord
      ? computeNextHintIndices(
          state.secretWord,
          state.revealedHintIndices,
          clamped,
          state.turnSeconds,
          state.seed + state.turnIndex
        )
      : state.revealedHintIndices;
    return {
      ok: true,
      state: {
        ...state,
        secondsRemaining: clamped,
        revealedHintIndices: nextHints,
      },
    };
  }

  if (move.type === 'advance_turn') {
    if (state.phase === 'choosing_word') {
      const autoWord = state.wordChoices[0] || DRAW_GUESS_WORDS[0];
      return applyMove(state, {
        type: 'pick_word',
        playerUid: state.drawerUid,
        word: autoWord,
      });
    }
    if (state.phase === 'drawing' || state.phase === 'round_reveal') {
      return { ok: true, state: advanceToNextTurnOrReveal(state) };
    }
    return { ok: false, error: 'Cannot advance phase.' };
  }

  const actor = state.players.find((p) => p.uid === move.playerUid);
  if (!actor) return { ok: false, error: 'Player not found in Draw & Guess room.' };

  if (move.type === 'pick_word') {
    if (state.phase !== 'choosing_word') {
      return { ok: false, error: 'Word can only be selected during choosing phase.' };
    }
    if (actor.uid !== state.drawerUid) {
      return { ok: false, error: 'Only the current drawer may pick the secret word.' };
    }
    const normalized = normalizeGuess(move.word);
    if (!state.wordChoices.includes(normalized)) {
      return { ok: false, error: 'Selected word must be one of the 3 offered choices.' };
    }
    return {
      ok: true,
      state: {
        ...state,
        phase: 'drawing',
        secretWord: normalized,
        wordChoices: [],
        usedWords: [...state.usedWords, normalized],
        revealedHintIndices: [],
        solvedUids: [],
        strokes: [],
        secondsRemaining: state.turnSeconds,
        feed: appendFeed(state.feed, {
          id: `sys-draw-${state.turnIndex}`,
          uid: 'system',
          name: 'Temple Oracle',
          text: `${actor.name} picked a ${normalized.replace(/\s+/g, '').length}-letter word. Start guessing!`,
          kind: 'system',
        }),
        moveCount: state.moveCount + 1,
      },
    };
  }

  if (move.type === 'add_stroke') {
    if (state.phase !== 'drawing') {
      return { ok: false, error: 'Canvas strokes only allowed while drawing.' };
    }
    if (actor.uid !== state.drawerUid) {
      return { ok: false, error: 'Only the drawer can paint on the canvas.' };
    }
    if (!move.stroke || !Array.isArray(move.stroke.points) || move.stroke.points.length === 0) {
      return { ok: false, error: 'Stroke must contain at least one point.' };
    }
    const sanitizedPoints = move.stroke.points.slice(0, 600).map((pt) => ({
      x: Math.min(1, Math.max(0, Number(pt.x) || 0)),
      y: Math.min(1, Math.max(0, Number(pt.y) || 0)),
    }));
    const stroke: DrawGuessStroke = {
      id: String(move.stroke.id || `s-${state.moveCount}`),
      color: String(move.stroke.color || '#FAFAFA').slice(0, 24),
      size: Math.min(36, Math.max(2, Number(move.stroke.size) || 6)),
      isEraser: Boolean(move.stroke.isEraser),
      points: sanitizedPoints,
    };
    const nextStrokes = [...state.strokes, stroke];
    return {
      ok: true,
      state: {
        ...state,
        strokes: nextStrokes.length > 260 ? nextStrokes.slice(nextStrokes.length - 260) : nextStrokes,
        moveCount: state.moveCount + 1,
      },
    };
  }

  if (move.type === 'undo_stroke') {
    if (state.phase !== 'drawing' || actor.uid !== state.drawerUid) {
      return { ok: false, error: 'Only the active drawer can undo strokes.' };
    }
    return {
      ok: true,
      state: {
        ...state,
        strokes: state.strokes.slice(0, -1),
        moveCount: state.moveCount + 1,
      },
    };
  }

  if (move.type === 'clear_canvas') {
    if (state.phase !== 'drawing' || actor.uid !== state.drawerUid) {
      return { ok: false, error: 'Only the active drawer can clear canvas.' };
    }
    return {
      ok: true,
      state: {
        ...state,
        strokes: [],
        moveCount: state.moveCount + 1,
      },
    };
  }

  if (move.type === 'submit_guess') {
    if (state.phase !== 'drawing' || !state.secretWord) {
      return { ok: false, error: 'Guesses are only allowed during active drawing.' };
    }
    if (actor.uid === state.drawerUid) {
      return { ok: false, error: 'The drawer cannot submit guesses.' };
    }
    if (state.solvedUids.includes(actor.uid)) {
      return { ok: false, error: 'You have already solved this word.' };
    }

    const cleanedGuess = normalizeGuess(move.text);
    if (!cleanedGuess) {
      return { ok: false, error: 'Guess text cannot be empty.' };
    }

    if (cleanedGuess === state.secretWord) {
      const timeBonus = Math.round(60 * (state.secondsRemaining / Math.max(1, state.turnSeconds)));
      const orderBonus = Math.max(0, 20 - state.solvedUids.length * 5);
      const guesserPoints = 40 + timeBonus + orderBonus;
      const drawerPoints = 25;

      const nextSolved = [...state.solvedUids, actor.uid];
      const nextPlayers = state.players.map((p) => {
        if (p.uid === actor.uid) return { ...p, score: p.score + guesserPoints };
        if (p.uid === state.drawerUid) return { ...p, score: p.score + drawerPoints };
        return p;
      });

      const nextFeed = appendFeed(state.feed, {
        id: `ok-${state.turnIndex}-${actor.uid}`,
        uid: actor.uid,
        name: actor.name,
        text: `${actor.name} guessed the word! (+${guesserPoints} pts)`,
        kind: 'correct',
      });

      const totalGuessers = state.players.filter((p) => p.uid !== state.drawerUid).length;
      const allSolved = nextSolved.length >= totalGuessers;

      return {
        ok: true,
        guessResult: 'correct',
        state: {
          ...state,
          players: nextPlayers,
          solvedUids: nextSolved,
          phase: allSolved ? 'round_reveal' : state.phase,
          feed: allSolved
            ? appendFeed(nextFeed, {
                id: `all-solved-${state.turnIndex}`,
                uid: 'system',
                name: 'Temple Oracle',
                text: `Everyone solved "${state.secretWord}"!`,
                kind: 'system',
              })
            : nextFeed,
          moveCount: state.moveCount + 1,
        },
      };
    }

    const dist = levenshteinDistance(cleanedGuess, state.secretWord);
    const isClose = state.secretWord.length >= 4 ? dist <= 2 : dist <= 1;

    // Never leak exact typos within distance 1 to chat if we want pure fairness; notify privately instead
    const safeFeedText = isClose ? '(Close guess!)' : move.text.trim().slice(0, 48);

    return {
      ok: true,
      guessResult: isClose ? 'close' : 'miss',
      state: {
        ...state,
        feed: appendFeed(state.feed, {
          id: `g-${state.turnIndex}-${state.moveCount}`,
          uid: actor.uid,
          name: actor.name,
          text: safeFeedText,
          kind: 'guess',
        }),
        moveCount: state.moveCount + 1,
      },
    };
  }

  return { ok: false, error: 'Unsupported Draw & Guess move.' };
}

/**
 * STRICT SECRECY PROJECTION:
 * Guessers NEVER receive secretWord or wordChoices while drawing/choosing.
 */
export function sanitizePublicDrawGuessState(
  state: DrawGuessGameState,
  viewerUid: string
): PublicDrawGuessState {
  const isDrawer = viewerUid === state.drawerUid;
  const isRevealed = state.phase === 'round_reveal' || state.phase === 'finished';

  return {
    game: 'drawguess',
    turnIndex: state.turnIndex,
    totalTurns: state.totalTurns,
    roundNumber: state.roundNumber,
    totalRounds: state.totalRounds,
    phase: state.phase,
    players: state.players.map((p) => ({ ...p })),
    drawerUid: state.drawerUid,
    wordChoices: isDrawer && state.phase === 'choosing_word' ? [...state.wordChoices] : [],
    secretWord: isDrawer || isRevealed ? state.secretWord : null,
    wordHint: state.secretWord
      ? getMaskedWordHint(state.secretWord, state.revealedHintIndices)
      : '',
    wordLength: state.secretWord ? state.secretWord.replace(/\s+/g, '').length : 0,
    solvedUids: [...state.solvedUids],
    strokes: state.strokes.map((s) => ({ ...s, points: [...s.points] })),
    feed: state.feed.map((f) => ({ ...f })),
    turnSeconds: state.turnSeconds,
    secondsRemaining: state.secondsRemaining,
    winnerUid: state.winnerUid,
    moveCount: state.moveCount,
  };
}

/** Generate simple recognizable vector strokes for AI bot drawers in Offline Mode. */
export function buildBotDoodleStrokes(word: string): DrawGuessStroke[] {
  const w = word.toUpperCase();
  const gold = '#F5C563';
  const emerald = '#34D399';
  const crimson = '#F87171';
  const ice = '#60A5FA';
  const white = '#FAFAFA';

  if (w.includes('PYRAMID') || w.includes('TEMPLE') || w.includes('MOUNTAIN')) {
    return [
      {
        id: 'bot-1',
        color: gold,
        size: 8,
        points: [
          { x: 0.2, y: 0.78 },
          { x: 0.5, y: 0.22 },
          { x: 0.8, y: 0.78 },
          { x: 0.2, y: 0.78 },
        ],
      },
      {
        id: 'bot-2',
        color: white,
        size: 5,
        points: [
          { x: 0.3, y: 0.58 },
          { x: 0.7, y: 0.58 },
        ],
      },
      {
        id: 'bot-3',
        color: crimson,
        size: 6,
        points: [
          { x: 0.44, y: 0.78 },
          { x: 0.44, y: 0.64 },
          { x: 0.56, y: 0.64 },
          { x: 0.56, y: 0.78 },
        ],
      },
    ];
  }

  if (w.includes('CROWN')) {
    return [
      {
        id: 'bot-crown',
        color: gold,
        size: 8,
        points: [
          { x: 0.2, y: 0.72 },
          { x: 0.22, y: 0.34 },
          { x: 0.38, y: 0.54 },
          { x: 0.5, y: 0.25 },
          { x: 0.62, y: 0.54 },
          { x: 0.78, y: 0.34 },
          { x: 0.8, y: 0.72 },
          { x: 0.2, y: 0.72 },
        ],
      },
      {
        id: 'bot-gem',
        color: crimson,
        size: 10,
        points: [
          { x: 0.49, y: 0.6 },
          { x: 0.51, y: 0.6 },
        ],
      },
    ];
  }

  if (w.includes('SUN') || w.includes('MOON') || w.includes('BALL') || w.includes('CLOCK')) {
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      pts.push({ x: 0.5 + Math.cos(a) * 0.22, y: 0.5 + Math.sin(a) * 0.22 });
    }
    return [
      { id: 'bot-circle', color: w.includes('MOON') ? ice : gold, size: 8, points: pts },
      {
        id: 'bot-detail',
        color: white,
        size: 5,
        points: [
          { x: 0.5, y: 0.16 },
          { x: 0.5, y: 0.23 },
        ],
      },
      {
        id: 'bot-detail-2',
        color: white,
        size: 5,
        points: [
          { x: 0.5, y: 0.77 },
          { x: 0.5, y: 0.84 },
        ],
      },
    ];
  }

  if (w.includes('SWORD') || w.includes('TORCH') || w.includes('ROCKET')) {
    return [
      {
        id: 'bot-blade',
        color: ice,
        size: 8,
        points: [
          { x: 0.5, y: 0.16 },
          { x: 0.5, y: 0.68 },
        ],
      },
      {
        id: 'bot-guard',
        color: gold,
        size: 8,
        points: [
          { x: 0.34, y: 0.64 },
          { x: 0.66, y: 0.64 },
        ],
      },
      {
        id: 'bot-hilt',
        color: crimson,
        size: 7,
        points: [
          { x: 0.5, y: 0.68 },
          { x: 0.5, y: 0.84 },
        ],
      },
    ];
  }

  // Expressive geometric emblem + wave doodle fallback for any other word
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    pts.push({
      x: 0.2 + t * 0.6,
      y: 0.52 + Math.sin(t * Math.PI * 3) * 0.16,
    });
  }
  return [
    { id: 'bot-wave', color: emerald, size: 7, points: pts },
    {
      id: 'bot-frame',
      color: gold,
      size: 6,
      points: [
        { x: 0.25, y: 0.26 },
        { x: 0.75, y: 0.26 },
        { x: 0.75, y: 0.74 },
        { x: 0.25, y: 0.74 },
        { x: 0.25, y: 0.26 },
      ],
    },
  ];
}
