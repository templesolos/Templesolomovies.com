import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { Movie, MovieQuality, MusicSubmission } from '../types/cinema';

const MUSIC_SUBMISSIONS_COLLECTION = 'musicSubmissions';

function toMs(val: unknown): number {
  if (!val) return Date.now();
  if (typeof val === 'number') return val;
  if (typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  return Date.now();
}

function makeSubmissionId(): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `msub_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function mapSubmission(id: string, d: Record<string, unknown>): MusicSubmission {
  const rawStatus = String(d.status || 'pending');
  const status: MusicSubmission['status'] =
    rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';

  return {
    submissionId: typeof d.submissionId === 'string' ? d.submissionId : id,
    submitterUid: String(d.submitterUid || ''),
    submitterName: String(d.submitterName || 'Member').slice(0, 40),
    submitterAvatarUrl: typeof d.submitterAvatarUrl === 'string' ? d.submitterAvatarUrl : '',
    title: String(d.title || 'Untitled Track').slice(0, 140),
    artist: String(d.artist || 'Independent Artist').slice(0, 100),
    musicGenre: String(d.musicGenre || 'Afrobeats').slice(0, 60),
    director: String(d.director || 'Independent').slice(0, 100),
    year: Math.min(2035, Math.max(1900, Number(d.year) || new Date().getFullYear())),
    duration: String(d.duration || '3m 30s').slice(0, 32),
    quality: (String(d.quality || '1080p HD').slice(0, 24) as MovieQuality) || '1080p HD',
    country: typeof d.country === 'string' && d.country.trim() ? d.country.trim().slice(0, 60) : undefined,
    synopsis: String(d.synopsis || '').slice(0, 1200),
    posterUrl: String(d.posterUrl || '/app-icon.jpg').slice(0, 1000),
    audioUrl: String(d.audioUrl || '').slice(0, 1200),
    fileName: String(d.fileName || 'track.mp3').slice(0, 260),
    fileSizeBytes: Math.max(0, Number(d.fileSizeBytes) || 0),
    mimeType: String(d.mimeType || 'audio/mpeg').slice(0, 120),
    cloudinaryPublicId:
      typeof d.cloudinaryPublicId === 'string' && d.cloudinaryPublicId.trim()
        ? d.cloudinaryPublicId.trim().slice(0, 300)
        : undefined,
    posterPublicId:
      typeof d.posterPublicId === 'string' && d.posterPublicId.trim()
        ? d.posterPublicId.trim().slice(0, 300)
        : undefined,
    status,
    reviewNote: typeof d.reviewNote === 'string' ? d.reviewNote.slice(0, 300) : undefined,
    approvedMovieId:
      typeof d.approvedMovieId === 'string' && d.approvedMovieId.trim()
        ? d.approvedMovieId.trim()
        : undefined,
    reviewedByUid:
      typeof d.reviewedByUid === 'string' && d.reviewedByUid.trim()
        ? d.reviewedByUid.trim()
        : undefined,
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

export interface CreateMusicSubmissionInput {
  submitterUid: string;
  submitterName: string;
  submitterAvatarUrl: string;
  title: string;
  artist: string;
  musicGenre: string;
  director: string;
  year: number;
  duration: string;
  quality: MovieQuality;
  country?: string;
  synopsis: string;
  posterUrl: string;
  audioUrl: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  cloudinaryPublicId?: string;
  posterPublicId?: string;
}

export async function createPendingMusicSubmission(
  input: CreateMusicSubmissionInput
): Promise<MusicSubmission> {
  const submissionId = makeSubmissionId();
  const cleanTitle = input.title.trim().slice(0, 140) || 'Untitled Track';
  const cleanArtist = input.artist.trim().slice(0, 100) || input.submitterName.trim().slice(0, 40) || 'Artist';
  const cleanGenre = input.musicGenre.trim().slice(0, 60) || 'Afrobeats';
  const cleanDirector = input.director.trim().slice(0, 100) || cleanArtist;
  const cleanDuration = input.duration.trim().slice(0, 32) || '3m 30s';
  const cleanQuality = String(input.quality || '1080p HD').slice(0, 24) as MovieQuality;
  const cleanYear = Math.min(2035, Math.max(1900, Number(input.year) || new Date().getFullYear()));
  const cleanPosterUrl = input.posterUrl.trim().slice(0, 1000) || '/app-icon.jpg';
  const cleanAudioUrl = input.audioUrl.trim().slice(0, 1200);
  const cleanFileName = input.fileName.trim().slice(0, 260) || 'track.mp3';
  const cleanMimeType = input.mimeType.trim().slice(0, 120) || 'audio/mpeg';
  const cleanSynopsis =
    input.synopsis.trim().slice(0, 1200) ||
    `${cleanTitle} by ${cleanArtist} — submitted to Temple Music for admin review.`;
  const cleanCountry = input.country?.trim().slice(0, 60);

  const payload: Record<string, unknown> = {
    submissionId,
    submitterUid: input.submitterUid,
    submitterName: input.submitterName.trim().slice(0, 40) || 'Member',
    submitterAvatarUrl: input.submitterAvatarUrl.trim().slice(0, 1000),
    title: cleanTitle,
    artist: cleanArtist,
    musicGenre: cleanGenre,
    director: cleanDirector,
    year: cleanYear,
    duration: cleanDuration,
    quality: cleanQuality,
    ...(cleanCountry ? { country: cleanCountry } : {}),
    synopsis: cleanSynopsis,
    posterUrl: cleanPosterUrl,
    audioUrl: cleanAudioUrl,
    fileName: cleanFileName,
    fileSizeBytes: Math.max(0, Math.round(input.fileSizeBytes || 0)),
    mimeType: cleanMimeType,
    ...(input.cloudinaryPublicId?.trim()
      ? { cloudinaryPublicId: input.cloudinaryPublicId.trim().slice(0, 300) }
      : {}),
    ...(input.posterPublicId?.trim()
      ? { posterPublicId: input.posterPublicId.trim().slice(0, 300) }
      : {}),
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const docPath = `${MUSIC_SUBMISSIONS_COLLECTION}/${submissionId}`;
  try {
    await setDoc(doc(db, MUSIC_SUBMISSIONS_COLLECTION, submissionId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }

  return {
    submissionId,
    submitterUid: input.submitterUid,
    submitterName: String(payload.submitterName),
    submitterAvatarUrl: String(payload.submitterAvatarUrl),
    title: cleanTitle,
    artist: cleanArtist,
    musicGenre: cleanGenre,
    director: cleanDirector,
    year: cleanYear,
    duration: cleanDuration,
    quality: cleanQuality,
    country: cleanCountry,
    synopsis: cleanSynopsis,
    posterUrl: cleanPosterUrl,
    audioUrl: cleanAudioUrl,
    fileName: cleanFileName,
    fileSizeBytes: Number(payload.fileSizeBytes),
    mimeType: cleanMimeType,
    cloudinaryPublicId: input.cloudinaryPublicId,
    posterPublicId: input.posterPublicId,
    status: 'pending',
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
  };
}

export function subscribeMyMusicSubmissions(
  uid: string,
  onUpdate: (items: MusicSubmission[]) => void
): () => void {
  const q = query(
    collection(db, MUSIC_SUBMISSIONS_COLLECTION),
    where('submitterUid', '==', uid),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => mapSubmission(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onUpdate(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, MUSIC_SUBMISSIONS_COLLECTION);
    }
  );
}

export function subscribeAdminMusicSubmissions(
  onUpdate: (items: MusicSubmission[]) => void
): () => void {
  const q = query(
    collection(db, MUSIC_SUBMISSIONS_COLLECTION),
    orderBy('createdAt', 'desc'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) =>
        mapSubmission(d.id, d.data() as Record<string, unknown>)
      );
      onUpdate(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, MUSIC_SUBMISSIONS_COLLECTION);
    }
  );
}

export function buildApprovedMovieFromSubmission(submission: MusicSubmission): Movie {
  const movieId = `movie-music-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id: movieId,
    title: submission.title,
    genre: 'Temple Music',
    category: 'Music',
    mediaKind: 'music',
    artist: submission.artist,
    musicGenre: submission.musicGenre,
    country: submission.country,
    year: submission.year,
    duration: submission.duration,
    quality: submission.quality,
    director: submission.director,
    uploader: submission.submitterName,
    synopsis: submission.synopsis,
    imdbRating: 8.0,
    ageRating: 'G',
    posterUrl: submission.posterUrl,
    backdropUrl: submission.posterUrl,
    videoUrl: submission.audioUrl,
    fileName: submission.fileName,
    fileSizeBytes: submission.fileSizeBytes,
    mimeType: submission.mimeType,
    downloads: 0,
    featured: false,
    isSeeded: false,
    ownerUid: submission.submitterUid,
    cloudinaryPublicId: submission.cloudinaryPublicId,
    posterPublicId: submission.posterPublicId,
    videoPublicId: submission.cloudinaryPublicId,
    cloudinaryUploaded: Boolean(submission.cloudinaryPublicId),
    createdAt: new Date().toISOString(),
  };
}

