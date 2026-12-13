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
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { app, db, getFreshIdToken, handleFirestoreError, OperationType } from '../lib/firebase';
import { resolveApiUrl } from './cloudinary';
import type { NotificationType, SubmissionRecord } from '../types/cinema';

export interface PushDiagnosticsSnapshot {
  permission: NotificationPermission | 'unsupported';
  fcmToken: string | null;
  fcmTokenSaved: boolean;
  webPushSubscribed: boolean;
  swRegistered: boolean;
  swScope: string | null;
  vapidConfigured: boolean;
  lastPushError: string | null;
  updatedAt: number;
}

const PUSH_TOKENS_COLLECTION = 'pushTokens';
let cachedVapidPublicKey: string | null = null;
let fcmTokenSavedFlag = false;
const fcmStatusListeners = new Set<(saved: boolean) => void>();
const pushDiagnosticsListeners = new Set<(diag: PushDiagnosticsSnapshot) => void>();

function readCurrentPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return window.Notification.permission;
}

let pushDiagnosticsState: PushDiagnosticsSnapshot = {
  permission: readCurrentPermission(),
  fcmToken: null,
  fcmTokenSaved: false,
  webPushSubscribed: false,
  swRegistered: false,
  swScope: null,
  vapidConfigured: Boolean((import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim()),
  lastPushError: null,
  updatedAt: Date.now(),
};

function updatePushDiagnostics(patch: Partial<PushDiagnosticsSnapshot>): void {
  pushDiagnosticsState = {
    ...pushDiagnosticsState,
    ...patch,
    permission: patch.permission ?? readCurrentPermission(),
    vapidConfigured: Boolean((import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim()),
    updatedAt: Date.now(),
  };
  pushDiagnosticsListeners.forEach((cb) => {
    try {
      cb(pushDiagnosticsState);
    } catch {
      // Ignore listener error
    }
  });
}

export function getPushDiagnosticsSnapshot(): PushDiagnosticsSnapshot {
  return {
    ...pushDiagnosticsState,
    permission: readCurrentPermission(),
  };
}

export function subscribePushDiagnostics(
  listener: (diag: PushDiagnosticsSnapshot) => void
): () => void {
  pushDiagnosticsListeners.add(listener);
  listener(getPushDiagnosticsSnapshot());
  return () => {
    pushDiagnosticsListeners.delete(listener);
  };
}

function notifyFcmTokenSaved(saved: boolean): void {
  updatePushDiagnostics({ fcmTokenSaved: saved });
  if (fcmTokenSavedFlag === saved) return;
  fcmTokenSavedFlag = saved;
  fcmStatusListeners.forEach((cb) => {
    try {
      cb(saved);
    } catch {
      // Ignore listener error
    }
  });
}

export function getFcmTokenSavedStatus(): boolean {
  return fcmTokenSavedFlag;
}

export function subscribeFcmTokenStatus(listener: (saved: boolean) => void): () => void {
  fcmStatusListeners.add(listener);
  listener(fcmTokenSavedFlag);
  return () => {
    fcmStatusListeners.delete(listener);
  };
}

export async function refreshFcmTokenSavedStatus(uid: string | null): Promise<boolean> {
  if (!uid) {
    updatePushDiagnostics({ fcmToken: null });
    notifyFcmTokenSaved(false);
    return false;
  }
  try {
    const snap = await getDocsFromServer(collection(db, 'users', uid, 'fcmTokens')).catch(() =>
      getDocs(collection(db, 'users', uid, 'fcmTokens'))
    );
    const validDoc = snap.docs.find((d) => {
      const tokenVal = (d.data() as { token?: unknown })?.token;
      return typeof tokenVal === 'string' && tokenVal.trim().length > 0;
    });
    const hasToken = Boolean(validDoc);
    const existingToken =
      validDoc && typeof (validDoc.data() as { token?: unknown })?.token === 'string'
        ? String((validDoc.data() as { token: string }).token)
        : null;
    if (existingToken && !pushDiagnosticsState.fcmToken) {
      updatePushDiagnostics({ fcmToken: existingToken });
    }
    notifyFcmTokenSaved(hasToken);
    return hasToken;
  } catch (err) {
    const code = getFirebaseErrorCode(err);
    console.warn('[Push] refreshFcmTokenSavedStatus failed:', code);
    updatePushDiagnostics({ lastPushError: `Token status check failed (${code})` });
    return fcmTokenSavedFlag;
  }
}

export function getFirebaseErrorCode(err: unknown): string {
  if (err && typeof err === 'object') {
    const rec = err as { code?: unknown; status?: unknown };
    if (typeof rec.code === 'string' && rec.code.trim()) return rec.code.trim();
    if (typeof rec.code === 'number') return String(rec.code);
    if (typeof rec.status === 'number') return `http-${rec.status}`;
  }
  return 'unknown-error';
}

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

function resolveApiBaseOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  const resolved = resolveApiUrl('/api/decline-call');
  return resolved.replace(/\/api\/decline-call$/, '');
}

export async function syncAuthTokenToServiceWorkers(params: {
  uid: string | null;
  idToken: string | null;
}): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const payload = params.idToken
      ? {
          type: 'TEMPLE_SET_AUTH_TOKEN',
          uid: params.uid || '',
          idToken: params.idToken,
          apiBaseUrl: resolveApiBaseOrigin(),
        }
      : { type: 'TEMPLE_CLEAR_AUTH_TOKEN' };

    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage(payload);
    }
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const reg of regs) {
      reg.active?.postMessage(payload);
      reg.waiting?.postMessage(payload);
    }
  } catch (err) {
    console.warn('[Push] Failed syncing auth token to SW:', getFirebaseErrorCode(err), err);
  }
}

