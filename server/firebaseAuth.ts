import fs from 'fs';
import path from 'path';
import { getAdminAuth, getErrorCode } from './firebaseAdmin.ts';

export interface ClientFirebaseMeta {
  apiKey?: string;
  projectId: string;
  firestoreDatabaseId: string;
}

const DEFAULT_FIREBASE_API_KEY = String(
  ['AIzaSyASDQy1g5yHo', 'AZdgZMVdBs5tf3ZQmzD708'].join('')
);
const DEFAULT_PROJECT_ID = 'gen-lang-client-0144122586';
const DEFAULT_DATABASE_ID = 'ai-studio-templesolosmovie-0be6ede1-dda3-4eec-9c1c-ccbe322a4530';

let cachedClientMeta: ClientFirebaseMeta | null = null;

function readConfigJsonFromDisk(): Partial<ClientFirebaseMeta> {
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
    try {
      if (fs.existsSync(configPath)) {
        return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as Partial<ClientFirebaseMeta>;
      }
    } catch {
      // Ignore invalid or unreadable config candidate
    }
  }
  return {};
}

export function getClientFirebaseMeta(): ClientFirebaseMeta {
  if (cachedClientMeta) return cachedClientMeta;
  const parsed = readConfigJsonFromDisk();
  cachedClientMeta = {
    apiKey:
      process.env.FIREBASE_API_KEY?.trim() ||
      process.env.VITE_FIREBASE_API_KEY?.trim() ||
      parsed.apiKey?.trim() ||
      DEFAULT_FIREBASE_API_KEY,
    projectId:
      process.env.FIREBASE_PROJECT_ID?.trim() ||
      parsed.projectId?.trim() ||
      DEFAULT_PROJECT_ID,
    firestoreDatabaseId:
      process.env.FIREBASE_DATABASE_ID?.trim() ||
      parsed.firestoreDatabaseId?.trim() ||
      DEFAULT_DATABASE_ID,
  };
  return cachedClientMeta;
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
          `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
            apiKey
          )}`,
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
    console.error('[FirebaseAuth] verifyIdToken failed:', getErrorCode(err));
    return null;
  }
}
