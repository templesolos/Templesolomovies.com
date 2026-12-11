import fs from 'fs';
import path from 'path';
import * as webPush from 'web-push';
import {
  FieldValue,
  getAdminAuth,
  getAdminDb,
  getAdminMessaging,
  getErrorCode,
  hasServiceAccountCredentials,
} from './firebaseAdmin.ts';

const VALID_CALL_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const RINGING_STATUSES = new Set(['ringing', 'ringing_outgoing']);
const RING_DURATION_MS = 30_000;
const RING_INTERVAL_MS = 5_000;

const activeRingLoops = new Set<string>();
let vapidConfigured = false;
let vapidTriedInit = false;

export interface WebPushFallbackSubscription {
  uid: string;
  subscription: webPush.PushSubscription;
}

export interface ApiHandlerResult {
  status: number;
  body: Record<string, unknown>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureVapidConfigured(): boolean {
  if (vapidConfigured) return true;
  if (vapidTriedInit) return false;
  vapidTriedInit = true;

  let publicKey = process.env.VAPID_PUBLIC_KEY?.trim() || '';
  let privateKey = process.env.VAPID_PRIVATE_KEY?.trim() || '';

  if (!publicKey || !privateKey) {
    try {
      const storageDir = process.env.VAULT_STORAGE_DIR
        ? path.resolve(process.env.VAULT_STORAGE_DIR)
        : process.env.STORAGE_DIR
          ? path.resolve(process.env.STORAGE_DIR)
          : path.join(process.cwd(), 'storage');
      const vapidPath = path.join(storageDir, 'vapid.json');
      if (fs.existsSync(vapidPath)) {
        const parsed = JSON.parse(fs.readFileSync(vapidPath, 'utf-8')) as {
          publicKey?: string;
          privateKey?: string;
        };
        publicKey = parsed.publicKey?.trim() || '';
        privateKey = parsed.privateKey?.trim() || '';
      }
    } catch (err) {
      console.warn('[CallsPush] Could not load storage/vapid.json:', getErrorCode(err));
    }
  }

  if (!publicKey || !privateKey) {
    return false;
  }

  try {
    const contactEmail = (process.env.ADMIN_EMAIL || 'madubachigozie00@gmail.com').trim();
    webPush.setVapidDetails(`mailto:${contactEmail}`, publicKey, privateKey);
    vapidConfigured = true;
    return true;
  } catch (err) {
    console.warn('[CallsPush] Failed to configure VAPID:', getErrorCode(err));
    return false;
  }
}

interface ClientFirebaseMeta {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
}

let cachedClientMeta: ClientFirebaseMeta | null = null;

function getClientFirebaseMeta(): ClientFirebaseMeta {
  if (cachedClientMeta) return cachedClientMeta;
  let parsed: ClientFirebaseMeta = {};
  try {
    const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as ClientFirebaseMeta;
    }
  } catch {
    // Ignore file read error
  }
  cachedClientMeta = {
    apiKey: process.env.FIREBASE_API_KEY?.trim() || process.env.VITE_FIREBASE_API_KEY?.trim() || parsed.apiKey,
    projectId: process.env.FIREBASE_PROJECT_ID?.trim() || parsed.projectId || 'gen-lang-client-0144122586',
    firestoreDatabaseId:
      process.env.FIREBASE_DATABASE_ID?.trim() ||
      parsed.firestoreDatabaseId ||
      'ai-studio-templesolosmovie-0be6ede1-dda3-4eec-9c1c-ccbe322a4530',
  };
  return cachedClientMeta;
}

function decodeFirestoreRestValue(val: unknown): unknown {
  if (!val || typeof val !== 'object') return undefined;
  const v = val as Record<string, unknown>;
  if ('stringValue' in v) return String(v.stringValue ?? '');
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return String(v.timestampValue ?? '');
  if ('arrayValue' in v) {
    const arr = (v.arrayValue as { values?: unknown[] })?.values;
    return Array.isArray(arr) ? arr.map((item) => decodeFirestoreRestValue(item)) : [];
  }
  if ('mapValue' in v) {
    const fields = (v.mapValue as { fields?: Record<string, unknown> })?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, raw] of Object.entries(fields)) {
      out[k] = decodeFirestoreRestValue(raw);
    }
    return out;
  }
  return undefined;
}

async function fetchCallDocViaRest(
  callId: string,
  bearerToken: string
): Promise<Record<string, unknown> | null> {
  const { projectId, firestoreDatabaseId } = getClientFirebaseMeta();
  if (!projectId || !firestoreDatabaseId || !bearerToken) return null;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/calls/${encodeURIComponent(callId)}`;
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { fields?: Record<string, unknown> };
    if (!json.fields) return null;
    const out: Record<string, unknown> = {};
    for (const [k, raw] of Object.entries(json.fields)) {
      out[k] = decodeFirestoreRestValue(raw);
    }
    return out;
  } catch {
    return null;
  }
}

async function patchCallStatusViaRest(
  callId: string,
  status: string,
  bearerToken: string
): Promise<boolean> {
  const { projectId, firestoreDatabaseId } = getClientFirebaseMeta();
  if (!projectId || !firestoreDatabaseId || !bearerToken) return false;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/calls/${encodeURIComponent(callId)}?updateMask.fieldPaths=status&updateMask.fieldPaths=updatedAt`;
  try {
    const resp = await fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          status: { stringValue: status },
          updatedAt: { timestampValue: new Date().toISOString() },
        },
      }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  return token || null;
}

