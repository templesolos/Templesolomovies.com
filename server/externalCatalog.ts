import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type { Movie, MovieGenre, MovieQuality, UpcomingMovie } from '../src/types/cinema.ts';

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';
const ARCHIVE_SEARCH_URL = 'https://archive.org/advancedsearch.php';
const ARCHIVE_METADATA_URL = 'https://archive.org/metadata';

const CATALOG_TTL_MS = 30 * 60 * 1000;
const SEARCH_TTL_MS = 10 * 60 * 1000;
const DETAIL_TTL_MS = 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 80;

const TMDB_GENRE_MAP: Record<number, MovieGenre> = {
  28: 'Action',
  12: 'Action',
  16: 'Animation',
  35: 'Comedy',
  80: 'Thriller',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Comedy',
  14: 'Sci-Fi',
  36: 'Drama',
  27: 'Horror',
  10402: 'Music',
  9648: 'Mystery',
  10749: 'Drama',
  878: 'Sci-Fi',
  10770: 'Drama',
  53: 'Thriller',
  10752: 'Action',
  37: 'Action',
};

const TMDB_LANGUAGE_MAP: Record<string, string> = {
  en: 'English',
  ko: 'Korean',
  ja: 'Japanese',
  fr: 'French',
  es: 'Spanish',
  hi: 'Hindi',
  yo: 'Yoruba',
  ig: 'Igbo',
  ha: 'Hausa',
  zh: 'Chinese',
  pt: 'Portuguese',
};

export interface ExternalCatalogPayload {
  archiveMovies: Movie[];
  tmdbTrending: Movie[];
  tmdbKdramas: Movie[];
  tmdbUpcoming: UpcomingMovie[];
  tmdbConfigured: boolean;
  fetchedAt: string;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const SNAPSHOT_FILE = path.join(process.cwd(), 'storage', '.cache', 'external-catalog-snapshot.json');

let catalogCache: CacheEntry<ExternalCatalogPayload> | null = null;
let lastGoodCatalog: ExternalCatalogPayload | null = null;
let diskSnapshotLoaded = false;
const searchCache = new Map<string, CacheEntry<{ movies: Movie[]; tmdbConfigured: boolean }>>();
const tmdbDetailCache = new Map<string, CacheEntry<Movie>>();

function loadDiskSnapshot(): ExternalCatalogPayload | null {
  if (diskSnapshotLoaded) return lastGoodCatalog;
  diskSnapshotLoaded = true;
  if (process.env.NODE_TEST_CONTEXT) return null;
  try {
    if (!fs.existsSync(SNAPSHOT_FILE)) return null;
    const raw = fs.readFileSync(SNAPSHOT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ExternalCatalogPayload>;
    if (!parsed || typeof parsed !== 'object') return null;
    const snapshot: ExternalCatalogPayload = {
      archiveMovies: Array.isArray(parsed.archiveMovies) ? parsed.archiveMovies : [],
      tmdbTrending: Array.isArray(parsed.tmdbTrending) ? parsed.tmdbTrending : [],
      tmdbKdramas: Array.isArray(parsed.tmdbKdramas) ? parsed.tmdbKdramas : [],
      tmdbUpcoming: Array.isArray(parsed.tmdbUpcoming) ? parsed.tmdbUpcoming : [],
      tmdbConfigured: Boolean(parsed.tmdbConfigured),
      fetchedAt: typeof parsed.fetchedAt === 'string' ? parsed.fetchedAt : new Date().toISOString(),
    };
    if (
      snapshot.tmdbTrending.length > 0 ||
      snapshot.tmdbKdramas.length > 0 ||
      snapshot.tmdbUpcoming.length > 0 ||
      snapshot.archiveMovies.length > 0
    ) {
      lastGoodCatalog = snapshot;
    }
    return lastGoodCatalog;
  } catch {
    return null;
  }
}

function persistDiskSnapshot(payload: ExternalCatalogPayload): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  if (
    payload.tmdbTrending.length === 0 &&
    payload.tmdbKdramas.length === 0 &&
    payload.tmdbUpcoming.length === 0 &&
    payload.archiveMovies.length === 0
  ) {
    return;
  }
  try {
    const dir = path.dirname(SNAPSHOT_FILE);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(payload), 'utf8');
  } catch {
    // Ignore read-only filesystem errors
  }
}

function trimMapCache<T>(map: Map<string, CacheEntry<T>>) {
  if (map.size <= MAX_CACHE_ENTRIES) return;
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (v.expiresAt <= now) map.delete(k);
  }
  while (map.size > MAX_CACHE_ENTRIES) {
    const firstKey = map.keys().next().value;
    if (!firstKey) break;
    map.delete(firstKey);
  }
}

