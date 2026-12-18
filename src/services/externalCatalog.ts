import { resolveApiUrl } from './cloudinary';
import { safeReadJson } from '../utils/safeJson';
import type { Movie, UpcomingMovie } from '../types/cinema';

export interface ExternalCatalogResponse {
  archiveMovies: Movie[];
  tmdbTrending: Movie[];
  tmdbUpcoming: UpcomingMovie[];
  tmdbConfigured: boolean;
  fetchedAt?: string;
}

const EXTERNAL_CATALOG_CACHE_KEY = 'tsm_external_catalog_v1';
const EXTERNAL_CACHE_TTL_MS = 20 * 60 * 1000;

export function loadCachedExternalCatalog(): ExternalCatalogResponse | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(EXTERNAL_CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: ExternalCatalogResponse };
    if (!parsed?.data || typeof parsed.savedAt !== 'number') return null;
    if (Date.now() - parsed.savedAt > EXTERNAL_CACHE_TTL_MS * 3) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function saveCachedExternalCatalog(data: ExternalCatalogResponse) {
  if (typeof window === 'undefined') return;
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
  const timer = typeof window !== 'undefined' ? window.setTimeout(() => controller.abort(), 9000) : null;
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
      tmdbUpcoming: Array.isArray(data.tmdbUpcoming) ? data.tmdbUpcoming : [],
      tmdbConfigured: Boolean(data.tmdbConfigured),
      fetchedAt: data.fetchedAt,
    };
    saveCachedExternalCatalog(normalized);
    return normalized;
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
  signal?: AbortSignal
): Promise<Movie | null> {
  const cleanId = tmdbIdOrMovieId.replace(/^tmdb-/i, '').trim();
  if (!/^\d{1,12}$/.test(cleanId)) return null;
  const url = resolveApiUrl(`/api/external-catalog?action=tmdb&id=${encodeURIComponent(cleanId)}`);
  const res = await fetch(url, { signal });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok || !contentType.includes('application/json')) {
    return null;
  }
  const data = await safeReadJson<{ movie?: Movie }>(res);
  return data?.movie || null;
}
