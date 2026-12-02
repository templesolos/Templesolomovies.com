import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  DEFAULT_WHOT_CARD_EFFECTS,
  DEFAULT_WHOT_CARD_VALUES,
  DEFAULT_WHOT_HOUSE_RULES,
  DEFAULT_WHOT_IMPORTANT_CARDS,
  WHOT_CARD_NUMBERS,
  type WhotBotDifficulty,
  type WhotCardEffect,
  type WhotHouseRules,
  type WhotPresetId,
} from '../games/whot/types';

export type ManagedGameId = 'chess' | 'football' | 'blocks' | 'whot';
export type CommonDifficulty = 'easy' | 'normal' | 'hard';

export interface GameSettingsRecord {
  gameId: ManagedGameId;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  difficulty: CommonDifficulty;
  whotPlayerCount?: 2 | 3 | 4;
  whotHouseRules?: WhotHouseRules;
  updatedAtMs: number;
}

const LOCAL_STORAGE_PREFIX = 'tsm_game_settings_v1';

export function buildWhotPresetRules(preset: Exclude<WhotPresetId, 'custom'>): {
  rules: WhotHouseRules;
  playerCount: 2 | 3 | 4;
  difficulty: CommonDifficulty;
} {
  if (preset === 'casual') {
    return {
      difficulty: 'easy',
      playerCount: 2,
      rules: {
        holdOn: true,
        pickTwo: true,
        pickThree: false,
        suspension: true,
        generalMarket: true,
        whotWild: true,
        allowStackingDefense: true,
        lastCardPenalty: false,
        preset: 'casual',
        cardEffects: { ...DEFAULT_WHOT_CARD_EFFECTS, 5: 'none' },
        cardValues: { ...DEFAULT_WHOT_CARD_VALUES },
        importantCards: [1, 2, 8, 14, 20],
        startingHandSize: 5,
        extraWhotCards: true,
        lastCardPenaltyCount: 1,
        winCondition: 'first_empty',
        totalRounds: 3,
      },
    };
  }

  return {
    difficulty: 'hard',
    playerCount: 2,
    rules: {
      ...DEFAULT_WHOT_HOUSE_RULES,
      preset: 'classic',
      cardEffects: { ...DEFAULT_WHOT_CARD_EFFECTS },
      cardValues: { ...DEFAULT_WHOT_CARD_VALUES },
      importantCards: [...DEFAULT_WHOT_IMPORTANT_CARDS],
      startingHandSize: 5,
      extraWhotCards: true,
      lastCardPenaltyCount: 2,
      winCondition: 'first_empty',
      totalRounds: 3,
    },
  };
}

export function normalizeWhotHouseRules(
  raw?: Partial<WhotHouseRules> | null
): WhotHouseRules {
  const baseCardEffects: Record<number, WhotCardEffect> = { ...DEFAULT_WHOT_CARD_EFFECTS };
  if (raw?.cardEffects && typeof raw.cardEffects === 'object') {
    for (const num of WHOT_CARD_NUMBERS) {
      const candidate =
        raw.cardEffects[num] ??
        (raw.cardEffects as unknown as Record<string, WhotCardEffect>)[String(num)];
      if (
        candidate === 'none' ||
        candidate === 'hold_on' ||
        candidate === 'pick_two' ||
        candidate === 'pick_three' ||
        candidate === 'suspension' ||
        candidate === 'general_market' ||
        candidate === 'whot_wild'
      ) {
        baseCardEffects[num] = candidate;
      }
    }
  }

  const baseCardValues: Record<number, number> = { ...DEFAULT_WHOT_CARD_VALUES };
  if (raw?.cardValues && typeof raw.cardValues === 'object') {
    for (const num of WHOT_CARD_NUMBERS) {
      const candidate =
        raw.cardValues[num] ??
        (raw.cardValues as unknown as Record<string, number>)[String(num)];
      if (typeof candidate === 'number' && Number.isFinite(candidate)) {
        baseCardValues[num] = Math.max(0, Math.min(100, Math.round(candidate)));
      }
    }
  }

  const importantCards = Array.isArray(raw?.importantCards)
    ? Array.from(
        new Set(
          raw.importantCards.filter(
            (n): n is number =>
              typeof n === 'number' && WHOT_CARD_NUMBERS.includes(n)
          )
        )
      ).sort((a, b) => a - b)
    : [...DEFAULT_WHOT_IMPORTANT_CARDS];

  const startingHandSize =
    typeof raw?.startingHandSize === 'number' && Number.isFinite(raw.startingHandSize)
      ? Math.max(4, Math.min(8, Math.round(raw.startingHandSize)))
      : 5;

  const lastCardPenaltyCount =
    typeof raw?.lastCardPenaltyCount === 'number' &&
    Number.isFinite(raw.lastCardPenaltyCount)
      ? Math.max(1, Math.min(3, Math.round(raw.lastCardPenaltyCount)))
      : 2;

  const totalRounds =
    typeof raw?.totalRounds === 'number' && Number.isFinite(raw.totalRounds)
      ? Math.max(2, Math.min(10, Math.round(raw.totalRounds)))
      : 3;

  return {
    holdOn: typeof raw?.holdOn === 'boolean' ? raw.holdOn : true,
    pickTwo: typeof raw?.pickTwo === 'boolean' ? raw.pickTwo : true,
    pickThree: typeof raw?.pickThree === 'boolean' ? raw.pickThree : true,
    suspension: typeof raw?.suspension === 'boolean' ? raw.suspension : true,
    generalMarket:
      typeof raw?.generalMarket === 'boolean' ? raw.generalMarket : true,
    whotWild: typeof raw?.whotWild === 'boolean' ? raw.whotWild : true,
    allowStackingDefense:
      typeof raw?.allowStackingDefense === 'boolean'
        ? raw.allowStackingDefense
        : true,
    lastCardPenalty:
      typeof raw?.lastCardPenalty === 'boolean' ? raw.lastCardPenalty : true,
    preset:
      raw?.preset === 'classic' ||
      raw?.preset === 'casual' ||
      raw?.preset === 'custom'
        ? raw.preset
        : 'classic',
    cardEffects: baseCardEffects,
    cardValues: baseCardValues,
    importantCards,
    startingHandSize,
    extraWhotCards:
      typeof raw?.extraWhotCards === 'boolean' ? raw.extraWhotCards : true,
    lastCardPenaltyCount,
    winCondition:
      raw?.winCondition === 'lowest_points' ? 'lowest_points' : 'first_empty',
    totalRounds,
  };
}

