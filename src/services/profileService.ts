import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import heroMidnightMeridian from '../assets/images/hero_midnight_meridian_1794734028437.jpg';
import posterGoldenHarbor from '../assets/images/poster_golden_harbor_1794734029335.jpg';
import posterIronHorizon from '../assets/images/poster_iron_horizon_1794734030987.jpg';
import posterOrbitalDrift from '../assets/images/poster_orbital_drift_1794734028947.jpg';
import posterVelvetEcho from '../assets/images/poster_velvet_echo_1794734030259.jpg';
import upcomingGlassMonsoon from '../assets/images/upcoming_glass_monsoon_1794747751625.jpg';
import { db, handleFirestoreError, OperationType, storage } from '../lib/firebase';
import {
  compressPosterIfNeeded,
  hydrateCloudinaryConfigFromServer,
  inferUploadMimeType,
  uploadToCloudinaryUnsigned,
} from './cloudinary';
import type {
  MemberProfile,
  Movie,
  PostAudience,
  PostMediaType,
  ProfilePost,
  ProfilePostComment,
  ProfilePostSharedSnapshot,
} from '../types/cinema';

export const MAX_PROFILE_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_POST_MEDIA_BYTES = 25 * 1024 * 1024;

export interface SampleFriendItem {
  uid: string;
  name: string;
  avatar: string;
  subtitle: string;
  isOnline: boolean;
  isSample?: boolean;
}

