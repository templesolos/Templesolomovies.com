import heroMidnightMeridian from '../assets/images/hero_midnight_meridian_1794734028437.jpg';
import posterGoldenHarbor from '../assets/images/poster_golden_harbor_1794734029335.jpg';
import posterIronHorizon from '../assets/images/poster_iron_horizon_1794734030987.jpg';
import posterOrbitalDrift from '../assets/images/poster_orbital_drift_1794734028947.jpg';
import posterVelvetEcho from '../assets/images/poster_velvet_echo_1794734030259.jpg';
import upcomingCinderPass from '../assets/images/upcoming_cinder_pass_1794747753251.jpg';
import upcomingCopperSymphony from '../assets/images/upcoming_copper_symphony_1794747752684.jpg';
import upcomingGlassMonsoon from '../assets/images/upcoming_glass_monsoon_1794747751625.jpg';
import upcomingSolsticeStation from '../assets/images/upcoming_solstice_station_1794747751566.jpg';
import type { Movie, UpcomingMovie } from '../types/cinema';
import type { MusicTrack } from '../types/music';
import { combineMusicSearchTerms } from '../constants/musicGenres';
import { enrichMovie } from '../utils/movieMetadata';

const BUNDLED_POSTER_BY_BASENAME: Record<string, string> = {
  'midnight_meridian_poster.jpg': heroMidnightMeridian,
  'midnight_meridian_backdrop.jpg': heroMidnightMeridian,
  'obsidian_dawn_poster.jpg': posterIronHorizon,
  'obsidian_dawn_backdrop.jpg': heroMidnightMeridian,
  'iron_horizon_poster.jpg': posterIronHorizon,
  'golden_harbor_poster.jpg': posterGoldenHarbor,
  'orbital_drift_poster.jpg': posterOrbitalDrift,
  'velvet_echo_poster.jpg': posterVelvetEcho,
  'upcoming_cinder_pass.jpg': upcomingCinderPass,
  'upcoming_copper_symphony.jpg': upcomingCopperSymphony,
  'upcoming_glass_monsoon.jpg': upcomingGlassMonsoon,
  'upcoming_solstice_station.jpg': upcomingSolsticeStation,
};

const FALLBACK_POSTER_POOL = [
  heroMidnightMeridian,
  posterIronHorizon,
  posterGoldenHarbor,
  posterOrbitalDrift,
  posterVelvetEcho,
];

export function getFallbackPosterByKey(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_POSTER_POOL[hash % FALLBACK_POSTER_POOL.length] || heroMidnightMeridian;
}

export function resolveStaticPosterAsset(url?: string, fallbackKey = ''): string {
  if (!url) return fallbackKey ? getFallbackPosterByKey(fallbackKey) : heroMidnightMeridian;
  const trimmed = url.trim();
  const storageIdx = trimmed.indexOf('/storage/posters/');
  if (storageIdx !== -1) {
    const fileName = trimmed.slice(storageIdx + '/storage/posters/'.length).split('?')[0];
    return BUNDLED_POSTER_BY_BASENAME[fileName] || (fallbackKey ? getFallbackPosterByKey(fallbackKey) : heroMidnightMeridian);
  }
  return trimmed;
}