export function getDefaultGameSettings(gameId: ManagedGameId): GameSettingsRecord {
  const defaultDifficulty: CommonDifficulty =
    gameId === 'whot' ? 'hard' : 'normal';
  return {
    gameId,
    soundEnabled: true,
    vibrationEnabled: true,
    difficulty: defaultDifficulty,
    ...(gameId === 'whot'
      ? {
          whotPlayerCount: 2 as const,
          whotHouseRules: normalizeWhotHouseRules(DEFAULT_WHOT_HOUSE_RULES),
        }
      : {}),
    updatedAtMs: 0,
  };
}

export function normalizeGameSettings(
  gameId: ManagedGameId,
  raw?: Partial<GameSettingsRecord> | null
): GameSettingsRecord {
  const defaults = getDefaultGameSettings(gameId);
  const diff: CommonDifficulty =
    raw?.difficulty === 'easy' ||
    raw?.difficulty === 'normal' ||
    raw?.difficulty === 'hard'
      ? raw.difficulty
      : defaults.difficulty;

  const base: GameSettingsRecord = {
    gameId,
    soundEnabled:
      typeof raw?.soundEnabled === 'boolean'
        ? raw.soundEnabled
        : defaults.soundEnabled,
    vibrationEnabled:
      typeof raw?.vibrationEnabled === 'boolean'
        ? raw.vibrationEnabled
        : defaults.vibrationEnabled,
    difficulty: diff,
    updatedAtMs:
      typeof raw?.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs)
        ? raw.updatedAtMs
        : 0,
  };

  if (gameId === 'whot') {
    const cnt = raw?.whotPlayerCount;
    base.whotPlayerCount = cnt === 2 || cnt === 3 || cnt === 4 ? cnt : 2;
    base.whotHouseRules = normalizeWhotHouseRules(raw?.whotHouseRules);
  }

  return base;
}

