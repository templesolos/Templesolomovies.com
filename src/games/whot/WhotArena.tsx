import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Crown,
  HelpCircle,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Settings,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { GameSettingsModal } from '../../components/GameSettingsModal';
import { VoiceChatBar } from '../../components/voice/VoiceChatBar';
import { SpeakingAvatarRing } from '../../components/voice/SpeakingAvatarRing';
import { useGameVoiceChat } from '../../hooks/useGameVoiceChat';
import { auth } from '../../lib/firebase';
import {
  createGameRoom,
  extractGameErrorDetails,
  fetchGameIceServers,
  joinGameRoom,
  leaveOrDeleteGameRoom,
  normalizeGameRoomCode,
  publishGameRoomEvent,
  subscribeGameRoom,
  subscribeGameRoomEvents,
  type GameRoomDocument,
  type GameRoomEventRecord,
} from '../../services/gameRoomsService';
import { attachWebRtcIceDiagnostics } from '../../utils/iceServers';
import { attachWebRtcIceDiagnostics } from '../../utils/iceServers';
import {
  fetchGameSettingsFromFirestore,
  fromWhotDifficulty,
  getDefaultGameSettings,
  loadLocalGameSettings,
  normalizeWhotHouseRules,
  persistGameSettings,
  saveLocalGameSettings,
  toWhotDifficulty,
  triggerGameVibration,
  type CommonDifficulty,
} from '../../services/gameSettingsService';
import { whotAudio } from './audio';
import {
  WHOT_CALLABLE_SHAPES,
  WHOT_SHAPE_LABELS,
  buildWhotActiveRulesSummary,
  chooseBotWhotAction,
  createInitialWhotMatch,
  extractPublicWhotState,
  getEffectiveCardEffect,
  getNextPlayerUid,
  getPlayableWhotCards,
  isImportantWhotCard,
  validateAndApplyCallLastCard,
  validateAndApplyCatchForgotLastCard,
  validateAndApplyDraw,
  validateAndApplyPlayCard,
} from './engine';
import {
  DEFAULT_WHOT_HOUSE_RULES,
  WHOT_CARD_NUMBERS,
  type WhotAuthoritativeState,
  type WhotBotDifficulty,
  type WhotCallableShape,
  type WhotCard,
  type WhotCardEffect,
  type WhotHouseRules,
  type WhotPlayMode,
  type WhotPublicPlayer,
  type WhotPublicState,
  type WhotWireMessage,
} from './types';
import { WhotCardBack, WhotCardFace, WhotShapeBadge, WhotShapeGlyph } from './WhotCardView';

interface WhotArenaProps {
  defaultPlayerId: string;
  defaultPlayerName: string;
  onBackToCinema: () => void;
}

type ScreenPhase = 'lobby' | 'playing' | 'result';
type P2PRoleTab = 'host' | 'join';

interface ManualPeerSlot {
  slotId: string;
  seatLabel: string;
  peerUid: string;
  peerName: string;
  status: 'idle' | 'awaiting_answer' | 'connected' | 'reconnecting';
  offerCode: string;
  offerQrUrl: string;
  answerInput: string;
  error: string | null;
}

const RECONNECT_GRACE_MS = 60_000;
const TUTORIAL_KEY = 'tsm_whot_tutorial_v1';