const RAW_STATIC_MOVIES: Movie[] = [
  {
    id: 'movie-obsidian-dawn',
    title: 'Obsidian Dawn',
    genre: 'Sci-Fi',
    year: 2024,
    duration: '2h 14m',
    quality: '4K UHD',
    director: 'Kofi Mensah',
    uploader: 'TempleSolo',
    synopsis:
      'In a fortified orbital metropolis under solar siege, an elite tactical vanguard descends to reclaim the last obsidian power spire before dawn.',
    imdbRating: 8.8,
    posterUrl: posterIronHorizon,
    backdropUrl: heroMidnightMeridian,
    videoUrl: '',
    fileName: 'obsidian-dawn-4k.mp4',
    fileSizeBytes: 147922,
    mimeType: 'video/mp4',
    downloads: 1842,
    featured: true,
    isSeeded: true,
    createdAt: '2026-11-16T02:00:00.000Z',
  },
  {
    id: 'movie-lagos-bloodline',
    title: 'Lagos Bloodline',
    genre: 'Nollywood',
    year: 2026,
    duration: '2h 18m',
    quality: '4K UHD',
    director: 'Tunde Adeyemi',
    uploader: 'TempleSolo',
    synopsis:
      'When a coastal shipping empire faces a hostile takeover on Victoria Island, a fearless matriarch fights to safeguard her family legacy.',
    imdbRating: 8.6,
    posterUrl: posterVelvetEcho,
    videoUrl: '',
    fileName: 'lagos-bloodline-4k.mp4',
    fileSizeBytes: 91836,
    mimeType: 'video/mp4',
    downloads: 1480,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T15:00:00.000Z',
  },
  {
    id: 'movie-midnight-meridian',
    title: 'The Midnight Meridian',
    genre: 'Thriller',
    year: 2026,
    duration: '2h 14m',
    quality: '4K UHD',
    director: 'Julian Vance',
    uploader: 'TempleSolo',
    synopsis:
      'A nocturnal transit investigator uncovers a city-wide ledger of erased departures along the harbor bridge, racing the dawn tide before the archive goes dark.',
    imdbRating: 9.1,
    posterUrl: heroMidnightMeridian,
    backdropUrl: heroMidnightMeridian,
    videoUrl: '',
    fileName: 'the-midnight-meridian-4k.mp4',
    fileSizeBytes: 244533,
    mimeType: 'video/mp4',
    downloads: 1428,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-10T18:00:00.000Z',
  },
  {
    id: 'movie-neon-voyager',
    title: 'Neon Voyager',
    genre: 'Sci-Fi',
    year: 2026,
    duration: '2h 20m',
    quality: '4K UHD',
    director: 'Elena Rostova',
    uploader: 'TempleSolo',
    synopsis:
      'Piloting an experimental light-sail cruiser past Jupiter, a navigator decodes an interstellar beacon pulsing inside a cosmic dust storm.',
    imdbRating: 8.9,
    posterUrl: posterOrbitalDrift,
    videoUrl: '',
    fileName: 'neon-voyager-4k.mp4',
    fileSizeBytes: 103119,
    mimeType: 'video/mp4',
    downloads: 1365,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T11:00:00.000Z',
  },
  {
    id: 'movie-vengeance-protocol',
    title: 'Vengeance Protocol',
    genre: 'Action',
    year: 2025,
    duration: '2h 04m',
    quality: '4K UHD',
    director: 'Devon Kade',
    uploader: 'TempleSolo',
    synopsis:
      'After a black-ops extraction team is burned mid-mission, a lone operative activates a forgotten counter-strike dossier across three borders.',
    imdbRating: 8.1,
    posterUrl: posterIronHorizon,
    videoUrl: '',
    fileName: 'vengeance-protocol-4k.mp4',
    fileSizeBytes: 147922,
    mimeType: 'video/mp4',
    downloads: 1320,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T19:00:00.000Z',
  },
  {
    id: 'movie-chiefs-oath',
    title: "The Chief's Oath",
    genre: 'Nollywood',
    year: 2026,
    duration: '2h 08m',
    quality: '4K UHD',
    director: 'Amara Okafor',
    uploader: 'TempleSolo',
    synopsis:
      'Bound by an ancient royal vow, a young heir returns from abroad to confront palace intrigue and unite two rival provinces.',
    imdbRating: 8.4,
    posterUrl: posterGoldenHarbor,
    videoUrl: '',
    fileName: 'the-chiefs-oath-4k.mp4',
    fileSizeBytes: 117429,
    mimeType: 'video/mp4',
    downloads: 1295,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T14:00:00.000Z',
  },
  {
    id: 'movie-project-nebula',
    title: 'Project Nebula',
    genre: 'Sci-Fi',
    year: 2025,
    duration: '2h 15m',
    quality: '4K UHD',
    director: 'Henrik Lindqvist',
    uploader: 'TempleSolo',
    synopsis:
      'When deep-space observatory sensors capture an artificial horizon anomaly, two astrophysicists launch a daring rescue flight.',
    imdbRating: 8.0,
    posterUrl: upcomingSolsticeStation,
    videoUrl: '',
    fileName: 'project-nebula-4k.mp4',
    fileSizeBytes: 150613,
    mimeType: 'video/mp4',
    downloads: 1210,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T10:00:00.000Z',
  },
  {
    id: 'movie-black-ops-iii',
    title: 'Black Ops III',
    genre: 'Action',
    year: 2025,
    duration: '2h 14m',
    quality: '4K UHD',
    director: 'Marcus Cole',
    uploader: 'TempleSolo',
    synopsis:
      'An armored strike squad infiltrates a subterranean rail fortress to disarm an autonomous satellite uplink before countdown zero.',
    imdbRating: 7.9,
    posterUrl: upcomingCinderPass,
    videoUrl: '',
    fileName: 'black-ops-iii-4k.mp4',
    fileSizeBytes: 107923,
    mimeType: 'video/mp4',
    downloads: 1185,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T18:00:00.000Z',
  },
  {
    id: 'movie-money-and-blood',
    title: 'Money & Blood',
    genre: 'Nollywood',
    year: 2025,
    duration: '1h 59m',
    quality: '1080p HD',
    director: 'Chidi Nwosu',
    uploader: 'TempleSolo',
    synopsis:
      'Two childhood friends turned high-stakes Lagos financiers find their brotherhood tested when a billion-naira ledger vanishes overnight.',
    imdbRating: 7.7,
    posterUrl: upcomingCopperSymphony,
    videoUrl: '',
    fileName: 'money-and-blood-1080p.mp4',
    fileSizeBytes: 120407,
    mimeType: 'video/mp4',
    downloads: 1170,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T13:00:00.000Z',
  },
  {
    id: 'movie-asahi-the-heir',
    title: 'Asahi: The Heir',
    genre: 'Nollywood',
    year: 2026,
    duration: '2h 11m',
    quality: '4K UHD',
    director: 'Ngozi Eze',
    uploader: 'TempleSolo',
    synopsis:
      'Returning home after years in exile, Asahi must outmaneuver treacherous councilmen to claim his rightful throne.',
    imdbRating: 8.2,
    posterUrl: posterGoldenHarbor,
    videoUrl: '',
    fileName: 'asahi-the-heir-4k.mp4',
    fileSizeBytes: 117429,
    mimeType: 'video/mp4',
    downloads: 1085,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T12:00:00.000Z',
  },
  {
    id: 'movie-redemption-strike',
    title: 'Redemption Strike',
    genre: 'Action',
    year: 2025,
    duration: '1h 56m',
    quality: '1080p HD',
    director: 'Mateo Silva',
    uploader: 'TempleSolo',
    synopsis:
      'With sixty minutes before an offshore rig detonates, a disgraced tactician teams up with coastal defenders for one final assault.',
    imdbRating: 7.4,
    posterUrl: upcomingGlassMonsoon,
    videoUrl: '',
    fileName: 'redemption-strike-1080p.mp4',
    fileSizeBytes: 119937,
    mimeType: 'video/mp4',
    downloads: 1044,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T17:00:00.000Z',
  },
  {
    id: 'movie-shadow-hunt',
    title: 'Shadow Hunt',
    genre: 'Action',
    year: 2025,
    duration: '2h 02m',
    quality: '4K UHD',
    director: 'Julian Vance',
    uploader: 'TempleSolo',
    synopsis:
      'Through rain-slicked harbor alleys, a relentless tracker hunts the phantom courier carrying encrypted syndicate keys.',
    imdbRating: 8.3,
    posterUrl: heroMidnightMeridian,
    videoUrl: '',
    fileName: 'shadow-hunt-4k.mp4',
    fileSizeBytes: 244533,
    mimeType: 'video/mp4',
    downloads: 992,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T16:00:00.000Z',
  },
  {
    id: 'movie-stasis-loop',
    title: 'Stasis Loop',
    genre: 'Sci-Fi',
    year: 2025,
    duration: '1h 54m',
    quality: '1080p HD',
    director: 'Clara Moreau',
    uploader: 'TempleSolo',
    synopsis:
      'Trapped inside a recurring twelve-hour cryo-hibernation cycle, an engineer leaves tactical clues for her own future self.',
    imdbRating: 7.3,
    posterUrl: posterOrbitalDrift,
    videoUrl: '',
    fileName: 'stasis-loop-1080p.mp4',
    fileSizeBytes: 103119,
    mimeType: 'video/mp4',
    downloads: 940,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T09:00:00.000Z',
  },
  {
    id: 'movie-lagos-symphony-live',
    title: 'Lagos Symphony: Live Sessions',
    genre: 'Music',
    category: 'Music',
    country: 'Nigeria',
    year: 2026,
    duration: '1h 32m',
    quality: '4K UHD',
    director: 'Amara Okafor',
    uploader: 'TempleSolo',
    synopsis:
      'Recorded live inside a candlelit concert hall, an acoustic collective blends orchestral brass, talking drums, and soaring vocal arrangements.',
    imdbRating: 8.6,
    posterUrl: upcomingCopperSymphony,
    videoUrl: '',
    fileName: 'lagos-symphony-live-4k.mp4',
    fileSizeBytes: 120407,
    mimeType: 'video/mp4',
    downloads: 915,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T12:30:00.000Z',
  },
  {
    id: 'movie-void-protocol',
    title: 'Void Protocol',
    genre: 'Sci-Fi',
    year: 2026,
    duration: '2h 06m',
    quality: '4K UHD',
    director: 'Soren Patel',
    uploader: 'TempleSolo',
    synopsis:
      'At the edge of an uncharted wormhole relay, a tactical commander enforces the final quarantine protocol.',
    imdbRating: 7.6,
    posterUrl: upcomingSolsticeStation,
    videoUrl: '',
    fileName: 'void-protocol-4k.mp4',
    fileSizeBytes: 150613,
    mimeType: 'video/mp4',
    downloads: 880,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-15T08:00:00.000Z',
  },
  {
    id: 'movie-golden-harbor',
    title: 'Golden Harbor',
    genre: 'Drama',
    year: 2025,
    duration: '1h 58m',
    quality: '1080p HD',
    director: 'Marcus Chen',
    uploader: 'TempleSolo',
    synopsis:
      'Over a single fog-bound weekend on Pier 19, a retired dockmaster confronts the shipping syndicate that built his town and nearly sank his family.',
    imdbRating: 8.5,
    posterUrl: posterGoldenHarbor,
    videoUrl: '',
    fileName: 'golden-harbor-1080p.mp4',
    fileSizeBytes: 117429,
    mimeType: 'video/mp4',
    downloads: 876,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-12T09:15:00.000Z',
  },
  {
    id: 'movie-velvet-echo',
    title: 'Velvet Echo',
    genre: 'Mystery',
    year: 2026,
    duration: '1h 49m',
    quality: '1080p HD',
    director: 'Clara Moreau',
    uploader: 'TempleSolo',
    synopsis:
      'When an abandoned 1930s opera house opens for one unannounced rehearsal, a sound archivist discovers that the stage acoustics preserve conversations decades after they were spoken.',
    imdbRating: 7.8,
    posterUrl: posterVelvetEcho,
    videoUrl: '',
    fileName: 'velvet-echo-1080p.mp4',
    fileSizeBytes: 91836,
    mimeType: 'video/mp4',
    downloads: 742,
    featured: false,
    isSeeded: true,
    createdAt: '2026-11-13T16:45:00.000Z',
  },
];

