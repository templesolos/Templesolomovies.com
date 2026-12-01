import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getApiBaseUrl, resolveApiUrl } from '../services/cloudinary';
import type { Movie } from '../types/cinema';
import { getPublicShareOrigin } from '../utils/appUpdater';
import { enrichMovie } from '../utils/movieMetadata';

const FIRESTORE_MOVIES_CACHE_KEY = 'tsm_firestore_movies_v1';
const FIRESTORE_DELETED_CACHE_KEY = 'tsm_firestore_deleted_v1';

interface CachedFirestoreCatalog {
  movies: Movie[];
  deletedIds: string[];
}

function loadCachedFirestoreCatalog(): CachedFirestoreCatalog {
  if (typeof window === 'undefined') {
    return { movies: [], deletedIds: [] };
  }
  try {
    const rawMovies = window.localStorage.getItem(FIRESTORE_MOVIES_CACHE_KEY);
    const rawDeleted = window.localStorage.getItem(FIRESTORE_DELETED_CACHE_KEY);
    const parsedMovies = rawMovies ? (JSON.parse(rawMovies) as unknown) : [];
    const parsedDeleted = rawDeleted ? (JSON.parse(rawDeleted) as unknown) : [];
    return {
      movies: Array.isArray(parsedMovies) ? (parsedMovies as Movie[]).map(enrichMovie) : [],
      deletedIds: Array.isArray(parsedDeleted)
        ? parsedDeleted.filter((x): x is string => typeof x === 'string')
        : [],
    };
  } catch {
    return { movies: [], deletedIds: [] };
  }
}

function saveCachedFirestoreCatalog(movies: Movie[], deletedIds: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FIRESTORE_MOVIES_CACHE_KEY, JSON.stringify(movies.slice(0, 150)));
    window.localStorage.setItem(FIRESTORE_DELETED_CACHE_KEY, JSON.stringify(deletedIds.slice(0, 200)));
  } catch {
    // Ignore storage quota errors
  }
}

function sanitizeFirestoreId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `movie-${Date.now()}`;
}

function resolveCurrentVaultOrigin(): string | undefined {
  const envBase = getApiBaseUrl();
  if (envBase) return envBase.slice(0, 300);
  if (typeof window === 'undefined') return undefined;
  const host = window.location.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') return undefined;
  return getPublicShareOrigin().slice(0, 300);
}

export function resolveMovieMediaWithVaultOrigin(movie: Movie): Movie {
  const fallbackBase =
    getApiBaseUrl() ||
    (movie.vaultOrigin && !movie.vaultOrigin.includes('ais-dev-') ? movie.vaultOrigin : '');

  const resolveRelativeMedia = (url?: string): string => {
    if (!url) return '';
    if (!url.startsWith('/storage/')) return url;
    const apiResolved = resolveApiUrl(url);
    if (apiResolved.startsWith('http://') || apiResolved.startsWith('https://')) {
      return apiResolved;
    }
    if (
      fallbackBase &&
      typeof window !== 'undefined' &&
      fallbackBase !== window.location.origin
    ) {
      return `${fallbackBase.replace(/\/+$/, '')}${url}`;
    }
    return url;
  };

  return {
    ...movie,
    posterUrl: resolveRelativeMedia(movie.posterUrl) || movie.posterUrl,
    ...(movie.backdropUrl ? { backdropUrl: resolveRelativeMedia(movie.backdropUrl) } : {}),
    videoUrl: resolveRelativeMedia(movie.videoUrl),
  };
}

