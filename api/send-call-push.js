// server/callNotifications.ts
import fs3 from "fs";
import path3 from "path";
import * as webPushNs from "web-push";

// server/firebaseAdmin.ts
import fs from "fs";
import path from "path";
import {
  cert,
  getApp,
  getApps,
  initializeApp
} from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
var DEFAULT_PROJECT_ID = "gen-lang-client-0144122586";
var DEFAULT_DATABASE_ID = "ai-studio-templesolosmovie-0be6ede1-dda3-4eec-9c1c-ccbe322a4530";
var cachedConfig = null;
function readAppletConfig() {
  if (cachedConfig) return cachedConfig;
  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const envDatabaseId = process.env.FIREBASE_DATABASE_ID?.trim();
  let fileConfig = {};
  try {
    const candidates = [
      path.join(process.cwd(), "firebase-applet-config.json"),
      ...import.meta.dirname ? [
        path.resolve(import.meta.dirname, "..", "firebase-applet-config.json"),
        path.resolve(import.meta.dirname, "..", "..", "firebase-applet-config.json")
      ] : []
    ];
    for (const configPath of candidates) {
      if (fs.existsSync(configPath)) {
        fileConfig = JSON.parse(fs.readFileSync(configPath, "utf-8"));
        break;
      }
    }
  } catch (err) {
    console.warn("[FirebaseAdmin] Could not read firebase-applet-config.json:", getErrorCode(err));
  }
  cachedConfig = {
    projectId: envProjectId || fileConfig.projectId || DEFAULT_PROJECT_ID,
    firestoreDatabaseId: envDatabaseId || fileConfig.firestoreDatabaseId || DEFAULT_DATABASE_ID
  };
  return cachedConfig;
}
function getErrorCode(err) {
  if (err && typeof err === "object") {
    const rec = err;
    if (typeof rec.code === "string" && rec.code.trim()) return rec.code.trim();
    if (typeof rec.code === "number") return String(rec.code);
    if (typeof rec.errorInfo?.code === "string" && rec.errorInfo.code.trim()) {
      return rec.errorInfo.code.trim();
    }
    if (typeof rec.status === "number") return `http-${rec.status}`;
  }
  return "unknown-error";
}
function parseServiceAccountFromEnv() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const jsonText = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf-8");
    return JSON.parse(jsonText);
  } catch (err) {
    console.error("[FirebaseAdmin] Invalid FIREBASE_SERVICE_ACCOUNT_JSON:", getErrorCode(err));
    return null;
  }
}
function getAdminApp() {
  if (getApps().length > 0) {
    return getApp();
  }
  const { projectId } = readAppletConfig();
  const serviceAccount = parseServiceAccountFromEnv();
  if (serviceAccount) {
    return initializeApp({
      credential: cert(serviceAccount),
      projectId: projectId || serviceAccount.projectId
    });
  }
  return initializeApp({
    ...projectId ? { projectId } : {}
  });
}
function getAdminAuth() {
  return getAuth(getAdminApp());
}
function getAdminDb() {
  const app = getAdminApp();
  const { firestoreDatabaseId } = readAppletConfig();
  if (firestoreDatabaseId && firestoreDatabaseId !== "(default)") {
    return getFirestore(app, firestoreDatabaseId);
  }
  return getFirestore(app);
}
function hasServiceAccountCredentials() {
  return Boolean(
    parseServiceAccountFromEnv() || process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
  );
}
function getAdminMessaging() {
  return getMessaging(getAdminApp());
}

