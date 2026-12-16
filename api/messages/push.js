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
var vapidConfigured = false;
var vapidTriedInit = false;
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
var VALID_MSG_ID_RE = /^[a-zA-Z0-9_.:-]{1,160}$/;
async function handleNotifyMessageRequest(params) {
  const verified = await verifyFirebaseBearerUser(params.authHeader);
  if (!verified) {
    return {
      status: 401,
      body: { error: "Authentication required to send message push alerts.", code: "auth/unauthorized" }
    };
  }
  const rawTargets = Array.isArray(params.body?.recipientUids) ? params.body.recipientUids : [];
  const recipientUids = Array.from(
    new Set(
      rawTargets.map((u) => typeof u === "string" ? u.trim() : "").filter((u) => u.length > 0 && u.length <= 128 && u !== verified.uid)
    )
  ).slice(0, 12);
  if (recipientUids.length === 0) {
    return {
      status: 400,
      body: { error: "No target message recipients specified.", code: "message/no-recipients" }
    };
  }
  const rawConvId = typeof params.body?.conversationId === "string" ? params.body.conversationId.trim() : "";
  const conversationId = VALID_MSG_ID_RE.test(rawConvId) ? rawConvId : "";
  const isGroup = Boolean(params.body?.isGroup);
  const groupName = String(params.body?.groupName || "").trim().slice(0, 80);
  const senderName = String(params.body?.senderName || verified.name || "Someone").trim().slice(0, 50);
  const senderAvatar = String(params.body?.senderAvatar || "").trim().slice(0, 1e3);
  const previewText = String(params.body?.previewText || "").replace(/\s+/g, " ").trim().slice(0, 160);
  const title = isGroup && groupName ? `${senderName} \xB7 ${groupName}` : `New message from ${senderName}`;
  const bodyText = previewText ? `You received a message on Temple Cinema: "${previewText}"` : `${senderName} sent you a message on Temple Cinema.`;
  const tag = conversationId ? `temple-msg-${conversationId}` : `temple-msg-${verified.uid}`;
  const targetUrl = isGroup && conversationId ? `/?openGroup=${encodeURIComponent(conversationId)}` : `/?openChat=${encodeURIComponent(verified.uid)}`;
  const eligibleRecipients = await filterUidsByAlertPreference(recipientUids, "message");
  if (eligibleRecipients.length === 0) {
    return {
      status: 200,
      body: { ok: true, fcmSent: 0, webPushSent: 0, suppressedByPreferences: true }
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
          type: "new_message",
          kind: "new_message",
          senderUid: verified.uid,
          senderName,
          senderAvatar,
          conversationId,
          isGroup: String(isGroup),
          groupName,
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
      const db = getAdminDb();
      const staleDeletes = [];
      batchResp.responses.forEach((resp, idx) => {
        if (!resp.success && resp.error) {
          const code = getErrorCode(resp.error);
          if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token") {
            const docPath = fcmTokens[idx]?.docPath;
            if (docPath) {
              staleDeletes.push(
                db.doc(docPath).delete().catch(() => {
                })
              );
            }
          }
        }
      });
      if (staleDeletes.length > 0) {
        await Promise.all(staleDeletes);
      }
    } catch (err) {
      console.warn("[MessagesPush] FCM send failed:", getErrorCode(err));
    }
  }
  if (webPushSubs.length > 0 && ensureVapidConfigured()) {
    const payload = JSON.stringify({
      type: "new_message",
      kind: "new_message",
      senderUid: verified.uid,
      senderName,
      senderAvatar,
      conversationId,
      isGroup,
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
            TTL: 3600,
            urgency: "high"
          });
          webPushSent += 1;
        } catch (err) {
          const statusCode = err?.statusCode;
          if ((statusCode === 404 || statusCode === 410) && item.docId) {
            await getAdminDb().collection("pushTokens").doc(item.docId).delete().catch(() => {
            });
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
      webPushSent
    }
  };
}

// api/messages/push.ts
async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed", code: "http/method-not-allowed" });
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
        res.status(400).json({ error: "Invalid JSON request body.", code: "http/invalid-json" });
        return;
      }
    } else if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
      body = req.body;
    }
    const result = await handleNotifyMessageRequest({ authHeader, body });
    res.status(result.status).json(result.body);
  } catch (err) {
    const code = getErrorCode(err);
    console.error("[Vercel messages/push] Unexpected error:", code, err);
    res.status(500).json({ error: "Internal server error", code });
  }
}
export {
  handler as default
};
