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
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type DocumentData,
  type QuerySnapshot,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from './AuthContext';
import { useMusicPlayer } from './MusicPlayerContext';
import { resolveApiUrl, resolveWsUrl } from '../services/cloudinary';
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
import {
  getClientConfiguredIceServers,
  mergeIceServers,
  resolveClientIceServers,
} from '../utils/iceServers';
import type {
  CallHistoryLog,
  CallMode,
  CallPrivacySetting,
  CallSessionStatus,
  ClientWsEvent,
  GroupConversation,
  ServerWsEvent,
} from '../types/cinema';

const RING_TIMEOUT_MS = 45_000;
const CONNECT_TIMEOUT_MS = 15_000;
const LOW_DATA_VIDEO_MAX_BPS = 150_000;
const PERMISSION_SEEN_KEY = 'temple_call_permission_prompt_seen_v1';

export interface ActiveCallSessionState {
  callId: string;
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

export interface CallDebugInfo {
  uid: string | null;
  fcmTokenSaved: boolean;
  listenerActive: boolean;
  lastCallStatus: string;
  iceConnectionState: RTCIceConnectionState | 'idle';
  lastListenerError: string | null;
  lastCallId: string | null;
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
  syncSocialSnapshot: (snapshot: SocialContextSnapshot) => void;
  handleRootRingingSnapshot: (snap: QuerySnapshot<DocumentData>) => void;
  setRootCallListenerStatus: (active: boolean, errorCode: string | null) => void;
}

const CallContext = createContext<CallContextValue | null>(null);

function makeCallId(): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `call_${Date.now()}_${rand}`;
}

