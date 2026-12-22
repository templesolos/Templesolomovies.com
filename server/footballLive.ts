import type { Express, Request, Response } from 'express';

export interface FootballMatchTeam {
  name: string;
  logo: string;
}

export interface FootballMatchItem {
  id: string;
  league: string;
  country: string;
  leagueLogo: string;
  statusShort: string;
  statusLong: string;
  elapsed: number | null;
  kickoffIso: string;
  venue: string;
  home: FootballMatchTeam;
  away: FootballMatchTeam;
  homeGoals: number | null;
  awayGoals: number | null;
  youtubeHighlightUrl: string;
}

export interface FootballLivePayload {
  configured: {
    apiFootball: boolean;
  };
  liveMatches: FootballMatchItem[];
  upcomingFixtures: FootballMatchItem[];
  finishedMatches: FootballMatchItem[];
  fetchedAt: string;
  cacheTtlMs: number;
  warnings: string[];
}

const API_FOOTBALL_BASE = 'https://v3.football.api-sports.io';
const FINISHED_STATUSES = new Set(['FT', 'AET', 'PEN']);

// Cache aggressively so API-Football's 100 req/day free tier stays healthy for all users.
const LIVE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const FIXTURES_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const FORCE_REFRESH_MIN_GAP_MS = 3 * 60 * 1000; // Prevent quota exhaustion from rapid refreshes
const FETCH_TIMEOUT_MS = 9000;

let cachedLive: { data: FootballMatchItem[]; fetchedAt: number } | null = null;
let cachedDayFixtures: {
  dateKey: string;
  upcoming: FootballMatchItem[];
  finished: FootballMatchItem[];
  fetchedAt: number;
} | null = null;
let lastForcedAt = 0;

export function sanitizeHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function isFinishedMatchStatus(statusShort: string): boolean {
  return FINISHED_STATUSES.has(statusShort.trim().toUpperCase());
}

export function buildYouTubeHighlightUrl(
  homeName: string,
  awayName: string,
  league?: string,
  kickoffIso?: string
): string {
  const parts = [`${homeName} vs ${awayName}`, 'highlights'];
  if (league && league.trim() && league.trim().toLowerCase() !== 'football') {
    parts.push(league.trim());
  }
  if (kickoffIso && /^\d{4}-\d{2}-\d{2}/.test(kickoffIso.trim())) {
    parts.push(kickoffIso.trim().slice(0, 10));
  }
  const query = parts.join(' ').replace(/\s+/g, ' ').trim();
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

function toSafeText(value: unknown, fallback = '', maxLen = 120): string {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, maxLen) || fallback;
}

function toFiniteNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function mapApiFootballFixture(raw: unknown): FootballMatchItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const fixture = (item.fixture && typeof item.fixture === 'object'
    ? item.fixture
    : {}) as Record<string, unknown>;
  const status = (fixture.status && typeof fixture.status === 'object'
    ? fixture.status
    : {}) as Record<string, unknown>;
  const venue = (fixture.venue && typeof fixture.venue === 'object'
    ? fixture.venue
    : {}) as Record<string, unknown>;
  const league = (item.league && typeof item.league === 'object'
    ? item.league
    : {}) as Record<string, unknown>;
  const teams = (item.teams && typeof item.teams === 'object'
    ? item.teams
    : {}) as Record<string, unknown>;
  const home = (teams.home && typeof teams.home === 'object'
    ? teams.home
    : {}) as Record<string, unknown>;
  const away = (teams.away && typeof teams.away === 'object'
    ? teams.away
    : {}) as Record<string, unknown>;
  const goals = (item.goals && typeof item.goals === 'object'
    ? item.goals
    : {}) as Record<string, unknown>;

  const fixtureId = fixture.id;
  if (typeof fixtureId !== 'number' && typeof fixtureId !== 'string') return null;

  const homeName = toSafeText(home.name, '', 80);
  const awayName = toSafeText(away.name, '', 80);
  if (!homeName || !awayName) return null;

  const leagueName = toSafeText(league.name, 'Football', 80);
  const statusShort = toSafeText(status.short, 'NS', 12);
  const kickoffIso = toSafeText(fixture.date, '', 48);

  return {
    id: String(fixtureId),
    league: leagueName,
    country: toSafeText(league.country, '', 60),
    leagueLogo: sanitizeHttpsUrl(league.logo),
    statusShort,
    statusLong: toSafeText(status.long, 'Scheduled', 48),
    elapsed: toFiniteNumberOrNull(status.elapsed),
    kickoffIso,
    venue: toSafeText(venue.name, '', 90),
    home: {
      name: homeName,
      logo: sanitizeHttpsUrl(home.logo),
    },
    away: {
      name: awayName,
      logo: sanitizeHttpsUrl(away.logo),
    },
    homeGoals: toFiniteNumberOrNull(goals.home),
    awayGoals: toFiniteNumberOrNull(goals.away),
    youtubeHighlightUrl: buildYouTubeHighlightUrl(homeName, awayName, leagueName, kickoffIso),
  };
}

async function fetchJsonWithTimeout(
  url: string,
  headers?: Record<string, string>
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    return { ok: res.ok, status: res.status, data: parsed };
  } finally {
    clearTimeout(timer);
  }
}