export const STATIC_SHOWCASE_MOVIES: Movie[] = RAW_STATIC_MOVIES.map(enrichMovie);

export const STATIC_SHOWCASE_UPCOMING: UpcomingMovie[] = [
  {
    id: 'upcoming-glass-monsoon',
    title: 'The Glass Monsoon',
    genre: 'Thriller',
    releaseDate: '2026-11-24',
    duration: '2h 09m',
    quality: '4K UHD',
    director: 'Nadia Thorne',
    synopsis:
      'During a five-day coastal blackout, a harbor customs archivist traces a vanished freight manifest across rain-flooded granite bridges.',
    posterUrl: upcomingGlassMonsoon,
    subscriberCount: 42,
    createdAt: '2026-11-15T04:00:00.000Z',
  },
  {
    id: 'upcoming-solstice-station',
    title: 'Solstice Station',
    genre: 'Sci-Fi',
    releaseDate: '2026-12-03',
    duration: '2h 22m',
    quality: '4K UHD',
    director: 'Henrik Lindqvist',
    synopsis:
      'A solo botanist aboard a ringed-planet conservatory receives a delayed acoustic signal from an expedition presumed lost for twenty years.',
    posterUrl: upcomingSolsticeStation,
    subscriberCount: 68,
    createdAt: '2026-11-15T04:10:00.000Z',
  },
  {
    id: 'upcoming-copper-symphony',
    title: 'The Copper Symphony',
    genre: 'Documentary',
    releaseDate: '2026-12-12',
    duration: '1h 44m',
    quality: '1080p HD',
    director: 'Amara Okafor',
    synopsis:
      'Inside a century-old municipal concert hall slated for restoration, brass luthiers and archivists race to record every surviving acoustic echo.',
    posterUrl: upcomingCopperSymphony,
    subscriberCount: 31,
    createdAt: '2026-11-15T04:20:00.000Z',
  },
  {
    id: 'upcoming-cinder-pass',
    title: 'Cinder Pass',
    genre: 'Action',
    releaseDate: '2026-12-20',
    duration: '2h 04m',
    quality: '4K UHD',
    director: 'Mateo Silva',
    synopsis:
      'A high-altitude telegraph courier guides a stranded survey crew through narrow basalt canyon switchbacks before winter snow seals the ridge.',
    posterUrl: upcomingCinderPass,
    subscriberCount: 55,
    createdAt: '2026-11-15T04:30:00.000Z',
  },
];

