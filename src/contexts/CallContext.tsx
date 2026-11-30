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
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from './AuthContext';
import { useMusicPlayer } from './MusicPlayerContext';
import { resolveApiUrl, resolveWsUrl } from '../services/cloudinary';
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
  ServerWsEvent,
} from '../types/cinema';

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.relay.metered.ca:80' },
  { urls: 'stun:stun.l.google.com:19302' },
];

const RING_TIMEOUT_MS = 30_000;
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
  onNotify: (msg: string) => void;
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
}

const CallContext = createContext<CallContextValue | null>(null);

function makeCallId(): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `call_${Date.now()}_${rand}`;
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { user, profile, getIdToken } = useAuth();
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
    onNotify: () => {},
  });

  const wsRef = useRef<WebSocket | null>(null);
  const wsReconnectTimerRef = useRef<number | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const pendingOfferSdpRef = useRef<Map<string, RTCSessionDescriptionInit>>(new Map());
  const iceRestartCountRef = useRef<Map<string, number>>(new Map());
  const iceServersRef = useRef<RTCIceServer[]>(DEFAULT_ICE_SERVERS);
  const ringTimerRef = useRef<number | null>(null);
  const connectWatchdogRef = useRef<number | null>(null);
  const relayRetryUsedRef = useRef<boolean>(false);
  const loggedCandidateTypesRef = useRef<Set<string>>(new Set());
  const triggerRelayRetryOrFailRef = useRef<(callId: string) => Promise<void>>(async () => {});
  const startConnectWatchdogRef = useRef<(callId: string) => void>(() => {});
  const toneIntervalRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processedSignalsRef = useRef<Set<string>>(new Set());
  const loggedCallIdsRef = useRef<Set<string>>(new Set());
  const endedRemotesRef = useRef<Set<string>>(new Set());
  const pushedHistoryGuardRef = useRef<boolean>(false);

  const syncSocialSnapshot = useCallback((snapshot: SocialContextSnapshot) => {
    socialRef.current = snapshot;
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

        if (kind === 'incoming' && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate([260, 140, 260]);
          } catch {
            // Ignore vibrate error
          }
        }
      };

      playBurst();
      toneIntervalRef.current = window.setInterval(playBurst, kind === 'incoming' ? 2200 : 2800);
    },
    [stopRingToneAndVibrate]
  );

  const fetchIceServers = useCallback(async () => {
    try {
      const token = await getIdToken();
      if (!token) return DEFAULT_ICE_SERVERS;
      const res = await fetch(resolveApiUrl('/api/ice-servers'), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return DEFAULT_ICE_SERVERS;
      const data = (await res.json()) as { iceServers?: RTCIceServer[] };
      if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        iceServersRef.current = data.iceServers;
        console.info(`[WebRTC] ICE servers loaded (count=${data.iceServers.length})`);
        return data.iceServers;
      }
    } catch {
      // Fallback to public STUN
    }
    return DEFAULT_ICE_SERVERS;
  }, [getIdToken]);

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
      try {
        await setDoc(doc(db, 'calls', callId, 'signals', sigId), {
          id: sigId,
          callId,
          fromUid: user.uid,
          toUid,
          type,
          ...extra,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking fallback relay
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
        if (session.isGroup && session.groupId) {
          const group = socialRef.current.groupById[session.groupId];
          if (group) {
            await sendGroupMessage({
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
        if (!ev.candidate || !myIdentityRef.current.uid) return;
        sendSignalToPeer({
          type: 'ice-candidate',
          callId,
          fromUid: myIdentityRef.current.uid,
          toUid: remoteUid,
          candidate: ev.candidate.toJSON(),
        });
      };

      pc.ontrack = (ev) => {
        const incomingStream = ev.streams?.[0] || new MediaStream([ev.track]);
        setRemoteMediaMap((prev) => {
          const cur = prev[remoteUid] || {
            uid: remoteUid,
            name: remoteName || 'Member',
            avatar: remoteAvatar || '',
            stream: null,
            muted: false,
            cameraOff: false,
          };
          return {
            ...prev,
            [remoteUid]: {
              ...cur,
              stream: incomingStream,
            },
          };
        });
      };

      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState;
        if (st === 'connected' || st === 'completed') {
          clearConnectWatchdog();
          iceRestartCountRef.current.set(remoteUid, 0);
          stopRingToneAndVibrate();
          void logSelectedCandidateType(callId, remoteUid, pc);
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
        if (current.callerUid === me.uid || !current.isGroup || me.uid < remoteUid) {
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
          socialRef.current.onNotify('Could not open microphone/camera.');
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
          const rawCall = parsed as { callId?: string; fromUid?: string; candidate?: unknown };
          const sigKey = `ws_${parsed.type}_${rawCall.callId || ''}_${rawCall.fromUid || ''}_${rawCall.candidate ? JSON.stringify(rawCall.candidate) : ''}`;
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

  // Firestore `/calls` fallback listener for incoming calls when WS wasn't registered yet
  useEffect(() => {
    if (!user) return;
    const q = query(
      collection(db, 'calls'),
      where('participantUids', 'array-contains', user.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        snap.docChanges().forEach((change) => {
          const data = change.doc.data() as Record<string, unknown>;
          const callId = String(data.callId || change.doc.id);
          const status = String(data.status || '');
          const updatedAtMs = Number(data.updatedAtClientMs) || 0;
          if (Date.now() - updatedAtMs > 60_000) return;

          const current = callStateRef.current;
          if (
            status === 'ringing_outgoing' &&
            String(data.callerUid || '') !== user.uid &&
            (!current || current.status === 'ended')
          ) {
            void getDocs(
              query(collection(db, 'calls', callId, 'signals'), where('toUid', '==', user.uid))
            )
              .then((sigSnap) => {
                sigSnap.docs.forEach((sigDoc) => {
                  const sd = sigDoc.data() as Record<string, unknown>;
                  if (sd.type === 'call-offer') {
                    void processIncomingSignal(`fs_${sigDoc.id}`, {
                      type: 'call-offer',
                      callId,
                      fromUid: typeof sd.fromUid === 'string' ? sd.fromUid : undefined,
                      fromName: typeof sd.fromName === 'string' ? sd.fromName : undefined,
                      fromAvatar: typeof sd.fromAvatar === 'string' ? sd.fromAvatar : undefined,
                      toUid: user.uid,
                      mode: sd.mode === 'video' ? 'video' : 'audio',
                      isGroup: Boolean(sd.isGroup),
                      groupId: typeof sd.groupId === 'string' ? sd.groupId : undefined,
                      groupName: typeof sd.groupName === 'string' ? sd.groupName : undefined,
                      participantUids: Array.isArray(sd.participantUids)
                        ? sd.participantUids.map(String)
                        : undefined,
                      sdp: sd.sdp as RTCSessionDescriptionInit | undefined,
                    });
                  }
                });
              })
              .catch(() => {});
            return;
          }

          if (
            (status === 'ended' || status === 'missed' || status === 'declined' || status === 'cancelled') &&
            current?.callId === callId
          ) {
            cleanupCallResources();
          }
        });
      },
      () => {
        // Non-blocking fallback
      }
    );
    return () => unsub();
  }, [user, cleanupCallResources, processIncomingSignal]);

  // Firestore `/calls/{callId}/signals` listener for active call + incoming offer fallback
  const activeCallId = callState?.callId || null;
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
          const d = change.doc.data() as Record<string, unknown>;
          const type = String(d.type || '');
          const fromUid = String(d.fromUid || '');
          if (!type || fromUid === user.uid) return;
          const sigKey = `fs_${change.doc.id}`;
          void processIncomingSignal(sigKey, {
            type,
            callId: activeCallId,
            fromUid,
            fromName: typeof d.fromName === 'string' ? d.fromName : undefined,
            fromAvatar: typeof d.fromAvatar === 'string' ? d.fromAvatar : undefined,
            toUid: user.uid,
            mode: d.mode === 'video' ? 'video' : 'audio',
            isGroup: Boolean(d.isGroup),
            groupId: typeof d.groupId === 'string' ? d.groupId : undefined,
            groupName: typeof d.groupName === 'string' ? d.groupName : undefined,
            participantUids: Array.isArray(d.participantUids) ? d.participantUids.map(String) : undefined,
            sdp: d.sdp as RTCSessionDescriptionInit | undefined,
            candidate: d.candidate as RTCIceCandidateInit | undefined,
            reason: typeof d.reason === 'string' ? d.reason : undefined,
            muted: typeof d.muted === 'boolean' ? d.muted : undefined,
            cameraOff: typeof d.cameraOff === 'boolean' ? d.cameraOff : undefined,
          });
        });
      },
      () => {
        // Non-blocking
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

      // Persist call doc for Firestore fallback & rules compliance
      try {
        await setDoc(doc(db, 'calls', callId), {
          callId,
          callerUid: me.uid,
          callerName: me.displayName,
          callerAvatar: me.avatarUrl,
          mode,
          isGroup: false,
          participantUids,
          status: 'ringing_outgoing',
          updatedAtClientMs: Date.now(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking
      }

      const pc = createPeerConnection(callId, target.uid, target.displayName, target.avatarUrl || '');
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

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

      // Wake up backgrounded / offline-idle recipient via VAPID Web Push
      void getIdToken().then((token) => {
        if (!token) return;
        return fetch(resolveApiUrl('/api/calls/push'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            callId,
            targetUids: [target.uid],
            callerName: me.displayName,
            callerAvatar: me.avatarUrl,
            mode,
            isGroup: false,
          }),
        }).catch(() => {});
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
        void updateDoc(doc(db, 'calls', callId), {
          status: 'missed',
          updatedAtClientMs: Date.now(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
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
      getIdToken,
      logFinalCallHistory,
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
          callerUid: me.uid,
          callerName: me.displayName,
          callerAvatar: me.avatarUrl,
          mode,
          isGroup: true,
          groupId: group.id,
          groupName: group.name,
          participantUids,
          status: 'ringing_outgoing',
          updatedAtClientMs: Date.now(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking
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

      void getIdToken().then((token) => {
        if (!token) return;
        return fetch(resolveApiUrl('/api/calls/push'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            callId,
            targetUids: remotes,
            callerName: me.displayName,
            callerAvatar: me.avatarUrl,
            mode,
            isGroup: true,
            groupName: group.name,
          }),
        }).catch(() => {});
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
        void updateDoc(doc(db, 'calls', callId), {
          status: 'missed',
          updatedAtClientMs: Date.now(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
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
      getIdToken,
      logFinalCallHistory,
      pauseAllAppMedia,
      sendSignalToPeer,
      startRingTone,
    ]
  );

  // Accept incoming call
  const acceptIncomingCall = useCallback(async () => {
    const current = callStateRef.current;
    const me = myIdentityRef.current;
    if (!current || !me.uid || current.status !== 'ringing_incoming') return;

    stopRingToneAndVibrate();
    pauseAllAppMedia();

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
        : prev
    );

    const callerPc = createPeerConnection(
      current.callId,
      current.callerUid,
      current.callerName,
      current.callerAvatar
    );

    const bufferedOffer = pendingOfferSdpRef.current.get(current.callerUid);
    if (bufferedOffer) {
      pendingOfferSdpRef.current.delete(current.callerUid);
      await callerPc.setRemoteDescription(new RTCSessionDescription(bufferedOffer)).catch(() => {});
      await flushBufferedIce(current.callerUid, callerPc);
      const answer = await callerPc.createAnswer();
      await callerPc.setLocalDescription(answer);
      sendSignalToPeer({
        type: 'call-answer',
        callId: current.callId,
        fromUid: me.uid,
        toUid: current.callerUid,
        sdp: answer,
      });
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

    void updateDoc(doc(db, 'calls', current.callId), {
      status: 'connected',
      updatedAtClientMs: Date.now(),
      updatedAt: serverTimestamp(),
    }).catch(() => {});

    startConnectWatchdog(current.callId);
  }, [
    acquireLocalMedia,
    createPeerConnection,
    fetchIceServers,
    flushBufferedIce,
    pauseAllAppMedia,
    sendSignalToPeer,
    startConnectWatchdog,
    stopRingToneAndVibrate,
  ]);

  const declineIncomingCall = useCallback(
    async (reason: 'declined' | 'privacy_blocked' = 'declined') => {
      const current = callStateRef.current;
      const me = myIdentityRef.current;
      if (!current || !me.uid) return;

      sendSignalToPeer({
        type: 'call-decline',
        callId: current.callId,
        fromUid: me.uid,
        toUid: current.callerUid,
        reason,
      });

      if (!current.isGroup) {
        void updateDoc(doc(db, 'calls', current.callId), {
          status: 'declined',
          updatedAtClientMs: Date.now(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      cleanupCallResources();
    },
    [cleanupCallResources, sendSignalToPeer]
  );

  const blockAndDeclineIncoming = useCallback(async () => {
    const current = callStateRef.current;
    const me = myIdentityRef.current;
    if (!current || !me.uid) return;
    try {
      await blockUser(me.uid, current.callerUid);
      socialRef.current.onNotify(`${current.callerName} blocked.`);
    } catch {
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
        await logFinalCallHistory(current, 'missed');
        void updateDoc(doc(db, 'calls', current.callId), {
          status: 'cancelled',
          updatedAtClientMs: Date.now(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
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
          void updateDoc(doc(db, 'calls', current.callId), {
            status: 'ended',
            updatedAtClientMs: Date.now(),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }

      cleanupCallResources();
    },
    [cleanupCallResources, logFinalCallHistory, sendSignalToPeer]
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

  // Listen to Service Worker push notification Answer/Decline click messages
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (ev: MessageEvent) => {
      const d = ev.data as { type?: string; action?: string } | undefined;
      if (d?.type !== 'TEMPLE_CALL_ACTION') return;
      if (d.action === 'answer') {
        void acceptIncomingCall();
      } else if (d.action === 'decline') {
        void declineIncomingCall('declined');
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [acceptIncomingCall, declineIncomingCall]);

  useEffect(() => {
    return () => {
      cleanupCallResources();
    };
  }, [cleanupCallResources]);

  const remoteStreams = useMemo(() => Object.values(remoteMediaMap), [remoteMediaMap]);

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