export async function markMusicSubmissionApproved(
  submissionId: string,
  adminUid: string,
  approvedMovieId: string
): Promise<void> {
  const docPath = `${MUSIC_SUBMISSIONS_COLLECTION}/${submissionId}`;
  try {
    await updateDoc(doc(db, MUSIC_SUBMISSIONS_COLLECTION, submissionId), {
      status: 'approved',
      approvedMovieId,
      reviewedByUid: adminUid,
      reviewNote: 'Approved and published to Temple Music.',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}

export async function markMusicSubmissionRejected(
  submissionId: string,
  adminUid: string,
  reviewNote: string
): Promise<void> {
  const docPath = `${MUSIC_SUBMISSIONS_COLLECTION}/${submissionId}`;
  try {
    await updateDoc(doc(db, MUSIC_SUBMISSIONS_COLLECTION, submissionId), {
      status: 'rejected',
      reviewedByUid: adminUid,
      reviewNote: reviewNote.trim().slice(0, 300) || 'Declined by administrator.',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}

export async function deleteMusicSubmission(submissionId: string): Promise<void> {
  const docPath = `${MUSIC_SUBMISSIONS_COLLECTION}/${submissionId}`;
  try {
    await deleteDoc(doc(db, MUSIC_SUBMISSIONS_COLLECTION, submissionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}