function buildPlatformSearchUrl(base: 'spotify' | 'boomplay', artist: string, title: string): string {
  const q = encodeURIComponent(`${artist} ${title}`.trim());
  return base === 'spotify'
    ? `https://open.spotify.com/search/${q}`
    : `https://www.boomplay.com/search/default/${q}`;
}

export const STATIC_CURATED_MUSIC_TRACKS: MusicTrack[] = [
  {
    id: 'static-afro-1',
    title: 'Lagos Symphony: Opening Movement',
    artist: 'Temple Orchestra',
    album: 'Lagos Symphony: Live Sessions',
    artworkUrl: upcomingCopperSymphony,
    previewUrl: null,
    previewDurationSec: 30,
    fullDurationSec: 214,
    spotifyUrl: buildPlatformSearchUrl('spotify', 'Burna Boy', 'Afrobeats'),
    boomplayUrl: buildPlatformSearchUrl('boomplay', 'Burna Boy', 'Afrobeats'),
    genre: 'Afrobeats',
    source: 'itunes-preview',
  },
  {
    id: 'static-afro-2',
    title: 'Midnight Meridian Theme',
    artist: 'Julian Vance Ensemble',
    album: 'The Midnight Meridian OST',
    artworkUrl: heroMidnightMeridian,
    previewUrl: null,
    previewDurationSec: 30,
    fullDurationSec: 198,
    spotifyUrl: buildPlatformSearchUrl('spotify', 'Wizkid', 'Made In Lagos'),
    boomplayUrl: buildPlatformSearchUrl('boomplay', 'Wizkid', 'Made In Lagos'),
    genre: 'Soundtrack',
    source: 'itunes-preview',
  },
  {
    id: 'static-afro-3',
    title: 'Victoria Island Gold',
    artist: 'Amara & Friends',
    album: 'Lagos Bloodline OST',
    artworkUrl: posterVelvetEcho,
    previewUrl: null,
    previewDurationSec: 30,
    fullDurationSec: 186,
    spotifyUrl: buildPlatformSearchUrl('spotify', 'Tems', 'Free Mind'),
    boomplayUrl: buildPlatformSearchUrl('boomplay', 'Tems', 'Free Mind'),
    genre: 'Afrobeats',
    source: 'itunes-preview',
  },
  {
    id: 'static-afro-4',
    title: 'Solstice Drift',
    artist: 'Elena Rostova Quartet',
    album: 'Neon Voyager Score',
    artworkUrl: posterOrbitalDrift,
    previewUrl: null,
    previewDurationSec: 30,
    fullDurationSec: 240,
    spotifyUrl: buildPlatformSearchUrl('spotify', 'Rema', 'Calm Down'),
    boomplayUrl: buildPlatformSearchUrl('boomplay', 'Rema', 'Calm Down'),
    genre: 'Amapiano',
    source: 'itunes-preview',
  },
];

