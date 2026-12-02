import fs from 'fs';
import path from 'path';
import * as webPush from 'web-push';
import {
  FieldValue,
  getAdminAuth,
  getAdminDb,
  getAdminMessaging,
  getErrorCode,
} from './firebaseAdmin';

const VALID_CALL_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const RINGING_STATUSES = new Set(['ringing', 'ringing_outgoing']);
const RING_DURATION_MS = 40_000;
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
    console.error('[CallsAuth] verifyIdToken failed:', getErrorCode(err), err);
    return null;
  }
}

interface RecipientTokens {
  fcmTokens: Array<{ docId: string; token: string }>;
  webPushSubs: Array<{ docId?: string; subscription: webPush.PushSubscription }>;
}

async function fetchRecipientTokens(
  recipientUids: string[],
  fallbackSubs: WebPushFallbackSubscription[] = []
): Promise<RecipientTokens> {
  const fcmTokens: Array<{ docId: string; token: string }> = [];
  const webPushSubs: Array<{ docId?: string; subscription: webPush.PushSubscription }> = [];
  const seenEndpoints = new Set<string>();
  const seenFcm = new Set<string>();

  if (recipientUids.length === 0) {
    return { fcmTokens, webPushSubs };
  }

  try {
    const db = getAdminDb();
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
            fcmTokens.push({ docId: d.id, token });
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

async function sendIncomingCallPushToRecipients(params: {
  recipientUids: string[];
  callId: string;
  mode: 'audio' | 'video';
  isGroup: boolean;
  callerUid: string;
  callerName: string;
  callerAvatar: string;
  groupName: string;
  fallbackSubs?: WebPushFallbackSubscription[];
}): Promise<{ fcmSent: number; webPushSent: number }> {
  const {
    recipientUids,
    callId,
    mode,
    isGroup,
    callerUid,
    callerName,
    callerAvatar,
    groupName,
    fallbackSubs = [],
  } = params;

  const { fcmTokens, webPushSubs } = await fetchRecipientTokens(recipientUids, fallbackSubs);
  const tag = `incoming-call-${callId}`;
  const title =
    isGroup && groupName
      ? `${groupName} — Incoming ${mode === 'video' ? 'Video' : 'Voice'} Call`
      : `Incoming ${mode === 'video' ? 'Video' : 'Voice'} Call`;
  const bodyText = `${callerName} is calling you on Temple Cinema`;
  const targetUrl = `/?call=${encodeURIComponent(callId)}`;

  let fcmSent = 0;
  let webPushSent = 0;

  if (fcmTokens.length > 0) {
    try {
      const messaging = getAdminMessaging();
      const batchResp = await messaging.sendEachForMulticast({
        tokens: fcmTokens.map((t) => t.token),
        data: {
          type: 'incoming_call',
          kind: 'incoming_call',
          callId,
          mode,
          isGroup: String(isGroup),
          callerUid,
          callerName,
          callerAvatar,
          groupName,
          title,
          body: bodyText,
          tag,
          url: targetUrl,
        },
        android: {
          priority: 'high',
          ttl: 45_000,
        },
        webpush: {
          headers: {
            Urgency: 'high',
            TTL: '45',
          },
        },
      });
      fcmSent = batchResp.successCount;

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
            const docId = fcmTokens[idx]?.docId;
            if (docId) {
              staleDeletes.push(
                db
                  .collection('pushTokens')
                  .doc(docId)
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
      console.error('[CallsPush] FCM sendEachForMulticast failed:', getErrorCode(err), err);
    }
  }

  if (webPushSubs.length > 0 && ensureVapidConfigured()) {
    const payload = JSON.stringify({
      type: 'incoming_call',
      kind: 'incoming_call',
      callId,
      mode,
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
            TTL: 45,
            urgency: 'high',
          });
          webPushSent += 1;
        } catch (err) {
          const code = getErrorCode(err);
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

  return { fcmSent, webPushSent };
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

    const data = snap.data() as Record<string, unknown>;
    const participantUids = Array.isArray(data.participantUids)
      ? data.participantUids.map((u) => String(u || '')).filter(Boolean)
      : [];

    if (!participantUids.includes(verified.uid)) {
      return {
        status: 403,
        body: { error: 'Not a call participant.', code: 'call/not-participant' },
      };
    }

    // Update calls/{callId} so ONLY status ("declined") and updatedAt (serverTimestamp) change
    await callRef.update({
      status: 'declined',
      updatedAt: FieldValue.serverTimestamp(),
    });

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
    await sendCallEndedSilentPush(callId, notifyTargets, params.fallbackSubs || []);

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

  const callId = typeof params.body?.callId === 'string' ? params.body.callId.trim() : '';
  if (!VALID_CALL_ID_RE.test(callId)) {
    return {
      status: 400,
      body: { error: 'Invalid callId.', code: 'call/invalid-id' },
    };
  }

  const db = getAdminDb();
  let callData: Record<string, unknown> | undefined;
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
    const code = getErrorCode(err);
    console.error('[NotifyCall] Initial Firestore read failed:', code, err);
    return {
      status: 500,
      body: { error: 'Could not read call session.', code },
    };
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

  const eventType = typeof params.body?.event === 'string' ? params.body.event.trim() : '';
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
    params.body?.mode === 'video' || callData?.mode === 'video' ? 'video' : 'audio';
  const isGroup = Boolean(params.body?.isGroup ?? callData?.isGroup);
  const groupName = String(params.body?.groupName || callData?.groupName || '')
    .trim()
    .slice(0, 80);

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
        const freshSnap = await db.collection('calls').doc(callId).get();
        if (!freshSnap.exists) {
          currentStatus = 'ended';
        } else {
          const freshData = freshSnap.data() as Record<string, unknown>;
          currentStatus = String(freshData.status || '');
        }
      } catch (err) {
        console.error('[NotifyCall] Status poll failed:', getErrorCode(err), err);
        break;
      }

      lastStatus = currentStatus;
      if (!RINGING_STATUSES.has(currentStatus)) {
        await sendCallEndedSilentPush(callId, recipientUids, params.fallbackSubs || []);
        break;
      }

      const sent = await sendIncomingCallPushToRecipients({
        recipientUids,
        callId,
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

  const { fcmTokens, webPushSubs } = await fetchRecipientTokens(
    recipientUids,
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
            const docId = fcmTokens[idx]?.docId;
            if (docId) {
              staleDeletes.push(
                db.collection('pushTokens').doc(docId).delete().catch(() => {})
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