export async function closeIncomingCallNotificationInSw(callId: string): Promise<void> {
  if (!callId || typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const tag = `incoming-call-${callId}`;
  try {
    const payload = { type: 'TEMPLE_CLOSE_CALL_NOTIFICATION', callId };
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage(payload);
    }
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const reg of regs) {
      reg.active?.postMessage(payload);
      if (typeof reg.getNotifications === 'function') {
        const list = await reg.getNotifications({ tag }).catch(() => []);
        list.forEach((n) => n.close());
      }
    }
  } catch (err) {
    console.warn('[Push] Failed closing SW call notification:', getFirebaseErrorCode(err), err);
  }
}

export async function fetchVapidPublicKey(): Promise<string | null> {
  if (cachedVapidPublicKey) return cachedVapidPublicKey;
  try {
    const res = await fetch('/api/push/vapid-public-key');
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) return null;
    const data = (await res.json()) as { publicKey?: string };
    if (typeof data.publicKey === 'string' && data.publicKey.trim()) {
      cachedVapidPublicKey = data.publicKey.trim();
      return cachedVapidPublicKey;
    }
  } catch (err) {
    console.warn('[Push] fetchVapidPublicKey failed:', getFirebaseErrorCode(err));
  }
  return null;
}

async function getPushRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    // Prefer VitePWA's root /sw.js (which already imports /sw-music-notifications.js) so we never race or hijack / scope
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing) return existing;
    const readyPromise = navigator.serviceWorker.ready.catch(() => null);
    const timed = new Promise<ServiceWorkerRegistration | null>((resolve) =>
      window.setTimeout(() => resolve(null), 1500)
    );
    const readyReg = await Promise.race([readyPromise, timed]);
    if (readyReg) return readyReg;
    if (import.meta.env.DEV) {
      return await navigator.serviceWorker.register('/sw-music-notifications.js', { scope: '/' });
    }
    return null;
  } catch (err) {
    console.warn('[Push] Root SW lookup failed:', getFirebaseErrorCode(err));
    return null;
  }
}

async function getFcmServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    // Dedicated scope /firebase-cloud-messaging-push-scope prevents any scope collision with VitePWA /sw.js at /
    const reg = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
      scope: '/firebase-cloud-messaging-push-scope',
    });
    updatePushDiagnostics({
      swRegistered: true,
      swScope: reg.scope || '/firebase-cloud-messaging-push-scope',
    });
    return reg;
  } catch (err) {
    const code = getFirebaseErrorCode(err);
    const msg = err instanceof Error ? err.message : code;
    console.warn('[Push] Failed registering firebase-messaging-sw.js:', code, err);
    updatePushDiagnostics({
      swRegistered: false,
      lastPushError: `SW registration failed (${code}): ${msg}`,
    });
    return null;
  }
}

