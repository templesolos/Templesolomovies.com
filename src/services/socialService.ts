import {
  collection,
  deleteDoc,
  doc,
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
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  deleteObject,
  ref,
} from 'firebase/storage';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  storage,
} from '../lib/firebase';
import { uploadToCloudinaryUnsigned } from './cloudinary';
import { deriveCloudinaryPosterUrl } from '../utils/reelMedia';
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

export const MAX_REEL_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_REEL_DURATION_SEC = 30;
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB
export const REELS_PAGE_SIZE = 10;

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
  return {
    reelId: typeof d.reelId === 'string' ? d.reelId : id,
    authorUid: String(d.authorUid || ''),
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
  return {
    messageId: typeof d.messageId === 'string' ? d.messageId : id,
    chatId: String(d.chatId || ''),
    participantA: String(d.participantA || ''),
    participantB: String(d.participantB || ''),
    participants: Array.isArray(d.participants) ? d.participants.map(String) : [],
    senderUid: String(d.senderUid || ''),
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

export async function searchMembersExactFirst(
  queryText: string,
  maxResults = 25
): Promise<MemberProfile[]> {
  const raw = queryText.trim();
  const handle = normalizeUsername(raw);
  const profiles = await listMemberProfiles(100);
  if (!raw) return profiles.slice(0, maxResults);

  const lower = raw.toLowerCase();
  let exactMatch: MemberProfile | null = null;
  if (handle.length >= 3) {
    const resolved = await resolveProfileByHandleClient(handle);
    exactMatch = resolved.profile;
  }

  const scored = new Map<string, { profile: MemberProfile; score: number }>();
  if (exactMatch) {
    scored.set(exactMatch.uid, { profile: exactMatch, score: 100 });
  }
  for (const p of profiles) {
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
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPG, PNG, or WebP).');
  }
  if (file.size > MAX_AVATAR_BYTES) {
    throw new Error('Avatar image must be 5 MB or smaller.');
  }
  const cldResult = await uploadToCloudinaryUnsigned(file, {
    folder: `temple-cinema/avatars/${uid}`,
    onProgress,
  });
  return cldResult.secure_url;
}

export async function isFollowingUser(myUid: string, targetUid: string): Promise<boolean> {
  if (!myUid || !targetUid || myUid === targetUid) return false;
  const followId = `${myUid}__${targetUid}`;
  const path = `follows/${followId}`;
  try {
    const snap = await getDoc(doc(db, 'follows', followId));
    return snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function fetchFollowingUids(myUid: string): Promise<Set<string>> {
  if (!myUid) return new Set();
  try {
    const q = query(collection(db, 'follows'), where('followerUid', '==', myUid), limit(200));
    const snap = await getDocs(q);
    const next = new Set<string>();
    for (const d of snap.docs) {
      const data = d.data() as { targetUid?: unknown };
      if (typeof data.targetUid === 'string') next.add(data.targetUid);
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
  if (!actorUid || !targetUid || actorUid === targetUid) return currentlyFollowing;

  const followId = `${actorUid}__${targetUid}`;
  const followRef = doc(db, 'follows', followId);
  const actorProfileRef = doc(db, 'profiles', actorUid);
  const targetProfileRef = doc(db, 'profiles', targetUid);

  try {
    const [targetSnap, followSnap] = await Promise.all([
      getDoc(targetProfileRef),
      getDoc(followRef),
    ]);
    const alreadyFollowing = followSnap.exists();
    const batch = writeBatch(db);

    if (alreadyFollowing) {
      batch.delete(followRef);
      batch.update(actorProfileRef, {
        followingCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
      if (targetSnap.exists()) {
        batch.update(targetProfileRef, {
          followersCount: increment(-1),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return false;
    }

    batch.set(followRef, {
      followId,
      followerUid: actorUid,
      targetUid,
      createdAt: serverTimestamp(),
    });
    batch.update(actorProfileRef, {
      followingCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    if (targetSnap.exists()) {
      batch.update(targetProfileRef, {
        followersCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }

    const notifId = makeId('notif');
    batch.set(doc(db, 'users', targetUid, 'notifications', notifId), {
      notificationId: notifId,
      recipientUid: targetUid,
      actorUid,
      actorName: actorName.slice(0, 40) || 'Member',
      actorAvatarUrl: actorAvatarUrl.slice(0, 1000),
      type: 'follow' as NotificationType,
      targetId: actorUid,
      previewText: 'started following you',
      read: false,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `follows/${followId}`);
  }
}

// ============================================================================
// PHASE 2: REELS UPLOAD & VERTICAL FEED (CURSOR PAGINATION: 10 AT A TIME)
// ============================================================================

export async function validateMp4ReelFile(file: File): Promise<{ durationSec: number }> {
  const mime = (file.type || '').toLowerCase();
  const isSupportedVideo =
    mime === 'video/mp4' ||
    mime === 'video/webm' ||
    mime === 'video/quicktime' ||
    mime === 'video/x-m4v' ||
    /\.(mp4|webm|mov|m4v)$/i.test(file.name || '');
  if (!isSupportedVideo) {
    throw new Error('Please choose an MP4, MOV, M4V, or WEBM video for Reels.');
  }
  if (file.size <= 0) {
    throw new Error('Selected video file is empty.');
  }
  if (file.size > MAX_REEL_BYTES) {
    throw new Error('Reel video must be 20 MB or smaller.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const durationSec = await new Promise<number>((resolve, reject) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      const cleanup = () => {
        video.onloadedmetadata = null;
        video.onerror = null;
      };
      video.onloadedmetadata = () => {
        const d = Number(video.duration);
        cleanup();
        if (!Number.isFinite(d) || d <= 0) {
          reject(new Error('Could not read video duration.'));
          return;
        }
        resolve(d);
      };
      video.onerror = () => {
        cleanup();
        reject(new Error('Unable to read video metadata. Try another MP4/WEBM/MOV file.'));
      };
      video.src = objectUrl;
    });

    if (durationSec > MAX_REEL_DURATION_SEC + 0.5) {
      throw new Error(
        `Reel is ${Math.ceil(durationSec)}s long. Maximum allowed duration is ${MAX_REEL_DURATION_SEC} seconds.`
      );
    }
    return { durationSec: Math.min(30.5, Number(durationSec.toFixed(2))) };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadReelVideo(params: {
  file: File;
  title?: string;
  caption: string;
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
}): Promise<ReelPost> {
  const {
    file,
    title,
    caption,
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
  } = params;

  const reelId = makeId('reel');

  onStatus?.(
    file.size > 5 * 1024 * 1024
      ? 'Uploading Reel via Cloudinary chunked transfer...'
      : 'Uploading Reel video to Cloudinary...'
  );

  const cldResult = await uploadToCloudinaryUnsigned(file, {
    folder: 'temple-cinema/reels',
    chunkSizeBytes: 5 * 1024 * 1024,
    signal,
    onProgress,
    onStatus,
    getAuthToken,
  });

  // Normalize MOV/non-MP4 reels via Cloudinary f_mp4 delivery when needed for universal playback
  const rawUrl = cldResult.secure_url;
  const videoUrl =
    cldResult.format && !['mp4', 'webm'].includes(cldResult.format.toLowerCase()) && rawUrl.includes('/video/upload/')
      ? rawUrl.replace('/video/upload/', '/video/upload/f_mp4,q_auto:good/').replace(/\.[^/.?#]+(\?.*)?$/i, '.mp4')
      : rawUrl;
  const storagePath = `cloudinary/${cldResult.public_id}`.slice(0, 300);
  const storageRef = ref(storage, `reels/${authorUid}/${reelId}.mp4`);

  let uploadedThumbUrl = '';
  if (thumbnailBlob && thumbnailBlob.size > 0) {
    onStatus?.('Saving reel cover thumbnail...');
    try {
      const thumbFile = new File([thumbnailBlob], `${reelId}_thumb.jpg`, { type: 'image/jpeg' });
      const thumbRes = await uploadToCloudinaryUnsigned(thumbFile, {
        folder: 'temple-cinema/reel-thumbnails',
        signal,
        getAuthToken,
      });
      uploadedThumbUrl = thumbRes.secure_url || '';
    } catch {
      uploadedThumbUrl = '';
    }
  }
  const resolvedThumbUrl =
    uploadedThumbUrl ||
    movie?.posterUrl?.trim() ||
    deriveCloudinaryPosterUrl(videoUrl) ||
    '';

  const cleanCaption = caption.trim().slice(0, 400);
  const cleanTitle = (title || '').trim().slice(0, 120);
  const docPayload: Record<string, unknown> = {
    reelId,
    authorUid,
    authorName: authorName.trim().slice(0, 40) || 'Member',
    authorAvatarUrl: authorAvatarUrl.slice(0, 1000),
    videoUrl: videoUrl.slice(0, 1200),
    storagePath,
    caption: cleanCaption,
    durationSec,
    fileSizeBytes: file.size,
    likesCount: 0,
    commentsCount: 0,
    viewsCount: 0,
    sharesCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanTitle) {
    docPayload.title = cleanTitle;
  }
  if (resolvedThumbUrl) {
    docPayload.thumbnailUrl = resolvedThumbUrl.slice(0, 1000);
  }
  if (authorUsername && authorUsername.length >= 3) {
    docPayload.authorUsername = authorUsername.slice(0, 30);
  }
  if (movie) {
    docPayload.movieId = movie.id.slice(0, 128);
    docPayload.movieTitle = movie.title.slice(0, 140);
    docPayload.moviePosterUrl = (movie.posterUrl || '/app-icon.jpg').slice(0, 1000);
  }

  onStatus?.('Publishing reel to feed...');
  try {
    const profileRef = doc(db, 'profiles', authorUid);
    const profileSnap = await getDoc(profileRef).catch(() => null);
    if (profileSnap && !profileSnap.exists()) {
      const fallbackUsername =
        (authorUsername && /^[a-zA-Z0-9_.]{3,30}$/.test(authorUsername)
          ? authorUsername
          : `temple_${authorUid.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 8) || 'user'}`
        ).slice(0, 30);
      await setDoc(profileRef, {
        uid: authorUid,
        displayName: String(docPayload.authorName),
        username: fallbackUsername,
        bio: '',
        avatarUrl: String(docPayload.authorAvatarUrl),
        followersCount: 0,
        followingCount: 0,
        reelsCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const batch = writeBatch(db);
    batch.set(doc(db, 'reels', reelId), docPayload);
    batch.update(profileRef, {
      reelsCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    if (!storagePath.startsWith('cloudinary/')) {
      await deleteObject(storageRef).catch(() => {});
    }
    handleFirestoreError(err, OperationType.CREATE, `reels/${reelId}`);
  }

  return {
    reelId,
    authorUid,
    authorName: String(docPayload.authorName),
    authorUsername,
    authorAvatarUrl: String(docPayload.authorAvatarUrl),
    videoUrl,
    storagePath,
    caption: cleanCaption,
    title: cleanTitle || undefined,
    thumbnailUrl: resolvedThumbUrl || undefined,
    movieId: movie?.id,
    movieTitle: movie?.title,
    moviePosterUrl: movie?.posterUrl,
    durationSec,
    fileSizeBytes: file.size,
    likesCount: 0,
    commentsCount: 0,
    viewsCount: 0,
    sharesCount: 0,
    isAd: false,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
  };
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
  const path = 'reels';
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
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchReelById(reelId: string): Promise<ReelPost | null> {
  const path = `reels/${reelId}`;
  try {
    const snap = await getDoc(doc(db, 'reels', reelId));
    if (!snap.exists()) return null;
    return mapReelPost(snap.id, snap.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function fetchUserReels(uid: string): Promise<ReelPost[]> {
  const path = 'reels';
  try {
    const q = query(collection(db, 'reels'), where('authorUid', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapReelPost(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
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
  const path = `chats/${chatId}/messages`;
  // Query strictly by chat subcollection ordered by createdAt (NO sender/participant UID filter!)
  const q = query(
    collection(db, 'chats', chatId, 'messages'),
    orderBy('createdAt', 'asc'),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapChatMessage(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.createdAtMs - b.createdAtMs);
      const fromOtherUsers = list.filter((m) => m.senderUid !== myUid).length;
      console.info(
        `[PrivateChat listener] path=${path} totalDocs=${list.length} fromOtherUsers=${fromOtherUsers}`
      );
      onChange(list);
    },
    (err) => {
      console.error(`[PrivateChat listener] Error on ${path}:`, err);
      onError?.(err);
    }
  );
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
  const { chatId, participantA, participantB } = buildPrivateChatId(sender.uid, recipient.uid);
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
  const messageRef = doc(db, 'chats', chatId, 'messages', messageId);

  try {
    const chatSnap = await getDoc(chatRef);
    const batch = writeBatch(db);

    const participantNames = {
      [sender.uid]: sender.displayName.slice(0, 40) || 'Member',
      [recipient.uid]: recipient.displayName.slice(0, 40) || 'Member',
    };
    const participantAvatars = {
      [sender.uid]: (sender.avatarUrl || '').slice(0, 1000),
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
        lastSenderUid: sender.uid,
        lastMessageAt: serverTimestamp(),
        unreadCounts: {
          [sender.uid]: 0,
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
        lastSenderUid: sender.uid,
        lastMessageAt: serverTimestamp(),
        unreadCounts: {
          [sender.uid]: 0,
          [recipient.uid]: prevRecipientUnread + 1,
        },
        updatedAt: serverTimestamp(),
      });
    }

    const msgPayload: Record<string, unknown> = {
      messageId,
      chatId,
      participantA,
      participantB,
      participants: [participantA, participantB],
      senderUid: sender.uid,
      senderName: sender.displayName.slice(0, 40) || 'Member',
      text: cleanText,
      messageType,
      reactions: {},
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (sender.username && sender.username.trim().length >= 3) {
      msgPayload.senderUsername = sender.username.trim().slice(0, 30);
    }
    if (sharedReel) msgPayload.sharedReel = sharedReel;
    if (sharedMovie) msgPayload.sharedMovie = sharedMovie;

    batch.set(messageRef, msgPayload);

    if (recipient.uid !== sender.uid) {
      const notifId = makeId('notif');
      batch.set(doc(db, 'users', recipient.uid, 'notifications', notifId), {
        notificationId: notifId,
        recipientUid: recipient.uid,
        actorUid: sender.uid,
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
        actorUid: sender.uid,
        actorName: sender.displayName,
        actorAvatarUrl: sender.avatarUrl,
        targetId: chatId,
        contextLabel: 'mentioned you in chat',
      });
    }

    return chatId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `chats/${chatId}/messages/${messageId}`);
  }
}

export async function softDeletePrivateChatMessage(
  chatId: string,
  messageId: string
): Promise<void> {
  const path = `chats/${chatId}/messages/${messageId}`;
  try {
    await updateDoc(doc(db, 'chats', chatId, 'messages', messageId), {
      deleted: true,
      deletedAt: serverTimestamp(),
      text: '[Message deleted]',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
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

  const path = `chats/${chatId}/messages/${message.messageId}`;
  try {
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
