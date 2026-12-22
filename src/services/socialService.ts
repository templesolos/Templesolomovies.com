import {
  collection,
  deleteDoc,
  doc,
  endAt,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  startAt,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
} from 'firebase/storage';
import {
  auth,
  db,
  getFreshIdToken,
  handleFirestoreError,
  OperationType,
  storage,
  waitForAuthReady,
} from '../lib/firebase';
import {
  compressPosterIfNeeded,
  hydrateCloudinaryConfigFromServer,
  inferUploadMimeType,
  uploadToCloudinaryUnsigned,
} from './cloudinary';
import {
  applyUploaderReelQuality,
  deriveCloudinaryPosterUrl,
  type ReelVideoQuality,
} from '../utils/reelMedia';
import {
  extractMentionUsernames,
  generateUsernameSuggestions,
  getUsernameChangeStatus,
  normalizeUsername,
  sanitizeUsernameBase,
  validateUsername,
} from '../utils/username';
import type {
  MemberProfile,
  Movie,
  NotificationType,
  PrivateChatMessage,
  PrivateChatThread,
  ReelComment,
  ReelPost,
  SavedReelItem,
  SharedMovieCard,
  SharedReelCard,
  UserNotificationItem,
} from '../types/cinema';

export const MAX_REEL_BYTES = 26214400; // 25 MiB (26,214,400 bytes)
export const MAX_REEL_DURATION_SEC = 30.5;
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB
export const REELS_PAGE_SIZE = 20;

export function extractFirebaseErrorDetails(err: unknown): { code: string; message: string } {
  if (err && typeof err === 'object') {
    const rec = err as { code?: unknown; message?: unknown };
    const code = typeof rec.code === 'string' && rec.code.trim() ? rec.code.trim() : 'unknown';
    const message =
      typeof rec.message === 'string' && rec.message.trim()
        ? rec.message.trim()
        : err instanceof Error
          ? err.message
          : String(err);
    return { code, message };
  }
  return {
    code: 'unknown',
    message: err instanceof Error ? err.message : String(err),
  };
}

function createCodedError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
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