async function persistPushTokenDoc(params: {
  tokenId: string;
  uid: string;
  role: 'user' | 'admin';
  kind: 'webpush' | 'fcm';
  token: string;
  endpoint?: string;
  p256dh?: string;
  auth?: string;
}): Promise<void> {
  const tokenRef = doc(db, PUSH_TOKENS_COLLECTION, params.tokenId);
  const tokenPath = `${PUSH_TOKENS_COLLECTION}/${params.tokenId}`;
  try {
    const existingSnap = await getDocFromServer(tokenRef);
    const basePayload = {
      tokenId: params.tokenId,
      uid: params.uid,
      role: params.role,
      kind: params.kind,
      token: params.token.slice(0, 2000),
      ...(params.endpoint ? { endpoint: params.endpoint.slice(0, 1200) } : {}),
      ...(params.p256dh ? { p256dh: params.p256dh.slice(0, 500) } : {}),
      ...(params.auth ? { auth: params.auth.slice(0, 500) } : {}),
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
    console.error('[Push] Firestore pushTokens write failed:', getFirebaseErrorCode(err), err);
    handleFirestoreError(err, OperationType.WRITE, tokenPath);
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
    updatePushDiagnostics({
      permission: 'unsupported',
      lastPushError: 'Browser Notifications API is not supported in this context.',
    });
    return false;
  }

  const idTokenForSw = await getIdToken().catch(() => null);
  if (idTokenForSw) {
    void syncAuthTokenToServiceWorkers({ uid, idToken: idTokenForSw });
  }

  let permission = Notification.permission;
  if (permission === 'default' && requestPermissionIfDefault) {
    try {
      permission = await Notification.requestPermission();
    } catch (err) {
      const code = getFirebaseErrorCode(err);
      console.warn('[Push] Notification.requestPermission failed:', code);
      updatePushDiagnostics({ lastPushError: `Permission request failed (${code})` });
      permission = Notification.permission;
    }
  }
  updatePushDiagnostics({ permission });
  if (permission !== 'granted') {
    if (permission === 'denied') {
      updatePushDiagnostics({
        lastPushError: 'Notifications are blocked in browser settings.',
      });
    }
    return false;
  }

  let fcmRegistered = false;
  let webPushRegistered = false;

  // 1) Register Firebase Cloud Messaging (firebase-messaging-sw.js)
  try {
    const messagingSupported = await isSupported().catch(() => false);
    const fcmSwReg = await getFcmServiceWorkerRegistration();
    if (!messagingSupported) {
      updatePushDiagnostics({
        lastPushError:
          'Firebase Cloud Messaging is not supported on this browser (on iPhone, install to Home Screen first).',
      });
    } else if (fcmSwReg) {
      const messaging = getMessaging(app);
      const envVapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim();
      const fcmToken = await getToken(messaging, {
        serviceWorkerRegistration: fcmSwReg,
        ...(envVapidKey ? { vapidKey: envVapidKey } : {}),
      });
      if (fcmToken) {
        updatePushDiagnostics({ fcmToken, lastPushError: null });
        const fcmTokenId = `fcm_${uid.slice(0, 20)}_${stableTokenHash(fcmToken)}`.replace(
          /[^a-zA-Z0-9_-]/g,
          '_'
        );
        await persistPushTokenDoc({
          tokenId: fcmTokenId,
          uid,
          role,
          kind: 'fcm',
          token: fcmToken,
        });

        // Persist canonical per-user token doc at users/{uid}/fcmTokens/{tokenId}
        const userTokenRef = doc(db, 'users', uid, 'fcmTokens', fcmTokenId);
        try {
          const existingUserToken = await getDocFromServer(userTokenRef).catch(() => null);
          await setDoc(
            userTokenRef,
            {
              tokenId: fcmTokenId,
              uid,
              token: fcmToken.slice(0, 2000),
              platform: 'web',
              userAgent: (navigator.userAgent || '').slice(0, 400),
              updatedAt: serverTimestamp(),
              createdAt:
                existingUserToken?.exists() && existingUserToken.data()?.createdAt
                  ? existingUserToken.data()?.createdAt
                  : serverTimestamp(),
            },
            { merge: false }
          );
          notifyFcmTokenSaved(true);
        } catch (userTokenErr) {
          const code = getFirebaseErrorCode(userTokenErr);
          console.error('[Push] users/{uid}/fcmTokens write failed:', code, userTokenErr);
          updatePushDiagnostics({ lastPushError: `Could not save FCM token (${code})` });
        }
        fcmRegistered = true;
      } else {
        updatePushDiagnostics({
          lastPushError: envVapidKey
            ? 'FCM getToken() returned an empty token.'
            : 'Missing VITE_FIREBASE_VAPID_KEY (Firebase Web Push certificate key).',
        });
      }
    }
  } catch (err) {
    const code = getFirebaseErrorCode(err);
    const msg = err instanceof Error ? err.message : code;
    console.warn('[Push] FCM registration failed:', code, err);
    updatePushDiagnostics({
      lastPushError: `FCM registration error (${code}): ${msg}`,
    });
  }

  // 2) Optional Web Push fallback ONLY when FCM is unavailable or unconfigured
  const hasFcmPublicKey = Boolean((import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim());
  if (!fcmRegistered && !hasFcmPublicKey) {
    const registration = await getPushRegistration();
    const publicKey = await fetchVapidPublicKey();
    if (registration && 'pushManager' in registration && publicKey) {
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

        if (endpoint) {
          const tokenId = `wp_${uid.slice(0, 20)}_${stableTokenHash(endpoint)}`.replace(
            /[^a-zA-Z0-9_-]/g,
            '_'
          );
          await persistPushTokenDoc({
            tokenId,
            uid,
            role,
            kind: 'webpush',
            token: endpoint,
            endpoint,
            p256dh,
            auth,
          });

          const idToken = await getIdToken();
          if (idToken) {
            void fetch('/api/push/register', {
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
            }).catch((err) => {
              console.warn('[Push] /api/push/register failed:', getFirebaseErrorCode(err));
            });
          }
          webPushRegistered = true;
          updatePushDiagnostics({ webPushSubscribed: true });
        }
      } catch (err) {
        console.warn('[Push] Web Push subscription failed:', getFirebaseErrorCode(err), err);
      }
    }
  }

  return fcmRegistered || webPushRegistered;
}

export async function enableCallNotifications(params: {
  uid: string;
  role: 'user' | 'admin';
  getIdToken: () => Promise<string | null>;
}): Promise<{
  ok: boolean;
  permission: NotificationPermission | 'unsupported';
  fcmToken: string | null;
  error: string | null;
}> {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('temple:unlock-call-audio'));
  }

  const ok = await registerPushSubscriptionForUser({
    uid: params.uid,
    role: params.role,
    getIdToken: params.getIdToken,
    requestPermissionIfDefault: true,
  });

  const diag = getPushDiagnosticsSnapshot();
  return {
    ok,
    permission: diag.permission,
    fcmToken: diag.fcmToken,
    error: ok ? null : diag.lastPushError,
  };
}

