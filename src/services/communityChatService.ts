import {
  collection,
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
import { auth, db } from '../lib/firebase';
import type { ChatMessage, ChatRoomId } from '../types/cinema';

const COLLECTION_NAME = 'communityMessages';

function toIsoTimestamp(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
  }
  if (typeof val === 'number') {
    return new Date(val).toISOString();
  }
  if (typeof (val as Timestamp).toMillis === 'function') {
    return new Date((val as Timestamp).toMillis()).toISOString();
  }
  return new Date().toISOString();
}

export function mapCommunityMessageDoc(id: string, d: Record<string, unknown>): ChatMessage {
  const rawRoom = String(d.room || 'general');
  const room: ChatRoomId =
    rawRoom === 'requests' || rawRoom === 'drops' ? rawRoom : 'general';

  const rawReactions =
    d.reactions && typeof d.reactions === 'object'
      ? (d.reactions as Record<string, unknown>)
      : {};
  const reactions: Record<string, string[]> = {};
  for (const [emoji, list] of Object.entries(rawReactions)) {
    if (Array.isArray(list)) {
      const clean = list.filter((u): u is string => typeof u === 'string');
      if (clean.length > 0) reactions[emoji] = clean;
    }
  }

  return {
    id: typeof d.id === 'string' && d.id ? d.id : id,
    room,
    userId: String(d.userId || ''),
    username: String(d.username || 'Member').slice(0, 60),
    authorUsername:
      typeof d.authorUsername === 'string' && d.authorUsername.trim()
        ? d.authorUsername.trim().slice(0, 30)
        : undefined,
    text: d.deleted === true ? '[Message deleted]' : String(d.text || ''),
    deleted: d.deleted === true,
    likedBy: Array.isArray(d.likedBy) ? d.likedBy.map(String) : [],
    reactions,
    timestamp: toIsoTimestamp(d.createdAt),
  };
}

export { mergeCommunitySnapshots } from '../utils/communitySnapshot';

export function subscribeCommunityMessages(
  room: ChatRoomId,
  onMessages: (messages: ChatMessage[]) => void,
  onError?: (err: unknown) => void
): () => void {
  let active = true;
  let fallbackUnsub: (() => void) | null = null;

  const emitSnap = (docs: Array<{ id: string; data: () => Record<string, unknown> }>) => {
    if (!active) return;
    const items = docs
      .map((d) => mapCommunityMessageDoc(d.id, d.data()))
      .sort((a, b) => (Date.parse(a.timestamp) || 0) - (Date.parse(b.timestamp) || 0));
    const currentUid = auth.currentUser?.uid || '';
    const fromOtherUsers = currentUid
      ? items.filter((m) => m.userId !== currentUid).length
      : items.length;
    console.info(
      `[CommunityChat listener] path=${COLLECTION_NAME} room=${room} totalDocs=${items.length} fromOtherUsers=${fromOtherUsers}`
    );
    onMessages(items);
  };

  // Query strictly by room (NO userId filter!) ordered oldest -> newest
  const primaryQ = query(
    collection(db, COLLECTION_NAME),
    where('room', '==', room),
    orderBy('createdAt', 'asc'),
    limit(200)
  );

  const primaryUnsub = onSnapshot(
    primaryQ,
    (snap) => {
      emitSnap(snap.docs as unknown as Array<{ id: string; data: () => Record<string, unknown> }>);
    },
    (err) => {
      const code = (err as { code?: string })?.code || '';
      if (code === 'failed-precondition') {
        console.warn(
          `[CommunityChat listener] Index building for ${COLLECTION_NAME}(room, createdAt); using fallback query.`
        );
        const fallbackQ = query(
          collection(db, COLLECTION_NAME),
          where('room', '==', room),
          limit(200)
        );
        fallbackUnsub = onSnapshot(
          fallbackQ,
          (snap) => {
            emitSnap(snap.docs as unknown as Array<{ id: string; data: () => Record<string, unknown> }>);
          },
          (fallbackErr) => {
            console.error('[CommunityChat listener] Fallback error:', fallbackErr);
            onError?.(fallbackErr);
          }
        );
        return;
      }
      console.error('[CommunityChat listener] Snapshot error:', err);
      onError?.(err);
    }
  );

  return () => {
    active = false;
    primaryUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function sendCommunityMessageToFirestore(params: {
  id: string;
  room: ChatRoomId;
  userId: string;
  username: string;
  authorUsername?: string;
  text: string;
}): Promise<void> {
  const cleanId = params.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const cleanText = params.text.trim().slice(0, 1000);
  if (!cleanId || !cleanText) return;

  const payload: Record<string, unknown> = {
    id: cleanId,
    room: params.room,
    userId: params.userId,
    username: params.username.trim().slice(0, 60) || 'Member',
    text: cleanText,
    likedBy: [],
    reactions: {},
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.authorUsername && params.authorUsername.trim().length >= 3) {
    payload.authorUsername = params.authorUsername.trim().slice(0, 30);
  }

  await setDoc(doc(db, COLLECTION_NAME, cleanId), payload);
}

export async function softDeleteCommunityMessage(messageId: string): Promise<void> {
  await updateDoc(doc(db, COLLECTION_NAME, messageId), {
    deleted: true,
    deletedAt: serverTimestamp(),
    text: '[Message deleted]',
    updatedAt: serverTimestamp(),
  });
}

export async function toggleCommunityMessageLikeFirestore(
  message: ChatMessage,
  uid: string
): Promise<void> {
  const liked = Array.isArray(message.likedBy) ? message.likedBy : [];
  const next = liked.includes(uid)
    ? liked.filter((id) => id !== uid)
    : [...liked, uid].slice(0, 500);
  await updateDoc(doc(db, COLLECTION_NAME, message.id), {
    likedBy: next,
    updatedAt: serverTimestamp(),
  });
}

export async function toggleCommunityMessageReactionFirestore(
  message: ChatMessage,
  uid: string,
  emoji: string
): Promise<void> {
  const cleanEmoji = emoji.trim().slice(0, 16);
  if (!cleanEmoji) return;
  const nextReactions: Record<string, string[]> = { ...(message.reactions || {}) };
  const current = Array.isArray(nextReactions[cleanEmoji]) ? nextReactions[cleanEmoji] : [];
  if (current.includes(uid)) {
    const filtered = current.filter((u) => u !== uid);
    if (filtered.length > 0) {
      nextReactions[cleanEmoji] = filtered;
    } else {
      delete nextReactions[cleanEmoji];
    }
  } else {
    if (Object.keys(nextReactions).length >= 24 && !(cleanEmoji in nextReactions)) {
      return;
    }
    nextReactions[cleanEmoji] = [...current, uid].slice(0, 200);
  }
  await updateDoc(doc(db, COLLECTION_NAME, message.id), {
    reactions: nextReactions,
    updatedAt: serverTimestamp(),
  });
}
