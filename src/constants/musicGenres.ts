import type { Movie } from '../types/cinema';
import type { MusicTrack } from '../types/music';

export const TEMPLE_MUSIC_GENRE_ID = 'Temple Music';

export interface MusicGenreOption {
  id: string;
  label: string;
  searchTerm: string;
}

export const TEMPLE_MUSIC_SUBGENRES = [
  'Temple Music',
  'Gospel',
  'Worship',
  'Afrobeats',
  'Amapiano',
  'Highlife',
  'Hip-Hop',
  'R&B / Soul',
  'Pop',
  'Soundtracks',
  'Reggae',
  'Jazz',
  'Electronic',
  'Acoustic',
] as const;

export const MUSIC_GENRES: MusicGenreOption[] = [
  { id: 'Temple Music', label: 'Temple Music', searchTerm: 'Temple Music' },
  { id: 'All', label: 'All Genres', searchTerm: 'Afrobeats' },
  { id: 'Afrobeats', label: 'Afrobeats', searchTerm: 'Afrobeats Burna Boy Wizkid Rema Tems' },
  { id: 'Amapiano', label: 'Amapiano', searchTerm: 'Amapiano Asake Uncle Waffles Kabza' },
  { id: 'Hip-Hop', label: 'Hip-Hop', searchTerm: 'Hip Hop Rap' },
  { id: 'R&B / Soul', label: 'R&B / Soul', searchTerm: 'R&B Soul Tems SZA' },
  { id: 'Gospel', label: 'Gospel', searchTerm: 'Gospel Worship Sinach Nathaniel Bassey' },
  { id: 'Pop', label: 'Pop', searchTerm: 'Pop Top Hits' },
  { id: 'Soundtracks', label: 'Soundtracks', searchTerm: 'Movie Soundtrack Score Hans Zimmer' },
  { id: 'Highlife', label: 'Highlife', searchTerm: 'Highlife Flavour Cavemen' },
  { id: 'Reggae', label: 'Reggae', searchTerm: 'Reggae Dancehall Bob Marley' },
  { id: 'Jazz', label: 'Jazz', searchTerm: 'Jazz Instrumental' },
  { id: 'Electronic', label: 'Electronic', searchTerm: 'Electronic Dance EDM' },
];

