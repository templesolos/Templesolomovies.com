import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  ArrowLeft,
  Bluetooth,
  Bot,
  Check,
  Copy,
  Crown,
  Dices,
  Flame,
  Globe,
  Link2,
  Play,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Sparkles,
  Star,
  Trophy,
  UserPlus,
  Users,
  Wifi,
  Zap,
} from 'lucide-react';
import QRCode from 'qrcode';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { auth, db, waitForAuthReady } from '../../lib/firebase';
import {
  createGameRoom,
  extractGameErrorDetails,
  findOrCreateQuickMatchRoom,
  GameWebRtcPeer,
  joinGameRoom,
  leaveOrDeleteGameRoom,
  normalizeGameRoomCode,
  publishGameRoomEvent,
  subscribeGameRoom,
  subscribeGameRoomEvents,
  type GameRoomDocument,
  type GameRoomEventRecord,
} from '../../services/gameRoomsService';
import ludoKeyArt from '../../assets/images/arcade_ludo_royal_1796255470447.jpg';
import { ludoAudio } from './audio';
import { LudoSettingsModal } from './LudoSettingsModal';
import { VoiceChatBar } from '../../components/voice/VoiceChatBar';
import { SpeakingAvatarRing } from '../../components/voice/SpeakingAvatarRing';
import { useGameVoiceChat } from '../../hooks/useGameVoiceChat';
import {
  COLOR_ORDER,
  COLOR_THEME,
  HOME_LANE_COORDS,
  MAIN_TRACK_COORDS,
  STAR_RING_INDICES,
  START_RING_INDEX,
  loadLudoSettings,
  loadLudoStats,
  saveLudoSettings,
  saveLudoStats,
  type Coord,
  type LudoBoardTheme,
  type LudoColor,
  type LudoConnectionMode,
  type LudoGamePhase,
  type LudoPlayerConfig,
  type LudoSeatType,
  type LudoSettings,
  type LudoStats,
  type LudoToken,
} from './types';
import {
  createInitialTokens,
  getTokenCoord,
  getValidTokenIds,
  isPlayerFinished,
  pickSmartBotTokenId,
  simulateTokenMove,
} from './engine';

interface LudoArenaProps {
  defaultPlayerId: string;
  defaultPlayerName: string;
  initialRoomCode?: string;
  onBackToCinema?: () => void;
}

interface SearchableProfile {
  uid: string;
  displayName: string;
  username: string;
  photoURL?: string;
}

interface BleCharacteristicLike {
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValue?: (data: BufferSource) => Promise<void>;
  startNotifications: () => Promise<BleCharacteristicLike>;
  addEventListener: (type: string, listener: (ev: Event) => void) => void;
  value?: DataView | null;
}

interface BleDeviceLike {
  id: string;
  name?: string;
  gatt?: {
    connected: boolean;
    connect: () => Promise<{
      getPrimaryService: (uuid: string) => Promise<{
        getCharacteristic: (uuid: string) => Promise<BleCharacteristicLike>;
      }>;
    }>;
    disconnect: () => void;
  };
  addEventListener: (type: string, listener: () => void) => void;
}

type LudoWireMessage =
  | {
      type: 'ludo_sync';
      seq: number;
      phase: LudoGamePhase;
      players: LudoPlayerConfig[];
      seatUids: Partial<Record<LudoColor, string>>;
      tokens: Record<LudoColor, LudoToken[]>;
      currentIdx: number;
      dice: number | null;
      awaitingMove: boolean;
      consecutiveSixes: number;
      winner: LudoColor | null;
      banner: string;
      matchCaptures: number;
      matchSixes: number;
    }
  | {
      type: 'ludo_intent';
      action: 'roll' | 'move';
      senderUid: string;
      tokenId?: number;
    }
  | {
      type: 'ludo_rematch';
      senderUid: string;
    };

const BLE_UART_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const BLE_UART_RX_CHAR = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
const BLE_UART_TX_CHAR = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

const DEFAULT_SEATS: LudoPlayerConfig[] = [
  { color: 'red', name: 'Host', seat: 'human' },
  { color: 'green', name: 'Solos AI', seat: 'bot' },
  { color: 'yellow', name: 'Titan AI', seat: 'bot' },
  { color: 'blue', name: 'Valkyrie AI', seat: 'bot' },
];

const PIP_MAP: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

const START_RING_REVERSE: Record<number, LudoColor> = {
  0: 'red',
  13: 'green',
  26: 'yellow',
  39: 'blue',
};

const START_ARROW_ROTATION: Record<LudoColor, number> = {
  red: 0,
  green: 90,
  yellow: 180,
  blue: 270,
};

const BOARD_THEME_STYLES: Record<
  LudoBoardTheme,
  {
    outerFrame: string;
    boardSurface: string;
    tileNormal: string;
    tileAlt: string;
    tileBorder: string;
    starBg: string;
    yardBg: string;
    centerBg: string;
    coordText: string;
  }
> = {
  obsidian: {
    outerFrame:
      'border-[#E6A93C]/55 bg-gradient-to-br from-[#1B1813] via-[#0B0B10] to-[#050507] shadow-[0_24px_70px_rgba(0,0,0,0.85)]',
    boardSurface: 'bg-[#09090D] border-[#E6A93C]/40',
    tileNormal: '#12121A',
    tileAlt: '#171722',
    tileBorder: 'rgba(230, 169, 60, 0.22)',
    starBg: '#1D1810',
    yardBg: '#0E0E15',
    centerBg: '#08080C',
    coordText: '#F5C563',
  },
  emerald: {
    outerFrame:
      'border-[#34D399]/45 bg-gradient-to-br from-[#0F2F23] via-[#081C15] to-[#040D0A] shadow-[0_24px_70px_rgba(0,0,0,0.85)]',
    boardSurface: 'bg-[#071A13] border-[#E6A93C]/35',
    tileNormal: '#0D291F',
    tileAlt: '#123326',
    tileBorder: 'rgba(230, 169, 60, 0.24)',
    starBg: '#15382B',
    yardBg: '#092219',
    centerBg: '#06150F',
    coordText: '#FDE68A',
  },
  walnut: {
    outerFrame:
      'border-[#D99B4E]/55 bg-gradient-to-br from-[#3D2618] via-[#26170E] to-[#140B06] shadow-[0_24px_70px_rgba(0,0,0,0.85)]',
    boardSurface: 'bg-[#EFE6D2] border-[#5C3A21]',
    tileNormal: '#F4ECDA',
    tileAlt: '#E7DCC4',
    tileBorder: 'rgba(92, 58, 33, 0.26)',
    starBg: '#E6D3B1',
    yardBg: '#2C1B10',
    centerBg: '#22140B',
    coordText: '#6D4322',
  },
};

function encodeOfflineSignal(desc: RTCSessionDescriptionInit): string {
  const compact = JSON.stringify({ t: desc.type, s: desc.sdp });
  return btoa(unescape(encodeURIComponent(compact)));
}

function decodeOfflineSignal(raw: string): RTCSessionDescriptionInit {
  const cleaned = raw.trim();
  const parsed = JSON.parse(decodeURIComponent(escape(atob(cleaned)))) as {
    t?: RTCSdpType;
    s?: string;
  };
  if (!parsed?.t || !parsed?.s) throw new Error('Invalid peer signal code');
  return { type: parsed.t, sdp: parsed.s };
}

function triggerHaptic(enabled: boolean, pattern: number | number[]) {
  if (!enabled || typeof navigator === 'undefined' || !navigator.vibrate) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Ignore unsupported devices
  }
}

