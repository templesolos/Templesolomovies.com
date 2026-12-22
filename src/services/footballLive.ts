import { resolveApiUrl } from './cloudinary';
import { safeReadJson } from '../utils/safeJson';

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
  cacheTtlMs?: number;
  warnings: string[];
}

const FINISHED_STATUSES = new Set(['FT', 'AET', 'PEN']);

export function isFinishedMatchStatus(statusShort: string): boolean {
  return FINISHED_STATUSES.has(statusShort.trim().toUpperCase());
}

export function buildYouTubeHighlightUrl(
  match: Pick<FootballMatchItem, 'home' | 'away' | 'league' | 'kickoffIso' | 'youtubeHighlightUrl'>
): string {
  if (match.youtubeHighlightUrl) {
    try {
      const parsed = new URL(match.youtubeHighlightUrl);
      if (parsed.protocol === 'https:' && parsed.hostname.endsWith('youtube.com')) {
        return parsed.toString();
      }
    } catch {
      // Fall through to freshly constructed URL
    }
  }
  const parts = [`${match.home.name} vs ${match.away.name}`, 'highlights'];
  if (match.league && match.league.trim() && match.league.trim().toLowerCase() !== 'football') {
    parts.push(match.league.trim());
  }
  if (match.kickoffIso && /^\d{4}-\d{2}-\d{2}/.test(match.kickoffIso.trim())) {
    parts.push(match.kickoffIso.trim().slice(0, 10));
  }
  const query = parts.join(' ').replace(/\s+/g, ' ').trim();
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

export async function fetchFootballLiveData(forceRefresh = false): Promise<FootballLivePayload> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 14000);
  try {
    const query = forceRefresh ? '?refresh=1' : '';
    const res = await fetch(resolveApiUrl(`/api/football-live${query}`), {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await safeReadJson<FootballLivePayload>(res);
    return {
      configured: {
        apiFootball: Boolean(data?.configured?.apiFootball),
      },
      liveMatches: Array.isArray(data?.liveMatches) ? data.liveMatches : [],
      upcomingFixtures: Array.isArray(data?.upcomingFixtures) ? data.upcomingFixtures : [],
      finishedMatches: Array.isArray(data?.finishedMatches) ? data.finishedMatches : [],
      fetchedAt: typeof data?.fetchedAt === 'string' ? data.fetchedAt : new Date().toISOString(),
      cacheTtlMs: data?.cacheTtlMs,
      warnings: Array.isArray(data?.warnings) ? data.warnings : [],
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function matchesLeagueFilter(text: string, filter: string): boolean {
  if (!filter || filter === 'All Leagues') return true;
  const hay = text.toLowerCase();
  if (filter === 'Premier League') return hay.includes('premier league') || hay.includes('england: premier');
  if (filter === 'Champions League') return hay.includes('champions league') || hay.includes('uefa champions');
  if (filter === 'La Liga') return hay.includes('la liga') || hay.includes('laliga') || hay.includes('spain: la liga');
  if (filter === 'Serie A') return hay.includes('serie a');
  if (filter === 'Bundesliga') return hay.includes('bundesliga');
  if (filter === 'AFCON & CAF') {
    return hay.includes('africa') || hay.includes('afcon') || hay.includes('caf') || hay.includes('nigeria') || hay.includes('egypt') || hay.includes('morocco');
  }
  return hay.includes(filter.toLowerCase());
}