interface ItunesSearchRow {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackTimeMillis?: number;
  primaryGenreName?: string;
}

export async function searchItunesPreviewsDirect(
  query: string,
  genre: string,
  signal?: AbortSignal
): Promise<MusicTrack[]> {
  const effective = combineMusicSearchTerms(query, genre);
  const genreTag = genre && genre.toLowerCase() !== 'all' ? genre : '';
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(effective)}&media=music&entity=song&limit=16`;
  const resp = await fetch(url, { signal });
  if (!resp.ok) {
    throw new Error(`iTunes Search HTTP ${resp.status}`);
  }
  const json = (await resp.json()) as { results?: ItunesSearchRow[] };
  const rows = Array.isArray(json.results) ? json.results : [];
  return rows
    .filter((item) => item.trackId && item.trackName && item.artistName)
    .map((item) => {
      const title = item.trackName || 'Untitled Track';
      const artist = item.artistName || 'Unknown Artist';
      return {
        id: `itunes-${item.trackId}`,
        title,
        artist,
        album: item.collectionName || 'Single',
        artworkUrl: (item.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
        previewUrl: item.previewUrl || null,
        previewDurationSec: 30,
        fullDurationSec: item.trackTimeMillis
          ? Math.max(30, Math.round(item.trackTimeMillis / 1000))
          : 180,
        spotifyUrl: buildPlatformSearchUrl('spotify', artist, title),
        boomplayUrl: buildPlatformSearchUrl('boomplay', artist, title),
        genre: genreTag || item.primaryGenreName || 'Music',
        source: 'itunes-preview',
      };
    });
}