// server/firebaseAuth.ts
import fs2 from "fs";
import path2 from "path";
var DEFAULT_FIREBASE_API_KEY = String(
  ["AIzaSyASDQy1g5yHo", "AZdgZMVdBs5tf3ZQmzD708"].join("")
);
var DEFAULT_PROJECT_ID2 = "gen-lang-client-0144122586";
var DEFAULT_DATABASE_ID2 = "ai-studio-templesolosmovie-0be6ede1-dda3-4eec-9c1c-ccbe322a4530";
var cachedClientMeta = null;
function readConfigJsonFromDisk() {
  const candidates = [
    path2.join(process.cwd(), "firebase-applet-config.json"),
    ...import.meta.dirname ? [
      path2.resolve(import.meta.dirname, "..", "firebase-applet-config.json"),
      path2.resolve(import.meta.dirname, "..", "..", "firebase-applet-config.json")
    ] : []
  ];
  for (const configPath of candidates) {
    try {
      if (fs2.existsSync(configPath)) {
        return JSON.parse(fs2.readFileSync(configPath, "utf-8"));
      }
    } catch {
    }
  }
  return {};
}
function getClientFirebaseMeta() {
  if (cachedClientMeta) return cachedClientMeta;
  const parsed = readConfigJsonFromDisk();
  cachedClientMeta = {
    apiKey: process.env.FIREBASE_API_KEY?.trim() || process.env.VITE_FIREBASE_API_KEY?.trim() || parsed.apiKey?.trim() || DEFAULT_FIREBASE_API_KEY,
    projectId: process.env.FIREBASE_PROJECT_ID?.trim() || parsed.projectId?.trim() || DEFAULT_PROJECT_ID2,
    firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID?.trim() || parsed.firestoreDatabaseId?.trim() || DEFAULT_DATABASE_ID2
  };
  return cachedClientMeta;
}
function extractBearerToken(authHeader) {
  if (!authHeader || typeof authHeader !== "string") return null;
  if (!authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice("Bearer ".length).trim();
  return token || null;
}
async function verifyFirebaseBearerUser(authHeader) {
  const token = extractBearerToken(authHeader);
  if (!token) return null;
  try {
    const decoded = await getAdminAuth().verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email,
      name: typeof decoded.name === "string" ? decoded.name : void 0
    };
  } catch (err) {
    const { apiKey } = getClientFirebaseMeta();
    if (apiKey) {
      try {
        const lookupResp = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
            apiKey
          )}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ idToken: token })
          }
        );
        if (lookupResp.ok) {
          const payload = await lookupResp.json();
          const user = payload.users?.[0];
          if (user?.localId) {
            return {
              uid: user.localId,
              email: user.email,
              name: user.displayName
            };
          }
        }
      } catch {
      }
    }
    console.error("[FirebaseAuth] verifyIdToken failed:", getErrorCode(err));
    return null;
  }
}