function getStorageKey(uid: string | null | undefined, gameId: ManagedGameId): string {
  const safeUid = (uid || 'guest').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${LOCAL_STORAGE_PREFIX}:${safeUid}:${gameId}`;
}

export function loadLocalGameSettings(
  uid: string | null | undefined,
  gameId: ManagedGameId
): GameSettingsRecord {
  if (typeof window === 'undefined') {
    return getDefaultGameSettings(gameId);
  }
  try {
    const rawStr = window.localStorage.getItem(getStorageKey(uid, gameId));
    if (!rawStr) {
      // Fallback: if signed in and no user-specific entry yet, check guest entry once
      if (uid) {
        const guestStr = window.localStorage.getItem(getStorageKey(null, gameId));
        if (guestStr) {
          return normalizeGameSettings(
            gameId,
            JSON.parse(guestStr) as Partial<GameSettingsRecord>
          );
        }
      }
      return getDefaultGameSettings(gameId);
    }
    return normalizeGameSettings(
      gameId,
      JSON.parse(rawStr) as Partial<GameSettingsRecord>
    );
  } catch {
    return getDefaultGameSettings(gameId);
  }
}

export function saveLocalGameSettings(
  uid: string | null | undefined,
  settings: GameSettingsRecord
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getStorageKey(uid, settings.gameId),
      JSON.stringify(settings)
    );
  } catch {
    // ignore quota errors
  }
}

function serializeRulesForFirestore(rules: WhotHouseRules): Record<string, unknown> {
  const effectsStrMap: Record<string, string> = {};
  const srcEffects = rules.cardEffects || DEFAULT_WHOT_CARD_EFFECTS;
  for (const num of WHOT_CARD_NUMBERS) {
    effectsStrMap[String(num)] = srcEffects[num] || 'none';
  }
  const valuesStrMap: Record<string, number> = {};
  const srcValues = rules.cardValues || DEFAULT_WHOT_CARD_VALUES;
  for (const num of WHOT_CARD_NUMBERS) {
    valuesStrMap[String(num)] = srcValues[num] ?? num;
  }

  return {
    holdOn: rules.holdOn,
    pickTwo: rules.pickTwo,
    pickThree: rules.pickThree,
    suspension: rules.suspension,
    generalMarket: rules.generalMarket,
    whotWild: rules.whotWild,
    allowStackingDefense: rules.allowStackingDefense,
    lastCardPenalty: rules.lastCardPenalty,
    preset: rules.preset || 'classic',
    cardEffects: effectsStrMap,
    cardValues: valuesStrMap,
    importantCards: rules.importantCards || DEFAULT_WHOT_IMPORTANT_CARDS,
    startingHandSize: rules.startingHandSize ?? 5,
    extraWhotCards: rules.extraWhotCards ?? true,
    lastCardPenaltyCount: rules.lastCardPenaltyCount ?? 2,
    winCondition: rules.winCondition || 'first_empty',
    totalRounds: rules.totalRounds ?? 3,
  };
}

export async function fetchGameSettingsFromFirestore(
  uid: string,
  gameId: ManagedGameId
): Promise<GameSettingsRecord | null> {
  const docPath = `users/${uid}/gameSettings/${gameId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'gameSettings', gameId));
    if (!snap.exists()) return null;
    const data = snap.data() as Partial<GameSettingsRecord>;
    return normalizeGameSettings(gameId, data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      try {
        handleFirestoreError(err, OperationType.GET, docPath);
      } catch (wrapped) {
        console.warn('[GameSettings] Firestore read warning:', wrapped);
      }
    } else {
      console.warn('[GameSettings] Failed to read Firestore settings:', err);
    }
    return null;
  }
}

export async function saveGameSettingsToFirestore(
  uid: string,
  settings: GameSettingsRecord
): Promise<void> {
  const docPath = `users/${uid}/gameSettings/${settings.gameId}`;
  const payload: Record<string, unknown> = {
    gameId: settings.gameId,
    userId: uid,
    soundEnabled: settings.soundEnabled,
    vibrationEnabled: settings.vibrationEnabled,
    difficulty: settings.difficulty,
    updatedAtMs: settings.updatedAtMs || Date.now(),
    updatedAt: serverTimestamp(),
  };

  if (settings.gameId === 'whot') {
    payload.whotPlayerCount = settings.whotPlayerCount ?? 2;
    payload.whotHouseRules = serializeRulesForFirestore(
      normalizeWhotHouseRules(settings.whotHouseRules)
    );
  }

  try {
    await setDoc(doc(db, 'users', uid, 'gameSettings', settings.gameId), payload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      try {
        handleFirestoreError(err, OperationType.WRITE, docPath);
      } catch (wrapped) {
        console.warn('[GameSettings] Firestore write warning:', wrapped);
      }
    } else {
      console.warn('[GameSettings] Failed to save Firestore settings:', err);
    }
  }
}

export async function persistGameSettings(
  uid: string | null | undefined,
  settings: GameSettingsRecord
): Promise<GameSettingsRecord> {
  const stamped: GameSettingsRecord = {
    ...settings,
    updatedAtMs: Date.now(),
  };
  saveLocalGameSettings(uid, stamped);
  if (uid) {
    await saveGameSettingsToFirestore(uid, stamped);
  }
  return stamped;
}

export function triggerGameVibration(
  enabled: boolean,
  pattern: number | number[] = 25
): void {
  if (!enabled || typeof navigator === 'undefined') return;
  if (typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // ignore unsupported device restrictions
  }
}

// Difficulty mapping helpers across game engines
export function toChessBotDifficulty(d: CommonDifficulty): 'casual' | 'club' | 'master' {
  if (d === 'easy') return 'casual';
  if (d === 'hard') return 'master';
  return 'club';
}

export function fromChessBotDifficulty(d: 'casual' | 'club' | 'master'): CommonDifficulty {
  if (d === 'casual') return 'easy';
  if (d === 'master') return 'hard';
  return 'normal';
}

export function toFootballDifficulty(d: CommonDifficulty): 'easy' | 'medium' | 'hard' {
  if (d === 'easy') return 'easy';
  if (d === 'hard') return 'hard';
  return 'medium';
}

export function fromFootballDifficulty(d: 'easy' | 'medium' | 'hard'): CommonDifficulty {
  if (d === 'easy') return 'easy';
  if (d === 'hard') return 'hard';
  return 'normal';
}

export function toWhotDifficulty(d: CommonDifficulty): WhotBotDifficulty {
  return d;
}

export function fromWhotDifficulty(d: WhotBotDifficulty): CommonDifficulty {
  if (d === 'casual' || d === 'easy') return 'easy';
  if (d === 'sharp' || d === 'hard') return 'hard';
  return 'normal';
}