function encodeSdpCode(desc: RTCSessionDescriptionInit): string {
  const json = JSON.stringify({ type: desc.type, sdp: desc.sdp });
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function decodeSdpCode(code: string): RTCSessionDescriptionInit {
  const clean = code.trim();
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as RTCSessionDescriptionInit;
}

function waitForIceComplete(pc: RTCPeerConnection, timeoutMs = 1500): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      pc.removeEventListener('icegatheringstatechange', onChange);
      window.clearTimeout(timer);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

function makeWireMsgId(): string {
  return `wm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

type WhotBooleanRuleKey =
  | 'holdOn'
  | 'pickTwo'
  | 'pickThree'
  | 'suspension'
  | 'generalMarket'
  | 'whotWild'
  | 'allowStackingDefense'
  | 'lastCardPenalty';

const HOUSE_RULE_ITEMS: Array<{
  key: WhotBooleanRuleKey;
  title: string;
  desc: string;
}> = [
  { key: 'holdOn', title: '1 = Hold On', desc: 'Play 1 to take another turn immediately.' },
  { key: 'pickTwo', title: '2 = Pick Two', desc: 'Next player picks 2 cards unless defending.' },
  { key: 'pickThree', title: '5 = Pick Three', desc: 'Next player picks 3 cards unless defending.' },
  { key: 'suspension', title: '8 = Suspension', desc: 'Skips the next player in turn order.' },
  { key: 'generalMarket', title: '14 = General Market', desc: 'Every other player picks 1 card.' },
  { key: 'whotWild', title: '20 = Whot Wild', desc: 'Play anytime (non-penalty) and call any shape.' },
  {
    key: 'allowStackingDefense',
    title: 'Defend & Stack (2 / 5)',
    desc: 'Counter Pick Two with a 2, or Pick Three with a 5.',
  },
  {
    key: 'lastCardPenalty',
    title: 'Last Card / Check Up',
    desc: 'Forget to call Last Card at 1 card and risk a penalty.',
  },
];

export function WhotArena({
  defaultPlayerId,
  defaultPlayerName,
  onBackToCinema,
}: WhotArenaProps) {
  const initialSettings = loadLocalGameSettings(auth.currentUser?.uid, 'whot');
  const [phase, setPhase] = useState<ScreenPhase>('lobby');
  const [playMode, setPlayMode] = useState<WhotPlayMode>('bots');
  const [botPlayerCount, setBotPlayerCount] = useState<2 | 3 | 4>(
    () => initialSettings.whotPlayerCount ?? 2
  );
  const [botDifficulty, setBotDifficulty] = useState<WhotBotDifficulty>(() =>
    toWhotDifficulty(initialSettings.difficulty)
  );
  const [houseRules, setHouseRules] = useState<WhotHouseRules>(() =>
    normalizeWhotHouseRules(initialSettings.whotHouseRules ?? DEFAULT_WHOT_HOUSE_RULES)
  );
  const [showHouseRules, setShowHouseRules] = useState(false);

  const [muted, setMuted] = useState<boolean>(() => !initialSettings.soundEnabled);
  const [vibrationEnabled, setVibrationEnabled] = useState<boolean>(
    () => initialSettings.vibrationEnabled
  );
  const vibrationRef = useRef<boolean>(initialSettings.vibrationEnabled);
  const mutedRef = useRef<boolean>(!initialSettings.soundEnabled);
  const botDifficultyRef = useRef<WhotBotDifficulty>(toWhotDifficulty(initialSettings.difficulty));
  const botPlayerCountRef = useRef<2 | 3 | 4>(initialSettings.whotPlayerCount ?? 2);
  const houseRulesRef = useRef<WhotHouseRules>(
    normalizeWhotHouseRules(initialSettings.whotHouseRules ?? DEFAULT_WHOT_HOUSE_RULES)
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showTutorial, setShowTutorial] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(TUTORIAL_KEY) !== '1';
    } catch {
      return false;
    }
  });

  // Identity
  const [signedInUid, setSignedInUid] = useState<string | null>(() => auth.currentUser?.uid ?? null);
  const [p2pAssignedUid, setP2PAssignedUid] = useState<string | null>(null);
  const [localPeerId] = useState<string>(
    () => defaultPlayerId || `whot_${Math.random().toString(36).slice(2, 9)}`
  );
  const [playerName, setPlayerName] = useState<string>(defaultPlayerName || 'Player');

  const myActorUid =
    playMode === 'online'
      ? signedInUid || localPeerId
      : playMode === 'p2p'
        ? p2pAssignedUid || localPeerId
        : localPeerId;
  const myActorUidRef = useRef(myActorUid);
  myActorUidRef.current = myActorUid;

  // Game State (Clients see publicState + myHand ONLY; Host holds authStateRef)
  const authStateRef = useRef<WhotAuthoritativeState | null>(null);
  const [publicState, setPublicState] = useState<WhotPublicState | null>(null);
  const publicStateRef = useRef<WhotPublicState | null>(null);
  publicStateRef.current = publicState;
  const [myHand, setMyHand] = useState<WhotCard[]>([]);
  const [pendingWhotCard, setPendingWhotCard] = useState<WhotCard | null>(null);
  const [armedLastCard, setArmedLastCard] = useState(false);
  const [actionToast, setActionToast] = useState<string | null>(null);

  // Animations
  const [dealAnimActive, setDealAnimActive] = useState(false);
  const [playAnimActive, setPlayAnimActive] = useState(false);
  const [pickAnimActive, setPickAnimActive] = useState(false);
  const lastAnimSeqRef = useRef<number>(0);

  // Online Firestore Room State
  const [onlineRoomDoc, setOnlineRoomDoc] = useState<GameRoomDocument | null>(null);
  const onlineRoomDocRef = useRef<GameRoomDocument | null>(null);
  onlineRoomDocRef.current = onlineRoomDoc;
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [copiedRoomCode, setCopiedRoomCode] = useState(false);

  const whotVoiceRemoteUids = useMemo(
    () =>
      (onlineRoomDoc?.participants || [])
        .map((p) => p.userId)
        .filter((uid) => Boolean(uid) && uid !== myActorUid),
    [myActorUid, onlineRoomDoc?.participants]
  );

  const voice = useGameVoiceChat({
    enabled: playMode === 'online' && Boolean(onlineRoomDoc?.roomCode),
    gameType: 'whot',
    roomCode: onlineRoomDoc?.roomCode,
    playerId: myActorUid,
    displayName: playerName || 'Player',
    mode: (onlineRoomDoc?.participants.length ?? 2) > 2 ? 'group' : '1on1',
    remoteParticipantUids: whotVoiceRemoteUids,
    participantDirectory: (onlineRoomDoc?.participants || []).map((p) => ({
      uid: p.userId,
      displayName: p.username,
    })),
    matchActive: phase !== 'result' || Boolean(onlineRoomDoc?.roomCode),
  });

  // Offline Hotspot / Wi-Fi / BT WebRTC (iceServers: []) State
  const [p2pRoleTab, setP2PRoleTab] = useState<P2PRoleTab>('host');
  const [p2pError, setP2PError] = useState<string | null>(null);
  const [manualSlots, setManualSlots] = useState<ManualPeerSlot[]>([]);
  const [guestOfferInput, setGuestOfferInput] = useState('');
  const [guestAnswerCode, setGuestAnswerCode] = useState('');
  const [guestAnswerQrUrl, setGuestAnswerQrUrl] = useState('');
  const [guestP2PStatus, setGuestP2PStatus] = useState<'idle' | 'ready' | 'connected' | 'reconnecting'>('idle');
  const [copiedCodeKey, setCopiedCodeKey] = useState<string | null>(null);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());

  // Connection & Timer Refs
  const isHostRef = useRef(false);
  const unsubRoomRef = useRef<(() => void) | null>(null);
  const unsubEventsRef = useRef<(() => void) | null>(null);
  const eventsRoomAttachedRef = useRef<string | null>(null);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const seenWireMsgIdsRef = useRef<Set<string>>(new Set());
  const activeMatchIdRef = useRef<string | null>(null);
  const latestPublicSeqRef = useRef<number>(0);

  // WebRTC multi-peer maps: peerUid -> RTCPeerConnection / RTCDataChannel
  const rtcPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const rtcChannelsRef = useRef<Map<string, RTCDataChannel>>(new Map());
  const pendingIceMapRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const remoteDescSetMapRef = useRef<Map<string, boolean>>(new Map());
  const onlineOfferSentToRef = useRef<Set<string>>(new Set());
  const guestToHostPcRef = useRef<RTCPeerConnection | null>(null);
  const guestToHostChannelRef = useRef<RTCDataChannel | null>(null);
  const lastSeenPingRef = useRef<Map<string, number>>(new Map());
  const botTimerRef = useRef<number | null>(null);

  const webRtcSupported =
    typeof window !== 'undefined' && typeof window.RTCPeerConnection !== 'undefined';

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setSignedInUid(fbUser?.uid ?? null);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const local = loadLocalGameSettings(signedInUid, 'whot');
    const localRules = normalizeWhotHouseRules(local.whotHouseRules);
    const localDiff = toWhotDifficulty(local.difficulty);
    const localCount = local.whotPlayerCount ?? 2;
    mutedRef.current = !local.soundEnabled;
    setMuted(!local.soundEnabled);
    whotAudio.setMuted(!local.soundEnabled);
    vibrationRef.current = local.vibrationEnabled;
    setVibrationEnabled(local.vibrationEnabled);
    botDifficultyRef.current = localDiff;
    setBotDifficulty(localDiff);
    botPlayerCountRef.current = localCount;
    setBotPlayerCount(localCount);
    houseRulesRef.current = localRules;
    setHouseRules(localRules);

    if (!signedInUid) return;
    let cancelled = false;
    void fetchGameSettingsFromFirestore(signedInUid, 'whot').then((remote) => {
      if (cancelled || !remote) return;
      if (remote.updatedAtMs >= local.updatedAtMs) {
        saveLocalGameSettings(signedInUid, remote);
        const remoteRules = normalizeWhotHouseRules(remote.whotHouseRules);
        const remoteDiff = toWhotDifficulty(remote.difficulty);
        const remoteCount = remote.whotPlayerCount ?? 2;
        mutedRef.current = !remote.soundEnabled;
        setMuted(!remote.soundEnabled);
        whotAudio.setMuted(!remote.soundEnabled);
        vibrationRef.current = remote.vibrationEnabled;
        setVibrationEnabled(remote.vibrationEnabled);
        botDifficultyRef.current = remoteDiff;
        setBotDifficulty(remoteDiff);
        botPlayerCountRef.current = remoteCount;
        setBotPlayerCount(remoteCount);
        houseRulesRef.current = remoteRules;
        setHouseRules(remoteRules);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [signedInUid]);

  const applyWhotSettingsUpdate = useCallback(
    (patch: {
      soundEnabled?: boolean;
      vibrationEnabled?: boolean;
      difficulty?: CommonDifficulty;
      whotPlayerCount?: 2 | 3 | 4;
      whotHouseRules?: WhotHouseRules;
    }) => {
      const nextSound = patch.soundEnabled ?? !mutedRef.current;
      const nextVib = patch.vibrationEnabled ?? vibrationRef.current;
      const locked = phase !== 'lobby';
      const nextDiff = locked
        ? fromWhotDifficulty(botDifficultyRef.current)
        : (patch.difficulty ?? fromWhotDifficulty(botDifficultyRef.current));
      const nextPlayerCount = locked
        ? botPlayerCountRef.current
        : (patch.whotPlayerCount ?? botPlayerCountRef.current);
      const nextRules = locked
        ? houseRulesRef.current
        : normalizeWhotHouseRules(patch.whotHouseRules ?? houseRulesRef.current);

      mutedRef.current = !nextSound;
      setMuted(!nextSound);
      whotAudio.setMuted(!nextSound);
      vibrationRef.current = nextVib;
      setVibrationEnabled(nextVib);
      botDifficultyRef.current = toWhotDifficulty(nextDiff);
      setBotDifficulty(botDifficultyRef.current);
      botPlayerCountRef.current = nextPlayerCount;
      setBotPlayerCount(nextPlayerCount);
      houseRulesRef.current = nextRules;
      setHouseRules(nextRules);

      void persistGameSettings(signedInUid, {
        gameId: 'whot',
        soundEnabled: nextSound,
        vibrationEnabled: nextVib,
        difficulty: nextDiff,
        whotPlayerCount: nextPlayerCount,
        whotHouseRules: nextRules,
        updatedAtMs: Date.now(),
      });
    },
    [phase, signedInUid]
  );

  const handleResetWhotSettings = useCallback(() => {
    const def = getDefaultGameSettings('whot');
    applyWhotSettingsUpdate({
      soundEnabled: def.soundEnabled,
      vibrationEnabled: def.vibrationEnabled,
      ...(phase === 'lobby'
        ? {
            difficulty: def.difficulty,
            whotPlayerCount: def.whotPlayerCount ?? 2,
            whotHouseRules: normalizeWhotHouseRules(def.whotHouseRules),
          }
        : {}),
    });
  }, [applyWhotSettingsUpdate, phase]);

  useEffect(() => {
    if (defaultPlayerName && playerName === 'Player') {
      setPlayerName(defaultPlayerName);
    }
  }, [defaultPlayerName, playerName]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTickMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const showNoticeToast = useCallback((msg: string) => {
    setActionToast(msg);
    window.setTimeout(() => {
      setActionToast((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  const toggleMute = () => {
    applyWhotSettingsUpdate({ soundEnabled: muted });
  };

  const dismissTutorial = () => {
    setShowTutorial(false);
    try {
      window.localStorage.setItem(TUTORIAL_KEY, '1');
    } catch {
      // ignore
    }
  };

  const copyWithFeedback = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedCodeKey(key);
      window.setTimeout(() => setCopiedCodeKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      showNoticeToast('Copy failed — please select and copy the code manually.');
    }
  };

  const clearBotTimer = useCallback(() => {
    if (botTimerRef.current !== null) {
      window.clearTimeout(botTimerRef.current);
      botTimerRef.current = null;
    }
  }, []);

  const cleanupConnections = useCallback(() => {
    clearBotTimer();
    try {
      unsubEventsRef.current?.();
    } catch {
      // ignore
    }
    unsubEventsRef.current = null;
    eventsRoomAttachedRef.current = null;

    try {
      unsubRoomRef.current?.();
    } catch {
      // ignore
    }
    unsubRoomRef.current = null;

    for (const ch of rtcChannelsRef.current.values()) {
      try {
        ch.close();
      } catch {
        // ignore
      }
    }
    rtcChannelsRef.current.clear();

    for (const pc of rtcPeersRef.current.values()) {
      try {
        pc.close();
      } catch {
        // ignore
      }
    }
    rtcPeersRef.current.clear();

    try {
      guestToHostChannelRef.current?.close();
    } catch {
      // ignore
    }
    guestToHostChannelRef.current = null;

    try {
      guestToHostPcRef.current?.close();
    } catch {
      // ignore
    }
    guestToHostPcRef.current = null;

    pendingIceMapRef.current.clear();
    remoteDescSetMapRef.current.clear();
    onlineOfferSentToRef.current.clear();
    seenEventIdsRef.current.clear();
    seenWireMsgIdsRef.current.clear();
    lastSeenPingRef.current.clear();
    activeMatchIdRef.current = null;
    latestPublicSeqRef.current = 0;
    lastAnimSeqRef.current = 0;
    setP2PAssignedUid(null);
  }, [clearBotTimer]);

  useEffect(() => {
    return () => {
      cleanupConnections();
    };
  }, [cleanupConnections]);

  // Trigger sound & visual card animations whenever publicState seq advances
  const applyReceivedPublicState = useCallback((nextPublic: WhotPublicState) => {
    if (nextPublic.matchId !== activeMatchIdRef.current) {
      activeMatchIdRef.current = nextPublic.matchId;
      latestPublicSeqRef.current = 0;
      lastAnimSeqRef.current = 0;
      setPendingWhotCard(null);
      setArmedLastCard(false);
    }
    if (nextPublic.seq <= latestPublicSeqRef.current) return;
    latestPublicSeqRef.current = nextPublic.seq;
    setPublicState(nextPublic);

    if (nextPublic.phase === 'finished') {
      setPhase('result');
      whotAudio.playWinFanfare();
      triggerGameVibration(vibrationRef.current, [60, 40, 90]);
    } else {
      setPhase('playing');
    }

    if (nextPublic.seq !== lastAnimSeqRef.current) {
      lastAnimSeqRef.current = nextPublic.seq;
      const kind = nextPublic.lastAction.kind;
      if (kind === 'deal') {
        setDealAnimActive(true);
        whotAudio.playDeal();
        triggerGameVibration(vibrationRef.current, [20, 20, 20]);
        window.setTimeout(() => setDealAnimActive(false), 550);
      } else if (kind === 'play' || kind === 'general_market') {
        setPlayAnimActive(true);
        const eff = nextPublic.lastAction.card
          ? getEffectiveCardEffect(nextPublic.lastAction.card.number, nextPublic.rules)
          : 'none';
        if (eff !== 'none') {
          whotAudio.playSpecialChime();
          triggerGameVibration(vibrationRef.current, [25, 20, 25]);
        } else {
          whotAudio.playCardSnap();
          triggerGameVibration(vibrationRef.current, 18);
        }
        window.setTimeout(() => setPlayAnimActive(false), 380);
      } else if (kind === 'draw' || kind === 'penalty_draw' || kind === 'reshuffle') {
        setPickAnimActive(true);
        whotAudio.playPickCard();
        triggerGameVibration(vibrationRef.current, 15);
        window.setTimeout(() => setPickAnimActive(false), 380);
      } else if (kind === 'last_card') {
        whotAudio.playLastCardAlert();
        triggerGameVibration(vibrationRef.current, [30, 20, 30]);
      } else if (kind === 'forgot_last_card') {
        whotAudio.playPenaltyAlert();
        triggerGameVibration(vibrationRef.current, [50, 30, 50]);
      }
    }
  }, []);

  // Broadcast authoritative publicState + per-player private hand ONLY to each target player
  const broadcastAuthoritativeState = useCallback(
    (authState: WhotAuthoritativeState, targetMode: WhotPlayMode, roomCode?: string) => {
      const pub = extractPublicWhotState(authState);
      const myUid = myActorUidRef.current;

      // Update host's own local UI immediately
      applyReceivedPublicState(pub);
      setMyHand(authState.hands[myUid] ? [...authState.hands[myUid]] : []);

      if (targetMode === 'bots') return;

      const pubMsg: WhotWireMessage = {
        msgId: makeWireMsgId(),
        type: 'whot_public_state',
        state: pub,
      };
      seenWireMsgIdsRef.current.add(pubMsg.msgId);
      const pubJson = JSON.stringify(pubMsg);

      // Send public state to all connected WebRTC channels
      for (const ch of rtcChannelsRef.current.values()) {
        if (ch.readyState === 'open') {
          try {
            ch.send(pubJson);
          } catch {
            // ignore closed channel
          }
        }
      }

      // Send each remote player ONLY their own private hand
      for (const player of authState.players) {
        if (player.isBot || player.uid === myUid) continue;
        const handMsg: WhotWireMessage = {
          msgId: makeWireMsgId(),
          type: 'whot_private_hand',
          targetUid: player.uid,
          matchId: authState.matchId,
          seq: authState.seq,
          hand: authState.hands[player.uid] || [],
        };
        seenWireMsgIdsRef.current.add(handMsg.msgId);
        const handJson = JSON.stringify(handMsg);

        const ch = rtcChannelsRef.current.get(player.uid);
        if (ch && ch.readyState === 'open') {
          try {
            ch.send(handJson);
            continue;
          } catch {
            // fall through to Firestore events fallback in Online mode
          }
        }

        if (targetMode === 'online' && roomCode) {
          void publishGameRoomEvent({
            roomCode,
            gameId: 'whot',
            senderName: playerName,
            kind: 'state',
            payload: handMsg as unknown as Record<string, unknown>,
          }).catch((err) => {
            const { code, message } = extractGameErrorDetails(err);
            console.error(code, message);
          });
        }
      }

      // Always mirror compact public state to Firestore events in Online mode for durability & rejoin
      if (targetMode === 'online' && roomCode) {
        void publishGameRoomEvent({
          roomCode,
          gameId: 'whot',
          senderName: playerName,
          kind: 'state',
          payload: pubMsg as unknown as Record<string, unknown>,
        }).catch((err) => {
          const { code, message } = extractGameErrorDetails(err);
          console.error(code, message);
          setOnlineError(message);
        });
      }
    },
    [applyReceivedPublicState, playerName]
  );

  // Send error back to a specific player (Host -> Client)
  const sendHostErrorToActor = useCallback(
    (targetUid: string, message: string) => {
      const myUid = myActorUidRef.current;
      if (targetUid === myUid) {
        showNoticeToast(message);
        return;
      }
      const errMsg: WhotWireMessage = {
        msgId: makeWireMsgId(),
        type: 'whot_error',
        targetUid,
        message,
      };
      const ch = rtcChannelsRef.current.get(targetUid);
      if (ch && ch.readyState === 'open') {
        try {
          ch.send(JSON.stringify(errMsg));
          return;
        } catch {
          // fallback
        }
      }
      const code = onlineRoomDocRef.current?.roomCode;
      if (playMode === 'online' && code) {
        void publishGameRoomEvent({
          roomCode: code,
          gameId: 'whot',
          senderName: playerName,
          kind: 'state',
          payload: errMsg as unknown as Record<string, unknown>,
        }).catch(() => {});
      }
    },
    [playMode, playerName, showNoticeToast]
  );

  // Host message / intent processor
  const handleHostProcessIntent = useCallback(
    (msg: WhotWireMessage) => {
      if (!isHostRef.current) return;
      const currentAuth = authStateRef.current;

      if (msg.type === 'whot_ping') {
        lastSeenPingRef.current.set(msg.senderUid, Date.now());
        if (currentAuth) {
          const idx = currentAuth.players.findIndex((p) => p.uid === msg.senderUid);
          if (idx >= 0 && !currentAuth.players[idx].connected) {
            const nextPlayers = currentAuth.players.map((p) =>
              p.uid === msg.senderUid
                ? {
                    ...p,
                    connected: true,
                    disconnectedAtMs: null,
                    reconnectDeadlineAtMs: null,
                    skippedByDisconnect: false,
                  }
                : p
            );
            const nextAuth: WhotAuthoritativeState = {
              ...currentAuth,
              seq: currentAuth.seq + 1,
              players: nextPlayers,
            };
            authStateRef.current = nextAuth;
            broadcastAuthoritativeState(nextAuth, playMode, onlineRoomDocRef.current?.roomCode);
          }
        }
        return;
      }

      if (msg.type === 'whot_action_rejoin') {
        lastSeenPingRef.current.set(msg.senderUid, Date.now());
        const cleanName = msg.senderName.trim() || 'Player';
        setManualSlots((prev) =>
          prev.map((s) => (s.peerUid === msg.senderUid ? { ...s, peerName: cleanName } : s))
        );
        if (!currentAuth) return;
        const targetExists = currentAuth.players.some((p) => p.uid === msg.senderUid);
        if (!targetExists) return;
        const nextPlayers = currentAuth.players.map((p) =>
          p.uid === msg.senderUid
            ? {
                ...p,
                name: cleanName,
                connected: true,
                disconnectedAtMs: null,
                reconnectDeadlineAtMs: null,
                skippedByDisconnect: false,
              }
            : p
        );
        const nextAuth: WhotAuthoritativeState = {
          ...currentAuth,
          seq: currentAuth.seq + 1,
          players: nextPlayers,
          lastAction: {
            ...currentAuth.lastAction,
            id: `rejoin_${Date.now()}`,
            summary: `${cleanName} reconnected to the table.`,
            timestampMs: Date.now(),
          },
        };
        authStateRef.current = nextAuth;
        broadcastAuthoritativeState(nextAuth, playMode, onlineRoomDocRef.current?.roomCode);
        return;
      }

      if (!currentAuth) return;

      if (msg.type === 'whot_leave') {
        const now = Date.now();
        const nextPlayers = currentAuth.players.map((p) =>
          p.uid === msg.senderUid
            ? {
                ...p,
                connected: false,
                disconnectedAtMs: now,
                reconnectDeadlineAtMs: now + RECONNECT_GRACE_MS,
              }
            : p
        );
        const nextAuth: WhotAuthoritativeState = {
          ...currentAuth,
          seq: currentAuth.seq + 1,
          players: nextPlayers,
        };
        authStateRef.current = nextAuth;
        broadcastAuthoritativeState(nextAuth, playMode, onlineRoomDocRef.current?.roomCode);
        return;
      }

      if (msg.type === 'whot_action_play') {
        const res = validateAndApplyPlayCard(
          currentAuth,
          msg.senderUid,
          msg.cardId,
          msg.chosenShape,
          msg.declaredLastCard
        );
        if (res.error) {
          sendHostErrorToActor(msg.senderUid, res.error);
          return;
        }
        authStateRef.current = res.state;
        broadcastAuthoritativeState(res.state, playMode, onlineRoomDocRef.current?.roomCode);
        return;
      }

      if (msg.type === 'whot_action_draw') {
        const res = validateAndApplyDraw(currentAuth, msg.senderUid);
        if (res.error) {
          sendHostErrorToActor(msg.senderUid, res.error);
          return;
        }
        authStateRef.current = res.state;
        broadcastAuthoritativeState(res.state, playMode, onlineRoomDocRef.current?.roomCode);
        return;
      }

      if (msg.type === 'whot_action_last_card') {
        const res = validateAndApplyCallLastCard(currentAuth, msg.senderUid);
        if (res.error) {
          sendHostErrorToActor(msg.senderUid, res.error);
          return;
        }
        authStateRef.current = res.state;
        broadcastAuthoritativeState(res.state, playMode, onlineRoomDocRef.current?.roomCode);
        return;
      }

      if (msg.type === 'whot_action_catch') {
        const res = validateAndApplyCatchForgotLastCard(
          currentAuth,
          msg.senderUid,
          msg.targetUid
        );
        if (res.error) {
          sendHostErrorToActor(msg.senderUid, res.error);
          return;
        }
        authStateRef.current = res.state;
        broadcastAuthoritativeState(res.state, playMode, onlineRoomDocRef.current?.roomCode);
      }
    },
    [broadcastAuthoritativeState, playMode, sendHostErrorToActor]
  );

  const handleIncomingWireMessageRef = useRef<(rawJson: string) => void>(() => {});
  handleIncomingWireMessageRef.current = (rawJson: string) => {
    let parsed: WhotWireMessage;
    try {
      parsed = JSON.parse(rawJson) as WhotWireMessage;
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object' || !parsed.msgId) return;
    if (seenWireMsgIdsRef.current.has(parsed.msgId)) return;
    seenWireMsgIdsRef.current.add(parsed.msgId);

    const myUid = myActorUidRef.current;

    if (parsed.type === 'whot_assign_seat') {
      myActorUidRef.current = parsed.seatUid;
      setP2PAssignedUid(parsed.seatUid);
      const guestCh = guestToHostChannelRef.current;
      if (guestCh && guestCh.readyState === 'open') {
        const rejoinMsg: WhotWireMessage = {
          msgId: makeWireMsgId(),
          type: 'whot_action_rejoin',
          senderUid: parsed.seatUid,
          senderName: playerName.trim() || 'Guest',
        };
        try {
          guestCh.send(JSON.stringify(rejoinMsg));
        } catch {
          // ignore
        }
      }
      return;
    }

    if (parsed.type === 'whot_public_state') {
      applyReceivedPublicState(parsed.state);
      return;
    }

    if (parsed.type === 'whot_private_hand') {
      if (parsed.targetUid === myUid) {
        setMyHand(Array.isArray(parsed.hand) ? parsed.hand : []);
      }
      return;
    }

    if (parsed.type === 'whot_error') {
      if (parsed.targetUid === myUid) {
        showNoticeToast(parsed.message);
      }
      return;
    }

    if (isHostRef.current) {
      if (!authStateRef.current && parsed.type !== 'whot_action_rejoin' && parsed.type !== 'whot_ping') {
        return;
      }
      handleHostProcessIntent(parsed);
    }
  };

  // Mark a remote peer disconnected on Host (starts 60s Reconnecting timer)
  const markPeerDisconnectedOnHost = useCallback(
    (peerUid: string) => {
      if (!isHostRef.current) return;
      const cur = authStateRef.current;
      if (!cur || cur.phase !== 'playing') return;
      const existing = cur.players.find((p) => p.uid === peerUid);
      if (!existing || !existing.connected) return;

      const now = Date.now();
      const nextPlayers = cur.players.map((p) =>
        p.uid === peerUid
          ? {
              ...p,
              connected: false,
              disconnectedAtMs: now,
              reconnectDeadlineAtMs: now + RECONNECT_GRACE_MS,
            }
          : p
      );
      const nextAuth: WhotAuthoritativeState = {
        ...cur,
        seq: cur.seq + 1,
        players: nextPlayers,
      };
      authStateRef.current = nextAuth;
      broadcastAuthoritativeState(nextAuth, playMode, onlineRoomDocRef.current?.roomCode);
    },
    [broadcastAuthoritativeState, playMode]
  );

  // Host 60s Reconnect Watcher: auto-skips disconnected player once 60s expires so others continue
  useEffect(() => {
    if (!isHostRef.current || playMode === 'bots') return;
    const id = window.setInterval(() => {
      const cur = authStateRef.current;
      if (!cur || cur.phase !== 'playing') return;
      const now = Date.now();

      let changed = false;
      let nextTurnUid = cur.currentTurnUid;
      let skippedName = '';

      const nextPlayers = cur.players.map((p) => {
        if (!p.connected && !p.skippedByDisconnect && p.reconnectDeadlineAtMs && now >= p.reconnectDeadlineAtMs) {
          changed = true;
          skippedName = p.name;
          return { ...p, skippedByDisconnect: true };
        }
        return p;
      });

      if (!changed) return;

      const turnPlayer = nextPlayers.find((p) => p.uid === nextTurnUid);
      if (turnPlayer?.skippedByDisconnect) {
        nextTurnUid = getNextPlayerUid(nextPlayers, nextTurnUid, 1);
      }

      const nextAuth: WhotAuthoritativeState = {
        ...cur,
        seq: cur.seq + 1,
        players: nextPlayers,
        currentTurnUid: nextTurnUid,
        lastAction: {
          id: `skip_${now}`,
          actorUid: cur.players[0]?.uid || '',
          actorName: skippedName || 'Player',
          kind: 'skip_disconnected',
          summary: `${skippedName || 'Disconnected player'} timed out after 60s — turns will be skipped until they rejoin.`,
          timestampMs: now,
        },
      };
      authStateRef.current = nextAuth;
      broadcastAuthoritativeState(nextAuth, playMode, onlineRoomDocRef.current?.roomCode);
    }, 1000);
    return () => window.clearInterval(id);
  }, [broadcastAuthoritativeState, playMode]);

  // Lightweight heartbeat ping over open WebRTC DataChannel
  useEffect(() => {
    if (playMode === 'bots' || phase !== 'playing') return;
    const id = window.setInterval(() => {
      const pingMsg: WhotWireMessage = {
        msgId: makeWireMsgId(),
        type: 'whot_ping',
        senderUid: myActorUidRef.current,
        ts: Date.now(),
      };
      const json = JSON.stringify(pingMsg);
      if (!isHostRef.current && guestToHostChannelRef.current?.readyState === 'open') {
        try {
          guestToHostChannelRef.current.send(json);
        } catch {
          // ignore
        }
      }
      for (const ch of rtcChannelsRef.current.values()) {
        if (ch.readyState === 'open') {
          try {
            ch.send(json);
          } catch {
            // ignore
          }
        }
      }
    }, 5000);
    return () => window.clearInterval(id);
  }, [phase, playMode]);

  // Send client action (if Host -> process locally; if Guest -> send over WebRTC + Firestore fallback)
  const dispatchPlayerIntent = useCallback(
    (msg: WhotWireMessage) => {
      if (isHostRef.current) {
        seenWireMsgIdsRef.current.add(msg.msgId);
        handleHostProcessIntent(msg);
        return;
      }

      const json = JSON.stringify(msg);
      const guestCh = guestToHostChannelRef.current;
      if (guestCh && guestCh.readyState === 'open') {
        try {
          guestCh.send(json);
          if (playMode === 'p2p') return;
        } catch {
          // fallback below in online mode
        }
      }

      if (playMode === 'online' && onlineRoomDocRef.current?.roomCode) {
        void publishGameRoomEvent({
          roomCode: onlineRoomDocRef.current.roomCode,
          gameId: 'whot',
          senderName: playerName,
          kind: 'state',
          payload: msg as unknown as Record<string, unknown>,
        }).catch((err) => {
          const { code, message } = extractGameErrorDetails(err);
          console.error(code, message);
          showNoticeToast(message);
        });
      } else if (playMode === 'p2p') {
        showNoticeToast('Connection to host is temporarily paused. Trying to reconnect...');
      }
    },
    [handleHostProcessIntent, playMode, playerName, showNoticeToast]
  );

  // ============================================================================
  // MODE 1: OFFLINE VS AI BOTS (2-4 PLAYERS)
  // ============================================================================
  const startBotMatch = (
    roundNum = 1,
    carryWins?: Record<string, number>,
    carryPoints?: Record<string, number>
  ) => {
    whotAudio.unlock();
    cleanupConnections();
    isHostRef.current = true;
    setPlayMode('bots');

    const botNames = ['Ada (Bot)', 'Chidi (Bot)', 'Zainab (Bot)'];
    const players = [
      {
        uid: myActorUid,
        name: playerName.trim() || 'You',
        isBot: false,
        sessionWins: carryWins?.[myActorUid] ?? 0,
        cumulativePoints: carryPoints?.[myActorUid] ?? 0,
      },
      ...Array.from({ length: botPlayerCount - 1 }, (_, i) => {
        const botUid = `bot_${i + 1}`;
        return {
          uid: botUid,
          name: botNames[i],
          isBot: true,
          sessionWins: carryWins?.[botUid] ?? 0,
          cumulativePoints: carryPoints?.[botUid] ?? 0,
        };
      }),
    ];

    const initial = createInitialWhotMatch({
      players,
      rules: normalizeWhotHouseRules(houseRules),
      roundNumber: roundNum,
    });
    authStateRef.current = initial;
    setArmedLastCard(false);
    setPendingWhotCard(null);
    broadcastAuthoritativeState(initial, 'bots');
  };

  // Bot turn runner
  useEffect(() => {
    clearBotTimer();
    if (playMode !== 'bots' || phase !== 'playing' || !publicState) return;
    if (publicState.phase !== 'playing') return;
    const activePlayer = publicState.players.find((p) => p.uid === publicState.currentTurnUid);
    if (!activePlayer || !activePlayer.isBot) return;

    botTimerRef.current = window.setTimeout(() => {
      const authState = authStateRef.current;
      if (!authState || authState.phase !== 'playing') return;
      const botUid = authState.currentTurnUid;
      const botHand = authState.hands[botUid] || [];
      const pub = extractPublicWhotState(authState);
      const decision = chooseBotWhotAction(botHand, pub, botDifficulty);

      if (decision.type === 'play') {
        const res = validateAndApplyPlayCard(
          authState,
          botUid,
          decision.card.id,
          decision.chosenShape,
          decision.declaredLastCard
        );
        authStateRef.current = res.state;
        broadcastAuthoritativeState(res.state, 'bots');
      } else {
        const res = validateAndApplyDraw(authState, botUid);
        authStateRef.current = res.state;
        broadcastAuthoritativeState(res.state, 'bots');
      }
    }, 820);

    return () => clearBotTimer();
  }, [playMode, phase, publicState, botDifficulty, clearBotTimer, broadcastAuthoritativeState]);

  // ============================================================================
  // MODE 2: ONLINE MULTIPLAYER (FIRESTORE gameRooms + events + multi-peer WebRTC)
  // ============================================================================
  const sendOnlineSignalEvent = useCallback(
    async (roomCode: string, payload: Record<string, unknown>) => {
      try {
        await publishGameRoomEvent({
          roomCode,
          gameId: 'whot',
          senderName: playerName,
          kind: 'signal',
          payload,
        });
      } catch (err) {
        const { code, message } = extractGameErrorDetails(err);
        console.error(code, message);
      }
    },
    [playerName]
  );

  const ensureOnlinePeerOffer = useCallback(
    async (roomCode: string, hostUid: string, guestUid: string) => {
      if (!webRtcSupported || onlineOfferSentToRef.current.has(guestUid)) return;
      onlineOfferSentToRef.current.add(guestUid);

      try {
        const iceServers = await fetchGameIceServers();
        const pc = new RTCPeerConnection({ iceServers });
        attachWebRtcIceDiagnostics(pc, `whot-host-${roomCode}`);
        rtcPeersRef.current.set(guestUid, pc);

        const dc = pc.createDataChannel(`whot-${guestUid}`, { ordered: true });
        rtcChannelsRef.current.set(guestUid, dc);

        dc.onopen = () => {
          lastSeenPingRef.current.set(guestUid, Date.now());
          const cur = authStateRef.current;
          if (cur) {
            broadcastAuthoritativeState(cur, 'online', roomCode);
          }
        };
        dc.onclose = () => markPeerDisconnectedOnHost(guestUid);
        dc.onmessage = (ev) => {
          if (typeof ev.data === 'string') handleIncomingWireMessageRef.current(ev.data);
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
            markPeerDisconnectedOnHost(guestUid);
          }
        };

        pc.onicecandidate = (ev) => {
          if (!ev.candidate) return;
          void sendOnlineSignalEvent(roomCode, {
            signalType: 'whot_ice',
            fromUid: hostUid,
            toUid: guestUid,
            candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate,
          });
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        void sendOnlineSignalEvent(roomCode, {
          signalType: 'whot_offer',
          fromUid: hostUid,
          toUid: guestUid,
          sdp: { type: offer.type, sdp: offer.sdp },
        });
      } catch (err) {
        console.error('whot/online-offer-error', err);
      }
    },
    [broadcastAuthoritativeState, markPeerDisconnectedOnHost, sendOnlineSignalEvent, webRtcSupported]
  );

  const handleOnlineSignalEvent = useCallback(
    async (ev: GameRoomEventRecord, roomCode: string, myUid: string) => {
      if (!webRtcSupported || ev.senderUid === myUid) return;
      let sig: {
        signalType?: string;
        fromUid?: string;
        toUid?: string;
        sdp?: RTCSessionDescriptionInit;
        candidate?: RTCIceCandidateInit;
      };
      try {
        sig = JSON.parse(ev.payloadJson);
      } catch {
        return;
      }
      if (sig.toUid && sig.toUid !== myUid) return;

      const peerKey = sig.fromUid || ev.senderUid;
      try {
        if (sig.signalType === 'whot_offer' && sig.sdp && !isHostRef.current) {
          const oldPc = guestToHostPcRef.current;
          if (oldPc) {
            try {
              oldPc.close();
            } catch {
              // ignore
            }
          }
          const iceServers = await fetchGameIceServers();
          const pc = new RTCPeerConnection({ iceServers });
          attachWebRtcIceDiagnostics(pc, `whot-guest-${roomCode}`);
          guestToHostPcRef.current = pc;

          pc.ondatachannel = (dEv) => {
            const dc = dEv.channel;
            guestToHostChannelRef.current = dc;
            dc.onmessage = (mEv) => {
              if (typeof mEv.data === 'string') handleIncomingWireMessageRef.current(mEv.data);
            };
          };
          pc.onicecandidate = (cEv) => {
            if (!cEv.candidate) return;
            void sendOnlineSignalEvent(roomCode, {
              signalType: 'whot_ice',
              fromUid: myUid,
              toUid: peerKey,
              candidate: cEv.candidate.toJSON ? cEv.candidate.toJSON() : cEv.candidate,
            });
          };

          await pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
          remoteDescSetMapRef.current.set(peerKey, true);
          const queued = pendingIceMapRef.current.get(peerKey) || [];
          pendingIceMapRef.current.delete(peerKey);
          for (const c of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await sendOnlineSignalEvent(roomCode, {
            signalType: 'whot_answer',
            fromUid: myUid,
            toUid: peerKey,
            sdp: { type: answer.type, sdp: answer.sdp },
          });
        } else if (sig.signalType === 'whot_answer' && sig.sdp && isHostRef.current) {
          const pc = rtcPeersRef.current.get(peerKey);
          if (!pc) return;
          await pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
          remoteDescSetMapRef.current.set(peerKey, true);
          const queued = pendingIceMapRef.current.get(peerKey) || [];
          pendingIceMapRef.current.delete(peerKey);
          for (const c of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }
        } else if (sig.signalType === 'whot_ice' && sig.candidate) {
          const pc = isHostRef.current
            ? rtcPeersRef.current.get(peerKey)
            : guestToHostPcRef.current;
          if (pc && remoteDescSetMapRef.current.get(peerKey)) {
            await pc.addIceCandidate(new RTCIceCandidate(sig.candidate)).catch(() => {});
          } else {
            const arr = pendingIceMapRef.current.get(peerKey) || [];
            arr.push(sig.candidate);
            pendingIceMapRef.current.set(peerKey, arr);
          }
        }
      } catch (err) {
        console.error('whot/online-signal-error', err);
      }
    },
    [sendOnlineSignalEvent, webRtcSupported]
  );

  const attachOnlineRoomListeners = useCallback(
    (initialDoc: GameRoomDocument) => {
      const myUid = auth.currentUser?.uid;
      if (!myUid) {
        setOnlineError('Please sign in to your Temple Cinema account to play Online Whot.');
        return;
      }

      cleanupConnections();
      const amHost = initialDoc.hostUserId === myUid;
      isHostRef.current = amHost;
      setPlayMode('online');
      setOnlineRoomDoc(initialDoc);

      const ensureEvents = (roomDoc: GameRoomDocument) => {
        if (!roomDoc.participantUids.includes(myUid)) return;
        if (unsubEventsRef.current && eventsRoomAttachedRef.current === roomDoc.roomCode) return;

        eventsRoomAttachedRef.current = roomDoc.roomCode;
        unsubEventsRef.current = subscribeGameRoomEvents(
          roomDoc.roomCode,
          (events) => {
            for (const ev of events) {
              if (seenEventIdsRef.current.has(ev.eventId)) continue;
              seenEventIdsRef.current.add(ev.eventId);

              if (ev.kind === 'signal') {
                void handleOnlineSignalEvent(ev, roomDoc.roomCode, myUid);
              } else if (ev.kind === 'state') {
                handleIncomingWireMessageRef.current(ev.payloadJson);
              }
            }
          },
          (err) => {
            console.error(err.code, err.message);
            setOnlineError(`Room sync error (${err.code}): ${err.message}`);
          }
        );
      };

      const onRoomSnap = (roomDoc: GameRoomDocument | null) => {
        if (!roomDoc) {
          setOnlineRoomDoc(null);
          setPublicState(null);
          setPhase('lobby');
          setOnlineError('Room was closed by the host.');
          cleanupConnections();
          return;
        }

        setOnlineRoomDoc(roomDoc);
        ensureEvents(roomDoc);

        if (amHost) {
          for (const uid of roomDoc.participantUids) {
            if (uid !== myUid) {
              void ensureOnlinePeerOffer(roomDoc.roomCode, myUid, uid);
            }
          }
          // Detect voluntary departure from participantUids during active match
          const curAuth = authStateRef.current;
          if (curAuth && curAuth.phase === 'playing') {
            for (const p of curAuth.players) {
              if (!p.isBot && !roomDoc.participantUids.includes(p.uid)) {
                markPeerDisconnectedOnHost(p.uid);
              }
            }
          }
        }
      };

      unsubRoomRef.current = subscribeGameRoom(
        initialDoc.roomCode,
        onRoomSnap,
        (err) => {
          console.error(err.code, err.message);
          setOnlineError(`Room listener error (${err.code}): ${err.message}`);
        }
      );

      onRoomSnap(initialDoc);
    },
    [
      cleanupConnections,
      ensureOnlinePeerOffer,
      handleOnlineSignalEvent,
      markPeerDisconnectedOnHost,
    ]
  );

  const handleOnlineCreateRoom = async () => {
    setOnlineError(null);
    setOnlineBusy(true);
    try {
      const created = await createGameRoom({
        gameId: 'whot',
        hostName: playerName.trim() || 'Host',
        transport: 'online',
      });
      attachOnlineRoomListeners(created);
    } catch (err) {
      const { code, message } = extractGameErrorDetails(err);
      console.error(code, message);
      if (code === 'permission-denied') {
        setOnlineError(
          'Firestore denied creating a Whot room (permission-denied). Confirm you are signed in and "whot" is added to allowed gameId values in firestore.rules.'
        );
      } else {
        setOnlineError(message);
      }
    } finally {
      setOnlineBusy(false);
    }
  };

  const handleOnlineJoinRoom = async () => {
    setOnlineError(null);
    setOnlineBusy(true);
    try {
      const cleanCode = normalizeGameRoomCode(joinCodeInput);
      const joined = await joinGameRoom({
        roomCode: cleanCode,
        expectedGameId: 'whot',
        playerName: playerName.trim() || 'Player',
        transport: 'online',
        maxPlayers: 4,
      });
      attachOnlineRoomListeners(joined);
      // Announce rejoin in case a match is already underway
      if (joined.hostUserId !== auth.currentUser?.uid) {
        const rejoinMsg: WhotWireMessage = {
          msgId: makeWireMsgId(),
          type: 'whot_action_rejoin',
          senderUid: auth.currentUser?.uid || myActorUid,
          senderName: playerName.trim() || 'Player',
        };
        void publishGameRoomEvent({
          roomCode: joined.roomCode,
          gameId: 'whot',
          senderName: playerName.trim() || 'Player',
          kind: 'state',
          payload: rejoinMsg as unknown as Record<string, unknown>,
        }).catch(() => {});
      }
    } catch (err) {
      const { code, message } = extractGameErrorDetails(err);
      console.error(code, message);
      setOnlineError(message);
    } finally {
      setOnlineBusy(false);
    }
  };

  const handleOnlineHostStartMatch = (
    carryWins?: Record<string, number>,
    carryPoints?: Record<string, number>,
    roundNumOverride?: number
  ) => {
    if (!onlineRoomDoc || !isHostRef.current) return;
    if (onlineRoomDoc.participants.length < 2) {
      setOnlineError('Need at least 2 players in the room to deal cards.');
      return;
    }
    whotAudio.unlock();
    const players = onlineRoomDoc.participants.slice(0, 4).map((p) => ({
      uid: p.userId,
      name: p.username,
      isBot: false,
      sessionWins: carryWins?.[p.userId] ?? 0,
      cumulativePoints: carryPoints?.[p.userId] ?? 0,
    }));
    const initial = createInitialWhotMatch({
      players,
      rules: normalizeWhotHouseRules(houseRules),
      roundNumber: roundNumOverride ?? (publicState?.roundNumber || 0) + 1,
    });
    authStateRef.current = initial;
    setArmedLastCard(false);
    setPendingWhotCard(null);
    broadcastAuthoritativeState(initial, 'online', onlineRoomDoc.roomCode);
  };

  // ============================================================================
  // MODE 3: HOTSPOT / WI-FI / BLUETOOTH TETHERING / CODE (Offline WebRTC, iceServers: [])
  // ============================================================================
  const createManualHostSlot = async () => {
    setP2PError(null);
    if (!webRtcSupported) {
      setP2PError(
        'Offline Hotspot/Wi-Fi WebRTC is not supported on this browser. Try Chrome, Edge, or Safari over local Wi-Fi, or play Online / Vs AI Bots.'
      );
      return;
    }
    if (manualSlots.length >= 3) {
      setP2PError('Maximum 4 players total (Host + 3 guests).');
      return;
    }

    isHostRef.current = true;
    setPlayMode('p2p');

    const seatIdx = manualSlots.length + 2;
    const slotId = `slot_${Date.now()}_${seatIdx}`;
    const peerUid = `p2p_seat_${seatIdx}_${Math.random().toString(36).slice(2, 6)}`;

    try {
      // Strictly local iceServers: [] so offline Hotspot / Wi-Fi / BT tethering works without internet
      const pc = new RTCPeerConnection({ iceServers: [] });
      rtcPeersRef.current.set(peerUid, pc);

      const dc = pc.createDataChannel(`whot-local-${seatIdx}`, { ordered: true });
      rtcChannelsRef.current.set(peerUid, dc);

      dc.onopen = () => {
        lastSeenPingRef.current.set(peerUid, Date.now());
        const assignMsg: WhotWireMessage = {
          msgId: makeWireMsgId(),
          type: 'whot_assign_seat',
          seatUid: peerUid,
        };
        try {
          dc.send(JSON.stringify(assignMsg));
        } catch {
          // ignore
        }
        setManualSlots((prev) =>
          prev.map((s) => (s.slotId === slotId ? { ...s, status: 'connected', error: null } : s))
        );
        const cur = authStateRef.current;
        if (cur) {
          broadcastAuthoritativeState(cur, 'p2p');
        }
      };
      dc.onclose = () => {
        setManualSlots((prev) =>
          prev.map((s) =>
            s.slotId === slotId && s.status === 'connected' ? { ...s, status: 'reconnecting' } : s
          )
        );
        markPeerDisconnectedOnHost(peerUid);
      };
      dc.onmessage = (ev) => {
        if (typeof ev.data === 'string') handleIncomingWireMessageRef.current(ev.data);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
          setManualSlots((prev) =>
            prev.map((s) =>
              s.slotId === slotId && s.status === 'connected'
                ? { ...s, status: 'reconnecting' }
                : s
            )
          );
          markPeerDisconnectedOnHost(peerUid);
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceComplete(pc, 1200);
      if (!pc.localDescription) {
        throw new Error('Could not generate local Offer code.');
      }

      const offerCode = encodeSdpCode(pc.localDescription);
      const qrUrl = await QRCode.toDataURL(offerCode, {
        width: 220,
        margin: 1,
        color: { dark: '#09090B', light: '#FAF5EB' },
      }).catch(() => '');

      setManualSlots((prev) => [
        ...prev,
        {
          slotId,
          seatLabel: `Player ${seatIdx}`,
          peerUid,
          peerName: `Player ${seatIdx}`,
          status: 'awaiting_answer',
          offerCode,
          offerQrUrl: qrUrl,
          answerInput: '',
          error: null,
        },
      ]);
    } catch (err) {
      const { code, message } = extractGameErrorDetails(err);
      console.error(code, message);
      setP2PError(message || 'Unable to prepare local WebRTC seat.');
    }
  };

  const applyManualAnswerForSlot = async (slotId: string) => {
    const slot = manualSlots.find((s) => s.slotId === slotId);
    if (!slot) return;
    const pc = rtcPeersRef.current.get(slot.peerUid);
    if (!pc || !slot.answerInput.trim()) {
      setManualSlots((prev) =>
        prev.map((s) =>
          s.slotId === slotId ? { ...s, error: 'Paste the Guest Answer code first.' } : s
        )
      );
      return;
    }

    try {
      const answerDesc = decodeSdpCode(slot.answerInput);
      await pc.setRemoteDescription(new RTCSessionDescription(answerDesc));
      setManualSlots((prev) =>
        prev.map((s) => (s.slotId === slotId ? { ...s, error: null } : s))
      );
    } catch (err) {
      console.error('whot/p2p-invalid-answer', err);
      setManualSlots((prev) =>
        prev.map((s) =>
          s.slotId === slotId
            ? { ...s, error: 'Invalid Answer code. Copy the full reply code from the guest.' }
            : s
        )
      );
    }
  };

  const handleGuestGenerateP2PAnswer = async () => {
    setP2PError(null);
    if (!webRtcSupported) {
      setP2PError(
        'Offline Hotspot/Wi-Fi WebRTC is not supported in this browser. Try Chrome or Edge.'
      );
      return;
    }
    if (!guestOfferInput.trim()) {
      setP2PError('Paste the Host Offer code first.');
      return;
    }

    cleanupConnections();
    isHostRef.current = false;
    setPlayMode('p2p');

    try {
      const pc = new RTCPeerConnection({ iceServers: [] });
      guestToHostPcRef.current = pc;

      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        guestToHostChannelRef.current = dc;
        dc.onopen = () => {
          setGuestP2PStatus('connected');
        };
        dc.onclose = () => {
          setGuestP2PStatus((cur) => (cur === 'connected' ? 'reconnecting' : cur));
        };
        dc.onmessage = (mEv) => {
          if (typeof mEv.data === 'string') handleIncomingWireMessageRef.current(mEv.data);
        };
      };

      const offerDesc = decodeSdpCode(guestOfferInput);
      await pc.setRemoteDescription(new RTCSessionDescription(offerDesc));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceComplete(pc, 1200);
      if (!pc.localDescription) {
        throw new Error('Could not generate local Answer code.');
      }

      const answerCode = encodeSdpCode(pc.localDescription);
      const qrUrl = await QRCode.toDataURL(answerCode, {
        width: 220,
        margin: 1,
        color: { dark: '#09090B', light: '#FAF5EB' },
      }).catch(() => '');

      setGuestAnswerCode(answerCode);
      setGuestAnswerQrUrl(qrUrl);
      setGuestP2PStatus('ready');
    } catch (err) {
      console.error('whot/p2p-invalid-offer', err);
      setP2PError('Invalid Offer code. Ask the Host to copy the full code again.');
    }
  };

  const handleP2PHostStartMatch = (
    carryWins?: Record<string, number>,
    carryPoints?: Record<string, number>,
    roundNumOverride?: number
  ) => {
    const connectedSlots = manualSlots.filter((s) => s.status === 'connected');
    if (connectedSlots.length === 0) {
      setP2PError('Connect at least 1 guest device before dealing.');
      return;
    }
    whotAudio.unlock();
    isHostRef.current = true;
    const players = [
      {
        uid: myActorUid,
        name: playerName.trim() || 'Host',
        isBot: false,
        sessionWins: carryWins?.[myActorUid] ?? 0,
        cumulativePoints: carryPoints?.[myActorUid] ?? 0,
      },
      ...connectedSlots.slice(0, 3).map((s) => ({
        uid: s.peerUid,
        name: s.peerName,
        isBot: false,
        sessionWins: carryWins?.[s.peerUid] ?? 0,
        cumulativePoints: carryPoints?.[s.peerUid] ?? 0,
      })),
    ];

    const initial = createInitialWhotMatch({
      players,
      rules: normalizeWhotHouseRules(houseRules),
      roundNumber: roundNumOverride ?? (publicState?.roundNumber || 0) + 1,
    });
    authStateRef.current = initial;
    setArmedLastCard(false);
    setPendingWhotCard(null);
    broadcastAuthoritativeState(initial, 'p2p');
  };

  // ============================================================================
  // PLAYER INTERACTIONS DURING ACTIVE MATCH
  // ============================================================================
  const isMyTurn = Boolean(
    phase === 'playing' && publicState?.phase === 'playing' && publicState.currentTurnUid === myActorUid
  );

  const playableIds = useMemo(() => {
    if (!publicState || !isMyTurn) return new Set<string>();
    const list = getPlayableWhotCards(
      myHand,
      publicState.topCard,
      publicState.calledShape,
      publicState.pendingPenalty,
      publicState.rules
    );
    return new Set(list.map((c) => c.id));
  }, [publicState, isMyTurn, myHand]);

  const myPublicPlayer: WhotPublicPlayer | undefined = useMemo(
    () => publicState?.players.find((p) => p.uid === myActorUid),
    [publicState, myActorUid]
  );

  const handleCardClick = (card: WhotCard) => {
    if (!isMyTurn || !publicState) return;
    if (!playableIds.has(card.id)) {
      const wildNumbers = WHOT_CARD_NUMBERS.filter(
        (n) => getEffectiveCardEffect(n, publicState.rules) === 'whot_wild'
      );
      showNoticeToast(
        publicState.pendingPenalty
          ? `Pick ${publicState.pendingPenalty.count} or defend with a matching card.`
          : publicState.calledShape
            ? wildNumbers.length > 0
              ? `Match ${WHOT_SHAPE_LABELS[publicState.calledShape]} or play Whot (${wildNumbers.join('/')}).`
              : `Match ${WHOT_SHAPE_LABELS[publicState.calledShape]}.`
            : `Match ${WHOT_SHAPE_LABELS[publicState.topCard.shape]} or ${publicState.topCard.number}.`
      );
      return;
    }

    whotAudio.unlock();

    // Playing Whot wild card while having > 1 card -> prompt shape choice
    if (
      getEffectiveCardEffect(card.number, publicState.rules) === 'whot_wild' &&
      myHand.length > 1
    ) {
      setPendingWhotCard(card);
      return;
    }

    const declared = armedLastCard || Boolean(myPublicPlayer?.saidLastCard);
    setArmedLastCard(false);
    dispatchPlayerIntent({
      msgId: makeWireMsgId(),
      type: 'whot_action_play',
      senderUid: myActorUid,
      cardId: card.id,
      declaredLastCard: declared,
    });
  };

  const handleConfirmWhotShape = (shape: WhotCallableShape) => {
    if (!pendingWhotCard) return;
    const card = pendingWhotCard;
    setPendingWhotCard(null);
    const declared = armedLastCard || Boolean(myPublicPlayer?.saidLastCard);
    setArmedLastCard(false);
    dispatchPlayerIntent({
      msgId: makeWireMsgId(),
      type: 'whot_action_play',
      senderUid: myActorUid,
      cardId: card.id,
      chosenShape: shape,
      declaredLastCard: declared,
    });
  };

  const handleDrawFromMarket = () => {
    if (!isMyTurn) return;
    whotAudio.unlock();
    setArmedLastCard(false);
    dispatchPlayerIntent({
      msgId: makeWireMsgId(),
      type: 'whot_action_draw',
      senderUid: myActorUid,
    });
  };

  const handleCallLastCard = () => {
    whotAudio.unlock();
    whotAudio.playLastCardAlert();
    if (myHand.length === 2) {
      setArmedLastCard(true);
      showNoticeToast('Last Card armed! Play your card now.');
    } else if (myHand.length === 1) {
      dispatchPlayerIntent({
        msgId: makeWireMsgId(),
        type: 'whot_action_last_card',
        senderUid: myActorUid,
      });
    }
  };

  const handleCatchOpponent = (targetUid: string) => {
    whotAudio.unlock();
    dispatchPlayerIntent({
      msgId: makeWireMsgId(),
      type: 'whot_action_catch',
      senderUid: myActorUid,
      targetUid,
    });
  };

  const handlePlayAgain = () => {
    if (!publicState) return;
    const isLowestSeriesActive =
      publicState.rules.winCondition === 'lowest_points' && !publicState.isSeriesComplete;
    const carryWins: Record<string, number> = {};
    const carryPoints: Record<string, number> = {};
    for (const p of publicState.players) {
      carryWins[p.uid] = p.sessionWins;
      carryPoints[p.uid] = isLowestSeriesActive ? p.cumulativePoints ?? 0 : 0;
    }
    const nextRound = isLowestSeriesActive
      ? publicState.roundNumber + 1
      : publicState.rules.winCondition === 'lowest_points'
        ? 1
        : publicState.roundNumber + 1;

    if (playMode === 'bots') {
      startBotMatch(nextRound, carryWins, carryPoints);
    } else if (playMode === 'online' && isHostRef.current) {
      handleOnlineHostStartMatch(carryWins, carryPoints, nextRound);
    } else if (playMode === 'p2p' && isHostRef.current) {
      handleP2PHostStartMatch(carryWins, carryPoints, nextRound);
    }
  };

  const handleLeaveToLobby = () => {
    const code = onlineRoomDocRef.current?.roomCode;
    if (playMode === 'online' && code) {
      if (publicStateRef.current?.phase === 'playing' && !isHostRef.current) {
        const leaveMsg: WhotWireMessage = {
          msgId: makeWireMsgId(),
          type: 'whot_leave',
          senderUid: myActorUid,
        };
        void publishGameRoomEvent({
          roomCode: code,
          gameId: 'whot',
          senderName: playerName,
          kind: 'state',
          payload: leaveMsg as unknown as Record<string, unknown>,
        }).catch(() => {});
      }
      void leaveOrDeleteGameRoom(code);
    }
    cleanupConnections();
    authStateRef.current = null;
    setOnlineRoomDoc(null);
    setManualSlots([]);
    setGuestAnswerCode('');
    setGuestAnswerQrUrl('');
    setGuestP2PStatus('idle');
    setPublicState(null);
    setMyHand([]);
    setPendingWhotCard(null);
    setArmedLastCard(false);
    setPhase('lobby');
  };

  const opponents = useMemo(() => {
    if (!publicState) return [];
    const myIdx = publicState.players.findIndex((p) => p.uid === myActorUid);
    if (myIdx < 0) return publicState.players;
    const ordered: WhotPublicPlayer[] = [];
    for (let offset = 1; offset < publicState.players.length; offset += 1) {
      ordered.push(publicState.players[(myIdx + offset) % publicState.players.length]);
    }
    return ordered;
  }, [publicState, myActorUid]);

  return (
    <div className="studio-card relative w-full max-w-full overflow-hidden rounded-2xl border-white/[0.1] bg-[#050507] shadow-2xl select-none">
      {/* Top Arena Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#08080D]/90 backdrop-blur-md px-3 sm:px-5 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (phase !== 'lobby') {
                handleLeaveToLobby();
              } else {
                onBackToCinema();
              }
            }}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#121218] px-3 py-1.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#F5C563] transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{phase !== 'lobby' ? 'Leave Table' : 'Back to Cinema'}</span>
          </button>

          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-bold text-[#F5C563] truncate">
              Nigerian Whot ({(publicState?.rules.extraWhotCards ?? houseRules.extraWhotCards) === false ? '50-Card' : '54-Card'})
            </h2>
            <p className="text-[11px] text-[#A1A1AA] truncate">
              {playMode === 'bots'
                ? `Offline · ${botPlayerCount} Players vs AI`
                : playMode === 'online'
                  ? `Online Room${onlineRoomDoc ? ` · ${onlineRoomDoc.roomCode}` : ''}`
                  : 'Offline Hotspot / Wi-Fi / BT Code'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute card sounds' : 'Mute card sounds'}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C] cursor-pointer"
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-rose-400" />
            ) : (
              <Volume2 className="h-4 w-4 text-[#E6A93C]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open Whot settings & house rules"
            title="Game Settings & Rules"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#F5C563] cursor-pointer"
          >
            <Settings className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowTutorial(true)}
            aria-label="How to play Whot"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C] cursor-pointer"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* LOBBY PHASE */}
      {phase === 'lobby' && (
        <div className="p-4 sm:p-6 space-y-5 bg-[#050507]">
          <div className="mx-auto max-w-3xl space-y-4">
            {/* Mode Switcher */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  cleanupConnections();
                  setPlayMode('bots');
                  setOnlineError(null);
                  setP2PError(null);
                }}
                className={`min-h-[48px] flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors cursor-pointer ${
                  playMode === 'bots'
                    ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                    : 'border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#3F3F46]'
                }`}
              >
                <Bot className="h-4 w-4" aria-hidden="true" />
                <span>Vs AI Bots (Offline)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  cleanupConnections();
                  setPlayMode('online');
                  setOnlineError(null);
                  setP2PError(null);
                }}
                className={`min-h-[48px] flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors cursor-pointer ${
                  playMode === 'online'
                    ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                    : 'border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#3F3F46]'
                }`}
              >
                <Users className="h-4 w-4" aria-hidden="true" />
                <span>Online Room</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  cleanupConnections();
                  setPlayMode('p2p');
                  setOnlineError(null);
                  setP2PError(null);
                }}
                className={`min-h-[48px] flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors cursor-pointer ${
                  playMode === 'p2p'
                    ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                    : 'border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#3F3F46]'
                }`}
              >
                <Wifi className="h-4 w-4" aria-hidden="true" />
                <span>Hotspot / Wi-Fi / QR</span>
              </button>
            </div>

            {/* Player Name + House Rules Header */}
            <div className="rounded-xl border border-[#27272A] bg-[#111114] p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
                <div className="flex-1 min-w-0">
                  <label
                    htmlFor="whot-player-name"
                    className="block text-[11px] font-medium text-[#A1A1AA] mb-1"
                  >
                    Your Table Name
                  </label>
                  <input
                    id="whot-player-name"
                    type="text"
                    maxLength={28}
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    className="w-full min-h-[40px] rounded-lg border border-[#3F3F46] bg-[#09090B] px-3 py-1.5 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 self-start sm:self-end">
                  <button
                    type="button"
                    onClick={() => setShowHouseRules((v) => !v)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#18181B] px-3 py-2 text-xs font-semibold text-[#E5A93B] hover:border-[#E5A93B] cursor-pointer"
                  >
                    <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{showHouseRules ? 'Hide Quick Rules' : 'Quick Rules'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[#E5A93B]/50 bg-[#E5A93B]/10 px-3 py-2 text-xs font-semibold text-[#E5A93B] hover:bg-[#E5A93B]/20 cursor-pointer"
                  >
                    <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Full Rules &amp; Values</span>
                  </button>
                </div>
              </div>

              {showHouseRules && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[#27272A]">
                  {HOUSE_RULE_ITEMS.map((item) => {
                    const checked = Boolean(houseRules[item.key]);
                    const effectMap: Partial<Record<WhotBooleanRuleKey, WhotCardEffect>> = {
                      holdOn: 'hold_on',
                      pickTwo: 'pick_two',
                      pickThree: 'pick_three',
                      suspension: 'suspension',
                      generalMarket: 'general_market',
                      whotWild: 'whot_wild',
                    };
                    const mappedEffect = effectMap[item.key];
                    const assignedNums = mappedEffect
                      ? WHOT_CARD_NUMBERS.filter(
                          (num) => (houseRules.cardEffects?.[num] ?? 'none') === mappedEffect
                        )
                      : [];
                    const dynamicTitle = mappedEffect
                      ? `${assignedNums.length > 0 ? assignedNums.join(', ') : 'None'} = ${item.title.replace(/^\d+\s*=\s*/, '')}`
                      : item.title;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() =>
                          applyWhotSettingsUpdate({
                            whotHouseRules: normalizeWhotHouseRules({
                              ...houseRules,
                              [item.key]: !checked,
                              preset: 'custom',
                            }),
                          })
                        }
                        className={`text-left rounded-lg border p-2.5 transition-colors cursor-pointer ${
                          checked
                            ? 'border-[#E5A93B]/60 bg-[#E5A93B]/10'
                            : 'border-[#27272A] bg-[#09090B] opacity-75'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#FAFAFA]">{dynamicTitle}</span>
                          <span
                            className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                              checked
                                ? 'bg-[#E5A93B] text-[#09090B]'
                                : 'bg-[#27272A] text-[#A1A1AA]'
                            }`}
                          >
                            {checked ? 'ON' : 'OFF'}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#A1A1AA] mt-0.5">{item.desc}</p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* MODE 1 CARD: VS AI BOTS */}
            {playMode === 'bots' && (
              <div className="rounded-xl border border-[#27272A] bg-[#111114] p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs font-semibold text-[#D4D4D8] mb-2">Number of Players</p>
                    <div className="grid grid-cols-3 gap-2">
                      {([2, 3, 4] as const).map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => applyWhotSettingsUpdate({ whotPlayerCount: cnt })}
                          className={`min-h-[42px] rounded-lg border text-xs font-bold cursor-pointer ${
                            botPlayerCount === cnt
                              ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                              : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                          }`}
                        >
                          {cnt} Players
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-[#D4D4D8] mb-2">AI Difficulty</p>
                    <div className="grid grid-cols-3 gap-2">
                      {(['easy', 'normal', 'hard'] as CommonDifficulty[]).map((diff) => {
                        const active = fromWhotDifficulty(botDifficulty) === diff;
                        return (
                          <button
                            key={diff}
                            type="button"
                            onClick={() => applyWhotSettingsUpdate({ difficulty: diff })}
                            className={`min-h-[42px] rounded-lg border text-xs font-bold capitalize cursor-pointer ${
                              active
                                ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                                : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                            }`}
                          >
                            {diff}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => startBotMatch(1)}
                  className="w-full min-h-[46px] rounded-xl bg-[#E5A93B] px-5 py-2.5 text-sm font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                >
                  Deal {houseRules.startingHandSize ?? 5} Cards &amp; Start Whot
                </button>
              </div>
            )}

            {/* MODE 2 CARD: ONLINE FIRESTORE */}
            {playMode === 'online' && (
              <div className="rounded-xl border border-[#27272A] bg-[#111114] p-4 space-y-4">
                {!onlineRoomDoc ? (
                  <>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <button
                        type="button"
                        disabled={onlineBusy}
                        onClick={() => void handleOnlineCreateRoom()}
                        className="flex-1 min-h-[44px] rounded-xl bg-[#E5A93B] px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-50 cursor-pointer"
                      >
                        {onlineBusy ? 'Creating Room...' : 'Create Whot Room (2–4 Players)'}
                      </button>
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleOnlineJoinRoom();
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        maxLength={24}
                        value={joinCodeInput}
                        onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                        placeholder="Enter Room Code (or rejoin)"
                        className="flex-1 min-w-0 min-h-[42px] rounded-lg border border-[#3F3F46] bg-[#09090B] px-3 py-2 font-mono text-sm uppercase tracking-widest text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={onlineBusy || normalizeGameRoomCode(joinCodeInput).length < 4}
                        className="min-h-[42px] rounded-lg border border-[#27272A] bg-[#18181B] px-4 text-xs font-bold text-[#FAFAFA] hover:border-[#E5A93B] disabled:opacity-45 cursor-pointer"
                      >
                        Join / Rejoin
                      </button>
                    </form>
                  </>
                ) : (
                  <div className="space-y-3 rounded-xl border border-[#E5A93B]/40 bg-[#09090B] p-4">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <p className="text-xs text-[#A1A1AA]">Share Room Code with up to 3 friends:</p>
                        <p className="font-mono text-2xl font-bold tracking-[0.25em] text-[#E5A93B]">
                          {onlineRoomDoc.roomCode}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void copyWithFeedback(onlineRoomDoc.roomCode, 'room');
                          setCopiedRoomCode(true);
                          window.setTimeout(() => setCopiedRoomCode(false), 1800);
                        }}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#18181B] px-3 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                      >
                        {copiedRoomCode ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5 text-[#E5A93B]" />
                            <span>Copy Code</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-[11px] font-mono uppercase text-[#71717A]">
                        Seated Players ({onlineRoomDoc.participants.length}/4)
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {onlineRoomDoc.participants.map((p, idx) => {
                          const vp = voice.getParticipantByUid(p.userId);
                          return (
                            <div
                              key={p.userId}
                              className="flex items-center gap-2 rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-2 text-xs"
                            >
                              <SpeakingAvatarRing
                                speaking={Boolean(voice.speakingMap[p.userId])}
                                muted={Boolean(vp?.muted)}
                                locallyMuted={Boolean(vp?.locallyMuted)}
                                size="xs"
                              >
                                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#1C1C26] font-mono text-[10px] font-bold text-[#F5C563]">
                                  {p.username.slice(0, 2).toUpperCase()}
                                </span>
                              </SpeakingAvatarRing>
                              <div className="min-w-0">
                                <p className="font-semibold text-[#FAFAFA] truncate">{p.username}</p>
                                <p className="text-[10px] font-mono text-[#E5A93B]">
                                  {idx === 0 ? 'Host' : `Seat ${idx + 1}`}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <VoiceChatBar
                      voice={voice}
                      compact
                      roomLabel={`Whot Table ${onlineRoomDoc.roomCode}`}
                    />

                    <div className="flex flex-wrap gap-2 pt-1">
                      {onlineRoomDoc.hostUserId === myActorUid ? (
                        <button
                          type="button"
                          disabled={onlineRoomDoc.participants.length < 2}
                          onClick={() => handleOnlineHostStartMatch()}
                          className="flex-1 min-h-[42px] rounded-xl bg-[#E5A93B] px-4 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-45 cursor-pointer"
                        >
                          {onlineRoomDoc.participants.length < 2
                            ? 'Waiting for 1+ friend to join...'
                            : `Deal Cards (${onlineRoomDoc.participants.length} Players)`}
                        </button>
                      ) : (
                        <div className="flex-1 min-h-[42px] flex items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] px-3 text-xs text-[#E5A93B]">
                          Waiting for Host ({onlineRoomDoc.hostName}) to deal cards...
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={handleLeaveToLobby}
                        className="min-h-[42px] rounded-xl border border-[#27272A] px-4 text-xs font-semibold text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                      >
                        Leave
                      </button>
                    </div>
                  </div>
                )}

                {onlineError && (
                  <p className="text-xs text-rose-400 font-medium leading-relaxed">{onlineError}</p>
                )}
              </div>
            )}

            {/* MODE 3 CARD: HOTSPOT / WI-FI / BT TETHERING / QR CODE (iceServers: []) */}
            {playMode === 'p2p' && (
              <div className="rounded-xl border border-[#27272A] bg-[#111114] p-4 space-y-4">
                {!webRtcSupported && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>
                      WebRTC peer connections are unavailable in this browser. Switch to Vs AI Bots or use Chrome/Edge/Safari on Wi-Fi or Hotspot.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#27272A] bg-[#09090B] p-1">
                  <button
                    type="button"
                    onClick={() => setP2PRoleTab('host')}
                    className={`min-h-[38px] rounded-md text-xs font-semibold cursor-pointer ${
                      p2pRoleTab === 'host'
                        ? 'bg-[#18181B] text-[#E5A93B]'
                        : 'text-[#71717A] hover:text-[#D4D4D8]'
                    }`}
                  >
                    1. Host Table (2–4P)
                  </button>
                  <button
                    type="button"
                    onClick={() => setP2PRoleTab('join')}
                    className={`min-h-[38px] rounded-md text-xs font-semibold cursor-pointer ${
                      p2pRoleTab === 'join'
                        ? 'bg-[#18181B] text-[#E5A93B]'
                        : 'text-[#71717A] hover:text-[#D4D4D8]'
                    }`}
                  >
                    2. Join via Code / QR
                  </button>
                </div>

                <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
                  Works completely offline over Hotspot, local Wi-Fi, or Bluetooth Tethering (WebRTC{' '}
                  <code className="text-[#E5A93B]">iceServers: []</code>). Share Offer/Answer codes via QR or Copy.
                </p>

                {p2pError && (
                  <p className="text-xs text-rose-400 font-medium">{p2pError}</p>
                )}

                {p2pRoleTab === 'host' ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={!webRtcSupported || manualSlots.length >= 3}
                        onClick={() => void createManualHostSlot()}
                        className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[#E5A93B]/60 bg-[#E5A93B]/15 px-3.5 text-xs font-bold text-[#E5A93B] hover:bg-[#E5A93B] hover:text-[#09090B] disabled:opacity-45 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>
                          {manualSlots.length === 0
                            ? 'Generate Player 2 Offer + QR'
                            : `Add Player ${manualSlots.length + 2} (${manualSlots.length + 1}/4)`}
                        </span>
                      </button>

                      {manualSlots.some((s) => s.status === 'connected') && (
                        <button
                          type="button"
                          onClick={() => handleP2PHostStartMatch()}
                          className="flex-1 min-h-[42px] rounded-lg bg-[#E5A93B] px-4 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                        >
                          Deal Cards ({manualSlots.filter((s) => s.status === 'connected').length + 1} Players)
                        </button>
                      )}
                    </div>

                    {manualSlots.map((slot) => (
                      <div
                        key={slot.slotId}
                        className="rounded-xl border border-[#27272A] bg-[#09090B] p-3 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#FAFAFA]">{slot.seatLabel}</span>
                          <span
                            className={`text-[10px] font-mono px-2 py-0.5 rounded ${
                              slot.status === 'connected'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-[#18181B] text-[#E5A93B]'
                            }`}
                          >
                            {slot.status === 'connected' ? 'CONNECTED' : 'WAITING ANSWER'}
                          </span>
                        </div>

                        {slot.status !== 'connected' && (
                          <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-3 items-start">
                            <div className="flex flex-col items-center rounded-lg bg-[#FAF5EB] p-2">
                              {slot.offerQrUrl ? (
                                <img
                                  src={slot.offerQrUrl}
                                  alt={`${slot.seatLabel} Offer QR`}
                                  className="w-28 h-28 object-contain"
                                />
                              ) : (
                                <QrCode className="w-12 h-12 text-[#09090B]" />
                              )}
                            </div>

                            <div className="space-y-2 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold text-[#E5A93B]">
                                  Offer Code:
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void copyWithFeedback(slot.offerCode, slot.slotId)}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#E5A93B] hover:underline cursor-pointer"
                                >
                                  {copiedCodeKey === slot.slotId ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                  <span>{copiedCodeKey === slot.slotId ? 'Copied!' : 'Copy Offer'}</span>
                                </button>
                              </div>
                              <textarea
                                readOnly
                                rows={2}
                                value={slot.offerCode}
                                className="w-full rounded border border-[#27272A] bg-[#111114] p-1.5 font-mono text-[10px] text-[#A1A1AA]"
                              />

                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  value={slot.answerInput}
                                  onChange={(e) =>
                                    setManualSlots((prev) =>
                                      prev.map((s) =>
                                        s.slotId === slot.slotId
                                          ? { ...s, answerInput: e.target.value }
                                          : s
                                      )
                                    )
                                  }
                                  placeholder="Paste Guest Answer Code..."
                                  className="flex-1 min-w-0 min-h-[38px] rounded border border-[#27272A] bg-[#111114] px-2.5 text-xs text-[#FAFAFA]"
                                />
                                <button
                                  type="button"
                                  onClick={() => void applyManualAnswerForSlot(slot.slotId)}
                                  className="rounded-lg bg-emerald-500 px-3 text-xs font-bold text-[#09090B] cursor-pointer shrink-0"
                                >
                                  Connect
                                </button>
                              </div>
                              {slot.error && <p className="text-[11px] text-rose-400">{slot.error}</p>}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-[#27272A] bg-[#09090B] p-3">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={guestOfferInput}
                        onChange={(e) => setGuestOfferInput(e.target.value)}
                        placeholder="Paste Host Offer Code..."
                        className="flex-1 min-w-0 min-h-[40px] rounded-lg border border-[#27272A] bg-[#111114] px-3 text-xs text-[#FAFAFA]"
                      />
                      <button
                        type="button"
                        disabled={!webRtcSupported}
                        onClick={() => void handleGuestGenerateP2PAnswer()}
                        className="min-h-[40px] rounded-lg bg-[#E5A93B] px-3.5 text-xs font-bold text-[#09090B] disabled:opacity-45 cursor-pointer shrink-0"
                      >
                        Generate Answer + QR
                      </button>
                    </div>

                    {guestAnswerCode && (
                      <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-3 items-start pt-2 border-t border-[#27272A]">
                        <div className="flex flex-col items-center rounded-lg bg-[#FAF5EB] p-2">
                          {guestAnswerQrUrl ? (
                            <img
                              src={guestAnswerQrUrl}
                              alt="Guest Answer QR"
                              className="w-28 h-28 object-contain"
                            />
                          ) : (
                            <QrCode className="w-12 h-12 text-[#09090B]" />
                          )}
                        </div>
                        <div className="space-y-2 min-w-0">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-emerald-400">
                              {guestP2PStatus === 'connected'
                                ? 'Connected! Waiting for Host to deal...'
                                : 'Show QR or send Answer Code to Host:'}
                            </span>
                            <button
                              type="button"
                              onClick={() => void copyWithFeedback(guestAnswerCode, 'guest-ans')}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#E5A93B] hover:underline cursor-pointer"
                            >
                              {copiedCodeKey === 'guest-ans' ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {copiedCodeKey === 'guest-ans' ? 'Copied!' : 'Copy Answer'}
                              </span>
                            </button>
                          </div>
                          <textarea
                            readOnly
                            rows={2}
                            value={guestAnswerCode}
                            className="w-full rounded border border-[#27272A] bg-[#111114] p-1.5 font-mono text-[10px] text-[#A1A1AA]"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ACTIVE TABLE ARENA */}
      {phase !== 'lobby' && publicState && (
        <div className="p-3 sm:p-6 space-y-4 bg-[radial-gradient(ellipse_at_center,_#163829_0%,_#091711_62%,_#050507_100%)] shadow-[inset_0_0_80px_rgba(0,0,0,0.7)]">
          {/* Active Room Voice Bar */}
          {playMode === 'online' && onlineRoomDoc?.roomCode && (
            <VoiceChatBar
              voice={voice}
              roomLabel={`Whot Table ${onlineRoomDoc.roomCode}`}
            />
          )}

          {/* Active Rules Summary Bar */}
          <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px] font-mono text-[#E4E4E7]">
            {buildWhotActiveRulesSummary(publicState.rules, publicState.players.length).map((tag, idx) => (
              <span
                key={`${idx}-${tag}`}
                className="rounded-lg border border-white/[0.1] bg-[#050507]/75 backdrop-blur-sm px-2.5 py-0.5"
              >
                {tag}
              </span>
            ))}
          </div>

          {/* Opponents Row (Face-Down Cards + Reconnecting + Last Card Catch) */}
          <div
            className={`grid gap-2.5 ${
              opponents.length === 1
                ? 'grid-cols-1 max-w-md mx-auto'
                : opponents.length === 2
                  ? 'grid-cols-2'
                  : 'grid-cols-1 sm:grid-cols-3'
            }`}
          >
            {opponents.map((opp) => {
              const isTurn = publicState.currentTurnUid === opp.uid && publicState.phase === 'playing';
              const reconnectSecLeft =
                !opp.connected && opp.reconnectDeadlineAtMs
                  ? Math.max(0, Math.ceil((opp.reconnectDeadlineAtMs - nowTickMs) / 1000))
                  : 0;
              const visibleBacks = Math.min(7, opp.cardCount);

              return (
                <div
                  key={opp.uid}
                  className={`studio-glass rounded-2xl p-3 transition-all ${
                    isTurn
                      ? 'border-[#E6A93C] shadow-[0_0_24px_rgba(230,169,60,0.2)]'
                      : 'border-white/[0.1]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <SpeakingAvatarRing
                        speaking={Boolean(voice.speakingMap[opp.uid])}
                        muted={Boolean(voice.getParticipantByUid(opp.uid)?.muted)}
                        locallyMuted={Boolean(voice.getParticipantByUid(opp.uid)?.locallyMuted)}
                        size="xs"
                      >
                        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/[0.12] bg-[#14141F] font-mono text-[10px] font-bold text-[#F5C563]">
                          {opp.name.slice(0, 2).toUpperCase()}
                        </span>
                      </SpeakingAvatarRing>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#FAFAFA] truncate flex items-center gap-1.5">
                          <span>{opp.name}</span>
                          {isTurn && (
                            <span className="text-[10px] font-mono text-[#F5C563]">● Turn</span>
                          )}
                        </p>
                      <p className="text-[10px] font-mono text-[#A1A1AA]">
                        {opp.cardCount} card{opp.cardCount === 1 ? '' : 's'} · {opp.sessionWins}W
                        {publicState.rules.winCondition === 'lowest_points' &&
                        typeof opp.cumulativePoints === 'number'
                          ? ` · ${opp.cumulativePoints} pts`
                          : ''}
                      </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {!opp.connected && (
                        <span className="inline-flex items-center gap-1 rounded border border-amber-500/50 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                          <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                          {opp.skippedByDisconnect
                            ? 'Skipped'
                            : `Reconnecting ${reconnectSecLeft}s`}
                        </span>
                      )}

                      {opp.cardCount === 1 && opp.saidLastCard && (
                        <span className="rounded border border-[#E6A93C]/60 bg-[#E6A93C]/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#F5C563]">
                          LAST CARD
                        </span>
                      )}

                      {opp.cardCount === 1 && opp.forgotLastCard && publicState.rules.lastCardPenalty && (
                        <button
                          type="button"
                          onClick={() => handleCatchOpponent(opp.uid)}
                          className="rounded border border-rose-500 bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-200 hover:bg-rose-500 hover:text-[#09090B] cursor-pointer"
                        >
                          Catch (+{publicState.rules.lastCardPenaltyCount ?? 2})
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Face-down Card Fan */}
                  <div className="flex items-center justify-center min-h-[42px]">
                    {opp.cardCount === 0 ? (
                      <span className="text-[11px] font-bold text-[#F5C563]">CHECK UP!</span>
                    ) : (
                      <div className="flex items-center -space-x-3">
                        {Array.from({ length: visibleBacks }).map((_, idx) => (
                          <WhotCardBack
                            key={`${opp.uid}-back-${idx}`}
                            size="xs"
                          />
                        ))}
                        {opp.cardCount > visibleBacks && (
                          <span className="pl-4 font-mono text-[11px] font-bold text-[#D4D4D8]">
                            +{opp.cardCount - visibleBacks}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Center Felt Table: Market Pile + Call Card + Status */}
          <div className="rounded-2xl border border-[#E6A93C]/25 bg-[#071811]/88 backdrop-blur-md p-4 sm:p-6 shadow-[inset_0_0_48px_rgba(0,0,0,0.6),0_20px_50px_rgba(0,0,0,0.5)] flex flex-col items-center gap-4">
            {/* Live Callout Strip */}
            <div className="flex flex-wrap items-center justify-center gap-2 text-center">
              <span className="rounded-xl border border-white/[0.1] bg-[#050507]/85 px-3 py-1.5 text-xs font-medium text-[#FAFAFA]">
                {publicState.lastAction.summary}
              </span>
              {publicState.calledShape && (
                <WhotShapeBadge
                  shape={publicState.calledShape}
                  label={`Called: ${WHOT_SHAPE_LABELS[publicState.calledShape]}`}
                />
              )}
              {publicState.pendingPenalty && publicState.pendingPenalty.count > 0 && (
                <span className="inline-flex items-center gap-1 rounded-xl border border-rose-500/70 bg-rose-950/90 px-2.5 py-1 font-mono text-xs font-bold text-rose-200">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  PICK +{publicState.pendingPenalty.count}
                </span>
              )}
              {isImportantWhotCard(publicState.topCard.number, publicState.rules) && (
                <span className="inline-flex items-center gap-1 rounded-xl border border-amber-500/70 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Power Card Alert: Last played #{publicState.topCard.number}
                </span>
              )}
            </div>

            {/* Market & Played Pile */}
            <div className="flex items-center justify-center gap-6 sm:gap-10 py-1">
              {/* Market Pile */}
              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  disabled={!isMyTurn}
                  onClick={handleDrawFromMarket}
                  aria-label="Pick from Market"
                  className={`group relative transition-transform duration-200 ${
                    isMyTurn
                      ? 'hover:-translate-y-1 cursor-pointer'
                      : 'opacity-80 cursor-default'
                  } ${pickAnimActive ? 'scale-105' : ''}`}
                >
                  <WhotCardBack size="lg" />
                  <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-lg border border-[#E6A93C]/65 bg-[#050507] px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#F5C563] whitespace-nowrap shadow-md">
                    {publicState.pendingPenalty && isMyTurn
                      ? `Pick ${publicState.pendingPenalty.count}`
                      : 'Market'}
                  </span>
                </button>
                <span className="font-mono text-[11px] text-[#A1A1AA] mt-1">
                  {publicState.marketCount} left
                </span>
              </div>

              {/* Played Top Card */}
              <div className="flex flex-col items-center gap-1.5">
                <div
                  className={`transition-transform duration-300 ${
                    playAnimActive ? 'scale-110 -rotate-2' : 'rotate-1'
                  }`}
                >
                  <WhotCardFace card={publicState.topCard} size="lg" />
                </div>
                <span className="font-mono text-[11px] text-[#A1A1AA] mt-1">
                  Played ({publicState.playedCount})
                </span>
              </div>
            </div>

            {actionToast && (
              <div className="rounded-xl border border-[#E6A93C]/65 bg-[#050507]/95 px-3.5 py-1.5 text-xs font-semibold text-[#F5C563] shadow-lg">
                {actionToast}
              </div>
            )}
          </div>

          {/* Local Player Hand Dock */}
          <div className="studio-glass rounded-2xl border-white/[0.1] p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    isMyTurn
                      ? 'bg-[#F5C563] shadow-[0_0_10px_rgba(245,197,99,0.75)]'
                      : 'bg-zinc-600'
                  }`}
                />
                <span className="text-xs sm:text-sm font-bold text-[#FAFAFA]">
                  {isMyTurn
                    ? 'Your Turn — Play a matching card or pick from Market'
                    : `Waiting for ${
                        publicState.players.find((p) => p.uid === publicState.currentTurnUid)?.name ||
                        'player'
                      }...`}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {publicState.rules.lastCardPenalty && (myHand.length === 2 || myHand.length === 1) && (
                  <button
                    type="button"
                    onClick={handleCallLastCard}
                    disabled={armedLastCard || Boolean(myPublicPlayer?.saidLastCard)}
                    className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors cursor-pointer ${
                      armedLastCard || myPublicPlayer?.saidLastCard
                        ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                        : 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B] hover:bg-[#F0B84F]'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>
                      {armedLastCard || myPublicPlayer?.saidLastCard
                        ? 'Last Card Called ✓'
                        : 'Call Last Card!'}
                    </span>
                  </button>
                )}

                {myHand.length === 1 && isMyTurn && playableIds.size > 0 && (
                  <span className="rounded-lg border border-[#E5A93B]/60 bg-[#E5A93B]/15 px-2.5 py-1.5 font-mono text-[11px] font-bold text-[#E5A93B]">
                    Tap card to CHECK UP!
                  </span>
                )}

                {myHand.length === 1 && isImportantWhotCard(myHand[0].number, publicState.rules) && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/60 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Last card #{myHand[0].number} is a Power Card!
                  </span>
                )}

                {isMyTurn && (
                  <button
                    type="button"
                    onClick={handleDrawFromMarket}
                    className="min-h-[38px] rounded-lg border border-[#27272A] bg-[#18181B] px-3 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                  >
                    {publicState.pendingPenalty
                      ? `Pick ${publicState.pendingPenalty.count} Penalty`
                      : 'Pick from Market'}
                  </button>
                )}
              </div>
            </div>

            {/* Player's Hand Cards */}
            <div
              className={`flex flex-wrap items-center justify-center gap-2 sm:gap-2.5 pt-1 pb-1 transition-all duration-300 ${
                dealAnimActive ? 'translate-y-1 opacity-90' : ''
              }`}
            >
              {myHand.map((card) => {
                const canPlay = isMyTurn && playableIds.has(card.id);
                return (
                  <WhotCardFace
                    key={card.id}
                    card={card}
                    size="md"
                    playable={canPlay}
                    disabled={!canPlay}
                    onClick={() => handleCardClick(card)}
                  />
                );
              })}
              {myHand.length === 0 && (
                <p className="py-4 text-xs font-semibold text-[#E5A93B]">
                  Hand empty — Check Up!
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* WHOT 20 SHAPE CHOOSER MODAL */}
      {pendingWhotCard && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#09090B]/88 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-[#E5A93B]/60 bg-[#111114] p-5 space-y-4 text-center shadow-2xl">
            <h3 className="font-display text-lg font-bold text-[#E5A93B]">
              Choose Shape (Card {pendingWhotCard.number})
            </h3>
            <p className="text-xs text-[#A1A1AA]">
              Select the shape the next player must match:
            </p>
            <div className="grid grid-cols-3 gap-2">
              {WHOT_CALLABLE_SHAPES.map((shape) => (
                <button
                  key={shape}
                  type="button"
                  onClick={() => handleConfirmWhotShape(shape)}
                  className="min-h-[64px] flex flex-col items-center justify-center gap-1 rounded-xl border border-[#27272A] bg-[#FAF5EB] text-[#7F1D1D] hover:border-[#E5A93B] hover:ring-2 hover:ring-[#E5A93B] cursor-pointer"
                >
                  <WhotShapeGlyph shape={shape} className="w-6 h-6" />
                  <span className="text-[11px] font-bold">{WHOT_SHAPE_LABELS[shape]}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPendingWhotCard(null)}
              className="w-full min-h-[38px] rounded-lg border border-[#27272A] text-xs font-medium text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* SCOREBOARD & PLAY AGAIN OVERLAY */}
      {phase === 'result' && publicState && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#09090B]/92 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#E5A93B]/60 bg-[#111114] p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="text-center space-y-1">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E5A93B]/15 text-[#E5A93B] mb-2">
                <Trophy className="h-6 w-6" aria-hidden="true" />
              </div>
              <h3 className="font-display text-2xl font-bold text-[#FAFAFA]">
                {publicState.rules.winCondition === 'lowest_points' && !publicState.isSeriesComplete
                  ? `${publicState.roundWinnerName || 'Player'} Cleared Hand!`
                  : publicState.winnerUid === myActorUid
                    ? 'CHECK UP — You Win!'
                    : `${publicState.winnerName || 'Player'} Wins!`}
              </h3>
              <p className="text-xs text-[#A1A1AA]">
                {publicState.rules.winCondition === 'lowest_points'
                  ? publicState.isSeriesComplete
                    ? `Series Complete (${publicState.rules.totalRounds ?? 3} Rounds · Lowest Total Points Wins)`
                    : `Round ${publicState.roundNumber} of ${publicState.rules.totalRounds ?? 3} · Lowest Total Points Wins`
                  : `Round ${publicState.roundNumber} Scoreboard`}
              </p>
            </div>

            <div className="divide-y divide-[#27272A] rounded-xl border border-[#27272A] bg-[#09090B]">
              {publicState.scoreboard.map((entry, idx) => (
                <div
                  key={entry.uid}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono font-bold text-[#E5A93B] w-5 shrink-0">
                      {entry.isWinner ? <Crown className="h-4 w-4" /> : `#${idx + 1}`}
                    </span>
                    <span className="font-semibold text-[#FAFAFA] truncate">{entry.name}</span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums shrink-0">
                    <span className="text-[#D4D4D8]">{entry.cardsLeft} cards</span>
                    <span className="text-[#A1A1AA]">{entry.handPoints} pts</span>
                    {publicState.rules.winCondition === 'lowest_points' &&
                      typeof entry.cumulativePoints === 'number' && (
                        <span className="text-emerald-300 font-semibold">
                          Tot {entry.cumulativePoints}
                        </span>
                      )}
                    <span className="text-[#E5A93B] font-bold">{entry.sessionWins}W</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              {(playMode === 'bots' || isHostRef.current) ? (
                <button
                  type="button"
                  onClick={handlePlayAgain}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#E5A93B] px-4 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {publicState.rules.winCondition === 'lowest_points'
                      ? publicState.isSeriesComplete
                        ? 'Play New Series'
                        : `Deal Round ${publicState.roundNumber + 1} / ${publicState.rules.totalRounds ?? 3}`
                      : 'Play Again'}
                  </span>
                </button>
              ) : (
                <div className="min-h-[44px] flex items-center justify-center rounded-xl border border-[#27272A] bg-[#09090B] px-3 text-[11px] text-[#E5A93B] text-center">
                  Host can deal next round...
                </div>
              )}

              <button
                type="button"
                onClick={handleLeaveToLobby}
                className="min-h-[44px] rounded-xl border border-[#27272A] bg-[#18181B] px-4 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
              >
                Back to Lobby
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TUTORIAL MODAL */}
      {showTutorial && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#09090B]/92 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#E5A93B]/60 bg-[#111114] p-5 sm:p-6 space-y-4 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-[#E5A93B]">
              How to Play Nigerian Whot
            </h3>
            <ul className="space-y-2 text-xs text-[#D4D4D8] leading-relaxed">
              <li>
                <strong className="text-[#FAFAFA]">1. Match &amp; Empty Hand:</strong> Match the top card by shape or number (54-card deck, 5 dealt each). Pick from Market if you cannot play.
              </li>
              <li>
                <strong className="text-[#FAFAFA]">2. Action Cards (House Rules):</strong> 1 Hold On · 2 Pick Two · 5 Pick Three (stackable defense!) · 8 Suspension · 14 General Market · 20 Whot Wild.
              </li>
              <li>
                <strong className="text-[#FAFAFA]">3. Last Card &amp; Check Up:</strong> Press <em>Call Last Card!</em> when going down to 1 card (forgetting risks +2 penalty!). Play your final card to Check Up and win.
              </li>
            </ul>
            <button
              type="button"
              onClick={dismissTutorial}
              className="w-full min-h-[44px] rounded-xl bg-[#E5A93B] px-4 text-sm font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
            >
              Got It — Deal Table
            </button>
          </div>
        </div>
      )}

      <GameSettingsModal
        open={settingsOpen}
        gameId="whot"
        gameTitle="Nigerian Whot"
        soundEnabled={!muted}
        vibrationEnabled={vibrationEnabled}
        difficulty={fromWhotDifficulty(botDifficulty)}
        supportsDifficulty={true}
        difficultyLocked={phase !== 'lobby'}
        whotPlayerCount={botPlayerCount}
        whotHouseRules={houseRules}
        whotRulesLocked={phase !== 'lobby'}
        onChangeSound={(next) => applyWhotSettingsUpdate({ soundEnabled: next })}
        onChangeVibration={(next) => applyWhotSettingsUpdate({ vibrationEnabled: next })}
        onChangeDifficulty={(next) => applyWhotSettingsUpdate({ difficulty: next })}
        onChangeWhotPlayerCount={(next) => applyWhotSettingsUpdate({ whotPlayerCount: next })}
        onChangeWhotRules={(next) => applyWhotSettingsUpdate({ whotHouseRules: next })}
        onApplyWhotPreset={(bundle) =>
          applyWhotSettingsUpdate({
            difficulty: bundle.difficulty,
            whotPlayerCount: bundle.playerCount,
            whotHouseRules: bundle.rules,
          })
        }
        onResetDefaults={handleResetWhotSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