function toFirestoreCatalogPayload(
  movie: Movie,
  options: { deleted?: boolean; includeCreatedAt?: boolean } = {}
): Record<string, unknown> {
  const cleanId = sanitizeFirestoreId(movie.id);
  const yearNum = Number(movie.year);
  const clampedYear = Number.isFinite(yearNum)
    ? Math.min(2035, Math.max(1900, Math.round(yearNum)))
    : new Date().getFullYear();
  const rawSize = Number(movie.fileSizeBytes);
  const clampedSize = Number.isFinite(rawSize)
    ? Math.min(10737418240, Math.max(0, Math.round(rawSize)))
    : 0;
  const rawDownloads = Number(movie.downloads);
  const clampedDownloads = Number.isFinite(rawDownloads)
    ? Math.min(1000000000, Math.max(0, Math.round(rawDownloads)))
    : 0;

  const vaultOrigin =
    movie.videoUrl?.startsWith('/storage/')
      ? movie.vaultOrigin || resolveCurrentVaultOrigin()
      : movie.vaultOrigin;

  const payload: Record<string, unknown> = {
    id: cleanId,
    title: (movie.title || 'Untitled').trim().slice(0, 140) || 'Untitled',
    genre: (movie.genre || 'Drama').trim().slice(0, 40) || 'Drama',
    year: clampedYear,
    duration: (movie.duration || '1h 45m').trim().slice(0, 32) || '1h 45m',
    quality: (movie.quality || '1080p HD').trim().slice(0, 24) || '1080p HD',
    director: (movie.director || 'Independent').trim().slice(0, 100) || 'Independent',
    uploader: (movie.uploader || 'TempleSolo Admin').trim().slice(0, 80) || 'TempleSolo Admin',
    synopsis:
      (movie.synopsis || `${movie.title || 'Movie'} on Temple Cinema.`).trim().slice(0, 1200) ||
      'Temple Cinema release.',
    posterUrl:
      (movie.posterUrl || '/app-icon.jpg').trim().slice(0, 1000) || '/app-icon.jpg',
    videoUrl: (movie.videoUrl || '').trim().slice(0, 1000),
    fileName: (movie.fileName || `${cleanId}.mp4`).trim().slice(0, 260) || `${cleanId}.mp4`,
    fileSizeBytes: clampedSize,
    mimeType: (movie.mimeType || 'video/mp4').trim().slice(0, 120) || 'video/mp4',
    downloads: clampedDownloads,
    featured: Boolean(movie.featured),
    isSeeded: Boolean(movie.isSeeded),
    deleted: Boolean(options.deleted),
    updatedAt: serverTimestamp(),
  };

  if (options.includeCreatedAt) {
    payload.createdAt = serverTimestamp();
  }
  if (movie.createdAt && typeof movie.createdAt === 'string') {
    payload.publishedAtIso = movie.createdAt.trim().slice(0, 40);
  }
  if (movie.category && movie.category.trim()) {
    payload.category = movie.category.trim().slice(0, 32);
  }
  if (movie.country && movie.country.trim()) {
    payload.country = movie.country.trim().slice(0, 60);
  }
  if (movie.ageRating && movie.ageRating.trim()) {
    payload.ageRating = movie.ageRating.trim().slice(0, 16);
  }
  if (movie.mediaKind === 'video' || movie.mediaKind === 'music') {
    payload.mediaKind = movie.mediaKind;
  }
  if (movie.artist && movie.artist.trim()) {
    payload.artist = movie.artist.trim().slice(0, 100);
  }
  if (movie.musicGenre && movie.musicGenre.trim()) {
    payload.musicGenre = movie.musicGenre.trim().slice(0, 60);
  }
  if (typeof movie.imdbRating === 'number' && Number.isFinite(movie.imdbRating)) {
    payload.imdbRating = Math.round(Math.min(10, Math.max(0, movie.imdbRating)) * 10) / 10;
  }
  if (movie.backdropUrl && movie.backdropUrl.trim()) {
    payload.backdropUrl = movie.backdropUrl.trim().slice(0, 1000);
  }
  if (movie.trailerUrl && movie.trailerUrl.trim()) {
    payload.trailerUrl = movie.trailerUrl.trim().slice(0, 1000);
  }
  if (movie.ownerUid && /^[a-zA-Z0-9_-]{1,128}$/.test(movie.ownerUid)) {
    payload.ownerUid = movie.ownerUid;
  }
  if (vaultOrigin && vaultOrigin.trim()) {
    payload.vaultOrigin = vaultOrigin.trim().slice(0, 300);
  }
  if (typeof movie.cloudinaryUploaded === 'boolean') {
    payload.cloudinaryUploaded = movie.cloudinaryUploaded;
  }
  if (movie.cloudinaryPublicId && movie.cloudinaryPublicId.trim()) {
    payload.cloudinaryPublicId = movie.cloudinaryPublicId.trim().slice(0, 300);
  }
  if (movie.posterPublicId && movie.posterPublicId.trim()) {
    payload.posterPublicId = movie.posterPublicId.trim().slice(0, 300);
  }
  if (movie.videoPublicId && movie.videoPublicId.trim()) {
    payload.videoPublicId = movie.videoPublicId.trim().slice(0, 300);
  }

  return payload;
}

