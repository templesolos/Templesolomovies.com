import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { CURRENT_APP_VERSION } from '../utils/appUpdater';
import {
  validateAppRatingInput,
  type AdminProfileSummary,
  type AdminReelSummary,
  type AppRatingInput,
  type AppRatingRecord,
} from '../utils/adminAnalytics';

const APP_RATINGS_COLLECTION = 'appRatings';
const SAMPLE_LIMIT = 80;

function toMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    try {
      const ms = (value as Timestamp).toMillis();
      return Number.isFinite(ms) ? ms : 0;
    } catch {
      return 0;
    }
  }
  return 0;
}

function mapAppRatingDoc(docId: string, data: Record<string, unknown>): AppRatingRecord {
  return {
    ratingId: typeof data.ratingId === 'string' && data.ratingId ? data.ratingId : docId,
    userId: typeof data.userId === 'string' && data.userId ? data.userId : docId,
    userName:
      typeof data.userName === 'string' && data.userName.trim()
        ? data.userName.trim().slice(0, 40)
        : 'Member',
    userAvatarUrl:
      typeof data.userAvatarUrl === 'string' ? data.userAvatarUrl.slice(0, 1000) : '',
    stars:
      typeof data.stars === 'number' && Number.isInteger(data.stars)
        ? Math.min(5, Math.max(1, data.stars))
        : 0,
    tags: Array.isArray(data.tags)
      ? data.tags.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 6)
      : [],
    comment: typeof data.comment === 'string' ? data.comment.slice(0, 500) : '',
    appVersion: typeof data.appVersion === 'string' ? data.appVersion.slice(0, 24) : undefined,
    createdAtMs: toMs(data.createdAt),
    updatedAtMs: toMs(data.updatedAt),
  };
}

function mapProfileDoc(docId: string, data: Record<string, unknown>): AdminProfileSummary {
  return {
    uid: typeof data.uid === 'string' && data.uid ? data.uid : docId,
    displayName:
      typeof data.displayName === 'string' && data.displayName.trim()
        ? data.displayName.trim().slice(0, 40)
        : 'Member',
    username: typeof data.username === 'string' ? data.username.trim().slice(0, 30) : '',
    avatarUrl: typeof data.avatarUrl === 'string' ? data.avatarUrl.slice(0, 1000) : '',
    role: data.role === 'admin' ? 'admin' : 'user',
    isPrivate: data.isPrivate === true,
    followersCount:
      typeof data.followersCount === 'number' && Number.isFinite(data.followersCount)
        ? Math.max(0, Math.floor(data.followersCount))
        : 0,
    followingCount:
      typeof data.followingCount === 'number' && Number.isFinite(data.followingCount)
        ? Math.max(0, Math.floor(data.followingCount))
        : 0,
    reelsCount:
      typeof data.reelsCount === 'number' && Number.isFinite(data.reelsCount)
        ? Math.max(0, Math.floor(data.reelsCount))
        : 0,
    createdAtMs: toMs(data.createdAt),
    updatedAtMs: toMs(data.updatedAt),
  };
}

function mapReelDoc(docId: string, data: Record<string, unknown>): AdminReelSummary {
  return {
    reelId: typeof data.reelId === 'string' && data.reelId ? data.reelId : docId,
    authorUid:
      typeof data.authorUid === 'string'
        ? data.authorUid
        : typeof data.userId === 'string'
          ? data.userId
          : '',
    authorName:
      typeof data.authorName === 'string' && data.authorName.trim()
        ? data.authorName.trim()
        : 'Creator',
    title:
      typeof data.title === 'string' && data.title.trim()
        ? data.title.trim()
        : typeof data.caption === 'string' && data.caption.trim()
          ? data.caption.trim().slice(0, 80)
          : 'Untitled Reel',
    isAiGenerated: typeof data.isAiGenerated === 'boolean' ? data.isAiGenerated : null,
    likesCount:
      typeof data.likesCount === 'number' && Number.isFinite(data.likesCount)
        ? Math.max(0, Math.floor(data.likesCount))
        : 0,
    viewsCount:
      typeof data.viewsCount === 'number' && Number.isFinite(data.viewsCount)
        ? Math.max(0, Math.floor(data.viewsCount))
        : 0,
    commentsCount:
      typeof data.commentsCount === 'number' && Number.isFinite(data.commentsCount)
        ? Math.max(0, Math.floor(data.commentsCount))
        : 0,
    createdAtMs: toMs(data.createdAt),
  };
}

