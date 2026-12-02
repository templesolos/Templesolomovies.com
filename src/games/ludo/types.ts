export type LudoColor = 'red' | 'green' | 'yellow' | 'blue';

export type LudoSeatType = 'human' | 'bot' | 'off';

export type LudoSpeedMode = 'normal' | 'turbo';

export type LudoGamePhase = 'TITLE_MENU' | 'PLAYING' | 'GAME_OVER';

export interface LudoToken {
  id: number; // 0..3
  color: LudoColor;
  /**
   * -1 = inside home yard
   * 0..50 = steps along the 52-cell outer ring (relative to player's start index)
   * 51..55 = 5 cells inside player's colored home stretch
   * 56 = reached center home triangle (finished)
   */
  steps: number;
}

export interface LudoPlayerConfig {
  color: LudoColor;
  name: string;
  seat: LudoSeatType;
}

export interface LudoStats {
  matchesPlayed: number;
  humanWins: number;
  captures: number;
  sixesRolled: number;
}

export type LudoDifficulty = 'easy' | 'normal' | 'hard';

export type LudoBoardTheme = 'obsidian' | 'emerald' | 'walnut';

export type LudoConnectionMode = 'bot' | 'local' | 'code' | 'search' | 'bluetooth';

export interface LudoSettings {
  boardTheme: LudoBoardTheme;
  difficulty: LudoDifficulty;
  speedMode: LudoSpeedMode;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  threeSixesPenalty: boolean;
  safeStarsEnabled: boolean;
  quickStartOneOut: boolean;
  exactHomeRoll: boolean;
  captureBonusTurn: boolean;
  autoMoveSingleOption: boolean;
}

export const LUDO_SETTINGS_STORAGE_KEY = 'tsm_ludo_settings_v1';
export const LUDO_STATS_STORAGE_KEY = 'tsm_ludo_stats_v1';

export const DEFAULT_LUDO_SETTINGS: LudoSettings = {
  boardTheme: 'obsidian',
  difficulty: 'normal',
  speedMode: 'normal',
  soundEnabled: true,
  vibrationEnabled: true,
  threeSixesPenalty: true,
  safeStarsEnabled: true,
  quickStartOneOut: false,
  exactHomeRoll: true,
  captureBonusTurn: true,
  autoMoveSingleOption: true,
};

export const DEFAULT_LUDO_STATS: LudoStats = {
  matchesPlayed: 0,
  humanWins: 0,
  captures: 0,
  sixesRolled: 0,
};

export function loadLudoSettings(): LudoSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_LUDO_SETTINGS };
  try {
    const raw = window.localStorage.getItem(LUDO_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LUDO_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<LudoSettings>;
    return {
      ...DEFAULT_LUDO_SETTINGS,
      ...parsed,
      boardTheme:
        parsed.boardTheme === 'emerald' || parsed.boardTheme === 'walnut'
          ? parsed.boardTheme
          : 'obsidian',
      difficulty:
        parsed.difficulty === 'easy' || parsed.difficulty === 'hard'
          ? parsed.difficulty
          : 'normal',
      speedMode: parsed.speedMode === 'turbo' ? 'turbo' : 'normal',
    };
  } catch {
    return { ...DEFAULT_LUDO_SETTINGS };
  }
}

export function saveLudoSettings(settings: LudoSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LUDO_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadLudoStats(): LudoStats {
  if (typeof window === 'undefined') return { ...DEFAULT_LUDO_STATS };
  try {
    const raw = window.localStorage.getItem(LUDO_STATS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LUDO_STATS };
    const parsed = JSON.parse(raw) as Partial<LudoStats>;
    return {
      matchesPlayed: Number.isFinite(parsed.matchesPlayed) ? Math.max(0, Number(parsed.matchesPlayed)) : 0,
      humanWins: Number.isFinite(parsed.humanWins) ? Math.max(0, Number(parsed.humanWins)) : 0,
      captures: Number.isFinite(parsed.captures) ? Math.max(0, Number(parsed.captures)) : 0,
      sixesRolled: Number.isFinite(parsed.sixesRolled) ? Math.max(0, Number(parsed.sixesRolled)) : 0,
    };
  } catch {
    return { ...DEFAULT_LUDO_STATS };
  }
}

export function saveLudoStats(stats: LudoStats): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LUDO_STATS_STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage quota issues
  }
}

export interface Coord {
  r: number;
  c: number;
}

export const COLOR_ORDER: LudoColor[] = ['red', 'green', 'yellow', 'blue'];

export const COLOR_THEME: Record<
  LudoColor,
  {
    label: string;
    primary: string;
    dark: string;
    light: string;
    softBg: string;
    border: string;
    ring: string;
    text: string;
  }
> = {
  red: {
    label: 'Ruby Red',
    primary: '#E11D48',
    dark: '#9F1239',
    light: '#FDA4AF',
    softBg: 'rgba(225, 29, 72, 0.14)',
    border: 'rgba(225, 29, 72, 0.55)',
    ring: '#FB7185',
    text: '#FECDD3',
  },
  green: {
    label: 'Emerald',
    primary: '#10B981',
    dark: '#047857',
    light: '#6EE7B7',
    softBg: 'rgba(16, 185, 129, 0.14)',
    border: 'rgba(16, 185, 129, 0.55)',
    ring: '#34D399',
    text: '#A7F3D0',
  },
  yellow: {
    label: 'Royal Gold',
    primary: '#F59E0B',
    dark: '#B45309',
    light: '#FDE68A',
    softBg: 'rgba(245, 158, 11, 0.16)',
    border: 'rgba(245, 158, 11, 0.6)',
    ring: '#FBBF24',
    text: '#FEF3C7',
  },
  blue: {
    label: 'Sapphire',
    primary: '#2563EB',
    dark: '#1D4ED8',
    light: '#93C5FD',
    softBg: 'rgba(37, 99, 235, 0.16)',
    border: 'rgba(37, 99, 235, 0.55)',
    ring: '#60A5FA',
    text: '#BFDBFE',
  },
};

