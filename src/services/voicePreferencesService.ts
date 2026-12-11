import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';

export type VoiceMicMode = 'open' | 'ptt';

export interface GlobalVoicePreferences {
  /** Master kill switch: disables all game voice chat across Whot, Ludo, Football, and Block */
  voiceDisabledGlobally: boolean;
  /** Default talk mode when joining a voice channel */
  preferredMicMode: VoiceMicMode;
  /** Keep voice off by default when matched with non-friends (on by default with friends) */
  autoOffForStrangers: boolean;
}

const VOICE_PREFS_STORAGE_KEY = 'tsm_voice_prefs_v1';
const VOICE_PREFS_EVENT = 'tsm_voice_prefs_changed';

const DEFAULT_VOICE_PREFS: GlobalVoicePreferences = {
  voiceDisabledGlobally: false,
  preferredMicMode: 'open',
  autoOffForStrangers: true,
};

export function loadGlobalVoicePreferences(): GlobalVoicePreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_VOICE_PREFS };
  try {
    const raw = window.localStorage.getItem(VOICE_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_VOICE_PREFS };
    const parsed = JSON.parse(raw) as Partial<GlobalVoicePreferences>;
    return {
      voiceDisabledGlobally: Boolean(parsed.voiceDisabledGlobally),
      preferredMicMode: parsed.preferredMicMode === 'ptt' ? 'ptt' : 'open',
      autoOffForStrangers:
        typeof parsed.autoOffForStrangers === 'boolean'
          ? parsed.autoOffForStrangers
          : true,
    };
  } catch {
    return { ...DEFAULT_VOICE_PREFS };
  }
}

export function saveGlobalVoicePreferences(
  patch: Partial<GlobalVoicePreferences>
): GlobalVoicePreferences {
  const next: GlobalVoicePreferences = {
    ...loadGlobalVoicePreferences(),
    ...patch,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(VOICE_PREFS_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(VOICE_PREFS_EVENT, { detail: next }));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function subscribeGlobalVoicePreferences(
  onChange: (prefs: GlobalVoicePreferences) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => onChange(loadGlobalVoicePreferences());
  window.addEventListener(VOICE_PREFS_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(VOICE_PREFS_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

/**
 * Live Firestore listener for accepted friends and blocked users.
 * Used to determine friend-vs-stranger voice defaults and filter blocked players.
 */
export function subscribeVoiceSocialSafety(
  myUid: string | null | undefined,
  onChange: (sets: { friendUids: Set<string>; blockedUids: Set<string> }) => void
): () => void {
  if (!myUid || myUid.startsWith('guest_')) {
    onChange({ friendUids: new Set(), blockedUids: new Set() });
    return () => {};
  }

  let latestFriends = new Set<string>();
  let latestBlocked = new Set<string>();
  const emit = () => {
    onChange({
      friendUids: new Set(latestFriends),
      blockedUids: new Set(latestBlocked),
    });
  };

  const friendsQ = query(
    collection(db, 'friendships'),
    where('participants', 'array-contains', myUid)
  );
  const unsubFriends = onSnapshot(
    friendsQ,
    (snap) => {
      const next = new Set<string>();
      for (const docSnap of snap.docs) {
        const data = docSnap.data() as { status?: string; participants?: unknown[] };
        if (data.status !== 'accepted' || !Array.isArray(data.participants)) continue;
        for (const p of data.participants) {
          const uid = String(p || '');
          if (uid && uid !== myUid) next.add(uid);
        }
      }
      latestFriends = next;
      emit();
    },
    () => {
      // Non-fatal if offline or signed out mid-transition
    }
  );

  const blocksQ = query(collection(db, 'blocks'), where('blockerUid', '==', myUid));
  const unsubBlocks = onSnapshot(
    blocksQ,
    (snap) => {
      const next = new Set<string>();
      for (const docSnap of snap.docs) {
        const data = docSnap.data() as { blockedUid?: string };
        if (typeof data.blockedUid === 'string' && data.blockedUid) {
          next.add(data.blockedUid);
        }
      }
      latestBlocked = next;
      emit();
    },
    () => {
      // Non-fatal
    }
  );

  return () => {
    unsubFriends();
    unsubBlocks();
  };
}