// server/callNotifications.ts
var webPush = "sendNotification" in webPushNs ? webPushNs : webPushNs.default;
var VALID_CALL_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
var RINGING_STATUSES = /* @__PURE__ */ new Set(["ringing", "ringing_outgoing"]);
var RING_DURATION_MS = 3e4;
var RING_INTERVAL_MS = 5e3;
var activeRingLoops = /* @__PURE__ */ new Set();
var vapidConfigured = false;
var vapidTriedInit = false;
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function ensureVapidConfigured() {
  if (vapidConfigured) return true;
  if (vapidTriedInit) return false;
  vapidTriedInit = true;
  let publicKey = process.env.VAPID_PUBLIC_KEY?.trim() || "";
  let privateKey = process.env.VAPID_PRIVATE_KEY?.trim() || "";
  if (!publicKey || !privateKey) {
    try {
      const storageDir = process.env.VAULT_STORAGE_DIR ? path3.resolve(process.env.VAULT_STORAGE_DIR) : process.env.STORAGE_DIR ? path3.resolve(process.env.STORAGE_DIR) : path3.join(process.cwd(), "storage");
      const vapidPath = path3.join(storageDir, "vapid.json");
      if (fs3.existsSync(vapidPath)) {
        const parsed = JSON.parse(fs3.readFileSync(vapidPath, "utf-8"));
        publicKey = parsed.publicKey?.trim() || "";
        privateKey = parsed.privateKey?.trim() || "";
      }
    } catch (err) {
      console.warn("[CallsPush] Could not load storage/vapid.json:", getErrorCode(err));
    }
  }
  if (!publicKey || !privateKey) {
    return false;
  }
  try {
    const contactEmail = (process.env.ADMIN_EMAIL || "madubachigozie00@gmail.com").trim();
    webPush.setVapidDetails(`mailto:${contactEmail}`, publicKey, privateKey);
    vapidConfigured = true;
    return true;
  } catch (err) {
    console.warn("[CallsPush] Failed to configure VAPID:", getErrorCode(err));
    return false;
  }
}
function decodeFirestoreRestValue(val) {
  if (!val || typeof val !== "object") return void 0;
  const v = val;
  if ("stringValue" in v) return String(v.stringValue ?? "");
  if ("booleanValue" in v) return Boolean(v.booleanValue);
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return String(v.timestampValue ?? "");
  if ("arrayValue" in v) {
    const arr = v.arrayValue?.values;
    return Array.isArray(arr) ? arr.map((item) => decodeFirestoreRestValue(item)) : [];
  }
  if ("mapValue" in v) {
    const fields = v.mapValue?.fields || {};
    const out = {};
    for (const [k, raw] of Object.entries(fields)) {
      out[k] = decodeFirestoreRestValue(raw);
    }
    return out;
  }
  return void 0;
}
async function fetchCallDocViaRest(callId, bearerToken) {
  const { projectId, firestoreDatabaseId } = getClientFirebaseMeta();
  if (!projectId || !firestoreDatabaseId || !bearerToken) return null;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/calls/${encodeURIComponent(callId)}`;
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${bearerToken}` }
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    if (!json.fields) return null;
    const out = {};
    for (const [k, raw] of Object.entries(json.fields)) {
      out[k] = decodeFirestoreRestValue(raw);
    }
    return out;
  } catch {
    return null;
  }
}
async function fetchRecipientTokens(recipientUids, fallbackSubs = []) {
  const fcmTokens = [];
  const webPushSubs = [];
  const seenEndpoints = /* @__PURE__ */ new Set();
  const seenFcm = /* @__PURE__ */ new Set();
  if (recipientUids.length === 0) {
    return { fcmTokens, webPushSubs };
  }
  try {
    const db = getAdminDb();
    await Promise.all(
      recipientUids.map(async (uid) => {
        try {
          const userTokensSnap = await db.collection("users").doc(uid).collection("fcmTokens").get();
          for (const d of userTokensSnap.docs) {
            const data = d.data();
            const token = typeof data.token === "string" ? data.token.trim() : "";
            if (token && !seenFcm.has(token)) {
              seenFcm.add(token);
              fcmTokens.push({
                docPath: `users/${uid}/fcmTokens/${d.id}`,
                token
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
    const uidChunks = [];
    for (let i = 0; i < recipientUids.length; i += 10) {
      uidChunks.push(recipientUids.slice(i, i + 10));
    }
    for (const chunk of uidChunks) {
      const snap = await db.collection("pushTokens").where("uid", "in", chunk).get();
      for (const d of snap.docs) {
        const data = d.data();
        const kind = String(data.kind || "");
        if (kind === "fcm") {
          const token = typeof data.token === "string" ? data.token.trim() : "";
          if (token && !seenFcm.has(token)) {
            seenFcm.add(token);
            fcmTokens.push({ docPath: `pushTokens/${d.id}`, token });
          }
        } else if (kind === "webpush") {
          const endpoint = typeof data.endpoint === "string" ? data.endpoint.trim() : "";
          const p256dh = typeof data.p256dh === "string" ? data.p256dh.trim() : "";
          const auth = typeof data.auth === "string" ? data.auth.trim() : "";
          if (endpoint && p256dh && auth && !seenEndpoints.has(endpoint)) {
            seenEndpoints.add(endpoint);
            webPushSubs.push({
              docId: d.id,
              subscription: { endpoint, keys: { p256dh, auth } }
            });
          }
        }
      }
    }
  } catch (err) {
    console.error("[CallsPush] Failed to load pushTokens:", getErrorCode(err), err);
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
async function filterUidsByAlertPreference(uids, kind) {
  if (uids.length === 0) return [];
  const db = getAdminDb();
  const allowed = [];
  await Promise.all(
    uids.map(async (uid) => {
      try {
        const prefSnap = await db.collection("users").doc(uid).collection("settings").doc("preferences").get();
        if (!prefSnap.exists) {
          allowed.push(uid);
          return;
        }
        const data = prefSnap.data();
        if (data.notificationsEnabled === false) {
          return;
        }
        if (kind === "call" && data.callAlertsEnabled === false) {
          return;
        }
        if (kind === "message" && data.messageAlertsEnabled === false) {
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
async function sendIncomingCallPushToRecipients(params) {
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
    bypassPreferenceFilter = false
  } = params;
  const errors = [];
  const eligibleUids = bypassPreferenceFilter ? recipientUids : await filterUidsByAlertPreference(recipientUids, "call");
  if (eligibleUids.length === 0) {
    errors.push("recipient/call-alerts-disabled");
    return { fcmSent: 0, webPushSent: 0, tokenCount: 0, errors };
  }
  const { fcmTokens, webPushSubs } = await fetchRecipientTokens(eligibleUids, fallbackSubs);
  const tag = `incoming-call-${callId}`;
  const kindWord = mode === "video" ? "video" : "voice";
  const callType = mode === "video" ? "video" : "voice";
  const title = isGroup && groupName ? `${groupName} \u2014 Incoming ${kindWord} call from ${callerName}` : `Incoming ${kindWord} call from ${callerName}`;
  const bodyText = "Tap Accept to join or Decline";
  const targetUrl = `/?call=${encodeURIComponent(callId)}`;
  let fcmSent = 0;
  let webPushSent = 0;
  if (fcmTokens.length === 0 && webPushSubs.length === 0) {
    errors.push("push/no-recipient-tokens-saved");
  }
  if (fcmTokens.length > 0) {
    try {
      const messaging = getAdminMessaging();
      const batchResp = await messaging.sendEachForMulticast({
        tokens: fcmTokens.map((t) => t.token),
        data: {
          type: "incoming_call",
          kind: "incoming_call",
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
          requireInteraction: "true"
        },
        android: {
          priority: "high",
          ttl: 3e4
        },
        webpush: {
          headers: {
            Urgency: "high",
            TTL: "30"
          }
        }
      });
      fcmSent = batchResp.successCount;
      batchResp.responses.forEach((resp) => {
        if (!resp.success && resp.error) {
          errors.push(`fcm/${getErrorCode(resp.error)}`);
        }
      });
      const db = getAdminDb();
      const staleDeletes = [];
      batchResp.responses.forEach((resp, idx) => {
        if (!resp.success && resp.error) {
          const code = getErrorCode(resp.error);
          console.warn("[CallsPush] FCM multicast item failed:", code);
          if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token") {
            const docPath = fcmTokens[idx]?.docPath;
            if (docPath) {
              staleDeletes.push(
                db.doc(docPath).delete().catch(
                  (delErr) => console.warn("[CallsPush] Stale FCM token delete failed:", getErrorCode(delErr))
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
      console.error("[CallsPush] FCM sendEachForMulticast failed:", code, err);
    }
  }
  if (webPushSubs.length > 0 && ensureVapidConfigured()) {
    const payload = JSON.stringify({
      type: "incoming_call",
      kind: "incoming_call",
      callId,
      channel,
      mode,
      callType: mode === "video" ? "video" : "voice",
      isGroup,
      callerUid,
      callerName,
      callerAvatar,
      groupName,
      title,
      body: bodyText,
      tag,
      url: targetUrl
    });
    await Promise.all(
      webPushSubs.map(async (item) => {
        try {
          await webPush.sendNotification(item.subscription, payload, {
            TTL: 30,
            urgency: "high"
          });
          webPushSent += 1;
        } catch (err) {
          const code = getErrorCode(err);
          errors.push(`webpush/${code}`);
          console.warn("[CallsPush] WebPush incoming_call failed:", code);
          const statusCode = err?.statusCode;
          if ((statusCode === 404 || statusCode === 410) && item.docId) {
            await getAdminDb().collection("pushTokens").doc(item.docId).delete().catch(
              (delErr) => console.warn("[CallsPush] Stale WebPush delete failed:", getErrorCode(delErr))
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
    errors
  };
}
async function saveMissedCallMessageOnServer(params) {
  const { callId, mode, isGroup, groupId, callerUid, callerName, callerAvatar, recipientUids } = params;
  const db = getAdminDb();
  const messageId = `missed_${callId}`;
  const missedText = mode === "video" ? "Missed video call" : "Missed voice call";
  const callHistory = {
    callId,
    mode,
    status: "missed",
    durationSec: 0,
    isGroup
  };
  if (isGroup && groupId) {
    try {
      const groupRef = db.collection("groupConversations").doc(groupId);
      const msgRef2 = groupRef.collection("messages").doc(messageId);
      const groupSnap = await groupRef.get();
      if (!groupSnap.exists) return;
      const gData = groupSnap.data();
      const gParticipants = Array.isArray(gData.participantUids) ? gData.participantUids.map(String).filter(Boolean) : [callerUid, ...recipientUids];
      const existingUnread = gData.unreadCount && typeof gData.unreadCount === "object" ? gData.unreadCount : {};
      const nextUnread = {};
      for (const uid of gParticipants) {
        nextUnread[uid] = uid === callerUid ? 0 : (Number(existingUnread[uid]) || 0) + 1;
      }
      const batch = db.batch();
      batch.set(
        msgRef2,
        {
          id: messageId,
          groupId,
          participantUids: gParticipants.slice(0, 8),
          senderId: callerUid,
          senderName: callerName.slice(0, 40) || "Member",
          senderAvatar: callerAvatar.slice(0, 1e3),
          type: "call_log",
          content: missedText,
          callHistory,
          reactions: {},
          timestamp: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        },
        { merge: false }
      );
      batch.update(groupRef, {
        lastMessage: {
          text: missedText,
          senderId: callerUid,
          type: "call_log",
          seen: false,
          timestamp: FieldValue.serverTimestamp()
        },
        unreadCount: nextUnread,
        updatedAt: FieldValue.serverTimestamp()
      });
      await batch.commit();
    } catch (err) {
      console.warn("[CallsPush] Group missed-call message save failed:", getErrorCode(err), err);
    }
    return;
  }
  const receiverId = recipientUids[0];
  if (!callerUid || !receiverId || receiverId === callerUid) return;
  const [participantA, participantB] = [callerUid, receiverId].sort();
  const pairId = `${participantA}__${participantB}`;
  const convRef = db.collection("conversations").doc(pairId);
  const msgRef = convRef.collection("messages").doc(messageId);
  try {
    const [convSnap, receiverUserSnap] = await Promise.all([
      convRef.get(),
      db.collection("users").doc(receiverId).get().catch(() => null)
    ]);
    const receiverData = receiverUserSnap && receiverUserSnap.exists ? receiverUserSnap.data() : {};
    const receiverName = typeof receiverData.name === "string" && receiverData.name.trim() ? receiverData.name.trim().slice(0, 40) : "Member";
    const receiverAvatar = typeof receiverData.avatar === "string" ? receiverData.avatar.slice(0, 1e3) : "";
    const batch = db.batch();
    if (!convSnap.exists) {
      batch.set(convRef, {
        id: pairId,
        participantA,
        participantB,
        participants: [participantA, participantB],
        participantNames: {
          [callerUid]: callerName.slice(0, 40) || "Member",
          [receiverId]: receiverName
        },
        participantAvatars: {
          [callerUid]: callerAvatar.slice(0, 1e3),
          [receiverId]: receiverAvatar
        },
        lastMessage: {
          text: missedText,
          senderId: callerUid,
          type: "call_log",
          seen: false,
          timestamp: FieldValue.serverTimestamp()
        },
        unreadCount: {
          [callerUid]: 0,
          [receiverId]: 1
        },
        typingBy: {
          [callerUid]: 0,
          [receiverId]: 0
        },
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
    } else {
      const existingConv = convSnap.data();
      const prevUnread = Number(existingConv.unreadCount?.[receiverId]) || 0;
      batch.update(convRef, {
        lastMessage: {
          text: missedText,
          senderId: callerUid,
          type: "call_log",
          seen: false,
          timestamp: FieldValue.serverTimestamp()
        },
        [`unreadCount.${receiverId}`]: prevUnread + 1,
        updatedAt: FieldValue.serverTimestamp()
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
        senderName: callerName.slice(0, 40) || "Member",
        type: "call_log",
        content: missedText,
        seen: false,
        reactions: {},
        callHistory,
        timestamp: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      },
      { merge: false }
    );
    const notifId = `notif_missed_${callId}`.slice(0, 128);
    batch.set(db.collection("users").doc(receiverId).collection("notifications").doc(notifId), {
      notificationId: notifId,
      recipientUid: receiverId,
      actorUid: callerUid,
      actorName: callerName.slice(0, 40) || "Member",
      actorAvatarUrl: callerAvatar.slice(0, 1e3),
      type: "missed_call",
      targetId: pairId,
      previewText: mode === "video" ? "Missed video call" : "Missed voice call",
      read: false,
      createdAt: FieldValue.serverTimestamp()
    });
    await batch.commit();
  } catch (err) {
    console.warn("[CallsPush] 1:1 missed-call message save failed:", getErrorCode(err), err);
  }
}
async function finalizeMissedCallOnServer(params) {
  const {
    callId,
    recipientUids,
    mode,
    isGroup,
    groupId,
    callerUid,
    callerName,
    callerAvatar,
    fallbackSubs = []
  } = params;
  const db = getAdminDb();
  const callRef = db.collection("calls").doc(callId);
  let shouldFinalize = false;
  try {
    shouldFinalize = await db.runTransaction(async (tx) => {
      const snap = await tx.get(callRef);
      if (!snap.exists) return false;
      const d = snap.data();
      if (d.missedHandledAt) return false;
      const st = String(d.status || "");
      if (st === "accepted" || st === "active" || st === "declined" || st === "ended") {
        return false;
      }
      tx.update(callRef, {
        status: "missed",
        missedHandledAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
      return true;
    });
  } catch (err) {
    console.warn("[CallsPush] finalizeMissedCall transaction error:", getErrorCode(err), err);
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
    recipientUids
  });
  const eligibleUids = await filterUidsByAlertPreference(recipientUids, "call");
  if (eligibleUids.length === 0) {
    return { finalized: true, fcmSent: 0, webPushSent: 0 };
  }
  const { fcmTokens, webPushSubs } = await fetchRecipientTokens(eligibleUids, fallbackSubs);
  const title = `Missed ${mode === "video" ? "video" : "voice"} call from ${callerName}`;
  const bodyText = "Tap to open the chat";
  const tag = `missed-call-${callId}`;
  const receiverUid = recipientUids[0] || "";
  const convId = !isGroup && callerUid && receiverUid ? [callerUid, receiverUid].sort().join("__") : groupId;
  const targetUrl = isGroup && groupId ? `/?openGroup=${encodeURIComponent(groupId)}` : `/?openChat=${encodeURIComponent(callerUid)}`;
  let fcmSent = 0;
  let webPushSent = 0;
  if (fcmTokens.length > 0) {
    try {
      const batchResp = await getAdminMessaging().sendEachForMulticast({
        tokens: fcmTokens.map((t) => t.token),
        data: {
          type: "missed_call",
          kind: "missed_call",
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
          url: targetUrl
        },
        android: {
          priority: "high",
          ttl: 36e5
        },
        webpush: {
          headers: {
            Urgency: "high",
            TTL: "3600"
          }
        }
      });
      fcmSent = batchResp.successCount;
    } catch (err) {
      console.warn("[CallsPush] Missed call FCM send failed:", getErrorCode(err));
    }
  }
  if (webPushSubs.length > 0 && ensureVapidConfigured()) {
    const payload = JSON.stringify({
      type: "missed_call",
      kind: "missed_call",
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
      url: targetUrl
    });
    await Promise.all(
      webPushSubs.map(async (item) => {
        try {
          await webPush.sendNotification(item.subscription, payload, {
            TTL: 3600,
            urgency: "high"
          });
          webPushSent += 1;
        } catch (err) {
          console.warn("[CallsPush] Missed call WebPush failed:", getErrorCode(err));
        }
      })
    );
  }
  return { finalized: true, fcmSent, webPushSent };
}
async function sendCallEndedSilentPush(callId, recipientUids, fallbackSubs = []) {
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
          type: "call_ended",
          kind: "call_ended",
          callId,
          tag
        },
        android: {
          priority: "high",
          ttl: 3e4
        },
        webpush: {
          headers: {
            Urgency: "high",
            TTL: "30"
          }
        }
      });
      fcmSent = batchResp.successCount;
      batchResp.responses.forEach((resp) => {
        if (!resp.success && resp.error) {
          console.warn("[CallsPush] FCM call_ended item failed:", getErrorCode(resp.error));
        }
      });
    } catch (err) {
      console.error("[CallsPush] FCM call_ended send failed:", getErrorCode(err), err);
    }
  }
  if (webPushSubs.length > 0 && ensureVapidConfigured()) {
    const payload = JSON.stringify({
      type: "call_ended",
      kind: "call_ended",
      callId,
      tag
    });
    await Promise.all(
      webPushSubs.map(async (item) => {
        try {
          await webPush.sendNotification(item.subscription, payload, {
            TTL: 30,
            urgency: "high"
          });
          webPushSent += 1;
        } catch (err) {
          console.warn("[CallsPush] WebPush call_ended failed:", getErrorCode(err));
        }
      })
    );
  }
  return { fcmSent, webPushSent };
}
async function handleNotifyCallRequest(params) {
  const verified = await verifyFirebaseBearerUser(params.authHeader);
  if (!verified) {
    return {
      status: 401,
      body: { error: "Authentication required.", code: "auth/unauthorized" }
    };
  }
  const db = getAdminDb();
  const eventType = typeof params.body?.event === "string" ? params.body.event.trim() : "";
  if (eventType === "test_call") {
    if (!hasServiceAccountCredentials() && process.env.VERCEL === "1") {
      return {
        status: 200,
        body: {
          ok: false,
          skipped: true,
          testCall: true,
          reason: "firebase/admin-not-configured",
          error: "FIREBASE_SERVICE_ACCOUNT_JSON is missing in Vercel environment variables, so the server cannot send FCM push alerts."
        }
      };
    }
    const testCallId = `test_call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const callerName2 = String(params.body?.callerName || verified.name || "Temple Cinema Test").trim().slice(0, 50);
    const callerAvatar2 = String(params.body?.callerAvatar || "").trim().slice(0, 1e3);
    const sent = await sendIncomingCallPushToRecipients({
      recipientUids: [verified.uid],
      callId: testCallId,
      channel: testCallId,
      mode: "video",
      isGroup: false,
      callerUid: verified.uid,
      callerName: callerName2,
      callerAvatar: callerAvatar2,
      groupName: "",
      fallbackSubs: params.fallbackSubs || [],
      bypassPreferenceFilter: true
    });
    return {
      status: 200,
      body: {
        ok: sent.fcmSent + sent.webPushSent > 0 || sent.errors.length === 0,
        testCall: true,
        callId: testCallId,
        ...sent
      }
    };
  }
  const callId = typeof params.body?.callId === "string" ? params.body.callId.trim() : "";
  if (!VALID_CALL_ID_RE.test(callId)) {
    return {
      status: 400,
      body: { error: "Invalid callId.", code: "call/invalid-id" }
    };
  }
  const bearerToken = extractBearerToken(params.authHeader) || "";
  let callData;
  let firestoreAdminAvailable = true;
  try {
    const snap = await db.collection("calls").doc(callId).get();
    if (!snap.exists) {
      return {
        status: 404,
        body: { error: "Call not found.", code: "call/not-found" }
      };
    }
    callData = snap.data();
  } catch (err) {
    firestoreAdminAvailable = false;
    const restData = await fetchCallDocViaRest(callId, bearerToken);
    if (restData) {
      callData = restData;
    } else {
      const code = getErrorCode(err);
      console.warn("[NotifyCall] Firestore read unavailable (Admin + REST):", code);
      return {
        status: 200,
        body: {
          ok: false,
          skipped: true,
          reason: "admin-firestore-unavailable",
          code
        }
      };
    }
  }
  const participantUids = Array.isArray(callData?.participantUids) ? callData.participantUids.map((u) => String(u || "")).filter(Boolean) : [];
  if (!participantUids.includes(verified.uid)) {
    return {
      status: 403,
      body: { error: "Not a call participant.", code: "call/not-participant" }
    };
  }
  if (eventType === "call_ended") {
    const endedRes = await sendCallEndedSilentPush(
      callId,
      participantUids,
      params.fallbackSubs || []
    );
    return {
      status: 200,
      body: { ok: true, callId, event: "call_ended", ...endedRes }
    };
  }
  const requestedTargets = Array.isArray(params.body?.targetUids) ? params.body.targetUids.map((u) => typeof u === "string" ? u.trim() : "").filter((u) => u && u !== verified.uid && participantUids.includes(u)) : [];
  const recipientUids = requestedTargets.length > 0 ? requestedTargets : participantUids.filter((u) => u !== verified.uid);
  if (recipientUids.length === 0) {
    return {
      status: 400,
      body: { error: "No target call recipients found.", code: "call/no-recipients" }
    };
  }
  const callerUid = typeof callData?.initiatorUid === "string" ? callData.initiatorUid : typeof callData?.callerUid === "string" ? callData.callerUid : verified.uid;
  const callerName = String(
    params.body?.callerName || callData?.initiatorName || callData?.callerName || verified.name || "Friend"
  ).trim().slice(0, 50);
  const callerAvatar = String(
    params.body?.callerAvatar || callData?.initiatorAvatar || callData?.callerAvatar || ""
  ).trim().slice(0, 1e3);
  const mode = params.body?.mode === "video" || params.body?.type === "video" || callData?.mode === "video" || callData?.type === "video" ? "video" : "audio";
  const isGroup = Boolean(params.body?.isGroup ?? callData?.isGroup);
  const groupId = String(params.body?.groupId || callData?.groupId || "").trim().slice(0, 128);
  const groupName = String(params.body?.groupName || callData?.groupName || "").trim().slice(0, 80);
  if (eventType === "call_cancelled" || eventType === "call_missed") {
    const missedRes = await finalizeMissedCallOnServer({
      callId,
      recipientUids,
      mode,
      isGroup,
      groupId,
      callerUid,
      callerName,
      callerAvatar,
      fallbackSubs: params.fallbackSubs || []
    });
    return {
      status: 200,
      body: { ok: true, callId, event: eventType, ...missedRes }
    };
  }
  if (!hasServiceAccountCredentials() && process.env.VERCEL === "1") {
    return {
      status: 200,
      body: {
        ok: false,
        skipped: true,
        reason: "firebase/admin-not-configured",
        error: "FIREBASE_SERVICE_ACCOUNT_JSON is not set in Vercel, so the server cannot read recipient FCM tokens or send background push alerts."
      }
    };
  }
  if (params.body?.immediate === true || process.env.VERCEL === "1") {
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
      fallbackSubs: params.fallbackSubs || []
    });
    return {
      status: 200,
      body: {
        ok: sent.fcmSent + sent.webPushSent > 0 || sent.errors.length === 0,
        callId,
        event: "incoming_call",
        fcmSent: sent.fcmSent,
        webPushSent: sent.webPushSent,
        tokenCount: sent.tokenCount,
        errors: sent.errors
      }
    };
  }
  if (activeRingLoops.has(callId)) {
    return {
      status: 200,
      body: { ok: true, callId, alreadyRinging: true }
    };
  }
  activeRingLoops.add(callId);
  const startedAt = Date.now();
  let iterations = 0;
  let lastStatus = String(callData?.status || "");
  let totalFcmSent = 0;
  let totalWebPushSent = 0;
  try {
    while (true) {
      let currentStatus = lastStatus;
      try {
        if (firestoreAdminAvailable) {
          const freshSnap = await db.collection("calls").doc(callId).get();
          if (!freshSnap.exists) {
            currentStatus = "ended";
          } else {
            const freshData = freshSnap.data();
            currentStatus = String(freshData.status || "");
          }
        } else {
          const restFresh = await fetchCallDocViaRest(callId, bearerToken);
          currentStatus = restFresh ? String(restFresh.status || "") : "ended";
        }
      } catch (err) {
        console.warn("[NotifyCall] Status poll failed:", getErrorCode(err));
        break;
      }
      lastStatus = currentStatus;
      if (!RINGING_STATUSES.has(currentStatus)) {
        if (currentStatus === "cancelled" || currentStatus === "missed") {
          await finalizeMissedCallOnServer({
            callId,
            recipientUids,
            mode,
            isGroup,
            groupId,
            callerUid,
            callerName,
            callerAvatar,
            fallbackSubs: params.fallbackSubs || []
          });
          lastStatus = "missed";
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
        fallbackSubs: params.fallbackSubs || []
      });
      iterations += 1;
      totalFcmSent += sent.fcmSent;
      totalWebPushSent += sent.webPushSent;
      if (Date.now() - startedAt >= RING_DURATION_MS) {
        await finalizeMissedCallOnServer({
          callId,
          recipientUids,
          mode,
          isGroup,
          groupId,
          callerUid,
          callerName,
          callerAvatar,
          fallbackSubs: params.fallbackSubs || []
        });
        lastStatus = "missed";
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
      totalWebPushSent
    }
  };
}
async function handleSendCallPushRequest(params) {
  return handleNotifyCallRequest({
    authHeader: params.authHeader,
    body: {
      ...params.body,
      immediate: true
    },
    fallbackSubs: params.fallbackSubs
  });
}

// api/send-call-push.ts
async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed. Use POST.", code: "http/method-not-allowed" });
    return;
  }
  try {
    const rawAuth = req.headers?.authorization;
    const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
    let body = {};
    if (typeof req.body === "string") {
      try {
        body = JSON.parse(req.body || "{}");
      } catch {
        res.status(400).json({ error: "Invalid JSON payload.", code: "http/invalid-json" });
        return;
      }
    } else if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
      body = req.body;
    }
    const result = await handleSendCallPushRequest({ authHeader, body });
    res.setHeader("Cache-Control", "no-store");
    res.status(result.status).json(result.body);
  } catch (err) {
    const code = getErrorCode(err);
    console.error("[Vercel send-call-push] Unexpected error:", code, err);
    res.status(500).json({ error: "Internal server error while sending call push.", code });
  }
}
export {
  handler as default
};
