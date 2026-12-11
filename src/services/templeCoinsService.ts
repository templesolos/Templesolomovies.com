/**
 * Shared Temple Coins & Arcade Record Service
 * Persists user Temple Coins & per-game wins in localStorage keyed by user ID
 * and emits instant updates so GamesHub & all arenas stay in sync.
 */

export type TempleArcadeKey =
  | 'ayo'
  | 'draughts'
  | 'dominoes'
  | 'pool'
  | 'mafia'
  | 'drawguess';

export interface TempleGameRecord {
  wins: number;
  matches: number;
  draws: number;
  bestScore: number;
}

export interface TempleCoinsWallet {
  balance: number;
  totalEarned: number;
  winStreak: number;
  records: Record<TempleArcadeKey, TempleGameRecord>;
}

const STORAGE_PREFIX = 'tsm_temple_coins_v1';
const COINS_EVENT = 'tsm-temple-coins-updated';

const DEFAULT_RECORD = (): TempleGameRecord => ({
  wins: 0,
  matches: 0,
  draws: 0,
  bestScore: 0,
});

function createDefaultWallet(): TempleCoinsWallet {
  return {
    balance: 500,
    totalEarned: 0,
    winStreak: 0,
    records: {
      ayo: DEFAULT_RECORD(),
      draughts: DEFAULT_RECORD(),
      dominoes: DEFAULT_RECORD(),
      pool: DEFAULT_RECORD(),
      mafia: DEFAULT_RECORD(),
      drawguess: DEFAULT_RECORD(),
    },
  };
}

function getKey(uid: string | null | undefined): string {
  const safe = (uid || 'guest').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${STORAGE_PREFIX}:${safe}`;
}

export function loadTempleWallet(uid: string | null | undefined): TempleCoinsWallet {
  const fallback = createDefaultWallet();
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(getKey(uid));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<TempleCoinsWallet>;
    const records = { ...fallback.records };
    if (parsed.records && typeof parsed.records === 'object') {
      (Object.keys(records) as TempleArcadeKey[]).forEach((k) => {
        const src = parsed.records?.[k];
        if (src) {
          records[k] = {
            wins: Math.max(0, Number(src.wins) || 0),
            matches: Math.max(0, Number(src.matches) || 0),
            draws: Math.max(0, Number(src.draws) || 0),
            bestScore: Math.max(0, Number(src.bestScore) || 0),
          };
        }
      });
    }
    return {
      balance: Math.max(0, Number.isFinite(parsed.balance) ? Number(parsed.balance) : 500),
      totalEarned: Math.max(0, Number(parsed.totalEarned) || 0),
      winStreak: Math.max(0, Number(parsed.winStreak) || 0),
      records,
    };
  } catch {
    return fallback;
  }
}

function saveTempleWallet(uid: string | null | undefined, wallet: TempleCoinsWallet): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getKey(uid), JSON.stringify(wallet));
    window.dispatchEvent(new CustomEvent(COINS_EVENT, { detail: wallet }));
  } catch {
    // Ignore storage quota issues
  }
}

export function subscribeTempleWallet(
  uid: string | null | undefined,
  listener: (wallet: TempleCoinsWallet) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const sync = () => listener(loadTempleWallet(uid));
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === getKey(uid)) sync();
  };
  window.addEventListener(COINS_EVENT, sync);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(COINS_EVENT, sync);
    window.removeEventListener('storage', onStorage);
  };
}

export function awardMatchTempleCoins(params: {
  uid: string | null | undefined;
  gameId: TempleArcadeKey;
  outcome: 'win' | 'draw' | 'loss';
  online?: boolean;
  scoreValue?: number;
}): { delta: number; wallet: TempleCoinsWallet } {
  const current = loadTempleWallet(params.uid);
  const rec = { ...current.records[params.gameId] };
  rec.matches += 1;
  if (typeof params.scoreValue === 'number' && params.scoreValue > rec.bestScore) {
    rec.bestScore = Math.round(params.scoreValue);
  }

  let delta = 15; // Participation coins
  let nextStreak = current.winStreak;

  if (params.outcome === 'win') {
    rec.wins += 1;
    nextStreak += 1;
    const base = params.online ? 120 : 60;
    const streakBonus = Math.min(60, Math.max(0, nextStreak - 1) * 15);
    delta = base + streakBonus;
  } else if (params.outcome === 'draw') {
    rec.draws += 1;
    delta = params.online ? 45 : 25;
  } else {
    nextStreak = 0;
  }

  const nextWallet: TempleCoinsWallet = {
    balance: current.balance + delta,
    totalEarned: current.totalEarned + delta,
    winStreak: nextStreak,
    records: {
      ...current.records,
      [params.gameId]: rec,
    },
  };

  saveTempleWallet(params.uid, nextWallet);
  return { delta, wallet: nextWallet };
}