export async function verifyFirebaseBearerUser(
  authHeader: string | undefined
): Promise<{ uid: string; email?: string; name?: string } | null> {
  const token = extractBearerToken(authHeader);
  if (!token) return null;
  try {
    const decoded = await getAdminAuth().verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email,
      name: typeof decoded.name === 'string' ? decoded.name : undefined,
    };
  } catch (err) {
    const { apiKey } = getClientFirebaseMeta();
    if (apiKey) {
      try {
        const lookupResp = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken: token }),
          }
        );
        if (lookupResp.ok) {
          const payload = (await lookupResp.json()) as {
            users?: Array<{ localId?: string; email?: string; displayName?: string }>;
          };
          const user = payload.users?.[0];
          if (user?.localId) {
            return {
              uid: user.localId,
              email: user.email,
              name: user.displayName,
            };
          }
        }
      } catch {
        // Ignore REST lookup error and fall through
      }
    }
    console.error('[CallsAuth] verifyIdToken failed:', getErrorCode(err));
    return null;
  }
}

interface RecipientTokens {
  fcmTokens: Array<{ docPath: string; token: string }>;
  webPushSubs: Array<{ docId?: string; subscription: webPush.PushSubscription }>;
}

async function fetchRecipientTokens(
  recipientUids: string[],
  fallbackSubs: WebPushFallbackSubscription[] = []
): Promise<RecipientTokens> {
  const fcmTokens: Array<{ docPath: string; token: string }> = [];
  const webPushSubs: Array<{ docId?: string; subscription: webPush.PushSubscription }> = [];
  const seenEndpoints = new Set<string>();
  const seenFcm = new Set<string>();

  if (recipientUids.length === 0) {
    return { fcmTokens, webPushSubs };
  }

  try {
    const db = getAdminDb();

    // 1) Primary source: users/{uid}/fcmTokens subcollection
    await Promise.all(
      recipientUids.map(async (uid) => {
        try {
          const userTokensSnap = await db
            .collection('users')
            .doc(uid)
            .collection('fcmTokens')
            .get();
          for (const d of userTokensSnap.docs) {
            const data = d.data() as Record<string, unknown>;
            const token = typeof data.token === 'string' ? data.token.trim() : '';
            if (token && !seenFcm.has(token)) {
              seenFcm.add(token);
              fcmTokens.push({
                docPath: `users/${uid}/fcmTokens/${d.id}`,
                token,
              });
            }
          }
        } catch (err) {
          console.warn(
            `[CallsPush] Failed loading users/${uid}/fcmTokens:`,
            getErrorCode(err)
          );
        }
      })
    );

    // 2) Legacy / shared source: pushTokens collection (FCM + WebPush VAPID)
    const uidChunks: string[][] = [];
    for (let i = 0; i < recipientUids.length; i += 10) {
      uidChunks.push(recipientUids.slice(i, i + 10));
    }

    for (const chunk of uidChunks) {
      const snap = await db.collection('pushTokens').where('uid', 'in', chunk).get();
      for (const d of snap.docs) {
        const data = d.data() as Record<string, unknown>;
        const kind = String(data.kind || '');
        if (kind === 'fcm') {
          const token = typeof data.token === 'string' ? data.token.trim() : '';
          if (token && !seenFcm.has(token)) {
            seenFcm.add(token);
            fcmTokens.push({ docPath: `pushTokens/${d.id}`, token });
          }
        } else if (kind === 'webpush') {
          const endpoint = typeof data.endpoint === 'string' ? data.endpoint.trim() : '';
          const p256dh = typeof data.p256dh === 'string' ? data.p256dh.trim() : '';
          const auth = typeof data.auth === 'string' ? data.auth.trim() : '';
          if (endpoint && p256dh && auth && !seenEndpoints.has(endpoint)) {
            seenEndpoints.add(endpoint);
            webPushSubs.push({
              docId: d.id,
              subscription: { endpoint, keys: { p256dh, auth } },
            });
          }
        }
      }
    }
  } catch (err) {
    console.error('[CallsPush] Failed to load pushTokens:', getErrorCode(err), err);
  }

  for (const item of fallbackSubs) {
    if (!recipientUids.includes(item.uid)) continue;
    const ep = item.subscription?.endpoint;
    if (ep && !seenEndpoints.has(ep) && item.subscription?.keys?.p256dh && item.subscription?.keys?.auth) {
      seenEndpoints.add(ep);
      webPushSubs.push({ subscription: item.subscription });
    }
  }

  return { fcmTokens, webPushSubs };
}

async function filterUidsByAlertPreference(
  uids: string[],
  kind: 'call' | 'message'
): Promise<string[]> {
  if (uids.length === 0) return [];
  const db = getAdminDb();
  const allowed: string[] = [];
  await Promise.all(
    uids.map(async (uid) => {
      try {
        const prefSnap = await db
          .collection('users')
          .doc(uid)
          .collection('settings')
          .doc('preferences')
          .get();
        if (!prefSnap.exists) {
          allowed.push(uid);
          return;
        }
        const data = prefSnap.data() as Record<string, unknown>;
        if (data.notificationsEnabled === false) {
          return;
        }
        if (kind === 'call' && data.callAlertsEnabled === false) {
          return;
        }
        if (kind === 'message' && data.messageAlertsEnabled === false) {
          return;
        }
        allowed.push(uid);
      } catch (err) {
        console.warn(`[PushPrefs] Could not inspect prefs for ${uid}:`, getErrorCode(err));
        allowed.push(uid);
      }
    })
  );
  return allowed;
}