export function subscribeForegroundFcmCallMessages(
  onCallEnded: (callId: string) => void
): () => void {
  let cancelled = false;
  let unsub: (() => void) | null = null;

  void isSupported()
    .then((supported) => {
      if (!supported || cancelled) return;
      const messaging = getMessaging(app);
      unsub = onMessage(messaging, (payload) => {
        const data = (payload.data || {}) as Record<string, string>;
        const msgType = data.type || data.kind || '';
        const callId = data.callId || '';
        if (msgType === 'call_ended' && callId) {
          void closeIncomingCallNotificationInSw(callId);
          onCallEnded(callId);
        }
      });
    })
    .catch((err) => {
      console.warn('[Push] Foreground FCM listener failed:', getFirebaseErrorCode(err));
    });

  return () => {
    cancelled = true;
    unsub?.();
  };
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
    console.warn('[Push] Failed to load adminRecipients:', getFirebaseErrorCode(err), err);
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
  } catch (err) {
    console.warn('[Push] dispatchServerPush failed:', getFirebaseErrorCode(err));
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
      console.warn('[Notifications] Admin bell fan-out failed:', getFirebaseErrorCode(err), err);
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
    console.warn('[Notifications] User decision bell notification failed:', getFirebaseErrorCode(err), err);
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

export async function dispatchNewMessagePush(params: {
  recipientUids: string[];
  conversationId: string;
  senderName: string;
  senderAvatar?: string;
  previewText: string;
  isGroup?: boolean;
  groupName?: string;
}): Promise<void> {
  if (params.recipientUids.length === 0) return;
  try {
    const idToken = await getFreshIdToken();
    if (!idToken) return;
    await fetch(resolveApiUrl('/api/messages/push'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        recipientUids: params.recipientUids,
        conversationId: params.conversationId,
        senderName: params.senderName,
        senderAvatar: params.senderAvatar || '',
        previewText: params.previewText,
        isGroup: Boolean(params.isGroup),
        groupName: params.groupName || '',
      }),
    });
  } catch (err) {
    console.warn('[Push] dispatchNewMessagePush failed:', getFirebaseErrorCode(err));
  }
}

