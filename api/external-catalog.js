// Standalone Vercel Serverless Function for TMDB + Internet Archive catalog discovery.
// Zero relative imports so Vercel Node ESM executes cleanly out of the box.

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';
const ARCHIVE_SEARCH_URL = 'https://archive.org/advancedsearch.php';
const ARCHIVE_METADATA_URL = 'https://archive.org/metadata';

const TMDB_GENRE_MAP = {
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

const TMDB_LANGUAGE_MAP = {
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

function stripHtmlAndClamp(raw, maxLen, fallback = '') {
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

function formatRuntimeMinutes(minutesRaw) {
  const mins = Number(minutesRaw);
  if (!Number.isFinite(mins) || mins <= 0) return '1h 45m';
  const total = Math.round(mins);
  const hours = Math.floor(total / 60);
  const rem = total % 60;
  if (hours <= 0) return `${rem}m`;
  return `${hours}h ${String(rem).padStart(2, '0')}m`;
}

function formatSecondsDuration(secondsOrTime) {
  if (typeof secondsOrTime === 'string') {
    const trimmed = secondsOrTime.trim();
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed)) {
      const parts = trimmed.split(':').map((n) => Number(n));
      if (parts.length === 3) return formatRuntimeMinutes(parts[0] * 60 + parts[1]);
      if (parts.length === 2) return formatRuntimeMinutes(parts[0]);
    }
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) return formatRuntimeMinutes(numeric / 60);
  } else if (typeof secondsOrTime === 'number' && Number.isFinite(secondsOrTime) && secondsOrTime > 0) {
    return formatRuntimeMinutes(secondsOrTime / 60);
  }
  return '1h 32m';
}

function mapArchiveGenre(subjects, title = '') {
  const rawList = Array.isArray(subjects) ? subjects : typeof subjects === 'string' ? [subjects] : [];
  const combined = `${rawList.join(' ')} ${title}`.toLowerCase();
  const matched = [];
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
  if (/drama|romance/.test(combined)) matched.push('Drama');
  if (matched.length === 0) matched.push('Drama');
  return { genre: matched[0], genres: Array.from(new Set(matched)) };
}

