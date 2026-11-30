import {
  collection,
  doc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { resolveApiUrl } from './cloudinary';
import type { NotificationType, SubmissionRecord } from '../types/cinema';

const PUSH_TOKENS_COLLECTION = 'pushTokens';
let cachedVapidPublicKey: string | null = null;

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function stableTokenHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function fetchVapidPublicKey(): Promise<string | null> {
  if (cachedVapidPublicKey) return cachedVapidPublicKey;
  try {
    const res = await fetch(resolveApiUrl('/api/push/vapid-public-key'));
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) return null;
    const data = (await res.json()) as { publicKey?: string };
    if (typeof data.publicKey === 'string' && data.publicKey.trim()) {
      cachedVapidPublicKey = data.publicKey.trim();
      return cachedVapidPublicKey;
    }
  } catch {
    // Static host or offline — fallback to in-app notifications
  }
  return null;
}

async function getPushRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing) return existing;
    return await navigator.serviceWorker.register('/sw-music-notifications.js');
  } catch {
    try {
      return await navigator.serviceWorker.ready;
    } catch {
      return null;
    }
  }
}

export async function registerPushSubscriptionForUser(params: {
  uid: string;
  role: 'user' | 'admin';
  getIdToken: () => Promise<string | null>;
  requestPermissionIfDefault?: boolean;
}): Promise<boolean> {
  const { uid, role, getIdToken, requestPermissionIfDefault = false } = params;
  if (!uid || typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }

  let permission = Notification.permission;
  if (permission === 'default' && requestPermissionIfDefault) {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = Notification.permission;
    }
  }
  if (permission !== 'granted') {
    return false;
  }

  const registration = await getPushRegistration();
  if (!registration || !('pushManager' in registration)) {
    return false;
  }

  const publicKey = await fetchVapidPublicKey();
  if (!publicKey) {
    return false;
  }

  try {
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    const jsonSub = subscription.toJSON();
    const endpoint = typeof jsonSub.endpoint === 'string' ? jsonSub.endpoint.slice(0, 1200) : '';
    const p256dh = typeof jsonSub.keys?.p256dh === 'string' ? jsonSub.keys.p256dh.slice(0, 500) : '';
    const auth = typeof jsonSub.keys?.auth === 'string' ? jsonSub.keys.auth.slice(0, 500) : '';
    if (!endpoint) return false;

    const tokenId = `wp_${uid.slice(0, 20)}_${stableTokenHash(endpoint)}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const tokenRef = doc(db, PUSH_TOKENS_COLLECTION, tokenId);
    const tokenPath = `${PUSH_TOKENS_COLLECTION}/${tokenId}`;

    try {
      const existingSnap = await getDocFromServer(tokenRef);
      const basePayload = {
        tokenId,
        uid,
        role,
        kind: 'webpush' as const,
        token: endpoint,
        endpoint,
        p256dh,
        auth,
        userAgent: (navigator.userAgent || '').slice(0, 400),
        updatedAt: serverTimestamp(),
      };
      if (!existingSnap.exists()) {
        await setDoc(tokenRef, {
          ...basePayload,
          createdAt: serverTimestamp(),
        });
      } else {
        await setDoc(
          tokenRef,
          {
            ...basePayload,
            createdAt: existingSnap.data()?.createdAt || serverTimestamp(),
          },
          { merge: false }
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, tokenPath);
    }

    const idToken = await getIdToken();
    if (idToken) {
      void fetch(resolveApiUrl('/api/push/register'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          tokenId,
          role,
          subscription: jsonSub,
        }),
      }).catch(() => {});
    }

    return true;
  } catch (err) {
    console.warn('[Push] Failed to register Web Push subscription:', err);
    return false;
  }
}

export async function fetchAdminRecipientUids(): Promise<string[]> {
  try {
    let snap;
    try {
      snap = await getDocsFromServer(collection(db, 'adminRecipients'));
    } catch {
      snap = await getDocs(collection(db, 'adminRecipients'));
    }
    const uids = new Set<string>();
    for (const d of snap.docs) {
      const data = d.data() as { uid?: unknown };
      const uid = typeof data.uid === 'string' && data.uid.trim() ? data.uid.trim() : d.id;
      if (uid) uids.add(uid);
    }
    return Array.from(uids);
  } catch (err) {
    console.warn('[Push] Failed to load adminRecipients:', err);
    return [];
  }
}

async function dispatchServerPush(params: {
  getIdToken: () => Promise<string | null>;
  notifyAdmins?: boolean;
  targetUids?: string[];
  title: string;
  body: string;
  submissionId: string;
}): Promise<void> {
  try {
    const idToken = await params.getIdToken();
    if (!idToken) return;
    await fetch(resolveApiUrl('/api/push/notify'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        notifyAdmins: Boolean(params.notifyAdmins),
        targetUids: params.targetUids || [],
        title: params.title,
        body: params.body,
        submissionId: params.submissionId,
        url: `/?openSubmission=${encodeURIComponent(params.submissionId)}`,
      }),
    });
  } catch {
    // Non-blocking on static hosts / offline
  }
}

export async function notifyAdminsOfNewSubmission(params: {
  submission: SubmissionRecord;
  getIdToken: () => Promise<string | null>;
}): Promise<void> {
  const { submission, getIdToken } = params;
  const adminUids = await fetchAdminRecipientUids();

  const cleanHandle = submission.user_name.trim().replace(/^@+/, '') || 'member';
  const title =
    submission.type === 'music'
      ? 'New music upload'
      : submission.type === 'movie'
        ? 'New movie upload'
        : 'New movie request';
  const body =
    submission.type === 'music'
      ? `New music upload from @${cleanHandle}: ${submission.title}`
      : submission.type === 'movie'
        ? `New movie upload from @${cleanHandle}: ${submission.title}`
        : `New movie request: ${submission.title}`;

  if (adminUids.length > 0) {
    try {
      const batch = writeBatch(db);
      for (const adminUid of adminUids.slice(0, 25)) {
        const notifId = makeId('notif');
        batch.set(doc(db, 'users', adminUid, 'notifications', notifId), {
          notificationId: notifId,
          recipientUid: adminUid,
          actorUid: submission.user_id,
          actorName: submission.user_name.slice(0, 40) || 'Member',
          actorAvatarUrl: (submission.user_avatar || '').slice(0, 1000),
          type: 'submission_new' as NotificationType,
          targetId: submission.id,
          previewText: body.slice(0, 180),
          read: false,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      console.warn('[Notifications] Admin bell fan-out failed:', err);
    }
  }

  await dispatchServerPush({
    getIdToken,
    notifyAdmins: true,
    targetUids: adminUids,
    title,
    body,
    submissionId: submission.id,
  });
}

export async function notifyUserOfSubmissionDecision(params: {
  submission: SubmissionRecord;
  adminUid: string;
  adminName: string;
  adminAvatarUrl: string;
  decision: 'approved' | 'rejected';
  rejectReason?: string;
  getIdToken: () => Promise<string | null>;
}): Promise<void> {
  const { submission, adminUid, adminName, adminAvatarUrl, decision, rejectReason, getIdToken } =
    params;

  const isMusic = submission.type === 'music';
  const isMovieUpload = submission.type === 'movie';
  const typeLabel = isMusic ? 'music upload' : isMovieUpload ? 'movie upload' : 'movie request';
  const cleanReason = (rejectReason || '').trim();
  const title =
    decision === 'approved'
      ? isMusic
        ? 'Music approved!'
        : isMovieUpload
          ? 'Movie approved!'
          : 'Movie request approved!'
      : isMusic
        ? 'Music upload declined'
        : isMovieUpload
          ? 'Movie upload declined'
          : 'Movie request declined';

  const previewText =
    decision === 'approved'
      ? `approved your ${typeLabel} "${submission.title}".`
      : cleanReason
        ? `declined "${submission.title}": ${cleanReason}`
        : `declined your ${typeLabel} "${submission.title}".`;

  const body =
    decision === 'approved'
      ? `Your ${typeLabel} "${submission.title}" has been approved!`
      : cleanReason
        ? `Your ${typeLabel} "${submission.title}" was declined: ${cleanReason}`
        : `Your ${typeLabel} "${submission.title}" was declined.`;

  const notifId = makeId('notif');
  const notifRef = doc(db, 'users', submission.user_id, 'notifications', notifId);
  try {
    const batch = writeBatch(db);
    batch.set(notifRef, {
      notificationId: notifId,
      recipientUid: submission.user_id,
      actorUid: adminUid,
      actorName: adminName.slice(0, 40) || 'Admin',
      actorAvatarUrl: (adminAvatarUrl || '').slice(0, 1000),
      type: (decision === 'approved'
        ? 'submission_approved'
        : 'submission_rejected') as NotificationType,
      targetId: submission.id,
      previewText: previewText.slice(0, 180),
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    console.warn('[Notifications] User decision bell notification failed:', err);
  }

  await dispatchServerPush({
    getIdToken,
    notifyAdmins: false,
    targetUids: [submission.user_id],
    title,
    body,
    submissionId: submission.id,
  });
}