export function stripHtmlAndClamp(raw: unknown, maxLen: number, fallback = ''): string {
  if (raw === null || raw === undefined) return fallback;
  const text = Array.isArray(raw) ? raw.join(', ') : String(raw);
  const cleaned = text
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trim()}…` : cleaned;
}

function formatRuntimeMinutes(minutesRaw: unknown): string {
  const mins = Number(minutesRaw);
  if (!Number.isFinite(mins) || mins <= 0) return '1h 45m';
  const total = Math.round(mins);
  const hours = Math.floor(total / 60);
  const rem = total % 60;
  if (hours <= 0) return `${rem}m`;
  return `${hours}h ${String(rem).padStart(2, '0')}m`;
}

function formatSecondsDuration(secondsOrTime: unknown): string {
  if (typeof secondsOrTime === 'string') {
    const trimmed = secondsOrTime.trim();
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed)) {
      const parts = trimmed.split(':').map((n) => Number(n));
      if (parts.length === 3) {
        return formatRuntimeMinutes(parts[0] * 60 + parts[1]);
      }
      if (parts.length === 2) {
        return formatRuntimeMinutes(parts[0]);
      }
    }
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      return formatRuntimeMinutes(numeric / 60);
    }
  } else if (typeof secondsOrTime === 'number' && Number.isFinite(secondsOrTime) && secondsOrTime > 0) {
    return formatRuntimeMinutes(secondsOrTime / 60);
  }
  return '1h 32m';
}

export function mapArchiveGenre(subjects: unknown, title = ''): { genre: MovieGenre; genres: string[] } {
  const rawList = Array.isArray(subjects) ? subjects : typeof subjects === 'string' ? [subjects] : [];
  const combined = `${rawList.join(' ')} ${title}`.toLowerCase();
  const matched: MovieGenre[] = [];

  if (/sci-?fi|science fiction|space|alien|mars|robot/.test(combined)) matched.push('Sci-Fi');
  if (/horror|zombie|vampire|dracula|ghost|nosferatu|terror/.test(combined)) matched.push('Horror');
  if (/comedy|chaplin|keaton|farce|humor|laugh/.test(combined)) matched.push('Comedy');
  if (/action|adventure|western|martial|sword|war/.test(combined)) matched.push('Action');
  if (/thriller|noir|suspense|crime|detective/.test(combined)) matched.push('Thriller');
  if (/mystery|sherlock|clue/.test(combined)) matched.push('Mystery');
  if (/documentary|history|nature|biography/.test(combined)) matched.push('Documentary');
  if (/animat|cartoon|anime/.test(combined)) matched.push('Animation');
  if (/music|concert|jazz|musical/.test(combined)) matched.push('Music');
  if (/nollywood|nigeria|lagos/.test(combined)) matched.push('Nollywood');
  if (/\b(ai movie|ai cinema|ai film|ai-generated|generative ai|neural film)\b/.test(combined)) matched.push('AI Movies');
  if (/drama|romance/.test(combined)) matched.push('Drama');

  if (matched.length === 0) {
    matched.push('Drama');
  }
  return {
    genre: matched[0],
    genres: Array.from(new Set(matched)),
  };
}

export interface ArchiveFileEntry {
  name?: string;
  format?: string;
  size?: string | number;
  length?: string | number;
  height?: string | number;
  source?: string;
}

export function selectBestArchiveMp4(
  identifier: string,
  files: ArchiveFileEntry[]
): {
  videoUrl: string;
  fileName: string;
  fileSizeBytes: number;
  duration: string;
  quality: MovieQuality;
} | null {
  if (!identifier || !Array.isArray(files) || files.length === 0) return null;

  const mp4Candidates = files.filter((f) => {
    if (!f || typeof f.name !== 'string') return false;
    const nameLower = f.name.toLowerCase();
    if (!nameLower.endsWith('.mp4')) return false;
    if (nameLower.includes('_512kb.mp4') && files.some((other) => {
      const o = (other.name || '').toLowerCase();
      return o.endsWith('.mp4') && !o.includes('_512kb.mp4');
    })) {
      return false;
    }
    const size = Number(f.size || 0);
    return !Number.isFinite(size) || size === 0 || size >= 500_000;
  });

  if (mp4Candidates.length === 0) return null;

  const scored = [...mp4Candidates].sort((a, b) => {
    const aH = Number(a.height || 0);
    const bH = Number(b.height || 0);
    const aScore =
      (a.format === 'MPEG4' ? 40 : a.format === 'h.264 IA' || a.format === 'h.264' ? 30 : 10) +
      (aH >= 720 && aH <= 1080 ? 25 : aH >= 480 ? 15 : 0);
    const bScore =
      (b.format === 'MPEG4' ? 40 : b.format === 'h.264 IA' || b.format === 'h.264' ? 30 : 10) +
      (bH >= 720 && bH <= 1080 ? 25 : bH >= 480 ? 15 : 0);
    if (bScore !== aScore) return bScore - aScore;
    return Number(b.size || 0) - Number(a.size || 0);
  });

  const best = scored[0];
  if (!best?.name) return null;

  const encodedPath = best.name
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const height = Number(best.height || 0);
  const quality: MovieQuality =
    height >= 2160
      ? '4K UHD'
      : height >= 1080
        ? '1080p HD'
        : height >= 720
          ? '720p HD'
          : height >= 480
            ? '480p HD'
            : '720p HD';

  const sizeBytes = Number(best.size || 0);

  return {
    videoUrl: `https://archive.org/download/${encodeURIComponent(identifier)}/${encodedPath}`,
    fileName: best.name.split('/').pop() || `${identifier}.mp4`,
    fileSizeBytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 140 * 1024 * 1024,
    duration: formatSecondsDuration(best.length),
    quality,
  };
}