export async function fetchMyAppRating(uid: string): Promise<AppRatingRecord | null> {
  if (!uid) return null;
  const path = `${APP_RATINGS_COLLECTION}/${uid}`;
  try {
    const snap = await getDoc(doc(db, APP_RATINGS_COLLECTION, uid));
    if (!snap.exists()) return null;
    return mapAppRatingDoc(snap.id, snap.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function submitAppRating(params: {
  uid: string;
  userName: string;
  userAvatarUrl: string;
  input: AppRatingInput;
}): Promise<AppRatingRecord> {
  const { uid, userName, userAvatarUrl, input } = params;
  if (!uid) {
    throw new Error('Please sign in to rate Temple Cinema.');
  }

  const validated = validateAppRatingInput(input);
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  const safeName = (userName || 'Member').trim().slice(0, 40) || 'Member';
  const safeAvatar = (userAvatarUrl || '').trim().slice(0, 1000);
  const safeVersion = String(CURRENT_APP_VERSION || '1.0.0').slice(0, 24);
  const ref = doc(db, APP_RATINGS_COLLECTION, uid);
  const path = `${APP_RATINGS_COLLECTION}/${uid}`;

  try {
    const existingSnap = await getDoc(ref);
    const existingData = existingSnap.exists()
      ? (existingSnap.data() as Record<string, unknown>)
      : null;

    const payload: Record<string, unknown> = {
      ratingId: uid,
      userId: uid,
      userName: safeName,
      userAvatarUrl: safeAvatar,
      stars: validated.value.stars,
      tags: validated.value.tags,
      comment: validated.value.comment,
      appVersion: safeVersion,
      createdAt: existingData?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, payload);

    const nowMs = Date.now();
    return {
      ratingId: uid,
      userId: uid,
      userName: safeName,
      userAvatarUrl: safeAvatar,
      stars: validated.value.stars,
      tags: validated.value.tags,
      comment: validated.value.comment,
      appVersion: safeVersion,
      createdAtMs: toMs(existingData?.createdAt) || nowMs,
      updatedAtMs: nowMs,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteAppRating(ratingId: string): Promise<void> {
  if (!ratingId) return;
  const path = `${APP_RATINGS_COLLECTION}/${ratingId}`;
  try {
    await deleteDoc(doc(db, APP_RATINGS_COLLECTION, ratingId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export interface AdminDashboardCounts {
  totalUsers: number | null;
  totalReels: number | null;
  aiGeneratedReels: number | null;
  nonAiReels: number | null;
  vaultMovies: number | null;
  totalSubmissions: number | null;
  pendingSubmissions: number | null;
  totalMusicSubmissions: number | null;
  pendingMusicSubmissions: number | null;
  totalAppRatings: number | null;
}

export interface AdminDashboardData {
  counts: AdminDashboardCounts;
  profiles: AdminProfileSummary[];
  reels: AdminReelSummary[];
  ratings: AppRatingRecord[];
  fetchedAtMs: number;
  warnings: string[];
}

async function safeCount(
  label: string,
  warnings: string[],
  q: Parameters<typeof getCountFromServer>[0]
): Promise<number | null> {
  try {
    const snap = await getCountFromServer(q);
    return snap.data().count;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    warnings.push(`${label} count unavailable (${msg.slice(0, 80)})`);
    return null;
  }
}

async function safeFetchProfiles(warnings: string[]): Promise<AdminProfileSummary[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'profiles'), orderBy('createdAt', 'desc'), limit(SAMPLE_LIMIT))
    );
    return snap.docs.map((d) => mapProfileDoc(d.id, d.data() as Record<string, unknown>));
  } catch {
    try {
      const snap = await getDocs(query(collection(db, 'profiles'), limit(SAMPLE_LIMIT)));
      return snap.docs.map((d) => mapProfileDoc(d.id, d.data() as Record<string, unknown>));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`Profiles list unavailable (${msg.slice(0, 80)})`);
      return [];
    }
  }
}

async function safeFetchReels(warnings: string[]): Promise<AdminReelSummary[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'reels'), orderBy('createdAt', 'desc'), limit(SAMPLE_LIMIT))
    );
    return snap.docs.map((d) => mapReelDoc(d.id, d.data() as Record<string, unknown>));
  } catch {
    try {
      const snap = await getDocs(query(collection(db, 'reels'), limit(SAMPLE_LIMIT)));
      return snap.docs.map((d) => mapReelDoc(d.id, d.data() as Record<string, unknown>));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`Reels list unavailable (${msg.slice(0, 80)})`);
      return [];
    }
  }
}

