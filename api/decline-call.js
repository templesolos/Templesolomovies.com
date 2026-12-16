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
var VALID_CALL_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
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
async function patchCallStatusViaRest(callId, status, bearerToken) {
  const { projectId, firestoreDatabaseId } = getClientFirebaseMeta();
  if (!projectId || !firestoreDatabaseId || !bearerToken) return false;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/calls/${encodeURIComponent(callId)}?updateMask.fieldPaths=status&updateMask.fieldPaths=updatedAt`;
  try {
    const resp = await fetch(url, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        fields: {
          status: { stringValue: status },
          updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
        }
      })
    });
    return resp.ok;
  } catch {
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
async function handleDeclineCallRequest(params) {
  const verified = await verifyFirebaseBearerUser(params.authHeader);
  if (!verified) {
    return {
      status: 401,
      body: { error: "Authentication required.", code: "auth/unauthorized" }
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
  try {
    let data = null;
    let usedAdmin = false;
    try {
      const db = getAdminDb();
      const callRef = db.collection("calls").doc(callId);
      const snap = await callRef.get();
      if (!snap.exists) {
        return {
          status: 404,
          body: { error: "Call not found.", code: "call/not-found" }
        };
      }
      data = snap.data();
      usedAdmin = true;
    } catch {
      data = await fetchCallDocViaRest(callId, bearerToken);
    }
    if (!data) {
      return {
        status: 404,
        body: { error: "Call not found.", code: "call/not-found" }
      };
    }
    const participantUids = Array.isArray(data.participantUids) ? data.participantUids.map((u) => String(u || "")).filter(Boolean) : [];
    if (!participantUids.includes(verified.uid)) {
      return {
        status: 403,
        body: { error: "Not a call participant.", code: "call/not-participant" }
      };
    }
    if (usedAdmin) {
      await getAdminDb().collection("calls").doc(callId).update({
        status: "declined",
        updatedAt: FieldValue.serverTimestamp()
      });
    } else {
      await patchCallStatusViaRest(callId, "declined", bearerToken);
    }
    const initiatorUid = typeof data.initiatorUid === "string" ? data.initiatorUid : typeof data.callerUid === "string" ? data.callerUid : "";
    if (initiatorUid && initiatorUid !== verified.uid && params.onCallDeclinedInProcess) {
      params.onCallDeclinedInProcess({
        callId,
        fromUid: verified.uid,
        toUid: initiatorUid
      });
    }
    const notifyTargets = participantUids.filter(Boolean);
    await sendCallEndedSilentPush(callId, notifyTargets, params.fallbackSubs || []).catch(() => null);
    return {
      status: 200,
      body: { ok: true, callId, status: "declined" }
    };
  } catch (err) {
    const code = getErrorCode(err);
    console.error("[DeclineCall] Failed:", code, err);
    return {
      status: 500,
      body: { error: "Failed to decline call.", code }
    };
  }
}

// api/decline-call.ts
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
    const result = await handleDeclineCallRequest({ authHeader, body });
    res.status(result.status).json(result.body);
  } catch (err) {
    const code = getErrorCode(err);
    console.error("[Vercel decline-call] Unexpected error:", code, err);
    res.status(500).json({ error: "Internal server error", code });
  }
}
export {
  handler as default
};
