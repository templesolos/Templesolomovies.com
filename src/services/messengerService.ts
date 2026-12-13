import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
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
import { uploadToCloudinaryUnsigned } from './cloudinary';
import { dispatchNewMessagePush } from './pushNotificationsService';
import { createMentionNotifications } from './socialService';
import type {
  CallHistoryLog,
  CallPrivacySetting,
  Conversation,
  ConversationMessage,
  ConversationMessageType,
  Friendship,
  GroupConversation,
  GroupMessage,
  MessengerUser,
  SharedMovieCard,
  SharedReelCard,
  StatusReactionEmoji,
  StatusReplyRef,
  StatusType,
  StatusViewerEntry,
  UserStatus,
} from '../types/cinema';

export const MAX_MESSENGER_MEDIA_BYTES = 25 * 1024 * 1024; // 25 MB
export const STATUS_LIFETIME_MS = 24 * 60 * 60 * 1000; // 24 hours
export const STATUS_REACTION_EMOJIS: StatusReactionEmoji[] = ['❤️', '😂', '😮', '😢', '👍', '🔥'];
export const CHAT_REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '👍', '🔥', '🎬'];

export const STATUS_BG_PRESETS = [
  { id: 'obsidian_gold', label: 'Obsidian Gold', value: '#B45309', gradient: 'linear-gradient(135deg, #18181B 0%, #92400E 55%, #E6A93C 100%)' },
  { id: 'midnight', label: 'Gold', value: '#92400E', gradient: 'linear-gradient(135deg, #18181B 0%, #78350F 100%)' },
  { id: 'crimson', label: 'Red', value: '#DC2626', gradient: 'linear-gradient(135deg, #DC2626 0%, #7F1D1D 100%)' },
  { id: 'emerald', label: 'Green', value: '#059669', gradient: 'linear-gradient(135deg, #059669 0%, #064E3B 100%)' },
  { id: 'violet', label: 'Violet', value: '#7C3AED', gradient: 'linear-gradient(135deg, #7C3AED 0%, #4C1D95 100%)' },
  { id: 'amber', label: 'Sunset', value: '#EA580C', gradient: 'linear-gradient(135deg, #EA580C 0%, #BE185D 100%)' },
] as const;

export function resolveStatusBgStyle(bgColor?: string): string {
  if (bgColor === '#0084FF' || bgColor === 'messenger') {
    return 'linear-gradient(135deg, #1E293B 0%, #0F172A 100%)';
  }
  const match = STATUS_BG_PRESETS.find((p) => p.value === bgColor || p.id === bgColor);
  if (match) return match.gradient;
  return bgColor && bgColor.trim() ? bgColor : STATUS_BG_PRESETS[0].gradient;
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

export function buildPairId(uid1: string, uid2: string): {
  pairId: string;
  participantA: string;
  participantB: string;
} {
  const [participantA, participantB] = [uid1, uid2].sort();
  return {
    pairId: `${participantA}__${participantB}`,
    participantA,
    participantB,
  };
}

export function formatActiveAgo(lastSeenMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - lastSeenMs) / 1000));
  if (diffSec < 60) return 'Active just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Active ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Active ${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `Active ${days}d ago`;
}

function mapMessengerUser(id: string, d: Record<string, unknown>): MessengerUser {
  const rawPrivacy = d.whoCanCallMe;
  const whoCanCallMe: CallPrivacySetting =
    rawPrivacy === 'everyone' || rawPrivacy === 'nobody' ? rawPrivacy : 'friends';
  return {
    id: typeof d.id === 'string' ? d.id : id,
    name: typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 40) : 'Member',
    avatar: typeof d.avatar === 'string' ? d.avatar.slice(0, 1000) : '',
    isOnline: Boolean(d.isOnline),
    lastSeenMs: toMs(d.lastSeen),
    showActive: d.showActive !== false,
    whoCanCallMe,
    note: typeof d.note === 'string' ? d.note.slice(0, 80) : '',
    noteUpdatedAtMs: d.noteUpdatedAt ? toMs(d.noteUpdatedAt) : undefined,
    updatedAtMs: toMs(d.updatedAt),
  };
}

