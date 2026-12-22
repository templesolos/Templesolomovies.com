import { resolveApiUrl } from './cloudinary';
import { safeReadJson } from '../utils/safeJson';
import type { Movie, UpcomingMovie } from '../types/cinema';

export interface ExternalCatalogResponse {
  archiveMovies: Movie[];
  tmdbTrending: Movie[];
  tmdbKdramas: Movie[];
  tmdbUpcoming: UpcomingMovie[];
  tmdbConfigured: boolean;
  fetchedAt?: string;
}

const EXTERNAL_CATALOG_CACHE_KEY = 'tsm_external_catalog_v1';

export function mergeExternalCatalog(
  previous: ExternalCatalogResponse | null,
  incoming: ExternalCatalogResponse
): ExternalCatalogResponse {
  const archiveMovies =
    incoming.archiveMovies.length > 0
      ? incoming.archiveMovies
      : previous?.archiveMovies || [];
  const tmdbTrending =
    incoming.tmdbTrending.length > 0
      ? incoming.tmdbTrending
      : previous?.tmdbTrending || [];
  const tmdbKdramas =
    incoming.tmdbKdramas.length > 0
      ? incoming.tmdbKdramas
      : previous?.tmdbKdramas || [];
  const tmdbUpcoming =
    incoming.tmdbUpcoming.length > 0
      ? incoming.tmdbUpcoming
      : previous?.tmdbUpcoming || [];

  return {
    archiveMovies,
    tmdbTrending,
    tmdbKdramas,
    tmdbUpcoming,
    tmdbConfigured: Boolean(incoming.tmdbConfigured || previous?.tmdbConfigured),
    fetchedAt: incoming.fetchedAt || previous?.fetchedAt,
  };
}

export function loadCachedExternalCatalog(): ExternalCatalogResponse | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(EXTERNAL_CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: ExternalCatalogResponse };
    if (!parsed?.data || typeof parsed.data !== 'object') return null;
    return {
      archiveMovies: Array.isArray(parsed.data.archiveMovies) ? parsed.data.archiveMovies : [],
      tmdbTrending: Array.isArray(parsed.data.tmdbTrending) ? parsed.data.tmdbTrending : [],
      tmdbKdramas: Array.isArray(parsed.data.tmdbKdramas) ? parsed.data.tmdbKdramas : [],
      tmdbUpcoming: Array.isArray(parsed.data.tmdbUpcoming) ? parsed.data.tmdbUpcoming : [],
      tmdbConfigured: Boolean(parsed.data.tmdbConfigured),
      fetchedAt: parsed.data.fetchedAt,
    };
  } catch {
    return null;
  }
}

function saveCachedExternalCatalog(data: ExternalCatalogResponse) {
  if (typeof window === 'undefined') return;
  if (
    data.archiveMovies.length === 0 &&
    data.tmdbTrending.length === 0 &&
    data.tmdbKdramas.length === 0 &&
    data.tmdbUpcoming.length === 0
  ) {
    return;
  }
  try {
    window.localStorage.setItem(
      EXTERNAL_CATALOG_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), data })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchExternalCatalog(): Promise<ExternalCatalogResponse> {
  const controller = new AbortController();
  const timer = typeof window !== 'undefined' ? window.setTimeout(() => controller.abort(), 18_000) : null;
  try {
    const res = await fetch(resolveApiUrl('/api/external-catalog'), {
      signal: controller.signal,
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !contentType.includes('application/json')) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await safeReadJson<ExternalCatalogResponse>(res);
    if (!data) {
      throw new Error('Empty catalog response');
    }
    const normalized: ExternalCatalogResponse = {
      archiveMovies: Array.isArray(data.archiveMovies) ? data.archiveMovies : [],
      tmdbTrending: Array.isArray(data.tmdbTrending) ? data.tmdbTrending : [],
      tmdbKdramas: Array.isArray(data.tmdbKdramas) ? data.tmdbKdramas : [],
      tmdbUpcoming: Array.isArray(data.tmdbUpcoming) ? data.tmdbUpcoming : [],
      tmdbConfigured: Boolean(data.tmdbConfigured),
      fetchedAt: data.fetchedAt,
    };
    const merged = mergeExternalCatalog(loadCachedExternalCatalog(), normalized);
    saveCachedExternalCatalog(merged);
    return merged;
  } finally {
    if (timer !== null && typeof window !== 'undefined') {
      window.clearTimeout(timer);
    }
  }
}

export async function searchExternalCatalog(
  query: string,
  signal?: AbortSignal
): Promise<{ movies: Movie[]; tmdbConfigured: boolean }> {
  const clean = query.trim();
  if (clean.length < 2) {
    return { movies: [], tmdbConfigured: false };
  }
  const url = resolveApiUrl(`/api/external-catalog?action=search&q=${encodeURIComponent(clean)}`);
  const res = await fetch(url, { signal });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok || !contentType.includes('application/json')) {
    return { movies: [], tmdbConfigured: false };
  }
  const data = await safeReadJson<{ movies?: Movie[]; tmdbConfigured?: boolean }>(res);
  return {
    movies: Array.isArray(data?.movies) ? data.movies : [],
    tmdbConfigured: Boolean(data?.tmdbConfigured),
  };
}

export async function fetchTmdbMovieDetails(
  tmdbIdOrMovieId: string,
  signal?: AbortSignal,
  mediaType?: 'movie' | 'tv'
): Promise<Movie | null> {
  const isTv = mediaType === 'tv' || /^tmdb-kdrama-/i.test(tmdbIdOrMovieId);
  const cleanId = tmdbIdOrMovieId.replace(/^tmdb-(?:kdrama-)?/i, '').trim();
  if (!/^\d{1,12}$/.test(cleanId)) return null;
  const mediaParam = isTv ? '&media=tv' : '';
  const url = resolveApiUrl(`/api/external-catalog?action=tmdb&id=${encodeURIComponent(cleanId)}${mediaParam}`);
  const res = await fetch(url, { signal });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok || !contentType.includes('application/json')) {
    return null;
  }
  const data = await safeReadJson<{ movie?: Movie }>(res);
  return data?.movie || null;
}