function mapMemberProfile(uid: string, d: Record<string, unknown>): MemberProfile {
  const displayName = typeof d.displayName === 'string' && d.displayName.trim()
    ? d.displayName.trim().slice(0, 40)
    : 'Member';
  const rawUsername = typeof d.username === 'string' && d.username.trim().length >= 3
    ? d.username.trim().toLowerCase().slice(0, 30)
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
    favoriteGenre: typeof d.favoriteGenre === 'string' ? d.favoriteGenre : undefined,
    followersCount: Math.max(0, Number(d.followersCount) || 0),
    followingCount: Math.max(0, Number(d.followingCount) || 0),
    reelsCount: Math.max(0, Number(d.reelsCount) || 0),
    role: d.role === 'admin' ? 'admin' : 'user',
    usernameChangedAtMs: d.usernameChangedAt ? toMs(d.usernameChangedAt) : undefined,
    usernameConfirmed: d.usernameConfirmed !== false,
    isPrivate: Boolean(d.isPrivate),
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

function mapReelPost(id: string, d: Record<string, unknown>): ReelPost {
  const resolvedAuthorUid = String(d.userId || d.authorUid || '');
  return {
    reelId: typeof d.reelId === 'string' ? d.reelId : id,
    authorUid: resolvedAuthorUid,
    authorName: String(d.authorName || 'Member').slice(0, 40),
    authorUsername: typeof d.authorUsername === 'string' ? d.authorUsername.slice(0, 30) : undefined,
    authorAvatarUrl: typeof d.authorAvatarUrl === 'string' ? d.authorAvatarUrl.slice(0, 1000) : '',
    videoUrl: String(d.videoUrl || ''),
    storagePath: String(d.storagePath || ''),
    caption: typeof d.caption === 'string' ? d.caption.slice(0, 400) : '',
    title: typeof d.title === 'string' ? d.title.slice(0, 120) : undefined,
    thumbnailUrl: typeof d.thumbnailUrl === 'string' ? d.thumbnailUrl.slice(0, 1000) : undefined,
    movieId: typeof d.movieId === 'string' ? d.movieId : undefined,
    movieTitle: typeof d.movieTitle === 'string' ? d.movieTitle : undefined,
    moviePosterUrl: typeof d.moviePosterUrl === 'string' ? d.moviePosterUrl : undefined,
    durationSec: Number(d.durationSec) || 0,
    fileSizeBytes: Number(d.fileSizeBytes) || 0,
    likesCount: Math.max(0, Number(d.likesCount) || 0),
    commentsCount: Math.max(0, Number(d.commentsCount) || 0),
    viewsCount: Math.max(0, Number(d.viewsCount) || 0),
    sharesCount: Math.max(0, Number(d.sharesCount) || 0),
    isAd: d.is_ad === true,
    isAiGenerated: typeof d.isAiGenerated === 'boolean' ? d.isAiGenerated : undefined,
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

function mapChatThread(id: string, d: Record<string, unknown>): PrivateChatThread {
  const unreadRaw = (d.unreadCounts && typeof d.unreadCounts === 'object' ? d.unreadCounts : {}) as Record<string, unknown>;
  const unreadCounts: Record<string, number> = {};
  for (const [k, v] of Object.entries(unreadRaw)) {
    unreadCounts[k] = Math.max(0, Number(v) || 0);
  }
  const namesRaw = (d.participantNames && typeof d.participantNames === 'object' ? d.participantNames : {}) as Record<string, unknown>;
  const participantNames: Record<string, string> = {};
  for (const [k, v] of Object.entries(namesRaw)) {
    participantNames[k] = typeof v === 'string' ? v : 'Member';
  }
  const avatarsRaw = (d.participantAvatars && typeof d.participantAvatars === 'object' ? d.participantAvatars : {}) as Record<string, unknown>;
  const participantAvatars: Record<string, string> = {};
  for (const [k, v] of Object.entries(avatarsRaw)) {
    participantAvatars[k] = typeof v === 'string' ? v : '';
  }

  return {
    chatId: typeof d.chatId === 'string' ? d.chatId : id,
    participantA: String(d.participantA || ''),
    participantB: String(d.participantB || ''),
    participants: Array.isArray(d.participants) ? d.participants.map(String) : [],
    participantNames,
    participantAvatars,
    lastMessageText: typeof d.lastMessageText === 'string' ? d.lastMessageText : '',
    lastMessageType:
      d.lastMessageType === 'reel' || d.lastMessageType === 'movie' ? d.lastMessageType : 'text',
    lastSenderUid: typeof d.lastSenderUid === 'string' ? d.lastSenderUid : '',
    lastMessageAtMs: toMs(d.lastMessageAt),
    unreadCounts,
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

function mapChatMessage(id: string, d: Record<string, unknown>): PrivateChatMessage {
  const rawReactions = (d.reactions && typeof d.reactions === 'object' ? d.reactions : {}) as Record<string, unknown>;
  const reactions: Record<string, string[]> = {};
  for (const [emoji, list] of Object.entries(rawReactions)) {
    if (Array.isArray(list)) {
      const clean = list.filter((u): u is string => typeof u === 'string');
      if (clean.length > 0) reactions[emoji] = clean;
    }
  }
  const deleted = d.deleted === true;
  const senderUid = String(d.senderUid || d.senderId || '');
  return {
    messageId: typeof d.messageId === 'string' ? d.messageId : id,
    chatId: String(d.chatId || ''),
    participantA: String(d.participantA || ''),
    participantB: String(d.participantB || ''),
    participants: Array.isArray(d.participants) ? d.participants.map(String) : [],
    senderUid,
    senderName: String(d.senderName || 'Member'),
    senderUsername:
      typeof d.senderUsername === 'string' && d.senderUsername.trim()
        ? d.senderUsername.trim().slice(0, 30)
        : undefined,
    text: deleted ? '[Message deleted]' : typeof d.text === 'string' ? d.text : '',
    deleted,
    deletedAtMs: d.deletedAt ? toMs(d.deletedAt) : undefined,
    messageType: d.messageType === 'reel' || d.messageType === 'movie' ? d.messageType : 'text',
    sharedReel: d.sharedReel && typeof d.sharedReel === 'object' ? (d.sharedReel as SharedReelCard) : undefined,
    sharedMovie: d.sharedMovie && typeof d.sharedMovie === 'object' ? (d.sharedMovie as SharedMovieCard) : undefined,
    reactions,
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  } as PrivateChatMessage & { senderUsername?: string; deleted?: boolean; deletedAtMs?: number };
}

// ============================================================================
// PHASE 1: PROFILES, USERNAMES, @MENTIONS & FOLLOW
// ============================================================================

export async function fetchMemberProfile(uid: string): Promise<MemberProfile | null> {
  const path = `profiles/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'profiles', uid));
    if (snap.exists()) {
      return mapMemberProfile(uid, snap.data() as Record<string, unknown>);
    }
    const fallbackSnap = await getDoc(doc(db, 'users', uid, 'public', 'profile'));
    if (fallbackSnap.exists()) {
      return mapMemberProfile(uid, fallbackSnap.data() as Record<string, unknown>);
    }
    return null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function listMemberProfiles(maxCount = 40): Promise<MemberProfile[]> {
  const path = 'profiles';
  try {
    const q = query(collection(db, 'profiles'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapMemberProfile(d.id, d.data() as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function checkUsernameAvailability(params: {
  username: string;
  displayName?: string;
  currentUid?: string;
}): Promise<{
  available: boolean;
  normalized: string;
  error?: string;
  suggestions: string[];
}> {
  const validation = validateUsername(params.username);
  if (!validation.valid) {
    return {
      available: false,
      normalized: validation.normalized,
      error: validation.error,
      suggestions: generateUsernameSuggestions(
        params.displayName || 'cinema_fan',
        validation.normalized
      ),
    };
  }

  try {
    const snap = await getDoc(doc(db, 'usernames', validation.normalized));
    if (!snap.exists()) {
      return {
        available: true,
        normalized: validation.normalized,
        suggestions: [],
      };
    }
    const ownerUid = String((snap.data() as { uid?: unknown })?.uid || '');
    if (params.currentUid && ownerUid === params.currentUid) {
      return {
        available: true,
        normalized: validation.normalized,
        suggestions: [],
      };
    }
    const candidates = generateUsernameSuggestions(
      params.displayName || validation.normalized,
      validation.normalized,
      5
    );
    const checks = await Promise.all(
      candidates.map(async (c) => {
        const s = await getDoc(doc(db, 'usernames', c)).catch(() => null);
        return s && !s.exists() ? c : null;
      })
    );
    return {
      available: false,
      normalized: validation.normalized,
      error: `@${validation.normalized} is already taken.`,
      suggestions: checks.filter((c): c is string => Boolean(c)).slice(0, 3),
    };
  } catch {
    return {
      available: false,
      normalized: validation.normalized,
      error: 'Could not verify username availability right now.',
      suggestions: [],
    };
  }
}

export async function claimOrUpdateUsernameTransaction(params: {
  uid: string;
  displayName: string;
  avatarUrl?: string;
  rawUsername: string;
  role?: 'user' | 'admin';
  extraProfileFields?: Partial<
    Pick<
      MemberProfile,
      'bio' | 'coverPhoto' | 'birthday' | 'location' | 'relationship' | 'note' | 'favoriteGenre' | 'isPrivate'
    >
  >;
}): Promise<MemberProfile> {
  const validation = validateUsername(params.rawUsername);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid username.');
  }
  const nextUsername = validation.normalized;
  const profileRef = doc(db, 'profiles', params.uid);
  const newClaimRef = doc(db, 'usernames', nextUsername);

  try {
    await runTransaction(db, async (tx) => {
      const [profileSnap, newClaimSnap] = await Promise.all([
        tx.get(profileRef),
        tx.get(newClaimRef),
      ]);

      if (newClaimSnap.exists()) {
        const claimedUid = String((newClaimSnap.data() as { uid?: unknown })?.uid || '');
        if (claimedUid !== params.uid) {
          throw new Error(`@${nextUsername} is already taken. Please choose another.`);
        }
      }

      const existingData = profileSnap.exists()
        ? (profileSnap.data() as Record<string, unknown>)
        : null;
      const oldUsername = existingData
        ? normalizeUsername(String(existingData.username || ''))
        : '';

      if (existingData && oldUsername && oldUsername !== nextUsername) {
        const changedAtMs = existingData.usernameChangedAt
          ? toMs(existingData.usernameChangedAt)
          : undefined;
        const confirmed = existingData.usernameConfirmed !== false;
        const cooldown = getUsernameChangeStatus(changedAtMs, confirmed);
        if (!cooldown.allowed && cooldown.nextChangeDate) {
          throw new Error(
            `You can change this again on ${cooldown.nextChangeDate.toLocaleDateString()}.`
          );
        }
      }

      if (!newClaimSnap.exists()) {
        tx.set(newClaimRef, {
          uid: params.uid,
          username: nextUsername,
          createdAt: serverTimestamp(),
        });
      }

      const cleanExtra: Record<string, unknown> = {};
      if (params.extraProfileFields) {
        const ef = params.extraProfileFields;
        if (typeof ef.bio === 'string') cleanExtra.bio = ef.bio.slice(0, 240);
        if (typeof ef.coverPhoto === 'string') cleanExtra.coverPhoto = ef.coverPhoto.slice(0, 1000);
        if (typeof ef.birthday === 'string') cleanExtra.birthday = ef.birthday.slice(0, 60);
        if (typeof ef.location === 'string') cleanExtra.location = ef.location.slice(0, 100);
        if (typeof ef.relationship === 'string') cleanExtra.relationship = ef.relationship.slice(0, 60);
        if (typeof ef.note === 'string') cleanExtra.note = ef.note.slice(0, 80);
        if (typeof ef.favoriteGenre === 'string' && ef.favoriteGenre.trim()) {
          cleanExtra.favoriteGenre = ef.favoriteGenre.trim().slice(0, 32);
        }
        if (typeof ef.isPrivate === 'boolean') cleanExtra.isPrivate = ef.isPrivate;
      }

      if (!profileSnap.exists()) {
        tx.set(profileRef, {
          uid: params.uid,
          displayName: params.displayName.trim().slice(0, 40) || 'Member',
          username: nextUsername,
          bio: typeof cleanExtra.bio === 'string' ? cleanExtra.bio : '',
          avatarUrl: (params.avatarUrl || '').slice(0, 1000),
          role: params.role === 'admin' ? 'admin' : 'user',
          usernameConfirmed: true,
          usernameChangedAt: serverTimestamp(),
          isPrivate: Boolean(cleanExtra.isPrivate),
          followersCount: 0,
          followingCount: 0,
          reelsCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          ...cleanExtra,
        });
      } else {
        const updatePayload: Record<string, unknown> = {
          displayName: params.displayName.trim().slice(0, 40) || 'Member',
          usernameConfirmed: true,
          updatedAt: serverTimestamp(),
          ...cleanExtra,
        };
        if (params.avatarUrl !== undefined) {
          updatePayload.avatarUrl = params.avatarUrl.slice(0, 1000);
        }
        if (oldUsername !== nextUsername) {
          updatePayload.username = nextUsername;
          updatePayload.usernameChangedAt = serverTimestamp();
        }
        tx.update(profileRef, updatePayload);
      }

      if (oldUsername && oldUsername !== nextUsername) {
        const oldCheck = validateUsername(oldUsername);
        if (oldCheck.valid) {
          const expiresAt = Timestamp.fromMillis(Date.now() + 30 * 24 * 60 * 60 * 1000);
          tx.set(doc(db, 'username_history', oldCheck.normalized), {
            oldUsername: oldCheck.normalized,
            newUsername: nextUsername,
            uid: params.uid,
            expiresAt,
            updatedAt: serverTimestamp(),
          });
          tx.delete(doc(db, 'usernames', oldCheck.normalized));
        }
      }
    });

    const fresh = await fetchMemberProfile(params.uid);
    if (!fresh) {
      throw new Error('Profile saved, please refresh.');
    }
    return fresh;
  } catch (err) {
    if (err instanceof Error && (err.message.includes('already taken') || err.message.includes('change this again'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `profiles/${params.uid}`);
  }
}

export async function ensureMemberProfileWithUsername(params: {
  uid: string;
  displayName: string;
  avatarUrl?: string;
  preferredUsername?: string;
  role?: 'user' | 'admin';
}): Promise<MemberProfile> {
  const existing = await fetchMemberProfile(params.uid).catch(() => null);
  if (existing && existing.username) {
    const check = validateUsername(existing.username);
    if (check.valid) {
      const claimSnap = await getDoc(doc(db, 'usernames', check.normalized)).catch(() => null);
      if (claimSnap && !claimSnap.exists()) {
        await setDoc(doc(db, 'usernames', check.normalized), {
          uid: params.uid,
          username: check.normalized,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
      return existing;
    }
  }

  const base = sanitizeUsernameBase(params.preferredUsername || params.displayName);
  const candidates = [
    ...(params.preferredUsername && validateUsername(params.preferredUsername).valid
      ? [validateUsername(params.preferredUsername).normalized]
      : []),
    `${base}_${params.uid.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 4) || Math.floor(100 + Math.random() * 899)}`.slice(0, 20),
    ...generateUsernameSuggestions(params.displayName, base, 4),
  ];

  for (const candidate of candidates) {
    const check = validateUsername(candidate);
    if (!check.valid) continue;
    try {
      const claimRef = doc(db, 'usernames', check.normalized);
      const profileRef = doc(db, 'profiles', params.uid);
      await runTransaction(db, async (tx) => {
        const [claimSnap, profileSnap] = await Promise.all([
          tx.get(claimRef),
          tx.get(profileRef),
        ]);
        if (claimSnap.exists() && String(claimSnap.data()?.uid || '') !== params.uid) {
          throw new Error('TAKEN');
        }
        if (!claimSnap.exists()) {
          tx.set(claimRef, {
            uid: params.uid,
            username: check.normalized,
            createdAt: serverTimestamp(),
          });
        }
        const confirmed = Boolean(params.preferredUsername);
        if (!profileSnap.exists()) {
          tx.set(profileRef, {
            uid: params.uid,
            displayName: params.displayName.trim().slice(0, 40) || 'Member',
            username: check.normalized,
            bio: '',
            avatarUrl: (params.avatarUrl || '').slice(0, 1000),
            role: params.role === 'admin' ? 'admin' : 'user',
            usernameConfirmed: confirmed,
            ...(confirmed ? { usernameChangedAt: serverTimestamp() } : {}),
            isPrivate: false,
            followersCount: 0,
            followingCount: 0,
            reelsCount: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.update(profileRef, {
            username: check.normalized,
            usernameConfirmed: false,
            updatedAt: serverTimestamp(),
          });
        }
      });
      const updated = await fetchMemberProfile(params.uid);
      if (updated) return updated;
    } catch {
      // Try next candidate
    }
  }

  return (
    existing || {
      uid: params.uid,
      displayName: params.displayName || 'Member',
      username: `member_${params.uid.slice(0, 5).toLowerCase()}`,
      bio: '',
      avatarUrl: params.avatarUrl || '',
      followersCount: 0,
      followingCount: 0,
      reelsCount: 0,
      usernameConfirmed: false,
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    }
  );
}

export async function resolveProfileByHandleClient(rawHandle: string): Promise<{
  profile: MemberProfile | null;
  redirectedFrom?: string;
}> {
  const clean = normalizeUsername(rawHandle);
  if (!clean) return { profile: null };
  try {
    const claimSnap = await getDoc(doc(db, 'usernames', clean));
    if (claimSnap.exists()) {
      const uid = String((claimSnap.data() as { uid?: unknown })?.uid || '');
      if (uid) {
        const profile = await fetchMemberProfile(uid);
        return { profile };
      }
    }

    const histSnap = await getDoc(doc(db, 'username_history', clean));
    if (histSnap.exists()) {
      const h = histSnap.data() as { newUsername?: unknown; uid?: unknown; expiresAt?: unknown };
      const expiresAtMs = h.expiresAt ? toMs(h.expiresAt) : 0;
      if (!expiresAtMs || expiresAtMs > Date.now()) {
        const targetUid = typeof h.uid === 'string' ? h.uid : '';
        if (targetUid) {
          const profile = await fetchMemberProfile(targetUid);
          if (profile) {
            return { profile, redirectedFrom: clean };
          }
        }
      }
    }

    // Fallback scan by lowercase username field on profiles
    const q = query(collection(db, 'profiles'), where('username', '==', clean), limit(1));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const d = snap.docs[0];
      return { profile: mapMemberProfile(d.id, d.data() as Record<string, unknown>) };
    }
    return { profile: null };
  } catch {
    return { profile: null };
  }
}

function mapUserDirectoryRecord(docId: string, d: Record<string, unknown>): MemberProfile {
  const uid = typeof d.uid === 'string' && d.uid ? d.uid : typeof d.id === 'string' && d.id ? d.id : docId;
  const displayName =
    typeof d.displayName === 'string' && d.displayName.trim()
      ? d.displayName.trim().slice(0, 40)
      : typeof d.name === 'string' && d.name.trim()
        ? d.name.trim().slice(0, 40)
        : 'Member';
  const avatarUrl =
    typeof d.avatarUrl === 'string' && d.avatarUrl.trim()
      ? d.avatarUrl.slice(0, 1000)
      : typeof d.avatar === 'string'
        ? d.avatar.slice(0, 1000)
        : '';
  return mapMemberProfile(uid, {
    ...d,
    uid,
    displayName,
    avatarUrl,
  });
}

export async function searchMembersExactFirst(
  queryText: string,
  maxResults = 25
): Promise<MemberProfile[]> {
  await waitForAuthReady().catch(() => null);
  const raw = queryText.trim();
  const handle = normalizeUsername(raw);
  const lower = raw.toLowerCase();

  const mergedByUid = new Map<string, MemberProfile>();
  const mergeList = (list: MemberProfile[], preferIncoming = false) => {
    for (const item of list) {
      if (!item?.uid) continue;
      const existing = mergedByUid.get(item.uid);
      if (!existing) {
        mergedByUid.set(item.uid, item);
      } else if (preferIncoming) {
        mergedByUid.set(item.uid, {
          ...existing,
          ...item,
          displayName: item.displayName || existing.displayName,
          avatarUrl: item.avatarUrl || existing.avatarUrl,
          bio: item.bio || existing.bio,
        });
      }
    }
  };

  // 1. Query Firestore `users` collection directly via username range query when searching
  if (auth.currentUser) {
    try {
      const usersSnap = handle
        ? await getDocs(
            query(
              collection(db, 'users'),
              orderBy('username'),
              startAt(handle),
              endAt(`${handle}\uf8ff`),
              limit(maxResults)
            )
          ).catch(() =>
            getDocs(query(collection(db, 'users'), limit(60)))
          )
        : await getDocs(
            query(collection(db, 'users'), orderBy('username'), limit(60))
          ).catch(() =>
            getDocs(query(collection(db, 'users'), limit(60)))
          );
      mergeList(
        usersSnap.docs.map((d) =>
          mapUserDirectoryRecord(d.id, d.data() as Record<string, unknown>)
        )
      );
    } catch {
      // Fall through to profiles directory
    }
  }

  // 2. Query Firestore `profiles` collection (username range + directory)
  if (handle) {
    try {
      const prefixProfilesSnap = await getDocs(
        query(
          collection(db, 'profiles'),
          orderBy('username'),
          startAt(handle),
          endAt(`${handle}\uf8ff`),
          limit(maxResults)
        )
      );
      mergeList(
        prefixProfilesSnap.docs.map((d) =>
          mapMemberProfile(d.id, d.data() as Record<string, unknown>)
        ),
        true
      );
    } catch {
      // Fallback handled below
    }
  }

  const profiles = await listMemberProfiles(100).catch(() => []);
  mergeList(profiles, true);

  const allMerged = Array.from(mergedByUid.values());
  if (!raw) return allMerged.slice(0, maxResults);

  let exactMatch: MemberProfile | null = null;
  if (handle.length >= 3) {
    const resolved = await resolveProfileByHandleClient(handle);
    exactMatch = resolved.profile;
  }

  const scored = new Map<string, { profile: MemberProfile; score: number }>();
  if (exactMatch) {
    scored.set(exactMatch.uid, { profile: exactMatch, score: 100 });
  }
  for (const p of allMerged) {
    const u = normalizeUsername(p.username);
    const n = p.displayName.toLowerCase();
    let score = 0;
    if (u === handle) score = 100;
    else if (u.startsWith(handle) && handle.length > 0) score = 80;
    else if (n === lower) score = 70;
    else if (n.startsWith(lower)) score = 60;
    else if (u.includes(handle) && handle.length > 0) score = 40;
    else if (n.includes(lower)) score = 30;
    if (score > 0) {
      const prev = scored.get(p.uid);
      if (!prev || score > prev.score) {
        scored.set(p.uid, { profile: p, score });
      }
    }
  }

  return Array.from(scored.values())
    .sort((a, b) => b.score - a.score || b.profile.followersCount - a.profile.followersCount)
    .map((entry) => entry.profile)
    .slice(0, maxResults);
}

export async function createMentionNotifications(params: {
  text: string;
  actorUid: string;
  actorName: string;
  actorAvatarUrl?: string;
  targetId?: string;
  contextLabel?: string;
}): Promise<void> {
  const handles = extractMentionUsernames(params.text);
  if (handles.length === 0 || !params.actorUid) return;

  await Promise.all(
    handles.map(async (handle) => {
      try {
        const claimSnap = await getDoc(doc(db, 'usernames', handle));
        if (!claimSnap.exists()) return;
        const recipientUid = String((claimSnap.data() as { uid?: unknown })?.uid || '');
        if (!recipientUid || recipientUid === params.actorUid) return;

        const notifId = makeId('notif');
        const prefix = params.contextLabel ? `${params.contextLabel}: ` : 'mentioned you: ';
        await setDoc(doc(db, 'users', recipientUid, 'notifications', notifId), {
          notificationId: notifId,
          recipientUid,
          actorUid: params.actorUid,
          actorName: params.actorName.slice(0, 40) || 'Member',
          actorAvatarUrl: (params.actorAvatarUrl || '').slice(0, 1000),
          type: 'mention' as NotificationType,
          ...(params.targetId ? { targetId: params.targetId.slice(0, 256) } : {}),
          previewText: `${prefix}"${params.text.trim().slice(0, 100)}"`.slice(0, 180),
          read: false,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking mention notification
      }
    })
  );
}

export async function uploadAvatarToStorage(
  uid: string,
  file: File,
  onProgress?: (pct: number) => void
): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  const isImage =
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|avif|bmp|heic|heif)$/i.test(file.name || '');
  if (!isImage) {
    throw new Error('Please choose a valid image file (JPG, PNG, or WebP).');
  }

  let preparedFile = file;
  if (file.size > MAX_AVATAR_BYTES) {
    preparedFile = await compressPosterIfNeeded(file, 4.5 * 1024 * 1024, true, 1080);
  }
  if (preparedFile.size <= 0 || preparedFile.size > MAX_AVATAR_BYTES) {
    throw new Error('Avatar image must be 5 MB or smaller.');
  }

  const ext = (preparedFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const storagePath = `avatars/${uid}/${makeId('avatar')}.${ext}`;
  const contentType = inferUploadMimeType(preparedFile);

  try {
    const storageRef = ref(storage, storagePath);
    const task = uploadBytesResumable(storageRef, preparedFile, {
      contentType: contentType.startsWith('image/') ? contentType : 'image/jpeg',
    });

    const url = await new Promise<string>((resolve, reject) => {
      let stallTimer: number | null = null;
      const resetStall = () => {
        if (stallTimer !== null) window.clearTimeout(stallTimer);
        stallTimer = window.setTimeout(() => {
          task.cancel();
          reject(new Error('Storage avatar upload stalled'));
        }, 25_000);
      };
      resetStall();

      task.on(
        'state_changed',
        (snap) => {
          resetStall();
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
      folder: `temple-cinema/avatars/${uid}`,
      onProgress,
    });
    return cldResult.secure_url;
  }
}

export async function isFollowingUser(myUid: string, targetUid: string): Promise<boolean> {
  await waitForAuthReady().catch(() => null);
  const resolvedUid = auth.currentUser?.uid || myUid;
  if (!resolvedUid || !targetUid || resolvedUid === targetUid) return false;
  const followId = `${resolvedUid}__${targetUid}`;
  const path = `follows/${followId}`;
  try {
    const snap = await getDoc(doc(db, 'follows', followId));
    return snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function fetchFollowingUids(myUid: string): Promise<Set<string>> {
  await waitForAuthReady().catch(() => null);
  const resolvedUid = auth.currentUser?.uid || myUid;
  if (!resolvedUid) return new Set();
  try {
    const [byUidSnap, byIdSnap] = await Promise.all([
      getDocs(query(collection(db, 'follows'), where('followerUid', '==', resolvedUid), limit(200))),
      getDocs(query(collection(db, 'follows'), where('followerId', '==', resolvedUid), limit(200))).catch(() => null),
    ]);
    const next = new Set<string>();
    for (const d of byUidSnap.docs) {
      const data = d.data() as { targetUid?: unknown; followingId?: unknown };
      const target = typeof data.targetUid === 'string' ? data.targetUid : typeof data.followingId === 'string' ? data.followingId : '';
      if (target) next.add(target);
    }
    if (byIdSnap) {
      for (const d of byIdSnap.docs) {
        const data = d.data() as { targetUid?: unknown; followingId?: unknown };
        const target = typeof data.targetUid === 'string' ? data.targetUid : typeof data.followingId === 'string' ? data.followingId : '';
        if (target) next.add(target);
      }
    }
    return next;
  } catch {
    return new Set();
  }
}

export async function toggleFollowUser(params: {
  actorUid: string;
  actorName: string;
  actorAvatarUrl: string;
  targetUid: string;
  currentlyFollowing: boolean;
}): Promise<boolean> {
  const { actorUid, actorName, actorAvatarUrl, targetUid, currentlyFollowing } = params;
  await waitForAuthReady();
  const currentUser = auth.currentUser;
  const effectiveActorUid = currentUser?.uid || actorUid;
  if (!currentUser || !effectiveActorUid || !targetUid || effectiveActorUid === targetUid) {
    if (!currentUser) {
      throw new Error('Please log in again to follow members.');
    }
    return currentlyFollowing;
  }

  // Ensure fresh Firebase Auth ID token before Firestore mutation
  await getFreshIdToken(false).catch(() => null);

  const followId = `${effectiveActorUid}__${targetUid}`;
  const followRef = doc(db, 'follows', followId);
  const actorProfileRef = doc(db, 'profiles', effectiveActorUid);
  const targetProfileRef = doc(db, 'profiles', targetUid);

  try {
    const [actorSnap, targetSnap, followSnap] = await Promise.all([
      getDoc(actorProfileRef).catch(() => null),
      getDoc(targetProfileRef).catch(() => null),
      getDoc(followRef),
    ]);

    if (!actorSnap || !actorSnap.exists()) {
      await ensureMemberProfileWithUsername({
        uid: effectiveActorUid,
        displayName: actorName || currentUser.displayName || 'Member',
        avatarUrl: actorAvatarUrl || currentUser.photoURL || '',
      }).catch(() => null);
    }

    const actorData = actorSnap?.exists() ? (actorSnap.data() as Record<string, unknown>) : null;
    const currentFollowingCount = Math.max(0, Number(actorData?.followingCount) || 0);
    const targetData = targetSnap?.exists() ? (targetSnap.data() as Record<string, unknown>) : null;
    const currentTargetFollowers = Math.max(0, Number(targetData?.followersCount) || 0);

    const alreadyFollowing = followSnap.exists();
    if (alreadyFollowing) {
      try {
        const batch = writeBatch(db);
        batch.delete(followRef);
        if (actorSnap?.exists() && currentFollowingCount > 0) {
          batch.update(actorProfileRef, {
            followingCount: increment(-1),
            updatedAt: serverTimestamp(),
          });
        }
        if (targetSnap?.exists() && currentTargetFollowers > 0) {
          batch.update(targetProfileRef, {
            followersCount: increment(-1),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      } catch {
        // Fallback: always delete follow relationship even if legacy profile counters differ
        await deleteDoc(followRef);
      }
      return false;
    }

    const followPayload = {
      followId,
      followerId: effectiveActorUid,
      followingId: targetUid,
      followerUid: effectiveActorUid,
      targetUid,
      createdAt: serverTimestamp(),
    };

    try {
      const batch = writeBatch(db);
      batch.set(followRef, followPayload);
      batch.update(actorProfileRef, {
        followingCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      if (targetSnap?.exists()) {
        batch.update(targetProfileRef, {
          followersCount: increment(1),
          updatedAt: serverTimestamp(),
        });
      }
      const notifId = makeId('notif');
      batch.set(doc(db, 'users', targetUid, 'notifications', notifId), {
        notificationId: notifId,
        recipientUid: targetUid,
        actorUid: effectiveActorUid,
        actorName: actorName.slice(0, 40) || 'Member',
        actorAvatarUrl: actorAvatarUrl.slice(0, 1000),
        type: 'follow' as NotificationType,
        targetId: effectiveActorUid,
        previewText: 'started following you',
        read: false,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    } catch {
      // Fallback: ensure the follow doc itself persists reliably in Firestore
      await setDoc(followRef, followPayload);
      await updateDoc(actorProfileRef, {
        followingCount: increment(1),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `follows/${followId}`);
  }
}

// ============================================================================
// PHASE 2: REELS UPLOAD & VERTICAL FEED (CURSOR PAGINATION: 10 AT A TIME)
// ============================================================================

export async function validateMp4ReelFile(file: File): Promise<{ durationSec: number }> {
  try {
    const mime = (file.type || '').toLowerCase();
    const isSupportedVideo =
      mime === 'video/mp4' ||
      mime === 'video/webm' ||
      mime === 'video/quicktime' ||
      mime === 'video/x-m4v' ||
      /\.(mp4|webm|mov|m4v)$/i.test(file.name || '');
    if (!isSupportedVideo) {
      throw createCodedError(
        'reel/invalid-type',
        'Please choose an MP4, MOV, M4V, or WEBM video for Reels.'
      );
    }
    if (file.size <= 0) {
      throw createCodedError('reel/empty-file', 'Selected video file is empty.');
    }
    if (file.size > MAX_REEL_BYTES) {
      throw createCodedError(
        'reel/file-too-large',
        `Video is ${(file.size / (1024 * 1024)).toFixed(1)} MB (${file.size.toLocaleString()} bytes). Maximum allowed size is 25 MB (26,214,400 bytes).`
      );
    }

    const objectUrl = URL.createObjectURL(file);
    try {
      const durationSec = await new Promise<number>((resolve, reject) => {
        const video = document.createElement('video');
        video.preload = 'metadata';
        let settled = false;
        const cleanup = () => {
          window.clearTimeout(timer);
          video.onloadedmetadata = null;
          video.onerror = null;
        };
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(
            createCodedError(
              'reel/metadata-timeout',
              'Reading video duration timed out. Please try an MP4 or WEBM clip.'
            )
          );
        }, 15_000);
        video.onloadedmetadata = () => {
          if (settled) return;
          settled = true;
          const d = Number(video.duration);
          cleanup();
          if (!Number.isFinite(d) || d <= 0) {
            reject(createCodedError('reel/invalid-duration', 'Could not read video duration.'));
            return;
          }
          resolve(d);
        };
        video.onerror = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(
            createCodedError(
              'reel/unreadable-video',
              'Unable to read video metadata. Try another MP4, WEBM, or MOV file.'
            )
          );
        };
        video.src = objectUrl;
      });

      if (durationSec > MAX_REEL_DURATION_SEC) {
        throw createCodedError(
          'reel/duration-too-long',
          `Video is ${durationSec.toFixed(1)}s long. Maximum allowed duration is ${MAX_REEL_DURATION_SEC} seconds.`
        );
      }
      return { durationSec: Number(durationSec.toFixed(2)) };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch (err) {
    const { code, message } = extractFirebaseErrorDetails(err);
    console.error(code, message);
    throw createCodedError(code, message);
  }
}

function resolveReelFileExtension(file: File): string {
  const match = /\.(mp4|webm|mov|m4v)$/i.exec(file.name || '');
  if (match?.[1]) return match[1].toLowerCase();
  const mime = (file.type || '').toLowerCase();
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('quicktime')) return 'mov';
  return 'mp4';
}

async function uploadReelThumbnailBestEffort(params: {
  thumbnailBlob: Blob;
  uid: string;
  reelId: string;
  signal?: AbortSignal;
  getAuthToken?: (forceRefresh?: boolean) => Promise<string | null>;
}): Promise<string> {
  const { thumbnailBlob, uid, reelId, signal, getAuthToken } = params;
  const rawThumbFile = new File([thumbnailBlob], `${reelId}_thumb.jpg`, { type: 'image/jpeg' });
  const thumbFile = await compressPosterIfNeeded(rawThumbFile, 800 * 1024, true, 720).catch(() => rawThumbFile);
  if (thumbFile.size <= 0 || thumbFile.size > 5 * 1024 * 1024) {
    return '';
  }

  const thumbPath = `reels/${uid}/${reelId}_thumb.jpg`;
  try {
    const thumbRef = ref(storage, thumbPath);
    const task = uploadBytesResumable(thumbRef, thumbFile, {
      contentType: 'image/jpeg',
      customMetadata: { userId: uid, reelId },
    });
    const url = await new Promise<string>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        task.cancel();
        reject(new Error('Thumbnail upload stalled'));
      }, 20_000);
      const onAbort = () => {
        window.clearTimeout(timer);
        task.cancel();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      task.on(
        'state_changed',
        undefined,
        (err) => {
          window.clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
        async () => {
          window.clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          try {
            resolve(await getDownloadURL(task.snapshot.ref));
          } catch (dlErr) {
            reject(dlErr);
          }
        }
      );
    });
    return url;
  } catch {
    if (signal?.aborted) return '';
    try {
      await hydrateCloudinaryConfigFromServer().catch(() => null);
      const cldThumb = await uploadToCloudinaryUnsigned(thumbFile, {
        folder: `temple-cinema/reels/${uid}/thumbs`,
        signal,
        getAuthToken,
      });
      return cldThumb.secure_url || '';
    } catch {
      return '';
    }
  }
}

export async function uploadReelVideo(params: {
  file: File;
  title?: string;
  caption: string;
  isAiGenerated: boolean;
  thumbnailBlob?: Blob | null;
  durationSec: number;
  movie?: Movie | null;
  authorUid: string;
  authorName: string;
  authorUsername?: string;
  authorAvatarUrl: string;
  signal?: AbortSignal;
  onProgress?: (pct: number) => void;
  onStatus?: (statusText: string) => void;
  getAuthToken?: (forceRefresh?: boolean) => Promise<string | null>;
  videoQuality?: ReelVideoQuality;
}): Promise<ReelPost> {
  const {
    file,
    title,
    caption,
    isAiGenerated,
    thumbnailBlob,
    durationSec,
    movie,
    authorUid,
    authorName,
    authorUsername,
    authorAvatarUrl,
    signal,
    onProgress,
    onStatus,
    getAuthToken,
    videoQuality = '360p',
  } = params;

  if (typeof isAiGenerated !== 'boolean') {
    throw createCodedError(
      'reel/ai-tag-required',
      'Please specify whether this reel is AI-generated before publishing.'
    );
  }

  // Step 1: Validate duration & file size before uploading
  let validatedDuration = Number(durationSec);
  try {
    if (!Number.isFinite(validatedDuration) || validatedDuration <= 0) {
      const checked = await validateMp4ReelFile(file);
      validatedDuration = checked.durationSec;
    }
    if (file.size <= 0 || file.size > MAX_REEL_BYTES) {
      throw createCodedError(
        'reel/file-too-large',
        `Video size (${file.size.toLocaleString()} bytes) must be between 1 byte and 26,214,400 bytes (25 MB).`
      );
    }
    if (!Number.isFinite(validatedDuration) || validatedDuration <= 0 || validatedDuration > MAX_REEL_DURATION_SEC) {
      throw createCodedError(
        'reel/duration-too-long',
        `Video duration (${Number.isFinite(validatedDuration) ? validatedDuration.toFixed(1) : 'unknown'}s) must be 30.5 seconds or less.`
      );
    }
  } catch (err) {
    const { code, message } = extractFirebaseErrorDetails(err);
    console.error(code, message);
    throw createCodedError(code, message);
  }

  // Step 2: Verify authentication and fresh token
  let effectiveUid = '';
  try {
    await waitForAuthReady();
    const currentUser = auth.currentUser;
    effectiveUid = currentUser?.uid || authorUid;
    if (!currentUser || !effectiveUid) {
      throw createCodedError('auth/not-authenticated', 'Please log in to upload a Reel.');
    }
    const token = await (getAuthToken ? getAuthToken(false) : getFreshIdToken(false));
    if (!token) {
      throw createCodedError('auth/token-unavailable', 'Unable to refresh authentication session. Please log in again.');
    }
  } catch (err) {
    const { code, message } = extractFirebaseErrorDetails(err);
    console.error(code, message);
    throw createCodedError(code, message);
  }

  const reelRef = doc(collection(db, 'reels'));
  const reelId = reelRef.id;
  const timestamp = Date.now();
  const ext = resolveReelFileExtension(file);
  let storagePath = `reels/${effectiveUid}/${timestamp}_${reelId}.${ext}`;
  if (storagePath.length > 300) {
    const err = createCodedError('reel/invalid-storage-path', 'Storage path exceeds 300 characters.');
    console.error(err.code, err.message);
    throw err;
  }

  const storageRef = ref(storage, storagePath);
  const resolvedVideoMime = inferUploadMimeType(file);
  const videoContentType = resolvedVideoMime.startsWith('video/') ? resolvedVideoMime : 'video/mp4';

  onStatus?.('Uploading Reel video...');
  onProgress?.(2);

  let videoUrl = '';
  let uploadedToFirebase = false;

  try {
    videoUrl = await new Promise<string>((resolve, reject) => {
      if (signal?.aborted) {
        reject(createCodedError('reel/cancelled', 'Reel upload cancelled.'));
        return;
      }

      const uploadTask = uploadBytesResumable(storageRef, file, {
        contentType: videoContentType,
        customMetadata: {
          userId: effectiveUid,
          reelId,
        },
      });

      let stallTimer: number | null = null;
      let lastBytes = 0;
      const resetStall = () => {
        if (stallTimer !== null) window.clearTimeout(stallTimer);
        stallTimer = window.setTimeout(() => {
          uploadTask.cancel();
          reject(createCodedError('reel/storage-stalled', 'Storage upload stalled for 25 seconds.'));
        }, 25_000);
      };
      resetStall();

      const onAbort = () => {
        if (stallTimer !== null) window.clearTimeout(stallTimer);
        uploadTask.cancel();
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      uploadTask.on(
        'state_changed',
        (snapshot) => {
          if (snapshot.bytesTransferred > lastBytes) {
            lastBytes = snapshot.bytesTransferred;
            resetStall();
          }
          if (snapshot.totalBytes > 0) {
            const pct = Math.min(92, Math.max(2, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 92)));
            onProgress?.(pct);
          }
        },
        (err) => {
          if (stallTimer !== null) window.clearTimeout(stallTimer);
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
        async () => {
          if (stallTimer !== null) window.clearTimeout(stallTimer);
          signal?.removeEventListener('abort', onAbort);
          try {
            const downloadUrl = await getDownloadURL(uploadTask.snapshot.ref);
            resolve(downloadUrl);
          } catch (err) {
            reject(err);
          }
        }
      );
    });
    uploadedToFirebase = true;
  } catch (storageErr) {
    const { code, message } = extractFirebaseErrorDetails(storageErr);
    if (signal?.aborted || code === 'reel/cancelled' || code === 'storage/canceled') {
      if (code === 'reel/storage-stalled' && !signal?.aborted) {
        // Fall through cleanly to Cloudinary on stall
      } else {
        throw createCodedError('reel/cancelled', 'Reel upload cancelled.');
      }
    }

    try {
      onStatus?.('Switching Reel upload to Cloudinary CDN...');
      await hydrateCloudinaryConfigFromServer().catch(() => null);
      const cldRes = await uploadToCloudinaryUnsigned(file, {
        folder: `temple-cinema/reels/${effectiveUid}`,
        chunkSizeBytes: 5 * 1024 * 1024,
        signal,
        getAuthToken,
        onProgress: (pct) => onProgress?.(Math.min(92, Math.max(5, Math.round(pct * 0.92)))),
        onStatus,
      });
      videoUrl = cldRes.secure_url;
      storagePath = `cloudinary/${cldRes.public_id}`.slice(0, 300);
    } catch (cldErr) {
      const cldDetails = extractFirebaseErrorDetails(cldErr);
      const finalMsg =
        cldDetails.message && cldDetails.message !== message
          ? `${cldDetails.message} (Storage: ${message})`
          : message || cldDetails.message;
      console.error(code, finalMsg);
      throw createCodedError(code, finalMsg);
    }
  }

  if (signal?.aborted) {
    if (uploadedToFirebase) {
      await deleteObject(storageRef).catch(() => {});
    }
    throw createCodedError('reel/cancelled', 'Reel upload cancelled.');
  }

  let uploadedThumbUrl = '';
  if (thumbnailBlob && thumbnailBlob.size > 0) {
    onStatus?.('Uploading cover frame...');
    onProgress?.(94);
    uploadedThumbUrl = await uploadReelThumbnailBestEffort({
      thumbnailBlob,
      uid: effectiveUid,
      reelId,
      signal,
      getAuthToken,
    });
  }
  if (!uploadedThumbUrl && !uploadedToFirebase) {
    uploadedThumbUrl = deriveCloudinaryPosterUrl(videoUrl) || '';
  }

  // Step 4: Validate field lengths strictly matching firestore.rules isValidReel
  const cleanAuthorName = authorName.trim().slice(0, 40) || 'Member';
  const cleanAvatarUrl = authorAvatarUrl.trim().slice(0, 1000);
  const cleanCaption = caption.trim().slice(0, 400);
  const cleanVideoUrl = applyUploaderReelQuality(videoUrl.trim(), videoQuality);
  const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 120) : '';
  const cleanUsername =
    typeof authorUsername === 'string' && authorUsername.trim().length >= 3
      ? authorUsername.trim().toLowerCase().slice(0, 30)
      : '';
  const cleanThumbUrl = uploadedThumbUrl.trim().slice(0, 1000);
  const rawMovieId = movie?.id ? String(movie.id).trim().slice(0, 128) : '';
  const cleanMovieId = /^[a-zA-Z0-9._:-]{1,128}$/.test(rawMovieId) ? rawMovieId : '';
  const cleanMovieTitle =
    cleanMovieId && movie?.title ? String(movie.title).trim().slice(0, 140) : '';
  const cleanMoviePosterUrl =
    cleanMovieId && movie?.posterUrl ? String(movie.posterUrl).trim().slice(0, 1000) : '';

  if (cleanAuthorName.length < 1 || cleanAuthorName.length > 40) {
    const err = createCodedError('reel/invalid-author-name', 'Author name must be 1 to 40 characters.');
    console.error(err.code, err.message);
    if (uploadedToFirebase) await deleteObject(storageRef).catch(() => {});
    throw err;
  }
  if (!cleanVideoUrl || cleanVideoUrl.length > 1200) {
    const err = createCodedError('reel/invalid-video-url', 'Download URL must be 1 to 1200 characters.');
    console.error(err.code, err.message);
    if (uploadedToFirebase) await deleteObject(storageRef).catch(() => {});
    throw err;
  }

  const docPayload: Record<string, unknown> = {
    reelId,
    authorUid: effectiveUid,
    authorName: cleanAuthorName,
    ...(cleanUsername ? { authorUsername: cleanUsername } : {}),
    authorAvatarUrl: cleanAvatarUrl,
    videoUrl: cleanVideoUrl,
    storagePath,
    caption: cleanCaption,
    ...(cleanTitle ? { title: cleanTitle } : {}),
    ...(cleanThumbUrl ? { thumbnailUrl: cleanThumbUrl } : {}),
    ...(cleanMovieId ? { movieId: cleanMovieId } : {}),
    ...(cleanMovieTitle ? { movieTitle: cleanMovieTitle } : {}),
    ...(cleanMoviePosterUrl ? { moviePosterUrl: cleanMoviePosterUrl } : {}),
    durationSec: Number(validatedDuration),
    fileSizeBytes: Number(file.size),
    likesCount: 0,
    commentsCount: 0,
    viewsCount: 0,
    sharesCount: 0,
    isAiGenerated: Boolean(isAiGenerated),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  onStatus?.('Publishing reel to feed...');
  onProgress?.(98);

  try {
    const profileRef = doc(db, 'profiles', effectiveUid);
    const profileSnap = await getDoc(profileRef);
    if (!profileSnap.exists()) {
      await ensureMemberProfileWithUsername({
        uid: effectiveUid,
        displayName: cleanAuthorName,
        avatarUrl: cleanAvatarUrl,
        preferredUsername: authorUsername,
      });
      const verifiedSnap = await getDoc(profileRef);
      if (!verifiedSnap.exists()) {
        throw createCodedError(
          'profile/not-found',
          'Could not create your member profile before publishing reel.'
        );
      }
    }

    const batch = writeBatch(db);
    batch.set(reelRef, docPayload);
    batch.update(profileRef, {
      reelsCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    onProgress?.(100);
  } catch (err) {
    const { code, message } = extractFirebaseErrorDetails(err);
    console.error(code, message);
    if (uploadedToFirebase) {
      try {
        await deleteObject(storageRef);
      } catch (cleanupErr) {
        const cleanupDetails = extractFirebaseErrorDetails(cleanupErr);
        console.error(cleanupDetails.code, cleanupDetails.message);
      }
    }
    throw createCodedError(code, message);
  }

  return {
    reelId,
    authorUid: effectiveUid,
    authorName: cleanAuthorName,
    ...(cleanUsername ? { authorUsername: cleanUsername } : {}),
    authorAvatarUrl: cleanAvatarUrl,
    videoUrl: cleanVideoUrl,
    storagePath,
    caption: cleanCaption,
    ...(cleanTitle ? { title: cleanTitle } : {}),
    ...(cleanThumbUrl ? { thumbnailUrl: cleanThumbUrl } : {}),
    ...(cleanMovieId ? { movieId: cleanMovieId } : {}),
    ...(cleanMovieTitle ? { movieTitle: cleanMovieTitle } : {}),
    ...(cleanMoviePosterUrl ? { moviePosterUrl: cleanMoviePosterUrl } : {}),
    durationSec: Number(validatedDuration),
    fileSizeBytes: Number(file.size),
    likesCount: 0,
    commentsCount: 0,
    viewsCount: 0,
    sharesCount: 0,
    isAd: false,
    isAiGenerated: Boolean(isAiGenerated),
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
  };
}

export function subscribeReelsFeed(
  onData: (reels: ReelPost[]) => void,
  onError: (err: Error & { code: string }) => void
): () => void {
  const q = query(collection(db, 'reels'), orderBy('createdAt', 'desc'), limit(20));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => mapReelPost(d.id, d.data() as Record<string, unknown>));
      onData(items);
    },
    (err) => {
      const { code, message } = extractFirebaseErrorDetails(err);
      console.error(code, message);
      onError(createCodedError(code, message));
    }
  );
}

export function subscribeUserReels(
  uid: string,
  onData: (reels: ReelPost[]) => void,
  onError: (err: Error & { code: string }) => void
): () => void {
  if (!uid) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'reels'),
    where('authorUid', '==', uid),
    orderBy('createdAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => mapReelPost(d.id, d.data() as Record<string, unknown>));
      onData(items);
    },
    (err) => {
      const { code, message } = extractFirebaseErrorDetails(err);
      console.error(code, message);
      onError(createCodedError(code, message));
    }
  );
}

export async function fetchReelsPage(params: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<{
  reels: ReelPost[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const { pageSize = REELS_PAGE_SIZE, cursor = null } = params;
  try {
    const q = cursor
      ? query(
          collection(db, 'reels'),
          orderBy('createdAt', 'desc'),
          startAfter(cursor),
          limit(pageSize)
        )
      : query(collection(db, 'reels'), orderBy('createdAt', 'desc'), limit(pageSize));
    const snap = await getDocs(q);
    const reels = snap.docs.map((d) => mapReelPost(d.id, d.data() as Record<string, unknown>));
    const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return {
      reels,
      lastDoc,
      hasMore: snap.docs.length === pageSize,
    };
  } catch (err) {
    const { code, message } = extractFirebaseErrorDetails(err);
    console.error(code, message);
    throw createCodedError(code, message);
  }
}

export async function fetchReelById(reelId: string): Promise<ReelPost | null> {
  try {
    const snap = await getDoc(doc(db, 'reels', reelId));
    if (!snap.exists()) return null;
    return mapReelPost(snap.id, snap.data() as Record<string, unknown>);
  } catch (err) {
    const { code, message } = extractFirebaseErrorDetails(err);
    console.error(code, message);
    throw createCodedError(code, message);
  }
}

export async function fetchUserReels(uid: string): Promise<ReelPost[]> {
  if (!uid) return [];
  try {
    await waitForAuthReady();
    const snap = await getDocs(
      query(collection(db, 'reels'), where('authorUid', '==', uid), orderBy('createdAt', 'desc'))
    );
    return snap.docs.map((d) => mapReelPost(d.id, d.data() as Record<string, unknown>));
  } catch (err) {
    const { code, message } = extractFirebaseErrorDetails(err);
    console.error(code, message);
    throw createCodedError(code, message);
  }
}

export async function deleteOwnReel(reel: ReelPost): Promise<void> {
  const path = `reels/${reel.reelId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'reels', reel.reelId));
    batch.update(doc(db, 'profiles', reel.authorUid), {
      reelsCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    if (reel.storagePath && !reel.storagePath.startsWith('cloudinary/')) {
      await deleteObject(ref(storage, reel.storagePath)).catch(() => {});
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ============================================================================
// PHASE 3: ENGAGEMENT (LIKE, COMMENT, SHARE, VIEW) & SAFETY (BLOCK, REPORT)
// ============================================================================

export async function fetchLikedReelIds(uid: string): Promise<Set<string>> {
  const path = 'reelLikes';
  try {
    const q = query(collection(db, 'reelLikes'), where('userId', '==', uid));
    const snap = await getDocs(q);
    const liked = new Set<string>();
    for (const d of snap.docs) {
      const data = d.data() as { reelId?: unknown };
      if (typeof data.reelId === 'string') liked.add(data.reelId);
    }
    return liked;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function toggleReelLike(params: {
  reel: ReelPost;
  actorUid: string;
  actorName: string;
  actorAvatarUrl: string;
}): Promise<boolean> {
  const { reel, actorUid, actorName, actorAvatarUrl } = params;
  const likeId = `${reel.reelId}__${actorUid}`;
  const likeRef = doc(db, 'reelLikes', likeId);
  const reelRef = doc(db, 'reels', reel.reelId);

  try {
    const snap = await getDoc(likeRef);
    const batch = writeBatch(db);
    if (snap.exists()) {
      batch.delete(likeRef);
      batch.update(reelRef, {
        likesCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      return false;
    }

    batch.set(likeRef, {
      likeId,
      reelId: reel.reelId,
      userId: actorUid,
      createdAt: serverTimestamp(),
    });
    batch.update(reelRef, {
      likesCount: increment(1),
      updatedAt: serverTimestamp(),
    });

    if (reel.authorUid !== actorUid) {
      const notifId = makeId('notif');
      batch.set(doc(db, 'users', reel.authorUid, 'notifications', notifId), {
        notificationId: notifId,
        recipientUid: reel.authorUid,
        actorUid,
        actorName: actorName.slice(0, 40) || 'Member',
        actorAvatarUrl: actorAvatarUrl.slice(0, 1000),
        type: 'like' as NotificationType,
        targetId: reel.reelId,
        previewText: reel.caption ? `liked your reel: "${reel.caption.slice(0, 90)}"` : 'liked your reel',
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `reelLikes/${likeId}`);
  }
}

export async function fetchSavedReelIds(uid: string): Promise<Set<string>> {
  const path = `users/${uid}/savedReels`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'savedReels'));
    const saved = new Set<string>();
    for (const d of snap.docs) {
      saved.add(d.id);
    }
    return saved;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchSavedReels(uid: string): Promise<SavedReelItem[]> {
  const path = `users/${uid}/savedReels`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'savedReels'), orderBy('savedAt', 'desc'), limit(60))
    );
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          reelId: typeof data.reelId === 'string' ? data.reelId : d.id,
          userId: typeof data.userId === 'string' ? data.userId : uid,
          authorUid: String(data.authorUid || ''),
          authorName: String(data.authorName || 'Member').slice(0, 40),
          authorUsername: typeof data.authorUsername === 'string' ? data.authorUsername.slice(0, 30) : '',
          authorAvatarUrl: typeof data.authorAvatarUrl === 'string' ? data.authorAvatarUrl.slice(0, 1000) : '',
          videoUrl: String(data.videoUrl || ''),
          caption: typeof data.caption === 'string' ? data.caption.slice(0, 400) : '',
          movieId: typeof data.movieId === 'string' ? data.movieId : '',
          movieTitle: typeof data.movieTitle === 'string' ? data.movieTitle : '',
          durationSec: Math.max(0, Number(data.durationSec) || 0),
          viewsCount: Math.max(0, Number(data.viewsCount) || 0),
          savedAtMs: toMs(data.savedAt),
        };
      })
      .filter((item) => Boolean(item.videoUrl && item.reelId));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function toggleSaveReel(params: {
  userId: string;
  reel: Pick<
    ReelPost,
    | 'reelId'
    | 'authorUid'
    | 'authorName'
    | 'authorUsername'
    | 'authorAvatarUrl'
    | 'videoUrl'
    | 'caption'
    | 'movieId'
    | 'movieTitle'
    | 'durationSec'
    | 'viewsCount'
  >;
}): Promise<boolean> {
  const { userId, reel } = params;
  const path = `users/${userId}/savedReels/${reel.reelId}`;
  const saveRef = doc(db, 'users', userId, 'savedReels', reel.reelId);
  try {
    const existing = await getDoc(saveRef);
    if (existing.exists()) {
      await deleteDoc(saveRef);
      return false;
    }

    await setDoc(saveRef, {
      reelId: reel.reelId.slice(0, 128),
      userId: userId.slice(0, 128),
      authorUid: reel.authorUid.slice(0, 128),
      authorName: (reel.authorName || 'Member').trim().slice(0, 40) || 'Member',
      authorUsername: (reel.authorUsername || '').trim().slice(0, 30),
      authorAvatarUrl: (reel.authorAvatarUrl || '').slice(0, 1000),
      videoUrl: reel.videoUrl.slice(0, 1200),
      caption: (reel.caption || '').slice(0, 400),
      movieId: (reel.movieId || '').slice(0, 128),
      movieTitle: (reel.movieTitle || '').slice(0, 140),
      durationSec: Math.max(0, Math.min(35, Number(reel.durationSec) || 0)),
      viewsCount: Math.max(0, Math.min(1000000000, Math.floor(Number(reel.viewsCount) || 0))),
      savedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function savedReelToReelPost(saved: SavedReelItem): ReelPost {
  return {
    reelId: saved.reelId,
    authorUid: saved.authorUid,
    authorName: saved.authorName,
    authorUsername: saved.authorUsername || undefined,
    authorAvatarUrl: saved.authorAvatarUrl,
    videoUrl: saved.videoUrl,
    storagePath: '',
    caption: saved.caption,
    movieId: saved.movieId || undefined,
    movieTitle: saved.movieTitle || undefined,
    durationSec: saved.durationSec,
    fileSizeBytes: 0,
    likesCount: 0,
    commentsCount: 0,
    viewsCount: saved.viewsCount,
    sharesCount: 0,
    createdAtMs: saved.savedAtMs,
    updatedAtMs: saved.savedAtMs,
  };
}

export function subscribeReelComments(
  reelId: string,
  onChange: (comments: ReelComment[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = `reels/${reelId}/comments`;
  const q = query(collection(db, 'reels', reelId, 'comments'), orderBy('createdAt', 'asc'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const items: ReelComment[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const deleted = data.deleted === true;
        return {
          commentId: typeof data.commentId === 'string' ? data.commentId : d.id,
          reelId: typeof data.reelId === 'string' ? data.reelId : reelId,
          authorUid: String(data.authorUid || ''),
          authorName: String(data.authorName || 'Member'),
          authorUsername:
            typeof data.authorUsername === 'string' && data.authorUsername.trim()
              ? data.authorUsername.trim().slice(0, 30)
              : undefined,
          authorAvatarUrl: typeof data.authorAvatarUrl === 'string' ? data.authorAvatarUrl : '',
          parentId: typeof data.parentId === 'string' && data.parentId ? data.parentId : undefined,
          text: deleted ? '[Comment deleted]' : String(data.text || ''),
          deleted,
          deletedAtMs: data.deletedAt ? toMs(data.deletedAt) : undefined,
          createdAtMs: toMs(data.createdAt),
        };
      });
      const currentUid = auth.currentUser?.uid || '';
      const fromOtherUsers = currentUid
        ? items.filter((c) => c.authorUid !== currentUid).length
        : items.length;
      console.info(
        `[ReelComments listener] path=${path} total=${items.length} fromOtherUsers=${fromOtherUsers}`
      );
      onChange(items);
    },
    (err) => {
      console.error(`[ReelComments listener] Error on ${path}:`, err);
      onError?.(err);
    }
  );
}

export async function addReelComment(params: {
  reel: ReelPost;
  actorUid: string;
  actorName: string;
  actorUsername?: string;
  actorAvatarUrl: string;
  text: string;
  parentId?: string;
}): Promise<string | void> {
  const { reel, actorUid, actorName, actorUsername, actorAvatarUrl, text, parentId } = params;
  const cleanText = text.trim().slice(0, 400);
  if (!cleanText) return;

  const commentId = makeId('cmt');
  const path = `reels/${reel.reelId}/comments/${commentId}`;
  const isCatalogReel = Boolean(reel.isCatalogReel || reel.reelId.startsWith('promo_'));
  try {
    const batch = writeBatch(db);
    const commentPayload: Record<string, unknown> = {
      commentId,
      reelId: reel.reelId,
      authorUid: actorUid,
      authorName: actorName.slice(0, 40) || 'Member',
      authorAvatarUrl: actorAvatarUrl.slice(0, 1000),
      text: cleanText,
      createdAt: serverTimestamp(),
    };
    if (actorUsername && actorUsername.trim().length >= 3) {
      commentPayload.authorUsername = actorUsername.trim().slice(0, 30);
    }
    if (parentId && parentId.trim()) {
      commentPayload.parentId = parentId.trim().slice(0, 128);
    }
    batch.set(doc(db, 'reels', reel.reelId, 'comments', commentId), commentPayload);

    if (!isCatalogReel) {
      batch.update(doc(db, 'reels', reel.reelId), {
        commentsCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }

    if (!isCatalogReel && reel.authorUid !== actorUid) {
      const notifId = makeId('notif');
      batch.set(doc(db, 'users', reel.authorUid, 'notifications', notifId), {
        notificationId: notifId,
        recipientUid: reel.authorUid,
        actorUid,
        actorName: actorName.slice(0, 40) || 'Member',
        actorAvatarUrl: actorAvatarUrl.slice(0, 1000),
        type: 'comment' as NotificationType,
        targetId: reel.reelId,
        previewText: `commented: "${cleanText.slice(0, 110)}"`,
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();

    void createMentionNotifications({
      text: cleanText,
      actorUid,
      actorName,
      actorAvatarUrl,
      targetId: reel.reelId,
      contextLabel: 'mentioned you in a reel comment',
    });

    return commentId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function softDeleteReelComment(reelId: string, commentId: string): Promise<void> {
  const path = `reels/${reelId}/comments/${commentId}`;
  try {
    await updateDoc(doc(db, 'reels', reelId, 'comments', commentId), {
      deleted: true,
      deletedAt: serverTimestamp(),
      text: '[Comment deleted]',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteReelComment(reelId: string, commentId: string): Promise<void> {
  return softDeleteReelComment(reelId, commentId);
}

export async function incrementReelViewCount(reelId: string): Promise<void> {
  const path = `reels/${reelId}`;
  try {
    await updateDoc(doc(db, 'reels', reelId), {
      viewsCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Best-effort counter update — avoid interrupting video playback
  }
}

export async function incrementReelShareCount(reelId: string): Promise<void> {
  const path = `reels/${reelId}`;
  try {
    await updateDoc(doc(db, 'reels', reelId), {
      sharesCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeMyBlocks(
  myUid: string,
  onChange: (blockedUids: Set<string>) => void
): () => void {
  const path = 'blocks';
  const q = query(collection(db, 'blocks'), where('blockerUid', '==', myUid));
  return onSnapshot(
    q,
    (snap) => {
      const next = new Set<string>();
      for (const d of snap.docs) {
        const data = d.data() as { blockedUid?: unknown };
        if (typeof data.blockedUid === 'string') next.add(data.blockedUid);
      }
      onChange(next);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function blockUser(blockerUid: string, blockedUid: string): Promise<void> {
  if (!blockerUid || !blockedUid || blockerUid === blockedUid) return;
  const blockId = `${blockerUid}__${blockedUid}`;
  const path = `blocks/${blockId}`;
  try {
    await setDoc(doc(db, 'blocks', blockId), {
      blockId,
      blockerUid,
      blockedUid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function unblockUser(blockerUid: string, blockedUid: string): Promise<void> {
  const blockId = `${blockerUid}__${blockedUid}`;
  const path = `blocks/${blockId}`;
  try {
    await deleteDoc(doc(db, 'blocks', blockId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function submitSafetyReport(params: {
  reporterUid: string;
  targetType: 'reel' | 'user' | 'comment' | 'message';
  targetId: string;
  targetAuthorUid: string;
  reason: string;
  details?: string;
}): Promise<void> {
  const reportId = makeId('rep');
  const path = `reports/${reportId}`;
  try {
    await setDoc(doc(db, 'reports', reportId), {
      reportId,
      reporterUid: params.reporterUid,
      targetType: params.targetType,
      targetId: params.targetId.slice(0, 256),
      targetAuthorUid: params.targetAuthorUid.slice(0, 128),
      reason: params.reason.trim().slice(0, 120) || 'Inappropriate content',
      details: (params.details || '').trim().slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// ============================================================================
// PHASE 4: 1:1 PRIVATE CHAT
// ============================================================================

export function buildPrivateChatId(uid1: string, uid2: string): {
  chatId: string;
  participantA: string;
  participantB: string;
} {
  const [participantA, participantB] = [uid1, uid2].sort();
  return {
    chatId: `${participantA}__${participantB}`,
    participantA,
    participantB,
  };
}

export function subscribeMyChats(
  myUid: string,
  onChange: (threads: PrivateChatThread[]) => void
): () => void {
  const path = 'chats';
  const q = query(collection(db, 'chats'), where('participants', 'array-contains', myUid));
  return onSnapshot(
    q,
    (snap) => {
      const threads = snap.docs
        .map((d) => mapChatThread(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs);
      onChange(threads);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeChatMessages(
  chatId: string,
  myUid: string,
  onChange: (messages: PrivateChatMessage[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!chatId || !myUid) {
    onChange([]);
    return () => {};
  }

  const directMap = new Map<string, PrivateChatMessage>();
  const legacyMap = new Map<string, PrivateChatMessage>();
  let directReady = false;
  let legacyReady = false;

  const emitMerged = () => {
    const combined = new Map<string, PrivateChatMessage>(legacyMap);
    for (const [id, msg] of directMap.entries()) {
      combined.set(id, msg);
    }
    const list = Array.from(combined.values()).sort((a, b) => a.createdAtMs - b.createdAtMs);
    onChange(list);
  };

  let unsubDirect: (() => void) | null = null;
  let unsubFallback: (() => void) | null = null;

  const attachFallbackDirectQuery = () => {
    const qFallback = query(
      collection(db, 'messages'),
      where('participants', 'array-contains', myUid),
      limit(250)
    );
    unsubFallback = onSnapshot(
      qFallback,
      (snap) => {
        directMap.clear();
        for (const d of snap.docs) {
          const mapped = mapChatMessage(d.id, d.data() as Record<string, unknown>);
          if (mapped.chatId === chatId) {
            directMap.set(mapped.messageId, mapped);
          }
        }
        directReady = true;
        emitMerged();
      },
      (err) => {
        console.error('[PrivateChat listener] Fallback direct query error:', err);
        if (!legacyReady) onError?.(err);
      }
    );
  };

  const receiverMap = new Map<string, PrivateChatMessage>();
  const qReceiver = query(
    collection(db, 'messages'),
    where('receiverId', '==', myUid),
    orderBy('createdAt', 'asc'),
    limit(200)
  );
  const unsubReceiver = onSnapshot(
    qReceiver,
    (snap) => {
      receiverMap.clear();
      for (const d of snap.docs) {
        const mapped = mapChatMessage(d.id, d.data() as Record<string, unknown>);
        if (mapped.chatId === chatId) {
          receiverMap.set(mapped.messageId, mapped);
          directMap.set(mapped.messageId, mapped);
        }
      }
      directReady = true;
      emitMerged();
    },
    (err) => {
      console.warn('[PrivateChat listener] Receiver query warning:', err);
    }
  );

  const qDirect = query(
    collection(db, 'messages'),
    where('participants', 'array-contains', myUid),
    where('chatId', '==', chatId),
    orderBy('createdAt', 'asc'),
    limit(200)
  );

  unsubDirect = onSnapshot(
    qDirect,
    (snap) => {
      directMap.clear();
      for (const [id, msg] of receiverMap.entries()) {
        directMap.set(id, msg);
      }
      for (const d of snap.docs) {
        const mapped = mapChatMessage(d.id, d.data() as Record<string, unknown>);
        directMap.set(mapped.messageId, mapped);
      }
      directReady = true;
      emitMerged();
    },
    (err) => {
      console.warn('[PrivateChat listener] Primary messages query fallback triggered:', err);
      unsubDirect?.();
      unsubDirect = null;
      attachFallbackDirectQuery();
    }
  );

  const legacyPath = `chats/${chatId}/messages`;
  const qLegacy = query(
    collection(db, 'chats', chatId, 'messages'),
    orderBy('createdAt', 'asc'),
    limit(200)
  );
  const unsubLegacy = onSnapshot(
    qLegacy,
    (snap) => {
      legacyMap.clear();
      for (const d of snap.docs) {
        const mapped = mapChatMessage(d.id, d.data() as Record<string, unknown>);
        legacyMap.set(mapped.messageId, mapped);
      }
      legacyReady = true;
      emitMerged();
    },
    (err) => {
      console.warn(`[PrivateChat listener] Legacy subcollection warning on ${legacyPath}:`, err);
      if (!directReady) onError?.(err);
    }
  );

  return () => {
    unsubReceiver();
    unsubDirect?.();
    unsubFallback?.();
    unsubLegacy();
  };
}

export async function markChatAsRead(chatId: string, myUid: string): Promise<void> {
  const path = `chats/${chatId}`;
  try {
    const chatRef = doc(db, 'chats', chatId);
    const snap = await getDoc(chatRef);
    if (!snap.exists()) return;
    const data = snap.data() as { unreadCounts?: Record<string, number> };
    const current = Number(data.unreadCounts?.[myUid]) || 0;
    if (current === 0) return;
    await updateDoc(chatRef, {
      [`unreadCounts.${myUid}`]: 0,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function sendPrivateMessage(params: {
  sender: { uid: string; displayName: string; username?: string; avatarUrl?: string };
  recipient: { uid: string; displayName: string; avatarUrl?: string };
  text: string;
  messageType?: 'text' | 'reel' | 'movie';
  sharedReel?: SharedReelCard;
  sharedMovie?: SharedMovieCard;
}): Promise<string> {
  const { sender, recipient, text, messageType = 'text', sharedReel, sharedMovie } = params;
  await waitForAuthReady();
  const currentUser = auth.currentUser;
  const senderUid = currentUser?.uid || sender.uid;
  if (!currentUser || !senderUid) {
    throw new Error('Please log in to send messages.');
  }
  await getFreshIdToken(false).catch(() => null);

  const { chatId, participantA, participantB } = buildPrivateChatId(senderUid, recipient.uid);
  const cleanText = text.trim().slice(0, 1000);
  const previewText =
    cleanText ||
    (messageType === 'reel'
      ? `Shared a reel${sharedReel?.caption ? `: ${sharedReel.caption}` : ''}`
      : messageType === 'movie'
        ? `Shared movie: ${sharedMovie?.title || 'Movie'}`
        : '');

  const chatRef = doc(db, 'chats', chatId);
  const messageId = makeId('pmsg');
  const directMessageRef = doc(db, 'messages', messageId);

  try {
    const chatSnap = await getDoc(chatRef);
    const batch = writeBatch(db);

    const participantNames = {
      [senderUid]: sender.displayName.slice(0, 40) || 'Member',
      [recipient.uid]: recipient.displayName.slice(0, 40) || 'Member',
    };
    const participantAvatars = {
      [senderUid]: (sender.avatarUrl || '').slice(0, 1000),
      [recipient.uid]: (recipient.avatarUrl || '').slice(0, 1000),
    };

    if (!chatSnap.exists()) {
      batch.set(chatRef, {
        chatId,
        participantA,
        participantB,
        participants: [participantA, participantB],
        participantNames,
        participantAvatars,
        lastMessageText: previewText.slice(0, 300),
        lastMessageType: messageType,
        lastSenderUid: senderUid,
        lastMessageAt: serverTimestamp(),
        unreadCounts: {
          [senderUid]: 0,
          [recipient.uid]: 1,
        },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = chatSnap.data() as { unreadCounts?: Record<string, number> };
      const prevRecipientUnread = Number(existingData.unreadCounts?.[recipient.uid]) || 0;
      batch.update(chatRef, {
        participantNames,
        participantAvatars,
        lastMessageText: previewText.slice(0, 300),
        lastMessageType: messageType,
        lastSenderUid: senderUid,
        lastMessageAt: serverTimestamp(),
        unreadCounts: {
          [senderUid]: 0,
          [recipient.uid]: prevRecipientUnread + 1,
        },
        updatedAt: serverTimestamp(),
      });
    }

    const directMsgPayload: Record<string, unknown> = {
      messageId,
      id: messageId,
      chatId,
      participantA,
      participantB,
      participants: [participantA, participantB],
      senderId: senderUid,
      receiverId: recipient.uid,
      senderUid,
      senderName: sender.displayName.slice(0, 40) || 'Member',
      senderAvatar: (sender.avatarUrl || '').slice(0, 1000),
      text: cleanText,
      messageType,
      reactions: {},
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (sender.username && sender.username.trim().length >= 3) {
      directMsgPayload.senderUsername = sender.username.trim().slice(0, 30);
    }
    if (sharedReel) directMsgPayload.sharedReel = sharedReel;
    if (sharedMovie) directMsgPayload.sharedMovie = sharedMovie;

    batch.set(directMessageRef, directMsgPayload);

    if (recipient.uid !== senderUid) {
      const notifId = makeId('notif');
      batch.set(doc(db, 'users', recipient.uid, 'notifications', notifId), {
        notificationId: notifId,
        recipientUid: recipient.uid,
        actorUid: senderUid,
        actorName: sender.displayName.slice(0, 40) || 'Member',
        actorAvatarUrl: (sender.avatarUrl || '').slice(0, 1000),
        type: 'message' as NotificationType,
        targetId: chatId,
        previewText: previewText.slice(0, 180),
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();

    if (messageType === 'text' && cleanText) {
      void createMentionNotifications({
        text: cleanText,
        actorUid: senderUid,
        actorName: sender.displayName,
        actorAvatarUrl: sender.avatarUrl,
        targetId: chatId,
        contextLabel: 'mentioned you in chat',
      });
    }

    return chatId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `messages/${messageId}`);
  }
}

export async function softDeletePrivateChatMessage(
  chatId: string,
  messageId: string
): Promise<void> {
  const directPath = `messages/${messageId}`;
  const patch = {
    deleted: true,
    deletedAt: serverTimestamp(),
    text: '[Message deleted]',
    updatedAt: serverTimestamp(),
  };
  try {
    const directSnap = await getDoc(doc(db, 'messages', messageId)).catch(() => null);
    if (directSnap?.exists()) {
      await updateDoc(doc(db, 'messages', messageId), patch);
      return;
    }
    await updateDoc(doc(db, 'chats', chatId, 'messages', messageId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, directPath);
  }
}

export async function togglePrivateMessageReaction(params: {
  chatId: string;
  message: PrivateChatMessage;
  myUid: string;
  emoji: string;
}): Promise<void> {
  const { chatId, message, myUid, emoji } = params;
  const cleanEmoji = emoji.trim();
  if (!cleanEmoji) return;

  const nextReactions: Record<string, string[]> = { ...message.reactions };
  const current = Array.isArray(nextReactions[cleanEmoji]) ? nextReactions[cleanEmoji] : [];
  if (current.includes(myUid)) {
    const filtered = current.filter((u) => u !== myUid);
    if (filtered.length > 0) {
      nextReactions[cleanEmoji] = filtered;
    } else {
      delete nextReactions[cleanEmoji];
    }
  } else {
    if (Object.keys(nextReactions).length >= 16 && !(cleanEmoji in nextReactions)) {
      return;
    }
    nextReactions[cleanEmoji] = [...current, myUid];
  }

  const path = `messages/${message.messageId}`;
  try {
    const directSnap = await getDoc(doc(db, 'messages', message.messageId)).catch(() => null);
    if (directSnap?.exists()) {
      await updateDoc(doc(db, 'messages', message.messageId), {
        reactions: nextReactions,
        updatedAt: serverTimestamp(),
      });
      return;
    }
    await updateDoc(doc(db, 'chats', chatId, 'messages', message.messageId), {
      reactions: nextReactions,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ============================================================================
// PHASE 5: IN-APP NOTIFICATIONS
// ============================================================================

export function subscribeNotifications(
  uid: string,
  onChange: (items: UserNotificationItem[]) => void
): () => void {
  const path = `users/${uid}/notifications`;
  const q = query(
    collection(db, 'users', uid, 'notifications'),
    orderBy('createdAt', 'desc'),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: UserNotificationItem[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          notificationId: typeof data.notificationId === 'string' ? data.notificationId : d.id,
          recipientUid: String(data.recipientUid || uid),
          actorUid: String(data.actorUid || ''),
          actorName: String(data.actorName || 'Member'),
          actorAvatarUrl: typeof data.actorAvatarUrl === 'string' ? data.actorAvatarUrl : '',
          type:
            data.type === 'follow' ||
            data.type === 'like' ||
            data.type === 'comment' ||
            data.type === 'message' ||
            data.type === 'mention' ||
            data.type === 'submission_new' ||
            data.type === 'submission_approved' ||
            data.type === 'submission_rejected'
              ? data.type
              : 'follow',
          targetId: typeof data.targetId === 'string' ? data.targetId : undefined,
          previewText: typeof data.previewText === 'string' ? data.previewText : '',
          read: Boolean(data.read),
          createdAtMs: toMs(data.createdAt),
        };
      });
      onChange(list);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function markNotificationRead(uid: string, notificationId: string): Promise<void> {
  const path = `users/${uid}/notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'notifications', notificationId), {
      read: true,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markAllNotificationsRead(
  uid: string,
  items: UserNotificationItem[]
): Promise<void> {
  const unread = items.filter((n) => !n.read);
  if (unread.length === 0) return;
  const path = `users/${uid}/notifications`;
  try {
    const batch = writeBatch(db);
    for (const item of unread.slice(0, 40)) {
      batch.update(doc(db, 'users', uid, 'notifications', item.notificationId), {
        read: true,
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