const AUDIO_FILE_EXT_RE =
  /\.(mp3|m4a|m4b|aac|wav|ogg|oga|flac|opus|wma|weba|amr|aiff?|caf|mpga)(?:[?#].*)?$/i;

export function isAudioMediaFile(
  mimeType?: string,
  fileName?: string,
  url?: string
): boolean {
  const mime = (mimeType || '').trim().toLowerCase();
  if (mime.startsWith('audio/')) return true;
  if (fileName && AUDIO_FILE_EXT_RE.test(fileName.trim())) return true;
  if (url && AUDIO_FILE_EXT_RE.test(url.trim())) return true;
  return false;
}

export function isUploadedTempleMusic(
  movie: Pick<
    Movie,
    'isSeeded' | 'genre' | 'genres' | 'category' | 'mediaKind' | 'mimeType' | 'fileName' | 'videoUrl'
  >
): boolean {
  // Strict rule: Temple Music shows ONLY admin-uploaded items, never seeded catalog samples
  if (movie.isSeeded) return false;

  if (movie.mediaKind === 'music') return true;
  if (movie.genre?.toLowerCase() === 'temple music') return true;
  if (movie.genre?.toLowerCase() === 'music') return true;
  if (movie.category === 'Music') return true;
  if (
    Array.isArray(movie.genres) &&
    movie.genres.some((g) => {
      const low = g.toLowerCase();
      return low === 'temple music' || low === 'music';
    })
  ) {
    return true;
  }
  return isAudioMediaFile(movie.mimeType, movie.fileName, movie.videoUrl);
}

export function parseDurationLabelToSeconds(label?: string): number {
  const clean = (label || '').trim().toLowerCase();
  if (!clean) return 180;

  // Format: mm:ss or hh:mm:ss
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(clean)) {
    const parts = clean.split(':').map((n) => Number(n) || 0);
    if (parts.length === 2) return Math.max(10, parts[0] * 60 + parts[1]);
    if (parts.length === 3) return Math.max(10, parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }

  let total = 0;
  const h = clean.match(/(\d+)\s*h/);
  const m = clean.match(/(\d+)\s*m/);
  const s = clean.match(/(\d+)\s*s/);
  if (h) total += Number(h[1]) * 3600;
  if (m) total += Number(m[1]) * 60;
  if (s) total += Number(s[1]);
  return total > 0 ? total : 180;
}

function buildSearchLink(platform: 'spotify' | 'boomplay', artist: string, title: string): string {
  const q = encodeURIComponent(`${artist} ${title}`.trim() || 'Temple Music');
  return platform === 'spotify'
    ? `https://open.spotify.com/search/${q}`
    : `https://www.boomplay.com/search/default/${q}`;
}

export function moviesToTempleMusicTracks(
  movies: Movie[],
  query = '',
  subGenre = ''
): MusicTrack[] {
  const cleanQuery = query.trim().toLowerCase();
  const cleanSub = subGenre.trim().toLowerCase();

  const uploadedSongs = movies.filter((m) => isUploadedTempleMusic(m));

  const filtered = uploadedSongs.filter((m) => {
    const artist = (m.artist || m.director || m.uploader || 'TempleSolo').trim();
    const style = (m.musicGenre || m.genre || 'Temple Music').trim();

    if (cleanSub && cleanSub !== 'all' && cleanSub !== 'temple music') {
      const styleHaystack = `${style} ${m.genre} ${m.title} ${m.synopsis}`.toLowerCase();
      if (!styleHaystack.includes(cleanSub)) return false;
    }

    if (!cleanQuery) return true;
    const haystack = [
      m.title,
      artist,
      style,
      m.genre,
      m.uploader,
      m.synopsis,
      String(m.year),
      m.fileName,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    return cleanQuery
      .split(/\s+/)
      .filter(Boolean)
      .every((term) => haystack.includes(term));
  });

  return filtered.map((m) => {
    const artist = (m.artist || m.director || m.uploader || 'TempleSolo').trim();
    const style = (m.musicGenre || (m.genre === 'Music' ? 'Temple Music' : m.genre) || 'Temple Music').trim();
    const isAudio = isAudioMediaFile(m.mimeType, m.fileName, m.videoUrl);
    return {
      id: m.id,
      movieId: m.id,
      title: m.title,
      artist,
      album: style && style !== 'Temple Music' ? `Temple Music · ${style}` : 'Temple Music Vault',
      artworkUrl: m.posterUrl || '/app-icon.jpg',
      previewUrl: m.videoUrl || null,
      previewDurationSec: 0,
      fullDurationSec: parseDurationLabelToSeconds(m.duration),
      spotifyUrl: buildSearchLink('spotify', artist, m.title),
      boomplayUrl: buildSearchLink('boomplay', artist, m.title),
      genre: style,
      source: 'temple-upload',
      isVideo: !isAudio,
      uploader: m.uploader,
    };
  });
}

export function combineMusicSearchTerms(query: string, genre: string): string {
  const cleanQuery = query.trim();
  const cleanGenre = genre.trim();
  const genreOption = MUSIC_GENRES.find(
    (g) => g.id.toLowerCase() === cleanGenre.toLowerCase() || g.label.toLowerCase() === cleanGenre.toLowerCase()
  );

  if (!cleanGenre || cleanGenre.toLowerCase() === 'all') {
    return cleanQuery || 'Afrobeats';
  }

  if (!cleanQuery) {
    return genreOption ? genreOption.searchTerm : cleanGenre;
  }

  if (cleanQuery.toLowerCase().includes(cleanGenre.toLowerCase())) {
    return cleanQuery;
  }

  return `${cleanQuery} ${cleanGenre}`.trim();
}

export function buildSpotifySearchUrl(query: string, genre = ''): string {
  const effective = combineMusicSearchTerms(query, genre);
  return `https://open.spotify.com/search/${encodeURIComponent(effective)}`;
}

export function buildBoomplaySearchUrl(query: string, genre = ''): string {
  const effective = combineMusicSearchTerms(query, genre);
  return `https://www.boomplay.com/search/default/${encodeURIComponent(effective)}`;
}
