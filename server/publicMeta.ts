import type express from 'express';
import fs from 'fs';
import path from 'path';
import {
  generateUsernameSuggestions,
  normalizeUsername,
  validateUsername,
} from '../src/utils/username.ts';

interface FirebaseConfigSubset {
  projectId?: string;
  firestoreDatabaseId?: string;
}

interface FirestoreRestValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
}

interface FirestoreRestDoc {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

function readFirebaseTarget(rootDir: string): { projectId: string; databaseId: string } | null {
  try {
    const cfgPath = path.join(rootDir, 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FirebaseConfigSubset;
    if (!raw.projectId) return null;
    return {
      projectId: raw.projectId,
      databaseId: raw.firestoreDatabaseId || '(default)',
    };
  } catch {
    return null;
  }
}

function fromFsValue(v?: FirestoreRestValue): unknown {
  if (!v) return undefined;
  if (typeof v.stringValue === 'string') return v.stringValue;
  if (typeof v.booleanValue === 'boolean') return v.booleanValue;
  if (typeof v.integerValue === 'string') return Number(v.integerValue);
  if (typeof v.doubleValue === 'number') return v.doubleValue;
  if (typeof v.timestampValue === 'string') return Date.parse(v.timestampValue);
  return undefined;
}

function decodeFirestoreFields(fields?: Record<string, FirestoreRestValue>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFsValue(v);
  }
  return out;
}

async function fetchFirestoreDoc(
  target: { projectId: string; databaseId: string },
  docPath: string
): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    target.projectId
  )}/databases/${encodeURIComponent(target.databaseId)}/documents/${docPath}`;
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!res.ok) return null;
    const json = (await res.json()) as FirestoreRestDoc;
    return decodeFirestoreFields(json.fields);
  } catch {
    return null;
  }
}

async function fetchUserReelsRest(
  target: { projectId: string; databaseId: string },
  uid: string
): Promise<Array<Record<string, unknown>>> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    target.projectId
  )}/databases/${encodeURIComponent(target.databaseId)}/documents:runQuery`;
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'reels' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'authorUid' },
              op: 'EQUAL',
              value: { stringValue: uid },
            },
          },
          limit: 12,
        },
      }),
    });
    clearTimeout(timeoutId);
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{ document?: FirestoreRestDoc }>;
    return rows
      .filter((r) => Boolean(r.document?.fields))
      .map((r) => decodeFirestoreFields(r.document?.fields));
  } catch {
    return [];
  }
}

export interface ResolvedPublicProfileResult {
  found: boolean;
  redirectedFrom?: string;
  profile?: {
    uid: string;
    displayName: string;
    username: string;
    bio: string;
    avatarUrl: string;
    followersCount: number;
    followingCount: number;
    reelsCount: number;
    isPrivate: boolean;
  };
  reels: Array<Record<string, unknown>>;
}

