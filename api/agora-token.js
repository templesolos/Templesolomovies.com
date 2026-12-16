// server/agoraToken.ts
import { createRequire } from "module";
import agoraTokenPkg from "agora-token";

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

// server/gameRoomRegistry.ts
var activeRooms = /* @__PURE__ */ new Map();
function normalizeRoomCode(raw) {
  return String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 32);
}
function makeRegistryKey(gameType, roomCode) {
  return `${String(gameType || "game").trim().toLowerCase()}:${normalizeRoomCode(roomCode)}`;
}
function checkRegisteredRoomMembership(roomCode, uid, gameType) {
  const cleanCode = normalizeRoomCode(roomCode);
  const cleanUid = String(uid || "").trim();
  if (!cleanCode || !cleanUid) {
    return { found: false, isMember: false };
  }
  const normalizedType = String(gameType || "").trim().toLowerCase();
  if (normalizedType) {
    const exact = activeRooms.get(makeRegistryKey(normalizedType, cleanCode));
    if (exact) {
      return { found: true, isMember: exact.memberUids.has(cleanUid) };
    }
  }
  let foundAny = false;
  for (const record of activeRooms.values()) {
    if (record.roomCode === cleanCode) {
      foundAny = true;
      if (record.memberUids.has(cleanUid)) {
        return { found: true, isMember: true };
      }
    }
  }
  return { found: foundAny, isMember: false };
}