function selectBestArchiveMp4(identifier, files) {
  if (!identifier || !Array.isArray(files) || files.length === 0) return null;
  const mp4Candidates = files.filter((f) => {
    if (!f || typeof f.name !== 'string') return false;
    const nameLower = f.name.toLowerCase();
    if (!nameLower.endsWith('.mp4')) return false;
    if (
      nameLower.includes('_512kb.mp4') &&
      files.some((other) => {
        const o = (other.name || '').toLowerCase();
        return o.endsWith('.mp4') && !o.includes('_512kb.mp4');
      })
    ) {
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
  const quality =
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

function getTmdbAuthConfig() {
  const apiKey = (process.env.TMDB_API_KEY || '').trim();
  const readToken = (process.env.TMDB_READ_ACCESS_TOKEN || '').trim();
  return { apiKey, readToken, configured: Boolean(apiKey || readToken) };
}

async function fetchJsonWithTimeout(url, init = {}, timeoutMs = 8000) {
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
    if (!res.ok) throw new Error(`Upstream HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTmdbJson(endpointPath, params = {}) {
  const auth = getTmdbAuthConfig();
  if (!auth.configured) return null;
  const url = new URL(`${TMDB_BASE_URL}${endpointPath}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers = {};
  if (auth.readToken) headers.Authorization = `Bearer ${auth.readToken}`;
  else if (auth.apiKey) url.searchParams.set('api_key', auth.apiKey);
  return fetchJsonWithTimeout(url.toString(), { headers }, 8000);
}

function extractBestTmdbTrailerUrl(videos) {
  const list = videos?.results;
  if (!Array.isArray(list) || list.length === 0) return undefined;
  const yt = list.filter((v) => v?.site === 'YouTube' && typeof v.key === 'string' && /^[A-Za-z0-9_-]{6,20}$/.test(v.key));
  if (yt.length === 0) return undefined;
  const scored = [...yt].sort((a, b) => {
    const score = (item) =>
      (item.type === 'Trailer' ? 40 : item.type === 'Teaser' ? 20 : 5) + (item.official ? 20 : 0);
    return score(b) - score(a);
  });
  return scored[0]?.key ? `https://www.youtube.com/watch?v=${scored[0].key}` : undefined;
}

function mapTmdbMovieToMovie(raw) {
  if (!raw || !raw.id || !raw.title || raw.adult) return null;
  const genreNames = [];
  if (Array.isArray(raw.genres)) {
    for (const g of raw.genres) {
      if (g?.id && TMDB_GENRE_MAP[g.id]) genreNames.push(TMDB_GENRE_MAP[g.id]);
    }
  } else if (Array.isArray(raw.genre_ids)) {
    for (const gid of raw.genre_ids) {
      if (TMDB_GENRE_MAP[gid]) genreNames.push(TMDB_GENRE_MAP[gid]);
    }
  }
  const uniqueGenres = Array.from(new Set(genreNames));
  const primaryGenre = uniqueGenres[0] || 'Action';
  const langCode = (raw.original_language || 'en').toLowerCase();
  const country =
    raw.production_countries?.[0]?.name ||
    (langCode === 'ko' ? 'South Korea' : langCode === 'ja' ? 'Japan' : 'International');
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
  const createdAt =
    raw.release_date && /^\d{4}-\d{2}-\d{2}$/.test(raw.release_date)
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

function mapTmdbUpcoming(raw) {
  if (!raw || !raw.id || !raw.title || raw.adult || !raw.release_date) return null;
  const genreId = raw.genre_ids?.[0];
  const genre = (genreId && TMDB_GENRE_MAP[genreId]) || 'Action';
  const posterUrl = raw.poster_path ? `${TMDB_IMAGE_BASE}/w500${raw.poster_path}` : '/app-icon.jpg';
  return {
    id: `tmdb-upcoming-${raw.id}`,
    externalId: String(raw.id),
    sourceType: 'tmdb',
    title: stripHtmlAndClamp(raw.title, 140, 'Upcoming Release'),
    genre,
    genres: (raw.genre_ids || []).map((id) => TMDB_GENRE_MAP[id]).filter(Boolean),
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

async function fetchArchiveMoviesByQuery(searchClause, rows) {
  try {
    const url = new URL(ARCHIVE_SEARCH_URL);
    url.searchParams.set('q', searchClause);
    for (const f of ['identifier', 'title', 'description', 'year', 'creator', 'subject', 'downloads', 'avg_rating']) {
      url.searchParams.append('fl[]', f);
    }
    url.searchParams.append('sort[]', 'downloads desc');
    url.searchParams.set('rows', String(rows));
    url.searchParams.set('page', '1');
    url.searchParams.set('output', 'json');

    const data = await fetchJsonWithTimeout(url.toString(), {}, 8500);
    const docs = Array.isArray(data?.response?.docs) ? data.response.docs : [];
    const candidates = docs.filter((d) => d?.identifier && /^[A-Za-z0-9._-]+$/.test(d.identifier) && d.title);

    const resolved = [];
    for (let i = 0; i < candidates.length; i += 4) {
      const slice = candidates.slice(i, i + 4);
      const batch = await Promise.all(
        slice.map(async (doc) => {
          const identifier = String(doc.identifier);
          try {
            const meta = await fetchJsonWithTimeout(`${ARCHIVE_METADATA_URL}/${encodeURIComponent(identifier)}/files`, {}, 6500);
            const bestMp4 = selectBestArchiveMp4(identifier, meta?.result || []);
            if (!bestMp4) return null;
            const title = stripHtmlAndClamp(doc.title, 140, identifier);
            const { genre, genres } = mapArchiveGenre(doc.subject, title);
            const parsedYear = Number(doc.year);
            const year = Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 2030 ? Math.round(parsedYear) : 1968;
            const ratingNum = Number(doc.avg_rating);
            const imdbRating = Number.isFinite(ratingNum) && ratingNum > 0 ? Math.min(9.6, Math.max(5.5, Math.round(ratingNum * 16) / 10)) : 7.4;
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
              synopsis: stripHtmlAndClamp(doc.description, 600, 'Full-length public domain feature film available via Internet Archive.'),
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
      for (const item of batch) if (item) resolved.push(item);
    }
    return resolved;
  } catch {
    return [];
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const action = String(req.query?.action || 'catalog').trim().toLowerCase();
    const auth = getTmdbAuthConfig();

    if (action === 'search') {
      const q = String(req.query?.q || '').trim().slice(0, 100);
      if (q.length < 2) {
        res.status(200).json({ movies: [], tmdbConfigured: auth.configured });
        return;
      }
      const safeArchiveTerm = q.replace(/["\\()]/g, ' ').trim();
      const [tmdbResults, archiveResults] = await Promise.all([
        auth.configured
          ? fetchTmdbJson('/search/movie', { query: q, include_adult: 'false', language: 'en-US', page: '1' })
              .then((d) => (d?.results || []).slice(0, 10).map(mapTmdbMovieToMovie).filter(Boolean))
              .catch(() => [])
          : Promise.resolve([]),
        safeArchiveTerm
          ? fetchArchiveMoviesByQuery(`mediatype:(movies) AND format:(MPEG4) AND (${safeArchiveTerm}) -subject:(adult OR xxx)`, 6)
          : Promise.resolve([]),
      ]);
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
      res.status(200).json({ movies: [...tmdbResults, ...archiveResults], tmdbConfigured: auth.configured });
      return;
    }

    if (action === 'tmdb') {
      const cleanId = String(req.query?.id || '').replace(/^tmdb-/i, '').trim();
      if (!/^\d{1,12}$/.test(cleanId) || !auth.configured) {
        res.status(404).json({ error: 'TMDB title not found or TMDB API not configured.' });
        return;
      }
      const detailed = await fetchTmdbJson(`/movie/${cleanId}`, {
        append_to_response: 'videos,credits',
        language: 'en-US',
      });
      const movie = detailed ? mapTmdbMovieToMovie(detailed) : null;
      if (!movie) {
        res.status(404).json({ error: 'TMDB title not found.' });
        return;
      }
      res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=1800');
      res.status(200).json({ movie });
      return;
    }

    const [archiveMovies, tmdbData] = await Promise.all([
      fetchArchiveMoviesByQuery(
        'mediatype:(movies) AND collection:(feature_films) AND format:(MPEG4) -subject:(adult OR xxx)',
        14
      ),
      (async () => {
        if (!auth.configured) return { trending: [], upcoming: [] };
        try {
          const [trendingRes, upcomingRes] = await Promise.all([
            fetchTmdbJson('/trending/movie/week', { language: 'en-US' }),
            fetchTmdbJson('/movie/upcoming', { language: 'en-US', page: '1' }),
          ]);
          const rawTrending = Array.isArray(trendingRes?.results) ? trendingRes.results.slice(0, 12) : [];
          const trending = await Promise.all(
            rawTrending.map(async (item, idx) => {
              if (!item?.id) return null;
              if (idx < 8) {
                try {
                  const detailed = await fetchTmdbJson(`/movie/${item.id}`, {
                    append_to_response: 'videos,credits',
                    language: 'en-US',
                  });
                  if (detailed) return mapTmdbMovieToMovie(detailed);
                } catch {
                  // Fallback
                }
              }
              return mapTmdbMovieToMovie(item);
            })
          );
          const todayStr = new Date().toISOString().slice(0, 10);
          const upcoming = (Array.isArray(upcomingRes?.results) ? upcomingRes.results : [])
            .filter((u) => !u.release_date || u.release_date >= todayStr)
            .slice(0, 8)
            .map(mapTmdbUpcoming)
            .filter(Boolean);
          return { trending: trending.filter(Boolean), upcoming };
        } catch {
          return { trending: [], upcoming: [] };
        }
      })(),
    ]);

    res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=1800');
    res.status(200).json({
      archiveMovies,
      tmdbTrending: tmdbData.trending,
      tmdbUpcoming: tmdbData.upcoming,
      tmdbConfigured: auth.configured,
      fetchedAt: new Date().toISOString(),
    });
  } catch {
    res.status(500).json({ error: 'Could not load external movie catalog.' });
  }
}
