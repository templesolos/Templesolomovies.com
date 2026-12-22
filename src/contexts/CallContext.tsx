import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  ConnectionDisconnectedReason,
  ConnectionState,
  IAgoraRTCClient,
  IAgoraRTCRemoteUser,
  ICameraVideoTrack,
  IMicrophoneAudioTrack,
  IRemoteAudioTrack,
  IRemoteVideoTrack,
  NetworkQuality,
} from 'agora-rtc-sdk-ng';
import { loadAgoraRTC } from '../utils/loadAgoraRtc';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type DocumentData,
  type QuerySnapshot,
} from 'firebase/firestore';
import { db, getFreshIdToken } from '../lib/firebase';
import { useAuth } from './AuthContext';
import { useMusicPlayer } from './MusicPlayerContext';
import { getGameServerUrl, resolveApiUrl, resolveWsUrl } from '../services/cloudinary';
import { subscribeAgoraAudioAutoplayFailed } from '../utils/agoraAutoplay';
import {
  closeIncomingCallNotificationInSw,
  getFcmTokenSavedStatus,
  getFirebaseErrorCode,
  refreshFcmTokenSavedStatus,
  showBrowserIncomingCallNotification,
  subscribeFcmTokenStatus,
  subscribeForegroundFcmCallMessages,
} from '../services/pushNotificationsService';
import {
  fetchUserCallPrivacy,
  formatCallHistoryText,
  sendConversationMessage,
  sendGroupMessage,
} from '../services/messengerService';
import { blockUser } from '../services/socialService';
import { isLowDataModeActive, useLowDataMode } from '../utils/lowDataMode';
import { voiceNotePlayer } from '../utils/voiceNoteAudio';
import type {
  CallHistoryLog,
  CallMode,
  CallPrivacySetting,
  CallSessionStatus,
  ClientWsEvent,
  GroupConversation,
  NotificationType,
  ServerWsEvent,
} from '../types/cinema';

// AgoraRTC log level is applied lazily inside loadAgoraRTC() when a call begins.

const RING_TIMEOUT_MS = 30_000; // Auto-mark missed after 30 seconds
const CONNECT_TIMEOUT_MS = 20_000;
const TOKEN_REFRESH_LEAD_MS = 10 * 60 * 1000;
const PERMISSION_SEEN_KEY = 'temple_call_permission_prompt_seen_v1';
const MAX_CALL_LOGS = 80;

export interface ActiveCallSessionState {
  callId: string;
  channel?: string;
  mode: CallMode;
  status: CallSessionStatus;
  isGroup: boolean;
  groupId?: string;
  groupName?: string;
  callerUid: string;
  callerName: string;
  callerAvatar: string;
  participantUids: string[];
  participantNames: Record<string, string>;
  participantAvatars: Record<string, string>;
  ringingRemote: boolean;
  audioOnlyFallback?: boolean;
  startedAtMs?: number;
  errorMessage?: string;
}

export interface RemoteParticipantMedia {
  uid: string;
  name: string;
  avatar: string;
  stream: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
}

export interface PermissionPromptState {
  mode: CallMode;
  denied: boolean;
  targetLabel: string;
  onContinue: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}

export interface SocialContextSnapshot {
  blockedUids: Set<string>;
  acceptedFriendUids: Set<string>;
  myWhoCanCallMe: CallPrivacySetting;
  groupById: Record<string, GroupConversation>;
  callAlertsEnabled?: boolean;
  onNotify: (msg: string) => void;
}

export interface CallLogEntry {
  id: string;
  ts: number;
  step: string;
  detail: string;
  level: 'info' | 'warn' | 'error';
}

export interface CallDebugInfo {
  uid: string | null;
  fcmTokenSaved: boolean;
  listenerActive: boolean;
  lastCallStatus: string;
  iceConnectionState: string;
  lastListenerError: string | null;
  lastCallId: string | null;
  agoraChannel: string | null;
  agoraConnectionState: string;
  tokenExpiresAt: number | null;
  lastError: string | null;
  callLogs: CallLogEntry[];
}

interface CallContextValue {
  callState: ActiveCallSessionState | null;
  localStream: MediaStream | null;
  remoteStreams: RemoteParticipantMedia[];
  isMinimized: boolean;
  isFullScreenCall: boolean;
  muted: boolean;
  speakerOn: boolean;
  cameraOff: boolean;
  facingMode: 'user' | 'environment';
  elapsedSec: number;
  isLowDataActive: boolean;
  weakNetwork: boolean;
  audioAutoplayBlocked: boolean;
  speakingUids: Record<string, boolean>;
  permissionModal: PermissionPromptState | null;
  reportTarget: { uid: string; name: string; callId: string } | null;
  callDebugInfo: CallDebugInfo;
  setReportTarget: (target: { uid: string; name: string; callId: string } | null) => void;
  setIsMinimized: (val: boolean) => void;
  startOneToOneCall: (
    target: { uid: string; displayName: string; avatarUrl?: string },
    mode: CallMode
  ) => Promise<void>;
  startGroupCall: (group: GroupConversation, mode: CallMode) => Promise<void>;
  acceptIncomingCall: () => Promise<void>;
  declineIncomingCall: (reason?: 'declined' | 'privacy_blocked') => Promise<void>;
  endCurrentCall: (reason?: string) => Promise<void>;
  retryCurrentCall: () => Promise<void>;
  blockAndDeclineIncoming: () => Promise<void>;
  toggleMute: () => void;
  toggleSpeaker: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  flipCamera: () => Promise<void>;
  switchToAudioOnly: () => void;
  dismissWeakNetwork: () => void;
  resumeCallAudio: () => void;
  syncSocialSnapshot: (snapshot: SocialContextSnapshot) => void;
  handleRootRingingSnapshot: (snap: QuerySnapshot<DocumentData>) => void;
  setRootCallListenerStatus: (active: boolean, errorCode: string | null) => void;
  clearCallLogs: () => void;
  unlockCallAudio: () => void;
  sendTestCallPush: () => Promise<{ ok: boolean; error?: string }>;
}

interface AgoraTokenResponse {
  token: string;
  appId: string;
  channelName: string;
  callId?: string;
  uid: string;
  expiresInSeconds: number;
  expiresAt: number;
  error?: string;
  code?: string;
}

const CallContext = createContext<CallContextValue | null>(null);

function makeCallId(): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `call_${Date.now()}_${rand}`;
}

const RINGING_FIRESTORE_STATUSES = new Set(['ringing', 'ringing_outgoing']);
const ENDED_FIRESTORE_STATUSES = new Set([
  'ended',
  'missed',
  'declined',
  'cancelled',
  'busy',
  'failed',
]);