// server/agoraToken.ts
function resolveAgoraTokenModule() {
  const candidates = [
    agoraTokenPkg,
    agoraTokenPkg?.default
  ];
  for (const candidate of candidates) {
    if (candidate && typeof candidate === "object" && "RtcTokenBuilder" in candidate && "RtcRole" in candidate) {
      return candidate;
    }
  }
  try {
    const metaUrl = import.meta.url;
    if (metaUrl) {
      const req = createRequire(metaUrl);
      const loaded = req("agora-token");
      if (loaded?.RtcTokenBuilder && loaded?.RtcRole) {
        return loaded;
      }
    }
  } catch {
  }
  throw new Error("Agora token SDK failed to initialize on the server.");
}
function normalizeEnvSecret(raw) {
  return String(raw || "").trim().replace(/^(['"])(.*)\1$/, "$2").trim();
}
var AGORA_TOKEN_TTL_SECONDS = 3600;
var VALID_CHANNEL_REGEX = /^[a-zA-Z0-9!#$%&()+\-:;<=.>?@[\]^_{}|~, ]{1,64}$/;
var VALID_ROOM_ID_REGEX = /^[A-Z0-9_-]{3,32}$/;
function readFirebaseProjectMeta() {
  return getClientFirebaseMeta();
}
function decodeFirestoreStringList(field) {
  if (!field || typeof field !== "object") return [];
  const arr = field.arrayValue?.values;
  if (!Array.isArray(arr)) return [];
  return arr.map((v) => String(v?.stringValue || "").trim()).filter(Boolean);
}
function decodeFirestoreParticipantUids(field) {
  if (!field || typeof field !== "object") return [];
  const arr = field.arrayValue?.values;
  if (!Array.isArray(arr)) return [];
  return arr.map((entry) => String(entry?.mapValue?.fields?.userId?.stringValue || "").trim()).filter(Boolean);
}
var VALID_CALL_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;
var ENDED_CALL_STATUSES = /* @__PURE__ */ new Set([
  "ended",
  "missed",
  "declined",
  "cancelled",
  "busy",
  "failed"
]);
async function verifyFirestoreCallMembership(callId, uid, callerIdToken) {
  if (!VALID_CALL_ID_REGEX.test(callId)) {
    return { found: false, isParticipant: false, ended: false, channelName: callId };
  }
  const { projectId, firestoreDatabaseId } = readFirebaseProjectMeta();
  if (projectId && firestoreDatabaseId && callerIdToken) {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(
        firestoreDatabaseId
      )}/documents/calls/${encodeURIComponent(callId)}`;
      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${callerIdToken}`
        }
      });
      if (resp.ok) {
        const docJson = await resp.json();
        const fields = docJson.fields || {};
        const initiatorUid = String(
          fields.initiatorUid?.stringValue || ""
        ).trim();
        const receiverId = String(
          fields.receiverId?.stringValue || ""
        ).trim();
        const isGroup = Boolean(
          fields.isGroup?.booleanValue
        );
        const status = String(
          fields.status?.stringValue || ""
        ).trim().toLowerCase();
        const channel = String(
          fields.channel?.stringValue || callId
        ).trim();
        const participantUids = decodeFirestoreStringList(fields.participantUids);
        const isParticipant = initiatorUid === uid || receiverId === uid || isGroup && participantUids.includes(uid) || participantUids.includes(uid);
        return {
          found: true,
          isParticipant,
          ended: ENDED_CALL_STATUSES.has(status),
          channelName: channel || callId
        };
      }
      if (resp.status === 404) {
        return { found: false, isParticipant: false, ended: false, channelName: callId };
      }
      if (resp.status === 403) {
        return { found: true, isParticipant: false, ended: false, channelName: callId };
      }
    } catch (err) {
      console.warn("[AgoraToken] Firestore REST call lookup warning:", getErrorCode(err));
    }
  }
  try {
    const snap = await getAdminDb().collection("calls").doc(callId).get();
    if (!snap.exists) {
      return { found: false, isParticipant: false, ended: false, channelName: callId };
    }
    const data = snap.data();
    if (!data) {
      return { found: false, isParticipant: false, ended: false, channelName: callId };
    }
    const initiatorUid = String(data.initiatorUid || "").trim();
    const receiverId = String(data.receiverId || "").trim();
    const participantUids = Array.isArray(data.participantUids) ? data.participantUids.map((v) => String(v || "").trim()).filter(Boolean) : [];
    const status = String(data.status || "").trim().toLowerCase();
    const channel = String(data.channel || callId).trim();
    const isParticipant = initiatorUid === uid || receiverId === uid || participantUids.includes(uid);
    return {
      found: true,
      isParticipant,
      ended: ENDED_CALL_STATUSES.has(status),
      channelName: channel || callId
    };
  } catch (err) {
    console.warn("[AgoraToken] Admin SDK call lookup fallback failed:", getErrorCode(err));
    return {
      found: false,
      isParticipant: false,
      ended: false,
      channelName: callId,
      lookupFailed: true
    };
  }
}
async function verifyRemoteGameServerMembership(roomCode, callerIdToken, gameType) {
  const rawBase = String(
    process.env.GAME_SERVER_URL || process.env.VITE_GAME_SERVER_URL || ""
  ).trim().replace(/\/+$/, "");
  if (!rawBase || !callerIdToken) {
    return { found: false, isMember: false };
  }
  if (!/^https:\/\//i.test(rawBase) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawBase)) {
    return { found: false, isMember: false };
  }
  try {
    const qs = new URLSearchParams({ roomCode });
    if (gameType) qs.set("gameType", gameType);
    const resp = await fetch(`${rawBase}/api/game-rooms/membership?${qs.toString()}`, {
      headers: {
        Authorization: `Bearer ${callerIdToken}`
      },
      cache: "no-store"
    });
    if (!resp.ok) {
      return { found: false, isMember: false };
    }
    const payload = await resp.json().catch(() => ({}));
    return {
      found: Boolean(payload.found),
      isMember: Boolean(payload.isMember)
    };
  } catch (err) {
    console.warn("[AgoraToken] Remote game server membership check failed:", getErrorCode(err));
    return { found: false, isMember: false };
  }
}
async function verifyFirestoreRoomMembership(roomCode, uid, callerIdToken) {
  if (!VALID_ROOM_ID_REGEX.test(roomCode)) {
    return { found: false, isMember: false };
  }
  const { projectId, firestoreDatabaseId } = readFirebaseProjectMeta();
  if (projectId && firestoreDatabaseId && callerIdToken) {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(
        firestoreDatabaseId
      )}/documents/gameRooms/${encodeURIComponent(roomCode)}`;
      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${callerIdToken}`
        }
      });
      if (resp.ok) {
        const docJson = await resp.json();
        const fields = docJson.fields || {};
        const hostUid = String(
          fields.hostUserId?.stringValue || ""
        ).trim();
        const participantUids = decodeFirestoreStringList(fields.participantUids);
        const participantRecordUids = decodeFirestoreParticipantUids(fields.participants);
        const allMembers = /* @__PURE__ */ new Set([
          ...hostUid ? [hostUid] : [],
          ...participantUids,
          ...participantRecordUids
        ]);
        return { found: true, isMember: allMembers.has(uid) };
      }
      if (resp.status === 404) {
        return { found: false, isMember: false };
      }
    } catch (err) {
      console.warn("[AgoraToken] Firestore REST room lookup warning:", getErrorCode(err));
    }
  }
  try {
    const snap = await getAdminDb().collection("gameRooms").doc(roomCode).get();
    if (!snap.exists) {
      return { found: false, isMember: false };
    }
    const data = snap.data();
    if (!data) {
      return { found: false, isMember: false };
    }
    const hostUid = String(data.hostUserId || "").trim();
    const participantUids = Array.isArray(data.participantUids) ? data.participantUids.map((v) => String(v || "").trim()).filter(Boolean) : [];
    const participants = Array.isArray(data.participants) ? data.participants.map(
      (p) => p && typeof p === "object" ? String(p.userId || "").trim() : ""
    ).filter(Boolean) : [];
    const allMembers = /* @__PURE__ */ new Set([
      ...hostUid ? [hostUid] : [],
      ...participantUids,
      ...participants
    ]);
    return { found: true, isMember: allMembers.has(uid) };
  } catch (err) {
    console.warn("[AgoraToken] Admin SDK room lookup fallback failed:", getErrorCode(err));
    return { found: false, isMember: false, lookupFailed: true };
  }
}
function normalizeRoomLookupId(rawChannelOrRoom) {
  const trimmed = String(rawChannelOrRoom || "").trim();
  const lastSegment = trimmed.includes(":") ? trimmed.split(":").pop() || trimmed : trimmed;
  return lastSegment.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 32);
}
async function handleAgoraTokenRequest(params) {
  const appId = normalizeEnvSecret(process.env.AGORA_APP_ID);
  const appCertificate = normalizeEnvSecret(process.env.AGORA_APP_CERTIFICATE);
  if (!appId || !appCertificate) {
    return {
      status: 503,
      body: {
        error: "Voice & video calls are not configured on the server yet (missing AGORA_APP_ID or AGORA_APP_CERTIFICATE).",
        code: "agora/not-configured"
      }
    };
  }
  const rawToken = extractBearerToken(params.authHeader);
  if (!rawToken) {
    return {
      status: 401,
      body: {
        error: "Please log in to your Temple Cinema account to join calls or voice chat.",
        code: "auth/unauthorized"
      }
    };
  }
  const verifiedUser = await verifyFirebaseBearerUser(params.authHeader);
  if (!verifiedUser?.uid) {
    return {
      status: 401,
      body: {
        error: "Your login session expired. Please sign in again to use calls or voice chat.",
        code: "auth/invalid-token"
      }
    };
  }
  const requestedUserId = String(params.body.userId || params.body.uid || "").trim();
  if (requestedUserId && requestedUserId !== verifiedUser.uid) {
    return {
      status: 403,
      body: {
        error: "Voice token request rejected: user ID does not match the signed-in account.",
        code: "auth/user-mismatch"
      }
    };
  }
  const explicitCallId = String(params.body.callId || "").trim();
  const rawChannel = String(
    params.body.channelName || params.body.channel || explicitCallId || params.body.roomId || params.body.roomCode || ""
  ).trim();
  const channelType = String(params.body.channelType || "").trim().toLowerCase();
  const isCallRequest = channelType === "call" || Boolean(explicitCallId) || /^call_[a-zA-Z0-9_-]{3,120}$/.test(rawChannel) || /^test_call_[a-zA-Z0-9_-]{3,120}$/.test(rawChannel);
  if (isCallRequest) {
    const targetCallId = explicitCallId || rawChannel;
    if (!VALID_CALL_ID_REGEX.test(targetCallId) || !VALID_CHANNEL_REGEX.test(rawChannel)) {
      return {
        status: 400,
        body: {
          error: "A valid call ID and Agora channel are required.",
          code: "agora/invalid-call-channel"
        }
      };
    }
    const callCheck = await verifyFirestoreCallMembership(
      targetCallId,
      verifiedUser.uid,
      rawToken
    );
    if (callCheck.lookupFailed && !callCheck.found) {
      return {
        status: 503,
        body: {
          error: "Could not verify call participation right now. Please try again.",
          code: "call/verification-unavailable"
        }
      };
    }
    if (!callCheck.found) {
      return {
        status: 404,
        body: {
          error: "This call session was not found or has expired.",
          code: "call/not-found"
        }
      };
    }
    if (!callCheck.isParticipant) {
      return {
        status: 403,
        body: {
          error: "Access denied: only call participants can join this Agora channel.",
          code: "call/not-participant"
        }
      };
    }
    if (callCheck.ended) {
      return {
        status: 409,
        body: {
          error: "This call has already ended.",
          code: "call/already-ended"
        }
      };
    }
    try {
      const { RtcRole, RtcTokenBuilder } = resolveAgoraTokenModule();
      const channelName = (rawChannel || callCheck.channelName || targetCallId).slice(0, 64);
      const token = RtcTokenBuilder.buildTokenWithUserAccount(
        appId,
        appCertificate,
        channelName,
        verifiedUser.uid,
        RtcRole.PUBLISHER,
        AGORA_TOKEN_TTL_SECONDS,
        AGORA_TOKEN_TTL_SECONDS
      );
      const expiresAt = Date.now() + AGORA_TOKEN_TTL_SECONDS * 1e3;
      return {
        status: 200,
        body: {
          token,
          appId,
          channelName,
          callId: targetCallId,
          uid: verifiedUser.uid,
          userId: verifiedUser.uid,
          expiresInSeconds: AGORA_TOKEN_TTL_SECONDS,
          expiresAt
        }
      };
    } catch (err) {
      console.error("[AgoraToken] Call token generation failed:", getErrorCode(err));
      return {
        status: 500,
        body: {
          error: "Failed to generate call token on the server.",
          code: "agora/token-generation-failed"
        }
      };
    }
  }
  if (!rawChannel || !VALID_CHANNEL_REGEX.test(rawChannel)) {
    return {
      status: 400,
      body: {
        error: "A valid game room ID is required to join voice chat.",
        code: "agora/invalid-channel"
      }
    };
  }
  const roomLookupId = normalizeRoomLookupId(rawChannel);
  if (!roomLookupId || !VALID_ROOM_ID_REGEX.test(roomLookupId)) {
    return {
      status: 400,
      body: {
        error: "A valid game room ID is required to join voice chat.",
        code: "agora/invalid-channel"
      }
    };
  }
  const explicitRoomRef = String(params.body.roomId || params.body.roomCode || "").trim();
  if (explicitRoomRef && normalizeRoomLookupId(explicitRoomRef) !== roomLookupId) {
    return {
      status: 400,
      body: {
        error: "Channel name must match the target game room ID.",
        code: "agora/channel-room-mismatch"
      }
    };
  }
  const gameType = String(params.body.gameType || "").trim().toLowerCase() || null;
  const inMemoryCheck = checkRegisteredRoomMembership(
    roomLookupId,
    verifiedUser.uid,
    gameType
  );
  let authorizedInRoom = inMemoryCheck.isMember;
  let roomFound = inMemoryCheck.found;
  if (!authorizedInRoom) {
    const remoteCheck = await verifyRemoteGameServerMembership(roomLookupId, rawToken, gameType);
    if (remoteCheck.found) {
      roomFound = true;
      authorizedInRoom = remoteCheck.isMember;
    }
  }
  if (!authorizedInRoom) {
    const firestoreCheck = await verifyFirestoreRoomMembership(
      roomLookupId,
      verifiedUser.uid,
      rawToken
    );
    if (firestoreCheck.found) {
      roomFound = true;
      authorizedInRoom = firestoreCheck.isMember;
    } else if (firestoreCheck.lookupFailed && !roomFound) {
      return {
        status: 503,
        body: {
          error: "Could not verify game room membership right now. Please try again.",
          code: "room/verification-unavailable"
        }
      };
    }
  }
  if (!roomFound) {
    return {
      status: 404,
      body: {
        error: `Game room "${roomLookupId || rawChannel}" was not found or has already ended.`,
        code: "room/not-found"
      }
    };
  }
  if (!authorizedInRoom) {
    return {
      status: 403,
      body: {
        error: "Access denied: only players inside this game room can get a voice token.",
        code: "room/not-member"
      }
    };
  }
  try {
    const { RtcRole, RtcTokenBuilder } = resolveAgoraTokenModule();
    const channelName = roomLookupId;
    const token = RtcTokenBuilder.buildTokenWithUserAccount(
      appId,
      appCertificate,
      channelName,
      verifiedUser.uid,
      RtcRole.PUBLISHER,
      AGORA_TOKEN_TTL_SECONDS,
      AGORA_TOKEN_TTL_SECONDS
    );
    const expiresAt = Date.now() + AGORA_TOKEN_TTL_SECONDS * 1e3;
    return {
      status: 200,
      body: {
        token,
        appId,
        channelName,
        roomId: roomLookupId,
        uid: verifiedUser.uid,
        userId: verifiedUser.uid,
        expiresInSeconds: AGORA_TOKEN_TTL_SECONDS,
        expiresAt
      }
    };
  } catch (err) {
    console.error("[AgoraToken] Token generation failed:", getErrorCode(err));
    return {
      status: 500,
      body: {
        error: "Failed to generate voice chat token on the server.",
        code: "agora/token-generation-failed"
      }
    };
  }
}

// api/agora-token.ts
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
        res.status(400).json({ error: "Invalid JSON request body.", code: "http/invalid-json" });
        return;
      }
    } else if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
      body = req.body;
    }
    const result = await handleAgoraTokenRequest({ authHeader, body });
    res.setHeader("Cache-Control", "no-store");
    res.status(result.status).json(result.body);
  } catch (err) {
    const code = getErrorCode(err);
    console.error("[Vercel agora-token] Unexpected error:", code, err);
    res.status(500).json({
      error: "Internal server error while creating voice token.",
      code
    });
  }
}
export {
  handler as default
};
