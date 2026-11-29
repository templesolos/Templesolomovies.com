import {
  collection,
  deleteDoc,
  doc,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { resolveApiUrl } from './cloudinary';
import {
  notifyAdminsOfNewSubmission,
  notifyUserOfSubmissionDecision,
} from './pushNotificationsService';
import type {
  Movie,
  MovieQuality,
  MusicSubmission,
  SubmissionRecord,
  SubmissionStatus,
  SubmissionType,
} from '../types/cinema';

const SUBMISSIONS_COLLECTION = 'submissions';

function toMs(val: unknown): number {
  if (!val) return Date.now();
  if (typeof val === 'number') return val;
  if (typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function makeSubmissionId(type: SubmissionType): string {
  const prefix = type === 'music' ? 'subm' : 'subr';
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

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
  if (required && !/^https?:\/\//i.test(trimmed)) {
    throw new Error('File URL must be a valid public cloud URL.');
  }
  return trimmed.slice(0, 1200);
}

export function mapSubmissionDoc(id: string, d: Record<string, unknown>): SubmissionRecord {
  const rawType = String(d.type || 'music');
  const type: SubmissionType = rawType === 'movie_request' ? 'movie_request' : 'music';
  const rawStatus = String(d.status || 'pending');
  const status: SubmissionStatus =
    rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';

  return {
    id: typeof d.id === 'string' && d.id ? d.id : id,
    type,
    user_id: String(d.user_id || ''),
    user_name: String(d.user_name || 'Member').slice(0, 60),
    user_avatar: typeof d.user_avatar === 'string' ? d.user_avatar : '',
    title: String(d.title || 'Untitled').slice(0, 140),
    artist_or_year: String(d.artist_or_year || '').slice(0, 120),
    description: String(d.description || '').slice(0, 1200),
    file_url: String(d.file_url || '').slice(0, 1200),
    cover_url: String(d.cover_url || '').slice(0, 1200),
    status,
    reviewed_by: typeof d.reviewed_by === 'string' ? d.reviewed_by : undefined,
    reviewed_at_ms: d.reviewed_at ? toMs(d.reviewed_at) : undefined,
    reject_reason: typeof d.reject_reason === 'string' ? d.reject_reason : undefined,
    music_genre: typeof d.music_genre === 'string' ? d.music_genre : undefined,
    duration: typeof d.duration === 'string' ? d.duration : undefined,
    quality: typeof d.quality === 'string' ? (d.quality as MovieQuality) : undefined,
    country: typeof d.country === 'string' ? d.country : undefined,
    file_name: typeof d.file_name === 'string' ? d.file_name : undefined,
    file_size_bytes: typeof d.file_size_bytes === 'number' ? d.file_size_bytes : undefined,
    mime_type: typeof d.mime_type === 'string' ? d.mime_type : undefined,
    cloudinary_public_id:
      typeof d.cloudinary_public_id === 'string' ? d.cloudinary_public_id : undefined,
    poster_public_id: typeof d.poster_public_id === 'string' ? d.poster_public_id : undefined,
    approved_movie_id: typeof d.approved_movie_id === 'string' ? d.approved_movie_id : undefined,
    upvotes: typeof d.upvotes === 'number' ? d.upvotes : 1,
    created_at_ms: toMs(d.created_at),
    updated_at_ms: toMs(d.updated_at),
  };
}

export function submissionToMusicSubmission(item: SubmissionRecord): MusicSubmission {
  const numericYear = Number(item.artist_or_year);
  const year =
    Number.isFinite(numericYear) && numericYear >= 1900 && numericYear <= 2035
      ? numericYear
      : new Date(item.created_at_ms || Date.now()).getFullYear();

  return {
    submissionId: item.id,
    submitterUid: item.user_id,
    submitterName: item.user_name.slice(0, 40),
    submitterAvatarUrl: item.user_avatar || '',
    title: item.title,
    artist: item.artist_or_year || item.user_name,
    musicGenre: item.music_genre || 'Afrobeats',
    director: item.user_name || 'Independent',
    year,
    duration: item.duration || '3m 30s',
    quality: item.quality || '1080p HD',
    country: item.country,
    synopsis: item.description || `${item.title} by ${item.artist_or_year || item.user_name}`,
    posterUrl: item.cover_url || '/app-icon.jpg',
    audioUrl: item.file_url,
    fileName: item.file_name || 'track.mp3',
    fileSizeBytes: item.file_size_bytes || 0,
    mimeType: item.mime_type || 'audio/mpeg',
    cloudinaryPublicId: item.cloudinary_public_id,
    posterPublicId: item.poster_public_id,
    status: item.status,
    reviewNote: item.reject_reason,
    approvedMovieId: item.approved_movie_id,
    reviewedByUid: item.reviewed_by,
    createdAtMs: item.created_at_ms,
    updatedAtMs: item.updated_at_ms,
  };
}

export function buildApprovedMovieFromSubmissionRecord(submission: SubmissionRecord): Movie {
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

export interface CreateSubmissionInput {
  type: SubmissionType;
  user_id: string;
  user_name: string;
  user_avatar?: string;
  title: string;
  artist_or_year: string;
  description: string;
  file_url?: string;
  cover_url?: string;
  music_genre?: string;
  duration?: string;
  quality?: MovieQuality;
  country?: string;
  file_name?: string;
  file_size_bytes?: number;
  mime_type?: string;
  cloudinary_public_id?: string;
  poster_public_id?: string;
}

export async function createSubmission(
  input: CreateSubmissionInput,
  getIdToken: () => Promise<string | null>
): Promise<SubmissionRecord> {
  const id = makeSubmissionId(input.type);
  const cleanTitle = input.title.trim().slice(0, 140);
  if (!cleanTitle) {
    throw new Error('Title is required.');
  }

  const cleanFileUrl = assertValidCloudMediaUrl(
    input.file_url || '',
    input.type === 'music'
  );
  const cleanCoverUrl = assertValidCloudMediaUrl(input.cover_url || '', false);
  const finalCoverUrl =
    cleanCoverUrl || (input.type === 'music' ? '/app-icon.jpg' : '');

  const payload: Record<string, unknown> = {
    id,
    type: input.type,
    user_id: input.user_id,
    user_name: input.user_name.trim().slice(0, 60) || 'Member',
    user_avatar: (input.user_avatar || '').trim().slice(0, 1000),
    title: cleanTitle,
    artist_or_year: input.artist_or_year.trim().slice(0, 120),
    description: input.description.trim().slice(0, 1200),
    file_url: cleanFileUrl,
    cover_url: finalCoverUrl,
    status: 'pending',
    ...(input.music_genre?.trim()
      ? { music_genre: input.music_genre.trim().slice(0, 60) }
      : {}),
    ...(input.duration?.trim()
      ? { duration: input.duration.trim().slice(0, 32) }
      : {}),
    ...(input.quality ? { quality: String(input.quality).slice(0, 24) } : {}),
    ...(input.country?.trim()
      ? { country: input.country.trim().slice(0, 80) }
      : {}),
    ...(input.file_name?.trim()
      ? { file_name: input.file_name.trim().slice(0, 240) }
      : {}),
    ...(typeof input.file_size_bytes === 'number'
      ? { file_size_bytes: Math.max(0, Math.round(input.file_size_bytes)) }
      : {}),
    ...(input.mime_type?.trim()
      ? { mime_type: input.mime_type.trim().slice(0, 120) }
      : {}),
    ...(input.cloudinary_public_id?.trim()
      ? { cloudinary_public_id: input.cloudinary_public_id.trim().slice(0, 300) }
      : {}),
    ...(input.poster_public_id?.trim()
      ? { poster_public_id: input.poster_public_id.trim().slice(0, 300) }
      : {}),
    upvotes: 1,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  };

  const docPath = `${SUBMISSIONS_COLLECTION}/${id}`;
  try {
    await setDoc(doc(db, SUBMISSIONS_COLLECTION, id), payload);
    console.log('[Submissions] Created submission id:', id, {
      type: input.type,
      status: 'pending',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }

  const createdRecord: SubmissionRecord = {
    id,
    type: input.type,
    user_id: input.user_id,
    user_name: String(payload.user_name),
    user_avatar: String(payload.user_avatar),
    title: cleanTitle,
    artist_or_year: String(payload.artist_or_year),
    description: String(payload.description),
    file_url: cleanFileUrl,
    cover_url: finalCoverUrl,
    status: 'pending',
    music_genre: input.music_genre,
    duration: input.duration,
    quality: input.quality,
    country: input.country,
    file_name: input.file_name,
    file_size_bytes: input.file_size_bytes,
    mime_type: input.mime_type,
    cloudinary_public_id: input.cloudinary_public_id,
    poster_public_id: input.poster_public_id,
    upvotes: 1,
    created_at_ms: Date.now(),
    updated_at_ms: Date.now(),
  };

  // Notify all admins immediately (in-app bell + Web Push)
  void notifyAdminsOfNewSubmission({
    submission: createdRecord,
    getIdToken,
  }).catch(() => {});

  return createdRecord;
}

export async function fetchPendingSubmissionsCountFromServer(): Promise<number> {
  try {
    const q = query(
      collection(db, SUBMISSIONS_COLLECTION),
      where('status', '==', 'pending')
    );
    const snap = await getDocsFromServer(q);
    console.log('[AdminQueue] Pending rows fetched from server:', snap.size);
    return snap.size;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, SUBMISSIONS_COLLECTION);
    return 0;
  }
}

export function subscribeAdminPendingSubmissions(
  onUpdate: (items: SubmissionRecord[]) => void
): () => void {
  // Query strictly by status == 'pending' (never filter by user_id for admins)
  let fallbackUnsub: (() => void) | null = null;
  let active = true;

  const indexedQ = query(
    collection(db, SUBMISSIONS_COLLECTION),
    where('status', '==', 'pending'),
    orderBy('created_at', 'desc'),
    limit(100)
  );

  const primaryUnsub = onSnapshot(
    indexedQ,
    (snap) => {
      if (!active) return;
      const items = snap.docs
        .map((d) => mapSubmissionDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.created_at_ms - a.created_at_ms);
      console.log('[AdminQueue] Pending rows returned (realtime):', items.length);
      onUpdate(items);
    },
    (err) => {
      const code = (err as { code?: string })?.code || '';
      if (code === 'failed-precondition') {
        console.warn('[AdminQueue] Composite index building; using single-field pending query fallback.');
        const fallbackQ = query(
          collection(db, SUBMISSIONS_COLLECTION),
          where('status', '==', 'pending'),
          limit(100)
        );
        fallbackUnsub = onSnapshot(
          fallbackQ,
          (snap) => {
            if (!active) return;
            const items = snap.docs
              .map((d) => mapSubmissionDoc(d.id, d.data() as Record<string, unknown>))
              .sort((a, b) => b.created_at_ms - a.created_at_ms);
            console.log('[AdminQueue] Pending rows returned (fallback):', items.length);
            onUpdate(items);
          },
          (fallbackErr) => {
            handleFirestoreError(fallbackErr, OperationType.LIST, SUBMISSIONS_COLLECTION);
          }
        );
        return;
      }
      handleFirestoreError(err, OperationType.LIST, SUBMISSIONS_COLLECTION);
    }
  );

  return () => {
    active = false;
    primaryUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export type AdminQueueTab = 'music' | 'movie_request' | 'history';

export async function fetchAdminQueuePage(params: {
  tab: AdminQueueTab;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot | null;
}): Promise<{
  items: SubmissionRecord[];
  nextCursor: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  const { tab, pageSize = 20, cursor = null } = params;

  const buildConstraints = (useOrderBy: boolean): QueryConstraint[] => {
    const constraints: QueryConstraint[] = [];
    if (tab === 'music') {
      constraints.push(where('type', '==', 'music'));
      constraints.push(where('status', '==', 'pending'));
    } else if (tab === 'movie_request') {
      constraints.push(where('type', '==', 'movie_request'));
      constraints.push(where('status', '==', 'pending'));
    } else {
      constraints.push(where('status', 'in', ['approved', 'rejected']));
    }
    if (useOrderBy) {
      constraints.push(orderBy('created_at', 'desc'));
      if (cursor) {
        constraints.push(startAfter(cursor));
      }
      constraints.push(limit(pageSize + 1));
    } else {
      constraints.push(limit(100));
    }
    return constraints;
  };

  try {
    const q = query(collection(db, SUBMISSIONS_COLLECTION), ...buildConstraints(true));
    const snap = await getDocsFromServer(q);
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = docs.map((d) => mapSubmissionDoc(d.id, d.data() as Record<string, unknown>));
    console.log(`[AdminQueue] Server page (${tab}) returned rows:`, items.length);
    return {
      items,
      nextCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'failed-precondition') {
      try {
        const fallbackQ = query(
          collection(db, SUBMISSIONS_COLLECTION),
          ...(tab === 'history'
            ? [orderBy('created_at', 'desc'), limit(100)]
            : [where('status', '==', 'pending'), limit(100)])
        );
        const snap = await getDocsFromServer(fallbackQ);
        const all = snap.docs
          .map((d) => mapSubmissionDoc(d.id, d.data() as Record<string, unknown>))
          .filter((item) => {
            if (tab === 'music') return item.type === 'music' && item.status === 'pending';
            if (tab === 'movie_request') {
              return item.type === 'movie_request' && item.status === 'pending';
            }
            return item.status === 'approved' || item.status === 'rejected';
          })
          .sort((a, b) => b.created_at_ms - a.created_at_ms);
        console.log(`[AdminQueue] Fallback page (${tab}) returned rows:`, all.length);
        return {
          items: all.slice(0, pageSize),
          nextCursor: null,
          hasMore: false,
        };
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, SUBMISSIONS_COLLECTION);
      }
    } else {
      handleFirestoreError(err, OperationType.LIST, SUBMISSIONS_COLLECTION);
    }
    return { items: [], nextCursor: null, hasMore: false };
  }
}

export function subscribeMySubmissions(
  uid: string,
  onUpdate: (items: SubmissionRecord[]) => void,
  typeFilter?: SubmissionType
): () => void {
  const q = query(
    collection(db, SUBMISSIONS_COLLECTION),
    where('user_id', '==', uid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => mapSubmissionDoc(d.id, d.data() as Record<string, unknown>))
        .filter((item) => (!typeFilter ? true : item.type === typeFilter))
        .sort((a, b) => b.created_at_ms - a.created_at_ms);
      onUpdate(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, SUBMISSIONS_COLLECTION);
    }
  );
}

export async function approveSubmissionRecord(params: {
  submission: SubmissionRecord;
  adminUid: string;
  adminName: string;
  adminAvatarUrl: string;
  getIdToken: () => Promise<string | null>;
  onPublishMusicMovie?: (movie: Movie) => void;
}): Promise<{ approvedMovieId?: string }> {
  const {
    submission,
    adminUid,
    adminName,
    adminAvatarUrl,
    getIdToken,
    onPublishMusicMovie,
  } = params;

  let approvedMovieId: string | undefined;

  if (submission.type === 'music') {
    const newMovie = buildApprovedMovieFromSubmissionRecord(submission);
    approvedMovieId = newMovie.id;

    try {
      const token = await getIdToken();
      if (token) {
        await fetch(resolveApiUrl('/api/movies/cloudinary'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(newMovie),
        });
      }
    } catch {
      // Static host or offline — Firestore persists the published track
    }

    onPublishMusicMovie?.(newMovie);
  }

  const docPath = `${SUBMISSIONS_COLLECTION}/${submission.id}`;
  try {
    await updateDoc(doc(db, SUBMISSIONS_COLLECTION, submission.id), {
      status: 'approved',
      reviewed_by: adminUid,
      reviewed_at: serverTimestamp(),
      ...(approvedMovieId ? { approved_movie_id: approvedMovieId } : {}),
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }

  await notifyUserOfSubmissionDecision({
    submission,
    adminUid,
    adminName,
    adminAvatarUrl,
    decision: 'approved',
    getIdToken,
  });

  return { approvedMovieId };
}

export async function rejectSubmissionRecord(params: {
  submission: SubmissionRecord;
  adminUid: string;
  adminName: string;
  adminAvatarUrl: string;
  rejectReason: string;
  getIdToken: () => Promise<string | null>;
}): Promise<void> {
  const {
    submission,
    adminUid,
    adminName,
    adminAvatarUrl,
    rejectReason,
    getIdToken,
  } = params;

  const cleanReason =
    rejectReason.trim().slice(0, 300) || 'Declined by administrator.';
  const docPath = `${SUBMISSIONS_COLLECTION}/${submission.id}`;
  try {
    await updateDoc(doc(db, SUBMISSIONS_COLLECTION, submission.id), {
      status: 'rejected',
      reviewed_by: adminUid,
      reviewed_at: serverTimestamp(),
      reject_reason: cleanReason,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }

  await notifyUserOfSubmissionDecision({
    submission,
    adminUid,
    adminName,
    adminAvatarUrl,
    decision: 'rejected',
    rejectReason: cleanReason,
    getIdToken,
  });
}

export async function deleteSubmissionRecord(submissionId: string): Promise<void> {
  const docPath = `${SUBMISSIONS_COLLECTION}/${submissionId}`;
  try {
    await deleteDoc(doc(db, SUBMISSIONS_COLLECTION, submissionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}