function toMs(val: unknown): number {
  if (!val) return Date.now();
  if (typeof val === 'number') return val;
  if (typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  return Date.now();
}

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function mapFullProfile(uid: string, d: Record<string, unknown>): MemberProfile {
  const displayName =
    typeof d.displayName === 'string' && d.displayName.trim()
      ? d.displayName.trim().slice(0, 40)
      : 'Member';
  const rawUsername =
    typeof d.username === 'string' && d.username.trim().length >= 3
      ? d.username.trim().slice(0, 30)
      : `temple_${uid.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 5) || 'user'}`;
  return {
    uid,
    displayName,
    username: rawUsername,
    bio: typeof d.bio === 'string' ? d.bio.slice(0, 240) : '',
    avatarUrl: typeof d.avatarUrl === 'string' ? d.avatarUrl.slice(0, 1000) : '',
    coverPhoto: typeof d.coverPhoto === 'string' ? d.coverPhoto.slice(0, 1000) : '',
    birthday: typeof d.birthday === 'string' ? d.birthday.slice(0, 60) : '',
    location: typeof d.location === 'string' ? d.location.slice(0, 100) : '',
    relationship: typeof d.relationship === 'string' ? d.relationship.slice(0, 60) : '',
    note: typeof d.note === 'string' ? d.note.slice(0, 80) : '',
    favoriteGenre: typeof d.favoriteGenre === 'string' ? (d.favoriteGenre as MemberProfile['favoriteGenre']) : undefined,
    followersCount: Math.max(0, Number(d.followersCount) || 0),
    followingCount: Math.max(0, Number(d.followingCount) || 0),
    reelsCount: Math.max(0, Number(d.reelsCount) || 0),
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

function mapProfilePost(id: string, d: Record<string, unknown>): ProfilePost {
  const likes = Array.isArray(d.likes) ? d.likes.filter((x): x is string => typeof x === 'string') : [];
  const taggedFriends = Array.isArray(d.taggedFriends)
    ? d.taggedFriends.filter((x): x is string => typeof x === 'string')
    : [];
  const mediaType: PostMediaType =
    d.mediaType === 'image' || d.mediaType === 'video' ? d.mediaType : 'none';
  const audience: PostAudience =
    d.audience === 'friends' || d.audience === 'only_me' ? d.audience : 'public';

  return {
    id: typeof d.id === 'string' ? d.id : id,
    authorId: String(d.authorId || ''),
    authorName: String(d.authorName || 'Member').slice(0, 40),
    authorAvatar: typeof d.authorAvatar === 'string' ? d.authorAvatar.slice(0, 1000) : '',
    text: typeof d.text === 'string' ? d.text.slice(0, 2000) : '',
    mediaUrl: typeof d.mediaUrl === 'string' ? d.mediaUrl.slice(0, 1200) : '',
    mediaType,
    storagePath: typeof d.storagePath === 'string' ? d.storagePath.slice(0, 300) : undefined,
    audience,
    feeling: typeof d.feeling === 'string' && d.feeling ? d.feeling.slice(0, 60) : undefined,
    taggedFriends,
    sharedPostId: typeof d.sharedPostId === 'string' && d.sharedPostId ? d.sharedPostId : undefined,
    sharedSnapshot:
      d.sharedSnapshot && typeof d.sharedSnapshot === 'object'
        ? (d.sharedSnapshot as ProfilePostSharedSnapshot)
        : undefined,
    likes,
    commentsCount: Math.max(0, Number(d.commentsCount) || 0),
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

function mapPostComment(id: string, d: Record<string, unknown>): ProfilePostComment {
  return {
    id: typeof d.id === 'string' ? d.id : id,
    postId: String(d.postId || ''),
    authorId: String(d.authorId || ''),
    authorName: String(d.authorName || 'Member').slice(0, 40),
    authorAvatar: typeof d.authorAvatar === 'string' ? d.authorAvatar.slice(0, 1000) : '',
    text: typeof d.text === 'string' ? d.text.slice(0, 600) : '',
    parentCommentId:
      typeof d.parentCommentId === 'string' && d.parentCommentId ? d.parentCommentId : undefined,
    createdAtMs: toMs(d.createdAt),
  };
}

// ============================================================================
// PROFILE FETCH & UPDATE (FIRESTORE + STORAGE)
// ============================================================================

export function subscribeProfileDoc(
  uid: string,
  onChange: (profile: MemberProfile | null) => void
): () => void {
  const path = `profiles/${uid}`;
  return onSnapshot(
    doc(db, 'profiles', uid),
    (snap) => {
      if (snap.exists()) {
        onChange(mapFullProfile(uid, snap.data() as Record<string, unknown>));
      } else {
        void getDoc(doc(db, 'users', uid, 'public', 'profile'))
          .then((fallback) => {
            if (fallback.exists()) {
              onChange(mapFullProfile(uid, fallback.data() as Record<string, unknown>));
            } else {
              onChange(null);
            }
          })
          .catch(() => onChange(null));
      }
    },
    (err) => {
      handleFirestoreError(err, OperationType.GET, path);
    }
  );
}

export async function updateProfileDetails(
  uid: string,
  patch: {
    displayName?: string;
    bio?: string;
    avatarUrl?: string;
    coverPhoto?: string;
    birthday?: string;
    location?: string;
    relationship?: string;
    note?: string;
  }
): Promise<void> {
  const profileRef = doc(db, 'profiles', uid);
  const publicRef = doc(db, 'users', uid, 'public', 'profile');
  const messengerRef = doc(db, 'users', uid);

  const memberPayload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  const publicPayload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  const messengerPayload: Record<string, unknown> = { updatedAt: serverTimestamp() };

  if (patch.displayName !== undefined) {
    const cleanName = patch.displayName.trim().slice(0, 40) || 'Member';
    memberPayload.displayName = cleanName;
    publicPayload.displayName = cleanName;
    messengerPayload.name = cleanName;
  }
  if (patch.bio !== undefined) {
    const cleanBio = patch.bio.trim().slice(0, 240);
    memberPayload.bio = cleanBio;
    publicPayload.bio = cleanBio;
  }
  if (patch.avatarUrl !== undefined) {
    const cleanAvatar = patch.avatarUrl.trim().slice(0, 1000);
    memberPayload.avatarUrl = cleanAvatar;
    publicPayload.avatarUrl = cleanAvatar;
    messengerPayload.avatar = cleanAvatar;
  }
  if (patch.coverPhoto !== undefined) {
    memberPayload.coverPhoto = patch.coverPhoto.trim().slice(0, 1000);
  }
  if (patch.birthday !== undefined) {
    memberPayload.birthday = patch.birthday.trim().slice(0, 60);
  }
  if (patch.location !== undefined) {
    memberPayload.location = patch.location.trim().slice(0, 100);
  }
  if (patch.relationship !== undefined) {
    memberPayload.relationship = patch.relationship.trim().slice(0, 60);
  }
  if (patch.note !== undefined) {
    const cleanNote = patch.note.trim().slice(0, 80);
    memberPayload.note = cleanNote;
    messengerPayload.note = cleanNote;
    messengerPayload.noteUpdatedAt = serverTimestamp();
  }

  try {
    await updateDoc(profileRef, memberPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `profiles/${uid}`);
  }

  if (Object.keys(publicPayload).length > 1) {
    await updateDoc(publicRef, publicPayload).catch(() => {});
  }
  if (Object.keys(messengerPayload).length > 1) {
    await updateDoc(messengerRef, messengerPayload).catch(() => {});
  }
}

export async function uploadProfileImage(params: {
  uid: string;
  kind: 'avatar' | 'cover';
  file: File;
  onProgress?: (pct: number) => void;
}): Promise<string> {
  const { uid, kind, file, onProgress } = params;
  const mime = (file.type || '').toLowerCase();
  const isImage =
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|avif|bmp|heic|heif)$/i.test(file.name || '');
  if (!isImage) {
    throw new Error('Please choose a valid image file (JPG, PNG, or WebP).');
  }

  let preparedFile = file;
  if (file.size > MAX_PROFILE_IMAGE_BYTES) {
    preparedFile = await compressPosterIfNeeded(
      file,
      4.5 * 1024 * 1024,
      true,
      kind === 'cover' ? 1600 : 1080
    );
  }
  if (preparedFile.size <= 0 || preparedFile.size > MAX_PROFILE_IMAGE_BYTES) {
    throw new Error('Image must be 5 MB or smaller.');
  }

  const ext = (preparedFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const folder = kind === 'cover' ? 'covers' : 'avatars';
  const storagePath = `${folder}/${uid}/${makeId(kind)}.${ext}`;
  const inferredMime = inferUploadMimeType(preparedFile);

  try {
    const storageRef = ref(storage, storagePath);
    const task = uploadBytesResumable(storageRef, preparedFile, {
      contentType: inferredMime.startsWith('image/') ? inferredMime : 'image/jpeg',
    });

    const url = await new Promise<string>((resolve, reject) => {
      let stallTimer: number | null = null;
      let lastBytes = 0;
      const resetStall = () => {
        if (stallTimer !== null) window.clearTimeout(stallTimer);
        stallTimer = window.setTimeout(() => {
          task.cancel();
          reject(new Error('Storage upload stalled without progress'));
        }, 25_000);
      };
      resetStall();

      task.on(
        'state_changed',
        (snap) => {
          if (snap.bytesTransferred > lastBytes) {
            lastBytes = snap.bytesTransferred;
            resetStall();
          }
          if (snap.totalBytes > 0) {
            onProgress?.(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
          }
        },
        (err) => {
          if (stallTimer !== null) window.clearTimeout(stallTimer);
          reject(err);
        },
        async () => {
          if (stallTimer !== null) window.clearTimeout(stallTimer);
          try {
            const dlUrl = await getDownloadURL(task.snapshot.ref);
            resolve(dlUrl);
          } catch (dlErr) {
            reject(dlErr);
          }
        }
      );
    });

    return url;
  } catch {
    await hydrateCloudinaryConfigFromServer().catch(() => null);
    const cldResult = await uploadToCloudinaryUnsigned(preparedFile, {
      folder: `temple-cinema/${folder}/${uid}`,
      onProgress,
    });
    return cldResult.secure_url;
  }
}

export async function uploadPostMedia(params: {
  uid: string;
  file: File;
  onProgress?: (pct: number) => void;
}): Promise<{ url: string; storagePath: string; mediaType: 'image' | 'video' }> {
  const { uid, file, onProgress } = params;
  const mime = (file.type || '').toLowerCase();
  const isImage = mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp|heic|heif)$/i.test(file.name || '');
  const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|3gp|mkv)$/i.test(file.name || '');

  if (!isImage && !isVideo) {
    throw new Error('Please choose a valid photo or video file.');
  }
  if (file.size <= 0 || file.size > MAX_POST_MEDIA_BYTES) {
    throw new Error('Media file must be 25 MB or smaller.');
  }

  const ext = (file.name.split('.').pop() || (isVideo ? 'mp4' : 'jpg')).toLowerCase().replace(/[^a-z0-9]/g, '') || (isVideo ? 'mp4' : 'jpg');
  const storagePath = `posts/${uid}/${makeId('post')}.${ext}`;
  const inferredMime = inferUploadMimeType(file);

  try {
    const storageRef = ref(storage, storagePath);
    const task = uploadBytesResumable(storageRef, file, {
      contentType: inferredMime,
    });

    const url = await new Promise<string>((resolve, reject) => {
      let stallTimer: number | null = null;
      let lastBytes = 0;
      const resetStall = () => {
        if (stallTimer !== null) window.clearTimeout(stallTimer);
        stallTimer = window.setTimeout(() => {
          task.cancel();
          reject(new Error('Storage upload stalled without progress'));
        }, 25_000);
      };
      resetStall();

      task.on(
        'state_changed',
        (snap) => {
          if (snap.bytesTransferred > lastBytes) {
            lastBytes = snap.bytesTransferred;
            resetStall();
          }
          if (snap.totalBytes > 0) {
            onProgress?.(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
          }
        },
        (err) => {
          if (stallTimer !== null) window.clearTimeout(stallTimer);
          reject(err);
        },
        async () => {
          if (stallTimer !== null) window.clearTimeout(stallTimer);
          try {
            const dlUrl = await getDownloadURL(task.snapshot.ref);
            resolve(dlUrl);
          } catch (dlErr) {
            reject(dlErr);
          }
        }
      );
    });

    return { url, storagePath, mediaType: isVideo ? 'video' : 'image' };
  } catch {
    await hydrateCloudinaryConfigFromServer().catch(() => null);
    const cldResult = await uploadToCloudinaryUnsigned(file, {
      folder: `temple-cinema/posts/${uid}`,
      chunkSizeBytes: 5 * 1024 * 1024,
      onProgress,
    });
    return {
      url: cldResult.secure_url,
      storagePath: `cloudinary/${cldResult.public_id}`.slice(0, 300),
      mediaType: isVideo ? 'video' : 'image',
    };
  }
}

// ============================================================================
// TIMELINE POSTS & COMMENTS (FIRESTORE)
// ============================================================================

export function subscribeUserPosts(params: {
  authorId: string;
  isOwnProfile: boolean;
  isAcceptedFriend: boolean;
  onChange: (posts: ProfilePost[]) => void;
  onError?: () => void;
}): () => void {
  const { authorId, isOwnProfile, isAcceptedFriend, onChange, onError } = params;
  const path = `posts(author=${authorId})`;

  const q = isOwnProfile
    ? query(collection(db, 'posts'), where('authorId', '==', authorId), limit(60))
    : isAcceptedFriend
      ? query(
          collection(db, 'posts'),
          where('authorId', '==', authorId),
          where('audience', 'in', ['public', 'friends']),
          limit(60)
        )
      : query(
          collection(db, 'posts'),
          where('authorId', '==', authorId),
          where('audience', '==', 'public'),
          limit(60)
        );

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => mapProfilePost(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onChange(items);
    },
    (err) => {
      onError?.();
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function createProfilePost(params: {
  author: { uid: string; name: string; avatar: string };
  text: string;
  mediaUrl?: string;
  mediaType?: PostMediaType;
  storagePath?: string;
  audience: PostAudience;
  feeling?: string;
  taggedFriends?: string[];
  sharedPostId?: string;
  sharedSnapshot?: ProfilePostSharedSnapshot;
}): Promise<string> {
  const {
    author,
    text,
    mediaUrl = '',
    mediaType = 'none',
    storagePath,
    audience,
    feeling,
    taggedFriends = [],
    sharedPostId,
    sharedSnapshot,
  } = params;

  const postId = makeId('post');
  const postPath = `posts/${postId}`;

  const payload: Record<string, unknown> = {
    id: postId,
    authorId: author.uid,
    authorName: author.name.trim().slice(0, 40) || 'Member',
    authorAvatar: (author.avatar || '').slice(0, 1000),
    text: text.trim().slice(0, 2000),
    mediaUrl: mediaUrl.slice(0, 1200),
    mediaType,
    audience,
    likes: [],
    commentsCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (storagePath) payload.storagePath = storagePath.slice(0, 300);
  if (feeling && feeling.trim()) payload.feeling = feeling.trim().slice(0, 60);
  if (taggedFriends.length > 0) {
    payload.taggedFriends = taggedFriends.slice(0, 15).map((n) => n.trim().slice(0, 40));
  }
  if (sharedPostId) payload.sharedPostId = sharedPostId.slice(0, 128);
  if (sharedSnapshot) {
    payload.sharedSnapshot = {
      authorId: sharedSnapshot.authorId,
      authorName: sharedSnapshot.authorName.slice(0, 40),
      authorAvatar: (sharedSnapshot.authorAvatar || '').slice(0, 1000),
      text: (sharedSnapshot.text || '').slice(0, 2000),
      ...(sharedSnapshot.mediaUrl ? { mediaUrl: sharedSnapshot.mediaUrl.slice(0, 1200) } : {}),
      ...(sharedSnapshot.mediaType ? { mediaType: sharedSnapshot.mediaType } : {}),
      createdAtMs: sharedSnapshot.createdAtMs,
    };
  }

  try {
    await setDoc(doc(db, 'posts', postId), payload);
    return postId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, postPath);
  }
}

export async function updateProfilePost(params: {
  postId: string;
  text: string;
  audience: PostAudience;
  feeling?: string;
  taggedFriends?: string[];
}): Promise<void> {
  const { postId, text, audience, feeling, taggedFriends } = params;
  const payload: Record<string, unknown> = {
    text: text.trim().slice(0, 2000),
    audience,
    updatedAt: serverTimestamp(),
  };
  if (feeling !== undefined) payload.feeling = feeling.trim().slice(0, 60);
  if (taggedFriends !== undefined) {
    payload.taggedFriends = taggedFriends.slice(0, 15).map((n) => n.trim().slice(0, 40));
  }

  try {
    await updateDoc(doc(db, 'posts', postId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `posts/${postId}`);
  }
}

export async function deleteProfilePost(post: ProfilePost): Promise<void> {
  if (post.isSample) return;
  try {
    await deleteDoc(doc(db, 'posts', post.id));
    if (post.storagePath && !post.storagePath.startsWith('cloudinary/')) {
      await deleteObject(ref(storage, post.storagePath)).catch(() => {});
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `posts/${post.id}`);
  }
}

export async function toggleLikeProfilePost(
  post: ProfilePost,
  uid: string
): Promise<string[]> {
  if (post.isSample) {
    const has = post.likes.includes(uid);
    return has ? post.likes.filter((id) => id !== uid) : [...post.likes, uid];
  }
  const has = post.likes.includes(uid);
  const nextLikes = has
    ? post.likes.filter((id) => id !== uid)
    : Array.from(new Set([...post.likes, uid])).slice(0, 500);

  try {
    await updateDoc(doc(db, 'posts', post.id), {
      likes: nextLikes,
      updatedAt: serverTimestamp(),
    });
    return nextLikes;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `posts/${post.id}`);
  }
}

export function subscribePostComments(
  postId: string,
  onChange: (comments: ProfilePostComment[]) => void
): () => void {
  const path = `posts/${postId}/comments`;
  const q = query(
    collection(db, 'posts', postId, 'comments'),
    where('postId', '==', postId),
    orderBy('createdAt', 'asc'),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      onChange(snap.docs.map((d) => mapPostComment(d.id, d.data() as Record<string, unknown>)));
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function addPostComment(params: {
  postId: string;
  author: { uid: string; name: string; avatar: string };
  text: string;
  parentCommentId?: string;
}): Promise<void> {
  const { postId, author, text, parentCommentId } = params;
  const clean = text.trim().slice(0, 600);
  if (!clean) return;

  const commentId = makeId('pc');
  const batch = writeBatch(db);
  const commentPayload: Record<string, unknown> = {
    id: commentId,
    postId,
    authorId: author.uid,
    authorName: author.name.trim().slice(0, 40) || 'Member',
    authorAvatar: (author.avatar || '').slice(0, 1000),
    text: clean,
    createdAt: serverTimestamp(),
  };
  if (parentCommentId) {
    commentPayload.parentCommentId = parentCommentId;
  }

  batch.set(doc(db, 'posts', postId, 'comments', commentId), commentPayload);
  batch.update(doc(db, 'posts', postId), {
    commentsCount: increment(1),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `posts/${postId}/comments/${commentId}`);
  }
}

export async function deletePostComment(postId: string, commentId: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'posts', postId, 'comments', commentId));
  batch.update(doc(db, 'posts', postId), {
    commentsCount: increment(-1),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `posts/${postId}/comments/${commentId}`);
  }
}

// ============================================================================
// SAMPLE PROFILE DATA (FRIENDS & TIMELINE POSTS SO PROFILES ARE NEVER EMPTY)
// ============================================================================

export function getSampleFriends(excludeUid?: string): SampleFriendItem[] {
  const sample: SampleFriendItem[] = [
    { uid: 'sample_adaobi', name: 'Adaobi Okafor', avatar: posterVelvetEcho, subtitle: '12 mutual friends', isOnline: true, isSample: true },
    { uid: 'sample_tunde', name: 'Tunde Bakare', avatar: posterIronHorizon, subtitle: '8 mutual friends', isOnline: true, isSample: true },
    { uid: 'sample_chidi', name: 'Chidi Nwosu', avatar: posterGoldenHarbor, subtitle: '15 mutual friends', isOnline: false, isSample: true },
    { uid: 'sample_zainab', name: 'Zainab Bello', avatar: upcomingGlassMonsoon, subtitle: '6 mutual friends', isOnline: true, isSample: true },
    { uid: 'sample_kofi', name: 'Kofi Mensah', avatar: posterOrbitalDrift, subtitle: 'Director · 19 mutual', isOnline: false, isSample: true },
    { uid: 'sample_amara', name: 'Amara Eze', avatar: heroMidnightMeridian, subtitle: '11 mutual friends', isOnline: false, isSample: true },
  ];
  return sample.filter((f) => f.uid !== excludeUid);
}

export function getSampleProfilePosts(params: {
  authorId: string;
  authorName: string;
  authorAvatar: string;
  movies?: Movie[];
}): ProfilePost[] {
  const { authorId, authorName, authorAvatar, movies = [] } = params;
  const now = Date.now();
  const playableVideoUrl =
    movies.find((m) => m.videoUrl && m.mediaKind !== 'music' && /^https?:|^\/|^data:/.test(m.videoUrl))
      ?.videoUrl || '';

  return [
    {
      id: `sample_post_1_${authorId}`,
      authorId,
      authorName,
      authorAvatar,
      text: `Friday movie marathon locked in! Rewatching Obsidian Dawn in 4K tonight — the soundtrack and cinematography still hit differently every single time. Drop your top Sci-Fi pick below! #TempleCinema #MovieNight #SciFi`,
      mediaUrl: heroMidnightMeridian,
      mediaType: 'image',
      audience: 'public',
      feeling: '🍿 Watching a movie',
      taggedFriends: ['Adaobi Okafor'],
      likes: ['sample_adaobi', 'sample_tunde', 'sample_zainab', 'sample_chidi'],
      commentsCount: 2,
      createdAtMs: now - 3 * 60 * 60 * 1000,
      updatedAtMs: now - 3 * 60 * 60 * 1000,
      isSample: true,
      sampleComments: [
        {
          id: `sc_1_${authorId}`,
          postId: `sample_post_1_${authorId}`,
          authorId: 'sample_adaobi',
          authorName: 'Adaobi Okafor',
          authorAvatar: posterVelvetEcho,
          text: 'Count me in for the Watch Party! Save me a front seat 🍿🔥',
          createdAtMs: now - 2 * 60 * 60 * 1000,
          isSample: true,
        },
        {
          id: `sc_2_${authorId}`,
          postId: `sample_post_1_${authorId}`,
          authorId: 'sample_tunde',
          authorName: 'Tunde Bakare',
          authorAvatar: posterIronHorizon,
          text: 'Agreed! Orbital Drift right after Obsidian Dawn is unstoppable.',
          parentCommentId: `sc_1_${authorId}`,
          createdAtMs: now - 90 * 60 * 1000,
          isSample: true,
        },
      ],
    },
    {
      id: `sample_post_2_${authorId}`,
      authorId,
      authorName,
      authorAvatar,
      text: `Behind the lens & golden-hour frames from Golden Harbor. Love how clean the HD streams load on mobile even when travelling. What was the last film that genuinely surprised you with its ending? #CinemaLovers #GoldenHarbor`,
      mediaUrl: posterGoldenHarbor,
      mediaType: 'image',
      audience: 'public',
      likes: ['sample_kofi', 'sample_amara'],
      commentsCount: 1,
      createdAtMs: now - 22 * 60 * 60 * 1000,
      updatedAtMs: now - 22 * 60 * 60 * 1000,
      isSample: true,
      sampleComments: [
        {
          id: `sc_3_${authorId}`,
          postId: `sample_post_2_${authorId}`,
          authorId: 'sample_kofi',
          authorName: 'Kofi Mensah',
          authorAvatar: posterOrbitalDrift,
          text: 'The final 15 minutes of Golden Harbor had our whole group cheering 👏',
          createdAtMs: now - 18 * 60 * 60 * 1000,
          isSample: true,
        },
      ],
    },
    {
      id: `sample_post_3_${authorId}`,
      authorId,
      authorName,
      authorAvatar,
      text: `Sharing this classic recommendation from Tunde — if you haven't queued Iron Horizon for the weekend yet, make sure it's on your Saved list! #WeekendWatchlist`,
      mediaUrl: '',
      mediaType: 'none',
      audience: 'friends',
      sharedPostId: 'sample_orig_tunde',
      sharedSnapshot: {
        authorId: 'sample_tunde',
        authorName: 'Tunde Bakare',
        authorAvatar: posterIronHorizon,
        text: 'Iron Horizon (4K UHD) is hands-down one of the sharpest action thrillers in the vault right now. Turn the volume up for the score!',
        mediaUrl: posterIronHorizon,
        mediaType: 'image',
        createdAtMs: now - 3 * 24 * 60 * 60 * 1000,
      },
      likes: ['sample_tunde', 'sample_zainab', 'sample_adaobi'],
      commentsCount: 1,
      createdAtMs: now - 2 * 24 * 60 * 60 * 1000,
      updatedAtMs: now - 2 * 24 * 60 * 60 * 1000,
      isSample: true,
      sampleComments: [
        {
          id: `sc_4_${authorId}`,
          postId: `sample_post_3_${authorId}`,
          authorId: 'sample_zainab',
          authorName: 'Zainab Bello',
          authorAvatar: upcomingGlassMonsoon,
          text: 'Added straight to my offline downloads!',
          createdAtMs: now - 38 * 60 * 60 * 1000,
          isSample: true,
        },
      ],
    },
    {
      id: `sample_post_4_${authorId}`,
      authorId,
      authorName,
      authorAvatar,
      text: playableVideoUrl
        ? `Quick preview clip from the vault! Tap play to watch inline right on the timeline. #Reels #TempleCinema`
        : `Late-night neon vibes with Velvet Echo on replay. Best indie drama soundtrack of the year — listen with headphones for the full experience! #VelvetEcho #Soundtrack`,
      mediaUrl: playableVideoUrl || posterVelvetEcho,
      mediaType: playableVideoUrl ? 'video' : 'image',
      audience: 'public',
      feeling: '🎬 Inspired',
      likes: ['sample_amara'],
      commentsCount: 0,
      createdAtMs: now - 5 * 24 * 60 * 60 * 1000,
      updatedAtMs: now - 5 * 24 * 60 * 60 * 1000,
      isSample: true,
    },
    {
      id: `sample_post_5_${authorId}`,
      authorId,
      authorName,
      authorAvatar,
      text: `Deep-space solitude in Orbital Drift. Always a reminder of why practical lighting mixed with subtle sci-fi design ages so well over decades of cinema history. Let's organize a group rewatch on Temple Watch Party this Sunday evening at 8 PM! #OrbitalDrift #WatchParty #ClassicSciFi`,
      mediaUrl: posterOrbitalDrift,
      mediaType: 'image',
      audience: 'public',
      likes: ['sample_adaobi', 'sample_kofi', 'sample_chidi', 'sample_zainab', 'sample_tunde'],
      commentsCount: 0,
      createdAtMs: now - 9 * 24 * 60 * 60 * 1000,
      updatedAtMs: now - 9 * 24 * 60 * 60 * 1000,
      isSample: true,
    },
    {
      id: `sample_post_6_${authorId}`,
      authorId,
      authorName,
      authorAvatar,
      text: `Counting down the days for Glass Monsoon — the teaser artwork looks unreal! #ComingSoon #TempleCinema`,
      mediaUrl: upcomingGlassMonsoon,
      mediaType: 'image',
      audience: 'public',
      likes: ['sample_zainab'],
      commentsCount: 0,
      createdAtMs: now - 14 * 24 * 60 * 60 * 1000,
      updatedAtMs: now - 14 * 24 * 60 * 60 * 1000,
      isSample: true,
    },
  ];
}