export function useFirestoreMovies() {
  const initialCache = useMemo(() => loadCachedFirestoreCatalog(), []);
  const [firestoreMovies, setFirestoreMovies] = useState<Movie[]>(initialCache.movies);
  const [deletedIdList, setDeletedIdList] = useState<string[]>(initialCache.deletedIds);
  const [firestoreLoaded, setFirestoreLoaded] = useState(false);

  const existingDocIdsRef = useRef<Set<string>>(new Set());
  const docsByIdRef = useRef<Map<string, Movie>>(new Map());

  useEffect(() => {
    let active = true;
    const moviesQuery = query(
      collection(db, 'movies'),
      where('deleted', 'in', [false, true])
    );

    const unsubscribe = onSnapshot(
      moviesQuery,
      (snapshot) => {
        if (!active) return;
        const nextMovies: Movie[] = [];
        const nextDeleted: string[] = [];
        const nextDocIds = new Set<string>();
        const nextDocMap = new Map<string, Movie>();

        for (const docSnap of snapshot.docs) {
          const data = docSnap.data() as Record<string, unknown>;
          const id = sanitizeFirestoreId(String(data.id || docSnap.id));
          if (nextDocIds.has(id)) continue;
          nextDocIds.add(id);

          const isDeleted = Boolean(data.deleted);
          if (isDeleted) {
            nextDeleted.push(id);
            continue;
          }

          let createdAtIso =
            typeof data.publishedAtIso === 'string' && data.publishedAtIso
              ? data.publishedAtIso
              : new Date().toISOString();
          const createdTs = data.createdAt as { toDate?: () => Date } | undefined;
          if (!data.publishedAtIso && createdTs && typeof createdTs.toDate === 'function') {
            createdAtIso = createdTs.toDate().toISOString();
          }

          const rawMovie: Movie = {
            id,
            title: String(data.title || 'Untitled'),
            genre: String(data.genre || 'Drama'),
            ...(typeof data.category === 'string' ? { category: data.category as Movie['category'] } : {}),
            ...(typeof data.country === 'string' ? { country: data.country } : {}),
            ...(typeof data.ageRating === 'string' ? { ageRating: data.ageRating } : {}),
            ...(data.mediaKind === 'music' || data.mediaKind === 'video'
              ? { mediaKind: data.mediaKind }
              : {}),
            ...(typeof data.artist === 'string' ? { artist: data.artist } : {}),
            ...(typeof data.musicGenre === 'string' ? { musicGenre: data.musicGenre } : {}),
            year: Number(data.year) || new Date().getFullYear(),
            duration: String(data.duration || '1h 45m'),
            quality: (String(data.quality || '1080p HD') as Movie['quality']),
            director: String(data.director || 'Independent'),
            uploader: String(data.uploader || 'TempleSolo Admin'),
            synopsis: String(data.synopsis || ''),
            ...(typeof data.imdbRating === 'number' ? { imdbRating: data.imdbRating } : {}),
            posterUrl: String(data.posterUrl || '/app-icon.jpg'),
            ...(typeof data.backdropUrl === 'string' ? { backdropUrl: data.backdropUrl } : {}),
            ...(typeof data.trailerUrl === 'string' ? { trailerUrl: data.trailerUrl } : {}),
            videoUrl: String(data.videoUrl || ''),
            fileName: String(data.fileName || `${id}.mp4`),
            fileSizeBytes: Number(data.fileSizeBytes) || 0,
            mimeType: String(data.mimeType || 'video/mp4'),
            downloads: Number(data.downloads) || 0,
            featured: Boolean(data.featured),
            isSeeded: Boolean(data.isSeeded),
            ...(typeof data.ownerUid === 'string' ? { ownerUid: data.ownerUid } : {}),
            ...(typeof data.vaultOrigin === 'string' ? { vaultOrigin: data.vaultOrigin } : {}),
            ...(typeof data.cloudinaryUploaded === 'boolean'
              ? { cloudinaryUploaded: data.cloudinaryUploaded }
              : {}),
            ...(typeof data.cloudinaryPublicId === 'string'
              ? { cloudinaryPublicId: data.cloudinaryPublicId }
              : {}),
            ...(typeof data.posterPublicId === 'string'
              ? { posterPublicId: data.posterPublicId }
              : {}),
            ...(typeof data.videoPublicId === 'string'
              ? { videoPublicId: data.videoPublicId }
              : {}),
            createdAt: createdAtIso,
          };

          const enriched = resolveMovieMediaWithVaultOrigin(enrichMovie(rawMovie));
          nextDocMap.set(id, enriched);
          nextMovies.push(enriched);
        }

        nextMovies.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );

        existingDocIdsRef.current = nextDocIds;
        docsByIdRef.current = nextDocMap;
        setFirestoreMovies(nextMovies);
        setDeletedIdList(nextDeleted);
        setFirestoreLoaded(true);
        saveCachedFirestoreCatalog(nextMovies, nextDeleted);
      },
      (err) => {
        console.warn('[Firestore Catalog] Snapshot listener warning:', err);
        setFirestoreLoaded(true);
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const firestoreDeletedIds = useMemo(() => new Set(deletedIdList), [deletedIdList]);

  const pendingRetryMoviesRef = useRef<Map<string, Movie>>(new Map());

  const performFirestoreUpsert = useCallback(async (movie: Movie): Promise<void> => {
    const cleanId = sanitizeFirestoreId(movie.id);
    const docRef = doc(db, 'movies', cleanId);
    let exists = existingDocIdsRef.current.has(cleanId);
    if (!exists) {
      const snap = await getDocFromServer(docRef).catch(() => null);
      exists = Boolean(snap?.exists());
    }
    if (exists) {
      const updatePayload = toFirestoreCatalogPayload(movie, {
        deleted: false,
        includeCreatedAt: false,
      });
      delete updatePayload.id;
      delete updatePayload.ownerUid;
      await updateDoc(docRef, updatePayload);
      existingDocIdsRef.current.add(cleanId);
    } else {
      const createPayload = toFirestoreCatalogPayload(movie, {
        deleted: false,
        includeCreatedAt: true,
      });
      try {
        await setDoc(docRef, createPayload);
        existingDocIdsRef.current.add(cleanId);
      } catch (createErr) {
        // Recover cleanly when the backend REST mirror created the doc milliseconds earlier
        const snap = await getDocFromServer(docRef).catch(() => null);
        if (snap?.exists()) {
          existingDocIdsRef.current.add(cleanId);
          const updatePayload = toFirestoreCatalogPayload(movie, {
            deleted: false,
            includeCreatedAt: false,
          });
          delete updatePayload.id;
          delete updatePayload.ownerUid;
          await updateDoc(docRef, updatePayload);
        } else {
          throw createErr;
        }
      }
    }
  }, []);

  useEffect(() => {
    const flushPending = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const queued = Array.from(pendingRetryMoviesRef.current.entries());
      if (queued.length === 0) return;
      for (const [id, queuedMovie] of queued) {
        void performFirestoreUpsert(queuedMovie)
          .then(() => {
            pendingRetryMoviesRef.current.delete(id);
          })
          .catch(() => {
            // Keep queued for next reconnect
          });
      }
    };
    window.addEventListener('online', flushPending);
    return () => window.removeEventListener('online', flushPending);
  }, [performFirestoreUpsert]);

  const upsertFirestoreMovie = useCallback(
    async (movie: Movie): Promise<void> => {
      const cleanId = sanitizeFirestoreId(movie.id);
      const path = `movies/${cleanId}`;
      try {
        await performFirestoreUpsert(movie);
        pendingRetryMoviesRef.current.delete(cleanId);
      } catch (err) {
        pendingRetryMoviesRef.current.set(cleanId, movie);
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    },
    [performFirestoreUpsert]
  );

  const patchFirestoreMovie = useCallback(
    async (
      movieId: string,
      updates: Partial<Movie>,
      fallbackMovie?: Movie
    ): Promise<void> => {
      const cleanId = sanitizeFirestoreId(movieId);
      const base = docsByIdRef.current.get(cleanId) || fallbackMovie;
      if (!base) return;
      const merged = enrichMovie({ ...base, ...updates, id: cleanId });
      await upsertFirestoreMovie(merged);
    },
    [upsertFirestoreMovie]
  );

  const markFirestoreMovieDeleted = useCallback(async (movie: Movie): Promise<void> => {
    const cleanId = sanitizeFirestoreId(movie.id);
    const docRef = doc(db, 'movies', cleanId);
    const path = `movies/${cleanId}`;
    try {
      if (movie.isSeeded) {
        let exists = existingDocIdsRef.current.has(cleanId);
        if (!exists) {
          const snap = await getDocFromServer(docRef).catch(() => null);
          exists = Boolean(snap?.exists());
        }
        if (exists) {
          await updateDoc(docRef, {
            deleted: true,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(
            docRef,
            toFirestoreCatalogPayload(movie, {
              deleted: true,
              includeCreatedAt: true,
            })
          );
          existingDocIdsRef.current.add(cleanId);
        }
      } else {
        await deleteDoc(docRef);
        existingDocIdsRef.current.delete(cleanId);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }, []);

  return {
    firestoreMovies,
    firestoreDeletedIds,
    firestoreLoaded,
    upsertFirestoreMovie,
    patchFirestoreMovie,
    markFirestoreMovieDeleted,
  };
}