export function CallProvider({ children }: { children: ReactNode }) {
  const { user, profile, authReady, getIdToken } = useAuth();
  const { pauseMusic } = useMusicPlayer();
  const { isLowDataActive } = useLowDataMode();

  const [callState, setCallState] = useState<ActiveCallSessionState | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteMediaMap, setRemoteMediaMap] = useState<Record<string, RemoteParticipantMedia>>({});
  const [isMinimized, setIsMinimized] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [cameraOff, setCameraOff] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [weakNetwork, setWeakNetwork] = useState(false);
  const [weakNetworkDismissed, setWeakNetworkDismissed] = useState(false);
  const [audioAutoplayBlocked, setAudioAutoplayBlocked] = useState(false);
  const [speakingUids, setSpeakingUids] = useState<Record<string, boolean>>({});
  const [permissionModal, setPermissionModal] = useState<PermissionPromptState | null>(null);
  const [reportTarget, setReportTarget] = useState<{ uid: string; name: string; callId: string } | null>(null);

  const [fcmTokenSaved, setFcmTokenSaved] = useState<boolean>(() => getFcmTokenSavedStatus());
  const [listenerActive, setListenerActive] = useState<boolean>(false);
  const [lastCallStatus, setLastCallStatus] = useState<string>('none');
  const [agoraConnectionState, setAgoraConnectionState] = useState<string>('idle');
  const [agoraChannel, setAgoraChannel] = useState<string | null>(null);
  const [tokenExpiresAt, setTokenExpiresAt] = useState<number | null>(null);
  const [lastListenerError, setLastListenerError] = useState<string | null>(null);
  const [lastCallId, setLastCallId] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [callLogs, setCallLogs] = useState<CallLogEntry[]>([]);

  const callStateRef = useRef<ActiveCallSessionState | null>(null);
  callStateRef.current = callState;

  const localStreamRef = useRef<MediaStream | null>(null);
  localStreamRef.current = localStream;

  const speakerOnRef = useRef(speakerOn);
  speakerOnRef.current = speakerOn;

  const facingModeRef = useRef(facingMode);
  facingModeRef.current = facingMode;

  const weakNetworkDismissedRef = useRef(weakNetworkDismissed);
  weakNetworkDismissedRef.current = weakNetworkDismissed;

  const myIdentity = useMemo(
    () => ({
      uid: user?.uid || '',
      displayName: profile?.displayName || user?.displayName || 'Member',
      avatarUrl: profile?.avatarUrl || user?.photoURL || '',
    }),
    [user, profile]
  );
  const myIdentityRef = useRef(myIdentity);
  myIdentityRef.current = myIdentity;

  const socialRef = useRef<SocialContextSnapshot>({
    blockedUids: new Set(),
    acceptedFriendUids: new Set(),
    myWhoCanCallMe: 'friends',
    groupById: {},
    callAlertsEnabled: true,
    onNotify: () => {},
  });

  // Agora SDK refs
  const agoraClientRef = useRef<IAgoraRTCClient | null>(null);
  const localAudioTrackRef = useRef<IMicrophoneAudioTrack | null>(null);
  const localVideoTrackRef = useRef<ICameraVideoTrack | null>(null);
  const remoteAudioTracksRef = useRef<Map<string, IRemoteAudioTrack>>(new Map());
  const remoteVideoTracksRef = useRef<Map<string, IRemoteVideoTrack>>(new Map());
  const speakingUntilRef = useRef<Map<string, number>>(new Map());
  const agoraEpochRef = useRef<number>(0);
  const joinedChannelRef = useRef<string | null>(null);
  const joinPromiseRef = useRef<Promise<void> | null>(null);
  const tokenRefreshTimerRef = useRef<number | null>(null);
  const tokenRefreshInFlightRef = useRef<Promise<void> | null>(null);

  // Signaling + timers
  const wsRef = useRef<WebSocket | null>(null);
  const wsReconnectTimerRef = useRef<number | null>(null);
  const ringTimerRef = useRef<number | null>(null);
  const connectWatchdogRef = useRef<number | null>(null);
  const toneIntervalRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const ringAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioUnlockedRef = useRef<boolean>(false);
  const processedSignalsRef = useRef<Set<string>>(new Set());
  const loggedCallIdsRef = useRef<Set<string>>(new Set());
  const endedRemotesRef = useRef<Set<string>>(new Set());
  const pushedHistoryGuardRef = useRef<boolean>(false);
  const pendingUrlCallRef = useRef<{ callId: string; action: 'accept' | 'decline' | 'open' } | null>(null);
  const urlCallCheckedRef = useRef<boolean>(false);

  const appendCallLog = useCallback(
    (step: string, detail: string, level: 'info' | 'warn' | 'error' = 'info') => {
      const entry: CallLogEntry = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ts: Date.now(),
        step,
        detail,
        level,
      };
      if (level === 'error') {
        console.error(`[Calls:${step}]`, detail);
        setLastError(`${step}: ${detail}`);
      } else if (level === 'warn') {
        console.warn(`[Calls:${step}]`, detail);
      } else {
        console.log(`[Calls:${step}]`, detail);
      }
      setCallLogs((prev) => [entry, ...prev].slice(0, MAX_CALL_LOGS));
    },
    []
  );

  const clearCallLogs = useCallback(() => {
    setCallLogs([]);
    setLastError(null);
  }, []);

  if (!urlCallCheckedRef.current && typeof window !== 'undefined') {
    urlCallCheckedRef.current = true;
    try {
      const url = new URL(window.location.href);
      const urlCallId = (url.searchParams.get('call') || '').trim();
      const urlAction = (url.searchParams.get('action') || '').trim().toLowerCase();
      if (urlCallId) {
        pendingUrlCallRef.current = {
          callId: urlCallId,
          action:
            urlAction === 'accept'
              ? 'accept'
              : urlAction === 'decline'
                ? 'decline'
                : 'open',
        };
        url.searchParams.delete('call');
        url.searchParams.delete('action');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch (err) {
      console.warn('[Calls] URL parameter parse failed:', getFirebaseErrorCode(err));
    }
  }

  useEffect(() => {
    const unsub = subscribeFcmTokenStatus(setFcmTokenSaved);
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady) return;
    void refreshFcmTokenSavedStatus(user?.uid || null);
  }, [authReady, user?.uid]);

  const unlockCallAudio = useCallback(() => {
    if (typeof window === 'undefined') return;
    audioUnlockedRef.current = true;
    try {
      if (!ringAudioRef.current) {
        const audio = new Audio('/ringtone.wav');
        audio.loop = true;
        audio.preload = 'auto';
        ringAudioRef.current = audio;
      }
      const el = ringAudioRef.current;
      if (el) {
        el.muted = true;
        void el
          .play()
          .then(() => {
            el.pause();
            el.currentTime = 0;
            el.muted = false;
          })
          .catch(() => {
            el.muted = false;
          });
      }
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx && (!audioCtxRef.current || audioCtxRef.current.state === 'closed')) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
      }
    } catch {
      // Ignore autoplay unlock restriction
    }
  }, []);

  // Prime/unlock local /ringtone.wav & AudioContext on first user interaction or custom unlock event
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!ringAudioRef.current) {
      const audio = new Audio('/ringtone.wav');
      audio.loop = true;
      audio.preload = 'auto';
      ringAudioRef.current = audio;
    }

    const handleGestureUnlock = () => {
      if (audioUnlockedRef.current) return;
      unlockCallAudio();
      window.removeEventListener('pointerdown', handleGestureUnlock, true);
      window.removeEventListener('keydown', handleGestureUnlock, true);
      window.removeEventListener('touchstart', handleGestureUnlock, true);
    };

    const handleExplicitUnlock = () => {
      unlockCallAudio();
    };

    window.addEventListener('pointerdown', handleGestureUnlock, true);
    window.addEventListener('keydown', handleGestureUnlock, true);
    window.addEventListener('touchstart', handleGestureUnlock, true);
    window.addEventListener('temple:unlock-call-audio', handleExplicitUnlock);
    return () => {
      window.removeEventListener('pointerdown', handleGestureUnlock, true);
      window.removeEventListener('keydown', handleGestureUnlock, true);
      window.removeEventListener('touchstart', handleGestureUnlock, true);
      window.removeEventListener('temple:unlock-call-audio', handleExplicitUnlock);
    };
  }, [unlockCallAudio]);

  useEffect(() => {
    return subscribeAgoraAudioAutoplayFailed(() => {
      if (callStateRef.current) {
        setAudioAutoplayBlocked(true);
        appendCallLog('autoplay-blocked', 'Browser blocked remote call audio; awaiting tap', 'warn');
      }
    });
  }, [appendCallLog]);

  const resumeCallAudio = useCallback(() => {
    unlockCallAudio();
    setAudioAutoplayBlocked(false);
    remoteAudioTracksRef.current.forEach((track) => {
      try {
        track.play();
        track.setVolume(speakerOnRef.current ? 100 : 45);
      } catch {
        // Ignore replay error
      }
    });
  }, [unlockCallAudio]);

  const syncSocialSnapshot = useCallback((snapshot: SocialContextSnapshot) => {
    socialRef.current = snapshot;
  }, []);

  const setRootCallListenerStatus = useCallback(
    (active: boolean, errorCode: string | null) => {
      setListenerActive(active);
      setLastListenerError(errorCode);
      if (errorCode) {
        appendCallLog('listener-error', `Firestore call listener error (${errorCode})`, 'error');
      }
    },
    [appendCallLog]
  );

  const pauseAllAppMedia = useCallback(() => {
    try {
      pauseMusic();
    } catch {
      // Ignore
    }
    voiceNotePlayer.stopAll();
    window.dispatchEvent(new CustomEvent('temple:pause-all-media'));
  }, [pauseMusic]);

  const stopRingToneAndVibrate = useCallback(() => {
    if (ringAudioRef.current) {
      try {
        ringAudioRef.current.pause();
        ringAudioRef.current.currentTime = 0;
        ringAudioRef.current.muted = false;
      } catch {
        // Ignore audio element stop error
      }
    }
    if (toneIntervalRef.current !== null) {
      window.clearInterval(toneIntervalRef.current);
      toneIntervalRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(0);
      } catch {
        // Ignore vibrate block
      }
    }
  }, []);

  const startRingTone = useCallback(
    (kind: 'incoming' | 'outgoing') => {
      stopRingToneAndVibrate();
      if (kind === 'incoming' && socialRef.current.callAlertsEnabled === false) {
        return;
      }

      const playSynthFallback = () => {
        const playBurst = () => {
          try {
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            if (!AudioCtx) return;
            if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
              audioCtxRef.current = new AudioCtx();
            }
            const ctx = audioCtxRef.current;
            if (ctx.state === 'suspended') {
              void ctx.resume().catch(() => {});
            }
            const now = ctx.currentTime;
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(kind === 'incoming' ? 523.25 : 440, now);
            if (kind === 'incoming') {
              osc.frequency.setValueAtTime(659.25, now + 0.16);
            }
            gain.gain.setValueAtTime(0.001, now);
            gain.gain.exponentialRampToValueAtTime(kind === 'incoming' ? 0.08 : 0.035, now + 0.03);
            gain.gain.exponentialRampToValueAtTime(0.001, now + (kind === 'incoming' ? 0.45 : 0.35));
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now);
            osc.stop(now + 0.48);
          } catch {
            // AudioContext blocked until gesture
          }
        };
        playBurst();
        toneIntervalRef.current = window.setInterval(playBurst, kind === 'incoming' ? 2200 : 2800);
      };

      if (kind === 'incoming') {
        try {
          const el = ringAudioRef.current || new Audio('/ringtone.wav');
          ringAudioRef.current = el;
          el.loop = true;
          el.muted = false;
          el.volume = 0.85;
          el.currentTime = 0;
          const p = el.play();
          if (p && typeof p.catch === 'function') {
            p.catch(() => {
              playSynthFallback();
            });
          }
        } catch {
          playSynthFallback();
        }
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate([300, 200, 300, 200, 300]);
          } catch {
            // Ignore vibrate error
          }
        }
      } else {
        playSynthFallback();
      }
    },
    [stopRingToneAndVibrate]
  );

  const callPushApi = useCallback(
    async (
      payload: Record<string, unknown>
    ): Promise<{
      ok: boolean;
      skipped?: boolean;
      reason?: string;
      fcmSent?: number;
      webPushSent?: number;
      tokenCount?: number;
      error?: string;
      errors?: string[];
    }> => {
      try {
        const token = await getIdToken();
        if (!token) {
          return { ok: false, error: 'Not signed in for call push' };
        }
        let res = await fetch(resolveApiUrl('/api/send-call-push'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
          keepalive: true,
        });
        if (res.status === 404) {
          res = await fetch(resolveApiUrl('/api/notify-call'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(payload),
            keepalive: true,
          });
        }
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          skipped?: boolean;
          reason?: string;
          fcmSent?: number;
          webPushSent?: number;
          tokenCount?: number;
          error?: string;
          errors?: string[];
          code?: string;
        };
        if (!res.ok) {
          const errMsg = data.error || data.code || `HTTP ${res.status}`;
          appendCallLog('push-http-error', errMsg, 'warn');
          return { ok: false, error: errMsg };
        }
        if (data.skipped || data.ok === false) {
          const errMsg =
            data.error ||
            (Array.isArray(data.errors) && data.errors.length > 0 ? data.errors.join('; ') : '') ||
            data.reason ||
            'Push delivery skipped';
          appendCallLog('push-skipped', errMsg, 'warn');
        } else {
          appendCallLog(
            'push-sent',
            `FCM=${data.fcmSent || 0}, WebPush=${data.webPushSent || 0}, tokens=${data.tokenCount || 0}`
          );
        }
        return {
          ok: Boolean(data.ok),
          skipped: data.skipped,
          reason: data.reason,
          fcmSent: data.fcmSent,
          webPushSent: data.webPushSent,
          tokenCount: data.tokenCount,
          error: data.error,
          errors: data.errors,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : getFirebaseErrorCode(err);
        appendCallLog('push-request-failed', msg, 'warn');
        return { ok: false, error: msg };
      }
    },
    [appendCallLog, getIdToken]
  );

  const sendTestCallPush = useCallback(async () => {
    const me = myIdentityRef.current;
    if (!me.uid) {
      return { ok: false, error: 'Sign in first before sending a test call push.' };
    }
    appendCallLog('test-push', `Sending test incoming call push for ${me.uid}`);
    const res = await callPushApi({
      event: 'test_call',
      callerName: me.displayName || 'Temple Cinema Test',
      callerAvatar: me.avatarUrl || '',
    });
    if (res.ok && ((res.fcmSent || 0) > 0 || (res.webPushSent || 0) > 0)) {
      return { ok: true };
    }
    const errText =
      res.error ||
      (res.tokenCount === 0
        ? 'No saved FCM/WebPush token for your account. Tap Enable Call Notifications first.'
        : 'Push delivery returned 0 sent notifications.');
    setLastError(errText);
    return { ok: false, error: errText };
  }, [appendCallLog, callPushApi]);

  const sendWsSignal = useCallback((payload: ClientWsEvent) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const sendSignalToPeer = useCallback(
    (
      event: Extract<
        ClientWsEvent,
        {
          type:
            | 'call-ringing'
            | 'call-decline'
            | 'call-cancel'
            | 'call-end'
            | 'call-state';
        }
      >
    ) => {
      sendWsSignal(event);
    },
    [sendWsSignal]
  );

  const saveClientFallbackMissedNotification = useCallback(
    async (session: ActiveCallSessionState) => {
      const me = myIdentityRef.current;
      if (!me.uid || session.callerUid !== me.uid) return;
      const targets = session.participantUids.filter((u) => u !== me.uid);
      const kindWord = session.mode === 'video' ? 'video' : 'voice';
      const preview = `Missed ${kindWord} call from ${me.displayName}`.slice(0, 180);
      const notifId = `notif_missed_${session.callId}`.slice(0, 128);

      await Promise.all(
        targets.map(async (receiverUid) => {
          try {
            await setDoc(doc(db, 'users', receiverUid, 'notifications', notifId), {
              notificationId: notifId,
              recipientUid: receiverUid,
              actorUid: me.uid,
              actorName: (me.displayName || 'Friend').slice(0, 40),
              actorAvatarUrl: (me.avatarUrl || '').slice(0, 1000),
              type: 'missed_call' as NotificationType,
              targetId: session.isGroup && session.groupId ? session.groupId : me.uid,
              previewText: preview,
              read: false,
              createdAt: serverTimestamp(),
            });
          } catch {
            // Safe ignore (either already written by server Admin SDK or rules protected)
          }
        })
      );
    },
    []
  );

  const logFinalCallHistory = useCallback(
    async (session: ActiveCallSessionState, outcome: CallHistoryLog['status']) => {
      const me = myIdentityRef.current;
      if (!me.uid) return;
      if (session.callerUid !== me.uid) return;
      if (loggedCallIdsRef.current.has(session.callId)) return;
      loggedCallIdsRef.current.add(session.callId);

      const endedAtMs = Date.now();
      const durationSec =
        outcome === 'completed' && session.startedAtMs
          ? Math.max(1, Math.round((endedAtMs - session.startedAtMs) / 1000))
          : 0;
      const log: CallHistoryLog = {
        callId: session.callId,
        mode: session.mode,
        status: outcome,
        durationSec,
        isGroup: session.isGroup,
      };
      const text = formatCallHistoryText(log);

      try {
        const deterministicMissedId = outcome === 'missed' ? `missed_${session.callId}` : undefined;
        if (session.isGroup && session.groupId) {
          const group = socialRef.current.groupById[session.groupId];
          if (group) {
            await sendGroupMessage({
              messageId: deterministicMissedId,
              group,
              sender: me,
              type: 'call_log',
              content: text,
              callHistory: log,
            });
          }
        } else {
          const peerUid = session.participantUids.find((u) => u !== me.uid);
          if (peerUid) {
            await sendConversationMessage({
              messageId: deterministicMissedId,
              sender: me,
              recipient: {
                uid: peerUid,
                displayName: session.participantNames[peerUid] || 'Friend',
                avatarUrl: session.participantAvatars[peerUid] || '',
              },
              type: 'call_log',
              content: text,
              callHistory: log,
            });
          }
        }
      } catch {
        // Non-blocking history log
      }
    },
    []
  );

  const clearConnectWatchdog = useCallback(() => {
    if (connectWatchdogRef.current !== null) {
      window.clearTimeout(connectWatchdogRef.current);
      connectWatchdogRef.current = null;
    }
  }, []);

  const clearTokenTimers = useCallback(() => {
    if (tokenRefreshTimerRef.current !== null) {
      window.clearTimeout(tokenRefreshTimerRef.current);
      tokenRefreshTimerRef.current = null;
    }
  }, []);

  const syncLocalMediaStreamState = useCallback(() => {
    const tracks: MediaStreamTrack[] = [];
    if (localAudioTrackRef.current) {
      const t = localAudioTrackRef.current.getMediaStreamTrack();
      if (t && t.readyState !== 'ended') tracks.push(t);
    }
    if (localVideoTrackRef.current) {
      const t = localVideoTrackRef.current.getMediaStreamTrack();
      if (t && t.readyState !== 'ended') tracks.push(t);
    }
    const nextStream = tracks.length > 0 ? new MediaStream(tracks) : null;
    localStreamRef.current = nextStream;
    setLocalStream(nextStream);
  }, []);

  const leaveAgoraOnly = useCallback(async () => {
    clearTokenTimers();
    joinedChannelRef.current = null;
    joinPromiseRef.current = null;
    setAgoraChannel(null);
    setTokenExpiresAt(null);
    setAgoraConnectionState('idle');

    remoteAudioTracksRef.current.forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore
      }
    });
    remoteAudioTracksRef.current.clear();
    remoteVideoTracksRef.current.clear();

    const client = agoraClientRef.current;
    agoraClientRef.current = null;
    if (client) {
      try {
        client.removeAllListeners();
        await client.leave();
      } catch {
        // Ignore leave errors
      }
    }
  }, [clearTokenTimers]);

  const cleanupCallResources = useCallback(() => {
    agoraEpochRef.current += 1;
    const closingCallId = callStateRef.current?.callId;
    if (closingCallId) {
      void closeIncomingCallNotificationInSw(closingCallId);
      appendCallLog('cleanup', `Cleaned up call ${closingCallId}`);
    }
    if (ringTimerRef.current !== null) {
      window.clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    clearConnectWatchdog();
    stopRingToneAndVibrate();

    void leaveAgoraOnly();

    if (localAudioTrackRef.current) {
      try {
        localAudioTrackRef.current.stop();
        localAudioTrackRef.current.close();
      } catch {
        // Ignore
      }
      localAudioTrackRef.current = null;
    }
    if (localVideoTrackRef.current) {
      try {
        localVideoTrackRef.current.stop();
        localVideoTrackRef.current.close();
      } catch {
        // Ignore
      }
      localVideoTrackRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore
        }
      });
    }
    localStreamRef.current = null;
    endedRemotesRef.current.clear();
    speakingUntilRef.current.clear();
    setSpeakingUids({});
    setAudioAutoplayBlocked(false);
    setPermissionModal(null);
    setLocalStream(null);
    setRemoteMediaMap({});
    setIsMinimized(false);
    setMuted(false);
    setSpeakerOn(true);
    setCameraOff(false);
    setFacingMode('user');
    setElapsedSec(0);
    setWeakNetwork(false);
    setWeakNetworkDismissed(false);
    setCallState(null);
  }, [appendCallLog, clearConnectWatchdog, leaveAgoraOnly, stopRingToneAndVibrate]);

  const acquireLocalMedia = useCallback(
    async (mode: CallMode, targetLabel: string): Promise<boolean> => {
      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        const msg = 'Camera and microphone require a secure HTTPS connection.';
        socialRef.current.onNotify(msg);
        appendCallLog('media-error', msg, 'error');
        return false;
      }
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        const msg = 'Audio/video calling is not supported on this browser.';
        socialRef.current.onNotify(msg);
        appendCallLog('media-error', msg, 'error');
        return false;
      }

      const tryCreateAgoraTracks = async (): Promise<boolean> => {
        try {
          const AgoraRTC = await loadAgoraRTC();
          const lowData = isLowDataModeActive();
          const audioTrack = await AgoraRTC.createMicrophoneAudioTrack({
            AEC: true,
            ANS: true,
            AGC: true,
            DTX: true,
            encoderConfig: lowData ? 'speech_low_quality' : 'speech_standard',
          });

          let videoTrack: ICameraVideoTrack | null = null;
          if (mode === 'video') {
            try {
              videoTrack = await AgoraRTC.createCameraVideoTrack({
                facingMode: 'user',
                encoderConfig: lowData ? '240p_1' : '720p_1',
              });
            } catch (camErr) {
              audioTrack.stop();
              audioTrack.close();
              throw camErr;
            }
          }

          localAudioTrackRef.current = audioTrack;
          localVideoTrackRef.current = videoTrack;
          syncLocalMediaMediaTracks();
          appendCallLog('media-ready', `Local ${mode} tracks ready`);
          return true;
        } catch (err) {
          const name = err instanceof Error ? err.name : '';
          const msg = err instanceof Error ? err.message : String(err || '');
          if (
            name === 'NotAllowedError' ||
            name === 'PermissionDeniedError' ||
            /permission denied|notallowed/i.test(msg)
          ) {
            const deniedMsg =
              mode === 'video'
                ? 'Camera & microphone permission denied. Allow access in your browser site settings.'
                : 'Microphone permission denied. Allow microphone access in your browser settings.';
            socialRef.current.onNotify(deniedMsg);
            appendCallLog('media-denied', deniedMsg, 'error');
            return new Promise<boolean>((resolve) => {
              setPermissionModal({
                mode,
                denied: true,
                targetLabel,
                onContinue: () => {},
                onRetry: () => {
                  setPermissionModal(null);
                  void tryCreateAgoraTracks().then(resolve);
                },
                onDismiss: () => {
                  setPermissionModal(null);
                  resolve(false);
                },
              });
            });
          }
          if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
            const notFoundMsg =
              mode === 'video'
                ? 'No camera or microphone found on this device.'
                : 'No microphone found on this device.';
            socialRef.current.onNotify(notFoundMsg);
            appendCallLog('media-not-found', notFoundMsg, 'error');
            return false;
          }
          if (name === 'NotReadableError' || name === 'TrackStartError') {
            const busyMsg =
              'Camera or microphone is already being used by another app. Close it and try again.';
            socialRef.current.onNotify(busyMsg);
            appendCallLog('media-in-use', busyMsg, 'error');
            return false;
          }
          const genericMsg =
            mode === 'video'
              ? 'Could not access your camera or microphone. Please check device permissions.'
              : 'Could not access your microphone. Please check device permissions.';
          socialRef.current.onNotify(genericMsg);
          appendCallLog('media-failed', msg || genericMsg, 'error');
          return false;
        }
      };

      const syncLocalMediaMediaTracks = () => {
        syncLocalMediaStreamState();
      };

      let alreadyGranted = false;
      try {
        if (typeof window !== 'undefined' && window.localStorage.getItem(PERMISSION_SEEN_KEY) === '1') {
          alreadyGranted = true;
        } else if (navigator.permissions?.query) {
          const micPerm = await navigator.permissions.query({ name: 'microphone' as PermissionName });
          if (micPerm.state === 'granted') {
            alreadyGranted = true;
          }
        }
      } catch {
        // Safari does not support querying microphone permission
      }

      if (!alreadyGranted) {
        const allowedToAsk = await new Promise<boolean>((resolve) => {
          setPermissionModal({
            mode,
            denied: false,
            targetLabel,
            onContinue: () => {
              try {
                window.localStorage.setItem(PERMISSION_SEEN_KEY, '1');
              } catch {
                // Ignore
              }
              setPermissionModal(null);
              resolve(true);
            },
            onRetry: () => resolve(false),
            onDismiss: () => {
              setPermissionModal(null);
              resolve(false);
            },
          });
        });
        if (!allowedToAsk) return false;
      }

      return tryCreateAgoraTracks();
    },
    [appendCallLog, syncLocalMediaStreamState]
  );

  const fetchCallAgoraToken = useCallback(
    async (callId: string, channelName: string, forceFresh = false): Promise<AgoraTokenResponse> => {
      const me = myIdentityRef.current;
      let idToken = await getFreshIdToken(forceFresh).catch(() => null);
      if (!idToken || !me.uid) {
        throw new Error('Please sign in again to connect your call.');
      }

      const primaryEndpoint = resolveApiUrl('/api/agora-token');
      const gameServerBase = getGameServerUrl();
      const requestBody = JSON.stringify({
        channelName,
        callId,
        channelType: 'call',
        userId: me.uid,
      });

      const postTokenRequest = (endpoint: string, token: string) =>
        fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: requestBody,
        });

      appendCallLog('agora-token-req', `Requesting token for channel ${channelName}`);
      let res: Response;
      try {
        res = await postTokenRequest(primaryEndpoint, idToken);

        if (res.status === 401 && !forceFresh) {
          const refreshedToken = await getFreshIdToken(true).catch(() => null);
          if (refreshedToken) {
            idToken = refreshedToken;
            res = await postTokenRequest(primaryEndpoint, idToken);
          }
        }

        if (
          (res.status === 404 || res.status >= 500) &&
          gameServerBase &&
          !primaryEndpoint.startsWith(gameServerBase)
        ) {
          try {
            const fallbackRes = await postTokenRequest(
              `${gameServerBase}/api/agora-token`,
              idToken
            );
            if (fallbackRes.ok || fallbackRes.status < 500) {
              res = fallbackRes;
            }
          } catch {
            // Keep primary response if fallback host is unreachable
          }
        } else if (res.status >= 500 && res.status <= 504) {
          await new Promise((resolve) => window.setTimeout(resolve, 350));
          res = await postTokenRequest(primaryEndpoint, idToken);
        }
      } catch {
        if (gameServerBase && !primaryEndpoint.startsWith(gameServerBase)) {
          try {
            res = await postTokenRequest(`${gameServerBase}/api/agora-token`, idToken);
          } catch {
            throw new Error('Network error requesting Agora call token.');
          }
        } else {
          throw new Error('Network error requesting Agora call token.');
        }
      }

      const rawText = await res.text().catch(() => '');
      let data: Partial<AgoraTokenResponse> = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText) as Partial<AgoraTokenResponse>;
        } catch {
          data = {};
        }
      }

      if (!res.ok || !data.token || !data.appId) {
        const errMsg =
          data.error ||
          (res.status === 503
            ? 'Voice & video call service is not configured on the server yet.'
            : res.status === 403
              ? 'Not authorized to join this call channel.'
              : res.status === 401
                ? 'Your session expired. Please sign in again to connect calls.'
                : `Agora token error (HTTP ${res.status}).`);
        appendCallLog(
          'agora-token-err',
          `HTTP ${res.status}: ${errMsg}${!data.error && rawText ? ' [non-JSON response]' : ''}`,
          'error'
        );
        throw new Error(errMsg);
      }

      appendCallLog(
        'agora-token-ok',
        `Token received (expires in ${data.expiresInSeconds || 3600}s)`
      );
      return data as AgoraTokenResponse;
    },
    [appendCallLog]
  );

  const scheduleAgoraTokenRefresh = useCallback(
    (callId: string, channelName: string, expiresAtMs: number, epoch: number) => {
      clearTokenTimers();
      setTokenExpiresAt(expiresAtMs);

      const msUntilExpiry = expiresAtMs - Date.now();
      const refreshDelay = Math.max(
        30_000,
        msUntilExpiry > TOKEN_REFRESH_LEAD_MS * 1.5
          ? msUntilExpiry - TOKEN_REFRESH_LEAD_MS
          : Math.floor(msUntilExpiry * 0.75)
      );

      tokenRefreshTimerRef.current = window.setTimeout(() => {
        if (epoch !== agoraEpochRef.current) return;
        const client = agoraClientRef.current;
        if (!client) return;
        if (tokenRefreshInFlightRef.current) return;

        tokenRefreshInFlightRef.current = (async () => {
          try {
            const fresh = await fetchCallAgoraToken(callId, channelName, true);
            if (epoch !== agoraEpochRef.current || agoraClientRef.current !== client) return;
            await client.renewToken(fresh.token);
            appendCallLog('agora-token-renew', `Renewed token for ${channelName}`);
            scheduleAgoraTokenRefresh(callId, channelName, fresh.expiresAt, epoch);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Token renewal failed';
            appendCallLog('agora-token-renew-err', msg, 'error');
            socialRef.current.onNotify(msg);
          } finally {
            tokenRefreshInFlightRef.current = null;
          }
        })();
      }, refreshDelay);
    },
    [appendCallLog, clearTokenTimers, fetchCallAgoraToken]
  );

  const joinAgoraChannelForCall = useCallback(
    async (session: ActiveCallSessionState) => {
      const targetChannel = session.channel || session.callId;
      if (joinedChannelRef.current === targetChannel && agoraClientRef.current) {
        return;
      }
      if (joinPromiseRef.current) {
        return joinPromiseRef.current;
      }

      const epoch = ++agoraEpochRef.current;
      const runJoin = (async () => {
        setAgoraConnectionState('connecting');
        setAgoraChannel(targetChannel);
        try {
          const tokenRes = await fetchCallAgoraToken(session.callId, targetChannel, false);
          if (epoch !== agoraEpochRef.current) return;

          if (agoraClientRef.current) {
            try {
              agoraClientRef.current.removeAllListeners();
              await agoraClientRef.current.leave();
            } catch {
              // Ignore stale leave
            }
          }

          const AgoraRTC = await loadAgoraRTC();
          const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
          agoraClientRef.current = client;

          const isStale = () => epoch !== agoraEpochRef.current || agoraClientRef.current !== client;

          client.on('user-joined', (remoteUser: IAgoraRTCRemoteUser) => {
            if (isStale()) return;
            const rUid = String(remoteUser.uid);
            appendCallLog('agora-remote-joined', `Remote user joined: ${rUid}`);
            clearConnectWatchdog();
            stopRingToneAndVibrate();
            setLastCallStatus('connected');
            setRemoteMediaMap((prev) => ({
              ...prev,
              [rUid]: prev[rUid] || {
                uid: rUid,
                name: session.participantNames[rUid] || 'Member',
                avatar: session.participantAvatars[rUid] || '',
                stream: null,
                muted: false,
                cameraOff: session.mode === 'audio',
              },
            }));
            setCallState((prev) =>
              prev && prev.callId === session.callId
                ? {
                    ...prev,
                    status: 'connected',
                    errorMessage: undefined,
                    startedAtMs: prev.startedAtMs || Date.now(),
                  }
                : prev
            );
          });

          client.on('user-published', async (remoteUser: IAgoraRTCRemoteUser, mediaType) => {
            if (isStale()) return;
            const rUid = String(remoteUser.uid);
            try {
              await client.subscribe(remoteUser, mediaType);
              if (isStale()) return;
              appendCallLog('agora-remote-pub', `Subscribed ${mediaType} from ${rUid}`);
              clearConnectWatchdog();
              stopRingToneAndVibrate();
              setLastCallStatus('connected');

              if (mediaType === 'audio' && remoteUser.audioTrack) {
                remoteAudioTracksRef.current.set(rUid, remoteUser.audioTrack);
                remoteUser.audioTrack.play();
                remoteUser.audioTrack.setVolume(speakerOnRef.current ? 100 : 45);
                setRemoteMediaMap((prev) => {
                  const cur = prev[rUid] || {
                    uid: rUid,
                    name: session.participantNames[rUid] || 'Member',
                    avatar: session.participantAvatars[rUid] || '',
                    stream: null,
                    muted: false,
                    cameraOff: session.mode === 'audio',
                  };
                  return {
                    ...prev,
                    [rUid]: { ...cur, muted: false },
                  };
                });
              }

              if (mediaType === 'video' && remoteUser.videoTrack) {
                remoteVideoTracksRef.current.set(rUid, remoteUser.videoTrack);
                const videoMediaTrack = remoteUser.videoTrack.getMediaStreamTrack();
                const videoOnlyStream = videoMediaTrack ? new MediaStream([videoMediaTrack]) : null;
                setRemoteMediaMap((prev) => {
                  const cur = prev[rUid] || {
                    uid: rUid,
                    name: session.participantNames[rUid] || 'Member',
                    avatar: session.participantAvatars[rUid] || '',
                    stream: null,
                    muted: false,
                    cameraOff: false,
                  };
                  return {
                    ...prev,
                    [rUid]: {
                      ...cur,
                      stream: videoOnlyStream,
                      cameraOff: false,
                    },
                  };
                });
              }

              setCallState((prev) =>
                prev && prev.callId === session.callId
                  ? {
                      ...prev,
                      status: 'connected',
                      mode: mediaType === 'video' ? 'video' : prev.mode,
                      audioOnlyFallback: mediaType === 'video' ? false : prev.audioOnlyFallback,
                      errorMessage: undefined,
                      startedAtMs: prev.startedAtMs || Date.now(),
                    }
                  : prev
              );
            } catch (subErr) {
              appendCallLog(
                'agora-sub-err',
                `Failed subscribing ${mediaType} (${getFirebaseErrorCode(subErr)})`,
                'warn'
              );
            }
          });

          client.on('user-unpublished', (remoteUser: IAgoraRTCRemoteUser, mediaType) => {
            if (isStale()) return;
            const rUid = String(remoteUser.uid);
            if (mediaType === 'audio') {
              remoteAudioTracksRef.current.delete(rUid);
              setRemoteMediaMap((prev) =>
                prev[rUid] ? { ...prev, [rUid]: { ...prev[rUid], muted: true } } : prev
              );
            }
            if (mediaType === 'video') {
              remoteVideoTracksRef.current.delete(rUid);
              setRemoteMediaMap((prev) =>
                prev[rUid]
                  ? { ...prev, [rUid]: { ...prev[rUid], stream: null, cameraOff: true } }
                  : prev
              );
            }
          });

          client.on('user-left', (remoteUser: IAgoraRTCRemoteUser) => {
            if (isStale()) return;
            const rUid = String(remoteUser.uid);
            appendCallLog('agora-remote-left', `Remote user left: ${rUid}`);
            remoteAudioTracksRef.current.delete(rUid);
            remoteVideoTracksRef.current.delete(rUid);
            setRemoteMediaMap((prev) => {
              const copy = { ...prev };
              delete copy[rUid];
              return copy;
            });

            const cur = callStateRef.current;
            if (cur && !cur.isGroup && cur.status === 'connected') {
              void logFinalCallHistory(cur, 'completed');
              cleanupCallResources();
            }
          });

          client.on(
            'connection-state-change',
            (curState: ConnectionState, _prev: ConnectionState, reason?: ConnectionDisconnectedReason) => {
              if (isStale()) return;
              const lower = curState.toLowerCase();
              setAgoraConnectionState(lower);
              if (curState === 'RECONNECTING') {
                appendCallLog('agora-reconnecting', `Network reconnecting (${reason || 'unknown'})`, 'warn');
                setCallState((prev) =>
                  prev && prev.callId === session.callId && prev.status === 'connected'
                    ? { ...prev, status: 'reconnecting' }
                    : prev
                );
              } else if (curState === 'CONNECTED') {
                setCallState((prev) =>
                  prev && prev.callId === session.callId && prev.status === 'reconnecting'
                    ? { ...prev, status: 'connected' }
                    : prev
                );
              } else if (curState === 'DISCONNECTED' && reason && reason !== 'LEAVE') {
                appendCallLog('agora-disconnected', `Disconnected (${reason})`, 'error');
              }
            }
          );

          client.on('network-quality', (stats: NetworkQuality) => {
            if (isStale()) return;
            const worst = Math.max(stats.uplinkNetworkQuality, stats.downlinkNetworkQuality);
            if (worst >= 4 && !weakNetworkDismissedRef.current && callStateRef.current?.mode === 'video') {
              setWeakNetwork(true);
            }
          });

          client.on('token-privilege-will-expire', () => {
            if (isStale()) return;
            void fetchCallAgoraToken(session.callId, targetChannel, true)
              .then((fresh) => {
                if (!isStale()) {
                  return client.renewToken(fresh.token).then(() => {
                    scheduleAgoraTokenRefresh(session.callId, targetChannel, fresh.expiresAt, epoch);
                  });
                }
              })
              .catch((err) => {
                appendCallLog(
                  'agora-token-will-expire-err',
                  err instanceof Error ? err.message : 'Token refresh failed',
                  'error'
                );
              });
          });

          client.on('volume-indicator', (volumes: Array<{ level: number; uid: string | number }>) => {
            if (isStale()) return;
            const now = Date.now();
            const meUid = myIdentityRef.current.uid;
            let changed = false;

            for (const entry of volumes) {
              const rawUid = String(entry.uid);
              const normalizedUid =
                entry.uid === 0 || rawUid === '0' || (meUid && rawUid === meUid)
                  ? meUid
                  : rawUid;
              if (!normalizedUid) continue;
              if (entry.level > 6) {
                const prevUntil = speakingUntilRef.current.get(normalizedUid) || 0;
                if (now >= prevUntil) changed = true;
                speakingUntilRef.current.set(normalizedUid, now + 450);
              }
            }

            if (changed) {
              const nextMap: Record<string, boolean> = {};
              for (const [uidKey, until] of speakingUntilRef.current.entries()) {
                if (now < until) nextMap[uidKey] = true;
                else speakingUntilRef.current.delete(uidKey);
              }
              setSpeakingUids(nextMap);
            }
          });

          await client.join(tokenRes.appId, tokenRes.channelName, tokenRes.token, tokenRes.uid);
          if (epoch !== agoraEpochRef.current) {
            await client.leave().catch(() => {});
            return;
          }

          client.enableAudioVolumeIndicator();
          joinedChannelRef.current = tokenRes.channelName;
          setAgoraConnectionState('connected');
          appendCallLog('agora-joined', `Joined channel ${tokenRes.channelName}`);

          const publishTracks: Array<IMicrophoneAudioTrack | ICameraVideoTrack> = [];
          if (localAudioTrackRef.current) publishTracks.push(localAudioTrackRef.current);
          if (localVideoTrackRef.current) publishTracks.push(localVideoTrackRef.current);
          if (publishTracks.length > 0) {
            await client.publish(publishTracks);
            appendCallLog('agora-published', `Published ${publishTracks.length} local track(s)`);
          }

          scheduleAgoraTokenRefresh(
            session.callId,
            tokenRes.channelName,
            tokenRes.expiresAt,
            epoch
          );

          clearConnectWatchdog();
          connectWatchdogRef.current = window.setTimeout(() => {
            const cur = callStateRef.current;
            if (!cur || cur.callId !== session.callId) return;
            if (cur.status === 'connecting' && remoteAudioTracksRef.current.size === 0 && remoteVideoTracksRef.current.size === 0) {
              appendCallLog('agora-wait-timeout', 'No remote participant audio/video yet after 20s', 'warn');
            }
          }, CONNECT_TIMEOUT_MS);
        } catch (err) {
          if (epoch !== agoraEpochRef.current) return;
          const msg = err instanceof Error ? err.message : 'Could not join Agora call channel.';
          appendCallLog('agora-join-failed', msg, 'error');
          setAgoraConnectionState('failed');
          stopRingToneAndVibrate();
          socialRef.current.onNotify(msg);
          setCallState((prev) =>
            prev && prev.callId === session.callId
              ? { ...prev, status: 'failed', errorMessage: msg }
              : prev
          );
        } finally {
          joinPromiseRef.current = null;
        }
      })();

      joinPromiseRef.current = runJoin;
      return runJoin;
    },
    [
      appendCallLog,
      cleanupCallResources,
      clearConnectWatchdog,
      fetchCallAgoraToken,
      logFinalCallHistory,
      scheduleAgoraTokenRefresh,
      stopRingToneAndVibrate,
    ]
  );

  // Incoming WebSocket signal processor (fast-path ringing / state / decline / cancel / end)
  const processIncomingSignal = useCallback(
    async (
      signalKey: string,
      ev: {
        type: string;
        callId: string;
        fromUid?: string;
        fromName?: string;
        fromAvatar?: string;
        toUid?: string;
        mode?: CallMode;
        isGroup?: boolean;
        groupId?: string;
        groupName?: string;
        participantUids?: string[];
        reason?: string;
        muted?: boolean;
        cameraOff?: boolean;
      }
    ) => {
      if (processedSignalsRef.current.has(signalKey)) return;
      processedSignalsRef.current.add(signalKey);
      if (processedSignalsRef.current.size > 600) {
        const first = processedSignalsRef.current.values().next().value;
        if (first) processedSignalsRef.current.delete(first);
      }

      const myUid = myIdentityRef.current.uid;
      if (!myUid) return;
      const current = callStateRef.current;
      if (!current || current.callId !== ev.callId) return;

      if (ev.type === 'call-ringing') {
        setCallState((prev) =>
          prev && prev.callId === ev.callId ? { ...prev, ringingRemote: true } : prev
        );
        return;
      }

      if (ev.type === 'call-decline') {
        if (!current.isGroup) {
          socialRef.current.onNotify(
            ev.reason === 'privacy_blocked'
              ? 'This person only accepts calls from allowed contacts.'
              : `${current.participantNames[ev.fromUid || ''] || 'Contact'} declined the call.`
          );
          await logFinalCallHistory(current, 'declined');
          cleanupCallResources();
        } else if (ev.fromUid) {
          endedRemotesRef.current.add(ev.fromUid);
          const totalRemotes = current.participantUids.filter((u) => u !== myUid).length;
          if (endedRemotesRef.current.size >= totalRemotes && current.status !== 'connected') {
            socialRef.current.onNotify('No one answered the group call.');
            await logFinalCallHistory(current, 'declined');
            cleanupCallResources();
          }
        }
        return;
      }

      if (ev.type === 'call-busy') {
        if (!current.isGroup) {
          socialRef.current.onNotify('User is on another call.');
          await logFinalCallHistory(current, 'busy');
          cleanupCallResources();
        }
        return;
      }

      if (ev.type === 'call-timeout') {
        socialRef.current.onNotify('No answer.');
        await logFinalCallHistory(current, 'missed');
        cleanupCallResources();
        return;
      }

      if (ev.type === 'call-cancel') {
        if (current.status === 'ringing_incoming') {
          socialRef.current.onNotify('Missed call.');
          cleanupCallResources();
        }
        return;
      }

      if (ev.type === 'call-end' && !current.isGroup) {
        const wasConnected = current.status === 'connected' || Boolean(current.startedAtMs);
        await logFinalCallHistory(current, wasConnected ? 'completed' : 'missed');
        cleanupCallResources();
        return;
      }

      if (ev.type === 'call-state' && ev.fromUid) {
        if (ev.mode === 'video' || ev.mode === 'audio') {
          setCallState((prev) =>
            prev && prev.callId === ev.callId && !prev.audioOnlyFallback
              ? { ...prev, mode: ev.mode! }
              : prev
          );
        }
        setRemoteMediaMap((prev) => {
          const existing = prev[ev.fromUid!];
          if (!existing) return prev;
          return {
            ...prev,
            [ev.fromUid!]: {
              ...existing,
              muted: Boolean(ev.muted),
              cameraOff: Boolean(ev.cameraOff),
            },
          };
        });
      }
    },
    [cleanupCallResources, logFinalCallHistory]
  );

  // Optional signaling WebSocket for low-latency mute/camera indicators
  useEffect(() => {
    if (!user) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let attempt = 0;

    const connect = async () => {
      if (cancelled) return;
      const wsUrl = resolveWsUrl('/ws');
      let socket: WebSocket;
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        return;
      }
      wsRef.current = socket;

      socket.onopen = async () => {
        attempt = 0;
        const token = await getIdToken().catch(() => null);
        if (socket.readyState === WebSocket.OPEN && user) {
          socket.send(
            JSON.stringify({
              type: 'call:register',
              userId: user.uid,
              username: myIdentityRef.current.displayName,
              idToken: token || undefined,
            } satisfies ClientWsEvent)
          );
        }
      };

      socket.onmessage = (msgEv) => {
        try {
          const parsed = JSON.parse(String(msgEv.data)) as ServerWsEvent;
          if (!parsed.type.startsWith('call-')) return;
          if (parsed.type === 'call-error') {
            socialRef.current.onNotify(parsed.message || 'Call error.');
            return;
          }
          const rawCall = parsed as {
            callId?: string;
            fromUid?: string;
            muted?: boolean;
            cameraOff?: boolean;
          };
          const sigKey = `ws_${parsed.type}_${rawCall.callId || ''}_${rawCall.fromUid || ''}_${
            parsed.type === 'call-state' ? `${Boolean(rawCall.muted)}_${Boolean(rawCall.cameraOff)}_${Date.now()}` : ''
          }`;
          void processIncomingSignal(
            sigKey,
            parsed as unknown as Parameters<typeof processIncomingSignal>[1]
          );
        } catch {
          // Ignore malformed WS message
        }
      };

      socket.onclose = () => {
        if (wsRef.current === socket) wsRef.current = null;
        if (!cancelled && attempt < 4) {
          const delay = Math.min(15_000, 2000 * Math.pow(1.6, attempt));
          attempt += 1;
          wsReconnectTimerRef.current = window.setTimeout(() => void connect(), delay);
        }
      };
    };

    void connect();

    return () => {
      cancelled = true;
      if (wsReconnectTimerRef.current !== null) {
        window.clearTimeout(wsReconnectTimerRef.current);
        wsReconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [user, getIdToken, processIncomingSignal]);

  // Root 1:1 incoming-call handler invoked by App.tsx root snapshot (`receiverId == uid && status == 'ringing'`)
  const handleRootRingingSnapshot = useCallback(
    (snap: QuerySnapshot<DocumentData>) => {
      const me = myIdentityRef.current;
      if (!me.uid) return;

      const activeCurrent = callStateRef.current;
      if (
        activeCurrent &&
        !activeCurrent.isGroup &&
        activeCurrent.status === 'ringing_incoming' &&
        activeCurrent.callerUid !== me.uid
      ) {
        const stillRinging = snap.docs.some((d) => {
          const dData = d.data() as Record<string, unknown>;
          return String(dData.callId || d.id) === activeCurrent.callId;
        });
        if (!stillRinging) {
          void closeIncomingCallNotificationInSw(activeCurrent.callId);
          void getDoc(doc(db, 'calls', activeCurrent.callId))
            .then((freshSnap) => {
              const latestStatus = freshSnap.exists() ? String(freshSnap.data()?.status || '') : 'ended';
              if (!freshSnap.exists() || ENDED_FIRESTORE_STATUSES.has(latestStatus)) {
                cleanupCallResources();
              }
            })
            .catch(() => {});
        }
      }

      const processIncomingDoc = async () => {
        for (const docSnap of snap.docs) {
          const data = docSnap.data() as Record<string, unknown>;
          const callId = String(data.callId || docSnap.id);
          const channel = String(data.channel || callId);
          const status = String(data.status || '');
          const callerUid = String(data.initiatorUid || '');
          const receiverId = String(data.receiverId || '');
          if (!RINGING_FIRESTORE_STATUSES.has(status) || !callerUid || callerUid === me.uid) {
            continue;
          }
          if (receiverId && receiverId !== me.uid) {
            continue;
          }

          if (socialRef.current.blockedUids.has(callerUid)) {
            appendCallLog('incoming-blocked', `Auto-declining blocked caller ${callerUid}`);
            void updateDoc(doc(db, 'calls', callId), {
              status: 'declined',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            continue;
          }

          const privacy = socialRef.current.myWhoCanCallMe;
          let allowedByPrivacy = privacy === 'everyone';
          if (privacy === 'friends') {
            if (socialRef.current.acceptedFriendUids.has(callerUid)) {
              allowedByPrivacy = true;
            } else {
              try {
                const pairId = [callerUid, me.uid].sort().join('__');
                const friendSnap = await getDoc(doc(db, 'friendships', pairId));
                if (friendSnap.exists() && friendSnap.data()?.status === 'accepted') {
                  allowedByPrivacy = true;
                }
              } catch {
                allowedByPrivacy = false;
              }
            }
          }
          if (!allowedByPrivacy) {
            appendCallLog('incoming-privacy', `Auto-declining caller ${callerUid} (${privacy})`);
            void updateDoc(doc(db, 'calls', callId), {
              status: 'declined',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            continue;
          }

          const cur = callStateRef.current;
          if (cur && cur.callId === callId) {
            return;
          }
          if (cur && cur.status !== 'ended') {
            appendCallLog('incoming-busy', `Already in call ${cur.callId}; marking ${callId} busy`);
            void updateDoc(doc(db, 'calls', callId), {
              status: 'busy',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            continue;
          }

          const callerName = String(data.initiatorName || 'Friend');
          const callerAvatar = String(data.initiatorAvatar || '');
          const mode: CallMode =
            data.mode === 'video' || data.type === 'video' ? 'video' : 'audio';
          const participantUids =
            Array.isArray(data.participantUids) && data.participantUids.length >= 2
              ? data.participantUids.map(String).filter(Boolean).slice(0, 8)
              : [callerUid, me.uid];

          pauseAllAppMedia();
          setIsMinimized(false);
          setLastCallId(callId);
          setLastCallStatus(status);
          const incomingSession: ActiveCallSessionState = {
            callId,
            channel,
            mode,
            status: 'ringing_incoming',
            isGroup: false,
            callerUid,
            callerName,
            callerAvatar,
            participantUids,
            participantNames: {
              [callerUid]: callerName,
              [me.uid]: me.displayName,
            },
            participantAvatars: {
              [callerUid]: callerAvatar,
              [me.uid]: me.avatarUrl,
            },
            ringingRemote: true,
          };
          callStateRef.current = incomingSession;
          setCallState(incomingSession);
          appendCallLog('incoming-ringing', `Incoming ${mode} call ${callId} from ${callerName}`);

          sendSignalToPeer({
            type: 'call-ringing',
            callId,
            fromUid: me.uid,
            toUid: callerUid,
          });
          startRingTone('incoming');
          if (socialRef.current.callAlertsEnabled !== false) {
            void showBrowserIncomingCallNotification({
              callId,
              callerName,
              callerAvatar,
              mode,
              isGroup: false,
              onFocusCall: () => setIsMinimized(false),
            });
          }
          return;
        }
      };

      void processIncomingDoc();
    },
    [appendCallLog, cleanupCallResources, pauseAllAppMedia, sendSignalToPeer, startRingTone]
  );

  // Incoming group calls listener (`isGroup == true && participantUids array-contains uid && status == 'ringing'`)
  useEffect(() => {
    if (!authReady || !user) return;
    const q = query(
      collection(db, 'calls'),
      where('isGroup', '==', true),
      where('participantUids', 'array-contains', user.uid),
      where('status', '==', 'ringing')
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const me = myIdentityRef.current;
        for (const docSnap of snap.docs) {
          const data = docSnap.data() as Record<string, unknown>;
          const callId = String(data.callId || docSnap.id);
          const channel = String(data.channel || callId);
          const callerUid = String(data.initiatorUid || '');
          if (!callerUid || callerUid === user.uid) continue;
          if (socialRef.current.blockedUids.has(callerUid)) continue;
          const cur = callStateRef.current;
          if (cur && cur.status !== 'ended') continue;

          const callerName = String(data.initiatorName || 'Friend');
          const callerAvatar = String(data.initiatorAvatar || '');
          const groupId = typeof data.groupId === 'string' ? data.groupId : undefined;
          const groupName = typeof data.groupName === 'string' ? data.groupName : 'Group Call';
          const mode: CallMode =
            data.mode === 'video' || data.type === 'video' ? 'video' : 'audio';
          const participantUids = Array.isArray(data.participantUids)
            ? data.participantUids.map(String).filter(Boolean).slice(0, 8)
            : [callerUid, user.uid];
          const group = groupId ? socialRef.current.groupById[groupId] : undefined;

          pauseAllAppMedia();
          setIsMinimized(false);
          setLastCallId(callId);
          setLastCallStatus('ringing');
          const incomingSession: ActiveCallSessionState = {
            callId,
            channel,
            mode,
            status: 'ringing_incoming',
            isGroup: true,
            groupId,
            groupName,
            callerUid,
            callerName,
            callerAvatar,
            participantUids,
            participantNames: {
              ...(group?.participantNames || {}),
              [callerUid]: callerName,
              [user.uid]: me.displayName,
            },
            participantAvatars: {
              ...(group?.participantAvatars || {}),
              [callerUid]: callerAvatar,
              [user.uid]: me.avatarUrl,
            },
            ringingRemote: true,
          };
          callStateRef.current = incomingSession;
          setCallState(incomingSession);
          appendCallLog('incoming-group-ringing', `Incoming group ${mode} call ${callId}`);

          sendSignalToPeer({
            type: 'call-ringing',
            callId,
            fromUid: user.uid,
            toUid: callerUid,
          });
          startRingTone('incoming');
          if (socialRef.current.callAlertsEnabled !== false) {
            void showBrowserIncomingCallNotification({
              callId,
              callerName,
              callerAvatar,
              mode,
              isGroup: true,
              groupName,
              onFocusCall: () => setIsMinimized(false),
            });
          }
          break;
        }
      },
      (err) => {
        appendCallLog('group-listener-error', getFirebaseErrorCode(err), 'warn');
      }
    );
    return () => unsub();
  }, [authReady, user, appendCallLog, pauseAllAppMedia, sendSignalToPeer, startRingTone]);

  // Active call `/calls/{activeCallId}` listener for `accepted` -> Agora join + `declined`/`busy`/`cancelled`/`missed`/`ended`
  const activeCallId = callState?.callId || null;
  useEffect(() => {
    if (!user || !activeCallId) return;
    const callRef = doc(db, 'calls', activeCallId);
    const unsub = onSnapshot(
      callRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as Record<string, unknown>;
        const status = String(data.status || '');
        if (status) {
          setLastCallId(activeCallId);
          setLastCallStatus(status);
        }

        const cur = callStateRef.current;
        if (!cur || cur.callId !== activeCallId) return;

        // Caller observes receiver accepting -> stop ringing, join same Agora channel
        if (
          cur.callerUid === user.uid &&
          (status === 'accepted' || status === 'active') &&
          cur.status === 'ringing_outgoing'
        ) {
          if (ringTimerRef.current !== null) {
            window.clearTimeout(ringTimerRef.current);
            ringTimerRef.current = null;
          }
          stopRingToneAndVibrate();
          const channel = String(data.channel || cur.channel || activeCallId);
          appendCallLog('caller-observed-accept', `Receiver accepted ${activeCallId}; joining Agora channel ${channel}`);
          const nextSession: ActiveCallSessionState = {
            ...cur,
            channel,
            status: 'connecting',
            startedAtMs: cur.startedAtMs || Date.now(),
          };
          callStateRef.current = nextSession;
          setCallState(nextSession);
          void joinAgoraChannelForCall(nextSession);
        }

        if (!RINGING_FIRESTORE_STATUSES.has(status)) {
          void closeIncomingCallNotificationInSw(activeCallId);
        }

        if (ENDED_FIRESTORE_STATUSES.has(status)) {
          appendCallLog('status-ended', `Call ${activeCallId} transitioned to ${status}`);
          if (status === 'declined' && cur.callerUid === user.uid) {
            const targetName =
              cur.participantNames[cur.participantUids.find((u) => u !== user.uid) || ''] || 'Contact';
            socialRef.current.onNotify(`${targetName} declined the call.`);
            void logFinalCallHistory(cur, 'declined');
          } else if (status === 'busy' && cur.callerUid === user.uid) {
            socialRef.current.onNotify('User is on another call.');
            void logFinalCallHistory(cur, 'busy');
          } else if (status === 'missed' && cur.callerUid !== user.uid && cur.status === 'ringing_incoming') {
            socialRef.current.onNotify('Missed call.');
          } else if (status === 'cancelled' && cur.callerUid !== user.uid && cur.status === 'ringing_incoming') {
            socialRef.current.onNotify('Caller cancelled the call.');
          } else if (status === 'ended' && cur.status === 'connected') {
            void logFinalCallHistory(cur, 'completed');
          }
          cleanupCallResources();
        }
      },
      (err) => {
        appendCallLog('active-call-doc-error', getFirebaseErrorCode(err), 'warn');
      }
    );
    return () => unsub();
  }, [
    user,
    activeCallId,
    appendCallLog,
    cleanupCallResources,
    joinAgoraChannelForCall,
    logFinalCallHistory,
    stopRingToneAndVibrate,
  ]);

  // Running call timer (MM:SS) + speaker ring decay during active connected call
  useEffect(() => {
    if (!callState || callState.status !== 'connected' || !callState.startedAtMs) {
      setElapsedSec(0);
      return;
    }
    const updateElapsed = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - (callState.startedAtMs || Date.now())) / 1000)));
      const now = Date.now();
      if (speakingUntilRef.current.size > 0) {
        let expiredAny = false;
        const nextMap: Record<string, boolean> = {};
        for (const [uidKey, until] of speakingUntilRef.current.entries()) {
          if (now < until) {
            nextMap[uidKey] = true;
          } else {
            speakingUntilRef.current.delete(uidKey);
            expiredAny = true;
          }
        }
        if (expiredAny) {
          setSpeakingUids(nextMap);
        }
      }
    };
    updateElapsed();
    const id = window.setInterval(updateElapsed, 400);
    return () => window.clearInterval(id);
  }, [callState?.status, callState?.startedAtMs]);

  // Mobile Back button / swipe back gesture: minimize active full-screen call into PiP bubble
  const isFullScreenCall = Boolean(
    callState && callState.status !== 'ended' && !isMinimized
  );

  useEffect(() => {
    if (!isFullScreenCall) {
      pushedHistoryGuardRef.current = false;
      return;
    }
    if (!pushedHistoryGuardRef.current && typeof window !== 'undefined') {
      pushedHistoryGuardRef.current = true;
      try {
        window.history.pushState({ templeCallFullscreen: true }, '');
      } catch {
        // Ignore history push errors
      }
    }
    const handlePop = () => {
      if (callStateRef.current && callStateRef.current.status !== 'ended') {
        setIsMinimized(true);
      }
    };
    window.addEventListener('popstate', handlePop);
    return () => {
      window.removeEventListener('popstate', handlePop);
    };
  }, [isFullScreenCall]);

  // Start outgoing 1:1 call
  const startOneToOneCall = useCallback(
    async (target: { uid: string; displayName: string; avatarUrl?: string }, mode: CallMode) => {
      const me = myIdentityRef.current;
      if (!me.uid) {
        socialRef.current.onNotify('Please sign in to place a call.');
        return;
      }
      if (callStateRef.current) {
        socialRef.current.onNotify('You are already in a call.');
        return;
      }
      if (socialRef.current.blockedUids.has(target.uid)) {
        socialRef.current.onNotify('Unblock this user before calling.');
        return;
      }

      unlockCallAudio();

      const privacy = await fetchUserCallPrivacy(target.uid);
      if (privacy === 'nobody') {
        socialRef.current.onNotify(`${target.displayName} is not accepting calls right now.`);
        return;
      }
      if (
        privacy === 'blocked_lookup' ||
        (privacy === 'friends' && !socialRef.current.acceptedFriendUids.has(target.uid))
      ) {
        socialRef.current.onNotify('Only friends can call this user.');
        return;
      }

      const mediaOk = await acquireLocalMedia(mode, target.displayName);
      if (!mediaOk) return;

      pauseAllAppMedia();

      const callId = makeCallId();
      const channel = callId;
      const callType = mode === 'video' ? 'video' : 'voice';
      const participantUids = [me.uid, target.uid];
      const participantNames = {
        [me.uid]: me.displayName,
        [target.uid]: target.displayName,
      };
      const participantAvatars = {
        [me.uid]: me.avatarUrl,
        [target.uid]: target.avatarUrl || '',
      };

      setIsMinimized(false);
      setCameraOff(mode === 'audio');
      setMuted(false);

      const session: ActiveCallSessionState = {
        callId,
        channel,
        mode,
        status: 'ringing_outgoing',
        isGroup: false,
        callerUid: me.uid,
        callerName: me.displayName,
        callerAvatar: me.avatarUrl,
        participantUids,
        participantNames,
        participantAvatars,
        ringingRemote: false,
      };
      callStateRef.current = session;
      setCallState(session);
      setLastCallId(callId);
      setLastCallStatus('ringing');

      try {
        await setDoc(doc(db, 'calls', callId), {
          callId,
          channel,
          type: callType,
          mode,
          isGroup: false,
          initiatorUid: me.uid,
          receiverId: target.uid,
          initiatorName: me.displayName.slice(0, 40) || 'Member',
          ...(me.avatarUrl ? { initiatorAvatar: me.avatarUrl.slice(0, 1000) } : {}),
          participantUids,
          status: 'ringing',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        appendCallLog('create-call-doc', `Created 1:1 ${callType} call ${callId} -> ${target.uid}`);
      } catch (err) {
        const code = getFirebaseErrorCode(err);
        appendCallLog('create-call-error', `Firestore create failed (${code})`, 'error');
        socialRef.current.onNotify('Could not initiate call session. Check your connection and try again.');
        cleanupCallResources();
        return;
      }

      startRingTone('outgoing');

      // High-priority Web Push via /api/send-call-push for closed/background receiver
      void callPushApi({
        callId,
        channel,
        type: callType,
        mode,
        targetUids: [target.uid],
        callerName: me.displayName,
        callerAvatar: me.avatarUrl,
        isGroup: false,
        immediate: true,
      });

      // Auto-miss after 30 seconds if unanswered
      ringTimerRef.current = window.setTimeout(async () => {
        const cur = callStateRef.current;
        if (!cur || cur.callId !== callId || cur.status !== 'ringing_outgoing') return;

        appendCallLog('ring-timeout-missed', `Call ${callId} unanswered after 30s -> missed`);
        sendSignalToPeer({
          type: 'call-cancel',
          callId,
          fromUid: me.uid,
          toUid: target.uid,
        });
        setLastCallStatus('missed');
        void updateDoc(doc(db, 'calls', callId), {
          status: 'missed',
          updatedAt: serverTimestamp(),
        }).catch((err) => {
          appendCallLog('missed-doc-err', getFirebaseErrorCode(err), 'warn');
        });
        const missedPushRes = await callPushApi({ callId, event: 'call_missed' });
        if (!missedPushRes.ok || missedPushRes.skipped) {
          await saveClientFallbackMissedNotification(cur);
        }
        await logFinalCallHistory(cur, 'missed');
        socialRef.current.onNotify('No answer.');
        cleanupCallResources();
      }, RING_TIMEOUT_MS);
    },
    [
      acquireLocalMedia,
      appendCallLog,
      callPushApi,
      cleanupCallResources,
      logFinalCallHistory,
      pauseAllAppMedia,
      saveClientFallbackMissedNotification,
      sendSignalToPeer,
      startRingTone,
      unlockCallAudio,
    ]
  );

  // Start outgoing Group Call (up to 8 participants)
  const startGroupCall = useCallback(
    async (group: GroupConversation, mode: CallMode) => {
      const me = myIdentityRef.current;
      if (!me.uid) {
        socialRef.current.onNotify('Please sign in to start a group call.');
        return;
      }
      if (callStateRef.current) {
        socialRef.current.onNotify('You are already in a call.');
        return;
      }
      const participantUids = group.participantUids.slice(0, 8);
      const remotes = participantUids.filter(
        (u) => u !== me.uid && !socialRef.current.blockedUids.has(u)
      );
      if (remotes.length === 0) {
        socialRef.current.onNotify('Add friends to this group to start a call.');
        return;
      }

      unlockCallAudio();
      const mediaOk = await acquireLocalMedia(mode, group.name);
      if (!mediaOk) return;

      pauseAllAppMedia();

      const callId = makeCallId();
      const channel = callId;
      const callType = mode === 'video' ? 'video' : 'voice';

      setIsMinimized(false);
      setCameraOff(mode === 'audio');
      setMuted(false);

      const session: ActiveCallSessionState = {
        callId,
        channel,
        mode,
        status: 'ringing_outgoing',
        isGroup: true,
        groupId: group.id,
        groupName: group.name,
        callerUid: me.uid,
        callerName: me.displayName,
        callerAvatar: me.avatarUrl,
        participantUids,
        participantNames: { ...group.participantNames, [me.uid]: me.displayName },
        participantAvatars: { ...group.participantAvatars, [me.uid]: me.avatarUrl },
        ringingRemote: false,
      };
      callStateRef.current = session;
      setCallState(session);
      setLastCallId(callId);
      setLastCallStatus('ringing');

      try {
        await setDoc(doc(db, 'calls', callId), {
          callId,
          channel,
          type: callType,
          mode,
          isGroup: true,
          groupId: group.id,
          groupName: group.name.slice(0, 80),
          initiatorUid: me.uid,
          initiatorName: me.displayName.slice(0, 40) || 'Member',
          ...(me.avatarUrl ? { initiatorAvatar: me.avatarUrl.slice(0, 1000) } : {}),
          participantUids,
          status: 'ringing',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        appendCallLog('create-group-call', `Created group ${callType} call ${callId} (${remotes.length} remotes)`);
      } catch (err) {
        appendCallLog('create-group-error', getFirebaseErrorCode(err), 'error');
        socialRef.current.onNotify('Could not start group call.');
        cleanupCallResources();
        return;
      }

      startRingTone('outgoing');

      void callPushApi({
        callId,
        channel,
        type: callType,
        mode,
        targetUids: remotes,
        callerName: me.displayName,
        callerAvatar: me.avatarUrl,
        isGroup: true,
        groupId: group.id,
        groupName: group.name,
        immediate: true,
      });

      ringTimerRef.current = window.setTimeout(async () => {
        const cur = callStateRef.current;
        if (!cur || cur.callId !== callId || cur.status !== 'ringing_outgoing') return;
        appendCallLog('group-ring-timeout', `Group call ${callId} timed out at 30s -> missed`);
        remotes.forEach((remoteUid) => {
          sendSignalToPeer({
            type: 'call-cancel',
            callId,
            fromUid: me.uid,
            toUid: remoteUid,
          });
        });
        setLastCallStatus('missed');
        void updateDoc(doc(db, 'calls', callId), {
          status: 'missed',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        const missedRes = await callPushApi({ callId, event: 'call_missed' });
        if (!missedRes.ok || missedRes.skipped) {
          await saveClientFallbackMissedNotification(cur);
        }
        await logFinalCallHistory(cur, 'missed');
        socialRef.current.onNotify('No one answered.');
        cleanupCallResources();
      }, RING_TIMEOUT_MS);
    },
    [
      acquireLocalMedia,
      appendCallLog,
      callPushApi,
      cleanupCallResources,
      logFinalCallHistory,
      pauseAllAppMedia,
      saveClientFallbackMissedNotification,
      sendSignalToPeer,
      startRingTone,
      unlockCallAudio,
    ]
  );

  // Accept incoming call -> update Firestore & join same Agora channel
  const acceptIncomingCall = useCallback(
    async (overrideSession?: ActiveCallSessionState) => {
      const current = overrideSession || callStateRef.current;
      const me = myIdentityRef.current;
      if (!current || !me.uid || current.status !== 'ringing_incoming') return;

      unlockCallAudio();
      stopRingToneAndVibrate();
      pauseAllAppMedia();
      void closeIncomingCallNotificationInSw(current.callId);

      appendCallLog('accept-call', `Accepting call ${current.callId} (${current.mode})`);
      const mediaOk = await acquireLocalMedia(
        current.mode,
        current.isGroup ? current.groupName || 'Group Call' : current.callerName
      );
      if (!mediaOk) return;

      setCameraOff(current.mode === 'audio');
      setMuted(false);
      setLastCallId(current.callId);
      setLastCallStatus('accepted');

      const nextSession: ActiveCallSessionState = {
        ...current,
        channel: current.channel || current.callId,
        status: 'connecting',
        startedAtMs: Date.now(),
      };
      callStateRef.current = nextSession;
      setCallState(nextSession);

      try {
        await updateDoc(doc(db, 'calls', current.callId), {
          status: 'accepted',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        appendCallLog('accept-doc-err', getFirebaseErrorCode(err), 'warn');
      }

      void callPushApi({ callId: current.callId, event: 'call_ended' });
      await joinAgoraChannelForCall(nextSession);
    },
    [
      acquireLocalMedia,
      appendCallLog,
      callPushApi,
      joinAgoraChannelForCall,
      pauseAllAppMedia,
      stopRingToneAndVibrate,
      unlockCallAudio,
    ]
  );

  const declineIncomingCall = useCallback(
    async (reason: 'declined' | 'privacy_blocked' = 'declined') => {
      const current = callStateRef.current;
      const me = myIdentityRef.current;
      if (!current || !me.uid) return;

      appendCallLog('decline-call', `Declining call ${current.callId} (${reason})`);
      void closeIncomingCallNotificationInSw(current.callId);
      sendSignalToPeer({
        type: 'call-decline',
        callId: current.callId,
        fromUid: me.uid,
        toUid: current.callerUid,
        reason,
      });

      if (!current.isGroup) {
        setLastCallId(current.callId);
        setLastCallStatus('declined');
        void updateDoc(doc(db, 'calls', current.callId), {
          status: 'declined',
          updatedAt: serverTimestamp(),
        }).catch((err) => {
          appendCallLog('decline-doc-err', getFirebaseErrorCode(err), 'warn');
        });
        void callPushApi({ callId: current.callId, event: 'call_ended' });
      }
      cleanupCallResources();
    },
    [appendCallLog, callPushApi, cleanupCallResources, sendSignalToPeer]
  );

  const blockAndDeclineIncoming = useCallback(async () => {
    const current = callStateRef.current;
    const me = myIdentityRef.current;
    if (!current || !me.uid) return;
    try {
      await blockUser(me.uid, current.callerUid);
      socialRef.current.onNotify(`${current.callerName} blocked.`);
    } catch (err) {
      appendCallLog('block-err', getFirebaseErrorCode(err), 'warn');
      socialRef.current.onNotify('Could not block user.');
    }
    await declineIncomingCall('privacy_blocked');
  }, [appendCallLog, declineIncomingCall]);

  const endCurrentCall = useCallback(
    async (reason = 'hangup') => {
      const current = callStateRef.current;
      const me = myIdentityRef.current;
      if (!current || !me.uid) {
        cleanupCallResources();
        return;
      }

      appendCallLog('end-call', `Ending call ${current.callId} (${reason})`);
      void closeIncomingCallNotificationInSw(current.callId);
      const remotes = current.participantUids.filter((u) => u !== me.uid);

      if (current.status === 'ringing_outgoing') {
        remotes.forEach((toUid) => {
          sendSignalToPeer({
            type: 'call-cancel',
            callId: current.callId,
            fromUid: me.uid,
            toUid,
          });
        });
        setLastCallId(current.callId);
        setLastCallStatus('cancelled');
        void updateDoc(doc(db, 'calls', current.callId), {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        }).catch((err) => {
          appendCallLog('cancel-doc-err', getFirebaseErrorCode(err), 'warn');
        });
        const cancelledRes = await callPushApi({ callId: current.callId, event: 'call_cancelled' });
        if (!cancelledRes.ok || cancelledRes.skipped) {
          await saveClientFallbackMissedNotification(current);
        }
        await logFinalCallHistory(current, 'missed');
      } else {
        remotes.forEach((toUid) => {
          sendSignalToPeer({
            type: 'call-end',
            callId: current.callId,
            fromUid: me.uid,
            toUid,
            reason,
          });
        });
        const wasConnected = current.status === 'connected' || Boolean(current.startedAtMs);
        await logFinalCallHistory(current, wasConnected ? 'completed' : 'missed');
        if (!current.isGroup || remotes.length <= 1) {
          setLastCallId(current.callId);
          setLastCallStatus('ended');
          void updateDoc(doc(db, 'calls', current.callId), {
            status: 'ended',
            updatedAt: serverTimestamp(),
          }).catch((err) => {
            appendCallLog('end-doc-err', getFirebaseErrorCode(err), 'warn');
          });
          void callPushApi({ callId: current.callId, event: 'call_ended' });
        }
      }

      cleanupCallResources();
    },
    [
      appendCallLog,
      callPushApi,
      cleanupCallResources,
      logFinalCallHistory,
      saveClientFallbackMissedNotification,
      sendSignalToPeer,
    ]
  );

  const retryCurrentCall = useCallback(async () => {
    const current = callStateRef.current;
    if (!current) return;
    appendCallLog('retry-agora', `Retrying Agora join for ${current.callId}`);
    const nextSession: ActiveCallSessionState = {
      ...current,
      status: 'connecting',
      errorMessage: undefined,
    };
    callStateRef.current = nextSession;
    setCallState(nextSession);
    await joinAgoraChannelForCall(nextSession);
  }, [appendCallLog, joinAgoraChannelForCall]);

  const broadcastMediaState = useCallback(
    (nextMuted: boolean, nextCameraOff: boolean, nextMode?: CallMode) => {
      const current = callStateRef.current;
      const me = myIdentityRef.current;
      if (!current || !me.uid) return;
      current.participantUids
        .filter((u) => u !== me.uid)
        .forEach((toUid) => {
          sendSignalToPeer({
            type: 'call-state',
            callId: current.callId,
            fromUid: me.uid,
            toUid,
            muted: nextMuted,
            cameraOff: nextCameraOff,
            ...(nextMode ? { mode: nextMode } : {}),
          });
        });
    },
    [sendSignalToPeer]
  );

  const toggleMute = useCallback(() => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (localAudioTrackRef.current) {
      void localAudioTrackRef.current.setMuted(nextMuted).catch(() => {});
    }
    broadcastMediaState(nextMuted, cameraOff);
  }, [muted, cameraOff, broadcastMediaState]);

  const toggleSpeaker = useCallback(async () => {
    const next = !speakerOn;
    setSpeakerOn(next);
    remoteAudioTracksRef.current.forEach((track) => {
      try {
        track.setVolume(next ? 100 : 45);
      } catch {
        // Ignore
      }
    });
    const mediaEls = document.querySelectorAll<HTMLMediaElement>('[data-call-remote-media="true"]');
    for (const el of mediaEls) {
      el.volume = next ? 1 : 0.45;
      const sinkCapable = el as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
      if (typeof sinkCapable.setSinkId === 'function') {
        try {
          await sinkCapable.setSinkId(next ? 'default' : '');
        } catch {
          // Ignore devices without switchable audio sink
        }
      }
    }
  }, [speakerOn]);

  const toggleCamera = useCallback(async () => {
    const nextOff = !cameraOff;
    const client = agoraClientRef.current;

    if (localVideoTrackRef.current) {
      try {
        await localVideoTrackRef.current.setEnabled(!nextOff);
        setCameraOff(nextOff);
        if (!nextOff) {
          setCallState((prev) => (prev ? { ...prev, mode: 'video', audioOnlyFallback: false } : prev));
        }
        syncLocalMediaStreamState();
        broadcastMediaState(muted, nextOff, !nextOff ? 'video' : undefined);
      } catch {
        socialRef.current.onNotify('Could not toggle camera.');
      }
      return;
    }

    if (!nextOff && callStateRef.current) {
      try {
        const AgoraRTC = await loadAgoraRTC();
        const lowData = isLowDataModeActive();
        const camTrack = await AgoraRTC.createCameraVideoTrack({
          facingMode,
          encoderConfig: lowData ? '240p_1' : '720p_1',
        });
        localVideoTrackRef.current = camTrack;
        if (client && joinedChannelRef.current) {
          await client.publish([camTrack]);
        }
        setCameraOff(false);
        setCallState((prev) => (prev ? { ...prev, mode: 'video', audioOnlyFallback: false } : prev));
        syncLocalMediaStreamState();
        broadcastMediaState(muted, false, 'video');
      } catch {
        socialRef.current.onNotify('Could not turn on camera.');
      }
    }
  }, [broadcastMediaState, cameraOff, facingMode, muted, syncLocalMediaStreamState]);

  const flipCamera = useCallback(async () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    const client = agoraClientRef.current;
    const oldTrack = localVideoTrackRef.current;
    if (!oldTrack) return;

    try {
      if (client && joinedChannelRef.current) {
        await client.unpublish([oldTrack]).catch(() => {});
      }
      oldTrack.stop();
      oldTrack.close();
      localVideoTrackRef.current = null;

      const AgoraRTC = await loadAgoraRTC();
      const lowData = isLowDataModeActive();
      const newTrack = await AgoraRTC.createCameraVideoTrack({
        facingMode: nextFacing,
        encoderConfig: lowData ? '240p_1' : '720p_1',
      });
      localVideoTrackRef.current = newTrack;
      if (client && joinedChannelRef.current) {
        await client.publish([newTrack]);
      }
      setFacingMode(nextFacing);
      setCameraOff(false);
      syncLocalMediaStreamState();
    } catch {
      socialRef.current.onNotify('Front/back camera switch unavailable.');
    }
  }, [facingMode, syncLocalMediaStreamState]);

  const switchToAudioOnly = useCallback(() => {
    const client = agoraClientRef.current;
    const oldTrack = localVideoTrackRef.current;
    if (oldTrack) {
      if (client && joinedChannelRef.current) {
        void client.unpublish([oldTrack]).catch(() => {});
      }
      try {
        oldTrack.stop();
        oldTrack.close();
      } catch {
        // Ignore
      }
      localVideoTrackRef.current = null;
      syncLocalMediaStreamState();
    }
    setCameraOff(true);
    setWeakNetwork(false);
    setWeakNetworkDismissed(true);
    setCallState((prev) => (prev ? { ...prev, mode: 'audio', audioOnlyFallback: true } : prev));
    broadcastMediaState(muted, true, 'audio');
    socialRef.current.onNotify('Switched to audio-only call.');
  }, [broadcastMediaState, muted, syncLocalMediaStreamState]);

  const dismissWeakNetwork = useCallback(() => {
    setWeakNetwork(false);
    setWeakNetworkDismissed(true);
  }, []);

  const openOrAcceptCallFromNotification = useCallback(
    async (targetCallId: string, action: 'accept' | 'decline' | 'open') => {
      const me = myIdentityRef.current;
      if (!me.uid || !targetCallId) return;

      if (targetCallId.startsWith('test_call_')) {
        void closeIncomingCallNotificationInSw(targetCallId);
        socialRef.current.onNotify('Test incoming call alert verified! Push & notification actions work.');
        appendCallLog('test-notif-action', `Verified test notification action=${action}`);
        return;
      }

      if (action === 'decline') {
        void closeIncomingCallNotificationInSw(targetCallId);
        await updateDoc(doc(db, 'calls', targetCallId), {
          status: 'declined',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        cleanupCallResources();
        return;
      }

      const existing = callStateRef.current;
      if (existing && existing.callId === targetCallId) {
        if (action === 'accept' && existing.status === 'ringing_incoming') {
          void acceptIncomingCall();
        }
        return;
      }
      if (existing && existing.status !== 'ended') {
        return;
      }

      try {
        const callRef = doc(db, 'calls', targetCallId);
        let snap;
        try {
          snap = await getDocFromServer(callRef);
        } catch {
          snap = await getDoc(callRef);
        }
        if (!snap.exists()) {
          void closeIncomingCallNotificationInSw(targetCallId);
          socialRef.current.onNotify('This call has ended');
          return;
        }
        const data = snap.data() as Record<string, unknown>;
        const status = String(data.status || '');
        if (!RINGING_FIRESTORE_STATUSES.has(status)) {
          void closeIncomingCallNotificationInSw(targetCallId);
          socialRef.current.onNotify('This call has ended');
          return;
        }

        const participantUids = Array.isArray(data.participantUids)
          ? data.participantUids.map(String).filter(Boolean)
          : [];
        if (!participantUids.includes(me.uid)) {
          void closeIncomingCallNotificationInSw(targetCallId);
          socialRef.current.onNotify('This call has ended');
          return;
        }

        const callerUid = String(data.initiatorUid || data.callerUid || '');
        const callerName = String(data.initiatorName || data.callerName || 'Friend');
        const callerAvatar = String(data.initiatorAvatar || data.callerAvatar || '');
        const mode: CallMode =
          data.mode === 'video' || data.type === 'video' ? 'video' : 'audio';
        const isGroup = Boolean(data.isGroup);
        const groupId = typeof data.groupId === 'string' ? data.groupId : undefined;
        const groupName = typeof data.groupName === 'string' ? data.groupName : undefined;
        const channel = String(data.channel || targetCallId);

        const incomingSession: ActiveCallSessionState = {
          callId: targetCallId,
          channel,
          mode,
          status: 'ringing_incoming',
          isGroup,
          groupId,
          groupName,
          callerUid,
          callerName,
          callerAvatar,
          participantUids,
          participantNames: {
            [callerUid]: callerName,
            [me.uid]: me.displayName,
          },
          participantAvatars: {
            [callerUid]: callerAvatar,
            [me.uid]: me.avatarUrl,
          },
          ringingRemote: true,
        };

        pauseAllAppMedia();
        setIsMinimized(false);
        setLastCallId(targetCallId);
        setLastCallStatus(status);
        callStateRef.current = incomingSession;
        setCallState(incomingSession);
        appendCallLog('notif-open', `Opened call ${targetCallId} from notification (${action})`);

        if (action === 'accept') {
          await acceptIncomingCall(incomingSession);
        } else {
          if (callerUid) {
            sendSignalToPeer({
              type: 'call-ringing',
              callId: targetCallId,
              fromUid: me.uid,
              toUid: callerUid,
            });
          }
          startRingTone('incoming');
        }
      } catch (err) {
        appendCallLog('notif-open-err', getFirebaseErrorCode(err), 'error');
        socialRef.current.onNotify('This call has ended');
      }
    },
    [
      acceptIncomingCall,
      appendCallLog,
      cleanupCallResources,
      pauseAllAppMedia,
      sendSignalToPeer,
      startRingTone,
    ]
  );

  // Auto-open or accept incoming call when launched via ?call={callId}&action=accept|open|decline
  useEffect(() => {
    if (!authReady || !user || !pendingUrlCallRef.current) return;
    const pending = pendingUrlCallRef.current;
    pendingUrlCallRef.current = null;
    void openOrAcceptCallFromNotification(pending.callId, pending.action);
  }, [authReady, user, openOrAcceptCallFromNotification]);

  // Listen to Service Worker push notification Accept/Decline/Open messages
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (ev: MessageEvent) => {
      const d = ev.data as { type?: string; action?: string; callId?: string } | undefined;
      if (d?.type !== 'TEMPLE_CALL_ACTION') return;
      const callId = typeof d.callId === 'string' ? d.callId : '';
      if (
        d.action === 'accept' ||
        d.action === 'accept_call' ||
        d.action === 'answer' ||
        d.action === 'answer-call'
      ) {
        if (callId) {
          void openOrAcceptCallFromNotification(callId, 'accept');
        } else {
          void acceptIncomingCall();
        }
      } else if (d.action === 'open' && callId) {
        void openOrAcceptCallFromNotification(callId, 'open');
      } else if (d.action === 'decline' || d.action === 'decline_call' || d.action === 'decline-call') {
        if (callId) {
          void closeIncomingCallNotificationInSw(callId);
        }
        if (callStateRef.current && (!callId || callStateRef.current.callId === callId)) {
          void declineIncomingCall('declined');
        } else {
          stopRingToneAndVibrate();
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [acceptIncomingCall, declineIncomingCall, openOrAcceptCallFromNotification, stopRingToneAndVibrate]);

  // Stop ringing / close notification if FCM delivers foreground call_ended push
  useEffect(() => {
    if (!user) return;
    return subscribeForegroundFcmCallMessages((endedCallId) => {
      stopRingToneAndVibrate();
      void closeIncomingCallNotificationInSw(endedCallId);
      const cur = callStateRef.current;
      if (cur && cur.callId === endedCallId && cur.status === 'ringing_incoming') {
        cleanupCallResources();
      }
    });
  }, [user, cleanupCallResources, stopRingToneAndVibrate]);

  useEffect(() => {
    return () => {
      cleanupCallResources();
    };
  }, [cleanupCallResources]);

  const remoteStreams = useMemo(() => Object.values(remoteMediaMap), [remoteMediaMap]);

  const callDebugInfo = useMemo<CallDebugInfo>(
    () => ({
      uid: user?.uid || null,
      fcmTokenSaved,
      listenerActive,
      lastCallStatus,
      iceConnectionState: agoraConnectionState,
      lastListenerError,
      lastCallId,
      agoraChannel,
      agoraConnectionState,
      tokenExpiresAt,
      lastError,
      callLogs,
    }),
    [
      user?.uid,
      fcmTokenSaved,
      listenerActive,
      lastCallStatus,
      agoraConnectionState,
      lastListenerError,
      lastCallId,
      agoraChannel,
      tokenExpiresAt,
      lastError,
      callLogs,
    ]
  );

  const value = useMemo<CallContextValue>(
    () => ({
      callState,
      localStream,
      remoteStreams,
      isMinimized,
      isFullScreenCall,
      muted,
      speakerOn,
      cameraOff,
      facingMode,
      elapsedSec,
      isLowDataActive,
      weakNetwork,
      audioAutoplayBlocked,
      speakingUids,
      permissionModal,
      reportTarget,
      callDebugInfo,
      setReportTarget,
      setIsMinimized,
      startOneToOneCall,
      startGroupCall,
      acceptIncomingCall,
      declineIncomingCall,
      endCurrentCall,
      retryCurrentCall,
      blockAndDeclineIncoming,
      toggleMute,
      toggleSpeaker,
      toggleCamera,
      flipCamera,
      switchToAudioOnly,
      dismissWeakNetwork,
      resumeCallAudio,
      syncSocialSnapshot,
      handleRootRingingSnapshot,
      setRootCallListenerStatus,
      clearCallLogs,
      unlockCallAudio,
      sendTestCallPush,
    }),
    [
      callState,
      localStream,
      remoteStreams,
      isMinimized,
      isFullScreenCall,
      muted,
      speakerOn,
      cameraOff,
      facingMode,
      elapsedSec,
      isLowDataActive,
      weakNetwork,
      audioAutoplayBlocked,
      speakingUids,
      permissionModal,
      reportTarget,
      callDebugInfo,
      startOneToOneCall,
      startGroupCall,
      acceptIncomingCall,
      declineIncomingCall,
      endCurrentCall,
      retryCurrentCall,
      blockAndDeclineIncoming,
      toggleMute,
      toggleSpeaker,
      toggleCamera,
      flipCamera,
      switchToAudioOnly,
      dismissWeakNetwork,
      resumeCallAudio,
      syncSocialSnapshot,
      handleRootRingingSnapshot,
      setRootCallListenerStatus,
      clearCallLogs,
      unlockCallAudio,
      sendTestCallPush,
    ]
  );

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>;
}

export function useCall(): CallContextValue {
  const ctx = useContext(CallContext);
  if (!ctx) {
    throw new Error('useCall must be used inside a CallProvider');
  }
  return ctx;
}