async function sendIncomingCallPushToRecipients(params: {
  recipientUids: string[];
  callId: string;
  channel?: string;
  mode: 'audio' | 'video';
  isGroup: boolean;
  callerUid: string;
  callerName: string;
  callerAvatar: string;
  groupName: string;
  fallbackSubs?: WebPushFallbackSubscription[];
  bypassPreferenceFilter?: boolean;
}): Promise<{ fcmSent: number; webPushSent: number; tokenCount: number; errors: string[] }> {
  const {
    recipientUids,
    callId,
    channel = callId,
    mode,
    isGroup,
    callerUid,
    callerName,
    callerAvatar,
    groupName,
    fallbackSubs = [],
    bypassPreferenceFilter = false,
  } = params;

  const errors: string[] = [];
  const eligibleUids = bypassPreferenceFilter
    ? recipientUids
    : await filterUidsByAlertPreference(recipientUids, 'call');
  if (eligibleUids.length === 0) {
    errors.push('recipient/call-alerts-disabled');
    return { fcmSent: 0, webPushSent: 0, tokenCount: 0, errors };
  }

  const { fcmTokens, webPushSubs } = await fetchRecipientTokens(eligibleUids, fallbackSubs);
  const tag = `incoming-call-${callId}`;
  const kindWord = mode === 'video' ? 'video' : 'voice';
  const callType = mode === 'video' ? 'video' : 'voice';
  const title =
    isGroup && groupName
      ? `${groupName} — Incoming ${kindWord} call from ${callerName}`
      : `Incoming ${kindWord} call from ${callerName}`;
  const bodyText = 'Tap Accept to join or Decline';
  const targetUrl = `/?call=${encodeURIComponent(callId)}`;

  let fcmSent = 0;
  let webPushSent = 0;

  if (fcmTokens.length === 0 && webPushSubs.length === 0) {
    errors.push('push/no-recipient-tokens-saved');
  }

  if (fcmTokens.length > 0) {
    try {
      const messaging = getAdminMessaging();
      const batchResp = await messaging.sendEachForMulticast({
        tokens: fcmTokens.map((t) => t.token),
        data: {
          type: 'incoming_call',
          kind: 'incoming_call',
          callId,
          channel,
          mode,
          callType,
          isGroup: String(isGroup),
          callerUid,
          callerName,
          callerAvatar,
          groupName,
          title,
          body: bodyText,
          tag,
          url: targetUrl,
          requireInteraction: 'true',
        },
        android: {
          priority: 'high',
          ttl: 30_000,
        },
        webpush: {
          headers: {
            Urgency: 'high',
            TTL: '30',
          },
        },
      });
      fcmSent = batchResp.successCount;
      batchResp.responses.forEach((resp) => {
        if (!resp.success && resp.error) {
          errors.push(`fcm/${getErrorCode(resp.error)}`);
        }
      });

      const db = getAdminDb();
      const staleDeletes: Array<Promise<unknown>> = [];
      batchResp.responses.forEach((resp, idx) => {
        if (!resp.success && resp.error) {
          const code = getErrorCode(resp.error);
          console.warn('[CallsPush] FCM multicast item failed:', code);
          if (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token'
          ) {
            const docPath = fcmTokens[idx]?.docPath;
            if (docPath) {
              staleDeletes.push(
                db
                  .doc(docPath)
                  .delete()
                  .catch((delErr) =>
                    console.warn('[CallsPush] Stale FCM token delete failed:', getErrorCode(delErr))
                  )
              );
            }
          }
        }
      });
      if (staleDeletes.length > 0) {
        await Promise.all(staleDeletes);
      }
    } catch (err) {
      const code = getErrorCode(err);
      errors.push(`fcm/${code}`);
      console.error('[CallsPush] FCM sendEachForMulticast failed:', code, err);
    }
  }

  if (webPushSubs.length > 0 && ensureVapidConfigured()) {
    const payload = JSON.stringify({
      type: 'incoming_call',
      kind: 'incoming_call',
      callId,
      channel,
      mode,
      callType: mode === 'video' ? 'video' : 'voice',
      isGroup,
      callerUid,
      callerName,
      callerAvatar,
      groupName,
      title,
      body: bodyText,
      tag,
      url: targetUrl,
    });

    await Promise.all(
      webPushSubs.map(async (item) => {
        try {
          await webPush.sendNotification(item.subscription, payload, {
            TTL: 30,
            urgency: 'high',
          });
          webPushSent += 1;
        } catch (err) {
          const code = getErrorCode(err);
          errors.push(`webpush/${code}`);
          console.warn('[CallsPush] WebPush incoming_call failed:', code);
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if ((statusCode === 404 || statusCode === 410) && item.docId) {
            await getAdminDb()
              .collection('pushTokens')
              .doc(item.docId)
              .delete()
              .catch((delErr) =>
                console.warn('[CallsPush] Stale WebPush delete failed:', getErrorCode(delErr))
              );
          }
        }
      })
    );
  }

  return {
    fcmSent,
    webPushSent,
    tokenCount: fcmTokens.length + webPushSubs.length,
    errors,
  };
}