export function LudoArena({
  defaultPlayerId,
  defaultPlayerName,
  initialRoomCode,
  onBackToCinema,
}: LudoArenaProps) {
  const cleanUserName = (defaultPlayerName || 'Player').trim().slice(0, 22) || 'Player';
  const myUid = auth.currentUser?.uid || defaultPlayerId || 'local-player';

  // Settings & Persistent Stats
  const [settings, setSettings] = useState<LudoSettings>(() => loadLudoSettings());
  const [stats, setStats] = useState<LudoStats>(() => loadLudoStats());
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Sync audio mute state
  useEffect(() => {
    ludoAudio.muted = !settings.soundEnabled;
  }, [settings.soundEnabled]);

  const handleUpdateSettings = useCallback((next: LudoSettings) => {
    setSettings(next);
    saveLudoSettings(next);
  }, []);

  // Lobby & Connection State
  const [phase, setPhase] = useState<LudoGamePhase>('TITLE_MENU');
  const [connectionMode, setConnectionMode] = useState<LudoConnectionMode>(() =>
    initialRoomCode ? 'code' : 'bot'
  );
  const [playersConfig, setPlayersConfig] = useState<LudoPlayerConfig[]>(() =>
    DEFAULT_SEATS.map((p, idx) =>
      idx === 0 ? { ...p, name: cleanUserName } : { ...p }
    )
  );
  const [seatUids, setSeatUids] = useState<Partial<Record<LudoColor, string>>>({});

  // Game Board State
  const [tokens, setTokens] = useState<Record<LudoColor, LudoToken[]>>(() =>
    createInitialTokens(DEFAULT_SEATS, false)
  );
  const [activePlayers, setActivePlayers] = useState<LudoColor[]>(['red', 'green', 'yellow', 'blue']);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [dice, setDice] = useState<number | null>(null);
  const [isRolling, setIsRolling] = useState(false);
  const [awaitingMove, setAwaitingMove] = useState(false);
  const [consecutiveSixes, setConsecutiveSixes] = useState(0);
  const [winner, setWinner] = useState<LudoColor | null>(null);
  const [banner, setBanner] = useState<string>('Ready to roll the royal dice.');
  const [matchCaptures, setMatchCaptures] = useState(0);
  const [matchSixes, setMatchSixes] = useState(0);
  const [captureFlashCoord, setCaptureFlashCoord] = useState<Coord | null>(null);
  const [hopOverride, setHopOverride] = useState<{
    color: LudoColor;
    id: number;
    coord: Coord;
  } | null>(null);
  const [isAnimatingHop, setIsAnimatingHop] = useState(false);

  // Online Room & QR State
  const [roomCodeInput, setRoomCodeInput] = useState(() =>
    initialRoomCode ? normalizeGameRoomCode(initialRoomCode) : ''
  );
  const [activeRoom, setActiveRoom] = useState<GameRoomDocument | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [roomLoading, setRoomLoading] = useState(false);
  const [roomQrUrl, setRoomQrUrl] = useState<string | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [rtcConnected, setRtcConnected] = useState(false);
  const [challengedPlayer, setChallengedPlayer] = useState<SearchableProfile | null>(null);

  const voiceRemoteUids = useMemo(
    () =>
      (activeRoom?.participants || [])
        .map((p) => p.userId)
        .filter((uid) => Boolean(uid) && uid !== myUid),
    [activeRoom?.participants, myUid]
  );

  // Real-time room voice chat: automatically joins on room entry and leaves when match/room exits
  const voice = useGameVoiceChat({
    enabled: Boolean(activeRoom?.roomCode),
    gameType: 'ludo',
    roomCode: activeRoom?.roomCode,
    playerId: myUid,
    displayName: cleanUserName,
    mode: (activeRoom?.participants.length ?? 2) > 2 ? 'group' : '1on1',
    remoteParticipantUids: voiceRemoteUids,
    participantDirectory: (activeRoom?.participants || []).map((p) => ({
      uid: p.userId,
      displayName: p.username,
    })),
    matchActive: phase !== 'GAME_OVER' || Boolean(activeRoom?.roomCode),
  });

  // Player Search State (real Firestore profiles)
  const [searchQuery, setSearchQuery] = useState('');
  const [profileDirectory, setProfileDirectory] = useState<SearchableProfile[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Bluetooth & Offline Direct P2P State
  const [bleStatus, setBleStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [bleMessage, setBleMessage] = useState<string | null>(null);
  const [bleDeviceName, setBleDeviceName] = useState<string | null>(null);
  const [offlineOfferCode, setOfflineOfferCode] = useState('');
  const [offlineAnswerCode, setOfflineAnswerCode] = useState('');
  const [offlineRemoteInput, setOfflineRemoteInput] = useState('');
  const [offlineQrUrl, setOfflineQrUrl] = useState<string | null>(null);
  const [offlineConnected, setOfflineConnected] = useState(false);
  const [offlineRole, setOfflineRole] = useState<'host' | 'guest' | null>(null);

  // Refs for async timers & networking
  const seqRef = useRef(0);
  const seenEventIdsRef = useRef(new Set<string>());
  const rtcPeerRef = useRef<GameWebRtcPeer | null>(null);
  const offlinePcRef = useRef<RTCPeerConnection | null>(null);
  const offlineDcRef = useRef<RTCDataChannel | null>(null);
  const bleDeviceRef = useRef<BleDeviceLike | null>(null);
  const bleRxRef = useRef<BleCharacteristicLike | null>(null);
  const bleBufferRef = useRef('');
  const animTimerRef = useRef<number | null>(null);
  const botTimerRef = useRef<number | null>(null);
  const rollTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (animTimerRef.current) window.clearTimeout(animTimerRef.current);
      if (botTimerRef.current) window.clearTimeout(botTimerRef.current);
      if (rollTimerRef.current) window.clearTimeout(rollTimerRef.current);
      rtcPeerRef.current?.close();
      offlineDcRef.current?.close();
      offlinePcRef.current?.close();
      try {
        if (bleDeviceRef.current?.gatt?.connected) {
          bleDeviceRef.current.gatt.disconnect();
        }
      } catch {
        // ignore
      }
    };
  }, []);

  const isHostAuthoritative = useMemo(() => {
    if (connectionMode === 'bot' || connectionMode === 'local') return true;
    if (connectionMode === 'bluetooth') {
      if (bleStatus === 'connected') return true;
      if (offlineConnected) return offlineRole === 'host';
      return true;
    }
    if (activeRoom) return activeRoom.hostUserId === myUid;
    return true;
  }, [activeRoom, bleStatus, connectionMode, myUid, offlineConnected, offlineRole]);

  const activeColor: LudoColor = activePlayers[currentIdx % Math.max(1, activePlayers.length)] || 'red';

  const currentPlayerConfig = useMemo(
    () => playersConfig.find((p) => p.color === activeColor) || playersConfig[0],
    [activeColor, playersConfig]
  );

  const canLocalHumanAct = useMemo(() => {
    if (phase !== 'PLAYING' || isAnimatingHop || isRolling) return false;
    if (currentPlayerConfig?.seat !== 'human') return false;
    if (connectionMode === 'bot' || connectionMode === 'local') return true;
    if (connectionMode === 'bluetooth') {
      if (offlineConnected) {
        const myColor = offlineRole === 'host' ? activePlayers[0] : activePlayers[1];
        return myColor === activeColor;
      }
      return true;
    }
    if (activeRoom) {
      const assignedUid = seatUids[activeColor];
      return !assignedUid || assignedUid === myUid;
    }
    return true;
  }, [
    activeColor,
    activePlayers,
    activeRoom,
    connectionMode,
    currentPlayerConfig?.seat,
    isAnimatingHop,
    isRolling,
    myUid,
    offlineConnected,
    offlineRole,
    phase,
    seatUids,
  ]);

  const validTokenIds = useMemo(() => {
    if (!awaitingMove || dice === null || !canLocalHumanAct) return [];
    return getValidTokenIds(tokens[activeColor], dice, settings.exactHomeRoll);
  }, [activeColor, awaitingMove, canLocalHumanAct, dice, settings.exactHomeRoll, tokens]);

  const copyText = useCallback(async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLabel(label);
      window.setTimeout(() => setCopiedLabel(null), 2000);
    } catch {
      // Fallback ignored
    }
  }, []);

  // Send wire payload across active transport (Online WebRTC/Firestore, Offline P2P, Bluetooth BLE)
  const broadcastWire = useCallback(
    async (msg: LudoWireMessage, targetRoom?: GameRoomDocument | null) => {
      const raw = JSON.stringify(msg);

      if (offlineDcRef.current?.readyState === 'open') {
        try {
          offlineDcRef.current.send(raw);
        } catch {
          // ignore
        }
      }

      if (bleRxRef.current && bleDeviceRef.current?.gatt?.connected) {
        try {
          const encoded = new TextEncoder().encode(`${raw}\n`);
          const chunkSize = 180;
          for (let i = 0; i < encoded.length; i += chunkSize) {
            const slice = encoded.slice(i, i + chunkSize);
            if (bleRxRef.current.writeValueWithoutResponse) {
              await bleRxRef.current.writeValueWithoutResponse(slice);
            } else if (bleRxRef.current.writeValue) {
              await bleRxRef.current.writeValue(slice);
            }
          }
        } catch {
          // ignore BLE chunk write glitch
        }
      }

      const roomToUse = targetRoom ?? activeRoom;
      if (roomToUse) {
        const sentRtc = rtcPeerRef.current?.sendData(msg as unknown as Record<string, unknown>);
        if (!sentRtc || msg.type === 'ludo_sync') {
          void publishGameRoomEvent({
            roomCode: roomToUse.roomCode,
            gameId: 'ludo',
            senderName: cleanUserName,
            kind: 'state',
            payload: msg as unknown as Record<string, unknown>,
          }).catch(() => {});
        }
      }
    },
    [activeRoom, cleanUserName]
  );

  const pushSyncSnapshot = useCallback(
    (overrides?: Partial<Extract<LudoWireMessage, { type: 'ludo_sync' }>>, roomOverride?: GameRoomDocument | null) => {
      if (!isHostAuthoritative) return;
      seqRef.current += 1;
      const syncMsg: LudoWireMessage = {
        type: 'ludo_sync',
        seq: seqRef.current,
        phase: overrides?.phase ?? phase,
        players: overrides?.players ?? playersConfig,
        seatUids: overrides?.seatUids ?? seatUids,
        tokens: overrides?.tokens ?? tokens,
        currentIdx: overrides?.currentIdx ?? currentIdx,
        dice: overrides?.dice !== undefined ? overrides.dice : dice,
        awaitingMove: overrides?.awaitingMove ?? awaitingMove,
        consecutiveSixes: overrides?.consecutiveSixes ?? consecutiveSixes,
        winner: overrides?.winner !== undefined ? overrides.winner : winner,
        banner: overrides?.banner ?? banner,
        matchCaptures: overrides?.matchCaptures ?? matchCaptures,
        matchSixes: overrides?.matchSixes ?? matchSixes,
      };
      void broadcastWire(syncMsg, roomOverride);
    },
    [
      awaitingMove,
      banner,
      broadcastWire,
      consecutiveSixes,
      currentIdx,
      dice,
      isHostAuthoritative,
      matchCaptures,
      matchSixes,
      phase,
      playersConfig,
      seatUids,
      tokens,
      winner,
    ]
  );

  // Refs for latest authoritative callbacks inside listeners
  const handleRollRef = useRef<() => void>(() => {});
  const handleMoveRef = useRef<(tokenId: number) => void>(() => {});

  const handleIncomingWire = useCallback(
    (rawJson: string, senderUid?: string) => {
      let msg: LudoWireMessage;
      try {
        msg = JSON.parse(rawJson) as LudoWireMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ludo_sync') {
        if (isHostAuthoritative && senderUid === myUid) return;
        setPhase(msg.phase);
        setPlayersConfig(msg.players);
        setSeatUids(msg.seatUids);
        setTokens(msg.tokens);
        setActivePlayers(msg.players.filter((p) => p.seat !== 'off').map((p) => p.color));
        setCurrentIdx(msg.currentIdx);
        setDice(msg.dice);
        setAwaitingMove(msg.awaitingMove);
        setConsecutiveSixes(msg.consecutiveSixes);
        setWinner(msg.winner);
        setBanner(msg.banner);
        setMatchCaptures(msg.matchCaptures);
        setMatchSixes(msg.matchSixes);
        return;
      }

      if (msg.type === 'ludo_intent' && isHostAuthoritative) {
        const expectedUid = seatUids[activeColor];
        if (expectedUid && expectedUid !== msg.senderUid) return;
        if (msg.action === 'roll') {
          handleRollRef.current();
        } else if (msg.action === 'move' && typeof msg.tokenId === 'number') {
          handleMoveRef.current(msg.tokenId);
        }
      }
    },
    [activeColor, isHostAuthoritative, myUid, seatUids]
  );

  // Generate QR for active online room deep link
  useEffect(() => {
    if (!activeRoom) {
      setRoomQrUrl(null);
      return;
    }
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const deepLink = `${origin}/?view=games&game=ludo&room=${activeRoom.roomCode}`;
    void QRCode.toDataURL(deepLink, {
      width: 200,
      margin: 1,
      color: { dark: '#050507', light: '#F5C563' },
    })
      .then((url) => {
        if (isMountedRef.current) setRoomQrUrl(url);
      })
      .catch(() => setRoomQrUrl(null));
  }, [activeRoom]);

  // Subscribe to active Firestore room & events
  useEffect(() => {
    if (!activeRoom) return;
    const roomCode = activeRoom.roomCode;
    const isHost = activeRoom.hostUserId === myUid;

    rtcPeerRef.current?.close();
    const peer = new GameWebRtcPeer({
      roomCode,
      gameId: 'ludo',
      myUid,
      myName: cleanUserName,
      isHost,
      onMessage: (raw) => handleIncomingWire(raw),
      onConnectionChange: (connected) => setRtcConnected(connected),
    });
    rtcPeerRef.current = peer;

    const unsubRoom = subscribeGameRoom(
      roomCode,
      (updatedRoom) => {
        if (!updatedRoom) {
          setRoomError('Host closed the room.');
          setActiveRoom(null);
          return;
        }
        setActiveRoom(updatedRoom);
        void peer.handleRoomUpdate(updatedRoom);

        // Map joined participants onto seat colors cleanly in lobby
        if (phase === 'TITLE_MENU') {
          const updatedUids: Partial<Record<LudoColor, string>> = {};
          const nextSeats = playersConfig.map((p, idx) => {
            const participant = updatedRoom.participants[idx];
            if (participant) {
              updatedUids[p.color] = participant.userId;
              return { ...p, name: participant.username, seat: 'human' as LudoSeatType };
            }
            return p;
          });
          setSeatUids(updatedUids);
          setPlayersConfig(nextSeats);
        }
      },
      (err) => setRoomError(err.message)
    );

    const unsubEvents = subscribeGameRoomEvents(
      roomCode,
      (events: GameRoomEventRecord[]) => {
        for (const ev of events) {
          if (seenEventIdsRef.current.has(ev.eventId)) continue;
          seenEventIdsRef.current.add(ev.eventId);
          if (ev.kind === 'signal') {
            void peer.handleSignalEvent(ev);
          } else if (ev.kind === 'state' && ev.senderUid !== myUid) {
            handleIncomingWire(ev.payloadJson, ev.senderUid);
          }
        }
      },
      (err) => setRoomError(err.message)
    );

    return () => {
      unsubRoom();
      unsubEvents();
      peer.close();
      rtcPeerRef.current = null;
      setRtcConnected(false);
    };
    // Intentionally scoped to activeRoom.roomCode & myUid
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoom?.roomCode, myUid]);

  // Start / Restart Match
  const startMatch = useCallback(
    (customSeats?: LudoPlayerConfig[], customUids?: Partial<Record<LudoColor, string>>) => {
      if (botTimerRef.current) window.clearTimeout(botTimerRef.current);
      if (animTimerRef.current) window.clearTimeout(animTimerRef.current);
      if (rollTimerRef.current) window.clearTimeout(rollTimerRef.current);

      const usedSeats = customSeats || playersConfig;
      const enabledColors = usedSeats.filter((p) => p.seat !== 'off').map((p) => p.color);
      if (enabledColors.length < 2) {
        setRoomError('At least 2 active players are required to start.');
        return;
      }

      const freshTokens = createInitialTokens(usedSeats, settings.quickStartOneOut);
      const firstPlayer = usedSeats.find((p) => p.color === enabledColors[0]);
      const startBanner = `${firstPlayer?.name || 'Player 1'}'s turn — Roll the dice!`;

      setTokens(freshTokens);
      setActivePlayers(enabledColors);
      setCurrentIdx(0);
      setDice(null);
      setIsRolling(false);
      setAwaitingMove(false);
      setConsecutiveSixes(0);
      setWinner(null);
      setMatchCaptures(0);
      setMatchSixes(0);
      setHopOverride(null);
      setIsAnimatingHop(false);
      setBanner(startBanner);
      setPhase('PLAYING');

      const nextStats = { ...stats, matchesPlayed: stats.matchesPlayed + 1 };
      setStats(nextStats);
      saveLudoStats(nextStats);

      if (activeRoom || offlineConnected || bleStatus === 'connected') {
        seqRef.current += 1;
        void broadcastWire({
          type: 'ludo_sync',
          seq: seqRef.current,
          phase: 'PLAYING',
          players: usedSeats,
          seatUids: customUids || seatUids,
          tokens: freshTokens,
          currentIdx: 0,
          dice: null,
          awaitingMove: false,
          consecutiveSixes: 0,
          winner: null,
          banner: startBanner,
          matchCaptures: 0,
          matchSixes: 0,
        });
      }
    },
    [
      activeRoom,
      bleStatus,
      broadcastWire,
      offlineConnected,
      playersConfig,
      seatUids,
      settings.quickStartOneOut,
      stats,
    ]
  );

  // Core Move Execution with Hop Animation & Capture Shockwave
  const executeMove = useCallback(
    (tokenId: number) => {
      if (phase !== 'PLAYING' || !awaitingMove || dice === null || isAnimatingHop) return;

      const curColor = activePlayers[currentIdx % activePlayers.length];
      const curPlayer = playersConfig.find((p) => p.color === curColor);

      // Guest sends intent to host instead of mutating directly
      if (!isHostAuthoritative) {
        void broadcastWire({
          type: 'ludo_intent',
          action: 'move',
          senderUid: myUid,
          tokenId,
        });
        return;
      }

      const sim = simulateTokenMove(tokens, activePlayers, curColor, tokenId, dice, {
        safeStarsEnabled: settings.safeStarsEnabled,
        exactHomeRoll: settings.exactHomeRoll,
        captureBonusTurn: settings.captureBonusTurn,
      });
      if (!sim) return;

      setAwaitingMove(false);
      setIsAnimatingHop(true);

      const hopSteps: number[] = [];
      if (sim.fromSteps === -1) {
        hopSteps.push(0);
      } else {
        for (let s = sim.fromSteps + 1; s <= sim.toSteps; s += 1) {
          hopSteps.push(s);
        }
      }

      const hopDelay = settings.speedMode === 'turbo' ? 52 : 108;
      let stepPointer = 0;

      const finalizeMove = () => {
        setHopOverride(null);
        setIsAnimatingHop(false);

        const nextTokens: Record<LudoColor, LudoToken[]> = {
          red: tokens.red.map((t) => ({ ...t })),
          green: tokens.green.map((t) => ({ ...t })),
          yellow: tokens.yellow.map((t) => ({ ...t })),
          blue: tokens.blue.map((t) => ({ ...t })),
        };

        nextTokens[curColor][tokenId].steps = sim.toSteps;

        let capturedCount = 0;
        if (sim.capturedTokens.length > 0) {
          capturedCount = sim.capturedTokens.length;
          for (const cap of sim.capturedTokens) {
            nextTokens[cap.color][cap.id].steps = -1;
          }
          const landedCoord = getTokenCoord({ id: tokenId, color: curColor, steps: sim.toSteps });
          setCaptureFlashCoord(landedCoord);
          window.setTimeout(() => setCaptureFlashCoord(null), 550);
          ludoAudio.capture();
          triggerHaptic(settings.vibrationEnabled, [35, 30, 50]);
        } else if (sim.reachedHome) {
          ludoAudio.homeGoal();
          triggerHaptic(settings.vibrationEnabled, [25, 25, 45]);
        }

        const updatedMatchCaptures = matchCaptures + capturedCount;
        if (capturedCount > 0) {
          setMatchCaptures(updatedMatchCaptures);
          const nextStats = { ...stats, captures: stats.captures + capturedCount };
          setStats(nextStats);
          saveLudoStats(nextStats);
        }

        const didWin = isPlayerFinished(nextTokens[curColor]);
        if (didWin) {
          ludoAudio.victory();
          triggerHaptic(settings.vibrationEnabled, [50, 40, 80]);
          const winBanner = `${curPlayer?.name || COLOR_THEME[curColor].label} claims the Crown!`;
          setTokens(nextTokens);
          setWinner(curColor);
          setPhase('GAME_OVER');
          setBanner(winBanner);

          if (curPlayer?.seat === 'human') {
            const nextStats = {
              ...stats,
              captures: stats.captures + capturedCount,
              humanWins: stats.humanWins + 1,
            };
            setStats(nextStats);
            saveLudoStats(nextStats);
          }

          pushSyncSnapshot({
            phase: 'GAME_OVER',
            tokens: nextTokens,
            winner: curColor,
            awaitingMove: false,
            banner: winBanner,
            matchCaptures: updatedMatchCaptures,
          });
          return;
        }

        const keepTurn = sim.bonusTurn;
        const nextIdx = keepTurn ? currentIdx : (currentIdx + 1) % activePlayers.length;
        const nextPlayerColor = activePlayers[nextIdx];
        const nextPlayer = playersConfig.find((p) => p.color === nextPlayerColor);
        const nextSixStreak = keepTurn && dice === 6 ? consecutiveSixes : 0;

        let nextBanner = `${nextPlayer?.name || COLOR_THEME[nextPlayerColor].label}'s turn — Roll!`;
        if (capturedCount > 0) {
          nextBanner = `${curPlayer?.name} captured ${capturedCount} pawn${capturedCount > 1 ? 's' : ''}! Bonus Roll!`;
        } else if (sim.reachedHome) {
          nextBanner = `${curPlayer?.name} reached the Royal Sanctuary! Bonus Roll!`;
        } else if (dice === 6) {
          nextBanner = `${curPlayer?.name} rolled a 6 — Bonus Roll!`;
        }

        setTokens(nextTokens);
        setCurrentIdx(nextIdx);
        setConsecutiveSixes(nextSixStreak);
        setDice(null);
        setBanner(nextBanner);

        pushSyncSnapshot({
          tokens: nextTokens,
          currentIdx: nextIdx,
          consecutiveSixes: nextSixStreak,
          dice: null,
          awaitingMove: false,
          banner: nextBanner,
          matchCaptures: updatedMatchCaptures,
        });
      };

      const stepForward = () => {
        if (!isMountedRef.current) return;
        if (stepPointer >= hopSteps.length) {
          finalizeMove();
          return;
        }
        const s = hopSteps[stepPointer];
        const coord = getTokenCoord({ id: tokenId, color: curColor, steps: s });
        setHopOverride({ color: curColor, id: tokenId, coord });
        ludoAudio.hop(stepPointer);
        stepPointer += 1;
        animTimerRef.current = window.setTimeout(stepForward, hopDelay);
      };

      stepForward();
    },
    [
      activePlayers,
      awaitingMove,
      broadcastWire,
      consecutiveSixes,
      currentIdx,
      dice,
      isAnimatingHop,
      isHostAuthoritative,
      matchCaptures,
      myUid,
      phase,
      playersConfig,
      pushSyncSnapshot,
      settings.captureBonusTurn,
      settings.exactHomeRoll,
      settings.safeStarsEnabled,
      settings.speedMode,
      settings.vibrationEnabled,
      stats,
      tokens,
    ]
  );

  // Core Dice Roll Handler
  const handleRollDice = useCallback(() => {
    if (phase !== 'PLAYING' || awaitingMove || isRolling || isAnimatingHop) return;

    const curColor = activePlayers[currentIdx % activePlayers.length];
    const curPlayer = playersConfig.find((p) => p.color === curColor);

    if (!isHostAuthoritative) {
      void broadcastWire({
        type: 'ludo_intent',
        action: 'roll',
        senderUid: myUid,
      });
      return;
    }

    setIsRolling(true);
    ludoAudio.diceRoll();
    triggerHaptic(settings.vibrationEnabled, 18);

    const rollDuration = settings.speedMode === 'turbo' ? 220 : 420;
    const rolledValue = 1 + Math.floor(Math.random() * 6);

    rollTimerRef.current = window.setTimeout(() => {
      if (!isMountedRef.current) return;
      setIsRolling(false);
      setDice(rolledValue);

      let updatedSixesCount = matchSixes;
      if (rolledValue === 6) {
        ludoAudio.rolledSix();
        triggerHaptic(settings.vibrationEnabled, [25, 25, 35]);
        updatedSixesCount = matchSixes + 1;
        setMatchSixes(updatedSixesCount);
        const nextStats = { ...stats, sixesRolled: stats.sixesRolled + 1 };
        setStats(nextStats);
        saveLudoStats(nextStats);
      }

      const nextStreak = rolledValue === 6 ? consecutiveSixes + 1 : 0;

      // Three consecutive sixes penalty
      if (settings.threeSixesPenalty && nextStreak >= 3) {
        const nextIdx = (currentIdx + 1) % activePlayers.length;
        const nextColor = activePlayers[nextIdx];
        const nextP = playersConfig.find((p) => p.color === nextColor);
        const penaltyBanner = `${curPlayer?.name} rolled 3 sixes in a row! Turn forfeited — ${nextP?.name}'s turn.`;
        setConsecutiveSixes(0);
        setBanner(penaltyBanner);
        setAwaitingMove(false);

        pushSyncSnapshot({
          dice: rolledValue,
          consecutiveSixes: 0,
          awaitingMove: false,
          banner: penaltyBanner,
          matchSixes: updatedSixesCount,
        });

        botTimerRef.current = window.setTimeout(() => {
          if (!isMountedRef.current) return;
          setCurrentIdx(nextIdx);
          setDice(null);
          pushSyncSnapshot({
            currentIdx: nextIdx,
            dice: null,
            consecutiveSixes: 0,
            awaitingMove: false,
            banner: `${nextP?.name}'s turn — Roll!`,
            matchSixes: updatedSixesCount,
          });
        }, 900);
        return;
      }

      const validIds = getValidTokenIds(tokens[curColor], rolledValue, settings.exactHomeRoll);
      if (validIds.length === 0) {
        const nextIdx = (currentIdx + 1) % activePlayers.length;
        const nextColor = activePlayers[nextIdx];
        const nextP = playersConfig.find((p) => p.color === nextColor);
        const noMoveBanner = `${curPlayer?.name} rolled ${rolledValue} — No valid move.`;
        setConsecutiveSixes(0);
        setAwaitingMove(false);
        setBanner(noMoveBanner);

        pushSyncSnapshot({
          dice: rolledValue,
          consecutiveSixes: 0,
          awaitingMove: false,
          banner: noMoveBanner,
          matchSixes: updatedSixesCount,
        });

        botTimerRef.current = window.setTimeout(() => {
          if (!isMountedRef.current) return;
          setCurrentIdx(nextIdx);
          setDice(null);
          const turnMsg = `${nextP?.name}'s turn — Roll!`;
          setBanner(turnMsg);
          pushSyncSnapshot({
            currentIdx: nextIdx,
            dice: null,
            consecutiveSixes: 0,
            awaitingMove: false,
            banner: turnMsg,
            matchSixes: updatedSixesCount,
          });
        }, settings.speedMode === 'turbo' ? 450 : 750);
        return;
      }

      const selectBanner = `${curPlayer?.name} rolled ${rolledValue}! Select a highlighted pawn.`;
      setConsecutiveSixes(nextStreak);
      setAwaitingMove(true);
      setBanner(selectBanner);

      pushSyncSnapshot({
        dice: rolledValue,
        consecutiveSixes: nextStreak,
        awaitingMove: true,
        banner: selectBanner,
        matchSixes: updatedSixesCount,
      });
    }, rollDuration);
  }, [
    activePlayers,
    awaitingMove,
    broadcastWire,
    consecutiveSixes,
    currentIdx,
    isAnimatingHop,
    isHostAuthoritative,
    isRolling,
    matchSixes,
    myUid,
    phase,
    playersConfig,
    pushSyncSnapshot,
    settings.exactHomeRoll,
    settings.speedMode,
    settings.threeSixesPenalty,
    settings.vibrationEnabled,
    stats,
    tokens,
  ]);

  useEffect(() => {
    handleRollRef.current = handleRollDice;
    handleMoveRef.current = executeMove;
  }, [executeMove, handleRollDice]);

  // Bot Auto-Play & Smart Single-Option Human Auto-Move
  useEffect(() => {
    if (phase !== 'PLAYING' || !isHostAuthoritative || isAnimatingHop || isRolling) return;

    const curColor = activePlayers[currentIdx % activePlayers.length];
    const curPlayer = playersConfig.find((p) => p.color === curColor);
    if (!curPlayer) return;

    if (curPlayer.seat === 'bot') {
      const delay = settings.speedMode === 'turbo' ? 320 : 620;
      if (!awaitingMove && dice === null) {
        botTimerRef.current = window.setTimeout(() => handleRollDice(), delay);
      } else if (awaitingMove && dice !== null) {
        const pickedId = pickSmartBotTokenId(
          tokens,
          activePlayers,
          curColor,
          dice,
          settings.difficulty,
          {
            safeStarsEnabled: settings.safeStarsEnabled,
            exactHomeRoll: settings.exactHomeRoll,
            captureBonusTurn: settings.captureBonusTurn,
          }
        );
        if (pickedId !== null) {
          botTimerRef.current = window.setTimeout(() => executeMove(pickedId), delay);
        }
      }
    } else if (
      curPlayer.seat === 'human' &&
      settings.autoMoveSingleOption &&
      awaitingMove &&
      dice !== null
    ) {
      const valid = getValidTokenIds(tokens[curColor], dice, settings.exactHomeRoll);
      // Only auto-move when 1 distinct board behavior exists (or single valid token)
      const shouldAuto =
        valid.length === 1 ||
        (valid.length > 1 &&
          valid.every((id) => tokens[curColor][id].steps === -1));
      if (shouldAuto && canLocalHumanAct) {
        botTimerRef.current = window.setTimeout(
          () => executeMove(valid[0]),
          settings.speedMode === 'turbo' ? 180 : 340
        );
      }
    }

    return () => {
      if (botTimerRef.current) window.clearTimeout(botTimerRef.current);
    };
  }, [
    activePlayers,
    awaitingMove,
    canLocalHumanAct,
    currentIdx,
    dice,
    executeMove,
    handleRollDice,
    isAnimatingHop,
    isHostAuthoritative,
    isRolling,
    phase,
    playersConfig,
    settings.autoMoveSingleOption,
    settings.captureBonusTurn,
    settings.difficulty,
    settings.exactHomeRoll,
    settings.safeStarsEnabled,
    settings.speedMode,
    tokens,
  ]);

  // Keyboard shortcuts (Space to roll, 1-4 to pick highlighted pawn)
  useEffect(() => {
    if (phase !== 'PLAYING' || settingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (canLocalHumanAct && !awaitingMove) handleRollDice();
      } else if (['Digit1', 'Digit2', 'Digit3', 'Digit4'].includes(e.code) && awaitingMove && canLocalHumanAct) {
        const idx = Number(e.code.replace('Digit', '')) - 1;
        if (validTokenIds[idx] !== undefined) {
          executeMove(validTokenIds[idx]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [awaitingMove, canLocalHumanAct, executeMove, handleRollDice, phase, settingsOpen, validTokenIds]);

  // ============================================================================
  // ONLINE CODE & SEARCH HANDLERS
  // ============================================================================
  const handleCreateOnlineRoom = async (challengeTarget?: SearchableProfile) => {
    setRoomError(null);
    setRoomLoading(true);
    try {
      const room = await createGameRoom({
        gameId: 'ludo',
        hostName: cleanUserName,
        transport: 'online',
      });
      setActiveRoom(room);
      setChallengedPlayer(challengeTarget || null);
      const nextSeats: LudoPlayerConfig[] = [
        { color: 'red', name: cleanUserName, seat: 'human' },
        {
          color: 'green',
          name: challengeTarget ? challengeTarget.displayName : 'Waiting...',
          seat: 'human',
        },
        { color: 'yellow', name: 'Titan AI', seat: 'off' },
        { color: 'blue', name: 'Valkyrie AI', seat: 'off' },
      ];
      setPlayersConfig(nextSeats);
      setSeatUids({ red: myUid });
      setConnectionMode('code');

      if (challengeTarget) {
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        const inviteUrl = `${origin}/?view=games&game=ludo&room=${room.roomCode}`;
        void copyText(inviteUrl, `Invite link copied for ${challengeTarget.displayName}!`);
      }
    } catch (err) {
      const { message } = extractGameErrorDetails(err);
      setRoomError(message);
    } finally {
      setRoomLoading(false);
    }
  };

  const handleJoinOnlineRoom = async (codeOverride?: string) => {
    const clean = normalizeGameRoomCode(codeOverride ?? roomCodeInput);
    if (!clean) {
      setRoomError('Enter a 4–24 character room code first.');
      return;
    }
    setRoomError(null);
    setRoomLoading(true);
    try {
      const joined = await joinGameRoom({
        roomCode: clean,
        expectedGameId: 'ludo',
        playerName: cleanUserName,
        maxPlayers: 4,
      });
      setActiveRoom(joined);
      setConnectionMode('code');
    } catch (err) {
      const { message } = extractGameErrorDetails(err);
      setRoomError(message);
    } finally {
      setRoomLoading(false);
    }
  };

  const handleQuickMatch = async () => {
    setRoomError(null);
    setRoomLoading(true);
    try {
      const res = await findOrCreateQuickMatchRoom({
        lobbySlotCode: 'LUDO_QM_ARENA',
        gameId: 'ludo',
        playerName: cleanUserName,
      });
      setActiveRoom(res.room);
      setConnectionMode('code');
      if (res.status === 'matched') {
        setBanner(`Matched with ${res.room.hostName}!`);
      } else {
        setBanner(`Searching queue · Room ${res.room.roomCode} open.`);
      }
    } catch (err) {
      const { message } = extractGameErrorDetails(err);
      setRoomError(message);
    } finally {
      setRoomLoading(false);
    }
  };

  // Search Real Temple Cinema Profiles in Firestore
  const loadSearchablePlayers = useCallback(async () => {
    setSearchError(null);
    setSearchLoading(true);
    try {
      await waitForAuthReady();
      if (!auth.currentUser) {
        setSearchError('Sign in to search and challenge Temple Cinema players.');
        setProfileDirectory([]);
        return;
      }
      const q = query(collection(db, 'profiles'), limit(60));
      const snap = await getDocs(q);
      const list: SearchableProfile[] = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            uid: d.id,
            displayName: String(data.displayName || data.username || 'Cinema Member'),
            username: String(data.username || ''),
            photoURL: typeof data.photoURL === 'string' ? data.photoURL : undefined,
          };
        })
        .filter((p) => p.uid !== auth.currentUser?.uid);
      setProfileDirectory(list);
    } catch (err) {
      const { message } = extractGameErrorDetails(err);
      setSearchError(message);
    } finally {
      setSearchLoading(false);
    }
  }, []);

  useEffect(() => {
    if (connectionMode === 'search' && profileDirectory.length === 0 && !searchLoading) {
      void loadSearchablePlayers();
    }
  }, [connectionMode, loadSearchablePlayers, profileDirectory.length, searchLoading]);

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return profileDirectory.slice(0, 12);
    return profileDirectory
      .filter(
        (p) =>
          p.displayName.toLowerCase().includes(q) ||
          p.username.toLowerCase().includes(q) ||
          p.uid.toLowerCase().includes(q)
      )
      .slice(0, 16);
  }, [profileDirectory, searchQuery]);

  // ============================================================================
  // BLUETOOTH GATT & OFFLINE P2P WEBRTC HANDLERS
  // ============================================================================
  const handleConnectBluetooth = async () => {
    setBleMessage(null);
    const navWithBt = navigator as Navigator & {
      bluetooth?: {
        requestDevice: (opts: {
          filters: Array<{ services: string[] }>;
          optionalServices?: string[];
        }) => Promise<BleDeviceLike>;
      };
    };

    if (typeof navigator === 'undefined' || !navWithBt.bluetooth) {
      setBleStatus('error');
      setBleMessage(
        'Web Bluetooth requires Chrome, Edge, or Android HTTPS. Use Nearby Offline P2P below for instant zero-internet phone-to-phone play.'
      );
      return;
    }

    try {
      setBleStatus('connecting');
      const device = await navWithBt.bluetooth.requestDevice({
        filters: [{ services: [BLE_UART_SERVICE] }],
        optionalServices: [BLE_UART_SERVICE],
      });
      bleDeviceRef.current = device;
      setBleDeviceName(device.name || 'Bluetooth Ludo');

      const server = await device.gatt?.connect();
      if (!server) throw new Error('Could not open Bluetooth GATT channel.');

      const service = await server.getPrimaryService(BLE_UART_SERVICE);
      const rxChar = await service.getCharacteristic(BLE_UART_RX_CHAR);
      const txChar = await service.getCharacteristic(BLE_UART_TX_CHAR);
      bleRxRef.current = rxChar;

      await txChar.startNotifications();
      txChar.addEventListener('characteristicvaluechanged', (ev: Event) => {
        const target = ev.target as unknown as BleCharacteristicLike;
        if (!target.value) return;
        const chunk = new TextDecoder().decode(target.value);
        bleBufferRef.current += chunk;
        const lines = bleBufferRef.current.split('\n');
        bleBufferRef.current = lines.pop() || '';
        for (const line of lines) {
          if (line.trim()) handleIncomingWire(line.trim());
        }
      });

      device.addEventListener('gattserverdisconnected', () => {
        setBleStatus('idle');
        setBleMessage('Bluetooth peer disconnected.');
      });

      setBleStatus('connected');
      setBleMessage(`Paired with ${device.name || 'Bluetooth Companion'}.`);
      const btSeats: LudoPlayerConfig[] = [
        { color: 'red', name: cleanUserName, seat: 'human' },
        { color: 'yellow', name: device.name || 'Bluetooth Peer', seat: 'human' },
        { color: 'green', name: 'Solos AI', seat: 'off' },
        { color: 'blue', name: 'Valkyrie AI', seat: 'off' },
      ];
      setPlayersConfig(btSeats);
      startMatch(btSeats);
    } catch (err) {
      setBleStatus('error');
      const msg = err instanceof Error ? err.message : 'Bluetooth scan cancelled.';
      setBleMessage(
        /cancel/i.test(msg)
          ? 'Bluetooth picker cancelled.'
          : `${msg} Tip: For direct phone-to-phone without BLE peripherals, use Offline Wi-Fi/Hotspot P2P below.`
      );
    }
  };

  const wireOfflineChannel = useCallback(
    (dc: RTCDataChannel, role: 'host' | 'guest') => {
      offlineDcRef.current = dc;
      dc.onopen = () => {
        setOfflineConnected(true);
        setOfflineRole(role);
        setBleMessage('Offline Direct P2P link active!');
        if (role === 'host') {
          const p2pSeats: LudoPlayerConfig[] = [
            { color: 'red', name: cleanUserName, seat: 'human' },
            { color: 'yellow', name: 'Nearby Guest', seat: 'human' },
            { color: 'green', name: 'Solos AI', seat: 'off' },
            { color: 'blue', name: 'Valkyrie AI', seat: 'off' },
          ];
          setPlayersConfig(p2pSeats);
          startMatch(p2pSeats);
        }
      };
      dc.onclose = () => {
        setOfflineConnected(false);
      };
      dc.onmessage = (ev) => {
        if (typeof ev.data === 'string') handleIncomingWire(ev.data);
      };
    },
    [cleanUserName, handleIncomingWire, startMatch]
  );

  const handleHostOfflineOffer = async () => {
    try {
      offlineDcRef.current?.close();
      offlinePcRef.current?.close();
      const pc = new RTCPeerConnection({ iceServers: [] });
      offlinePcRef.current = pc;
      setOfflineRole('host');

      const dc = pc.createDataChannel('ludo-offline', { ordered: true });
      wireOfflineChannel(dc, 'host');

      const gathered = new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 900);
        pc.onicecandidate = (e) => {
          if (!e.candidate) {
            window.clearTimeout(timer);
            resolve();
          }
        };
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await gathered;
      if (!pc.localDescription) return;
      const code = encodeOfflineSignal(pc.localDescription);
      setOfflineOfferCode(code);
      setBleMessage('Share this Host Offer Code with the nearby player, then paste their Reply Code.');
      if (code.length < 2200) {
        void QRCode.toDataURL(code, { width: 170, margin: 1 })
          .then(setOfflineQrUrl)
          .catch(() => setOfflineQrUrl(null));
      } else {
        setOfflineQrUrl(null);
      }
    } catch {
      setBleMessage('Could not create offline peer offer on this browser.');
    }
  };

  const handleGuestAcceptOffer = async () => {
    try {
      offlineDcRef.current?.close();
      offlinePcRef.current?.close();
      const pc = new RTCPeerConnection({ iceServers: [] });
      offlinePcRef.current = pc;
      setOfflineRole('guest');

      pc.ondatachannel = (ev) => wireOfflineChannel(ev.channel, 'guest');

      const offerDesc = decodeOfflineSignal(offlineRemoteInput);
      await pc.setRemoteDescription(new RTCSessionDescription(offerDesc));

      const gathered = new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 900);
        pc.onicecandidate = (e) => {
          if (!e.candidate) {
            window.clearTimeout(timer);
            resolve();
          }
        };
      });

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await gathered;
      if (!pc.localDescription) return;
      const ansCode = encodeOfflineSignal(pc.localDescription);
      setOfflineAnswerCode(ansCode);
      setBleMessage('Send this Reply Code back to the Host to connect instantly!');
    } catch {
      setBleMessage('Invalid Host Offer Code. Check the copied text and retry.');
    }
  };

  const handleHostFinalizeAnswer = async () => {
    try {
      const pc = offlinePcRef.current;
      if (!pc) return;
      const ansDesc = decodeOfflineSignal(offlineRemoteInput);
      await pc.setRemoteDescription(new RTCSessionDescription(ansDesc));
      setBleMessage('Connecting directly over local wireless...');
    } catch {
      setBleMessage('Invalid Guest Reply Code.');
    }
  };

  // ============================================================================
  // COMPUTED BOARD DATA & MULTI-TOKEN STACK OFFSETS
  // ============================================================================
  const themeStyle = BOARD_THEME_STYLES[settings.boardTheme];

  const trackCellLookup = useMemo(() => {
    const map = new Map<
      string,
      {
        kind: 'track' | 'homeLane';
        ringIdx?: number;
        color?: LudoColor;
        isStart?: boolean;
        isStar?: boolean;
      }
    >();

    MAIN_TRACK_COORDS.forEach((coord, idx) => {
      const startColor = START_RING_REVERSE[idx];
      map.set(`${coord.r},${coord.c}`, {
        kind: 'track',
        ringIdx: idx,
        color: startColor,
        isStart: Boolean(startColor),
        isStar: STAR_RING_INDICES.has(idx),
      });
    });

    COLOR_ORDER.forEach((color) => {
      HOME_LANE_COORDS[color].forEach((coord) => {
        map.set(`${coord.r},${coord.c}`, {
          kind: 'homeLane',
          color,
        });
      });
    });

    return map;
  }, []);

  const renderedTokens = useMemo(() => {
    const rawList: Array<{
      token: LudoToken;
      coord: Coord;
      key: string;
    }> = [];

    for (const color of activePlayers) {
      for (const token of tokens[color]) {
        const isHopping =
          hopOverride && hopOverride.color === color && hopOverride.id === token.id;
        const coord = isHopping ? hopOverride.coord : getTokenCoord(token);
        const key = `${coord.r.toFixed(2)},${coord.c.toFixed(2)}`;
        rawList.push({ token, coord, key });
      }
    }

    const groups = new Map<string, number[]>();
    rawList.forEach((item, idx) => {
      const arr = groups.get(item.key) || [];
      arr.push(idx);
      groups.set(item.key, arr);
    });

    const OFFSETS: Array<[number, number]> = [
      [-1.15, -1.15],
      [1.15, -1.15],
      [-1.15, 1.15],
      [1.15, 1.15],
      [0, -1.4],
      [0, 1.4],
    ];

    return rawList.map((item, idx) => {
      const group = groups.get(item.key) || [idx];
      const posInGroup = group.indexOf(idx);
      const crowded = group.length > 1;
      const offset = crowded ? OFFSETS[posInGroup % OFFSETS.length] : [0, 0];
      const isSelectable =
        item.token.color === activeColor && validTokenIds.includes(item.token.id);
      const validNum = isSelectable ? validTokenIds.indexOf(item.token.id) + 1 : null;
      const isHopping =
        hopOverride && hopOverride.color === item.token.color && hopOverride.id === item.token.id;

      return {
        ...item,
        crowded,
        offsetX: offset[0],
        offsetY: offset[1],
        isSelectable,
        validNum,
        isHopping,
      };
    });
  }, [activeColor, activePlayers, hopOverride, tokens, validTokenIds]);

  const boardCells = useMemo(() => {
    const cells: ReactElement[] = [];
    for (let r = 0; r < 15; r += 1) {
      for (let c = 0; c < 15; c += 1) {
        const inRedYard = r <= 5 && c <= 5;
        const inGreenYard = r <= 5 && c >= 9;
        const inYellowYard = r >= 9 && c >= 9;
        const inBlueYard = r >= 9 && c <= 5;
        const inCenter = r >= 6 && r <= 8 && c >= 6 && c <= 8;

        if (inRedYard || inGreenYard || inYellowYard || inBlueYard || inCenter) {
          cells.push(<div key={`blank-${r}-${c}`} className="pointer-events-none" />);
          continue;
        }

        const meta = trackCellLookup.get(`${r},${c}`);
        let bg = (r + c) % 2 === 0 ? themeStyle.tileNormal : themeStyle.tileAlt;
        if (meta?.color) {
          bg = COLOR_THEME[meta.color].primary;
        } else if (meta?.isStar && settings.safeStarsEnabled) {
          bg = themeStyle.starBg;
        }

        cells.push(
          <div
            key={`cell-${r}-${c}`}
            style={{
              backgroundColor: bg,
              borderColor: themeStyle.tileBorder,
            }}
            className="relative flex items-center justify-center border-[0.5px] select-none"
          >
            {meta?.isStart && meta.color && (
              <svg
                viewBox="0 0 24 24"
                className="h-[58%] w-[58%] text-white/95 drop-shadow"
                style={{ transform: `rotate(${START_ARROW_ROTATION[meta.color]}deg)` }}
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M5 12h11.5l-4.2-4.2 1.4-1.4L20.3 12l-6.6 5.6-1.4-1.4 4.2-4.2H5z" />
              </svg>
            )}
            {meta?.isStar && settings.safeStarsEnabled && (
              <Star
                className="h-[56%] w-[56%] text-[#F5C563] fill-[#F5C563]/30"
                aria-hidden="true"
              />
            )}
          </div>
        );
      }
    }
    return cells;
  }, [settings.safeStarsEnabled, themeStyle, trackCellLookup]);

  const leaveOnlineRoom = async () => {
    if (activeRoom) {
      await leaveOrDeleteGameRoom(activeRoom.roomCode);
      setActiveRoom(null);
      setChallengedPlayer(null);
    }
    setPhase('TITLE_MENU');
  };

  // ============================================================================
  // RENDER
  // ============================================================================
  return (
    <section
      aria-label="Ludo Royal Arena"
      className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-[#07070C] p-3.5 sm:p-6 shadow-[0_24px_64px_rgba(0,0,0,0.65)]"
    >
      {/* Top Arena Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4 mb-5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#E6A93C]/50 bg-gradient-to-br from-[#2B2110] to-[#120F0A] text-[#F5C563] shadow-[0_0_24px_rgba(230,169,60,0.22)]">
            <Crown className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg sm:text-xl font-extrabold tracking-tight text-[#FAFAFA] truncate">
                Ludo Royal Championship
              </h2>
              <span className="rounded-md border border-[#E6A93C]/40 bg-[#E6A93C]/12 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#F5C563]">
                {settings.difficulty} · {settings.speedMode}
              </span>
            </div>
            <p className="text-xs text-[#A1A1AA] truncate">
              Game created by MADUBA CHIGOZIE TEMPLE (SOLOS) · 4-Seat Tactical Ludo
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="studio-glass min-h-[42px] inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C]/55 hover:text-[#F5C563] transition-colors cursor-pointer"
          >
            <Settings className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
            <span>Settings</span>
          </button>

          {phase !== 'TITLE_MENU' && (
            <button
              type="button"
              onClick={() => {
                if (activeRoom) {
                  void leaveOnlineRoom();
                } else {
                  setPhase('TITLE_MENU');
                }
              }}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-[#D4D4D8] hover:text-[#FAFAFA] transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Lobby</span>
            </button>
          )}
        </div>
      </div>

      {/* Real-Time Multiplayer Voice Controls Bar */}
      {activeRoom?.roomCode && (
        <div className="mb-4">
          <VoiceChatBar
            voice={voice}
            roomLabel={`Ludo Room ${activeRoom.roomCode}`}
          />
        </div>
      )}

      {/* Main Responsive Split Grid: Board Left / Controls & Lobby Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT: 15x15 Luxury Interactive Ludo Board */}
        <div className="lg:col-span-7 flex flex-col items-center">
          <div
            className={`relative w-full max-w-[600px] aspect-square rounded-[26px] border-2 p-2 sm:p-3 transition-all duration-300 ${themeStyle.outerFrame}`}
          >
            <div
              className={`relative h-full w-full overflow-hidden rounded-[18px] border ${themeStyle.boardSurface}`}
            >
              {/* 15x15 Track & Corridor Grid */}
              <div
                className="grid h-full w-full"
                style={{
                  gridTemplateColumns: 'repeat(15, minmax(0, 1fr))',
                  gridTemplateRows: 'repeat(15, minmax(0, 1fr))',
                }}
              >
                {boardCells}
              </div>

              {/* 4 Corner Home Yards */}
              {(
                [
                  { color: 'red' as LudoColor, pos: 'top-0 left-0', idx: 0 },
                  { color: 'green' as LudoColor, pos: 'top-0 right-0', idx: 1 },
                  { color: 'yellow' as LudoColor, pos: 'bottom-0 right-0', idx: 2 },
                  { color: 'blue' as LudoColor, pos: 'bottom-0 left-0', idx: 3 },
                ] as const
              ).map(({ color }) => {
                const pConfig = playersConfig.find((p) => p.color === color);
                const isOff = pConfig?.seat === 'off';
                const isActiveTurn = phase === 'PLAYING' && activeColor === color;
                const theme = COLOR_THEME[color];
                const posClass =
                  color === 'red'
                    ? 'top-0 left-0'
                    : color === 'green'
                      ? 'top-0 right-0'
                      : color === 'yellow'
                        ? 'bottom-0 right-0'
                        : 'bottom-0 left-0';
                const finishedCount = tokens[color].filter((t) => t.steps === 56).length;

                return (
                  <div
                    key={`yard-${color}`}
                    style={{
                      width: '40%',
                      height: '40%',
                      backgroundColor: theme.primary,
                      opacity: isOff ? 0.36 : 1,
                    }}
                    className={`absolute ${posClass} p-[6.5%] border border-black/35 transition-opacity`}
                  >
                    {isActiveTurn && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 animate-pulse ring-4 ring-inset ring-[#FDE68A]/85"
                      />
                    )}
                    <div
                      style={{ backgroundColor: themeStyle.yardBg }}
                      className="relative h-full w-full rounded-2xl border border-white/15 shadow-inner flex flex-col justify-between p-1.5"
                    >
                      <div className="flex items-center justify-between gap-1 px-1">
                        <span
                          className="truncate text-[9px] sm:text-[11px] font-bold tracking-tight"
                          style={{ color: theme.light }}
                        >
                          {pConfig?.name || theme.label}
                        </span>
                        {finishedCount > 0 && (
                          <span className="rounded bg-[#E6A93C]/25 px-1 text-[9px] font-mono font-bold text-[#F5C563]">
                            {finishedCount}/4
                          </span>
                        )}
                      </div>

                      {/* 4 Carved Token Pedestals inside Yard */}
                      <div className="grid grid-cols-2 gap-[14%] flex-1 p-[10%] place-items-center">
                        {[0, 1, 2, 3].map((spot) => (
                          <span
                            key={spot}
                            style={{
                              borderColor: theme.border,
                              backgroundColor: theme.softBg,
                            }}
                            className="h-full w-full aspect-square rounded-full border-2 shadow-inner"
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Center 3x3 Home Crown Sanctuary */}
              <div
                style={{
                  top: '40%',
                  left: '40%',
                  width: '20%',
                  height: '20%',
                  backgroundColor: themeStyle.centerBg,
                }}
                className="absolute overflow-hidden border border-[#E6A93C]/45"
              >
                <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
                  {/* Red Left Triangle */}
                  <polygon points="0,0 50,50 0,100" fill={COLOR_THEME.red.primary} />
                  {/* Green Top Triangle */}
                  <polygon points="0,0 100,0 50,50" fill={COLOR_THEME.green.primary} />
                  {/* Yellow Right Triangle */}
                  <polygon points="100,0 100,100 50,50" fill={COLOR_THEME.yellow.primary} />
                  {/* Blue Bottom Triangle */}
                  <polygon points="0,100 100,100 50,50" fill={COLOR_THEME.blue.primary} />
                  <line x1="0" y1="0" x2="100" y2="100" stroke="#09090D" strokeWidth="2.5" />
                  <line x1="100" y1="0" x2="0" y2="100" stroke="#09090D" strokeWidth="2.5" />
                  <circle cx="50" cy="50" r="18" fill="#09090D" stroke="#F5C563" strokeWidth="2.5" />
                </svg>
                <Crown
                  className="pointer-events-none absolute left-1/2 top-1/2 h-[26%] w-[26%] -translate-x-1/2 -translate-y-1/2 text-[#F5C563]"
                  aria-hidden="true"
                />
              </div>

              {/* Capture Shockwave Flash */}
              {captureFlashCoord && (
                <div
                  aria-hidden="true"
                  style={{
                    left: `${((captureFlashCoord.c + 0.5) / 15) * 100}%`,
                    top: `${((captureFlashCoord.r + 0.5) / 15) * 100}%`,
                  }}
                  className="pointer-events-none absolute z-30 h-[11%] w-[11%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#F5C563]/65 ring-4 ring-[#FDE68A] animate-ping"
                />
              )}

              {/* Elevated Multi-Material Jewel Tokens */}
              {renderedTokens.map(
                ({ token, coord, crowded, offsetX, offsetY, isSelectable, validNum, isHopping }) => {
                  const theme = COLOR_THEME[token.color];
                  const leftPct = ((coord.c + 0.5) / 15) * 100 + offsetX;
                  const topPct = ((coord.r + 0.5) / 15) * 100 + offsetY;
                  const isFinished = token.steps === 56;

                  return (
                    <button
                      key={`token-${token.color}-${token.id}`}
                      type="button"
                      disabled={!isSelectable}
                      onClick={() => isSelectable && executeMove(token.id)}
                      aria-label={`${theme.label} pawn ${token.id + 1}${isSelectable ? ' — Tap to move' : ''}`}
                      style={{
                        left: `${leftPct}%`,
                        top: `${topPct}%`,
                        width: crowded ? '4.8%' : '5.6%',
                        height: crowded ? '4.8%' : '5.6%',
                        zIndex: isHopping ? 45 : isSelectable ? 35 : isFinished ? 15 : 22,
                        transform: `translate(-50%, -50%) scale(${isHopping ? 1.24 : isSelectable ? 1.12 : 1})`,
                      }}
                      className={`absolute rounded-full transition-all duration-150 ease-out focus:outline-none ${
                        isSelectable ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      {isSelectable && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute -inset-1.5 rounded-full border-2 border-[#FDE68A] bg-[#F5C563]/25 animate-pulse"
                        />
                      )}
                      {/* Jewel Token Body */}
                      <span
                        style={{
                          background: `radial-gradient(circle at 32% 28%, ${theme.light} 0%, ${theme.primary} 48%, ${theme.dark} 100%)`,
                          boxShadow: isSelectable
                            ? `0 0 14px ${theme.ring}, 0 4px 10px rgba(0,0,0,0.8)`
                            : '0 3px 6px rgba(0,0,0,0.75), inset 0 1px 2px rgba(255,255,255,0.55)',
                        }}
                        className="relative flex h-full w-full items-center justify-center rounded-full border-[2px] border-white/90"
                      >
                        <span className="h-[44%] w-[44%] rounded-full border border-white/45 bg-white/25 flex items-center justify-center">
                          {validNum !== null && validTokenIds.length > 1 && (
                            <span className="text-[8px] sm:text-[9px] font-black text-[#050507] leading-none">
                              {validNum}
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                  );
                }
              )}
            </div>
          </div>

          {/* Live Match Banner Under Board */}
          <div className="mt-3 w-full max-w-[600px] flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#0B0B12] px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="h-2.5 w-2.5 rounded-full shrink-0"
                style={{ backgroundColor: COLOR_THEME[activeColor].primary }}
              />
              <span className="font-medium text-[#FAFAFA] truncate">{banner}</span>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] text-[#A1A1AA] shrink-0 tabular-nums">
              <span>Captures: {matchCaptures}</span>
              <span>6s: {matchSixes}</span>
            </div>
          </div>
        </div>

        {/* RIGHT: Connection Modes, Interactive Dice Dock, Settings & Stats */}
        <div className="lg:col-span-5 space-y-4 min-w-0">
          {/* Interactive Dice & Seat Telemetry Dock (Always Crisp & Accessible During Play) */}
          {phase === 'PLAYING' && (
            <div className="studio-glass rounded-3xl p-5 space-y-5 border border-[#E6A93C]/30">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#E6A93C]">
                    Active Turn
                  </p>
                  <p className="font-display text-lg font-extrabold text-[#FAFAFA] flex items-center gap-2">
                    <span
                      className="h-3 w-3 rounded-full"
                      style={{ backgroundColor: COLOR_THEME[activeColor].primary }}
                    />
                    <span>{currentPlayerConfig?.name}</span>
                  </p>
                </div>

                {consecutiveSixes > 0 && settings.threeSixesPenalty && (
                  <span className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-mono text-[10px] font-bold text-amber-200">
                    6 Streak: {consecutiveSixes}/3
                  </span>
                )}
              </div>

              {/* 3D-Styled Interactive Rolling Die */}
              <div className="flex items-center justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#07070B] p-4">
                <button
                  type="button"
                  disabled={!canLocalHumanAct || awaitingMove || isRolling || isAnimatingHop}
                  onClick={handleRollDice}
                  aria-label="Roll Ludo dice"
                  className={`relative flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl border-2 transition-all duration-200 ${
                    canLocalHumanAct && !awaitingMove && !isRolling
                      ? 'border-[#F5C563] bg-gradient-to-br from-[#FBF6EA] via-[#EFE5CE] to-[#D4C39D] shadow-[0_10px_28px_rgba(230,169,60,0.35)] hover:scale-105 active:scale-95 cursor-pointer'
                      : 'border-white/20 bg-gradient-to-br from-[#1C1C26] to-[#111118] opacity-80 cursor-default'
                  } ${isRolling ? 'animate-spin' : ''}`}
                >
                  {dice ? (
                    <div className="grid grid-cols-3 grid-rows-3 gap-1.5 h-12 w-12 p-1">
                      {Array.from({ length: 9 }).map((_, idx) => {
                        const showPip = PIP_MAP[dice]?.includes(idx);
                        return (
                          <span
                            key={idx}
                            className={`h-2.5 w-2.5 rounded-full ${
                              showPip
                                ? canLocalHumanAct && !awaitingMove
                                  ? dice === 6
                                    ? 'bg-[#B45309]'
                                    : 'bg-[#09090D]'
                                  : 'bg-[#F5C563]'
                                : 'opacity-0'
                            }`}
                          />
                        );
                      })}
                    </div>
                  ) : (
                    <Dices
                      className={`h-9 w-9 ${
                        canLocalHumanAct ? 'text-[#09090D]' : 'text-[#E6A93C]'
                      }`}
                    />
                  )}
                </button>

                <div className="flex-1 space-y-2">
                  <button
                    type="button"
                    disabled={!canLocalHumanAct || awaitingMove || isRolling || isAnimatingHop}
                    onClick={handleRollDice}
                    className={`w-full min-h-[44px] rounded-xl px-4 py-2.5 text-sm font-extrabold transition-all flex items-center justify-center gap-2 ${
                      canLocalHumanAct && !awaitingMove && !isRolling
                        ? 'studio-btn-gold cursor-pointer shadow-[0_8px_24px_rgba(230,169,60,0.28)]'
                        : 'border border-white/10 bg-white/[0.04] text-[#71717A] cursor-not-allowed'
                    }`}
                  >
                    <Dices className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isRolling
                        ? 'Rolling...'
                        : awaitingMove
                          ? `Select Pawn (${dice})`
                          : currentPlayerConfig?.seat === 'bot'
                            ? 'Bot Turn...'
                            : canLocalHumanAct
                              ? 'Roll Dice (Space)'
                              : 'Waiting for Peer...'}
                    </span>
                  </button>
                  <p className="text-[11px] text-[#A1A1AA]">
                    {awaitingMove && validTokenIds.length > 0
                      ? 'Tap a glowing pawn on the board or press keys 1–4.'
                      : 'Roll a 6 to deploy a pawn out of your Royal Yard.'}
                  </p>
                </div>
              </div>

              {/* 4-Seat Live Scoreboard */}
              <div className="grid grid-cols-2 gap-2">
                {activePlayers.map((col) => {
                  const p = playersConfig.find((x) => x.color === col);
                  const finished = tokens[col].filter((t) => t.steps === 56).length;
                  const out = tokens[col].filter((t) => t.steps >= 0 && t.steps < 56).length;
                  const isTurn = col === activeColor;
                  const seatUid = seatUids[col];
                  const voicePeer = voice.getParticipantByUid(seatUid);
                  const isSpeaking = Boolean(seatUid && voice.speakingMap[seatUid]);
                  return (
                    <div
                      key={col}
                      className={`rounded-xl border px-3 py-2 transition-colors ${
                        isTurn
                          ? 'border-[#E6A93C]/65 bg-[#E6A93C]/12'
                          : 'border-white/[0.07] bg-[#0A0A10]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="flex items-center gap-2 text-xs font-bold text-[#FAFAFA] truncate">
                          <SpeakingAvatarRing
                            speaking={isSpeaking}
                            muted={Boolean(voicePeer?.muted)}
                            locallyMuted={Boolean(voicePeer?.locallyMuted)}
                            accentColor={COLOR_THEME[col].primary}
                            size="xs"
                          >
                            <span
                              className="h-3.5 w-3.5 rounded-full shrink-0 border border-white/30"
                              style={{ backgroundColor: COLOR_THEME[col].primary }}
                            />
                          </SpeakingAvatarRing>
                          <span className="truncate">{p?.name}</span>
                        </span>
                        <span className="font-mono text-[10px] text-[#F5C563] shrink-0">
                          {finished}/4 Home
                        </span>
                      </div>
                      <p className="mt-0.5 text-[10px] text-[#71717A]">
                        {p?.seat === 'bot' ? 'AI Tactician' : 'Human'} · {out} active
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* GAME OVER PODIUM */}
          {phase === 'GAME_OVER' && winner && (
            <div className="studio-glass rounded-3xl border border-[#E6A93C]/50 p-6 text-center space-y-4">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-[#F5C563]/60 bg-[#E6A93C]/20 text-[#F5C563]">
                <Trophy className="h-8 w-8" aria-hidden="true" />
              </div>
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#E6A93C]">
                  Royal Champion
                </p>
                <h3 className="font-display text-2xl font-extrabold text-[#FAFAFA] mt-1">
                  {playersConfig.find((p) => p.color === winner)?.name || COLOR_THEME[winner].label}
                </h3>
                <p className="text-xs text-[#A1A1AA] mt-1">
                  All 4 pawns safely crowned inside the Sanctuary!
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2.5 pt-2">
                {isHostAuthoritative && (
                  <button
                    type="button"
                    onClick={() => startMatch()}
                    className="studio-btn-gold min-h-[44px] inline-flex items-center gap-2 rounded-xl px-5 py-2 text-xs font-bold cursor-pointer"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>Rematch Now</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPhase('TITLE_MENU')}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2 text-xs font-semibold text-[#FAFAFA] cursor-pointer"
                >
                  <span>Change Mode</span>
                </button>
              </div>
            </div>
          )}

          {/* TITLE MENU: 5 CONNECTION MODES */}
          {phase === 'TITLE_MENU' && (
            <div className="studio-glass rounded-3xl p-4 sm:p-5 space-y-5 border border-white/[0.1]">
              {/* Mode Selector Tabs */}
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#E6A93C] mb-2">
                  Connection &amp; Play Mode
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 rounded-2xl bg-[#09090F] p-1.5 border border-white/[0.08]">
                  {(
                    [
                      { id: 'bot' as const, label: 'Vs AI Bots', icon: Bot },
                      { id: 'local' as const, label: 'Pass & Play', icon: Users },
                      { id: 'code' as const, label: 'Room Code', icon: Link2 },
                      { id: 'search' as const, label: 'Search Users', icon: Search },
                      { id: 'bluetooth' as const, label: 'Bluetooth / P2P', icon: Bluetooth },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon;
                    const active = connectionMode === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setConnectionMode(tab.id)}
                        className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all cursor-pointer ${
                          active
                            ? 'bg-[#E6A93C] text-[#050507] font-bold shadow'
                            : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* MODE 1 & 2: BOT OR LOCAL PASS & PLAY */}
              {(connectionMode === 'bot' || connectionMode === 'local') && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#FAFAFA]">
                      Configure 2–4 Table Seats
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setPlayersConfig([
                            { color: 'red', name: cleanUserName, seat: 'human' },
                            { color: 'green', name: 'Off', seat: 'off' },
                            {
                              color: 'yellow',
                              name: connectionMode === 'local' ? 'Player 2' : 'Royal AI',
                              seat: connectionMode === 'local' ? 'human' : 'bot',
                            },
                            { color: 'blue', name: 'Off', seat: 'off' },
                          ])
                        }
                        className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#D4D4D8] hover:border-[#E6A93C]/40 cursor-pointer"
                      >
                        1v1 Duel
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPlayersConfig([
                            { color: 'red', name: cleanUserName, seat: 'human' },
                            {
                              color: 'green',
                              name: connectionMode === 'local' ? 'Player 2' : 'Solos AI',
                              seat: connectionMode === 'local' ? 'human' : 'bot',
                            },
                            {
                              color: 'yellow',
                              name: connectionMode === 'local' ? 'Player 3' : 'Titan AI',
                              seat: connectionMode === 'local' ? 'human' : 'bot',
                            },
                            {
                              color: 'blue',
                              name: connectionMode === 'local' ? 'Player 4' : 'Valkyrie AI',
                              seat: connectionMode === 'local' ? 'human' : 'bot',
                            },
                          ])
                        }
                        className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#D4D4D8] hover:border-[#E6A93C]/40 cursor-pointer"
                      >
                        4-Player
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {playersConfig.map((seat, idx) => (
                      <div
                        key={seat.color}
                        className="flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#0B0B12] px-3 py-2"
                      >
                        <span
                          className="h-3.5 w-3.5 rounded-full shrink-0"
                          style={{ backgroundColor: COLOR_THEME[seat.color].primary }}
                        />
                        <input
                          type="text"
                          maxLength={18}
                          disabled={seat.seat === 'off'}
                          value={seat.name}
                          onChange={(e) => {
                            const next = [...playersConfig];
                            next[idx] = { ...seat, name: e.target.value };
                            setPlayersConfig(next);
                          }}
                          className="flex-1 min-w-0 bg-transparent text-xs font-semibold text-[#FAFAFA] focus:outline-none disabled:opacity-40"
                        />
                        <div className="flex items-center gap-1 rounded-lg bg-[#14141E] p-0.5 border border-white/[0.08]">
                          {(['human', 'bot', 'off'] as LudoSeatType[]).map((sType) => (
                            <button
                              key={sType}
                              type="button"
                              onClick={() => {
                                const next = [...playersConfig];
                                next[idx] = {
                                  ...seat,
                                  seat: sType,
                                  name:
                                    sType === 'bot' && seat.name === 'Off'
                                      ? `${COLOR_THEME[seat.color].label} AI`
                                      : sType === 'human' && seat.name === 'Off'
                                        ? `Player ${idx + 1}`
                                        : seat.name,
                                };
                                setPlayersConfig(next);
                              }}
                              className={`rounded-md px-2 py-1 text-[10px] font-bold uppercase cursor-pointer transition-colors ${
                                seat.seat === sType
                                  ? 'bg-[#E6A93C] text-[#050507]'
                                  : 'text-[#71717A] hover:text-[#D4D4D8]'
                              }`}
                            >
                              {sType}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => startMatch()}
                    className="studio-btn-gold w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl px-5 py-3 text-sm font-extrabold cursor-pointer shadow-[0_12px_32px_rgba(230,169,60,0.3)]"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>Launch Ludo Royal Match</span>
                  </button>
                </div>
              )}

              {/* MODE 3: CODE GENERATION & ONLINE ROOM */}
              {connectionMode === 'code' && (
                <div className="space-y-4">
                  {roomError && (
                    <div className="rounded-xl border border-red-500/40 bg-red-950/35 px-3.5 py-2.5 text-xs text-red-200">
                      {roomError}
                    </div>
                  )}

                  {!activeRoom ? (
                    <>
                      <button
                        type="button"
                        disabled={roomLoading}
                        onClick={() => void handleCreateOnlineRoom()}
                        className="studio-btn-gold w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-extrabold cursor-pointer disabled:opacity-60"
                      >
                        <Sparkles className="h-4 w-4" />
                        <span>{roomLoading ? 'Generating Room...' : 'Generate Online Room Code'}</span>
                      </button>

                      <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B12] p-3.5 space-y-2.5">
                        <p className="text-xs font-semibold text-[#FAFAFA]">
                          Join Friend&apos;s Room Code
                        </p>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            placeholder="e.g. ABCD"
                            value={roomCodeInput}
                            onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                            className="flex-1 min-w-0 rounded-xl border border-white/[0.12] bg-[#050508] px-3 py-2 font-mono text-sm uppercase tracking-widest text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={roomLoading}
                            onClick={() => void handleJoinOnlineRoom()}
                            className="min-h-[42px] rounded-xl bg-[#E6A93C] px-4 text-xs font-bold text-[#050507] hover:bg-[#F5C563] cursor-pointer disabled:opacity-60"
                          >
                            Join
                          </button>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="space-y-3 rounded-2xl border border-[#E6A93C]/40 bg-[#0B0B12] p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#E6A93C]">
                            Active Online Room {rtcConnected ? '· P2P Direct' : '· Live Sync'}
                          </p>
                          <p className="font-mono text-2xl font-black tracking-[0.22em] text-[#FAFAFA] mt-0.5">
                            {activeRoom.roomCode}
                          </p>
                          {challengedPlayer && (
                            <p className="text-[11px] text-[#F5C563] mt-0.5">
                              Challenging: {challengedPlayer.displayName}
                            </p>
                          )}
                        </div>
                        {roomQrUrl && (
                          <img
                            src={roomQrUrl}
                            alt={`QR code for room ${activeRoom.roomCode}`}
                            className="h-16 w-16 rounded-xl border border-[#E6A93C]/40 shrink-0"
                          />
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void copyText(activeRoom.roomCode, 'Code copied!')}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 py-1.5 text-[11px] font-semibold text-[#FAFAFA] cursor-pointer"
                        >
                          {copiedLabel === 'Code copied!' ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 text-[#E6A93C]" />
                          )}
                          <span>{copiedLabel === 'Code copied!' ? 'Copied' : 'Copy Code'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const url = `${window.location.origin}/?view=games&game=ludo&room=${activeRoom.roomCode}`;
                            if (navigator.share) {
                              void navigator
                                .share({
                                  title: 'Join my Temple Ludo Match!',
                                  text: `Join Ludo Royal Room ${activeRoom.roomCode}`,
                                  url,
                                })
                                .catch(() => void copyText(url, 'Link copied!'));
                            } else {
                              void copyText(url, 'Link copied!');
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E6A93C]/40 bg-[#E6A93C]/12 px-3 py-1.5 text-[11px] font-semibold text-[#F5C563] cursor-pointer"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                          <span>Share Invite Link</span>
                        </button>
                      </div>

                      {/* Room Participants */}
                      <div className="space-y-1.5 pt-1">
                        <p className="text-[11px] font-semibold text-[#A1A1AA]">
                          Connected Players ({activeRoom.participants.length}/4)
                        </p>
                        {activeRoom.participants.map((p, idx) => {
                          const seatCol = COLOR_ORDER[idx % 4];
                          const voicePeer = voice.getParticipantByUid(p.userId);
                          const isSpeaking = Boolean(voice.speakingMap[p.userId]);
                          return (
                            <div
                              key={p.userId}
                              className="flex items-center justify-between rounded-xl bg-[#13131D] px-3 py-2 text-xs"
                            >
                              <span className="flex items-center gap-2 font-semibold text-[#FAFAFA]">
                                <SpeakingAvatarRing
                                  speaking={isSpeaking}
                                  muted={Boolean(voicePeer?.muted)}
                                  locallyMuted={Boolean(voicePeer?.locallyMuted)}
                                  accentColor={COLOR_THEME[seatCol].primary}
                                  size="xs"
                                >
                                  <span
                                    className="h-3.5 w-3.5 rounded-full border border-white/30"
                                    style={{
                                      backgroundColor: COLOR_THEME[seatCol].primary,
                                    }}
                                  />
                                </SpeakingAvatarRing>
                                <span>{p.username}</span>
                              </span>
                              <span className="font-mono text-[10px] text-[#E6A93C]">
                                {p.userId === activeRoom.hostUserId ? 'HOST' : 'READY'}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap gap-2 pt-1">
                        {isHostAuthoritative ? (
                          <button
                            type="button"
                            disabled={activeRoom.participants.length < 2}
                            onClick={() => {
                              const nextSeats: LudoPlayerConfig[] = COLOR_ORDER.map((col, idx) => {
                                const joined = activeRoom.participants[idx];
                                if (joined) {
                                  return { color: col, name: joined.username, seat: 'human' };
                                }
                                return { color: col, name: 'Off', seat: 'off' };
                              });
                              const uids: Partial<Record<LudoColor, string>> = {};
                              activeRoom.participants.forEach((p, idx) => {
                                uids[COLOR_ORDER[idx % 4]] = p.userId;
                              });
                              setPlayersConfig(nextSeats);
                              setSeatUids(uids);
                              startMatch(nextSeats, uids);
                            }}
                            className="studio-btn-gold flex-1 min-h-[44px] rounded-xl px-4 py-2 text-xs font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            {activeRoom.participants.length < 2
                              ? 'Waiting for opponent to join...'
                              : 'Start Online Match'}
                          </button>
                        ) : (
                          <p className="text-xs text-[#F5C563] py-2">
                            Connected! Waiting for {activeRoom.hostName} to start the match...
                          </p>
                        )}

                        <button
                          type="button"
                          onClick={() => void leaveOnlineRoom()}
                          className="min-h-[44px] rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                        >
                          Leave
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* MODE 4: REAL USER SEARCH & QUICK MATCH */}
              {connectionMode === 'search' && (
                <div className="space-y-3.5">
                  <button
                    type="button"
                    disabled={roomLoading}
                    onClick={() => void handleQuickMatch()}
                    className="studio-btn-gold w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-2xl px-4 py-2 text-xs font-extrabold cursor-pointer disabled:opacity-60"
                  >
                    <Globe className="h-4 w-4" />
                    <span>{roomLoading ? 'Finding Match...' : 'Quick Match (Auto-Pair Online)'}</span>
                  </button>

                  <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B12] p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[#FAFAFA]">
                        Search Temple Cinema Users
                      </p>
                      <button
                        type="button"
                        onClick={() => void loadSearchablePlayers()}
                        className="inline-flex items-center gap-1 text-[11px] text-[#E6A93C] hover:underline cursor-pointer"
                      >
                        <RefreshCw className={`h-3 w-3 ${searchLoading ? 'animate-spin' : ''}`} />
                        <span>Refresh</span>
                      </button>
                    </div>

                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]" />
                      <input
                        type="search"
                        placeholder="Search by name or @username..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full rounded-xl border border-white/[0.12] bg-[#050508] pl-8 pr-3 py-2 text-xs text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                      />
                    </div>

                    {searchError && (
                      <p className="text-[11px] text-amber-300">{searchError}</p>
                    )}

                    <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
                      {filteredProfiles.length === 0 && !searchLoading && !searchError ? (
                        <p className="py-4 text-center text-xs text-[#71717A]">
                          No matching players found.
                        </p>
                      ) : (
                        filteredProfiles.map((player) => (
                          <div
                            key={player.uid}
                            className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#13131C] px-3 py-2"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#E6A93C]/20 text-xs font-bold text-[#F5C563] overflow-hidden">
                                {player.photoURL ? (
                                  <img
                                    src={player.photoURL}
                                    alt={player.displayName}
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  player.displayName.charAt(0).toUpperCase()
                                )}
                              </span>
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#FAFAFA] truncate">
                                  {player.displayName}
                                </p>
                                {player.username && (
                                  <p className="text-[10px] text-[#A1A1AA] truncate">
                                    @{player.username}
                                  </p>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={roomLoading}
                              onClick={() => void handleCreateOnlineRoom(player)}
                              className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-[#E6A93C] px-2.5 py-1.5 text-[11px] font-bold text-[#050507] hover:bg-[#F5C563] cursor-pointer"
                            >
                              <UserPlus className="h-3 w-3" />
                              <span>Invite</span>
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* MODE 5: BLUETOOTH GATT & OFFLINE P2P */}
              {connectionMode === 'bluetooth' && (
                <div className="space-y-3.5">
                  {bleMessage && (
                    <div className="rounded-xl border border-[#E6A93C]/40 bg-[#E6A93C]/10 px-3.5 py-2.5 text-xs text-[#FDE68A]">
                      {bleMessage}
                    </div>
                  )}

                  {/* Hardware Web Bluetooth UART */}
                  <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B12] p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs font-bold text-[#FAFAFA]">
                        <Bluetooth className="h-4 w-4 text-[#E6A93C]" />
                        <span>Bluetooth Direct Device</span>
                      </span>
                      <span className="font-mono text-[10px] uppercase text-[#A1A1AA]">
                        {bleStatus === 'connected' ? bleDeviceName || 'Paired' : bleStatus}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleConnectBluetooth()}
                      className="studio-btn-gold w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold cursor-pointer"
                    >
                      <Bluetooth className="h-4 w-4" />
                      <span>
                        {bleStatus === 'connecting'
                          ? 'Scanning Nearby Bluetooth...'
                          : 'Scan & Pair via Bluetooth'}
                      </span>
                    </button>
                  </div>

                  {/* Offline Local Wi-Fi / Hotspot WebRTC Peer (No Internet Needed) */}
                  <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B12] p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs font-bold text-[#FAFAFA]">
                        <Wifi className="h-4 w-4 text-[#E6A93C]" />
                        <span>Nearby Offline Wi-Fi / Hotspot P2P</span>
                      </span>
                      {offlineConnected && (
                        <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                          LINKED
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => void handleHostOfflineOffer()}
                        className="min-h-[38px] rounded-xl border border-[#E6A93C]/45 bg-[#E6A93C]/12 px-3 py-1.5 text-[11px] font-bold text-[#F5C563] cursor-pointer"
                      >
                        1. Host Offer Code
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleGuestAcceptOffer()}
                        className="min-h-[38px] rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 py-1.5 text-[11px] font-bold text-[#FAFAFA] cursor-pointer"
                      >
                        2. Guest Accept Offer
                      </button>
                    </div>

                    {offlineOfferCode && (
                      <div className="space-y-2 rounded-xl bg-[#050508] p-2.5 border border-white/[0.08]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono text-[#E6A93C]">
                            HOST OFFER CODE
                          </span>
                          <button
                            type="button"
                            onClick={() => void copyText(offlineOfferCode, 'Offer copied!')}
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-[#F5C563] cursor-pointer"
                          >
                            <Copy className="h-3 w-3" />
                            <span>{copiedLabel === 'Offer copied!' ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                        {offlineQrUrl && (
                          <img
                            src={offlineQrUrl}
                            alt="Offline peer offer QR"
                            className="mx-auto h-28 w-28 rounded-lg"
                          />
                        )}
                      </div>
                    )}

                    {offlineAnswerCode && (
                      <div className="space-y-1.5 rounded-xl bg-[#050508] p-2.5 border border-white/[0.08]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono text-emerald-300">
                            GUEST REPLY CODE
                          </span>
                          <button
                            type="button"
                            onClick={() => void copyText(offlineAnswerCode, 'Answer copied!')}
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300 cursor-pointer"
                          >
                            <Copy className="h-3 w-3" />
                            <span>{copiedLabel === 'Answer copied!' ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                      </div>
                    )}

                    <textarea
                      rows={2}
                      placeholder="Paste peer Offer or Reply Code here..."
                      value={offlineRemoteInput}
                      onChange={(e) => setOfflineRemoteInput(e.target.value)}
                      className="w-full rounded-xl border border-white/[0.1] bg-[#050508] px-3 py-2 font-mono text-[11px] text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                    />
                    {offlineOfferCode && (
                      <button
                        type="button"
                        onClick={() => void handleHostFinalizeAnswer()}
                        className="w-full min-h-[38px] rounded-xl bg-emerald-500/90 text-xs font-bold text-[#050507] cursor-pointer"
                      >
                        3. Connect Guest Reply Code
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Career Telemetry Card */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A10] p-4 grid grid-cols-4 gap-2 text-center">
            <div>
              <p className="font-mono text-[10px] uppercase text-[#71717A]">Matches</p>
              <p className="font-display text-base font-extrabold text-[#FAFAFA] tabular-nums">
                {stats.matchesPlayed}
              </p>
            </div>
            <div>
              <p className="font-mono text-[10px] uppercase text-[#71717A]">Wins</p>
              <p className="font-display text-base font-extrabold text-[#F5C563] tabular-nums">
                {stats.humanWins}
              </p>
            </div>
            <div>
              <p className="font-mono text-[10px] uppercase text-[#71717A]">Captures</p>
              <p className="font-display text-base font-extrabold text-emerald-400 tabular-nums">
                {stats.captures}
              </p>
            </div>
            <div>
              <p className="font-mono text-[10px] uppercase text-[#71717A]">6s Rolled</p>
              <p className="font-display text-base font-extrabold text-rose-400 tabular-nums">
                {stats.sixesRolled}
              </p>
            </div>
          </div>

          {/* Creator Craft & Showcase Banner */}
          <div className="relative overflow-hidden rounded-2xl border border-[#E6A93C]/25 bg-[#0A0A10]">
            <img
              src={ludoKeyArt}
              alt="Ludo Royal Championship Table"
              className="h-24 w-full object-cover opacity-50"
              loading="lazy"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#050507] via-[#050507]/85 to-transparent flex items-center justify-between gap-3 px-4">
              <div className="min-w-0">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#E6A93C] flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>Verified Fair RNG · Creator Edition</span>
                </p>
                <p className="text-xs font-bold text-[#FAFAFA] truncate mt-0.5">
                  MADUBA CHIGOZIE TEMPLE (SOLOS)
                </p>
              </div>
              <div className="flex items-center gap-1 text-[#F5C563] shrink-0">
                <Flame className="h-4 w-4" />
                <Zap className="h-4 w-4" />
                <QrCode className="h-4 w-4" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Settings Drawer / Modal */}
      <LudoSettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={handleUpdateSettings}
      />
    </section>
  );
}
