import {
  buildApprovedMovieFromSubmissionRecord,
  createSubmission,
  deleteSubmissionRecord,
  subscribeAdminPendingSubmissions,
  subscribeMySubmissions,
  submissionToMusicSubmission,
} from './submissionsService';
import { auth } from '../lib/firebase';
import { notifyUserOfSubmissionDecision } from './pushNotificationsService';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { Movie, MovieQuality, MusicSubmission } from '../types/cinema';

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

async function getCurrentIdToken(): Promise<string | null> {
  try {
    return auth.currentUser ? await auth.currentUser.getIdToken() : null;
  } catch {
    return null;
  }
}

export async function createPendingMusicSubmission(
  input: CreateMusicSubmissionInput
): Promise<MusicSubmission> {
  const created = await createSubmission(
    {
      type: 'music',
      user_id: input.submitterUid,
      user_name: input.submitterName,
      user_avatar: input.submitterAvatarUrl,
      title: input.title,
      artist_or_year: input.artist || input.submitterName,
      description:
        input.synopsis ||
        `${input.title} by ${input.artist || input.submitterName} — submitted for admin approval.`,
      file_url: input.audioUrl,
      cover_url: input.posterUrl || '/app-icon.jpg',
      music_genre: input.musicGenre,
      duration: input.duration,
      quality: input.quality,
      country: input.country,
      file_name: input.fileName,
      file_size_bytes: input.fileSizeBytes,
      mime_type: input.mimeType,
      cloudinary_public_id: input.cloudinaryPublicId,
      poster_public_id: input.posterPublicId,
    },
    getCurrentIdToken
  );

  return submissionToMusicSubmission(created);
}

export function subscribeMyMusicSubmissions(
  uid: string,
  onUpdate: (items: MusicSubmission[]) => void
): () => void {
  return subscribeMySubmissions(
    uid,
    (records) => {
      onUpdate(records.map(submissionToMusicSubmission));
    },
    'music'
  );
}

export function subscribeAdminMusicSubmissions(
  onUpdate: (items: MusicSubmission[]) => void
): () => void {
  return subscribeAdminPendingSubmissions((records) => {
    onUpdate(
      records
        .filter((r) => r.type === 'music')
        .map(submissionToMusicSubmission)
    );
  });
}

export function buildApprovedMovieFromSubmission(submission: MusicSubmission): Movie {
  return buildApprovedMovieFromSubmissionRecord({
    id: submission.submissionId,
    type: 'music',
    user_id: submission.submitterUid,
    user_name: submission.submitterName,
    user_avatar: submission.submitterAvatarUrl,
    title: submission.title,
    artist_or_year: submission.artist,
    description: submission.synopsis,
    file_url: submission.audioUrl,
    cover_url: submission.posterUrl,
    status: submission.status,
    music_genre: submission.musicGenre,
    duration: submission.duration,
    quality: submission.quality,
    country: submission.country,
    file_name: submission.fileName,
    file_size_bytes: submission.fileSizeBytes,
    mime_type: submission.mimeType,
    cloudinary_public_id: submission.cloudinaryPublicId,
    poster_public_id: submission.posterPublicId,
    approved_movie_id: submission.approvedMovieId,
    reviewed_by: submission.reviewedByUid,
    reject_reason: submission.reviewNote,
    created_at_ms: submission.createdAtMs,
    updated_at_ms: submission.updatedAtMs,
  });
}

export async function markMusicSubmissionApproved(
  submissionId: string,
  adminUid: string,
  approvedMovieId: string,
  submissionMeta?: MusicSubmission
): Promise<void> {
  const docPath = `submissions/${submissionId}`;
  try {
    await updateDoc(doc(db, 'submissions', submissionId), {
      status: 'approved',
      reviewed_by: adminUid,
      reviewed_at: serverTimestamp(),
      approved_movie_id: approvedMovieId,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }

  if (submissionMeta) {
    await notifyUserOfSubmissionDecision({
      submission: {
        id: submissionMeta.submissionId,
        type: 'music',
        user_id: submissionMeta.submitterUid,
        user_name: submissionMeta.submitterName,
        user_avatar: submissionMeta.submitterAvatarUrl,
        title: submissionMeta.title,
        artist_or_year: submissionMeta.artist,
        description: submissionMeta.synopsis,
        file_url: submissionMeta.audioUrl,
        cover_url: submissionMeta.posterUrl,
        status: 'approved',
        created_at_ms: submissionMeta.createdAtMs,
        updated_at_ms: Date.now(),
      },
      adminUid,
      adminName: auth.currentUser?.displayName || 'Admin',
      adminAvatarUrl: auth.currentUser?.photoURL || '',
      decision: 'approved',
      getIdToken: getCurrentIdToken,
    });
  }
}

export async function markMusicSubmissionRejected(
  submissionId: string,
  adminUid: string,
  reviewNote: string,
  submissionMeta?: MusicSubmission
): Promise<void> {
  const cleanReason = reviewNote.trim().slice(0, 300) || 'Declined by administrator.';
  const docPath = `submissions/${submissionId}`;
  try {
    await updateDoc(doc(db, 'submissions', submissionId), {
      status: 'rejected',
      reviewed_by: adminUid,
      reviewed_at: serverTimestamp(),
      reject_reason: cleanReason,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }

  if (submissionMeta) {
    await notifyUserOfSubmissionDecision({
      submission: {
        id: submissionMeta.submissionId,
        type: 'music',
        user_id: submissionMeta.submitterUid,
        user_name: submissionMeta.submitterName,
        user_avatar: submissionMeta.submitterAvatarUrl,
        title: submissionMeta.title,
        artist_or_year: submissionMeta.artist,
        description: submissionMeta.synopsis,
        file_url: submissionMeta.audioUrl,
        cover_url: submissionMeta.posterUrl,
        status: 'rejected',
        reject_reason: cleanReason,
        created_at_ms: submissionMeta.createdAtMs,
        updated_at_ms: Date.now(),
      },
      adminUid,
      adminName: auth.currentUser?.displayName || 'Admin',
      adminAvatarUrl: auth.currentUser?.photoURL || '',
      decision: 'rejected',
      rejectReason: cleanReason,
      getIdToken: getCurrentIdToken,
    });
  }
}

export async function deleteMusicSubmission(submissionId: string): Promise<void> {
  await deleteSubmissionRecord(submissionId);
}
