// server/firebaseAuth.ts
import fs2 from "fs";
import path2 from "path";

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

// server/firebaseAuth.ts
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

// server/iceServers.ts
var STANDARD_STUN_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
  { urls: "stun:stun3.l.google.com:19302" },
  { urls: "stun:stun4.l.google.com:19302" }
];
var ICE_CACHE_TTL_MS = 4 * 60 * 1e3;
var cachedDynamicTurnServers = [];
var cachedDynamicTurnAt = 0;
var cachedEnvFingerprint = "";
var inFlightTurnFetch = null;
function isValidIceUri(uri) {
  const lower = uri.trim().toLowerCase();
  return lower.startsWith("stun:") || lower.startsWith("stuns:") || lower.startsWith("turn:") || lower.startsWith("turns:");
}
function isHttpEndpoint(value) {
  const lower = value.trim().toLowerCase();
  return lower.startsWith("https://") || lower.startsWith("http://");
}
function normalizeIceServerPayload(raw) {
  let candidateList = [];
  if (Array.isArray(raw)) {
    candidateList = raw;
  } else if (raw && typeof raw === "object") {
    const obj = raw;
    if (Array.isArray(obj.iceServers)) {
      candidateList = obj.iceServers;
    } else if (obj.v && typeof obj.v === "object" && Array.isArray(obj.v.iceServers)) {
      candidateList = obj.v.iceServers;
    } else if (obj.urls || obj.url) {
      candidateList = [obj];
    }
  }
  const normalized = [];
  for (const item of candidateList) {
    if (!item || typeof item !== "object") continue;
    const rec = item;
    const rawUrls = rec.urls ?? rec.url;
    const urls = (Array.isArray(rawUrls) ? rawUrls : typeof rawUrls === "string" ? rawUrls.split(",") : []).map((entry) => typeof entry === "string" ? entry.trim() : "").filter((entry) => entry && isValidIceUri(entry));
    if (urls.length === 0) continue;
    const username = typeof rec.username === "string" && rec.username.trim() ? rec.username.trim() : void 0;
    const credential = typeof rec.credential === "string" && rec.credential.trim() ? rec.credential.trim() : void 0;
    normalized.push({
      urls: urls.length === 1 ? urls[0] : urls,
      ...username ? { username } : {},
      ...credential ? { credential } : {}
    });
  }
  return normalized;
}
function mergeServerLists(...lists) {
  const seen = /* @__PURE__ */ new Set();
  const merged = [];
  for (const list of lists) {
    for (const item of list) {
      const urls = (Array.isArray(item.urls) ? item.urls : [item.urls]).map((u) => String(u).trim()).filter((u) => u && isValidIceUri(u));
      if (urls.length === 0) continue;
      const key = `${urls.join(",")}|${item.username || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({
        urls: urls.length === 1 ? urls[0] : urls,
        ...item.username ? { username: item.username } : {},
        ...item.credential ? { credential: item.credential } : {}
      });
    }
  }
  return merged.length > 0 ? merged : STANDARD_STUN_SERVERS.map((entry) => ({ ...entry }));
}
function buildMeteredTurnCredentialsEndpoint(rawAppNameOrDomain, apiKey) {
  if (!rawAppNameOrDomain || !apiKey) return null;
  const cleaned = rawAppNameOrDomain.trim().replace(/^https?:\/\//i, "").split("/")[0].replace(/\.metered\.live$/i, "").trim();
  if (!/^[a-zA-Z0-9-]{1,63}$/.test(cleaned)) {
    return null;
  }
  return `https://${cleaned}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`;
}
function resolveTurnApiEndpointFromEnv() {
  const meteredAppName = String(
    process.env.METERED_APP_NAME || process.env.METERED_DOMAIN || ""
  ).trim();
  const meteredApiKey = String(
    process.env.METERED_API_KEY || process.env.TURN_API_KEY || ""
  ).trim();
  if (meteredAppName && meteredApiKey) {
    const meteredUrl = buildMeteredTurnCredentialsEndpoint(meteredAppName, meteredApiKey);
    if (meteredUrl) {
      return {
        url: meteredUrl,
        fingerprint: `metered:${meteredAppName}`
      };
    }
  }
  const rawTurnApi = String(process.env.TURN_API || process.env.TURN_API_URL || "").trim();
  const rawTurnUrl = String(process.env.TURN_URL || "").trim();
  if (rawTurnApi && isHttpEndpoint(rawTurnApi)) {
    const url = meteredApiKey && !rawTurnApi.includes("apiKey=") ? `${rawTurnApi}${rawTurnApi.includes("?") ? "&" : "?"}apiKey=${encodeURIComponent(meteredApiKey)}` : rawTurnApi;
    return { url, fingerprint: `custom:${rawTurnApi.split("?")[0]}` };
  }
  if (rawTurnUrl && isHttpEndpoint(rawTurnUrl)) {
    const url = meteredApiKey && !rawTurnUrl.includes("apiKey=") ? `${rawTurnUrl}${rawTurnUrl.includes("?") ? "&" : "?"}apiKey=${encodeURIComponent(meteredApiKey)}` : rawTurnUrl;
    return { url, fingerprint: `custom:${rawTurnUrl.split("?")[0]}` };
  }
  return null;
}
function getIceServersFromEnv() {
  const turnUrl = String(process.env.TURN_URL || "").trim();
  const turnApiRaw = String(process.env.TURN_API || "").trim();
  const turnUsername = String(process.env.TURN_USERNAME || "").trim();
  const turnCredential = String(process.env.TURN_CREDENTIAL || "").trim();
  const staticTurn = [];
  const rawSources = [turnUrl, !isHttpEndpoint(turnApiRaw) ? turnApiRaw : ""].filter(Boolean);
  for (const src of rawSources) {
    const parsedUrls = src.split(",").map((entry) => entry.trim()).filter((entry) => entry && isValidIceUri(entry));
    for (const urls of parsedUrls) {
      staticTurn.push({
        urls,
        ...turnUsername ? { username: turnUsername } : {},
        ...turnCredential ? { credential: turnCredential } : {}
      });
    }
  }
  const endpoint = resolveTurnApiEndpointFromEnv();
  const envFingerprint = endpoint?.fingerprint || "";
  const cacheValid = cachedDynamicTurnServers.length > 0 && cachedEnvFingerprint === envFingerprint && Date.now() - cachedDynamicTurnAt < ICE_CACHE_TTL_MS;
  const cached = cacheValid ? cachedDynamicTurnServers : [];
  return mergeServerLists(STANDARD_STUN_SERVERS, staticTurn, cached);
}
async function resolveIceServersFromEnv() {
  const base = getIceServersFromEnv();
  const endpoint = resolveTurnApiEndpointFromEnv();
  if (!endpoint) {
    return base;
  }
  const cacheValid = cachedDynamicTurnServers.length > 0 && cachedEnvFingerprint === endpoint.fingerprint && Date.now() - cachedDynamicTurnAt < ICE_CACHE_TTL_MS;
  if (cacheValid) {
    return mergeServerLists(base, cachedDynamicTurnServers);
  }
  if (!inFlightTurnFetch) {
    inFlightTurnFetch = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5e3);
      try {
        const response = await fetch(endpoint.url, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal
        });
        if (!response.ok) {
          console.warn("[IceServers] Metered TURN endpoint returned HTTP", response.status);
          return base;
        }
        const payload = await response.json();
        const dynamic = normalizeIceServerPayload(payload);
        if (dynamic.length > 0) {
          cachedDynamicTurnServers = dynamic;
          cachedDynamicTurnAt = Date.now();
          cachedEnvFingerprint = endpoint.fingerprint;
          return mergeServerLists(base, dynamic);
        }
      } catch (err) {
        console.warn(
          "[IceServers] Failed resolving Metered TURN credentials:",
          err instanceof Error ? err.message : "unknown"
        );
      } finally {
        clearTimeout(timer);
        inFlightTurnFetch = null;
      }
      return base;
    })();
  }
  return inFlightTurnFetch;
}
async function handleTurnCredentialsRequest(params) {
  const verified = await verifyFirebaseBearerUser(params.authHeader);
  if (!verified?.uid) {
    return {
      status: 401,
      body: {
        error: "Authentication required to fetch TURN credentials.",
        code: "auth/unauthorized"
      }
    };
  }
  const iceServers = await resolveIceServersFromEnv();
  return {
    status: 200,
    body: {
      iceServers
    }
  };
}

// api/turn-credentials.ts
async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).json({ error: "Method not allowed. Use GET.", code: "http/method-not-allowed" });
    return;
  }
  try {
    const rawAuth = req.headers?.authorization;
    const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
    const result = await handleTurnCredentialsRequest({ authHeader });
    res.setHeader("Cache-Control", "no-store");
    res.status(result.status).json(result.body);
  } catch (err) {
    const code = getErrorCode(err);
    console.error("[Vercel turn-credentials] Unexpected error:", code);
    res.status(500).json({ error: "Internal server error", code });
  }
}
export {
  handler as default
};
