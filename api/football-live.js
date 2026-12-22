const API_FOOTBALL_BASE = 'https://v3.football.api-sports.io';
const FINISHED_STATUSES = new Set(['FT', 'AET', 'PEN']);

const LIVE_CACHE_TTL_MS = 10 * 60 * 1000;
const FIXTURES_CACHE_TTL_MS = 30 * 60 * 1000;
const FETCH_TIMEOUT_MS = 9000;

let cachedLive = null;
let cachedDayFixtures = null;

function sanitizeHttpsUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function isFinishedMatchStatus(statusShort) {
  return FINISHED_STATUSES.has(String(statusShort || '').trim().toUpperCase());
}

function buildYouTubeHighlightUrl(homeName, awayName, league, kickoffIso) {
  const parts = [`${homeName} vs ${awayName}`, 'highlights'];
  if (league && String(league).trim() && String(league).trim().toLowerCase() !== 'football') {
    parts.push(String(league).trim());
  }
  if (kickoffIso && /^\d{4}-\d{2}-\d{2}/.test(String(kickoffIso).trim())) {
    parts.push(String(kickoffIso).trim().slice(0, 10));
  }
  const query = parts.join(' ').replace(/\s+/g, ' ').trim();
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

function toSafeText(value, fallback = '', maxLen = 120) {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, maxLen) || fallback;
}

function toFiniteNumberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function getTodayDateKey() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
}

function mapFixture(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const fixture = raw.fixture && typeof raw.fixture === 'object' ? raw.fixture : {};
  const status = fixture.status && typeof fixture.status === 'object' ? fixture.status : {};
  const venue = fixture.venue && typeof fixture.venue === 'object' ? fixture.venue : {};
  const league = raw.league && typeof raw.league === 'object' ? raw.league : {};
  const teams = raw.teams && typeof raw.teams === 'object' ? raw.teams : {};
  const home = teams.home && typeof teams.home === 'object' ? teams.home : {};
  const away = teams.away && typeof teams.away === 'object' ? teams.away : {};
  const goals = raw.goals && typeof raw.goals === 'object' ? raw.goals : {};

  if (typeof fixture.id !== 'number' && typeof fixture.id !== 'string') return null;
  const homeName = toSafeText(home.name, '', 80);
  const awayName = toSafeText(away.name, '', 80);
  if (!homeName || !awayName) return null;

  const leagueName = toSafeText(league.name, 'Football', 80);
  const statusShort = toSafeText(status.short, 'NS', 12);
  const kickoffIso = toSafeText(fixture.date, '', 48);

  return {
    id: String(fixture.id),
    league: leagueName,
    country: toSafeText(league.country, '', 60),
    leagueLogo: sanitizeHttpsUrl(league.logo),
    statusShort,
    statusLong: toSafeText(status.long, 'Scheduled', 48),
    elapsed: toFiniteNumberOrNull(status.elapsed),
    kickoffIso,
    venue: toSafeText(venue.name, '', 90),
    home: { name: homeName, logo: sanitizeHttpsUrl(home.logo) },
    away: { name: awayName, logo: sanitizeHttpsUrl(away.logo) },
    homeGoals: toFiniteNumberOrNull(goals.home),
    awayGoals: toFiniteNumberOrNull(goals.away),
    youtubeHighlightUrl: buildYouTubeHighlightUrl(homeName, awayName, leagueName, kickoffIso),
  };
}

async function fetchJson(url, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiFootballKey = String(process.env.API_FOOTBALL_KEY || '').trim();
  const configured = { apiFootball: Boolean(apiFootballKey) };
  const warnings = [];
  const now = Date.now();
  const dateKey = getTodayDateKey();

  const loadLive = async () => {
    if (!apiFootballKey) return [];
    if (cachedLive && now - cachedLive.fetchedAt < LIVE_CACHE_TTL_MS) return cachedLive.data;
    try {
      const r = await fetchJson(`${API_FOOTBALL_BASE}/fixtures?live=all`, {
        'x-apisports-key': apiFootballKey,
      });
      if (!r.ok) {
        warnings.push(`API-Football live scores returned HTTP ${r.status}`);
        return cachedLive?.data || [];
      }
      const rows = Array.isArray(r.data?.response) ? r.data.response : [];
      const mapped = rows.map(mapFixture).filter(Boolean).slice(0, 60);
      cachedLive = { data: mapped, fetchedAt: now };
      return mapped;
    } catch {
      warnings.push('API-Football live feed unavailable.');
      return cachedLive?.data || [];
    }
  };

  const loadDayFixtures = async () => {
    if (!apiFootballKey) return { upcoming: [], finished: [] };
    if (
      cachedDayFixtures &&
      cachedDayFixtures.dateKey === dateKey &&
      now - cachedDayFixtures.fetchedAt < FIXTURES_CACHE_TTL_MS
    ) {
      return { upcoming: cachedDayFixtures.upcoming, finished: cachedDayFixtures.finished };
    }
    try {
      const r = await fetchJson(`${API_FOOTBALL_BASE}/fixtures?date=${dateKey}`, {
        'x-apisports-key': apiFootballKey,
      });
      if (!r.ok) {
        warnings.push(`API-Football fixtures returned HTTP ${r.status}`);
        return {
          upcoming: cachedDayFixtures?.upcoming || [],
          finished: cachedDayFixtures?.finished || [],
        };
      }
      const rows = Array.isArray(r.data?.response) ? r.data.response : [];
      const allMapped = rows.map(mapFixture).filter(Boolean);
      const upcoming = allMapped
        .filter((m) => !isFinishedMatchStatus(m.statusShort))
        .sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso))
        .slice(0, 60);
      const finished = allMapped
        .filter((m) => isFinishedMatchStatus(m.statusShort))
        .sort((a, b) => b.kickoffIso.localeCompare(a.kickoffIso))
        .slice(0, 60);

      cachedDayFixtures = { dateKey, upcoming, finished, fetchedAt: now };
      return { upcoming, finished };
    } catch {
      warnings.push('API-Football fixtures unavailable.');
      return {
        upcoming: cachedDayFixtures?.upcoming || [],
        finished: cachedDayFixtures?.finished || [],
      };
    }
  };

  const [liveMatches, dayFixtures] = await Promise.all([loadLive(), loadDayFixtures()]);

  res.setHeader(
    'Cache-Control',
    configured.apiFootball
      ? 'public, max-age=180, stale-while-revalidate=600'
      : 'no-store'
  );

  return res.status(200).json({
    configured,
    liveMatches,
    upcomingFixtures: dayFixtures.upcoming,
    finishedMatches: dayFixtures.finished,
    fetchedAt: new Date().toISOString(),
    cacheTtlMs: LIVE_CACHE_TTL_MS,
    warnings,
  });
}