export async function resolvePublicProfileByHandle(
  rootDir: string,
  rawHandle: string
): Promise<ResolvedPublicProfileResult> {
  const check = validateUsername(rawHandle);
  if (!check.valid) {
    return { found: false, reels: [] };
  }
  const target = readFirebaseTarget(rootDir);
  if (!target) {
    return { found: false, reels: [] };
  }

  let activeUsername = check.normalized;
  let redirectedFrom: string | undefined;

  let claim = await fetchFirestoreDoc(target, `usernames/${encodeURIComponent(activeUsername)}`);
  if (!claim || typeof claim.uid !== 'string') {
    const history = await fetchFirestoreDoc(
      target,
      `username_history/${encodeURIComponent(activeUsername)}`
    );
    const expiresAtMs = Number(history?.expiresAt || 0);
    if (
      history &&
      typeof history.newUsername === 'string' &&
      (!expiresAtMs || expiresAtMs > Date.now())
    ) {
      redirectedFrom = activeUsername;
      activeUsername = normalizeUsername(history.newUsername);
      claim = await fetchFirestoreDoc(target, `usernames/${encodeURIComponent(activeUsername)}`);
    }
  }

  if (!claim || typeof claim.uid !== 'string') {
    return { found: false, reels: [] };
  }

  const uid = claim.uid;
  const profileDoc = await fetchFirestoreDoc(target, `profiles/${encodeURIComponent(uid)}`);
  if (!profileDoc) {
    return { found: false, reels: [] };
  }

  const isPrivate = profileDoc.isPrivate === true;
  const reels = isPrivate ? [] : await fetchUserReelsRest(target, uid);

  return {
    found: true,
    redirectedFrom,
    profile: {
      uid,
      displayName: String(profileDoc.displayName || 'Member'),
      username: normalizeUsername(String(profileDoc.username || activeUsername)),
      bio: String(profileDoc.bio || ''),
      avatarUrl: String(profileDoc.avatarUrl || ''),
      followersCount: Math.max(0, Number(profileDoc.followersCount) || 0),
      followingCount: Math.max(0, Number(profileDoc.followingCount) || 0),
      reelsCount: Math.max(0, Number(profileDoc.reelsCount) || 0),
      isPrivate,
    },
    reels,
  };
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isCrawlerUserAgent(ua: string): boolean {
  return /(facebookexternalhit|twitterbot|whatsapp|telegrambot|discordbot|slackbot|linkedinbot|applebot|googlebot|bingbot|crawler|spider|preview)/i.test(
    ua
  );
}

export function attachPublicMetaRoutes(
  app: express.Express,
  options: { rootDir: string }
): void {
  const { rootDir } = options;

  app.get('/api/usernames/check', async (req, res) => {
    const raw = String(req.query.username || '');
    const displayName = String(req.query.name || '');
    const currentUid = String(req.query.uid || '').trim();
    const validation = validateUsername(raw);
    if (!validation.valid) {
      res.json({
        available: false,
        normalized: validation.normalized,
        reason: validation.error || 'Invalid username format.',
        suggestions: generateUsernameSuggestions(displayName || 'member', validation.normalized),
      });
      return;
    }

    const target = readFirebaseTarget(rootDir);
    if (!target) {
      res.json({
        available: true,
        normalized: validation.normalized,
        suggestions: [],
      });
      return;
    }

    const claim = await fetchFirestoreDoc(
      target,
      `usernames/${encodeURIComponent(validation.normalized)}`
    );
    if (claim && typeof claim.uid === 'string') {
      const ownedByRequester = Boolean(currentUid && claim.uid === currentUid);
      if (ownedByRequester) {
        res.json({
          available: true,
          normalized: validation.normalized,
          suggestions: [],
        });
        return;
      }
      res.json({
        available: false,
        normalized: validation.normalized,
        reason: 'Taken',
        suggestions: generateUsernameSuggestions(displayName || validation.normalized, validation.normalized),
      });
      return;
    }

    const history = await fetchFirestoreDoc(
      target,
      `username_history/${encodeURIComponent(validation.normalized)}`
    );
    const expiresAtMs = Number(history?.expiresAt || 0);
    if (history && (!expiresAtMs || expiresAtMs > Date.now()) && history.uid !== currentUid) {
      res.json({
        available: false,
        normalized: validation.normalized,
        reason: 'Recently used by another account',
        suggestions: generateUsernameSuggestions(displayName || validation.normalized, validation.normalized),
      });
      return;
    }

    res.json({
      available: true,
      normalized: validation.normalized,
      suggestions: [],
    });
  });

  app.get('/api/profiles/resolve/:username', async (req, res) => {
    const rawUsername = String(req.params.username || '');
    const resolved = await resolvePublicProfileByHandle(rootDir, rawUsername);
    if (!resolved.found) {
      res.status(404).json({ found: false, error: 'User not found' });
      return;
    }
    res.json(resolved);
  });

  app.get('/.well-known/assetlinks.json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.templesolosmovies.app',
          sha256_cert_fingerprints: [],
        },
      },
    ]);
  });

  app.get('/.well-known/apple-app-site-association', (_req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json({
      applinks: {
        apps: [],
        details: [
          {
            appIDs: ['TEMPLECINEMA.com.templesolosmovies.app'],
            paths: ['/@*', '/u/*', '/reel/*'],
          },
        ],
      },
    });
  });

  // Old username 302 redirect + crawler OpenGraph SSR cards for /@username, /u/username, /reel/:id
  app.use(async (req, res, next) => {
    if (req.method !== 'GET') {
      next();
      return;
    }

    const cleanPath = req.path || '/';
    const userMatch = cleanPath.match(/^\/(?:@|u\/)([a-zA-Z0-9_.]{1,32})\/?$/);
    const reelMatch = cleanPath.match(/^\/reel\/([a-zA-Z0-9_-]{3,128})\/?$/);

    if (!userMatch && !reelMatch) {
      next();
      return;
    }

    const ua = String(req.headers['user-agent'] || '');
    const origin = `${req.protocol}://${req.get('host') || 'templesolosmovies.com'}`;

    if (userMatch) {
      const requestedHandle = userMatch[1];
      const resolved = await resolvePublicProfileByHandle(rootDir, requestedHandle);
      if (resolved.redirectedFrom && resolved.profile?.username) {
        res.redirect(302, `/@${resolved.profile.username}`);
        return;
      }

      if (isCrawlerUserAgent(ua) || req.query._og === '1') {
        const title = resolved.profile
          ? `${resolved.profile.displayName} (@${resolved.profile.username}) — Temple Cinema`
          : `@${normalizeUsername(requestedHandle)} — Temple Cinema`;
        const desc = resolved.profile?.bio
          ? resolved.profile.bio
          : 'Watch movies, reels, and music on Temple Cinema.';
        const img = resolved.profile?.avatarUrl || `${origin}/app-icon.jpg`;
        const canonical = `${origin}/@${resolved.profile?.username || normalizeUsername(requestedHandle)}`;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(desc)}" />
  <meta property="og:type" content="profile" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(desc)}" />
  <meta property="og:image" content="${escapeHtml(img)}" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(desc)}" />
  <meta name="twitter:image" content="${escapeHtml(img)}" />
</head>
<body>
  <p>${escapeHtml(title)}</p>
</body>
</html>`);
        return;
      }
      next();
      return;
    }

    if (reelMatch && (isCrawlerUserAgent(ua) || req.query._og === '1')) {
      const reelId = reelMatch[1];
      const target = readFirebaseTarget(rootDir);
      const reelDoc = target
        ? await fetchFirestoreDoc(target, `reels/${encodeURIComponent(reelId)}`)
        : null;
      const authorName = String(reelDoc?.authorName || 'Temple Cinema');
      const caption = String(reelDoc?.caption || 'Watch this reel on Temple Cinema.');
      const thumb = String(reelDoc?.thumbnailUrl || `${origin}/app-icon.jpg`);
      const title = `${authorName} on Temple Cinema`;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(caption)}" />
  <meta property="og:type" content="video.other" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(caption)}" />
  <meta property="og:image" content="${escapeHtml(thumb)}" />
  <meta property="og:url" content="${escapeHtml(`${origin}/reel/${reelId}`)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(caption)}" />
  <meta name="twitter:image" content="${escapeHtml(thumb)}" />
</head>
<body>
  <p>${escapeHtml(title)}</p>
</body>
</html>`);
      return;
    }

    next();
  });
}