async function saveMissedCallMessageOnServer(params: {
  callId: string;
  mode: 'audio' | 'video';
  isGroup: boolean;
  groupId: string;
  callerUid: string;
  callerName: string;
  callerAvatar: string;
  recipientUids: string[];
}): Promise<void> {
  const { callId, mode, isGroup, groupId, callerUid, callerName, callerAvatar, recipientUids } = params;
  const db = getAdminDb();
  const messageId = `missed_${callId}`;
  const missedText = mode === 'video' ? 'Missed video call' : 'Missed voice call';
  const callHistory = {
    callId,
    mode,
    status: 'missed',
    durationSec: 0,
    isGroup,
  };

  if (isGroup && groupId) {
    try {
      const groupRef = db.collection('groupConversations').doc(groupId);
      const msgRef = groupRef.collection('messages').doc(messageId);
      const groupSnap = await groupRef.get();
      if (!groupSnap.exists) return;
      const gData = groupSnap.data() as Record<string, unknown>;
      const gParticipants = Array.isArray(gData.participantUids)
        ? gData.participantUids.map(String).filter(Boolean)
        : [callerUid, ...recipientUids];
      const existingUnread =
        gData.unreadCount && typeof gData.unreadCount === 'object'
          ? (gData.unreadCount as Record<string, unknown>)
          : {};
      const nextUnread: Record<string, number> = {};
      for (const uid of gParticipants) {
        nextUnread[uid] = uid === callerUid ? 0 : (Number(existingUnread[uid]) || 0) + 1;
      }

      const batch = db.batch();
      batch.set(
        msgRef,
        {
          id: messageId,
          groupId,
          participantUids: gParticipants.slice(0, 8),
          senderId: callerUid,
          senderName: callerName.slice(0, 40) || 'Member',
          senderAvatar: callerAvatar.slice(0, 1000),
          type: 'call_log',
          content: missedText,
          callHistory,
          reactions: {},
          timestamp: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: false }
      );
      batch.update(groupRef, {
        lastMessage: {
          text: missedText,
          senderId: callerUid,
          type: 'call_log',
          seen: false,
          timestamp: FieldValue.serverTimestamp(),
        },
        unreadCount: nextUnread,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      console.warn('[CallsPush] Group missed-call message save failed:', getErrorCode(err), err);
    }
    return;
  }

  const receiverId = recipientUids[0];
  if (!callerUid || !receiverId || receiverId === callerUid) return;
  const [participantA, participantB] = [callerUid, receiverId].sort();
  const pairId = `${participantA}__${participantB}`;
  const convRef = db.collection('conversations').doc(pairId);
  const msgRef = convRef.collection('messages').doc(messageId);

  try {
    const [convSnap, receiverUserSnap] = await Promise.all([
      convRef.get(),
      db.collection('users').doc(receiverId).get().catch(() => null),
    ]);
    const receiverData =
      receiverUserSnap && receiverUserSnap.exists
        ? (receiverUserSnap.data() as Record<string, unknown>)
        : {};
    const receiverName =
      typeof receiverData.name === 'string' && receiverData.name.trim()
        ? receiverData.name.trim().slice(0, 40)
        : 'Member';
    const receiverAvatar =
      typeof receiverData.avatar === 'string' ? receiverData.avatar.slice(0, 1000) : '';

    const batch = db.batch();
    if (!convSnap.exists) {
      batch.set(convRef, {
        id: pairId,
        participantA,
        participantB,
        participants: [participantA, participantB],
        participantNames: {
          [callerUid]: callerName.slice(0, 40) || 'Member',
          [receiverId]: receiverName,
        },
        participantAvatars: {
          [callerUid]: callerAvatar.slice(0, 1000),
          [receiverId]: receiverAvatar,
        },
        lastMessage: {
          text: missedText,
          senderId: callerUid,
          type: 'call_log',
          seen: false,
          timestamp: FieldValue.serverTimestamp(),
        },
        unreadCount: {
          [callerUid]: 0,
          [receiverId]: 1,
        },
        typingBy: {
          [callerUid]: 0,
          [receiverId]: 0,
        },
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      const existingConv = convSnap.data() as { unreadCount?: Record<string, number> };
      const prevUnread = Number(existingConv.unreadCount?.[receiverId]) || 0;
      batch.update(convRef, {
        lastMessage: {
          text: missedText,
          senderId: callerUid,
          type: 'call_log',
          seen: false,
          timestamp: FieldValue.serverTimestamp(),
        },
        [`unreadCount.${receiverId}`]: prevUnread + 1,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    batch.set(
      msgRef,
      {
        id: messageId,
        conversationId: pairId,
        participantA,
        participantB,
        participants: [participantA, participantB],
        senderId: callerUid,
        receiverId,
        senderName: callerName.slice(0, 40) || 'Member',
        type: 'call_log',
        content: missedText,
        seen: false,
        reactions: {},
        callHistory,
        timestamp: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: false }
    );

    const notifId = `notif_missed_${callId}`.slice(0, 128);
    batch.set(db.collection('users').doc(receiverId).collection('notifications').doc(notifId), {
      notificationId: notifId,
      recipientUid: receiverId,
      actorUid: callerUid,
      actorName: callerName.slice(0, 40) || 'Member',
      actorAvatarUrl: callerAvatar.slice(0, 1000),
      type: 'missed_call',
      targetId: pairId,
      previewText: mode === 'video' ? 'Missed video call' : 'Missed voice call',
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    console.warn('[CallsPush] 1:1 missed-call message save failed:', getErrorCode(err), err);
  }
}

export async function finalizeMissedCallOnServer(params: {
  callId: string;
  recipientUids: string[];
  mode: 'audio' | 'video';
  isGroup: boolean;
  groupId: string;
  callerUid: string;
  callerName: string;
  callerAvatar: string;
  fallbackSubs?: WebPushFallbackSubscription[];
}): Promise<{ finalized: boolean; fcmSent: number; webPushSent: number }> {
  const {
    callId,
    recipientUids,
    mode,
    isGroup,
    groupId,
    callerUid,
    callerName,
    callerAvatar,
    fallbackSubs = [],
  } = params;

  const db = getAdminDb();
  const callRef = db.collection('calls').doc(callId);

  let shouldFinalize = false;
  try {
    shouldFinalize = await db.runTransaction(async (tx) => {
      const snap = await tx.get(callRef);
      if (!snap.exists) return false;
      const d = snap.data() as Record<string, unknown>;
      if (d.missedHandledAt) return false;
      const st = String(d.status || '');
      if (st === 'accepted' || st === 'active' || st === 'declined' || st === 'ended') {
        return false;
      }
      tx.update(callRef, {
        status: 'missed',
        missedHandledAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return true;
    });
  } catch (err) {
    console.warn('[CallsPush] finalizeMissedCall transaction error:', getErrorCode(err), err);
    return { finalized: false, fcmSent: 0, webPushSent: 0 };
  }

  if (!shouldFinalize) {
    return { finalized: false, fcmSent: 0, webPushSent: 0 };
  }

  await sendCallEndedSilentPush(callId, recipientUids, fallbackSubs);
  await saveMissedCallMessageOnServer({
    callId,
    mode,
    isGroup,
    groupId,
    callerUid,
    callerName,
    callerAvatar,
    recipientUids,
  });

  const eligibleUids = await filterUidsByAlertPreference(recipientUids, 'call');
  if (eligibleUids.length === 0) {
    return { finalized: true, fcmSent: 0, webPushSent: 0 };
  }

  const { fcmTokens, webPushSubs } = await fetchRecipientTokens(eligibleUids, fallbackSubs);
  const title = `Missed ${mode === 'video' ? 'video' : 'voice'} call from ${callerName}`;
  const bodyText = 'Tap to open the chat';
  const tag = `missed-call-${callId}`;
  const receiverUid = recipientUids[0] || '';
  const convId =
    !isGroup && callerUid && receiverUid ? [callerUid, receiverUid].sort().join('__') : groupId;
  const targetUrl =
    isGroup && groupId
      ? `/?openGroup=${encodeURIComponent(groupId)}`
      : `/?openChat=${encodeURIComponent(callerUid)}`;

  let fcmSent = 0;
  let webPushSent = 0;

  if (fcmTokens.length > 0) {
    try {
      const batchResp = await getAdminMessaging().sendEachForMulticast({
        tokens: fcmTokens.map((t) => t.token),
        data: {
          type: 'missed_call',
          kind: 'missed_call',
          callId,
          senderUid: callerUid,
          callerName,
          callerAvatar,
          senderAvatar: callerAvatar,
          conversationId: convId,
          isGroup: String(isGroup),
          title,
          body: bodyText,
          tag,
          url: targetUrl,
        },
        android: {
          priority: 'high',
          ttl: 3600_000,
        },
        webpush: {
          headers: {
            Urgency: 'high',
            TTL: '3600',
          },
        },
      });
      fcmSent = batchResp.successCount;
    } catch (err) {
      console.warn('[CallsPush] Missed call FCM send failed:', getErrorCode(err));
    }
  }

  if (webPushSubs.length > 0 && ensureVapidConfigured()) {
    const payload = JSON.stringify({
      type: 'missed_call',
      kind: 'missed_call',
      callId,
      senderUid: callerUid,
      callerName,
      callerAvatar,
      senderAvatar: callerAvatar,
      conversationId: convId,
      isGroup,
      title,
      body: bodyText,
      tag,
      url: targetUrl,
    });
    await Promise.all(
      webPushSubs.map(async (item) => {
        try {
          await webPush.sendNotification(item.subscription, payload, {
            TTL: 3600,
            urgency: 'high',
          });
          webPushSent += 1;
        } catch (err) {
          console.warn('[CallsPush] Missed call WebPush failed:', getErrorCode(err));
        }
      })
    );
  }

  return { finalized: true, fcmSent, webPushSent };
}

export async function sendCallEndedSilentPush(
  callId: string,
  recipientUids: string[],
  fallbackSubs: WebPushFallbackSubscription[] = []
): Promise<{ fcmSent: number; webPushSent: number }> {
  if (!VALID_CALL_ID_RE.test(callId) || recipientUids.length === 0) {
    return { fcmSent: 0, webPushSent: 0 };
  }

  const { fcmTokens, webPushSubs } = await fetchRecipientTokens(recipientUids, fallbackSubs);
  const tag = `incoming-call-${callId}`;
  let fcmSent = 0;
  let webPushSent = 0;

  if (fcmTokens.length > 0) {
    try {
      const batchResp = await getAdminMessaging().sendEachForMulticast({
        tokens: fcmTokens.map((t) => t.token),
        data: {
          type: 'call_ended',
          kind: 'call_ended',
          callId,
          tag,
        },
        android: {
          priority: 'high',
          ttl: 30_000,
        },
        webpush: {
          headers: {
            Urgency: 'high',
            TTL: '30',
          },
        },
      });
      fcmSent = batchResp.successCount;
      batchResp.responses.forEach((resp) => {
        if (!resp.success && resp.error) {
          console.warn('[CallsPush] FCM call_ended item failed:', getErrorCode(resp.error));
        }
      });
    } catch (err) {
      console.error('[CallsPush] FCM call_ended send failed:', getErrorCode(err), err);
    }
  }

  if (webPushSubs.length > 0 && ensureVapidConfigured()) {
    const payload = JSON.stringify({
      type: 'call_ended',
      kind: 'call_ended',
      callId,
      tag,
    });
    await Promise.all(
      webPushSubs.map(async (item) => {
        try {
          await webPush.sendNotification(item.subscription, payload, {
            TTL: 30,
            urgency: 'high',
          });
          webPushSent += 1;
        } catch (err) {
          console.warn('[CallsPush] WebPush call_ended failed:', getErrorCode(err));
        }
      })
    );
  }

  return { fcmSent, webPushSent };
}

export async function handleDeclineCallRequest(params: {
  authHeader?: string;
  body: Record<string, unknown>;
  fallbackSubs?: WebPushFallbackSubscription[];
  onCallDeclinedInProcess?: (details: {
    callId: string;
    fromUid: string;
    toUid: string;
  }) => void;
}): Promise<ApiHandlerResult> {
  const verified = await verifyFirebaseBearerUser(params.authHeader);
  if (!verified) {
    return {
      status: 401,
      body: { error: 'Authentication required.', code: 'auth/unauthorized' },
    };
  }

  const callId = typeof params.body?.callId === 'string' ? params.body.callId.trim() : '';
  if (!VALID_CALL_ID_RE.test(callId)) {
    return {
      status: 400,
      body: { error: 'Invalid callId.', code: 'call/invalid-id' },
    };
  }

  const bearerToken = extractBearerToken(params.authHeader) || '';

  try {
    let data: Record<string, unknown> | null = null;
    let usedAdmin = false;
    try {
      const db = getAdminDb();
      const callRef = db.collection('calls').doc(callId);
      const snap = await callRef.get();
      if (!snap.exists) {
        return {
          status: 404,
          body: { error: 'Call not found.', code: 'call/not-found' },
        };
      }
      data = snap.data() as Record<string, unknown>;
      usedAdmin = true;
    } catch {
      data = await fetchCallDocViaRest(callId, bearerToken);
    }

    if (!data) {
      return {
        status: 404,
        body: { error: 'Call not found.', code: 'call/not-found' },
      };
    }

    const participantUids = Array.isArray(data.participantUids)
      ? data.participantUids.map((u) => String(u || '')).filter(Boolean)
      : [];

    if (!participantUids.includes(verified.uid)) {
      return {
        status: 403,
        body: { error: 'Not a call participant.', code: 'call/not-participant' },
      };
    }

    if (usedAdmin) {
      await getAdminDb().collection('calls').doc(callId).update({
        status: 'declined',
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      await patchCallStatusViaRest(callId, 'declined', bearerToken);
    }

    const initiatorUid =
      typeof data.initiatorUid === 'string'
        ? data.initiatorUid
        : typeof data.callerUid === 'string'
          ? data.callerUid
          : '';
    if (initiatorUid && initiatorUid !== verified.uid && params.onCallDeclinedInProcess) {
      params.onCallDeclinedInProcess({
        callId,
        fromUid: verified.uid,
        toUid: initiatorUid,
      });
    }

    const notifyTargets = participantUids.filter(Boolean);
    await sendCallEndedSilentPush(callId, notifyTargets, params.fallbackSubs || []).catch(() => null);

    return {
      status: 200,
      body: { ok: true, callId, status: 'declined' },
    };
  } catch (err) {
    const code = getErrorCode(err);
    console.error('[DeclineCall] Failed:', code, err);
    return {
      status: 500,
      body: { error: 'Failed to decline call.', code },
    };
  }
}

export async function handleNotifyCallRequest(params: {
  authHeader?: string;
  body: Record<string, unknown>;
  fallbackSubs?: WebPushFallbackSubscription[];
}): Promise<ApiHandlerResult> {
  const verified = await verifyFirebaseBearerUser(params.authHeader);
  if (!verified) {
    return {
      status: 401,
      body: { error: 'Authentication required.', code: 'auth/unauthorized' },
    };
  }

  const db = getAdminDb();
  const eventType = typeof params.body?.event === 'string' ? params.body.event.trim() : '';

  if (eventType === 'test_call') {
    if (!hasServiceAccountCredentials() && process.env.VERCEL === '1') {
      return {
        status: 200,
        body: {
          ok: false,
          skipped: true,
          testCall: true,
          reason: 'firebase/admin-not-configured',
          error:
            'FIREBASE_SERVICE_ACCOUNT_JSON is missing in Vercel environment variables, so the server cannot send FCM push alerts.',
        },
      };
    }
    const testCallId = `test_call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const callerName = String(params.body?.callerName || verified.name || 'Temple Cinema Test')
      .trim()
      .slice(0, 50);
    const callerAvatar = String(params.body?.callerAvatar || '').trim().slice(0, 1000);
    const sent = await sendIncomingCallPushToRecipients({
      recipientUids: [verified.uid],
      callId: testCallId,
      channel: testCallId,
      mode: 'video',
      isGroup: false,
      callerUid: verified.uid,
      callerName,
      callerAvatar,
      groupName: '',
      fallbackSubs: params.fallbackSubs || [],
      bypassPreferenceFilter: true,
    });
    return {
      status: 200,
      body: {
        ok: sent.fcmSent + sent.webPushSent > 0 || sent.errors.length === 0,
        testCall: true,
        callId: testCallId,
        ...sent,
      },
    };
  }

  const callId = typeof params.body?.callId === 'string' ? params.body.callId.trim() : '';
  if (!VALID_CALL_ID_RE.test(callId)) {
    return {
      status: 400,
      body: { error: 'Invalid callId.', code: 'call/invalid-id' },
    };
  }

  const bearerToken = extractBearerToken(params.authHeader) || '';
  let callData: Record<string, unknown> | undefined;
  let firestoreAdminAvailable = true;
  try {
    const snap = await db.collection('calls').doc(callId).get();
    if (!snap.exists) {
      return {
        status: 404,
        body: { error: 'Call not found.', code: 'call/not-found' },
      };
    }
    callData = snap.data() as Record<string, unknown>;
  } catch (err) {
    firestoreAdminAvailable = false;
    const restData = await fetchCallDocViaRest(callId, bearerToken);
    if (restData) {
      callData = restData;
    } else {
      const code = getErrorCode(err);
      console.warn('[NotifyCall] Firestore read unavailable (Admin + REST):', code);
      return {
        status: 200,
        body: {
          ok: false,
          skipped: true,
          reason: 'admin-firestore-unavailable',
          code,
        },
      };
    }
  }

  const participantUids = Array.isArray(callData?.participantUids)
    ? callData.participantUids.map((u) => String(u || '')).filter(Boolean)
    : [];

  if (!participantUids.includes(verified.uid)) {
    return {
      status: 403,
      body: { error: 'Not a call participant.', code: 'call/not-participant' },
    };
  }

  if (eventType === 'call_ended') {
    const endedRes = await sendCallEndedSilentPush(
      callId,
      participantUids,
      params.fallbackSubs || []
    );
    return {
      status: 200,
      body: { ok: true, callId, event: 'call_ended', ...endedRes },
    };
  }

  const requestedTargets = Array.isArray(params.body?.targetUids)
    ? params.body.targetUids
        .map((u) => (typeof u === 'string' ? u.trim() : ''))
        .filter((u) => u && u !== verified.uid && participantUids.includes(u))
    : [];
  const recipientUids =
    requestedTargets.length > 0
      ? requestedTargets
      : participantUids.filter((u) => u !== verified.uid);

  if (recipientUids.length === 0) {
    return {
      status: 400,
      body: { error: 'No target call recipients found.', code: 'call/no-recipients' },
    };
  }

  const callerUid =
    typeof callData?.initiatorUid === 'string'
      ? callData.initiatorUid
      : typeof callData?.callerUid === 'string'
        ? callData.callerUid
        : verified.uid;
  const callerName = String(
    params.body?.callerName ||
      callData?.initiatorName ||
      callData?.callerName ||
      verified.name ||
      'Friend'
  )
    .trim()
    .slice(0, 50);
  const callerAvatar = String(
    params.body?.callerAvatar || callData?.initiatorAvatar || callData?.callerAvatar || ''
  )
    .trim()
    .slice(0, 1000);
  const mode =
    params.body?.mode === 'video' ||
    params.body?.type === 'video' ||
    callData?.mode === 'video' ||
    callData?.type === 'video'
      ? 'video'
      : 'audio';
  const isGroup = Boolean(params.body?.isGroup ?? callData?.isGroup);
  const groupId = String(params.body?.groupId || callData?.groupId || '').trim().slice(0, 128);
  const groupName = String(params.body?.groupName || callData?.groupName || '')
    .trim()
    .slice(0, 80);

  if (eventType === 'call_cancelled' || eventType === 'call_missed') {
    const missedRes = await finalizeMissedCallOnServer({
      callId,
      recipientUids,
      mode,
      isGroup,
      groupId,
      callerUid,
      callerName,
      callerAvatar,
      fallbackSubs: params.fallbackSubs || [],
    });
    return {
      status: 200,
      body: { ok: true, callId, event: eventType, ...missedRes },
    };
  }

  if (!hasServiceAccountCredentials() && process.env.VERCEL === '1') {
    return {
      status: 200,
      body: {
        ok: false,
        skipped: true,
        reason: 'firebase/admin-not-configured',
        error:
          'FIREBASE_SERVICE_ACCOUNT_JSON is not set in Vercel, so the server cannot read recipient FCM tokens or send background push alerts.',
      },
    };
  }

  // Non-blocking immediate push mode: used by /api/send-call-push and Vercel serverless runtime
  if (params.body?.immediate === true || process.env.VERCEL === '1') {
    const sent = await sendIncomingCallPushToRecipients({
      recipientUids,
      callId,
      channel: String(params.body?.channel || callData?.channel || callId).trim(),
      mode,
      isGroup,
      callerUid,
      callerName,
      callerAvatar,
      groupName,
      fallbackSubs: params.fallbackSubs || [],
    });
    return {
      status: 200,
      body: {
        ok: sent.fcmSent + sent.webPushSent > 0 || sent.errors.length === 0,
        callId,
        event: 'incoming_call',
        fcmSent: sent.fcmSent,
        webPushSent: sent.webPushSent,
        tokenCount: sent.tokenCount,
        errors: sent.errors,
      },
    };
  }

  if (activeRingLoops.has(callId)) {
    return {
      status: 200,
      body: { ok: true, callId, alreadyRinging: true },
    };
  }

  activeRingLoops.add(callId);
  const startedAt = Date.now();
  let iterations = 0;
  let lastStatus = String(callData?.status || '');
  let totalFcmSent = 0;
  let totalWebPushSent = 0;

  try {
    while (true) {
      let currentStatus = lastStatus;
      try {
        if (firestoreAdminAvailable) {
          const freshSnap = await db.collection('calls').doc(callId).get();
          if (!freshSnap.exists) {
            currentStatus = 'ended';
          } else {
            const freshData = freshSnap.data() as Record<string, unknown>;
            currentStatus = String(freshData.status || '');
          }
        } else {
          const restFresh = await fetchCallDocViaRest(callId, bearerToken);
          currentStatus = restFresh ? String(restFresh.status || '') : 'ended';
        }
      } catch (err) {
        console.warn('[NotifyCall] Status poll failed:', getErrorCode(err));
        break;
      }

      lastStatus = currentStatus;
      if (!RINGING_STATUSES.has(currentStatus)) {
        if (currentStatus === 'cancelled' || currentStatus === 'missed') {
          await finalizeMissedCallOnServer({
            callId,
            recipientUids,
            mode,
            isGroup,
            groupId,
            callerUid,
            callerName,
            callerAvatar,
            fallbackSubs: params.fallbackSubs || [],
          });
          lastStatus = 'missed';
        } else {
          await sendCallEndedSilentPush(callId, recipientUids, params.fallbackSubs || []);
        }
        break;
      }

      const sent = await sendIncomingCallPushToRecipients({
        recipientUids,
        callId,
        channel: String(params.body?.channel || callData?.channel || callId).trim(),
        mode,
        isGroup,
        callerUid,
        callerName,
        callerAvatar,
        groupName,
        fallbackSubs: params.fallbackSubs || [],
      });
      iterations += 1;
      totalFcmSent += sent.fcmSent;
      totalWebPushSent += sent.webPushSent;

      if (Date.now() - startedAt >= RING_DURATION_MS) {
        // Server enforces 30s missed-call state transition even if the caller closed the app
        await finalizeMissedCallOnServer({
          callId,
          recipientUids,
          mode,
          isGroup,
          groupId,
          callerUid,
          callerName,
          callerAvatar,
          fallbackSubs: params.fallbackSubs || [],
        });
        lastStatus = 'missed';
        break;
      }

      await sleep(RING_INTERVAL_MS);
    }
  } finally {
    activeRingLoops.delete(callId);
  }

  return {
    status: 200,
    body: {
      ok: true,
      callId,
      iterations,
      finalStatus: lastStatus,
      totalFcmSent,
      totalWebPushSent,
    },
  };
}

export async function handleSendCallPushRequest(params: {
  authHeader?: string;
  body: Record<string, unknown>;
  fallbackSubs?: WebPushFallbackSubscription[];
}): Promise<ApiHandlerResult> {
  return handleNotifyCallRequest({
    authHeader: params.authHeader,
    body: {
      ...params.body,
      immediate: true,
    },
    fallbackSubs: params.fallbackSubs,
  });
}

const VALID_MSG_ID_RE = /^[a-zA-Z0-9_.:-]{1,160}$/;

export async function handleNotifyMessageRequest(params: {
  authHeader?: string;
  body: Record<string, unknown>;
  fallbackSubs?: WebPushFallbackSubscription[];
}): Promise<ApiHandlerResult> {
  const verified = await verifyFirebaseBearerUser(params.authHeader);
  if (!verified) {
    return {
      status: 401,
      body: { error: 'Authentication required to send message push alerts.', code: 'auth/unauthorized' },
    };
  }

  const rawTargets = Array.isArray(params.body?.recipientUids) ? params.body.recipientUids : [];
  const recipientUids = Array.from(
    new Set(
      rawTargets
        .map((u) => (typeof u === 'string' ? u.trim() : ''))
        .filter((u) => u.length > 0 && u.length <= 128 && u !== verified.uid)
    )
  ).slice(0, 12);

  if (recipientUids.length === 0) {
    return {
      status: 400,
      body: { error: 'No target message recipients specified.', code: 'message/no-recipients' },
    };
  }

  const rawConvId = typeof params.body?.conversationId === 'string' ? params.body.conversationId.trim() : '';
  const conversationId = VALID_MSG_ID_RE.test(rawConvId) ? rawConvId : '';
  const isGroup = Boolean(params.body?.isGroup);
  const groupName = String(params.body?.groupName || '').trim().slice(0, 80);
  const senderName = String(params.body?.senderName || verified.name || 'Someone')
    .trim()
    .slice(0, 50);
  const senderAvatar = String(params.body?.senderAvatar || '').trim().slice(0, 1000);
  const previewText = String(params.body?.previewText || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);

  const title =
    isGroup && groupName
      ? `${senderName} · ${groupName}`
      : `New message from ${senderName}`;
  const bodyText = previewText
    ? `You received a message on Temple Cinema: "${previewText}"`
    : `${senderName} sent you a message on Temple Cinema.`;
  const tag = conversationId
    ? `temple-msg-${conversationId}`
    : `temple-msg-${verified.uid}`;
  const targetUrl =
    isGroup && conversationId
      ? `/?openGroup=${encodeURIComponent(conversationId)}`
      : `/?openChat=${encodeURIComponent(verified.uid)}`;

  const eligibleRecipients = await filterUidsByAlertPreference(recipientUids, 'message');
  if (eligibleRecipients.length === 0) {
    return {
      status: 200,
      body: { ok: true, fcmSent: 0, webPushSent: 0, suppressedByPreferences: true },
    };
  }

  const { fcmTokens, webPushSubs } = await fetchRecipientTokens(
    eligibleRecipients,
    params.fallbackSubs || []
  );

  let fcmSent = 0;
  let webPushSent = 0;

  if (fcmTokens.length > 0) {
    try {
      const messaging = getAdminMessaging();
      const batchResp = await messaging.sendEachForMulticast({
        tokens: fcmTokens.map((t) => t.token),
        data: {
          type: 'new_message',
          kind: 'new_message',
          senderUid: verified.uid,
          senderName,
          senderAvatar,
          conversationId,
          isGroup: String(isGroup),
          groupName,
          title,
          body: bodyText,
          tag,
          url: targetUrl,
        },
        android: {
          priority: 'high',
          ttl: 3600_000,
        },
        webpush: {
          headers: {
            Urgency: 'high',
            TTL: '3600',
          },
        },
      });
      fcmSent = batchResp.successCount;

      const db = getAdminDb();
      const staleDeletes: Array<Promise<unknown>> = [];
      batchResp.responses.forEach((resp, idx) => {
        if (!resp.success && resp.error) {
          const code = getErrorCode(resp.error);
          if (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token'
          ) {
            const docPath = fcmTokens[idx]?.docPath;
            if (docPath) {
              staleDeletes.push(
                db.doc(docPath).delete().catch(() => {})
              );
            }
          }
        }
      });
      if (staleDeletes.length > 0) {
        await Promise.all(staleDeletes);
      }
    } catch (err) {
      console.warn('[MessagesPush] FCM send failed:', getErrorCode(err));
    }
  }

  if (webPushSubs.length > 0 && ensureVapidConfigured()) {
    const payload = JSON.stringify({
      type: 'new_message',
      kind: 'new_message',
      senderUid: verified.uid,
      senderName,
      senderAvatar,
      conversationId,
      isGroup,
      groupName,
      title,
      body: bodyText,
      tag,
      url: targetUrl,
    });

    await Promise.all(
      webPushSubs.map(async (item) => {
        try {
          await webPush.sendNotification(item.subscription, payload, {
            TTL: 3600,
            urgency: 'high',
          });
          webPushSent += 1;
        } catch (err) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if ((statusCode === 404 || statusCode === 410) && item.docId) {
            await getAdminDb()
              .collection('pushTokens')
              .doc(item.docId)
              .delete()
              .catch(() => {});
          }
        }
      })
    );
  }

  return {
    status: 200,
    body: {
      ok: true,
      fcmSent,
      webPushSent,
    },
  };
}