async function safeFetchRatings(warnings: string[]): Promise<AppRatingRecord[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, APP_RATINGS_COLLECTION),
        orderBy('updatedAt', 'desc'),
        limit(SAMPLE_LIMIT)
      )
    );
    return snap.docs.map((d) => mapAppRatingDoc(d.id, d.data() as Record<string, unknown>));
  } catch {
    try {
      const snap = await getDocs(
        query(collection(db, APP_RATINGS_COLLECTION), limit(SAMPLE_LIMIT))
      );
      return snap.docs.map((d) => mapAppRatingDoc(d.id, d.data() as Record<string, unknown>));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`App ratings unavailable (${msg.slice(0, 80)})`);
      return [];
    }
  }
}

export async function fetchAdminDashboardData(): Promise<AdminDashboardData> {
  const warnings: string[] = [];

  const [
    totalUsers,
    totalReels,
    aiGeneratedReels,
    nonAiReels,
    vaultMovies,
    totalSubmissions,
    pendingSubmissions,
    totalMusicSubmissions,
    pendingMusicSubmissions,
    totalAppRatings,
    profiles,
    reels,
    ratings,
  ] = await Promise.all([
    safeCount('Users', warnings, collection(db, 'profiles')),
    safeCount('Reels', warnings, collection(db, 'reels')),
    safeCount(
      'AI Reels',
      warnings,
      query(collection(db, 'reels'), where('isAiGenerated', '==', true))
    ),
    safeCount(
      'Standard Reels',
      warnings,
      query(collection(db, 'reels'), where('isAiGenerated', '==', false))
    ),
    safeCount('Movies', warnings, collection(db, 'movies')),
    safeCount('Submissions', warnings, collection(db, 'submissions')),
    safeCount(
      'Pending Submissions',
      warnings,
      query(collection(db, 'submissions'), where('status', '==', 'pending'))
    ),
    safeCount('Music Submissions', warnings, collection(db, 'musicSubmissions')),
    safeCount(
      'Pending Music',
      warnings,
      query(collection(db, 'musicSubmissions'), where('status', '==', 'pending'))
    ),
    safeCount('App Ratings', warnings, collection(db, APP_RATINGS_COLLECTION)),
    safeFetchProfiles(warnings),
    safeFetchReels(warnings),
    safeFetchRatings(warnings),
  ]);

  return {
    counts: {
      totalUsers,
      totalReels,
      aiGeneratedReels,
      nonAiReels,
      vaultMovies,
      totalSubmissions,
      pendingSubmissions,
      totalMusicSubmissions,
      pendingMusicSubmissions,
      totalAppRatings,
    },
    profiles,
    reels,
    ratings,
    fetchedAtMs: Date.now(),
    warnings,
  };
}
