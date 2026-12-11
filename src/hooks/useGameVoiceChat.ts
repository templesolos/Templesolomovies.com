import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../lib/firebase';
import { blockUser } from '../services/socialService';
import {
  VoiceChatManager,
  type VoiceChannelScope,
  type VoiceGameType,
  type VoiceManagerSnapshot,
  type VoiceMicMode,
  type VoiceParticipant,
  type VoiceParticipantDirectoryEntry,
  type VoiceRoomMode,
} from '../services/voiceChatManager';
import {
  loadGlobalVoicePreferences,
  saveGlobalVoicePreferences,
  subscribeGlobalVoicePreferences,
  subscribeVoiceSocialSafety,
  type GlobalVoicePreferences,
} from '../services/voicePreferencesService';

export interface UseGameVoiceChatOptions {
  /** Whether a live match/room is active and eligible for voice */
  enabled: boolean;
  gameType: VoiceGameType;
  roomCode: string | null | undefined;
  playerId: string;
  displayName: string;
  mode: VoiceRoomMode;
  teamId?: string | null;
  /** Non-local participant UIDs present in this room (used to apply friend vs stranger safety default) */
  remoteParticipantUids?: string[];
  /** Optional display metadata so Agora participant badges show names & teams immediately */
  participantDirectory?: VoiceParticipantDirectoryEntry[];
  /** Optional explicit override to pause/auto-leave when match ends */
  matchActive?: boolean;
  /** Enforces hardware mic mute (e.g., Temple Mafia Night phase or eliminated spectator) */
  forceMuted?: boolean;
  /** Human-readable reason shown in VoiceChatBar when mic is locked */
  forceMuteReason?: string;
}

export interface UseGameVoiceChatResult {
  snapshot: VoiceManagerSnapshot;
  preferences: GlobalVoicePreferences;
  /** True when at least one remote player in the room is not an accepted friend */
  hasStrangerInRoom: boolean;
  /** True when voice was held off by stranger safety policy until user clicks Enable Voice */
  awaitingStrangerConsent: boolean;
  /** True if mic permission was denied; game remains playable in listen-only */
  micDenied: boolean;
  /** True when user is not logged in with a Temple Cinema account (required for Agora tokens) */
  requiresSignIn: boolean;
  /** True when game rules force microphone mute (e.g., Night Silence or Eliminated) */
  forceMuted: boolean;
  forceMuteReason?: string;
  /** Map of uid -> live speaking boolean for quick avatar ring lookups */
  speakingMap: Record<string, boolean>;
  toggleMute: () => Promise<void>;
  toggleDeafen: () => void;
  setMicMode: (mode: VoiceMicMode) => Promise<void>;
  setPttActive: (active: boolean) => Promise<void>;
  setChannel: (channel: VoiceChannelScope) => void;
  togglePlayerMuteForMe: (uid: string) => void;
  requestMicPermission: () => Promise<boolean>;
  enableVoiceForStrangerRoom: () => Promise<void>;
  setGlobalVoiceDisabled: (disabled: boolean) => void;
  blockRemotePlayer: (uid: string) => Promise<void>;
  retryVoice: () => Promise<void>;
  getParticipantByUid: (uid: string | null | undefined) => VoiceParticipant | undefined;
}

const INITIAL_SNAPSHOT: VoiceManagerSnapshot = {
  roomId: null,
  connected: false,
  connectionState: 'idle',
  networkQuality: 'good',
  micPermission: 'prompt',
  listenOnly: true,
  muted: false,
  deafened: false,
  micMode: 'open',
  pttActive: false,
  channel: 'all',
  myUid: null,
  myTeamId: null,
  localSpeaking: false,
  participants: [],
  errorMessage: null,
};

