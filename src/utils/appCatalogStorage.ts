import type { Movie } from '../types/cinema';
import { enrichMovie } from './movieMetadata';
import { hydrateMoviesFromOfflineIndex } from './offlineSearchIndex';
import { resolveStaticPosterAsset, STATIC_SHOWCASE_MOVIES } from '../data/staticShowcaseCatalog';
import { resolveMovieMediaWithVaultOrigin } from '../hooks/useFirestoreMovies';

export const MOVIES_CACHE_KEY = 'tsm_cached_movies_v1';
export const CUSTOM_MOVIES_KEY = 'tsm_custom_movies_v1';
export const CUSTOM_EDITS_KEY = 'tsm_custom_movie_edits_v1';
export const DELETED_MOVIE_IDS_KEY = 'tsm_deleted_movie_ids_v1';
export const FIRESTORE_MIGRATED_KEY = 'tsm_migrated_to_firestore_v1';

export function loadCustomMovies(): Movie[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_MOVIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as Movie[]).map(enrichMovie) : [];
  } catch {
    return [];
  }
}

export function saveCustomMovies(movies: Movie[]): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify(movies);
  try {
    window.localStorage.setItem(CUSTOM_MOVIES_KEY, serialized);
  } catch {
    try {
      window.localStorage.removeItem(MOVIES_CACHE_KEY);
      window.localStorage.removeItem('tsm_offline_search_index_v1');
      window.localStorage.setItem(CUSTOM_MOVIES_KEY, serialized);
    } catch {
      try {
        window.localStorage.setItem(CUSTOM_MOVIES_KEY, JSON.stringify(movies.slice(0, 40)));
      } catch {
        // Ignore unrecoverable storage quota errors
      }
    }
  }
}

export function loadCustomEdits(): Record<string, Partial<Movie>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CUSTOM_EDITS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, Partial<Movie>>) : {};
  } catch {
    return {};
  }
}

export function saveCustomEdits(edits: Record<string, Partial<Movie>>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_EDITS_KEY, JSON.stringify(edits));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadDeletedMovieIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(DELETED_MOVIE_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((x): x is string => typeof x === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

export function saveDeletedMovieIds(ids: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DELETED_MOVIE_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage quota errors
  }
}

export function mergeMoviesWithLocalPersistence(baseMovies: Movie[]): Movie[] {
  const customMovies = loadCustomMovies();
  const edits = loadCustomEdits();
  const deletedIds = loadDeletedMovieIds();
  const seen = new Set<string>();
  const combined: Movie[] = [];

  for (const item of [...customMovies, ...baseMovies]) {
    if (!item || !item.id || deletedIds.has(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    const patch = edits[item.id];
    combined.push(enrichMovie(patch ? { ...item, ...patch } : item));
  }

  return combined;
}

export function normalizeMovieWithApiBase(movie: Movie): Movie {
  return resolveMovieMediaWithVaultOrigin(movie);
}

export function normalizeMoviesForStaticHost(list: Movie[]): Movie[] {
  return list.map((movie) => ({
    ...movie,
    posterUrl: resolveStaticPosterAsset(movie.posterUrl),
    backdropUrl: movie.backdropUrl ? resolveStaticPosterAsset(movie.backdropUrl) : undefined,
  }));
}

export function loadCachedMovies(): Movie[] {
  if (typeof window === 'undefined') return STATIC_SHOWCASE_MOVIES;
  try {
    const raw = window.localStorage.getItem(MOVIES_CACHE_KEY);
    const parsed = raw ? ((JSON.parse(raw) as unknown) as Movie[]) : null;
    const offlineHydrated = hydrateMoviesFromOfflineIndex();
    const base =
      Array.isArray(parsed) && parsed.length > 0
        ? parsed
        : offlineHydrated.length > 0
          ? offlineHydrated
          : STATIC_SHOWCASE_MOVIES;
    const safeBase =
      Array.isArray(base) && base.length > 0 ? base.map(enrichMovie) : STATIC_SHOWCASE_MOVIES;
    return mergeMoviesWithLocalPersistence(safeBase);
  } catch {
    return mergeMoviesWithLocalPersistence(STATIC_SHOWCASE_MOVIES);
  }
}

export function saveCachedMovies(movies: Movie[]): void {
  if (typeof window === 'undefined' || movies.length === 0) return;
  try {
    window.localStorage.setItem(MOVIES_CACHE_KEY, JSON.stringify(movies.slice(0, 60)));
  } catch {
    // Ignore storage quota errors
  }
}

export function parseDurationMinutes(duration: string | undefined): number {
  if (!duration) return 105;
  let total = 0;
  const hMatch = duration.match(/(\d+)\s*h/i);
  const mMatch = duration.match(/(\d+)\s*m/i);
  if (hMatch) total += Number(hMatch[1]) * 60;
  if (mMatch) total += Number(mMatch[1]);
  return total > 0 ? total : 105;
}

export function getOrCreateGuestId(): string {
  const key = 'tsm_user_id';
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const created = `user-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.setItem(key, created);
  return created;
}

export function getOrCreateGuestName(): string {
  const key = 'tsm_username';
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const created = `Viewer${Math.floor(100 + Math.random() * 899)}`;
  localStorage.setItem(key, created);
  return created;
}