async function loadApiFootballLive(
  apiKey: string,
  forceRefresh: boolean,
  warnings: string[]
): Promise<FootballMatchItem[]> {
  const now = Date.now();
  if (!forceRefresh && cachedLive && now - cachedLive.fetchedAt < LIVE_CACHE_TTL_MS) {
    return cachedLive.data;
  }

  try {
    const res = await fetchJsonWithTimeout(`${API_FOOTBALL_BASE}/fixtures?live=all`, {
      'x-apisports-key': apiKey,
    });
    if (!res.ok) {
      warnings.push(`API-Football live scores returned HTTP ${res.status}`);
      return cachedLive?.data || [];
    }
    const payload = res.data as { response?: unknown } | null;
    const rows = Array.isArray(payload?.response) ? payload.response : [];
    const mapped = rows
      .map(mapApiFootballFixture)
      .filter((item): item is FootballMatchItem => item !== null)
      .slice(0, 60);

    cachedLive = { data: mapped, fetchedAt: now };
    return mapped;
  } catch (err) {
    warnings.push(
      `API-Football live fetch unavailable (${err instanceof Error ? err.message.slice(0, 60) : 'network error'})`
    );
    return cachedLive?.data || [];
  }
}

async function loadApiFootballDayFixtures(
  apiKey: string,
  forceRefresh: boolean,
  warnings: string[]
): Promise<{ upcoming: FootballMatchItem[]; finished: FootballMatchItem[] }> {
  const now = Date.now();
  const dateKey = getTodayDateKey();
  if (
    !forceRefresh &&
    cachedDayFixtures &&
    cachedDayFixtures.dateKey === dateKey &&
    now - cachedDayFixtures.fetchedAt < FIXTURES_CACHE_TTL_MS
  ) {
    return {
      upcoming: cachedDayFixtures.upcoming,
      finished: cachedDayFixtures.finished,
    };
  }

  try {
    const res = await fetchJsonWithTimeout(`${API_FOOTBALL_BASE}/fixtures?date=${dateKey}`, {
      'x-apisports-key': apiKey,
    });
    if (!res.ok) {
      warnings.push(`API-Football fixtures returned HTTP ${res.status}`);
      return {
        upcoming: cachedDayFixtures?.upcoming || [],
        finished: cachedDayFixtures?.finished || [],
      };
    }
    const payload = res.data as { response?: unknown } | null;
    const rows = Array.isArray(payload?.response) ? payload.response : [];
    const allMapped = rows
      .map(mapApiFootballFixture)
      .filter((item): item is FootballMatchItem => item !== null);

    const upcoming = allMapped
      .filter((item) => !isFinishedMatchStatus(item.statusShort))
      .sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso))
      .slice(0, 60);

    const finished = allMapped
      .filter((item) => isFinishedMatchStatus(item.statusShort))
      .sort((a, b) => b.kickoffIso.localeCompare(a.kickoffIso))
      .slice(0, 60);

    cachedDayFixtures = { dateKey, upcoming, finished, fetchedAt: now };
    return { upcoming, finished };
  } catch (err) {
    warnings.push(
      `API-Football fixtures unavailable (${err instanceof Error ? err.message.slice(0, 60) : 'network error'})`
    );
    return {
      upcoming: cachedDayFixtures?.upcoming || [],
      finished: cachedDayFixtures?.finished || [],
    };
  }
}

export function attachFootballLiveRoutes(app: Express): void {
  app.get('/api/football-live', async (req: Request, res: Response) => {
    const apiFootballKey = (process.env.API_FOOTBALL_KEY || '').trim();
    const configured = {
      apiFootball: Boolean(apiFootballKey),
    };

    const wantsRefresh = req.query.refresh === '1';
    const now = Date.now();
    const allowForceRefresh = wantsRefresh && now - lastForcedAt >= FORCE_REFRESH_MIN_GAP_MS;
    if (allowForceRefresh) {
      lastForcedAt = now;
    }

    const warnings: string[] = [];

    const [liveMatches, dayFixtures] = await Promise.all([
      apiFootballKey ? loadApiFootballLive(apiFootballKey, allowForceRefresh, warnings) : Promise.resolve([]),
      apiFootballKey
        ? loadApiFootballDayFixtures(apiFootballKey, allowForceRefresh, warnings)
        : Promise.resolve({ upcoming: [], finished: [] }),
    ]);

    const payload: FootballLivePayload = {
      configured,
      liveMatches,
      upcomingFixtures: dayFixtures.upcoming,
      finishedMatches: dayFixtures.finished,
      fetchedAt: new Date().toISOString(),
      cacheTtlMs: LIVE_CACHE_TTL_MS,
      warnings,
    };

    res.setHeader(
      'Cache-Control',
      configured.apiFootball
        ? 'public, max-age=180, stale-while-revalidate=600'
        : 'no-store'
    );
    res.status(200).json(payload);
  });
}

export function __resetFootballLiveCacheForTests(): void {
  cachedLive = null;
  cachedDayFixtures = null;
  lastForcedAt = 0;
}
