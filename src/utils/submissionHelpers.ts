import { resolveApiUrl } from '../services/cloudinary';
import type { Movie, SubmissionRecord } from '../types/cinema';

export function assertValidCloudMediaUrl(url: string, required: boolean): string {
  const trimmed = (url || '').trim();
  if (!trimmed) {
    if (required) {
      throw new Error('Uploaded file URL is missing. Please upload the file to cloud storage first.');
    }
    return '';
  }
  if (/^(blob:|file:|data:)/i.test(trimmed)) {
    throw new Error('Local or blob URLs cannot be saved. Please upload the file to cloud storage first.');
  }
  const resolved = trimmed.startsWith('/')
    ? (() => {
        const apiResolved = resolveApiUrl(trimmed);
        if (/^https?:\/\//i.test(apiResolved)) return apiResolved;
        if (typeof window !== 'undefined' && window.location?.origin) {
          return `${window.location.origin}${apiResolved}`;
        }
        return apiResolved;
      })()
    : trimmed;
  if (required && !/^https?:\/\//i.test(resolved)) {
    throw new Error('File URL must be a valid public cloud URL.');
  }
  return resolved.slice(0, 1200);
}

export function buildApprovedMovieFromSubmissionRecord(submission: SubmissionRecord): Movie {
  if (submission.type === 'movie') {
    const movieId = `movie-sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const parsedYear = Number(submission.artist_or_year);
    const year =
      Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 2035
        ? parsedYear
        : new Date(submission.created_at_ms || Date.now()).getFullYear();
    return {
      id: movieId,
      title: submission.title,
      genre: submission.music_genre || 'Action',
      category: 'Movies',
      mediaKind: 'video',
      country: submission.country,
      year,
      duration: submission.duration || '1h 45m',
      quality: submission.quality || '1080p HD',
      director: submission.user_name || 'Community',
      uploader: submission.user_name,
      synopsis: submission.description || `${submission.title} (${year})`,
      imdbRating: 8.2,
      ageRating: 'PG-13',
      posterUrl: submission.cover_url || '/app-icon.jpg',
      backdropUrl: submission.cover_url || '/app-icon.jpg',
      videoUrl: submission.file_url,
      fileName: submission.file_name || 'movie.mp4',
      fileSizeBytes: submission.file_size_bytes || 0,
      mimeType: submission.mime_type || 'video/mp4',
      downloads: 0,
      featured: false,
      isSeeded: false,
      ownerUid: submission.user_id,
      cloudinaryPublicId: submission.cloudinary_public_id,
      posterPublicId: submission.poster_public_id,
      videoPublicId: submission.cloudinary_public_id,
      cloudinaryUploaded: Boolean(submission.cloudinary_public_id),
      createdAt: new Date().toISOString(),
    };
  }

  const movieId = `movie-music-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id: movieId,
    title: submission.title,
    genre: 'Temple Music',
    category: 'Music',
    mediaKind: 'music',
    artist: submission.artist_or_year || submission.user_name,
    musicGenre: submission.music_genre || 'Afrobeats',
    country: submission.country,
    year: new Date(submission.created_at_ms || Date.now()).getFullYear(),
    duration: submission.duration || '3m 30s',
    quality: submission.quality || '1080p HD',
    director: submission.user_name || 'Independent',
    uploader: submission.user_name,
    synopsis:
      submission.description ||
      `${submission.title} by ${submission.artist_or_year || submission.user_name}`,
    imdbRating: 8.0,
    ageRating: 'G',
    posterUrl: submission.cover_url || '/app-icon.jpg',
    backdropUrl: submission.cover_url || '/app-icon.jpg',
    videoUrl: submission.file_url,
    fileName: submission.file_name || 'track.mp3',
    fileSizeBytes: submission.file_size_bytes || 0,
    mimeType: submission.mime_type || 'audio/mpeg',
    downloads: 0,
    featured: false,
    isSeeded: false,
    ownerUid: submission.user_id,
    cloudinaryPublicId: submission.cloudinary_public_id,
    posterPublicId: submission.poster_public_id,
    videoPublicId: submission.cloudinary_public_id,
    cloudinaryUploaded: Boolean(submission.cloudinary_public_id),
    createdAt: new Date().toISOString(),
  };
}