function getTmdbAuthConfig(): { apiKey: string; readToken: string; configured: boolean } {
  const apiKey = (process.env.TMDB_API_KEY || '').trim();
  const readToken = (process.env.TMDB_READ_ACCESS_TOKEN || '').trim();
  return {
    apiKey,
    readToken,
    configured: Boolean(apiKey || readToken),
  };
}

async function fetchJsonWithTimeout<T>(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'TempleCinema/1.0 (+https://templesolosmovies.com)',
        ...(init.headers || {}),
      },
    });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTmdbJson<T>(endpointPath: string, params: Record<string, string> = {}): Promise<T | null> {
  const auth = getTmdbAuthConfig();
  if (!auth.configured) return null;

  const url = new URL(`${TMDB_BASE_URL}${endpointPath}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }

  const headers: Record<string, string> = {};
  if (auth.readToken) {
    headers.Authorization = `Bearer ${auth.readToken}`;
  } else if (auth.apiKey) {
    url.searchParams.set('api_key', auth.apiKey);
  }

  return fetchJsonWithTimeout<T>(url.toString(), { headers }, 8000);
}

interface TmdbVideoItem {
  site?: string;
  type?: string;
  key?: string;
  official?: boolean;
}

interface TmdbRawMovie {
  id?: number;
  title?: string;
  original_title?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  vote_average?: number;
  popularity?: number;
  genre_ids?: number[];
  genres?: Array<{ id?: number; name?: string }>;
  original_language?: string;
  runtime?: number;
  adult?: boolean;
  production_countries?: Array<{ name?: string; iso_3166_1?: string }>;
  videos?: { results?: TmdbVideoItem[] };
  credits?: { crew?: Array<{ job?: string; name?: string }> };
}

export function extractBestTmdbTrailerUrl(videos?: { results?: TmdbVideoItem[] }): string | undefined {
  const list = videos?.results;
  if (!Array.isArray(list) || list.length === 0) return undefined;

  const yt = list.filter((v) => v?.site === 'YouTube' && typeof v.key === 'string' && /^[A-Za-z0-9_-]{6,20}$/.test(v.key));
  if (yt.length === 0) return undefined;

  const scored = [...yt].sort((a, b) => {
    const score = (item: TmdbVideoItem) =>
      (item.type === 'Trailer' ? 40 : item.type === 'Teaser' ? 20 : 5) +
      (item.official ? 20 : 0);
    return score(b) - score(a);
  });

  const bestKey = scored[0]?.key;
  return bestKey ? `https://www.youtube.com/watch?v=${bestKey}` : undefined;
}

export function mapTmdbMovieToMovie(raw: TmdbRawMovie): Movie | null {
  if (!raw || !raw.id || !raw.title || raw.adult) return null;

  const genreNames: MovieGenre[] = [];
  if (Array.isArray(raw.genres)) {
    for (const g of raw.genres) {
      if (g?.id && TMDB_GENRE_MAP[g.id]) {
        genreNames.push(TMDB_GENRE_MAP[g.id]);
      }
    }
  } else if (Array.isArray(raw.genre_ids)) {
    for (const gid of raw.genre_ids) {
      if (TMDB_GENRE_MAP[gid]) {
        genreNames.push(TMDB_GENRE_MAP[gid]);
      }
    }
  }
  const uniqueGenres = Array.from(new Set(genreNames));
  const primaryGenre: MovieGenre = uniqueGenres[0] || 'Action';

  const langCode = (raw.original_language || 'en').toLowerCase();
  const country =
    raw.production_countries?.[0]?.name ||
    (langCode === 'ko'
      ? 'South Korea'
      : langCode === 'ja'
        ? 'Japan'
        : 'International');
  const category =
    uniqueGenres.includes('Animation') && langCode === 'ja'
      ? 'Anime'
      : langCode === 'ko'
        ? 'K-Drama'
        : country === 'Nigeria'
          ? 'Nollywood'
          : 'Movies';

  const releaseYear = Number(String(raw.release_date || '').slice(0, 4)) || new Date().getFullYear();
  const directorCrew = raw.credits?.crew?.find((c) => c.job === 'Director' && c.name);
  const posterUrl = raw.poster_path ? `${TMDB_IMAGE_BASE}/w500${raw.poster_path}` : '/app-icon.jpg';
  const backdropUrl = raw.backdrop_path ? `${TMDB_IMAGE_BASE}/w1280${raw.backdrop_path}` : posterUrl;
  const trailerUrl = extractBestTmdbTrailerUrl(raw.videos);
  const imdbRating =
    typeof raw.vote_average === 'number' && raw.vote_average > 0
      ? Math.round(raw.vote_average * 10) / 10
      : 7.5;

  const createdAt = raw.release_date && /^\d{4}-\d{2}-\d{2}$/.test(raw.release_date)
    ? `${raw.release_date}T00:00:00.000Z`
    : new Date().toISOString();

  return {
    id: `tmdb-${raw.id}`,
    externalId: String(raw.id),
    sourceType: 'tmdb',
    vaultOrigin: 'tmdb',
    title: stripHtmlAndClamp(raw.title, 140, 'Untitled Release'),
    genre: primaryGenre,
    genres: uniqueGenres.length > 0 ? uniqueGenres : [primaryGenre],
    language: TMDB_LANGUAGE_MAP[langCode] || 'English',
    category,
    country,
    year: releaseYear,
    duration: formatRuntimeMinutes(raw.runtime),
    quality: '1080p HD',
    director: stripHtmlAndClamp(directorCrew?.name, 80, 'TMDB Featured Release'),
    synopsis: stripHtmlAndClamp(
      raw.overview,
      600,
      'Featured global cinema release discovered via TMDB. Watch the official trailer or request the full upload.'
    ),
    imdbRating,
    posterUrl,
    backdropUrl,
    trailerUrl,
    videoUrl: '',
    ageRating: '13+',
    uploader: 'TMDB Discovery',
    fileName: '',
    fileSizeBytes: 0,
    mimeType: 'video/mp4',
    downloads: Math.max(0, Math.round(Number(raw.popularity || 0) * 15)),
    featured: true,
    isSeeded: false,
    createdAt,
  };
}

interface TmdbRawTv {
  id?: number;
  name?: string;
  original_name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  first_air_date?: string;
  vote_average?: number;
  popularity?: number;
  genre_ids?: number[];
  genres?: Array<{ id?: number; name?: string }>;
  original_language?: string;
  origin_country?: string[];
  number_of_episodes?: number;
  adult?: boolean;
  created_by?: Array<{ name?: string }>;
  videos?: { results?: TmdbVideoItem[] };
}

const TMDB_TV_GENRE_MAP: Record<number, MovieGenre> = {
  ...TMDB_GENRE_MAP,
  10759: 'Action',
  10765: 'Sci-Fi',
  10766: 'Drama',
  10768: 'Action',
};

export function mapTmdbTvToMovie(raw: TmdbRawTv): Movie | null {
  if (!raw || !raw.id || !raw.name || raw.adult) return null;

  const genreNames: MovieGenre[] = [];
  if (Array.isArray(raw.genres)) {
    for (const g of raw.genres) {
      if (g?.id && TMDB_TV_GENRE_MAP[g.id]) genreNames.push(TMDB_TV_GENRE_MAP[g.id]);
    }
  } else if (Array.isArray(raw.genre_ids)) {
    for (const gid of raw.genre_ids) {
      if (TMDB_TV_GENRE_MAP[gid]) genreNames.push(TMDB_TV_GENRE_MAP[gid]);
    }
  }
  const uniqueGenres = Array.from(new Set(genreNames));
  const primaryGenre: MovieGenre = uniqueGenres[0] || 'Drama';

  const releaseYear = Number(String(raw.first_air_date || '').slice(0, 4)) || new Date().getFullYear();
  const posterUrl = raw.poster_path ? `${TMDB_IMAGE_BASE}/w500${raw.poster_path}` : '/app-icon.jpg';
  const backdropUrl = raw.backdrop_path ? `${TMDB_IMAGE_BASE}/w1280${raw.backdrop_path}` : posterUrl;
  const trailerUrl = extractBestTmdbTrailerUrl(raw.videos);
  const imdbRating =
    typeof raw.vote_average === 'number' && raw.vote_average > 0
      ? Math.round(raw.vote_average * 10) / 10
      : 7.9;
  const creatorName = raw.created_by?.[0]?.name;
  const episodeCount = Number(raw.number_of_episodes || 0);
  const duration =
    Number.isFinite(episodeCount) && episodeCount > 0 ? `${episodeCount} eps` : 'K-Drama Series';
  const createdAt =
    raw.first_air_date && /^\d{4}-\d{2}-\d{2}$/.test(raw.first_air_date)
      ? `${raw.first_air_date}T00:00:00.000Z`
      : new Date().toISOString();

  return {
    id: `tmdb-kdrama-${raw.id}`,
    externalId: String(raw.id),
    sourceType: 'tmdb',
    vaultOrigin: 'tmdb',
    mediaKind: 'video',
    title: stripHtmlAndClamp(raw.name, 140, 'Trending K-Drama'),
    genre: primaryGenre,
    genres: uniqueGenres.length > 0 ? uniqueGenres : [primaryGenre],
    language: 'Korean',
    category: 'K-Drama',
    country: 'South Korea',
    year: releaseYear,
    duration,
    quality: '1080p HD',
    director: stripHtmlAndClamp(creatorName, 80, 'Korean Drama Series'),
    synopsis: stripHtmlAndClamp(
      raw.overview,
      600,
      'Trending Korean drama discovered via TMDB. Watch the official trailer.'
    ),
    imdbRating,
    posterUrl,
    backdropUrl,
    trailerUrl,
    videoUrl: '',
    ageRating: '13+',
    uploader: 'TMDB K-Drama',
    fileName: '',
    fileSizeBytes: 0,
    mimeType: 'video/mp4',
    downloads: Math.max(0, Math.round(Number(raw.popularity || 0) * 14)),
    featured: true,
    isSeeded: false,
    createdAt,
  };
}

export function mapTmdbUpcoming(raw: TmdbRawMovie): UpcomingMovie | null {
  if (!raw || !raw.id || !raw.title || raw.adult || !raw.release_date) return null;

  const genreId = raw.genre_ids?.[0];
  const genre: MovieGenre = (genreId && TMDB_GENRE_MAP[genreId]) || 'Action';
  const posterUrl = raw.poster_path ? `${TMDB_IMAGE_BASE}/w500${raw.poster_path}` : '/app-icon.jpg';

  return {
    id: `tmdb-upcoming-${raw.id}`,
    externalId: String(raw.id),
    sourceType: 'tmdb',
    title: stripHtmlAndClamp(raw.title, 140, 'Upcoming Release'),
    genre,
    genres: (raw.genre_ids || [])
      .map((id) => TMDB_GENRE_MAP[id])
      .filter((g): g is MovieGenre => Boolean(g)),
    language: TMDB_LANGUAGE_MAP[(raw.original_language || 'en').toLowerCase()] || 'English',
    releaseDate: raw.release_date,
    duration: '2h 00m',
    quality: '4K UHD',
    director: 'TMDB Upcoming Release',
    synopsis: stripHtmlAndClamp(raw.overview, 500, 'Upcoming theatrical and streaming premiere.'),
    posterUrl,
    subscriberCount: Math.max(12, Math.round(Number(raw.popularity || 10) * 2)),
    createdAt: new Date().toISOString(),
  };
}

interface ArchiveSearchDoc {
  identifier?: string;
  title?: string;
  description?: string | string[];
  year?: string | number;
  creator?: string | string[];
  subject?: string | string[];
  downloads?: number;
  avg_rating?: number;
}

async function fetchArchiveMoviesByQuery(searchClause: string, rows: number): Promise<Movie[]> {
  try {
    const url = new URL(ARCHIVE_SEARCH_URL);
    url.searchParams.set('q', searchClause);
    url.searchParams.append('fl[]', 'identifier');
    url.searchParams.append('fl[]', 'title');
    url.searchParams.append('fl[]', 'description');
    url.searchParams.append('fl[]', 'year');
    url.searchParams.append('fl[]', 'creator');
    url.searchParams.append('fl[]', 'subject');
    url.searchParams.append('fl[]', 'downloads');
    url.searchParams.append('fl[]', 'avg_rating');
    url.searchParams.append('sort[]', 'downloads desc');
    url.searchParams.set('rows', String(rows));
    url.searchParams.set('page', '1');
    url.searchParams.set('output', 'json');

    const data = await fetchJsonWithTimeout<{
      response?: { docs?: ArchiveSearchDoc[] };
    }>(url.toString(), {}, 8500);

    const docs = Array.isArray(data?.response?.docs) ? data.response.docs : [];
    const candidates = docs.filter(
      (d) => d?.identifier && /^[A-Za-z0-9._-]+$/.test(d.identifier) && d.title
    );

    const resolved: Movie[] = [];
    const concurrency = 6;
    for (let i = 0; i < candidates.length; i += concurrency) {
      const slice = candidates.slice(i, i + concurrency);
      const batchResults = await Promise.all(
        slice.map(async (doc): Promise<Movie | null> => {
          const identifier = String(doc.identifier);
          try {
            const meta = await fetchJsonWithTimeout<{ result?: ArchiveFileEntry[] }>(
              `${ARCHIVE_METADATA_URL}/${encodeURIComponent(identifier)}/files`,
              {},
              6500
            );
            const bestMp4 = selectBestArchiveMp4(identifier, meta?.result || []);
            if (!bestMp4) return null;

            const title = stripHtmlAndClamp(doc.title, 140, identifier);
            const { genre, genres } = mapArchiveGenre(doc.subject, title);
            const parsedYear = Number(doc.year);
            const year =
              Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 2030
                ? Math.round(parsedYear)
                : 1968;
            const ratingNum = Number(doc.avg_rating);
            const imdbRating =
              Number.isFinite(ratingNum) && ratingNum > 0
                ? Math.min(9.6, Math.max(5.5, Math.round((ratingNum * 1.6) * 10) / 10))
                : 7.4;

            const posterUrl = `https://archive.org/services/img/${encodeURIComponent(identifier)}`;

            return {
              id: `ia-${identifier}`,
              externalId: identifier,
              sourceType: 'archive',
              vaultOrigin: 'archive.org',
              title,
              genre,
              genres,
              language: 'English',
              category: genre === 'Animation' ? 'Anime' : 'Movies',
              country: 'USA',
              year,
              duration: bestMp4.duration,
              quality: bestMp4.quality,
              director: stripHtmlAndClamp(doc.creator, 80, 'Public Domain Cinema'),
              synopsis: stripHtmlAndClamp(
                doc.description,
                600,
                'Full-length public domain feature film available to stream and download via Internet Archive.'
              ),
              imdbRating,
              posterUrl,
              backdropUrl: posterUrl,
              videoUrl: bestMp4.videoUrl,
              ageRating: '13+',
              uploader: 'Internet Archive',
              fileName: bestMp4.fileName,
              fileSizeBytes: bestMp4.fileSizeBytes,
              mimeType: 'video/mp4',
              downloads: Math.min(4500, Math.max(120, Math.round(Number(doc.downloads || 500) / 120))),
              featured: false,
              isSeeded: false,
              createdAt: `${year}-01-01T00:00:00.000Z`,
            };
          } catch {
            return null;
          }
        })
      );

      for (const item of batchResults) {
        if (item) resolved.push(item);
      }
    }

    return resolved;
  } catch (err) {
    console.warn('[ExternalCatalog] Archive.org fetch failed:', err instanceof Error ? err.message : err);
    return [];
  }
}

async function fetchTmdbTrendingAndUpcoming(): Promise<{
  trending: Movie[];
  kdramas: Movie[];
  upcoming: UpcomingMovie[];
  configured: boolean;
}> {
  const auth = getTmdbAuthConfig();
  if (!auth.configured) {
    return { trending: [], kdramas: [], upcoming: [], configured: false };
  }

  try {
    const [trendingSettled, upcomingSettled, kdramaSettled] = await Promise.allSettled([
      fetchTmdbJson<{ results?: TmdbRawMovie[] }>('/trending/movie/week', { language: 'en-US' }),
      fetchTmdbJson<{ results?: TmdbRawMovie[] }>('/movie/upcoming', { language: 'en-US', page: '1' }),
      fetchTmdbJson<{ results?: TmdbRawTv[] }>('/discover/tv', {
        with_origin_country: 'KR',
        sort_by: 'popularity.desc',
        include_adult: 'false',
        language: 'en-US',
        page: '1',
      }),
    ]);
    const trendingRes = trendingSettled.status === 'fulfilled' ? trendingSettled.value : null;
    const upcomingRes = upcomingSettled.status === 'fulfilled' ? upcomingSettled.value : null;
    const kdramaRes = kdramaSettled.status === 'fulfilled' ? kdramaSettled.value : null;

    const rawTrending = Array.isArray(trendingRes?.results) ? trendingRes.results.slice(0, 12) : [];
    const enrichedTrending = await Promise.all(
      rawTrending.map(async (item, idx) => {
        if (!item?.id) return null;
        if (idx < 8) {
          try {
            const detailed = await fetchTmdbJson<TmdbRawMovie>(`/movie/${item.id}`, {
              append_to_response: 'videos,credits',
              language: 'en-US',
            });
            if (detailed) {
              const mapped = mapTmdbMovieToMovie(detailed);
              if (mapped) {
                tmdbDetailCache.set(String(item.id), {
                  value: mapped,
                  expiresAt: Date.now() + DETAIL_TTL_MS,
                });
                return mapped;
              }
            }
          } catch {
            // Fall back to list item
          }
        }
        return mapTmdbMovieToMovie(item);
      })
    );

    const rawKdramas = Array.isArray(kdramaRes?.results) ? kdramaRes.results.slice(0, 16) : [];
    const enrichedKdramas = await Promise.all(
      rawKdramas.map(async (item, idx) => {
        if (!item?.id) return null;
        if (idx < 8) {
          try {
            const detailed = await fetchTmdbJson<TmdbRawTv>(`/tv/${item.id}`, {
              append_to_response: 'videos',
              language: 'en-US',
            });
            if (detailed) {
              const mapped = mapTmdbTvToMovie(detailed);
              if (mapped) {
                tmdbDetailCache.set(`tv-${item.id}`, {
                  value: mapped,
                  expiresAt: Date.now() + DETAIL_TTL_MS,
                });
                return mapped;
              }
            }
          } catch {
            // Fall back to list item
          }
        }
        return mapTmdbTvToMovie(item);
      })
    );
    trimMapCache(tmdbDetailCache);

    const todayStr = new Date().toISOString().slice(0, 10);
    const rawUpcoming = Array.isArray(upcomingRes?.results) ? upcomingRes.results : [];
    const upcoming = rawUpcoming
      .filter((u) => !u.release_date || u.release_date >= todayStr)
      .slice(0, 8)
      .map(mapTmdbUpcoming)
      .filter((u): u is UpcomingMovie => Boolean(u));

    return {
      trending: enrichedTrending.filter((m): m is Movie => Boolean(m)),
      kdramas: enrichedKdramas.filter((m): m is Movie => Boolean(m)),
      upcoming,
      configured: true,
    };
  } catch (err) {
    console.warn('[ExternalCatalog] TMDB fetch failed:', err instanceof Error ? err.message : err);
    return { trending: [], kdramas: [], upcoming: [], configured: true };
  }
}

export async function fetchExternalCatalog(forceRefresh = false): Promise<ExternalCatalogPayload> {
  const now = Date.now();
  const auth = getTmdbAuthConfig();
  if (!forceRefresh && catalogCache && catalogCache.expiresAt > now) {
    return catalogCache.value;
  }

  const prev = auth.configured ? loadDiskSnapshot() || lastGoodCatalog : null;

  const [archiveMovies, tmdbData] = await Promise.all([
    fetchArchiveMoviesByQuery(
      'mediatype:(movies) AND (collection:(feature_films) OR collection:(sci_fi_horror) OR collection:(classic_cartoons)) AND format:(MPEG4) -subject:(adult OR xxx)',
      28
    ),
    fetchTmdbTrendingAndUpcoming(),
  ]);

  const mergedArchiveMap = new Map<string, Movie>();
  for (const m of archiveMovies) mergedArchiveMap.set(m.id, m);
  for (const m of prev?.archiveMovies || []) {
    if (!mergedArchiveMap.has(m.id)) mergedArchiveMap.set(m.id, m);
  }
  const mergedArchive = Array.from(mergedArchiveMap.values()).slice(0, 36);
  const mergedTrending =
    tmdbData.configured && tmdbData.trending.length > 0
      ? tmdbData.trending
      : prev?.tmdbTrending || [];
  const mergedKdramas =
    tmdbData.configured && tmdbData.kdramas.length > 0
      ? tmdbData.kdramas
      : prev?.tmdbKdramas || [];
  const mergedUpcoming =
    tmdbData.configured && tmdbData.upcoming.length > 0
      ? tmdbData.upcoming
      : prev?.tmdbUpcoming || [];

  const payload: ExternalCatalogPayload = {
    archiveMovies: mergedArchive,
    tmdbTrending: mergedTrending,
    tmdbKdramas: mergedKdramas,
    tmdbUpcoming: mergedUpcoming,
    tmdbConfigured: tmdbData.configured,
    fetchedAt: new Date().toISOString(),
  };

  if (
    mergedTrending.length > 0 ||
    mergedKdramas.length > 0 ||
    mergedUpcoming.length > 0 ||
    mergedArchive.length > 0
  ) {
    if (tmdbData.configured) {
      lastGoodCatalog = payload;
      persistDiskSnapshot(payload);
    }
  }

  const liveTmdbComplete =
    !tmdbData.configured ||
    (tmdbData.trending.length > 0 && tmdbData.kdramas.length > 0);

  catalogCache = {
    value: payload,
    expiresAt: now + (liveTmdbComplete ? CATALOG_TTL_MS : 30_000),
  };

  return payload;
}

export async function searchExternalCatalog(rawQuery: string): Promise<{
  movies: Movie[];
  tmdbConfigured: boolean;
}> {
  const cleanQuery = rawQuery.trim().slice(0, 100);
  const auth = getTmdbAuthConfig();
  if (cleanQuery.length < 2) {
    return { movies: [], tmdbConfigured: auth.configured };
  }

  const cacheKey = cleanQuery.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const safeArchiveTerm = cleanQuery.replace(/["\\()]/g, ' ').trim();
  const archivePromise = safeArchiveTerm
    ? fetchArchiveMoviesByQuery(
        `mediatype:(movies) AND format:(MPEG4) AND (${safeArchiveTerm}) -subject:(adult OR xxx)`,
        6
      )
    : Promise.resolve([]);

  const tmdbPromise = auth.configured
    ? fetchTmdbJson<{ results?: TmdbRawMovie[] }>('/search/movie', {
        query: cleanQuery,
        include_adult: 'false',
        language: 'en-US',
        page: '1',
      })
        .then((res) =>
          (res?.results || [])
            .slice(0, 10)
            .map(mapTmdbMovieToMovie)
            .filter((m): m is Movie => Boolean(m))
        )
        .catch(() => [] as Movie[])
    : Promise.resolve([] as Movie[]);

  const [tmdbResults, archiveResults] = await Promise.all([tmdbPromise, archivePromise]);
  const combined = [...tmdbResults, ...archiveResults];

  const result = {
    movies: combined,
    tmdbConfigured: auth.configured,
  };
  searchCache.set(cacheKey, { value: result, expiresAt: Date.now() + SEARCH_TTL_MS });
  trimMapCache(searchCache);
  return result;
}

export async function fetchTmdbMovieDetails(tmdbId: string): Promise<Movie | null> {
  const cleanId = tmdbId.replace(/^tmdb-/i, '').trim();
  if (!/^\d{1,12}$/.test(cleanId)) return null;

  const cached = tmdbDetailCache.get(cleanId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const detailed = await fetchTmdbJson<TmdbRawMovie>(`/movie/${cleanId}`, {
      append_to_response: 'videos,credits',
      language: 'en-US',
    });
    if (!detailed) return null;
    const mapped = mapTmdbMovieToMovie(detailed);
    if (!mapped) return null;
    tmdbDetailCache.set(cleanId, { value: mapped, expiresAt: Date.now() + DETAIL_TTL_MS });
    trimMapCache(tmdbDetailCache);
    return mapped;
  } catch {
    return null;
  }
}

export async function fetchTmdbTvDetails(tmdbId: string): Promise<Movie | null> {
  const cleanId = tmdbId.replace(/^tmdb-(?:kdrama-)?/i, '').trim();
  if (!/^\d{1,12}$/.test(cleanId)) return null;

  const cacheKey = `tv-${cleanId}`;
  const cached = tmdbDetailCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const detailed = await fetchTmdbJson<TmdbRawTv>(`/tv/${cleanId}`, {
      append_to_response: 'videos',
      language: 'en-US',
    });
    if (!detailed) return null;
    const mapped = mapTmdbTvToMovie(detailed);
    if (!mapped) return null;
    tmdbDetailCache.set(cacheKey, { value: mapped, expiresAt: Date.now() + DETAIL_TTL_MS });
    trimMapCache(tmdbDetailCache);
    return mapped;
  } catch {
    return null;
  }
}

export function findCachedExternalMovieById(movieId: string): Movie | null {
  if (!movieId) return null;
  if (catalogCache) {
    const found =
      catalogCache.value.archiveMovies.find((m) => m.id === movieId) ||
      catalogCache.value.tmdbTrending.find((m) => m.id === movieId) ||
      catalogCache.value.tmdbKdramas.find((m) => m.id === movieId);
    if (found) return found;
  }
  for (const entry of searchCache.values()) {
    const hit = entry.value.movies.find((m) => m.id === movieId);
    if (hit) return hit;
  }
  return null;
}

export function attachExternalCatalogRoutes(app: Express) {
  app.get('/api/external-catalog', async (req: Request, res: Response) => {
    try {
      const action = String(req.query.action || 'catalog').trim().toLowerCase();
      if (action === 'search') {
        const q = String(req.query.q || '');
        const data = await searchExternalCatalog(q);
        res.setHeader('Cache-Control', 'public, max-age=180');
        res.json(data);
        return;
      }
      if (action === 'tmdb') {
        const id = String(req.query.id || '');
        const media = String(req.query.media || 'movie').trim().toLowerCase();
        const isTv = media === 'tv' || /^tmdb-kdrama-/i.test(id);
        const movie = isTv ? await fetchTmdbTvDetails(id) : await fetchTmdbMovieDetails(id);
        if (!movie) {
          res.status(404).json({ error: 'TMDB title not found or TMDB API not configured.' });
          return;
        }
        res.setHeader('Cache-Control', 'public, max-age=900');
        res.json({ movie });
        return;
      }
      const catalog = await fetchExternalCatalog();
      const hasTmdbData =
        catalog.tmdbTrending.length > 0 || catalog.tmdbKdramas.length > 0;
      if (catalog.tmdbConfigured && !hasTmdbData) {
        res.setHeader('Cache-Control', 'no-store');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=86400');
      }
      res.json(catalog);
    } catch (err) {
      console.error('[ExternalCatalog] Route error:', err);
      res.status(500).json({ error: 'Could not load external movie catalog.' });
    }
  });

  app.get('/api/external-catalog/search', async (req: Request, res: Response) => {
    try {
      const q = String(req.query.q || '');
      const data = await searchExternalCatalog(q);
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json(data);
    } catch (err) {
      console.error('[ExternalCatalog] Search error:', err);
      res.status(500).json({ error: 'Could not search external movie catalog.' });
    }
  });

  app.get('/api/external-catalog/tmdb/tv/:tmdbId', async (req: Request, res: Response) => {
    try {
      const movie = await fetchTmdbTvDetails(String(req.params.tmdbId || ''));
      if (!movie) {
        res.status(404).json({ error: 'TMDB K-Drama not found or TMDB API not configured.' });
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=900');
      res.json({ movie });
    } catch (err) {
      console.error('[ExternalCatalog] TMDB TV detail error:', err);
      res.status(500).json({ error: 'Could not load TMDB K-Drama details.' });
    }
  });

  app.get('/api/external-catalog/tmdb/:tmdbId', async (req: Request, res: Response) => {
    try {
      const movie = await fetchTmdbMovieDetails(String(req.params.tmdbId || ''));
      if (!movie) {
        res.status(404).json({ error: 'TMDB title not found or TMDB API not configured.' });
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=900');
      res.json({ movie });
    } catch (err) {
      console.error('[ExternalCatalog] TMDB detail error:', err);
      res.status(500).json({ error: 'Could not load TMDB title details.' });
    }
  });
}