export function useGameVoiceChat(options: UseGameVoiceChatOptions): UseGameVoiceChatResult {
  const managerRef = useRef<VoiceChatManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new VoiceChatManager();
  }

  const [snapshot, setSnapshot] = useState<VoiceManagerSnapshot>(INITIAL_SNAPSHOT);
  const [preferences, setPreferences] = useState<GlobalVoicePreferences>(() =>
    loadGlobalVoicePreferences()
  );
  const [authUid, setAuthUid] = useState<string | null>(() => auth.currentUser?.uid ?? null);
  const [friendUids, setFriendUids] = useState<Set<string>>(() => new Set());
  const [blockedUids, setBlockedUids] = useState<Set<string>>(() => new Set());
  const [strangerOptedInRoom, setStrangerOptedInRoom] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setAuthUid(fbUser?.uid ?? null);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    return subscribeGlobalVoicePreferences((next) => setPreferences(next));
  }, []);

  useEffect(() => {
    return subscribeVoiceSocialSafety(
      authUid || options.playerId,
      ({ friendUids: f, blockedUids: b }) => {
        setFriendUids(f);
        setBlockedUids(b);
        managerRef.current?.setBlockedUids(b);
      }
    );
  }, [authUid, options.playerId]);

  useEffect(() => {
    const mgr = managerRef.current!;
    const unsub = mgr.subscribe(setSnapshot);
    return () => {
      unsub();
      mgr.destroy();
      managerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (options.participantDirectory && options.participantDirectory.length > 0) {
      managerRef.current?.updateParticipantDirectory(options.participantDirectory);
    }
  }, [options.participantDirectory]);

  const normalizedRoomCode = (options.roomCode || '').trim().toUpperCase();
  const effectiveUid = authUid || options.playerId;

  const remoteUids = useMemo(
    () =>
      (options.remoteParticipantUids || []).filter(
        (uid) => Boolean(uid) && uid !== effectiveUid && !uid.startsWith('bot')
      ),
    [effectiveUid, options.remoteParticipantUids]
  );

  // Voice OFF by default with strangers, ON by default when all remote peers are accepted friends
  const hasStrangerInRoom = useMemo(() => {
    if (remoteUids.length === 0) return false;
    return remoteUids.some((uid) => !friendUids.has(uid));
  }, [friendUids, remoteUids]);

  const strangerConsentGranted =
    !preferences.autoOffForStrangers ||
    !hasStrangerInRoom ||
    strangerOptedInRoom === normalizedRoomCode;

  const shouldJoinRoom =
    Boolean(options.enabled) &&
    options.matchActive !== false &&
    Boolean(normalizedRoomCode) &&
    !preferences.voiceDisabledGlobally;

  useEffect(() => {
    const mgr = managerRef.current;
    if (!mgr) return;

    if (!shouldJoinRoom) {
      mgr.leaveRoom();
      return;
    }

    // If strangers are present and user hasn't explicitly enabled voice yet, stay muted & listen-only
    const autoMutedForSafety = !strangerConsentGranted || Boolean(options.forceMuted);

    void mgr.joinRoom({
      gameType: options.gameType,
      roomCode: normalizedRoomCode,
      playerId: effectiveUid,
      displayName: options.displayName || 'Player',
      mode: options.mode,
      teamId: options.teamId ?? null,
      channel: options.mode === 'team' ? 'team' : 'all',
      initialMuted: autoMutedForSafety,
      micMode: preferences.preferredMicMode,
      requestMicImmediately: !autoMutedForSafety,
      participantDirectory: options.participantDirectory,
    });
  }, [
    effectiveUid,
    normalizedRoomCode,
    options.displayName,
    options.forceMuted,
    options.gameType,
    options.mode,
    options.teamId,
    preferences.preferredMicMode,
    shouldJoinRoom,
    strangerConsentGranted,
  ]);

  useEffect(() => {
    const mgr = managerRef.current;
    if (!mgr || !shouldJoinRoom) return;
    if (options.forceMuted) {
      void mgr.setPttActive(false);
      void mgr.setMuted(true);
    }
  }, [options.forceMuted, shouldJoinRoom]);

  // Reset per-room stranger opt-in when switching rooms
  useEffect(() => {
    if (!normalizedRoomCode) {
      setStrangerOptedInRoom(null);
    }
  }, [normalizedRoomCode]);

  // Push-to-Talk keyboard shortcut ('V' hold) — never conflicts with Space/Arrows used by games
  useEffect(() => {
    if (!shouldJoinRoom || snapshot.micMode !== 'ptt' || options.forceMuted) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'KeyV') {
        void managerRef.current?.setPttActive(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyV') {
        void managerRef.current?.setPttActive(false);
      }
    };
    const onBlur = () => {
      void managerRef.current?.setPttActive(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [options.forceMuted, shouldJoinRoom, snapshot.micMode]);

  const speakingMap = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const p of snapshot.participants) {
      map[p.uid] = p.isSpeakingNow;
    }
    if (snapshot.myUid) {
      map[snapshot.myUid] =
        snapshot.localSpeaking && !snapshot.muted && !snapshot.deafened && !options.forceMuted;
    }
    return map;
  }, [
    options.forceMuted,
    snapshot.deafened,
    snapshot.localSpeaking,
    snapshot.muted,
    snapshot.myUid,
    snapshot.participants,
  ]);

  const toggleMute = useCallback(async () => {
    if (options.forceMuted) return;
    const mgr = managerRef.current;
    if (!mgr) return;
    if (!strangerConsentGranted && normalizedRoomCode) {
      setStrangerOptedInRoom(normalizedRoomCode);
    }
    await mgr.setMuted(!snapshot.muted);
  }, [normalizedRoomCode, options.forceMuted, snapshot.muted, strangerConsentGranted]);

  const toggleDeafen = useCallback(() => {
    managerRef.current?.setDeafened(!snapshot.deafened);
  }, [snapshot.deafened]);

  const setMicMode = useCallback(async (mode: VoiceMicMode) => {
    saveGlobalVoicePreferences({ preferredMicMode: mode });
    await managerRef.current?.setMicMode(mode);
  }, []);

  const setPttActive = useCallback(
    async (active: boolean) => {
      if (options.forceMuted && active) return;
      await managerRef.current?.setPttActive(active);
    },
    [options.forceMuted]
  );

  const setChannel = useCallback((channel: VoiceChannelScope) => {
    managerRef.current?.setChannel(channel);
  }, []);

  const togglePlayerMuteForMe = useCallback(
    (uid: string) => {
      const target = snapshot.participants.find((p) => p.uid === uid);
      managerRef.current?.setRemotePlayerMuted(uid, !target?.locallyMuted);
    },
    [snapshot.participants]
  );

  const requestMicPermission = useCallback(async () => {
    if (!managerRef.current) return false;
    return managerRef.current.requestMicrophoneAccess();
  }, []);

  const enableVoiceForStrangerRoom = useCallback(async () => {
    if (normalizedRoomCode) {
      setStrangerOptedInRoom(normalizedRoomCode);
    }
    const mgr = managerRef.current;
    if (!mgr) return;
    await mgr.requestMicrophoneAccess();
    await mgr.setMuted(false);
    mgr.setDeafened(false);
  }, [normalizedRoomCode]);

  const setGlobalVoiceDisabled = useCallback((disabled: boolean) => {
    saveGlobalVoicePreferences({ voiceDisabledGlobally: disabled });
    if (disabled) {
      managerRef.current?.leaveRoom();
    }
  }, []);

  const blockRemotePlayer = useCallback(
    async (targetUid: string) => {
      if (!targetUid) return;
      const next = new Set(blockedUids);
      next.add(targetUid);
      setBlockedUids(next);
      managerRef.current?.setBlockedUids(next);
      if (authUid && !authUid.startsWith('guest_')) {
        await blockUser(authUid, targetUid).catch(() => {});
      }
    },
    [authUid, blockedUids]
  );

  const retryVoice = useCallback(async () => {
    await managerRef.current?.retryJoin();
  }, []);

  const getParticipantByUid = useCallback(
    (uid: string | null | undefined) => {
      if (!uid) return undefined;
      return snapshot.participants.find((p) => p.uid === uid);
    },
    [snapshot.participants]
  );

  return {
    snapshot,
    preferences,
    hasStrangerInRoom,
    awaitingStrangerConsent:
      shouldJoinRoom && !strangerConsentGranted && snapshot.muted && !options.forceMuted,
    micDenied: snapshot.micPermission === 'denied',
    requiresSignIn: !authUid,
    forceMuted: Boolean(options.forceMuted),
    forceMuteReason: options.forceMuteReason,
    speakingMap,
    toggleMute,
    toggleDeafen,
    setMicMode,
    setPttActive,
    setChannel,
    togglePlayerMuteForMe,
    requestMicPermission,
    enableVoiceForStrangerRoom,
    setGlobalVoiceDisabled,
    blockRemotePlayer,
    retryVoice,
    getParticipantByUid,
  };
}