function getSdpFingerprint(sdp?: string): string {
  if (!sdp) return '';
  const ufragMatch = sdp.match(/a=ice-ufrag:([^\r\n]+)/);
  const ufrag = ufragMatch ? ufragMatch[1].trim() : '';
  return `${sdp.length}:${ufrag}:${sdp.slice(0, 48)}:${sdp.slice(-32)}`;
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

function mapSignalTypeToKind(type: string): string {
  switch (type) {
    case 'call-offer':
      return 'offer';
    case 'call-answer':
      return 'answer';
    case 'ice-candidate':
      return 'ice';
    case 'call-ringing':
      return 'ringing';
    case 'call-decline':
      return 'decline';
    case 'call-cancel':
      return 'cancel';
    case 'call-end':
      return 'end';
    case 'call-busy':
      return 'busy';
    case 'call-state':
      return 'state';
    default:
      return type;
  }
}

function parseFirestoreSignalDoc(
  fallbackCallId: string,
  fallbackToUid: string,
  raw: Record<string, unknown>
): Record<string, unknown> | null {
  let parsedJson: Record<string, unknown> = {};
  if (typeof raw.payloadJson === 'string' && raw.payloadJson.trim()) {
    try {
      const obj = JSON.parse(raw.payloadJson) as unknown;
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsedJson = obj as Record<string, unknown>;
      }
    } catch {
      parsedJson = {};
    }
  }
  const kind = String(raw.kind || '');
  const kindToType: Record<string, string> = {
    offer: 'call-offer',
    answer: 'call-answer',
    ice: 'ice-candidate',
    ringing: 'call-ringing',
    decline: 'call-decline',
    cancel: 'call-cancel',
    end: 'call-end',
    busy: 'call-busy',
    state: 'call-state',
  };
  const resolvedType = String(parsedJson.type || raw.type || kindToType[kind] || '');
  if (!resolvedType) return null;
  return {
    ...raw,
    ...parsedJson,
    type: resolvedType,
    callId: String(parsedJson.callId || raw.callId || fallbackCallId),
    fromUid: typeof (parsedJson.fromUid || raw.fromUid) === 'string' ? String(parsedJson.fromUid || raw.fromUid) : undefined,
    toUid: typeof (parsedJson.toUid || raw.toUid) === 'string' ? String(parsedJson.toUid || raw.toUid) : fallbackToUid,
  };
}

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
  const [permissionModal, setPermissionModal] = useState<PermissionPromptState | null>(null);
  const [reportTarget, setReportTarget] = useState<{ uid: string; name: string; callId: string } | null>(null);
  const [fcmTokenSaved, setFcmTokenSaved] = useState<boolean>(() => getFcmTokenSavedStatus());
  const [listenerActive, setListenerActive] = useState<boolean>(false);
  const [lastCallStatus, setLastCallStatus] = useState<string>('none');
  const [iceConnectionState, setIceConnectionState] = useState<RTCIceConnectionState | 'idle'>('idle');
  const [lastListenerError, setLastListenerError] = useState<string | null>(null);
  const [lastCallId, setLastCallId] = useState<string | null>(null);

  const callStateRef = useRef<ActiveCallSessionState | null>(null);
  callStateRef.current = callState;

  const localStreamRef = useRef<MediaStream | null>(null);
  localStreamRef.current = localStream;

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

  const wsRef = useRef<WebSocket | null>(null);
  const wsReconnectTimerRef = useRef<number | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const pendingOfferSdpRef = useRef<Map<string, RTCSessionDescriptionInit>>(new Map());
  const iceRestartCountRef = useRef<Map<string, number>>(new Map());
  const iceServersRef = useRef<RTCIceServer[]>(getClientConfiguredIceServers());
  const ringTimerRef = useRef<number | null>(null);
  const connectWatchdogRef = useRef<number | null>(null);
  const relayRetryUsedRef = useRef<boolean>(false);
  const loggedCandidateTypesRef = useRef<Set<string>>(new Set());
  const triggerRelayRetryOrFailRef = useRef<(callId: string) => Promise<void>>(async () => {});
  const startConnectWatchdogRef = useRef<(callId: string) => void>(() => {});
  const toneIntervalRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const ringAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioUnlockedRef = useRef<boolean>(false);
  const processedSignalsRef = useRef<Set<string>>(new Set());
  const loggedCallIdsRef = useRef<Set<string>>(new Set());
  const endedRemotesRef = useRef<Set<string>>(new Set());
  const pushedHistoryGuardRef = useRef<boolean>(false);
  const pendingUrlCallRef = useRef<{ callId: string; action: 'accept' | 'open' } | null>(null);
  const urlCallCheckedRef = useRef<boolean>(false);

  if (!urlCallCheckedRef.current && typeof window !== 'undefined') {
    urlCallCheckedRef.current = true;
    try {
      const url = new URL(window.location.href);
      const urlCallId = (url.searchParams.get('call') || '').trim();
      const urlAction = (url.searchParams.get('action') || '').trim().toLowerCase();
      if (urlCallId) {
        pendingUrlCallRef.current = {
          callId: urlCallId,
          action: urlAction === 'accept' ? 'accept' : 'open',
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

  // Prime/unlock local /ringtone.wav & AudioContext on first user interaction so autoplay is never blocked
  useEffect(() => {
    if (typeof window === 'undefined' || audioUnlockedRef.current) return;
    const audio = new Audio('/ringtone.wav');
    audio.loop = true;
    audio.preload = 'auto';
    ringAudioRef.current = audio;

    const unlock = () => {
      if (audioUnlockedRef.current) return;
      audioUnlockedRef.current = true;
      try {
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
        // Ignore browser autoplay unlock restriction
      }
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      window.removeEventListener('touchstart', unlock, true);
    };

    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    window.addEventListener('touchstart', unlock, true);
    return () => {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      window.removeEventListener('touchstart', unlock, true);
    };
  }, []);

  const syncSocialSnapshot = useCallback((snapshot: SocialContextSnapshot) => {
    socialRef.current = snapshot;
  }, []);

  const setRootCallListenerStatus = useCallback((active: boolean, errorCode: string | null) => {
    setListenerActive(active);
    setLastListenerError(errorCode);
  }, []);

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
    if (audioCtxRef.current) {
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

  const fetchIceServers = useCallback(async () => {
    const clientServers = await resolveClientIceServers().catch(() =>
      getClientConfiguredIceServers()
    );
    iceServersRef.current = clientServers;
    try {
      const token = await getIdToken();
      if (!token) return clientServers;
      const res = await fetch(resolveApiUrl('/api/ice-servers'), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return clientServers;
      const data = (await res.json()) as { iceServers?: RTCIceServer[] };
      if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        const combined = mergeIceServers(clientServers, data.iceServers);
        iceServersRef.current = combined;
        console.info(`[WebRTC] ICE servers loaded (count=${combined.length})`);
        return combined;
      }
    } catch {
      // Fallback to client-configured STUN + TURN env servers
    }
    return clientServers;
  }, [getIdToken]);

  const notifyCallPushEndpoint = useCallback(
    async (payload: Record<string, unknown>) => {
      try {
        const token = await getIdToken();
        if (!token) return;
        const res = await fetch(resolveApiUrl('/api/notify-call'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
          keepalive: true,
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { code?: string };
          console.warn(
            '[Calls] /api/notify-call returned error:',
            errBody.code || `http-${res.status}`,
            errBody
          );
        }
      } catch (err) {
        console.warn('[Calls] /api/notify-call request failed:', getFirebaseErrorCode(err), err);
      }
    },
    [getIdToken]
  );

  const sendWsSignal = useCallback((payload: ClientWsEvent) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const writeFirestoreSignal = useCallback(
    async (
      callId: string,
      toUid: string,
      type: string,
      extra: Record<string, unknown> = {}
    ) => {
      if (!user) return;
      const sigId = `sig_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const currentParticipants = callStateRef.current?.participantUids;
      const extraParticipants = Array.isArray(extra.participantUids)
        ? extra.participantUids.map(String).filter(Boolean)
        : [];
      const participantUids =
        currentParticipants && currentParticipants.length >= 2
          ? currentParticipants.slice(0, 8)
          : extraParticipants.length >= 2
            ? extraParticipants.slice(0, 8)
            : [user.uid, toUid].filter(Boolean);
      const kind = mapSignalTypeToKind(type);
      const payloadJson = JSON.stringify({
        type,
        callId,
        fromUid: user.uid,
        toUid,
        ...extra,
      }).slice(0, 65000);
      try {
        await setDoc(doc(db, 'calls', callId, 'signals', sigId), {
          signalId: sigId,
          callId,
          fromUid: user.uid,
          toUid,
          participantUids,
          kind,
          payloadJson,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('[Calls] Signal write failed:', getFirebaseErrorCode(err), err);
      }
    },
    [user]
  );

  const sendSignalToPeer = useCallback(
    (
      event:
        | Extract<
            ClientWsEvent,
            {
              type:
                | 'call-offer'
                | 'call-answer'
                | 'ice-candidate'
                | 'call-ringing'
                | 'call-decline'
                | 'call-cancel'
                | 'call-end'
                | 'call-state';
            }
          >
    ) => {
      sendWsSignal(event);

      const extra: Record<string, unknown> = {};
      if (event.type === 'call-offer') {
        extra.sdp = event.sdp;
        extra.mode = event.mode;
        extra.isGroup = event.isGroup;
        if (event.groupId) extra.groupId = event.groupId;
        if (event.groupName) extra.groupName = event.groupName;
        extra.participantUids = event.participantUids;
        extra.fromName = event.fromName;
        extra.fromAvatar = event.fromAvatar;
      } else if (event.type === 'call-answer') {
        extra.sdp = event.sdp;
      } else if (event.type === 'ice-candidate') {
        extra.candidate = event.candidate;
      } else if (event.type === 'call-decline' && event.reason) {
        extra.reason = event.reason;
      } else if (event.type === 'call-end' && event.reason) {
        extra.reason = event.reason;
      } else if (event.type === 'call-state') {
        extra.muted = event.muted;
        extra.cameraOff = event.cameraOff;
      }
      void writeFirestoreSignal(event.callId, event.toUid, event.type, extra);
    },
    [sendWsSignal, writeFirestoreSignal]
  );

  const logFinalCallHistory = useCallback(
    async (
      session: ActiveCallSessionState,
      outcome: CallHistoryLog['status']
    ) => {
      const me = myIdentityRef.current;
      if (!me.uid) return;
      // Caller records call log in chat so threads don't get duplicated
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

  const logSelectedCandidateType = useCallback(
    async (callId: string, remoteUid: string, pc: RTCPeerConnection) => {
      const logKey = `${callId}:${remoteUid}`;
      if (loggedCandidateTypesRef.current.has(logKey)) return;
      try {
        const stats = await pc.getStats();
        let selectedPairId: string | null = null;
        let localCandidateId: string | null = null;

        stats.forEach((report) => {
          if (report.type === 'transport' && typeof (report as { selectedCandidatePairId?: string }).selectedCandidatePairId === 'string') {
            selectedPairId = (report as { selectedCandidatePairId?: string }).selectedCandidatePairId || null;
          }
        });

        stats.forEach((report) => {
          if (report.type === 'candidate-pair') {
            const pair = report as { id: string; state?: string; nominated?: boolean; localCandidateId?: string };
            if (
              (selectedPairId && pair.id === selectedPairId) ||
              (!selectedPairId && pair.state === 'succeeded' && pair.nominated)
            ) {
              localCandidateId = pair.localCandidateId || null;
            }
          }
        });

        if (localCandidateId) {
          const localReport = stats.get(localCandidateId) as { candidateType?: string } | undefined;
          const cType = localReport?.candidateType || 'unknown';
          const normalized =
            cType === 'relay'
              ? 'relay (TURN)'
              : cType === 'srflx' || cType === 'prflx'
                ? 'srflx (STUN)'
                : cType;
          loggedCandidateTypesRef.current.add(logKey);
          console.info(`[WebRTC] Call connected using candidate type: ${normalized}`);
        }
      } catch {
        // Ignore stats errors
      }
    },
    []
  );

  const cleanupCallResources = useCallback(() => {
    const closingCallId = callStateRef.current?.callId;
    if (closingCallId) {
      void closeIncomingCallNotificationInSw(closingCallId);
    }
    if (ringTimerRef.current !== null) {
      window.clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    clearConnectWatchdog();
    relayRetryUsedRef.current = false;
    loggedCandidateTypesRef.current.clear();
    stopRingToneAndVibrate();

    peersRef.current.forEach((pc) => {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.oniceconnectionstatechange = null;
        pc.close();
      } catch {
        // Ignore close error
      }
    });
    peersRef.current.clear();
    pendingIceRef.current.clear();
    pendingOfferSdpRef.current.clear();
    iceRestartCountRef.current.clear();
    endedRemotesRef.current.clear();

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore track stop error
        }
      });
    }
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
    setIceConnectionState('idle');
    setCallState(null);
  }, [clearConnectWatchdog, stopRingToneAndVibrate]);

  const applyVideoBitrateCap = useCallback(async (pc: RTCPeerConnection, lowData: boolean) => {
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind !== 'video') continue;
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = lowData ? LOW_DATA_VIDEO_MAX_BPS : 1_200_000;
        await sender.setParameters(params);
      } catch {
        // Not all browsers allow modifying encoding maxBitrate
      }
    }
  }, []);

  const createPeerConnection = useCallback(
    (
      callId: string,
      remoteUid: string,
      remoteName: string,
      remoteAvatar: string,
      iceTransportPolicy: RTCIceTransportPolicy = 'all'
    ): RTCPeerConnection => {
      const existing = peersRef.current.get(remoteUid);
      if (existing && existing.connectionState !== 'closed') {
        return existing;
      }

      const pc = new RTCPeerConnection({
        iceServers: iceServersRef.current,
        iceTransportPolicy,
      });
      peersRef.current.set(remoteUid, pc);
      setIceConnectionState(pc.iceConnectionState);

      setRemoteMediaMap((prev) => ({
        ...prev,
        [remoteUid]: prev[remoteUid] || {
          uid: remoteUid,
          name: remoteName || 'Member',
          avatar: remoteAvatar || '',
          stream: null,
          muted: false,
          cameraOff: false,
        },
      }));

      const stream = localStreamRef.current;
      if (stream) {
        stream.getTracks().forEach((track) => {
          pc.addTrack(track, stream);
        });
        void applyVideoBitrateCap(pc, isLowDataModeActive());
      }

      pc.onicecandidate = (ev) => {
        const myUid = myIdentityRef.current.uid;
        if (!ev.candidate || !myUid) return;
        const candJson = ev.candidate.toJSON();
        sendSignalToPeer({
          type: 'ice-candidate',
          callId,
          fromUid: myUid,
          toUid: remoteUid,
          candidate: candJson,
        });

        const candId = `ice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const participantUids =
          callStateRef.current?.participantUids && callStateRef.current.participantUids.length >= 2
            ? callStateRef.current.participantUids.slice(0, 8)
            : [myUid, remoteUid];
        const safeCand: Record<string, unknown> = {};
        if (typeof candJson.candidate === 'string') safeCand.candidate = candJson.candidate.slice(0, 4000);
        if (candJson.sdpMid !== undefined) safeCand.sdpMid = candJson.sdpMid === null ? null : String(candJson.sdpMid).slice(0, 64);
        if (candJson.sdpMLineIndex !== undefined) safeCand.sdpMLineIndex = candJson.sdpMLineIndex;
        if (candJson.usernameFragment !== undefined) {
          safeCand.usernameFragment =
            candJson.usernameFragment === null ? null : String(candJson.usernameFragment).slice(0, 256);
        }
        void setDoc(doc(db, 'calls', callId, 'iceCandidates', candId), {
          candidateId: candId,
          callId,
          fromUid: myUid,
          toUid: remoteUid,
          participantUids,
          candidate: safeCand,
          createdAt: serverTimestamp(),
        }).catch((err) => {
          console.warn('[Calls] ICE candidate Firestore write failed:', getFirebaseErrorCode(err));
        });
      };

      pc.ontrack = (ev) => {
        setRemoteMediaMap((prev) => {
          const cur = prev[remoteUid] || {
            uid: remoteUid,
            name: remoteName || 'Member',
            avatar: remoteAvatar || '',
            stream: null,
            muted: false,
            cameraOff: false,
          };
          const existingTracks = (cur.stream ? cur.stream.getTracks() : []).filter(
            (t) => t.id !== ev.track.id && t.readyState !== 'ended'
          );
          const mergedStream = new MediaStream([...existingTracks, ev.track]);
          return {
            ...prev,
            [remoteUid]: {
              ...cur,
              stream: mergedStream,
            },
          };
        });
      };

      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState;
        setIceConnectionState(st);
        if (st === 'connected' || st === 'completed') {
          clearConnectWatchdog();
          iceRestartCountRef.current.set(remoteUid, 0);
          stopRingToneAndVibrate();
          void logSelectedCandidateType(callId, remoteUid, pc);
          setLastCallStatus('connected');
          setCallState((prev) => {
            if (!prev || prev.callId !== callId) return prev;
            if (prev.status === 'connected') return prev;
            return {
              ...prev,
              status: 'connected',
              errorMessage: undefined,
              startedAtMs: prev.startedAtMs || Date.now(),
            };
          });
        } else if (st === 'failed') {
          const cur = callStateRef.current;
          if (!cur || cur.callId !== callId) return;
          if (cur.status !== 'connected') {
            void triggerRelayRetryOrFailRef.current(callId);
            return;
          }
          const attempts = iceRestartCountRef.current.get(remoteUid) || 0;
          if (attempts < 2) {
            iceRestartCountRef.current.set(remoteUid, attempts + 1);
            try {
              pc.restartIce();
              const myUid = myIdentityRef.current.uid;
              if (myUid && (cur.callerUid === myUid || myUid < remoteUid)) {
                void pc
                  .createOffer({ iceRestart: true })
                  .then((offer) => pc.setLocalDescription(offer).then(() => offer))
                  .then((offer) => {
                    if (!callStateRef.current) return;
                    sendSignalToPeer({
                      type: 'call-offer',
                      callId,
                      fromUid: myUid,
                      fromName: myIdentityRef.current.displayName,
                      fromAvatar: myIdentityRef.current.avatarUrl,
                      toUid: remoteUid,
                      mode: callStateRef.current.mode,
                      isGroup: callStateRef.current.isGroup,
                      groupId: callStateRef.current.groupId,
                      groupName: callStateRef.current.groupName,
                      participantUids: callStateRef.current.participantUids,
                      sdp: offer,
                    });
                  })
                  .catch(() => {});
              }
            } catch {
              // Ignore restart error
            }
          } else if (!cur.isGroup) {
            socialRef.current.onNotify('Call connection dropped.');
            void logFinalCallHistory(cur, 'completed');
            cleanupCallResources();
          }
        }
      };

      return pc;
    },
    [
      applyVideoBitrateCap,
      cleanupCallResources,
      clearConnectWatchdog,
      logFinalCallHistory,
      logSelectedCandidateType,
      sendSignalToPeer,
      stopRingToneAndVibrate,
    ]
  );

  const startConnectWatchdog = useCallback(
    (callId: string) => {
      clearConnectWatchdog();
      connectWatchdogRef.current = window.setTimeout(() => {
        const cur = callStateRef.current;
        if (!cur || cur.callId !== callId) return;
        if (cur.status === 'connected' || cur.status === 'ended' || cur.status === 'failed') {
          return;
        }
        void triggerRelayRetryOrFailRef.current(callId);
      }, CONNECT_TIMEOUT_MS);
    },
    [clearConnectWatchdog]
  );
  startConnectWatchdogRef.current = startConnectWatchdog;

  const triggerRelayRetryOrFail = useCallback(
    async (callId: string) => {
      const current = callStateRef.current;
      const me = myIdentityRef.current;
      if (!current || current.callId !== callId || !me.uid) return;
      if (current.status === 'connected' || current.status === 'ended' || current.status === 'failed') {
        return;
      }

      clearConnectWatchdog();

      if (relayRetryUsedRef.current) {
        console.warn('[WebRTC] Relay TURN retry failed after 15s');
        stopRingToneAndVibrate();
        peersRef.current.forEach((pc) => {
          try {
            pc.onicecandidate = null;
            pc.ontrack = null;
            pc.oniceconnectionstatechange = null;
            pc.close();
          } catch {
            // Ignore
          }
        });
        peersRef.current.clear();
        pendingIceRef.current.clear();
        iceRestartCountRef.current.clear();
        setCallState((prev) =>
          prev && prev.callId === callId
            ? {
                ...prev,
                status: 'failed',
                errorMessage: "Couldn't connect. Check your network",
              }
            : prev
        );
        return;
      }

      relayRetryUsedRef.current = true;
      console.info('[WebRTC] Connection timed out; retrying once with iceTransportPolicy: "relay"');

      peersRef.current.forEach((pc) => {
        try {
          pc.onicecandidate = null;
          pc.ontrack = null;
          pc.oniceconnectionstatechange = null;
          pc.close();
        } catch {
          // Ignore
        }
      });
      peersRef.current.clear();
      pendingIceRef.current.clear();
      iceRestartCountRef.current.clear();

      setCallState((prev) =>
        prev && prev.callId === callId
          ? { ...prev, status: 'reconnecting', errorMessage: undefined }
          : prev
      );

      await fetchIceServers();

      const remotes = current.participantUids.filter((u) => u !== me.uid);
      for (const remoteUid of remotes) {
        const pc = createPeerConnection(
          callId,
          remoteUid,
          current.participantNames[remoteUid] || 'Member',
          current.participantAvatars[remoteUid] || '',
          'relay'
        );
        if (current.callerUid === me.uid || (!current.callerUid && me.uid < remoteUid)) {
          try {
            const offer = await pc.createOffer({ iceRestart: true });
            await pc.setLocalDescription(offer);
            sendSignalToPeer({
              type: 'call-offer',
              callId,
              fromUid: me.uid,
              fromName: me.displayName,
              fromAvatar: me.avatarUrl,
              toUid: remoteUid,
              mode: current.mode,
              isGroup: current.isGroup,
              groupId: current.groupId,
              groupName: current.groupName,
              participantUids: current.participantUids,
              sdp: offer,
            });
          } catch {
            // Ignore offer retry error
          }
        }
      }

      startConnectWatchdogRef.current(callId);
    },
    [
      clearConnectWatchdog,
      createPeerConnection,
      fetchIceServers,
      sendSignalToPeer,
      stopRingToneAndVibrate,
    ]
  );
  triggerRelayRetryOrFailRef.current = triggerRelayRetryOrFail;

  const flushBufferedIce = useCallback(async (remoteUid: string, pc: RTCPeerConnection) => {
    const queue = pendingIceRef.current.get(remoteUid);
    if (!queue || queue.length === 0) return;
    pendingIceRef.current.delete(remoteUid);
    for (const c of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore stale ICE candidate
      }
    }
  }, []);

  const acquireLocalMedia = useCallback(
    async (mode: CallMode, targetLabel: string): Promise<MediaStream | null> => {
      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        socialRef.current.onNotify('Camera and microphone require a secure HTTPS connection.');
        return null;
      }
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        socialRef.current.onNotify('Audio/video calling is not supported on this browser.');
        return null;
      }

      const lowData = isLowDataModeActive();
      const videoConstraint: boolean | MediaTrackConstraints =
        mode === 'video'
          ? lowData
            ? {
                facingMode: 'user',
                width: { ideal: 426 },
                height: { ideal: 240 },
                frameRate: { ideal: 15, max: 15 },
              }
            : {
                facingMode: 'user',
                width: { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30 },
              }
          : false;

      const tryGetMedia = async (): Promise<MediaStream | null> => {
        try {
          return await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: videoConstraint,
          });
        } catch (err) {
          const name = err instanceof Error ? err.name : '';
          if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
            socialRef.current.onNotify(
              mode === 'video'
                ? 'Camera & microphone permission denied. Allow access in your browser site settings to join the video call.'
                : 'Microphone permission denied. Allow microphone access in your browser settings.'
            );
            return new Promise<MediaStream | null>((resolve) => {
              setPermissionModal({
                mode,
                denied: true,
                targetLabel,
                onContinue: () => {},
                onRetry: () => {
                  setPermissionModal(null);
                  void tryGetMedia().then(resolve);
                },
                onDismiss: () => {
                  setPermissionModal(null);
                  resolve(null);
                },
              });
            });
          }
          if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
            socialRef.current.onNotify(
              mode === 'video'
                ? 'No camera or microphone found on this device.'
                : 'No microphone found on this device.'
            );
            return null;
          }
          if (name === 'NotReadableError' || name === 'TrackStartError') {
            socialRef.current.onNotify(
              'Camera or microphone is already being used by another app. Close it and try again.'
            );
            return null;
          }
          socialRef.current.onNotify(
            mode === 'video'
              ? 'Could not access your camera or microphone. Please check device permissions.'
              : 'Could not access your microphone. Please check device permissions.'
          );
          return null;
        }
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
        if (!allowedToAsk) return null;
      }

      return tryGetMedia();
    },
    []
  );

  // Incoming signaling processor (shared between WebSocket and Firestore signals)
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
        sdp?: RTCSessionDescriptionInit;
        candidate?: RTCIceCandidateInit;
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

      if (ev.type === 'call-offer') {
        const fromUid = ev.fromUid || '';
        if (!fromUid || fromUid === myUid) return;

        // Check caller block & privacy rules
        if (socialRef.current.blockedUids.has(fromUid)) {
          sendSignalToPeer({
            type: 'call-decline',
            callId: ev.callId,
            fromUid: myUid,
            toUid: fromUid,
            reason: 'privacy_blocked',
          });
          return;
        }
        const privacy = socialRef.current.myWhoCanCallMe;
        if (privacy === 'nobody' || (privacy === 'friends' && !socialRef.current.acceptedFriendUids.has(fromUid))) {
          sendSignalToPeer({
            type: 'call-decline',
            callId: ev.callId,
            fromUid: myUid,
            toUid: fromUid,
            reason: 'privacy_blocked',
          });
          return;
        }

        const current = callStateRef.current;

        // Already in the same call -> handle mesh offer, re-offer, or relay retry offer
        if (
          current &&
          current.callId === ev.callId &&
          (current.status === 'connected' ||
            current.status === 'connecting' ||
            current.status === 'reconnecting' ||
            current.status === 'failed')
        ) {
          if (ev.sdp) {
            const pc = createPeerConnection(
              ev.callId,
              fromUid,
              current.participantNames[fromUid] || ev.fromName || 'Member',
              current.participantAvatars[fromUid] || ev.fromAvatar || '',
              relayRetryUsedRef.current ? 'relay' : 'all'
            );
            if (pc.signalingState !== 'stable') {
              await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
            }
            await pc.setRemoteDescription(new RTCSessionDescription(ev.sdp)).catch(() => {});
            await flushBufferedIce(fromUid, pc);
            if (ev.sdp.type === 'offer') {
              const ans = await pc.createAnswer();
              await pc.setLocalDescription(ans);
              sendSignalToPeer({
                type: 'call-answer',
                callId: ev.callId,
                fromUid: myUid,
                toUid: fromUid,
                sdp: ans,
              });
            }
          }
          return;
        }

        // Different call already active -> busy
        if (current && current.status !== 'ended') {
          return;
        }

        if (ev.sdp) {
          pendingOfferSdpRef.current.set(fromUid, ev.sdp);
        }

        const participantUids = Array.isArray(ev.participantUids) && ev.participantUids.length > 0
          ? ev.participantUids.slice(0, 8)
          : [fromUid, myUid];

        const participantNames: Record<string, string> = {
          [fromUid]: ev.fromName || 'Friend',
          [myUid]: myIdentityRef.current.displayName,
        };
        const participantAvatars: Record<string, string> = {
          [fromUid]: ev.fromAvatar || '',
          [myUid]: myIdentityRef.current.avatarUrl,
        };

        pauseAllAppMedia();
        setIsMinimized(false);
        setCallState({
          callId: ev.callId,
          mode: ev.mode === 'video' ? 'video' : 'audio',
          status: 'ringing_incoming',
          isGroup: Boolean(ev.isGroup),
          groupId: ev.groupId,
          groupName: ev.groupName,
          callerUid: fromUid,
          callerName: ev.fromName || 'Friend',
          callerAvatar: ev.fromAvatar || '',
          participantUids,
          participantNames,
          participantAvatars,
          ringingRemote: true,
        });

        sendSignalToPeer({
          type: 'call-ringing',
          callId: ev.callId,
          fromUid: myUid,
          toUid: fromUid,
        });
        startRingTone('incoming');
        if (socialRef.current.callAlertsEnabled !== false) {
          void showBrowserIncomingCallNotification({
            callId: ev.callId,
            callerName: ev.fromName || 'Friend',
            callerAvatar: ev.fromAvatar || '',
            mode: ev.mode === 'video' ? 'video' : 'audio',
            isGroup: Boolean(ev.isGroup),
            groupName: ev.groupName,
            onFocusCall: () => setIsMinimized(false),
          });
        }
        return;
      }

      const current = callStateRef.current;
      if (!current || current.callId !== ev.callId) return;

      if (ev.type === 'call-ringing') {
        setCallState((prev) =>
          prev && prev.callId === ev.callId ? { ...prev, ringingRemote: true } : prev
        );
        return;
      }

      if (ev.type === 'call-answer' && ev.fromUid && ev.sdp) {
        if (ringTimerRef.current !== null) {
          window.clearTimeout(ringTimerRef.current);
          ringTimerRef.current = null;
        }
        stopRingToneAndVibrate();
        const pc = peersRef.current.get(ev.fromUid);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(ev.sdp)).catch(() => {});
          await flushBufferedIce(ev.fromUid, pc);
        }
        setCallState((prev) =>
          prev && prev.callId === ev.callId
            ? {
                ...prev,
                status:
                  prev.status === 'connected'
                    ? 'connected'
                    : prev.status === 'reconnecting'
                      ? 'reconnecting'
                      : 'connecting',
                startedAtMs: prev.startedAtMs || Date.now(),
              }
            : prev
        );
        startConnectWatchdog(ev.callId);
        return;
      }

      if (ev.type === 'ice-candidate' && ev.fromUid && ev.candidate) {
        const pc = peersRef.current.get(ev.fromUid);
        if (pc && pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(ev.candidate)).catch(() => {});
        } else {
          const list = pendingIceRef.current.get(ev.fromUid) || [];
          list.push(ev.candidate);
          pendingIceRef.current.set(ev.fromUid, list);
        }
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

      if (ev.type === 'call-end') {
        if (!current.isGroup) {
          const wasConnected = current.status === 'connected' || Boolean(current.startedAtMs);
          await logFinalCallHistory(current, wasConnected ? 'completed' : 'missed');
          cleanupCallResources();
        } else if (ev.fromUid) {
          const pc = peersRef.current.get(ev.fromUid);
          if (pc) {
            try {
              pc.close();
            } catch {
              // Ignore
            }
            peersRef.current.delete(ev.fromUid);
          }
          setRemoteMediaMap((prev) => {
            const copy = { ...prev };
            delete copy[ev.fromUid!];
            return copy;
          });
          if (peersRef.current.size === 0) {
            const wasConnected = current.status === 'connected' || Boolean(current.startedAtMs);
            await logFinalCallHistory(current, wasConnected ? 'completed' : 'missed');
            cleanupCallResources();
          }
        }
        return;
      }

      if (ev.type === 'call-state' && ev.fromUid) {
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
    [
      cleanupCallResources,
      createPeerConnection,
      flushBufferedIce,
      logFinalCallHistory,
      pauseAllAppMedia,
      sendSignalToPeer,
      startConnectWatchdog,
      startRingTone,
      stopRingToneAndVibrate,
    ]
  );

  // Keep dedicated authenticated signaling WebSocket open whenever user is signed in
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
      const socket = new WebSocket(wsUrl);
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
          if (!parsed.type.startsWith('call-') && parsed.type !== 'ice-candidate') return;
          if (parsed.type === 'call-error') {
            socialRef.current.onNotify(parsed.message || 'Call error.');
            return;
          }
          const rawCall = parsed as {
            callId?: string;
            fromUid?: string;
            candidate?: unknown;
            sdp?: { type?: string; sdp?: string };
            muted?: boolean;
            cameraOff?: boolean;
          };
          const extraKey = rawCall.candidate
            ? JSON.stringify(rawCall.candidate)
            : rawCall.sdp?.sdp
              ? getSdpFingerprint(rawCall.sdp.sdp)
              : parsed.type === 'call-state'
                ? `${Boolean(rawCall.muted)}_${Boolean(rawCall.cameraOff)}_${Date.now()}_${Math.random()}`
                : '';
          const sigKey = `ws_${parsed.type}_${rawCall.callId || ''}_${rawCall.fromUid || ''}_${extraKey}`;
          void processIncomingSignal(sigKey, parsed as unknown as Parameters<typeof processIncomingSignal>[1]);
        } catch {
          // Ignore malformed WS message
        }
      };

      socket.onclose = () => {
        if (wsRef.current === socket) wsRef.current = null;
        if (!cancelled) {
          const delay = Math.min(15_000, 2000 * Math.pow(1.4, attempt));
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
              // Cold-start race guard: verify direct friendship doc from Firestore before declining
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
            void updateDoc(doc(db, 'calls', callId), {
              status: 'declined',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            continue;
          }

          const rawOffer = data.offer as { type?: unknown; sdp?: unknown } | undefined;
          if (rawOffer && typeof rawOffer.sdp === 'string' && rawOffer.sdp.trim()) {
            pendingOfferSdpRef.current.set(callerUid, {
              type: 'offer',
              sdp: rawOffer.sdp,
            });
          } else {
            void getDocs(
              query(collection(db, 'calls', callId, 'signals'), where('toUid', '==', me.uid))
            )
              .then((sigSnap) => {
                sigSnap.docs.forEach((sigDoc) => {
                  const parsed = parseFirestoreSignalDoc(
                    callId,
                    me.uid,
                    sigDoc.data() as Record<string, unknown>
                  );
                  if (parsed && parsed.type === 'call-offer' && parsed.sdp) {
                    pendingOfferSdpRef.current.set(callerUid, parsed.sdp as RTCSessionDescriptionInit);
                  }
                });
              })
              .catch((err) => {
                console.warn('[Calls] Incoming signal fallback read failed:', getFirebaseErrorCode(err));
              });
          }

          const cur = callStateRef.current;
          if (cur && cur.callId === callId) {
            return;
          }
          if (cur && cur.status !== 'ended') {
            return;
          }

          const callerName = String(data.initiatorName || 'Friend');
          const callerAvatar = String(data.initiatorAvatar || '');
          const mode: CallMode = data.mode === 'video' ? 'video' : 'audio';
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
    [cleanupCallResources, pauseAllAppMedia, sendSignalToPeer, startRingTone]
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
        snap.docs.forEach((docSnap) => {
          const data = docSnap.data() as Record<string, unknown>;
          const callId = String(data.callId || docSnap.id);
          const callerUid = String(data.initiatorUid || '');
          if (!callerUid || callerUid === user.uid) return;
          if (socialRef.current.blockedUids.has(callerUid)) return;
          const cur = callStateRef.current;
          if (cur && cur.status !== 'ended') return;

          void getDocs(
            query(collection(db, 'calls', callId, 'signals'), where('toUid', '==', user.uid))
          )
            .then((sigSnap) => {
              sigSnap.docs.forEach((sigDoc) => {
                const parsed = parseFirestoreSignalDoc(
                  callId,
                  user.uid,
                  sigDoc.data() as Record<string, unknown>
                );
                if (parsed && parsed.type === 'call-offer') {
                  void processIncomingSignal(
                    `fs_${sigDoc.id}`,
                    parsed as unknown as Parameters<typeof processIncomingSignal>[1]
                  );
                }
              });
            })
            .catch((err) => {
              console.warn('[Calls] Incoming group signal fetch failed:', getFirebaseErrorCode(err), err);
            });
        });
      },
      (err) => {
        console.warn('[Calls] Group incoming calls listener error:', getFirebaseErrorCode(err), err);
      }
    );
    return () => unsub();
  }, [authReady, user, processIncomingSignal]);

  // Active call `/calls/{activeCallId}` doc listener for answer SDP & status transitions (accepted/active/ended/missed/declined/cancelled)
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

        // Caller handles receiver's answer directly from Firestore calls/{callId}.answer
        const rawAnswer = data.answer as { type?: unknown; sdp?: unknown } | undefined;
        if (
          cur.callerUid === user.uid &&
          (status === 'accepted' || status === 'active') &&
          rawAnswer &&
          typeof rawAnswer.sdp === 'string' &&
          rawAnswer.sdp.trim()
        ) {
          const peerUid = cur.participantUids.find((u) => u !== user.uid);
          if (peerUid) {
            void processIncomingSignal(
              `fs_doc_answer_${activeCallId}_${peerUid}_${getSdpFingerprint(rawAnswer.sdp)}`,
              {
                type: 'call-answer',
                callId: activeCallId,
                fromUid: peerUid,
                toUid: user.uid,
                sdp: {
                  type: 'answer',
                  sdp: rawAnswer.sdp,
                },
              }
            );
          }
        }

        // Receiver catches offer if it arrived after initial snapshot or after clicking Accept
        const rawOffer = data.offer as { type?: unknown; sdp?: unknown } | undefined;
        if (
          cur.callerUid !== user.uid &&
          rawOffer &&
          typeof rawOffer.sdp === 'string' &&
          rawOffer.sdp.trim()
        ) {
          const offerDesc: RTCSessionDescriptionInit = {
            type: 'offer',
            sdp: rawOffer.sdp,
          };
          pendingOfferSdpRef.current.set(cur.callerUid, offerDesc);
          const existingPc = peersRef.current.get(cur.callerUid);
          if (
            existingPc &&
            !existingPc.remoteDescription &&
            (cur.status === 'connecting' || cur.status === 'reconnecting')
          ) {
            void processIncomingSignal(
              `fs_doc_offer_${activeCallId}_${cur.callerUid}_${getSdpFingerprint(rawOffer.sdp)}`,
              {
                type: 'call-offer',
                callId: activeCallId,
                fromUid: cur.callerUid,
                toUid: user.uid,
                sdp: offerDesc,
              }
            ).then(async () => {
              const latestPc = peersRef.current.get(cur.callerUid);
              if (latestPc?.localDescription?.sdp && latestPc.localDescription.type === 'answer') {
                await updateDoc(doc(db, 'calls', activeCallId), {
                  status: 'accepted',
                  answer: {
                    type: 'answer',
                    sdp: latestPc.localDescription.sdp.slice(0, 65000),
                  },
                  updatedAt: serverTimestamp(),
                }).catch(() => {});
              }
            });
          }
        }

        if (!RINGING_FIRESTORE_STATUSES.has(status)) {
          void closeIncomingCallNotificationInSw(activeCallId);
        }

        if (ENDED_FIRESTORE_STATUSES.has(status)) {
          if (status === 'declined' && cur.callerUid === user.uid) {
            socialRef.current.onNotify(`${cur.participantNames[cur.participantUids.find((u) => u !== user.uid) || ''] || 'Contact'} declined the call.`);
          } else if (status === 'missed' && cur.callerUid !== user.uid && cur.status === 'ringing_incoming') {
            socialRef.current.onNotify('Missed call.');
          } else if (status === 'cancelled' && cur.callerUid !== user.uid && cur.status === 'ringing_incoming') {
            socialRef.current.onNotify('Caller cancelled the call.');
          }
          cleanupCallResources();
        }
      },
      (err) => {
        console.warn('[Calls] Active call doc listener error:', getFirebaseErrorCode(err), err);
      }
    );
    return () => unsub();
  }, [user, activeCallId, cleanupCallResources, processIncomingSignal]);

  // Firestore `/calls/{callId}/iceCandidates` listener for WebRTC trickle ICE exchange
  useEffect(() => {
    if (!user || !activeCallId) return;
    const q = query(
      collection(db, 'calls', activeCallId, 'iceCandidates'),
      where('toUid', '==', user.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const raw = change.doc.data() as {
            fromUid?: unknown;
            toUid?: unknown;
            candidate?: RTCIceCandidateInit;
          };
          const fromUid = typeof raw.fromUid === 'string' ? raw.fromUid : '';
          if (!fromUid || fromUid === user.uid || !raw.candidate) return;
          void processIncomingSignal(`icecand_${change.doc.id}`, {
            type: 'ice-candidate',
            callId: activeCallId,
            fromUid,
            toUid: user.uid,
            candidate: raw.candidate,
          });
        });
      },
      (err) => {
        console.warn('[Calls] Firestore iceCandidates listener error:', getFirebaseErrorCode(err), err);
      }
    );
    return () => unsub();
  }, [user, activeCallId, processIncomingSignal]);

  // Firestore `/calls/{callId}/signals` listener for active call + incoming offer fallback
  useEffect(() => {
    if (!user || !activeCallId) return;
    const q = query(
      collection(db, 'calls', activeCallId, 'signals'),
      where('toUid', '==', user.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const parsed = parseFirestoreSignalDoc(
            activeCallId,
            user.uid,
            change.doc.data() as Record<string, unknown>
          );
          if (!parsed) return;
          const type = String(parsed.type || '');
          const fromUid = String(parsed.fromUid || '');
          if (!type || fromUid === user.uid) return;
          const sigKey = `fs_${change.doc.id}`;
          void processIncomingSignal(
            sigKey,
            parsed as unknown as Parameters<typeof processIncomingSignal>[1]
          );
        });
      },
      (err) => {
        console.warn('[Calls] Firestore signals listener error:', getFirebaseErrorCode(err), err);
      }
    );
    return () => unsub();
  }, [user, activeCallId, processIncomingSignal]);

  // Running call timer (MM:SS) during active connected call
  useEffect(() => {
    if (!callState || callState.status !== 'connected' || !callState.startedAtMs) {
      setElapsedSec(0);
      return;
    }
    const updateElapsed = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - (callState.startedAtMs || Date.now())) / 1000)));
    };
    updateElapsed();
    const id = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(id);
  }, [callState?.status, callState?.startedAtMs]);

  // Periodic WebRTC getStats() & Network Information check for weak network prompt during video calls
  useEffect(() => {
    if (!callState || callState.status !== 'connected' || callState.mode !== 'video' || cameraOff) {
      return;
    }
    const checkQuality = async () => {
      const conn = (navigator as Navigator & { connection?: { effectiveType?: string; rtt?: number } }).connection;
      if (conn && (conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g' || (conn.rtt && conn.rtt > 900))) {
        if (!weakNetworkDismissed) setWeakNetwork(true);
        return;
      }

      for (const pc of peersRef.current.values()) {
        try {
          const stats = await pc.getStats();
          stats.forEach((report) => {
            if (report.type === 'remote-inbound-rtp' && report.kind === 'video') {
              const lost = Number(report.packetsLost) || 0;
              const rec = Number(report.packetsReceived) || 0;
              if (rec > 20 && lost / Math.max(1, rec + lost) > 0.06 && !weakNetworkDismissed) {
                setWeakNetwork(true);
              }
            }
          });
        } catch {
          // Ignore stats error
        }
      }
    };
    const id = window.setInterval(() => void checkQuality(), 3000);
    return () => window.clearInterval(id);
  }, [callState?.status, callState?.mode, cameraOff, weakNetworkDismissed]);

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

      const stream = await acquireLocalMedia(mode, target.displayName);
      if (!stream) return;

      pauseAllAppMedia();
      await fetchIceServers();

      const callId = makeCallId();
      const participantUids = [me.uid, target.uid];
      const participantNames = {
        [me.uid]: me.displayName,
        [target.uid]: target.displayName,
      };
      const participantAvatars = {
        [me.uid]: me.avatarUrl,
        [target.uid]: target.avatarUrl || '',
      };

      localStreamRef.current = stream;
      setLocalStream(stream);
      setIsMinimized(false);
      setCameraOff(mode === 'audio');
      setMuted(false);

      const session: ActiveCallSessionState = {
        callId,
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
      setCallState(session);
      setLastCallId(callId);
      setLastCallStatus('ringing');

      // Create calls/{callId} doc BEFORE createOffer/setLocalDescription so trickle ICE candidates never hit PERMISSION_DENIED
      try {
        await setDoc(doc(db, 'calls', callId), {
          callId,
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
        console.log('[Calls] call created', {
          callId,
          receiverId: target.uid,
          status: 'ringing',
          mode,
        });
      } catch (err) {
        console.warn('[Calls] Firestore call doc create failed:', getFirebaseErrorCode(err), err);
        socialRef.current.onNotify('Could not initiate call session. Check your connection and try again.');
        cleanupCallResources();
        return;
      }

      const pc = createPeerConnection(callId, target.uid, target.displayName, target.avatarUrl || '');
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const safeOffer = {
        type: offer.type,
        sdp: (offer.sdp || '').slice(0, 65000),
      };

      void updateDoc(doc(db, 'calls', callId), {
        offer: safeOffer,
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        console.warn('[Calls] Firestore call offer update failed:', getFirebaseErrorCode(err), err);
      });

      sendSignalToPeer({
        type: 'call-offer',
        callId,
        fromUid: me.uid,
        fromName: me.displayName,
        fromAvatar: me.avatarUrl,
        toUid: target.uid,
        mode,
        isGroup: false,
        participantUids,
        sdp: offer,
      });

      // Wake up backgrounded / closed-app recipient via repeating FCM + Web Push loop (45s server timeout)
      void notifyCallPushEndpoint({
        callId,
        targetUids: [target.uid],
        callerName: me.displayName,
        callerAvatar: me.avatarUrl,
        mode,
        isGroup: false,
      });

      startRingTone('outgoing');

      ringTimerRef.current = window.setTimeout(() => {
        const cur = callStateRef.current;
        if (!cur || cur.callId !== callId || cur.status !== 'ringing_outgoing') return;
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
          console.warn('[Calls] Missed call update failed:', getFirebaseErrorCode(err), err);
        });
        void notifyCallPushEndpoint({ callId, event: 'call_missed' });
        void logFinalCallHistory(cur, 'missed');
        socialRef.current.onNotify('No answer.');
        cleanupCallResources();
      }, RING_TIMEOUT_MS);
    },
    [
      acquireLocalMedia,
      cleanupCallResources,
      createPeerConnection,
      fetchIceServers,
      logFinalCallHistory,
      notifyCallPushEndpoint,
      pauseAllAppMedia,
      sendSignalToPeer,
      startRingTone,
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
      const remotes = participantUids.filter((u) => u !== me.uid && !socialRef.current.blockedUids.has(u));
      if (remotes.length === 0) {
        socialRef.current.onNotify('Add friends to this group to start a call.');
        return;
      }

      const stream = await acquireLocalMedia(mode, group.name);
      if (!stream) return;

      pauseAllAppMedia();
      await fetchIceServers();

      const callId = makeCallId();
      localStreamRef.current = stream;
      setLocalStream(stream);
      setIsMinimized(false);
      setCameraOff(mode === 'audio');
      setMuted(false);

      const session: ActiveCallSessionState = {
        callId,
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
      setCallState(session);

      try {
        await setDoc(doc(db, 'calls', callId), {
          callId,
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
      } catch (err) {
        console.warn('[Calls] Firestore group call doc create failed:', getFirebaseErrorCode(err), err);
      }

      for (const remoteUid of remotes) {
        const pc = createPeerConnection(
          callId,
          remoteUid,
          group.participantNames[remoteUid] || 'Member',
          group.participantAvatars[remoteUid] || ''
        );
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignalToPeer({
          type: 'call-offer',
          callId,
          fromUid: me.uid,
          fromName: me.displayName,
          fromAvatar: me.avatarUrl,
          toUid: remoteUid,
          mode,
          isGroup: true,
          groupId: group.id,
          groupName: group.name,
          participantUids,
          sdp: offer,
        });
      }

      void notifyCallPushEndpoint({
        callId,
        targetUids: remotes,
        callerName: me.displayName,
        callerAvatar: me.avatarUrl,
        mode,
        isGroup: true,
        groupName: group.name,
      });

      startRingTone('outgoing');

      ringTimerRef.current = window.setTimeout(() => {
        const cur = callStateRef.current;
        if (!cur || cur.callId !== callId || cur.status !== 'ringing_outgoing') return;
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
        }).catch((err) => {
          console.warn('[Calls] Missed group call update failed:', getFirebaseErrorCode(err), err);
        });
        void notifyCallPushEndpoint({ callId, event: 'call_missed' });
        void logFinalCallHistory(cur, 'missed');
        socialRef.current.onNotify('No one answered.');
        cleanupCallResources();
      }, RING_TIMEOUT_MS);
    },
    [
      acquireLocalMedia,
      cleanupCallResources,
      createPeerConnection,
      fetchIceServers,
      logFinalCallHistory,
      notifyCallPushEndpoint,
      pauseAllAppMedia,
      sendSignalToPeer,
      startRingTone,
    ]
  );

  // Accept incoming call
  const acceptIncomingCall = useCallback(
    async (overrideSession?: ActiveCallSessionState) => {
      const current = overrideSession || callStateRef.current;
      const me = myIdentityRef.current;
      if (!current || !me.uid || current.status !== 'ringing_incoming') return;

      stopRingToneAndVibrate();
      pauseAllAppMedia();
      void closeIncomingCallNotificationInSw(current.callId);

      const stream = await acquireLocalMedia(
        current.mode,
        current.isGroup ? current.groupName || 'Group Call' : current.callerName
      );
      if (!stream) return;

      await fetchIceServers();
      localStreamRef.current = stream;
      setLocalStream(stream);
      setCameraOff(current.mode === 'audio');
      setMuted(false);

      setCallState((prev) =>
        prev && prev.callId === current.callId
          ? { ...prev, status: 'connecting', startedAtMs: Date.now() }
          : { ...current, status: 'connecting', startedAtMs: Date.now() }
      );

      const callerPc = createPeerConnection(
        current.callId,
        current.callerUid,
        current.callerName,
        current.callerAvatar
      );

      let bufferedOffer = pendingOfferSdpRef.current.get(current.callerUid);
      if (!bufferedOffer) {
        try {
          const freshCallSnap = await getDoc(doc(db, 'calls', current.callId));
          const freshOffer = freshCallSnap.data()?.offer as { type?: unknown; sdp?: unknown } | undefined;
          if (freshOffer && typeof freshOffer.sdp === 'string' && freshOffer.sdp.trim()) {
            bufferedOffer = { type: 'offer', sdp: freshOffer.sdp };
          }
        } catch {
          // Ignore doc fallback fetch error
        }
      }

      let safeAnswer: { type: RTCSdpType; sdp: string } | undefined;
      if (bufferedOffer) {
        pendingOfferSdpRef.current.delete(current.callerUid);
        try {
          await callerPc.setRemoteDescription(new RTCSessionDescription(bufferedOffer));
          await flushBufferedIce(current.callerUid, callerPc);
          const answer = await callerPc.createAnswer();
          await callerPc.setLocalDescription(answer);
          safeAnswer = {
            type: answer.type,
            sdp: (answer.sdp || '').slice(0, 65000),
          };
          sendSignalToPeer({
            type: 'call-answer',
            callId: current.callId,
            fromUid: me.uid,
            toUid: current.callerUid,
            sdp: answer,
          });
        } catch (err) {
          console.error('[WebRTC] acceptIncomingCall SDP answer error:', err);
          socialRef.current.onNotify('Could not complete audio/video handshake.');
        }
      }

      // Group call mesh: initiate offers cleanly to peers with lexicographically larger UID
      if (current.isGroup) {
        const otherPeers = current.participantUids.filter(
          (u) => u !== me.uid && u !== current.callerUid
        );
        for (const peerUid of otherPeers) {
          if (me.uid < peerUid) {
            const pc = createPeerConnection(
              current.callId,
              peerUid,
              current.participantNames[peerUid] || 'Member',
              current.participantAvatars[peerUid] || ''
            );
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            sendSignalToPeer({
              type: 'call-offer',
              callId: current.callId,
              fromUid: me.uid,
              fromName: me.displayName,
              fromAvatar: me.avatarUrl,
              toUid: peerUid,
              mode: current.mode,
              isGroup: true,
              groupId: current.groupId,
              groupName: current.groupName,
              participantUids: current.participantUids,
              sdp: offer,
            });
          }
        }
      }

      setLastCallId(current.callId);
      setLastCallStatus('accepted');
      void updateDoc(doc(db, 'calls', current.callId), {
        status: 'accepted',
        ...(safeAnswer ? { answer: safeAnswer } : {}),
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        console.warn('[Calls] Accepted call status update failed:', getFirebaseErrorCode(err), err);
      });
      void notifyCallPushEndpoint({ callId: current.callId, event: 'call_ended' });

      startConnectWatchdog(current.callId);
    },
    [
      acquireLocalMedia,
      createPeerConnection,
      fetchIceServers,
      flushBufferedIce,
      notifyCallPushEndpoint,
      pauseAllAppMedia,
      sendSignalToPeer,
      startConnectWatchdog,
      stopRingToneAndVibrate,
    ]
  );

  const declineIncomingCall = useCallback(
    async (reason: 'declined' | 'privacy_blocked' = 'declined') => {
      const current = callStateRef.current;
      const me = myIdentityRef.current;
      if (!current || !me.uid) return;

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
          console.warn('[Calls] Decline call status update failed:', getFirebaseErrorCode(err), err);
        });
        void notifyCallPushEndpoint({ callId: current.callId, event: 'call_ended' });
      }
      cleanupCallResources();
    },
    [cleanupCallResources, notifyCallPushEndpoint, sendSignalToPeer]
  );

  const blockAndDeclineIncoming = useCallback(async () => {
    const current = callStateRef.current;
    const me = myIdentityRef.current;
    if (!current || !me.uid) return;
    try {
      await blockUser(me.uid, current.callerUid);
      socialRef.current.onNotify(`${current.callerName} blocked.`);
    } catch (err) {
      console.warn('[Calls] Block caller failed:', getFirebaseErrorCode(err), err);
      socialRef.current.onNotify('Could not block user.');
    }
    await declineIncomingCall('privacy_blocked');
  }, [declineIncomingCall]);

  const endCurrentCall = useCallback(
    async (reason = 'hangup') => {
      const current = callStateRef.current;
      const me = myIdentityRef.current;
      if (!current || !me.uid) {
        cleanupCallResources();
        return;
      }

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
        await logFinalCallHistory(current, 'missed');
        void updateDoc(doc(db, 'calls', current.callId), {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        }).catch((err) => {
          console.warn('[Calls] Cancel call update failed:', getFirebaseErrorCode(err), err);
        });
        void notifyCallPushEndpoint({ callId: current.callId, event: 'call_cancelled' });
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
            console.warn('[Calls] End call update failed:', getFirebaseErrorCode(err), err);
          });
          void notifyCallPushEndpoint({ callId: current.callId, event: 'call_ended' });
        }
      }

      cleanupCallResources();
    },
    [cleanupCallResources, logFinalCallHistory, notifyCallPushEndpoint, sendSignalToPeer]
  );

  const retryCurrentCall = useCallback(async () => {
    const current = callStateRef.current;
    const me = myIdentityRef.current;
    if (!current || !me.uid) return;

    clearConnectWatchdog();
    relayRetryUsedRef.current = false;
    loggedCandidateTypesRef.current.clear();

    peersRef.current.forEach((pc) => {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.oniceconnectionstatechange = null;
        pc.close();
      } catch {
        // Ignore
      }
    });
    peersRef.current.clear();
    pendingIceRef.current.clear();
    iceRestartCountRef.current.clear();

    setCallState((prev) =>
      prev && prev.callId === current.callId
        ? { ...prev, status: 'connecting', errorMessage: undefined }
        : prev
    );

    await fetchIceServers();

    const remotes = current.participantUids.filter((u) => u !== me.uid);
    for (const remoteUid of remotes) {
      const pc = createPeerConnection(
        current.callId,
        remoteUid,
        current.participantNames[remoteUid] || 'Member',
        current.participantAvatars[remoteUid] || '',
        'all'
      );
      try {
        const offer = await pc.createOffer({ iceRestart: true });
        await pc.setLocalDescription(offer);
        sendSignalToPeer({
          type: 'call-offer',
          callId: current.callId,
          fromUid: me.uid,
          fromName: me.displayName,
          fromAvatar: me.avatarUrl,
          toUid: remoteUid,
          mode: current.mode,
          isGroup: current.isGroup,
          groupId: current.groupId,
          groupName: current.groupName,
          participantUids: current.participantUids,
          sdp: offer,
        });
      } catch {
        // Ignore offer retry error
      }
    }

    startConnectWatchdog(current.callId);
  }, [clearConnectWatchdog, createPeerConnection, fetchIceServers, sendSignalToPeer, startConnectWatchdog]);

  const broadcastMediaState = useCallback(
    (nextMuted: boolean, nextCameraOff: boolean) => {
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
          });
        });
    },
    [sendSignalToPeer]
  );

  const toggleMute = useCallback(() => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
    }
    broadcastMediaState(nextMuted, cameraOff);
  }, [muted, cameraOff, broadcastMediaState]);

  const toggleSpeaker = useCallback(async () => {
    const next = !speakerOn;
    setSpeakerOn(next);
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
    const stream = localStreamRef.current;
    if (!stream) return;
    const videoTracks = stream.getVideoTracks();
    if (videoTracks.length > 0) {
      videoTracks.forEach((t) => {
        t.enabled = !nextOff;
      });
      setCameraOff(nextOff);
      broadcastMediaState(muted, nextOff);
    } else if (!nextOff && callStateRef.current) {
      // Upgrade audio call / re-enable camera track
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: isLowDataModeActive()
            ? { facingMode, width: { ideal: 426 }, height: { ideal: 240 }, frameRate: { ideal: 15 } }
            : { facingMode, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        });
        const newTrack = camStream.getVideoTracks()[0];
        if (!newTrack) return;
        stream.addTrack(newTrack);
        for (const pc of peersRef.current.values()) {
          const sender = pc.getSenders().find((s) => s.track === null && !s.track);
          if (sender) {
            await sender.replaceTrack(newTrack);
          } else {
            pc.addTrack(newTrack, stream);
          }
          void applyVideoBitrateCap(pc, isLowDataModeActive());
        }
        setCameraOff(false);
        setCallState((prev) => (prev ? { ...prev, mode: 'video', audioOnlyFallback: false } : prev));
        broadcastMediaState(muted, false);
      } catch {
        socialRef.current.onNotify('Could not turn on camera.');
      }
    }
  }, [applyVideoBitrateCap, broadcastMediaState, cameraOff, facingMode, muted]);

  const flipCamera = useCallback(async () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    const stream = localStreamRef.current;
    if (!stream) return;
    try {
      const lowData = isLowDataModeActive();
      const newCamStream = await navigator.mediaDevices.getUserMedia({
        video: lowData
          ? { facingMode: nextFacing, width: { ideal: 426 }, height: { ideal: 240 }, frameRate: { ideal: 15 } }
          : { facingMode: nextFacing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
      const newTrack = newCamStream.getVideoTracks()[0];
      if (!newTrack) return;

      const oldTracks = stream.getVideoTracks();
      for (const pc of peersRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(newTrack);
        }
      }
      oldTracks.forEach((t) => {
        stream.removeTrack(t);
        t.stop();
      });
      stream.addTrack(newTrack);
      setFacingMode(nextFacing);
      setCameraOff(false);
      // Clone container reference so React video srcObject effects refresh cleanly
      setLocalStream(new MediaStream(stream.getTracks()));
    } catch {
      socialRef.current.onNotify('Front/back camera switch unavailable.');
    }
  }, [facingMode]);

  const switchToAudioOnly = useCallback(() => {
    const stream = localStreamRef.current;
    if (stream) {
      stream.getVideoTracks().forEach((track) => {
        stream.removeTrack(track);
        track.stop();
      });
      setLocalStream(new MediaStream(stream.getTracks()));
    }
    for (const pc of peersRef.current.values()) {
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        void sender.replaceTrack(null).catch(() => {});
      }
    }
    setCameraOff(true);
    setWeakNetwork(false);
    setWeakNetworkDismissed(true);
    setCallState((prev) => (prev ? { ...prev, mode: 'audio', audioOnlyFallback: true } : prev));
    broadcastMediaState(muted, true);
    socialRef.current.onNotify('Switched to audio-only call.');
  }, [broadcastMediaState, muted]);

  const dismissWeakNetwork = useCallback(() => {
    setWeakNetwork(false);
    setWeakNetworkDismissed(true);
  }, []);

  const openOrAcceptCallFromNotification = useCallback(
    async (targetCallId: string, action: 'accept' | 'open') => {
      const me = myIdentityRef.current;
      if (!me.uid || !targetCallId) return;

      if (targetCallId.startsWith('test_call_')) {
        void closeIncomingCallNotificationInSw(targetCallId);
        socialRef.current.onNotify('Test incoming call alert verified! Push & notification actions work.');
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
        const mode: CallMode = data.mode === 'video' ? 'video' : 'audio';
        const isGroup = Boolean(data.isGroup);
        const groupId = typeof data.groupId === 'string' ? data.groupId : undefined;
        const groupName = typeof data.groupName === 'string' ? data.groupName : undefined;

        const docOffer = data.offer as { type?: unknown; sdp?: unknown } | undefined;
        if (callerUid && docOffer && typeof docOffer.sdp === 'string' && docOffer.sdp.trim()) {
          pendingOfferSdpRef.current.set(callerUid, {
            type: 'offer',
            sdp: docOffer.sdp,
          });
        }

        const sigSnap = await getDocs(
          query(collection(db, 'calls', targetCallId, 'signals'), where('toUid', '==', me.uid))
        );
        sigSnap.docs.forEach((sigDoc) => {
          const parsed = parseFirestoreSignalDoc(
            targetCallId,
            me.uid,
            sigDoc.data() as Record<string, unknown>
          );
          if (!parsed) return;
          const fromUid = typeof parsed.fromUid === 'string' ? parsed.fromUid : callerUid;
          if (parsed.type === 'call-offer' && parsed.sdp && fromUid) {
            pendingOfferSdpRef.current.set(fromUid, parsed.sdp as RTCSessionDescriptionInit);
          } else if (parsed.type === 'ice-candidate' && parsed.candidate && fromUid) {
            const list = pendingIceRef.current.get(fromUid) || [];
            list.push(parsed.candidate as RTCIceCandidateInit);
            pendingIceRef.current.set(fromUid, list);
          }
        });

        const participantNames: Record<string, string> = {
          [callerUid]: callerName,
          [me.uid]: me.displayName,
        };
        const participantAvatars: Record<string, string> = {
          [callerUid]: callerAvatar,
          [me.uid]: me.avatarUrl,
        };

        const incomingSession: ActiveCallSessionState = {
          callId: targetCallId,
          mode,
          status: 'ringing_incoming',
          isGroup,
          groupId,
          groupName,
          callerUid,
          callerName,
          callerAvatar,
          participantUids,
          participantNames,
          participantAvatars,
          ringingRemote: true,
        };

        pauseAllAppMedia();
        setIsMinimized(false);
        setLastCallId(targetCallId);
        setLastCallStatus(status);
        callStateRef.current = incomingSession;
        setCallState(incomingSession);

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
        console.error('[Calls] Auto-accept call lookup failed:', getFirebaseErrorCode(err), err);
        socialRef.current.onNotify('This call has ended');
      }
    },
    [acceptIncomingCall, pauseAllAppMedia, sendSignalToPeer, startRingTone]
  );

  // Auto-accept or open incoming call when launched via ?call={callId}&action=accept or ?call={callId}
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
      if (d.action === 'accept' || d.action === 'answer' || d.action === 'answer-call') {
        if (callId) {
          void openOrAcceptCallFromNotification(callId, 'accept');
        } else {
          void acceptIncomingCall();
        }
      } else if (d.action === 'open' && callId) {
        void openOrAcceptCallFromNotification(callId, 'open');
      } else if (d.action === 'decline' || d.action === 'decline-call') {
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
      iceConnectionState,
      lastListenerError,
      lastCallId,
    }),
    [user?.uid, fcmTokenSaved, listenerActive, lastCallStatus, iceConnectionState, lastListenerError, lastCallId]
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
      syncSocialSnapshot,
      handleRootRingingSnapshot,
      setRootCallListenerStatus,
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
      syncSocialSnapshot,
      handleRootRingingSnapshot,
      setRootCallListenerStatus,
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
