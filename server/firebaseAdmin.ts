import fs from 'fs';
import path from 'path';
import {
  cert,
  getApp,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

const DEFAULT_PROJECT_ID = 'gen-lang-client-0144122586';
const DEFAULT_DATABASE_ID = 'ai-studio-templesolosmovie-0be6ede1-dda3-4eec-9c1c-ccbe322a4530';

let cachedConfig: FirebaseAppletConfig | null = null;

function readAppletConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const envDatabaseId = process.env.FIREBASE_DATABASE_ID?.trim();
  let fileConfig: FirebaseAppletConfig = {};

  try {
    const candidates = [
      path.join(process.cwd(), 'firebase-applet-config.json'),
      ...(import.meta.dirname
        ? [
            path.resolve(import.meta.dirname, '..', 'firebase-applet-config.json'),
            path.resolve(import.meta.dirname, '..', '..', 'firebase-applet-config.json'),
          ]
        : []),
    ];
    for (const configPath of candidates) {
      if (fs.existsSync(configPath)) {
        fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
        break;
      }
    }
  } catch (err) {
    console.warn('[FirebaseAdmin] Could not read firebase-applet-config.json:', getErrorCode(err));
  }

  cachedConfig = {
    projectId: envProjectId || fileConfig.projectId || DEFAULT_PROJECT_ID,
    firestoreDatabaseId:
      envDatabaseId || fileConfig.firestoreDatabaseId || DEFAULT_DATABASE_ID,
  };
  return cachedConfig;
}

export function getErrorCode(err: unknown): string {
  if (err && typeof err === 'object') {
    const rec = err as { code?: unknown; status?: unknown; errorInfo?: { code?: unknown } };
    if (typeof rec.code === 'string' && rec.code.trim()) return rec.code.trim();
    if (typeof rec.code === 'number') return String(rec.code);
    if (typeof rec.errorInfo?.code === 'string' && rec.errorInfo.code.trim()) {
      return rec.errorInfo.code.trim();
    }
    if (typeof rec.status === 'number') return `http-${rec.status}`;
  }
  return 'unknown-error';
}

function parseServiceAccountFromEnv(): ServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const jsonText = raw.startsWith('{')
      ? raw
      : Buffer.from(raw, 'base64').toString('utf-8');
    return JSON.parse(jsonText) as ServiceAccount;
  } catch (err) {
    console.error('[FirebaseAdmin] Invalid FIREBASE_SERVICE_ACCOUNT_JSON:', getErrorCode(err));
    return null;
  }
}

export function getAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }
  const { projectId } = readAppletConfig();
  const serviceAccount = parseServiceAccountFromEnv();
  if (serviceAccount) {
    return initializeApp({
      credential: cert(serviceAccount),
      projectId: projectId || serviceAccount.projectId,
    });
  }
  return initializeApp({
    ...(projectId ? { projectId } : {}),
  });
}

export function getAdminAuth(): Auth {
  return getAuth(getAdminApp());
}

export function getAdminDb(): Firestore {
  const app = getAdminApp();
  const { firestoreDatabaseId } = readAppletConfig();
  if (firestoreDatabaseId && firestoreDatabaseId !== '(default)') {
    return getFirestore(app, firestoreDatabaseId);
  }
  return getFirestore(app);
}

export function hasServiceAccountCredentials(): boolean {
  return Boolean(
    parseServiceAccountFromEnv() ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
  );
}

export function getAdminMessaging(): Messaging {
  return getMessaging(getAdminApp());
}

export { FieldValue };

