export const RESERVED_USERNAMES = new Set<string>([
  'admin',
  'support',
  'temple',
  'templecinema',
  'help',
  'moderator',
  'reels',
  'menu',
  'settings',
]);

export const USERNAME_CHANGE_COOLDOWN_DAYS = 14;
export const USERNAME_CHANGE_COOLDOWN_MS = USERNAME_CHANGE_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;

export function normalizeUsername(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

export interface UsernameValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

export function validateUsername(raw: string): UsernameValidationResult {
  const normalized = normalizeUsername(raw);
  if (!normalized) {
    return { valid: false, normalized, error: 'Username is required.' };
  }
  if (normalized.length < 3 || normalized.length > 20) {
    return {
      valid: false,
      normalized,
      error: 'Username must be between 3 and 20 characters.',
    };
  }
  if (/\s/.test(normalized)) {
    return { valid: false, normalized, error: 'Username cannot contain spaces.' };
  }
  if (!/^[a-z0-9_.]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Use only lowercase letters, numbers, underscore (_) and dot (.).',
    };
  }
  if (normalized.startsWith('.') || normalized.endsWith('.')) {
    return {
      valid: false,
      normalized,
      error: 'Username cannot start or end with a dot.',
    };
  }
  if (normalized.includes('..')) {
    return {
      valid: false,
      normalized,
      error: 'Username cannot contain double dots (..).',
    };
  }
  if (RESERVED_USERNAMES.has(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'This username is reserved. Please choose another.',
    };
  }
  return { valid: true, normalized };
}

export function sanitizeUsernameBase(displayName: string): string {
  const cleaned = String(displayName || '')
    .toLowerCase()
    .replace(/[^a-z0-9_.]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^_+|_+$/g, '')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 15);
  if (cleaned.length >= 3 && !RESERVED_USERNAMES.has(cleaned)) {
    return cleaned;
  }
  return 'cinema_fan';
}

export function generateUsernameSuggestions(
  displayName: string,
  preferredRaw?: string,
  count = 3
): string[] {
  const baseFromPreferred = normalizeUsername(preferredRaw || '')
    .replace(/[^a-z0-9_.]/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 14);
  const base =
    baseFromPreferred.length >= 3 && !RESERVED_USERNAMES.has(baseFromPreferred)
      ? baseFromPreferred
      : sanitizeUsernameBase(displayName);

  const candidates = [
    `${base}_${Math.floor(10 + Math.random() * 89)}`,
    `${base}.tv`,
    `${base}_tc`,
    `${base}_${Math.floor(100 + Math.random() * 899)}`,
    `real_${base}`.slice(0, 20),
    `${base}_official`.slice(0, 20),
  ];

  const unique: string[] = [];
  for (const candidate of candidates) {
    const trimmed = candidate.slice(0, 20).replace(/\.+$/g, '');
    const check = validateUsername(trimmed);
    if (check.valid && !unique.includes(check.normalized)) {
      unique.push(check.normalized);
    }
    if (unique.length >= count) break;
  }
  return unique;
}

export function getUsernameChangeStatus(
  usernameChangedAtMs?: number,
  usernameConfirmed = true
): {
  allowed: boolean;
  nextChangeDate: Date | null;
  daysRemaining: number;
} {
  if (!usernameConfirmed || !usernameChangedAtMs) {
    return { allowed: true, nextChangeDate: null, daysRemaining: 0 };
  }
  const nextMs = usernameChangedAtMs + USERNAME_CHANGE_COOLDOWN_MS;
  const now = Date.now();
  if (now >= nextMs) {
    return { allowed: true, nextChangeDate: null, daysRemaining: 0 };
  }
  const daysRemaining = Math.max(1, Math.ceil((nextMs - now) / (24 * 60 * 60 * 1000)));
  return {
    allowed: false,
    nextChangeDate: new Date(nextMs),
    daysRemaining,
  };
}

export function extractMentionUsernames(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/(?:^|[\s(])@([a-zA-Z0-9_.]{3,20})\b/g);
  if (!matches) return [];
  const seen = new Set<string>();
  const results: string[] = [];
  for (const raw of matches) {
    const idx = raw.indexOf('@');
    const handle = idx >= 0 ? raw.slice(idx + 1) : raw;
    const checked = validateUsername(handle);
    if (checked.valid && !seen.has(checked.normalized)) {
      seen.add(checked.normalized);
      results.push(checked.normalized);
    }
    if (results.length >= 10) break;
  }
  return results;
}

export function formatUsernameHandle(username?: string): string {
  const normalized = normalizeUsername(username || '');
  return normalized ? `@${normalized}` : '';
}