function mapFriendship(id: string, d: Record<string, unknown>): Friendship {
  const userNames: Record<string, string> = {};
  if (d.userNames && typeof d.userNames === 'object') {
    for (const [k, v] of Object.entries(d.userNames as Record<string, unknown>)) {
      if (typeof v === 'string') userNames[k] = v;
    }
  }
  const userAvatars: Record<string, string> = {};
  if (d.userAvatars && typeof d.userAvatars === 'object') {
    for (const [k, v] of Object.entries(d.userAvatars as Record<string, unknown>)) {
      if (typeof v === 'string') userAvatars[k] = v;
    }
  }
  return {
    friendshipId: typeof d.friendshipId === 'string' ? d.friendshipId : id,
    userId: String(d.userId || ''),
    friendId: String(d.friendId || ''),
    participantA: String(d.participantA || ''),
    participantB: String(d.participantB || ''),
    participants: Array.isArray(d.participants) ? d.participants.map(String) : [],
    userNames,
    userAvatars,
    status: d.status === 'accepted' ? 'accepted' : 'pending',
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

function mapConversation(id: string, d: Record<string, unknown>): Conversation {
  const participantNames: Record<string, string> = {};
  if (d.participantNames && typeof d.participantNames === 'object') {
    for (const [k, v] of Object.entries(d.participantNames as Record<string, unknown>)) {
      if (typeof v === 'string') participantNames[k] = v;
    }
  }
  const participantAvatars: Record<string, string> = {};
  if (d.participantAvatars && typeof d.participantAvatars === 'object') {
    for (const [k, v] of Object.entries(d.participantAvatars as Record<string, unknown>)) {
      if (typeof v === 'string') participantAvatars[k] = v;
    }
  }
  const unreadCount: Record<string, number> = {};
  if (d.unreadCount && typeof d.unreadCount === 'object') {
    for (const [k, v] of Object.entries(d.unreadCount as Record<string, unknown>)) {
      unreadCount[k] = Math.max(0, Number(v) || 0);
    }
  }
  const typingBy: Record<string, number> = {};
  if (d.typingBy && typeof d.typingBy === 'object') {
    for (const [k, v] of Object.entries(d.typingBy as Record<string, unknown>)) {
      typingBy[k] = Number(v) || 0;
    }
  }
  const lm = (d.lastMessage && typeof d.lastMessage === 'object' ? d.lastMessage : {}) as Record<string, unknown>;
  const validTypes: ConversationMessageType[] = [
    'text',
    'image',
    'video',
    'emoji',
    'movie',
    'reel',
    'status_reply',
    'voice_note',
    'call_log',
  ];
  const msgType = validTypes.includes(lm.type as ConversationMessageType)
    ? (lm.type as ConversationMessageType)
    : 'text';

  return {
    id: typeof d.id === 'string' ? d.id : id,
    participantA: String(d.participantA || ''),
    participantB: String(d.participantB || ''),
    participants: Array.isArray(d.participants) ? d.participants.map(String) : [],
    participantNames,
    participantAvatars,
    lastMessage: {
      text: typeof lm.text === 'string' ? lm.text : '',
      senderId: typeof lm.senderId === 'string' ? lm.senderId : '',
      type: msgType,
      seen: Boolean(lm.seen),
      timestampMs: toMs(lm.timestamp),
    },
    unreadCount,
    typingBy,
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

function mapConversationMessage(id: string, d: Record<string, unknown>): ConversationMessage {
  const validTypes: ConversationMessageType[] = [
    'text',
    'image',
    'video',
    'emoji',
    'movie',
    'reel',
    'status_reply',
    'voice_note',
    'call_log',
  ];
  const msgType = validTypes.includes(d.type as ConversationMessageType)
    ? (d.type as ConversationMessageType)
    : 'text';
  const reactions: Record<string, string> = {};
  if (d.reactions && typeof d.reactions === 'object') {
    for (const [k, v] of Object.entries(d.reactions as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) reactions[k] = v;
    }
  }
  const voiceWaveform = Array.isArray(d.voiceWaveform)
    ? d.voiceWaveform.map((n) => Math.max(0.05, Math.min(1, Number(n) || 0.2))).slice(0, 64)
    : undefined;
  const deleted = d.deleted === true;
  return {
    id: typeof d.id === 'string' ? d.id : id,
    conversationId: String(d.conversationId || ''),
    participantA: String(d.participantA || ''),
    participantB: String(d.participantB || ''),
    participants: Array.isArray(d.participants) ? d.participants.map(String) : [],
    senderId: String(d.senderId || ''),
    receiverId:
      typeof d.receiverId === 'string' && d.receiverId.trim()
        ? d.receiverId.trim()
        : Array.isArray(d.participants)
          ? d.participants.map(String).find((uid) => uid && uid !== String(d.senderId || ''))
          : undefined,
    senderName: String(d.senderName || 'Member'),
    senderUsername:
      typeof d.senderUsername === 'string' && d.senderUsername.trim()
        ? d.senderUsername.trim().slice(0, 30)
        : undefined,
    type: msgType,
    content: deleted ? '[Message deleted]' : typeof d.content === 'string' ? d.content : '',
    deleted,
    deletedAtMs: d.deletedAt ? toMs(d.deletedAt) : undefined,
    mediaUrl: typeof d.mediaUrl === 'string' && d.mediaUrl ? d.mediaUrl : undefined,
    attachmentName: typeof d.attachmentName === 'string' && d.attachmentName ? d.attachmentName : undefined,
    voiceDurationSec: typeof d.voiceDurationSec === 'number' ? d.voiceDurationSec : undefined,
    voiceWaveform,
    callHistory: d.callHistory && typeof d.callHistory === 'object' ? (d.callHistory as CallHistoryLog) : undefined,
    sharedMovie: d.sharedMovie && typeof d.sharedMovie === 'object' ? (d.sharedMovie as SharedMovieCard) : undefined,
    sharedReel: d.sharedReel && typeof d.sharedReel === 'object' ? (d.sharedReel as SharedReelCard) : undefined,
    statusReplyRef: d.statusReplyRef && typeof d.statusReplyRef === 'object' ? (d.statusReplyRef as StatusReplyRef) : undefined,
    timestampMs: toMs(d.timestamp),
    seen: Boolean(d.seen),
    reactions,
    updatedAtMs: toMs(d.updatedAt),
  };
}

function mapUserStatus(id: string, d: Record<string, unknown>): UserStatus {
  const viewers: Record<string, StatusViewerEntry> = {};
  if (d.viewers && typeof d.viewers === 'object') {
    for (const [k, v] of Object.entries(d.viewers as Record<string, unknown>)) {
      if (v && typeof v === 'object') {
        const entry = v as Record<string, unknown>;
        viewers[k] = {
          uid: typeof entry.uid === 'string' ? entry.uid : k,
          name: typeof entry.name === 'string' ? entry.name : 'Friend',
          avatar: typeof entry.avatar === 'string' ? entry.avatar : '',
          viewedAtMs: Number(entry.viewedAtMs) || Date.now(),
        };
      }
    }
  }
  const reactions: Record<string, StatusReactionEmoji> = {};
  if (d.reactions && typeof d.reactions === 'object') {
    for (const [k, v] of Object.entries(d.reactions as Record<string, unknown>)) {
      if (typeof v === 'string' && STATUS_REACTION_EMOJIS.includes(v as StatusReactionEmoji)) {
        reactions[k] = v as StatusReactionEmoji;
      }
    }
  }
  return {
    id: typeof d.id === 'string' ? d.id : id,
    userId: String(d.userId || ''),
    userName: String(d.userName || 'Member'),
    userAvatar: typeof d.userAvatar === 'string' ? d.userAvatar : '',
    type: d.type === 'image' || d.type === 'video' ? d.type : 'text',
    mediaUrl: typeof d.mediaUrl === 'string' ? d.mediaUrl : '',
    storagePath: typeof d.storagePath === 'string' ? d.storagePath : undefined,
    text: typeof d.text === 'string' ? d.text : '',
    bgColor: typeof d.bgColor === 'string' && d.bgColor ? d.bgColor : STATUS_BG_PRESETS[0].value,
    visibleToUids: Array.isArray(d.visibleToUids) ? d.visibleToUids.map(String) : [],
    viewers,
    reactions,
    createdAtMs: toMs(d.createdAt),
    expiresAtMs: toMs(d.expiresAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

// ============================================================================
// PRESENCE, ACTIVE STATUS & NOTES
// ============================================================================

export function startMessengerPresence(params: {
  uid: string;
  name: string;
  avatar: string;
}): () => void {
  const { uid, name, avatar } = params;
  const userRef = doc(db, 'users', uid);

  const setPresence = async (online: boolean) => {
    try {
      const snap = await getDoc(userRef).catch(() => null);
      const showActive = snap?.exists() ? snap.data()?.showActive !== false : true;
      const effectiveOnline = online && showActive;
      if (!snap || !snap.exists()) {
        await setDoc(userRef, {
          id: uid,
          name: (name || 'Member').slice(0, 40),
          avatar: (avatar || '').slice(0, 1000),
          isOnline: effectiveOnline,
          lastSeen: serverTimestamp(),
          showActive,
          note: '',
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(userRef, {
          isOnline: effectiveOnline,
          lastSeen: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Best-effort presence update
    }
  };

  void setPresence(typeof document === 'undefined' || document.visibilityState === 'visible');

  const intervalId = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void setPresence(true);
    }
  }, 45_000);

  const handleVisibility = () => {
    void setPresence(document.visibilityState === 'visible');
  };

  const handlePageHide = () => {
    void setPresence(false);
  };

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('beforeunload', handlePageHide);

  return () => {
    window.clearInterval(intervalId);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('beforeunload', handlePageHide);
    void setPresence(false);
  };
}

export function subscribeMessengerUser(
  uid: string,
  onChange: (user: MessengerUser | null) => void
): () => void {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (!snap.exists()) {
        onChange(null);
        return;
      }
      onChange(mapMessengerUser(snap.id, snap.data() as Record<string, unknown>));
    },
    (err) => {
      handleFirestoreError(err, OperationType.GET, path);
    }
  );
}

export function subscribeAcceptedFriendsPresence(
  friendUids: string[],
  onChange: (presenceMap: Record<string, MessengerUser>) => void
): () => void {
  if (friendUids.length === 0) {
    onChange({});
    return () => {};
  }

  const nextMap: Record<string, MessengerUser> = {};
  const unsubs = friendUids.map((friendUid) =>
    onSnapshot(
      doc(db, 'users', friendUid),
      (snap) => {
        if (snap.exists()) {
          nextMap[friendUid] = mapMessengerUser(snap.id, snap.data() as Record<string, unknown>);
        } else {
          delete nextMap[friendUid];
        }
        onChange({ ...nextMap });
      },
      () => {
        // Ignore transient permission errors during friendship transitions
      }
    )
  );

  return () => {
    for (const u of unsubs) u();
  };
}

export async function updateMyNote(params: {
  uid: string;
  name: string;
  avatar: string;
  note: string;
}): Promise<void> {
  const cleanNote = params.note.trim().slice(0, 80);
  const path = `users/${params.uid}`;
  const refDoc = doc(db, 'users', params.uid);
  try {
    const snap = await getDoc(refDoc);
    if (!snap.exists()) {
      await setDoc(refDoc, {
        id: params.uid,
        name: params.name.slice(0, 40) || 'Member',
        avatar: params.avatar.slice(0, 1000),
        isOnline: true,
        lastSeen: serverTimestamp(),
        showActive: true,
        note: cleanNote,
        noteUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(refDoc, {
        note: cleanNote,
        noteUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateShowActiveSetting(uid: string, showActive: boolean): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      showActive,
      isOnline: showActive,
      lastSeen: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateWhoCanCallMe(
  uid: string,
  whoCanCallMe: CallPrivacySetting,
  fallbackIdentity?: { name?: string; avatar?: string }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef).catch(() => null);
    if (!snap || !snap.exists()) {
      await setDoc(userRef, {
        id: uid,
        name: (fallbackIdentity?.name || 'Member').slice(0, 40),
        avatar: (fallbackIdentity?.avatar || '').slice(0, 1000),
        isOnline: true,
        lastSeen: serverTimestamp(),
        showActive: true,
        whoCanCallMe,
        note: '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        whoCanCallMe,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchUserCallPrivacy(uid: string): Promise<CallPrivacySetting | 'blocked_lookup'> {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return 'friends';
    const val = snap.data()?.whoCanCallMe;
    return val === 'everyone' || val === 'nobody' ? val : 'friends';
  } catch {
    // Firestore rule blocks read when caller is not an accepted friend and target != 'everyone'
    return 'blocked_lookup';
  }
}

// ============================================================================
// FRIENDSHIPS
// ============================================================================

export function subscribeMyFriendships(
  myUid: string,
  onChange: (friendships: Friendship[]) => void
): () => void {
  const path = 'friendships';
  const q = query(collection(db, 'friendships'), where('participants', 'array-contains', myUid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => mapFriendship(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onChange(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function sendFriendRequest(params: {
  actor: { uid: string; displayName: string; avatarUrl?: string };
  target: { uid: string; displayName: string; avatarUrl?: string };
}): Promise<'sent' | 'accepted' | 'already_friends'> {
  const { actor, target } = params;
  await waitForAuthReady();
  await getFreshIdToken(false);
  const myUid = auth.currentUser?.uid || actor.uid;
  const theirUid = target.uid;
  if (!myUid || !theirUid || myUid === theirUid) {
    throw new Error('Cannot send a friend request to yourself.');
  }
  const [a, b] = [myUid, theirUid].sort();
  const id = `${a}__${b}`;
  const refDoc = doc(db, 'friendships', id);

  try {
    await setDoc(refDoc, {
      friendshipId: id,
      userId: myUid,
      friendId: theirUid,
      participantA: a,
      participantB: b,
      participants: [a, b],
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return 'sent';
  } catch (err) {
    const errorCode = (err as { code?: string })?.code || 'unknown';
    console.error('Add friend failed:', errorCode, err);
    const wrapped = new Error(`Could not send friend request (${errorCode}).`) as Error & {
      code?: string;
    };
    wrapped.code = errorCode;
    throw wrapped;
  }
}

export async function acceptFriendRequest(
  friendship: Friendship,
  _accepter?: { uid: string; displayName: string; avatarUrl?: string }
): Promise<void> {
  try {
    await waitForAuthReady();
    await getFreshIdToken(false);
    await updateDoc(doc(db, 'friendships', friendship.friendshipId), {
      status: 'accepted',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    const errorCode = (err as { code?: string })?.code || 'unknown';
    console.error('Accept friend request failed:', errorCode, err);
    const wrapped = new Error(`Could not accept friend request (${errorCode}).`) as Error & {
      code?: string;
    };
    wrapped.code = errorCode;
    throw wrapped;
  }
}

export async function declineOrRemoveFriend(
  friendship: Friendship,
  myUid: string
): Promise<void> {
  const path = `friendships/${friendship.friendshipId}`;
  const exFriendUid = friendship.participants.find((id) => id !== myUid);
  try {
    await deleteDoc(doc(db, 'friendships', friendship.friendshipId));
    // Also strip ex-friend from active statuses owned by me
    if (exFriendUid && friendship.status === 'accepted') {
      const q = query(collection(db, 'statuses'), where('userId', '==', myUid));
      const snap = await getDocs(q).catch(() => null);
      if (snap && !snap.empty) {
        const batch = writeBatch(db);
        let hasUpdates = false;
        for (const d of snap.docs) {
          const data = d.data() as { visibleToUids?: unknown };
          if (Array.isArray(data.visibleToUids) && data.visibleToUids.includes(exFriendUid)) {
            const nextVisible = data.visibleToUids.filter((u) => u !== exFriendUid);
            batch.update(d.ref, {
              visibleToUids: nextVisible.length > 0 ? nextVisible : [myUid],
              updatedAt: serverTimestamp(),
            });
            hasUpdates = true;
          }
        }
        if (hasUpdates) await batch.commit().catch(() => {});
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ============================================================================
// CONVERSATIONS & MESSAGES (ACCEPTED FRIENDS ONLY)
// ============================================================================

export function subscribeMyConversations(
  myUid: string,
  onChange: (conversations: Conversation[]) => void
): () => void {
  const path = 'conversations';
  const q = query(collection(db, 'conversations'), where('participants', 'array-contains', myUid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => mapConversation(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.lastMessage.timestampMs - a.lastMessage.timestampMs);
      onChange(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeConversationMessages(
  conversationId: string,
  myUid: string,
  onChange: (messages: ConversationMessage[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = `conversations/${conversationId}/messages`;
  // Query strictly by conversation subcollection ordered by timestamp (NO sender/participant UID filter!)
  const q = query(
    collection(db, 'conversations', conversationId, 'messages'),
    orderBy('timestamp', 'asc'),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => mapConversationMessage(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.timestampMs - b.timestampMs);
      const fromOtherUsers = items.filter((m) => m.senderId !== myUid).length;
      console.info(
        `[MessengerConv listener] path=${path} totalDocs=${items.length} fromOtherUsers=${fromOtherUsers}`
      );
      onChange(items);
    },
    (err) => {
      console.error(`[MessengerConv listener] Error on ${path}:`, err);
      onError?.(err);
    }
  );
}

export async function markConversationSeen(
  conversation: Conversation,
  myUid: string,
  messages: ConversationMessage[]
): Promise<void> {
  const needsUnreadReset = (conversation.unreadCount[myUid] || 0) > 0;
  const needsLastMsgSeen =
    conversation.lastMessage.senderId !== myUid && !conversation.lastMessage.seen;
  const unseenIncoming = messages.filter((m) => !m.optimistic && m.senderId !== myUid && !m.seen);

  if (!needsUnreadReset && !needsLastMsgSeen && unseenIncoming.length === 0) return;

  const path = `conversations/${conversation.id}`;
  try {
    const batch = writeBatch(db);
    const convRef = doc(db, 'conversations', conversation.id);
    const convUpdates: Record<string, unknown> = {
      [`unreadCount.${myUid}`]: 0,
      updatedAt: serverTimestamp(),
    };
    if (needsLastMsgSeen) {
      convUpdates['lastMessage.seen'] = true;
    }
    batch.update(convRef, convUpdates);

    for (const msg of unseenIncoming.slice(-40)) {
      batch.update(doc(db, 'conversations', conversation.id, 'messages', msg.id), {
        seen: true,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch {
    // Ignore transient permission errors when friend status changed
  }
}

export async function setConversationTyping(
  conversationId: string,
  myUid: string,
  isTyping: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      [`typingBy.${myUid}`]: isTyping ? Date.now() : 0,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Conversation may not exist yet before first message
  }
}

export async function uploadMessengerMedia(params: {
  folder: 'statuses' | 'chatMedia';
  ownerUid: string;
  conversationId?: string;
  file: File;
  onProgress?: (pct: number) => void;
}): Promise<{ url: string; storagePath: string; mediaType: 'image' | 'video' }> {
  const { folder, ownerUid, conversationId, file, onProgress } = params;
  const mime = (file.type || '').toLowerCase();
  const isImage = mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp|heic|heif)$/i.test(file.name || '');
  const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|3gp|mkv)$/i.test(file.name || '');

  if (!isImage && !isVideo) {
    throw new Error('Please choose an image or short video file.');
  }
  if (file.size <= 0 || file.size > MAX_MESSENGER_MEDIA_BYTES) {
    throw new Error('Media file must be between 1 byte and 25 MB.');
  }

  const ext = (file.name.split('.').pop() || (isVideo ? 'mp4' : 'jpg')).toLowerCase().replace(/[^a-z0-9]/g, '') || (isVideo ? 'mp4' : 'jpg');
  const objectName = `${makeId(folder === 'statuses' ? 'st' : 'cm')}.${ext}`;
  const storagePath =
    folder === 'statuses'
      ? `statuses/${ownerUid}/${objectName}`
      : `chatMedia/${conversationId || ownerUid}/${ownerUid}/${objectName}`;

  const contentType =
    mime && mime !== 'application/octet-stream' && (mime.startsWith('image/') || mime.startsWith('video/'))
      ? mime
      : isVideo
        ? ext === 'webm'
          ? 'video/webm'
          : ext === 'mov'
            ? 'video/quicktime'
            : 'video/mp4'
        : ext === 'png'
          ? 'image/png'
          : ext === 'webp'
            ? 'image/webp'
            : ext === 'gif'
              ? 'image/gif'
              : 'image/jpeg';

  try {
    const storageRef = ref(storage, storagePath);
    const task = uploadBytesResumable(storageRef, file, { contentType });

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
    // Graceful fallback to Cloudinary if Firebase Storage bucket CORS is not configured on preview domain
    const cldResult = await uploadToCloudinaryUnsigned(file, {
      folder: `temple-cinema/${folder}/${ownerUid}`,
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

export async function sendConversationMessage(params: {
  messageId?: string;
  sender: { uid: string; displayName: string; username?: string; avatarUrl?: string };
  recipient: { uid: string; displayName: string; avatarUrl?: string };
  type: ConversationMessageType;
  content: string;
  mediaUrl?: string;
  attachmentName?: string;
  voiceDurationSec?: number;
  voiceWaveform?: number[];
  callHistory?: CallHistoryLog;
  sharedMovie?: SharedMovieCard;
  sharedReel?: SharedReelCard;
  statusReplyRef?: StatusReplyRef;
}): Promise<string> {
  const {
    messageId: customMessageId,
    sender,
    recipient,
    type,
    content,
    mediaUrl,
    attachmentName,
    voiceDurationSec,
    voiceWaveform,
    callHistory,
    sharedMovie,
    sharedReel,
    statusReplyRef,
  } = params;
  const { pairId: conversationId, participantA, participantB } = buildPairId(sender.uid, recipient.uid);
  const cleanContent = content.trim().slice(0, 2000);

  const previewText = (() => {
    if (type === 'voice_note') {
      const dur = Math.max(0, Math.round(Number(voiceDurationSec) || 0));
      const mins = Math.floor(dur / 60);
      const secs = dur % 60;
      return `🎤 Voice note (${mins}:${String(secs).padStart(2, '0')})`;
    }
    if (type === 'call_log') return cleanContent || 'Call';
    if (type === 'image' || type === 'video') return 'Sent an attachment.';
    if (type === 'reel') return sharedReel?.caption ? `Shared a reel: ${sharedReel.caption}` : 'Shared a reel.';
    if (type === 'movie') return sharedMovie?.title ? `Shared movie: ${sharedMovie.title}` : 'Shared a movie.';
    if (type === 'status_reply') return cleanContent || 'Replied to your status';
    return cleanContent || '👍';
  })().slice(0, 300);

  const convRef = doc(db, 'conversations', conversationId);
  const messageId =
    customMessageId && /^[a-zA-Z0-9_-]{1,128}$/.test(customMessageId)
      ? customMessageId
      : makeId('msg');
  const msgRef = doc(db, 'conversations', conversationId, 'messages', messageId);

  try {
    if (customMessageId) {
      const existingMsg = await getDoc(msgRef).catch(() => null);
      if (existingMsg?.exists()) {
        return conversationId;
      }
    }
    const convSnap = await getDoc(convRef).catch(() => null);
    const batch = writeBatch(db);
    const participantNames = {
      [sender.uid]: sender.displayName.slice(0, 40) || 'Member',
      [recipient.uid]: recipient.displayName.slice(0, 40) || 'Member',
    };
    const participantAvatars = {
      [sender.uid]: (sender.avatarUrl || '').slice(0, 1000),
      [recipient.uid]: (recipient.avatarUrl || '').slice(0, 1000),
    };

    if (!convSnap || !convSnap.exists()) {
      batch.set(convRef, {
        id: conversationId,
        participantA,
        participantB,
        participants: [participantA, participantB],
        participantNames,
        participantAvatars,
        lastMessage: {
          text: previewText,
          senderId: sender.uid,
          type,
          seen: false,
          timestamp: serverTimestamp(),
        },
        unreadCount: {
          [sender.uid]: 0,
          [recipient.uid]: 1,
        },
        typingBy: {
          [sender.uid]: 0,
          [recipient.uid]: 0,
        },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = convSnap.data() as { unreadCount?: Record<string, number> };
      const prevUnread = Number(existingData.unreadCount?.[recipient.uid]) || 0;
      batch.update(convRef, {
        participantNames,
        participantAvatars,
        lastMessage: {
          text: previewText,
          senderId: sender.uid,
          type,
          seen: false,
          timestamp: serverTimestamp(),
        },
        [`unreadCount.${sender.uid}`]: 0,
        [`unreadCount.${recipient.uid}`]: prevUnread + 1,
        [`typingBy.${sender.uid}`]: 0,
        updatedAt: serverTimestamp(),
      });
    }

    const msgPayload: Record<string, unknown> = {
      id: messageId,
      conversationId,
      participantA,
      participantB,
      participants: [participantA, participantB],
      senderId: sender.uid,
      ...(recipient.uid !== sender.uid ? { receiverId: recipient.uid } : {}),
      senderName: sender.displayName.slice(0, 40) || 'Member',
      type,
      content: cleanContent,
      seen: false,
      reactions: {},
      timestamp: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (sender.username && sender.username.trim().length >= 3) {
      msgPayload.senderUsername = sender.username.trim().slice(0, 30);
    }
    if (mediaUrl) msgPayload.mediaUrl = mediaUrl.slice(0, 1200);
    if (attachmentName) msgPayload.attachmentName = attachmentName.slice(0, 200);
    if (typeof voiceDurationSec === 'number') {
      msgPayload.voiceDurationSec = Math.max(0, Math.min(300, Math.round(voiceDurationSec)));
    }
    if (Array.isArray(voiceWaveform) && voiceWaveform.length > 0) {
      msgPayload.voiceWaveform = voiceWaveform
        .slice(0, 48)
        .map((n) => Math.round(Math.max(0.05, Math.min(1, Number(n) || 0.2)) * 100) / 100);
    }
    if (callHistory) {
      msgPayload.callHistory = callHistory;
    }
    if (sharedMovie) msgPayload.sharedMovie = sharedMovie;
    if (sharedReel) msgPayload.sharedReel = sharedReel;
    if (statusReplyRef) msgPayload.statusReplyRef = statusReplyRef;

    batch.set(msgRef, msgPayload);

    if (recipient.uid !== sender.uid && type !== 'call_log') {
      const notifId = makeId('notif');
      batch.set(doc(db, 'users', recipient.uid, 'notifications', notifId), {
        notificationId: notifId,
        recipientUid: recipient.uid,
        actorUid: sender.uid,
        actorName: sender.displayName.slice(0, 40) || 'Member',
        actorAvatarUrl: (sender.avatarUrl || '').slice(0, 1000),
        type: 'message',
        targetId: conversationId,
        previewText: previewText.slice(0, 180),
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();

    if (recipient.uid !== sender.uid && type !== 'call_log') {
      void dispatchNewMessagePush({
        recipientUids: [recipient.uid],
        conversationId,
        senderName: sender.displayName || 'Member',
        senderAvatar: sender.avatarUrl,
        previewText,
        isGroup: false,
      });
    }

    if (type === 'text' && cleanContent) {
      void createMentionNotifications({
        text: cleanContent,
        actorUid: sender.uid,
        actorName: sender.displayName,
        actorAvatarUrl: sender.avatarUrl,
        targetId: conversationId,
        contextLabel: 'mentioned you in a message',
      });
    }

    return conversationId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `conversations/${conversationId}/messages/${messageId}`);
  }
}

export async function softDeleteConversationMessage(
  conversationId: string,
  messageId: string
): Promise<void> {
  const path = `conversations/${conversationId}/messages/${messageId}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'messages', messageId), {
      deleted: true,
      deletedAt: serverTimestamp(),
      content: '[Message deleted]',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function formatCallHistoryText(log: CallHistoryLog): string {
  const modeLabel = log.mode === 'video' ? 'Video call' : 'Voice call';
  const modeLower = log.mode === 'video' ? 'video call' : 'voice call';
  if (log.status === 'missed' || log.status === 'cancelled') {
    return `Missed ${modeLower}`;
  }
  if (log.status === 'declined') {
    return 'Declined call';
  }
  if (log.status === 'busy') {
    return `Missed ${modeLower}`;
  }
  const totalSec = Math.max(0, Math.round(log.durationSec));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${modeLabel} ${mins}:${String(secs).padStart(2, '0')}`;
}

export async function toggleConversationReaction(params: {
  conversationId: string;
  message: ConversationMessage;
  myUid: string;
  emoji: string;
}): Promise<void> {
  const { conversationId, message, myUid, emoji } = params;
  const cleanEmoji = emoji.trim().slice(0, 16);
  if (!cleanEmoji) return;

  const nextReactions: Record<string, string> = { ...message.reactions };
  if (nextReactions[myUid] === cleanEmoji) {
    delete nextReactions[myUid];
  } else {
    nextReactions[myUid] = cleanEmoji;
  }

  const path = `conversations/${conversationId}/messages/${message.id}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'messages', message.id), {
      reactions: nextReactions,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ============================================================================
// 24-HOUR DISAPPEARING STATUSES (ACCEPTED FRIENDS ONLY)
// ============================================================================

export function subscribeVisibleStatuses(
  myUid: string,
  onChange: (statuses: UserStatus[]) => void
): () => void {
  const path = 'statuses';
  const q = query(collection(db, 'statuses'), where('visibleToUids', 'array-contains', myUid));
  return onSnapshot(
    q,
    (snap) => {
      const now = Date.now();
      const items = snap.docs
        .map((d) => mapUserStatus(d.id, d.data() as Record<string, unknown>))
        .filter((s) => s.expiresAtMs > now)
        .sort((a, b) => a.createdAtMs - b.createdAtMs);
      onChange(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function createUserStatus(params: {
  user: { uid: string; displayName: string; avatarUrl?: string };
  type: StatusType;
  mediaUrl?: string;
  storagePath?: string;
  text: string;
  bgColor: string;
  acceptedFriendUids: string[];
}): Promise<UserStatus> {
  const {
    user,
    type,
    mediaUrl = '',
    storagePath = '',
    text,
    bgColor,
    acceptedFriendUids,
  } = params;

  const id = makeId('status');
  const path = `statuses/${id}`;
  const now = Date.now();
  const expiresAtMs = now + STATUS_LIFETIME_MS;
  const visibleToUids = Array.from(new Set([user.uid, ...acceptedFriendUids])).slice(0, 250);

  const payload: Record<string, unknown> = {
    id,
    userId: user.uid,
    userName: user.displayName.trim().slice(0, 40) || 'Member',
    userAvatar: (user.avatarUrl || '').slice(0, 1000),
    type,
    mediaUrl: mediaUrl.slice(0, 1200),
    text: text.trim().slice(0, 500),
    bgColor: bgColor.slice(0, 32) || STATUS_BG_PRESETS[0].value,
    visibleToUids,
    viewers: {},
    reactions: {},
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(expiresAtMs),
    updatedAt: serverTimestamp(),
  };
  if (storagePath) {
    payload.storagePath = storagePath.slice(0, 300);
  }

  try {
    await setDoc(doc(db, 'statuses', id), payload);
    return {
      id,
      userId: user.uid,
      userName: String(payload.userName),
      userAvatar: String(payload.userAvatar),
      type,
      mediaUrl: String(payload.mediaUrl),
      storagePath: storagePath || undefined,
      text: String(payload.text),
      bgColor: String(payload.bgColor),
      visibleToUids,
      viewers: {},
      reactions: {},
      createdAtMs: now,
      expiresAtMs,
      updatedAtMs: now,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function markStatusViewed(
  status: UserStatus,
  viewer: { uid: string; displayName: string; avatarUrl?: string }
): Promise<void> {
  if (!viewer.uid || status.userId === viewer.uid) return;
  if (status.viewers[viewer.uid]) return;
  const path = `statuses/${status.id}`;
  try {
    await updateDoc(doc(db, 'statuses', status.id), {
      [`viewers.${viewer.uid}`]: {
        uid: viewer.uid,
        name: viewer.displayName.slice(0, 40) || 'Friend',
        avatar: (viewer.avatarUrl || '').slice(0, 1000),
        viewedAtMs: Date.now(),
      },
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking view record
  }
}

export async function reactToStatus(
  status: UserStatus,
  reactor: { uid: string; displayName: string; avatarUrl?: string },
  emoji: StatusReactionEmoji
): Promise<void> {
  if (!reactor.uid || status.userId === reactor.uid) return;
  const path = `statuses/${status.id}`;
  try {
    const nextViewer = status.viewers[reactor.uid] || {
      uid: reactor.uid,
      name: reactor.displayName.slice(0, 40) || 'Friend',
      avatar: (reactor.avatarUrl || '').slice(0, 1000),
      viewedAtMs: Date.now(),
    };
    await updateDoc(doc(db, 'statuses', status.id), {
      [`reactions.${reactor.uid}`]: emoji,
      [`viewers.${reactor.uid}`]: nextViewer,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteUserStatus(status: UserStatus): Promise<void> {
  const path = `statuses/${status.id}`;
  try {
    await deleteDoc(doc(db, 'statuses', status.id));
    if (status.storagePath && !status.storagePath.startsWith('cloudinary/')) {
      await deleteObject(ref(storage, status.storagePath)).catch(() => {});
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ============================================================================
// GROUP CONVERSATIONS (2 TO 8 ACCEPTED FRIENDS)
// ============================================================================

function mapGroupConversation(id: string, d: Record<string, unknown>): GroupConversation {
  const participantNames: Record<string, string> = {};
  if (d.participantNames && typeof d.participantNames === 'object') {
    for (const [k, v] of Object.entries(d.participantNames as Record<string, unknown>)) {
      if (typeof v === 'string') participantNames[k] = v;
    }
  }
  const participantAvatars: Record<string, string> = {};
  if (d.participantAvatars && typeof d.participantAvatars === 'object') {
    for (const [k, v] of Object.entries(d.participantAvatars as Record<string, unknown>)) {
      if (typeof v === 'string') participantAvatars[k] = v;
    }
  }
  const unreadCount: Record<string, number> = {};
  if (d.unreadCount && typeof d.unreadCount === 'object') {
    for (const [k, v] of Object.entries(d.unreadCount as Record<string, unknown>)) {
      unreadCount[k] = Math.max(0, Number(v) || 0);
    }
  }
  const lm = (d.lastMessage && typeof d.lastMessage === 'object' ? d.lastMessage : {}) as Record<string, unknown>;
  const validTypes: ConversationMessageType[] = [
    'text',
    'image',
    'video',
    'emoji',
    'movie',
    'reel',
    'status_reply',
    'voice_note',
    'call_log',
  ];
  const msgType = validTypes.includes(lm.type as ConversationMessageType)
    ? (lm.type as ConversationMessageType)
    : 'text';

  return {
    id: typeof d.id === 'string' ? d.id : id,
    name: typeof d.name === 'string' && d.name.trim() ? d.name : 'Group Chat',
    avatar: typeof d.avatar === 'string' ? d.avatar : '',
    creatorUid: String(d.creatorUid || ''),
    participantUids: Array.isArray(d.participantUids) ? d.participantUids.map(String) : [],
    participantNames,
    participantAvatars,
    lastMessage: {
      text: typeof lm.text === 'string' ? lm.text : '',
      senderId: typeof lm.senderId === 'string' ? lm.senderId : '',
      type: msgType,
      seen: Boolean(lm.seen),
      timestampMs: toMs(lm.timestamp),
    },
    unreadCount,
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

function mapGroupMessage(id: string, d: Record<string, unknown>): GroupMessage {
  const validTypes: ConversationMessageType[] = [
    'text',
    'image',
    'video',
    'emoji',
    'movie',
    'reel',
    'status_reply',
    'voice_note',
    'call_log',
  ];
  const msgType = validTypes.includes(d.type as ConversationMessageType)
    ? (d.type as ConversationMessageType)
    : 'text';
  const reactions: Record<string, string> = {};
  if (d.reactions && typeof d.reactions === 'object') {
    for (const [k, v] of Object.entries(d.reactions as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) reactions[k] = v;
    }
  }
  const voiceWaveform = Array.isArray(d.voiceWaveform)
    ? d.voiceWaveform.map((n) => Math.max(0.05, Math.min(1, Number(n) || 0.2))).slice(0, 64)
    : undefined;

  const deleted = d.deleted === true;
  return {
    id: typeof d.id === 'string' ? d.id : id,
    groupId: String(d.groupId || ''),
    participantUids: Array.isArray(d.participantUids) ? d.participantUids.map(String) : [],
    senderId: String(d.senderId || ''),
    senderName: String(d.senderName || 'Member'),
    senderUsername:
      typeof d.senderUsername === 'string' && d.senderUsername.trim()
        ? d.senderUsername.trim().slice(0, 30)
        : undefined,
    senderAvatar: typeof d.senderAvatar === 'string' ? d.senderAvatar : '',
    type: msgType,
    content: deleted ? '[Message deleted]' : typeof d.content === 'string' ? d.content : '',
    deleted,
    deletedAtMs: d.deletedAt ? toMs(d.deletedAt) : undefined,
    mediaUrl: typeof d.mediaUrl === 'string' && d.mediaUrl ? d.mediaUrl : undefined,
    attachmentName: typeof d.attachmentName === 'string' && d.attachmentName ? d.attachmentName : undefined,
    voiceDurationSec: typeof d.voiceDurationSec === 'number' ? d.voiceDurationSec : undefined,
    voiceWaveform,
    callHistory: d.callHistory && typeof d.callHistory === 'object' ? (d.callHistory as CallHistoryLog) : undefined,
    sharedMovie: d.sharedMovie && typeof d.sharedMovie === 'object' ? (d.sharedMovie as SharedMovieCard) : undefined,
    sharedReel: d.sharedReel && typeof d.sharedReel === 'object' ? (d.sharedReel as SharedReelCard) : undefined,
    reactions,
    timestampMs: toMs(d.timestamp),
    updatedAtMs: toMs(d.updatedAt),
  };
}

export function subscribeMyGroupConversations(
  myUid: string,
  onChange: (groups: GroupConversation[]) => void
): () => void {
  const path = 'groupConversations';
  const q = query(collection(db, 'groupConversations'), where('participantUids', 'array-contains', myUid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => mapGroupConversation(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.lastMessage.timestampMs - a.lastMessage.timestampMs);
      onChange(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeGroupMessages(
  groupId: string,
  myUid: string,
  onChange: (messages: GroupMessage[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = `groupConversations/${groupId}/messages`;
  // Query strictly by group subcollection ordered by timestamp (NO sender/participant UID filter!)
  const q = query(
    collection(db, 'groupConversations', groupId, 'messages'),
    orderBy('timestamp', 'asc'),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => mapGroupMessage(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.timestampMs - b.timestampMs);
      const fromOtherUsers = items.filter((m) => m.senderId !== myUid).length;
      console.info(
        `[GroupChat listener] path=${path} totalDocs=${items.length} fromOtherUsers=${fromOtherUsers}`
      );
      onChange(items);
    },
    (err) => {
      console.error(`[GroupChat listener] Error on ${path}:`, err);
      onError?.(err);
    }
  );
}

export async function createGroupConversation(params: {
  name: string;
  creator: { uid: string; displayName: string; avatarUrl?: string };
  members: Array<{ uid: string; displayName: string; avatarUrl?: string }>;
}): Promise<GroupConversation> {
  const uniqueMembersMap = new Map<string, { uid: string; displayName: string; avatarUrl?: string }>();
  uniqueMembersMap.set(params.creator.uid, params.creator);
  for (const m of params.members) {
    if (uniqueMembersMap.size >= 8) break;
    uniqueMembersMap.set(m.uid, m);
  }
  const allMembers = Array.from(uniqueMembersMap.values());
  if (allMembers.length < 2 || allMembers.length > 8) {
    throw new Error('Group chats require between 2 and 8 participants.');
  }

  const groupId = makeId('grp');
  const participantUids = allMembers.map((m) => m.uid);
  const participantNames: Record<string, string> = {};
  const participantAvatars: Record<string, string> = {};
  const unreadCount: Record<string, number> = {};
  for (const m of allMembers) {
    participantNames[m.uid] = m.displayName.slice(0, 40) || 'Member';
    participantAvatars[m.uid] = (m.avatarUrl || '').slice(0, 1000);
    unreadCount[m.uid] = m.uid === params.creator.uid ? 0 : 1;
  }

  const cleanName = params.name.trim().slice(0, 60) || allMembers.map((m) => m.displayName.split(' ')[0]).slice(0, 3).join(', ');
  const now = Date.now();
  const groupRef = doc(db, 'groupConversations', groupId);
  try {
    await setDoc(groupRef, {
      id: groupId,
      name: cleanName,
      avatar: '',
      creatorUid: params.creator.uid,
      participantUids,
      participantNames,
      participantAvatars,
      lastMessage: {
        text: `${params.creator.displayName} created "${cleanName}"`,
        senderId: params.creator.uid,
        type: 'text',
        seen: true,
        timestamp: serverTimestamp(),
      },
      unreadCount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id: groupId,
      name: cleanName,
      avatar: '',
      creatorUid: params.creator.uid,
      participantUids,
      participantNames,
      participantAvatars,
      lastMessage: {
        text: `${params.creator.displayName} created "${cleanName}"`,
        senderId: params.creator.uid,
        type: 'text',
        seen: true,
        timestampMs: now,
      },
      unreadCount,
      createdAtMs: now,
      updatedAtMs: now,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `groupConversations/${groupId}`);
  }
}

export async function sendGroupMessage(params: {
  messageId?: string;
  group: GroupConversation;
  sender: { uid: string; displayName: string; username?: string; avatarUrl?: string };
  type: ConversationMessageType;
  content: string;
  mediaUrl?: string;
  attachmentName?: string;
  voiceDurationSec?: number;
  voiceWaveform?: number[];
  callHistory?: CallHistoryLog;
  sharedMovie?: SharedMovieCard;
  sharedReel?: SharedReelCard;
}): Promise<void> {
  const {
    messageId: customMessageId,
    group,
    sender,
    type,
    content,
    mediaUrl,
    attachmentName,
    voiceDurationSec,
    voiceWaveform,
    callHistory,
    sharedMovie,
    sharedReel,
  } = params;
  const cleanContent = content.trim().slice(0, 2000);
  const previewText = (() => {
    if (type === 'voice_note') {
      const dur = Math.max(0, Math.round(Number(voiceDurationSec) || 0));
      return `🎤 Voice note (${Math.floor(dur / 60)}:${String(dur % 60).padStart(2, '0')})`;
    }
    if (type === 'call_log') return cleanContent || 'Group call';
    if (type === 'image' || type === 'video') return 'Sent an attachment.';
    if (type === 'reel') return sharedReel?.caption ? `Shared a reel: ${sharedReel.caption}` : 'Shared a reel.';
    if (type === 'movie') return sharedMovie?.title ? `Shared movie: ${sharedMovie.title}` : 'Shared a movie.';
    return cleanContent || '👍';
  })().slice(0, 300);

  const messageId =
    customMessageId && /^[a-zA-Z0-9_-]{1,128}$/.test(customMessageId)
      ? customMessageId
      : makeId('gmsg');
  const msgRef = doc(db, 'groupConversations', group.id, 'messages', messageId);
  const groupRef = doc(db, 'groupConversations', group.id);
  if (customMessageId) {
    const existingMsg = await getDoc(msgRef).catch(() => null);
    if (existingMsg?.exists()) {
      return;
    }
  }
  const batch = writeBatch(db);

  const nextUnread: Record<string, number> = {};
  for (const uid of group.participantUids) {
    nextUnread[uid] = uid === sender.uid ? 0 : (group.unreadCount[uid] || 0) + 1;
  }

  batch.update(groupRef, {
    lastMessage: {
      text: previewText,
      senderId: sender.uid,
      type,
      seen: false,
      timestamp: serverTimestamp(),
    },
    unreadCount: nextUnread,
    updatedAt: serverTimestamp(),
  });

  const payload: Record<string, unknown> = {
    id: messageId,
    groupId: group.id,
    participantUids: group.participantUids.slice(0, 8),
    senderId: sender.uid,
    senderName: sender.displayName.slice(0, 40) || 'Member',
    senderAvatar: (sender.avatarUrl || '').slice(0, 1000),
    type,
    content: cleanContent,
    reactions: {},
    timestamp: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (sender.username && sender.username.trim().length >= 3) {
    payload.senderUsername = sender.username.trim().slice(0, 30);
  }
  if (mediaUrl) payload.mediaUrl = mediaUrl.slice(0, 1200);
  if (attachmentName) payload.attachmentName = attachmentName.slice(0, 200);
  if (typeof voiceDurationSec === 'number') {
    payload.voiceDurationSec = Math.max(0, Math.min(300, Math.round(voiceDurationSec)));
  }
  if (Array.isArray(voiceWaveform) && voiceWaveform.length > 0) {
    payload.voiceWaveform = voiceWaveform
      .slice(0, 48)
      .map((n) => Math.round(Math.max(0.05, Math.min(1, Number(n) || 0.2)) * 100) / 100);
  }
  if (callHistory) payload.callHistory = callHistory;
  if (sharedMovie) payload.sharedMovie = sharedMovie;
  if (sharedReel) payload.sharedReel = sharedReel;

  batch.set(msgRef, payload);

  try {
    await batch.commit();
    const otherRecipients = group.participantUids.filter((u) => u && u !== sender.uid);
    if (otherRecipients.length > 0 && type !== 'call_log') {
      void dispatchNewMessagePush({
        recipientUids: otherRecipients,
        conversationId: group.id,
        senderName: sender.displayName || 'Member',
        senderAvatar: sender.avatarUrl,
        previewText,
        isGroup: true,
        groupName: group.name,
      });
    }
    if (type === 'text' && cleanContent) {
      void createMentionNotifications({
        text: cleanContent,
        actorUid: sender.uid,
        actorName: sender.displayName,
        actorAvatarUrl: sender.avatarUrl,
        targetId: group.id,
        contextLabel: `mentioned you in ${group.name}`,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `groupConversations/${group.id}/messages/${messageId}`);
  }
}

export async function softDeleteGroupMessage(
  groupId: string,
  messageId: string
): Promise<void> {
  const path = `groupConversations/${groupId}/messages/${messageId}`;
  try {
    await updateDoc(doc(db, 'groupConversations', groupId, 'messages', messageId), {
      deleted: true,
      deletedAt: serverTimestamp(),
      content: '[Message deleted]',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markGroupConversationRead(
  group: GroupConversation,
  myUid: string
): Promise<void> {
  if ((group.unreadCount[myUid] || 0) <= 0) return;
  try {
    await updateDoc(doc(db, 'groupConversations', group.id), {
      [`unreadCount.${myUid}`]: 0,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking read receipt reset
  }
}

export async function toggleGroupMessageReaction(params: {
  groupId: string;
  message: GroupMessage;
  myUid: string;
  emoji: string;
}): Promise<void> {
  const { groupId, message, myUid, emoji } = params;
  const cleanEmoji = emoji.trim().slice(0, 16);
  if (!cleanEmoji) return;
  const nextReactions: Record<string, string> = { ...message.reactions };
  if (nextReactions[myUid] === cleanEmoji) {
    delete nextReactions[myUid];
  } else {
    nextReactions[myUid] = cleanEmoji;
  }
  try {
    await updateDoc(doc(db, 'groupConversations', groupId, 'messages', message.id), {
      reactions: nextReactions,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `groupConversations/${groupId}/messages/${message.id}`);
  }
}