export const START_RING_INDEX: Record<LudoColor, number> = {
  red: 0,
  green: 13,
  yellow: 26,
  blue: 39,
};

/**
 * 52-cell clockwise outer track on a 15x15 Ludo grid (0..14 rows & cols).
 */
export const MAIN_TRACK_COORDS: Coord[] = [
  // 0..4 (Red arm top row, moving right)
  { r: 6, c: 1 },
  { r: 6, c: 2 },
  { r: 6, c: 3 },
  { r: 6, c: 4 },
  { r: 6, c: 5 },
  // 5..10 (Top-left column, moving up)
  { r: 5, c: 6 },
  { r: 4, c: 6 },
  { r: 3, c: 6 },
  { r: 2, c: 6 },
  { r: 1, c: 6 },
  { r: 0, c: 6 },
  // 11..12 (Top edge)
  { r: 0, c: 7 },
  { r: 0, c: 8 },
  // 13..17 (Green arm right column, moving down)
  { r: 1, c: 8 },
  { r: 2, c: 8 },
  { r: 3, c: 8 },
  { r: 4, c: 8 },
  { r: 5, c: 8 },
  // 18..23 (Right-top row, moving right)
  { r: 6, c: 9 },
  { r: 6, c: 10 },
  { r: 6, c: 11 },
  { r: 6, c: 12 },
  { r: 6, c: 13 },
  { r: 6, c: 14 },
  // 24..25 (Right edge)
  { r: 7, c: 14 },
  { r: 8, c: 14 },
  // 26..30 (Yellow arm bottom row, moving left)
  { r: 8, c: 13 },
  { r: 8, c: 12 },
  { r: 8, c: 11 },
  { r: 8, c: 10 },
  { r: 8, c: 9 },
  // 31..36 (Bottom-right column, moving down)
  { r: 9, c: 8 },
  { r: 10, c: 8 },
  { r: 11, c: 8 },
  { r: 12, c: 8 },
  { r: 13, c: 8 },
  { r: 14, c: 8 },
  // 37..38 (Bottom edge)
  { r: 14, c: 7 },
  { r: 14, c: 6 },
  // 39..43 (Blue arm left column, moving up)
  { r: 13, c: 6 },
  { r: 12, c: 6 },
  { r: 11, c: 6 },
  { r: 10, c: 6 },
  { r: 9, c: 6 },
  // 44..49 (Left-bottom row, moving left)
  { r: 8, c: 5 },
  { r: 8, c: 4 },
  { r: 8, c: 3 },
  { r: 8, c: 2 },
  { r: 8, c: 1 },
  { r: 8, c: 0 },
  // 50..51 (Left edge)
  { r: 7, c: 0 },
  { r: 6, c: 0 },
];

export const HOME_LANE_COORDS: Record<LudoColor, Coord[]> = {
  red: [
    { r: 7, c: 1 },
    { r: 7, c: 2 },
    { r: 7, c: 3 },
    { r: 7, c: 4 },
    { r: 7, c: 5 },
  ],
  green: [
    { r: 1, c: 7 },
    { r: 2, c: 7 },
    { r: 3, c: 7 },
    { r: 4, c: 7 },
    { r: 5, c: 7 },
  ],
  yellow: [
    { r: 7, c: 13 },
    { r: 7, c: 12 },
    { r: 7, c: 11 },
    { r: 7, c: 10 },
    { r: 7, c: 9 },
  ],
  blue: [
    { r: 13, c: 7 },
    { r: 12, c: 7 },
    { r: 11, c: 7 },
    { r: 10, c: 7 },
    { r: 9, c: 7 },
  ],
};

/**
 * Exact visual spots for tokens inside each quadrant yard (row/col in 15x15 space).
 */
export const YARD_TOKEN_SPOTS: Record<LudoColor, Coord[]> = {
  red: [
    { r: 1.65, c: 1.65 },
    { r: 1.65, c: 3.35 },
    { r: 3.35, c: 1.65 },
    { r: 3.35, c: 3.35 },
  ],
  green: [
    { r: 1.65, c: 10.65 },
    { r: 1.65, c: 12.35 },
    { r: 3.35, c: 10.65 },
    { r: 3.35, c: 12.35 },
  ],
  yellow: [
    { r: 10.65, c: 10.65 },
    { r: 10.65, c: 12.35 },
    { r: 12.35, c: 10.65 },
    { r: 12.35, c: 12.35 },
  ],
  blue: [
    { r: 10.65, c: 1.65 },
    { r: 10.65, c: 3.35 },
    { r: 12.35, c: 1.65 },
    { r: 12.35, c: 3.35 },
  ],
};

/**
 * Exact resting coordinates inside each player's Center Home Triangle (steps === 56).
 */
export const HOME_GOAL_COORD: Record<LudoColor, Coord> = {
  red: { r: 7, c: 6.2 },
  green: { r: 6.2, c: 7 },
  yellow: { r: 7, c: 7.8 },
  blue: { r: 7.8, c: 7 },
};

/**
 * Safe squares on the 52-cell ring: 4 colored starts + 4 star checkpoints.
 */
export const SAFE_RING_INDICES = new Set<number>([0, 8, 13, 21, 26, 34, 39, 47]);
export const STAR_RING_INDICES = new Set<number>([8, 21, 34, 47]);