export async function showBrowserMessageNotification(params: {
  senderUid: string;
  senderName: string;
  senderAvatar?: string;
  previewText: string;
  conversationId: string;
  isGroup?: boolean;
  groupName?: string;
  onSelectChat?: () => void;
}): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (window.Notification.permission !== 'granted') return;

  const title =
    params.isGroup && params.groupName
      ? `${params.senderName} · ${params.groupName}`
      : `New message from ${params.senderName}`;
  const cleanPreview = params.previewText.replace(/\s+/g, ' ').trim().slice(0, 140);
  const body = cleanPreview
    ? `You received a message on Temple Cinema: "${cleanPreview}"`
    : `${params.senderName} sent you a message on Temple Cinema.`;
  const tag = `temple-msg-${params.conversationId || params.senderUid}`;

  try {
    if ('serviceWorker' in navigator) {
      const reg =
        (await navigator.serviceWorker.getRegistration('/').catch(() => null)) ||
        (await navigator.serviceWorker.getRegistration().catch(() => null));
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: params.senderAvatar || '/app-icon.jpg',
          badge: '/app-icon.jpg',
          tag,
          data: {
            type: 'new_message',
            kind: 'new_message',
            senderUid: params.senderUid,
            conversationId: params.conversationId,
            isGroup: Boolean(params.isGroup),
            url: params.isGroup
              ? `/?openGroup=${encodeURIComponent(params.conversationId)}`
              : `/?openChat=${encodeURIComponent(params.senderUid)}`,
          },
        });
        return;
      }
    }

    const notif = new window.Notification(title, {
      body,
      icon: params.senderAvatar || '/app-icon.jpg',
      tag,
    });
    notif.onclick = () => {
      window.focus();
      params.onSelectChat?.();
      notif.close();
    };
  } catch {
    // Ignore browser restriction in headless/private windows
  }
}

export async function showBrowserIncomingCallNotification(params: {
  callId: string;
  callerName: string;
  callerAvatar?: string;
  mode: 'audio' | 'video';
  isGroup?: boolean;
  groupName?: string;
  onFocusCall?: () => void;
}): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (window.Notification.permission !== 'granted') return;

  const kindWord = params.mode === 'video' ? 'video' : 'voice';
  const title =
    params.isGroup && params.groupName
      ? `${params.groupName} — Incoming ${kindWord} call from ${params.callerName}`
      : `Incoming ${kindWord} call from ${params.callerName}`;
  const body = 'Tap Accept to answer or open Temple Cinema';
  const tag = `incoming-call-${params.callId}`;
  const targetUrl = `/?call=${encodeURIComponent(params.callId)}`;

  try {
    if ('serviceWorker' in navigator) {
      const reg =
        (await navigator.serviceWorker.getRegistration('/').catch(() => null)) ||
        (await navigator.serviceWorker.getRegistration().catch(() => null));
      if (reg && typeof reg.showNotification === 'function') {
        const swOptions: NotificationOptions & {
          vibrate?: number[];
          renotify?: boolean;
          actions?: Array<{ action: string; title: string }>;
        } = {
          body,
          icon: params.callerAvatar || '/app-icon.jpg',
          badge: '/app-icon.jpg',
          tag,
          requireInteraction: true,
          renotify: true,
          vibrate: [300, 200, 300, 200, 300],
          data: {
            type: 'incoming_call',
            kind: 'incoming_call',
            callId: params.callId,
            channel: params.callId,
            mode: params.mode,
            callType: params.mode === 'video' ? 'video' : 'voice',
            isGroup: Boolean(params.isGroup),
            url: targetUrl,
          },
          actions: [
            { action: 'accept', title: 'Accept' },
            { action: 'decline', title: 'Decline' },
          ],
        };
        await reg.showNotification(title, swOptions);
        return;
      }
    }

    const notif = new window.Notification(title, {
      body,
      icon: params.callerAvatar || '/app-icon.jpg',
      tag,
      requireInteraction: true,
    });
    notif.onclick = () => {
      window.focus();
      params.onFocusCall?.();
      notif.close();
    };
  } catch {
    // Ignore browser restriction in headless/private windows
  }
}


