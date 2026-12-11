import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { io, type Socket } from 'socket.io-client';
import {
  ArrowLeft,
  Award,
  Copy,
  Check,
  HelpCircle,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Shield,
  Target,
  Trophy,
  User as UserIcon,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  Zap,
} from 'lucide-react';
import { GameSettingsModal } from '../../components/GameSettingsModal';
import { VoiceChatBar } from '../../components/voice/VoiceChatBar';
import { SpeakingAvatarRing } from '../../components/voice/SpeakingAvatarRing';
import { useGameVoiceChat } from '../../hooks/useGameVoiceChat';
import { auth } from '../../lib/firebase';
import { getGameServerUrl, resolveApiUrl } from '../../services/cloudinary';
import {
  fetchGameSettingsFromFirestore,
  fromFootballDifficulty,
  getDefaultGameSettings,
  loadLocalGameSettings,
  persistGameSettings,
  saveLocalGameSettings,
  toFootballDifficulty,
  triggerGameVibration,
  type CommonDifficulty,
} from '../../services/gameSettingsService';
import {
  GameWebRtcPeer,
  createGameRoom,
  extractGameErrorDetails,
  findOrCreateQuickMatchRoom,
  joinGameRoom,
  leaveOrDeleteGameRoom,
  normalizeGameRoomCode,
  publishGameRoomEvent,
  shouldUseFirestoreGameMode,
  subscribeGameRoom,
  subscribeGameRoomEvents,
  type GameRoomDocument,
  type GameRoomEventRecord,
} from '../../services/gameRoomsService';
import { safeReadJson } from '../../utils/safeJson';
import { stadiumAudio } from './audio';
import {
  createRandomFreeKickSpot,
  decideBotKeeperPlan,
  generateBotShot,
  getKeeperDivePlan,
  getPenaltySpot,
  sanitizeShotInput,
  simulateKick,
} from './physics';
import { StadiumScene } from './StadiumScene';
import {
  FOOTBALL_AVATARS,
  type BotDifficulty,
  type FootballGameMode,
  type FootballLeaderboardEntry,
  type FootballPlayerProfile,
  type FreeKickSpot,
  type KeeperDiveDirection,
  type KickSimulationResult,
  type OnlineMatchRoomState,
  type PlayMode,
  type PlayerRoleTurn,
  type ShotInput,
} from './types';

interface FootballArenaProps {
  defaultPlayerId: string;
  defaultPlayerName: string;
  onBackToCinema: () => void;
}

const TUTORIAL_SEEN_KEY = 'tsm_football_tutorial_v1';
const PROFILE_STORAGE_KEY = 'tsm_football_profile_v1';
const TURN_DURATION_MS = 10_000;
const POST_KICK_PAUSE_MS = 4_200;

const SEED_LEADERBOARD: FootballLeaderboardEntry[] = [
  {
    playerId: 'seed-temple-legend',
    name: 'Solo Striker',
    avatarId: 'crown-gold',
    wins: 14,
    losses: 3,
    goals: 58,
    saves: 24,
    bestFreeKickScore: 685,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    playerId: 'seed-golden-glove',
    name: 'Kofi Keeper',
    avatarId: 'titan-keeper',
    wins: 11,
    losses: 5,
    goals: 39,
    saves: 41,
    bestFreeKickScore: 540,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    playerId: 'seed-curler-9',
    name: 'Amara Curve',
    avatarId: 'lion-crest',
    wins: 9,
    losses: 4,
    goals: 44,
    saves: 19,
    bestFreeKickScore: 620,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

type ScreenPhase = 'lobby' | 'playing' | 'paused' | 'result';
type LobbyTab = 'play' | 'leaderboard' | 'profile';

interface BotMatchState {
  mode: FootballGameMode;
  difficulty: BotDifficulty;
  roundNumber: number; // 1..5+
  turnRole: PlayerRoleTurn; // In freekick always 'shooter'
  playerGoals: number;
  botGoals: number;
  playerHistory: Array<'goal' | 'miss'>;
  botHistory: Array<'goal' | 'miss'>;
  freeKickScore: number;
  suddenDeath: boolean;
  spot: FreeKickSpot;
  winner: 'player' | 'bot' | 'draw' | null;
}

interface SwipeTracePoint {
  x: number;
  y: number;
  t: number;
}

function AvatarBadge({
  avatarId,
  size = 'md',
}: {
  avatarId: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const option = FOOTBALL_AVATARS.find((a) => a.id === avatarId) || FOOTBALL_AVATARS[0];
  const dims =
    size === 'sm' ? 'h-7 w-7 text-[10px]' : size === 'lg' ? 'h-12 w-12 text-sm' : 'h-9 w-9 text-xs';
  return (
    <span
      className={`${dims} inline-flex items-center justify-center rounded-xl border font-mono font-bold shrink-0`}
      style={{
        borderColor: option.accentHex,
        backgroundColor: '#111114',
        color: option.accentHex,
      }}
    >
      {option.monogram}
    </span>
  );
}

export function FootballArena({
  defaultPlayerId,
  defaultPlayerName,
  onBackToCinema,
}: FootballArenaProps) {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<StadiumScene | null>(null);
  const socketRef = useRef<Socket | null>(null);

  const [phase, setPhase] = useState<ScreenPhase>('lobby');
  const [lobbyTab, setLobbyTab] = useState<LobbyTab>('play');

  const [gameMode, setGameMode] = useState<FootballGameMode>('penalty');
  const [playMode, setPlayMode] = useState<PlayMode>('bot');
  const initialFootballSettings = loadLocalGameSettings(auth.currentUser?.uid, 'football');
  const [difficulty, setDifficulty] = useState<BotDifficulty>(() =>
    toFootballDifficulty(initialFootballSettings.difficulty)
  );

  const [muted, setMuted] = useState<boolean>(() => !initialFootballSettings.soundEnabled);
  const [vibrationEnabled, setVibrationEnabled] = useState<boolean>(
    () => initialFootballSettings.vibrationEnabled
  );
  const vibrationRef = useRef<boolean>(initialFootballSettings.vibrationEnabled);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showTutorial, setShowTutorial] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(TUTORIAL_SEEN_KEY) !== '1';
    } catch {
      return false;
    }
  });

  // Profile & Leaderboard
  const [profile, setProfile] = useState<FootballPlayerProfile>(() => {
    try {
      const saved = window.localStorage.getItem(PROFILE_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<FootballPlayerProfile>;
        return {
          playerId: defaultPlayerId,
          name: parsed.name || defaultPlayerName || 'Striker',
          avatarId: parsed.avatarId || 'crown-gold',
          wins: parsed.wins || 0,
          losses: parsed.losses || 0,
          goals: parsed.goals || 0,
          saves: parsed.saves || 0,
          bestFreeKickScore: parsed.bestFreeKickScore || 0,
          updatedAt: new Date().toISOString(),
        };
      }
    } catch {
      // ignore
    }
    return {
      playerId: defaultPlayerId,
      name: defaultPlayerName || 'Striker',
      avatarId: 'crown-gold',
      wins: 0,
      losses: 0,
      goals: 0,
      saves: 0,
      bestFreeKickScore: 0,
      updatedAt: new Date().toISOString(),
    };
  });
  const [profileNameDraft, setProfileNameDraft] = useState(profile.name);
  const [profileAvatarDraft, setProfileAvatarDraft] = useState(profile.avatarId);
  const [profileSavedToast, setProfileSavedToast] = useState(false);
  const [leaderboard, setLeaderboard] = useState<FootballLeaderboardEntry[]>([]);

  // Bot Match State
  const [botMatch, setBotMatch] = useState<BotMatchState | null>(null);
  const botMatchRef = useRef<BotMatchState | null>(null);
  botMatchRef.current = botMatch;

  // Online Multiplayer State (Socket.IO when VITE_GAME_SERVER_URL is set, else Firestore gameRooms + WebRTC)
  const useFirestoreMode = shouldUseFirestoreGameMode();
  const [signedInUid, setSignedInUid] = useState<string | null>(() => auth.currentUser?.uid ?? null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [onlineActionBusy, setOnlineActionBusy] = useState(false);
  const [onlineRoom, setOnlineRoom] = useState<OnlineMatchRoomState | null>(null);
  const onlineRoomRef = useRef<OnlineMatchRoomState | null>(null);
  onlineRoomRef.current = onlineRoom;

  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [matchmakingActive, setMatchmakingActive] = useState(false);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [turnSecondsLeft, setTurnSecondsLeft] = useState<number>(10);
  const [opponentReconnectLeft, setOpponentReconnectLeft] = useState<number | null>(null);

  // Firestore + WebRTC session refs
  const activeFsRoomCodeRef = useRef<string | null>(null);
  const isFsHostRef = useRef<boolean>(false);
  const lobbySlotCodeRef = useRef<string | null>(null);
  const unsubRoomRef = useRef<(() => void) | null>(null);
  const unsubEventsRef = useRef<(() => void) | null>(null);
  const eventsAttachedRoomRef = useRef<string | null>(null);
  const webrtcPeerRef = useRef<GameWebRtcPeer | null>(null);
  const seenMsgIdsRef = useRef<Set<string>>(new Set());
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const resolvedTurnIdsRef = useRef<Set<number>>(new Set());
  const latestTurnAppliedRef = useRef<number>(0);
  const fsMatchStartedRef = useRef<boolean>(false);
  const fsTurnIdRef = useRef<number>(0);
  const fsPendingShotRef = useRef<ShotInput | null>(null);
  const fsPendingDiveRef = useRef<KeeperDiveDirection | null>(null);
  const fsTurnTimerRef = useRef<number | null>(null);
  const fsAdvanceTimerRef = useRef<number | null>(null);
  const fsActiveModeRef = useRef<FootballGameMode>('penalty');
  const fsRecordedMatchKeyRef = useRef<string | null>(null);

  // Playback / Event Overlay State
  const [isAnimatingKick, setIsAnimatingKick] = useState(false);
  const [isSlowMoReplay, setIsSlowMoReplay] = useState(false);
  const [lastSim, setLastSim] = useState<KickSimulationResult | null>(null);
  const lastSimRef = useRef<KickSimulationResult | null>(null);
  lastSimRef.current = lastSim;

  const [bannerText, setBannerText] = useState<{ title: string; sub: string; tone: 'gold' | 'red' | 'zinc' } | null>(null);
  const [qualityNotice, setQualityNotice] = useState<string | null>(null);
  const [shotReadout, setShotReadout] = useState<{ power: number; curve: number } | null>(null);

  // Swipe pointer state
  const swipeTraceRef = useRef<SwipeTracePoint[]>([]);
  const isPointerDownRef = useRef(false);
  const replayTimeoutRef = useRef<number | null>(null);
  const nextTurnTimeoutRef = useRef<number | null>(null);

  // Keep live Firebase Auth UID & profile.playerId synced
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setSignedInUid(fbUser?.uid ?? null);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const targetId = signedInUid || defaultPlayerId;
    if (!targetId) return;
    setProfile((prev) => {
      if (prev.playerId === targetId) return prev;
      const next = { ...prev, playerId: targetId };
      try {
        window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [signedInUid, defaultPlayerId]);

  const profileRef = useRef(profile);
  profileRef.current = profile;

  const myFootballTeamId =
    onlineRoom?.players?.[0]?.playerId === profile.playerId ? 'home' : 'away';

  const footballRemoteUids = (onlineRoom?.players || [])
    .map((p) => p.playerId)
    .filter((id) => Boolean(id) && id !== profile.playerId);

  const footballParticipantDirectory = (onlineRoom?.players || []).map((p, idx) => ({
    uid: p.playerId,
    displayName: p.name || `Player ${idx + 1}`,
    teamId: idx === 0 ? 'home' : 'away',
  }));

  // Football supports isolated Team Voice ('home' / 'away') plus an optional 'All Pitch' channel
  const voice = useGameVoiceChat({
    enabled: playMode === 'online' && Boolean(onlineRoom?.roomCode),
    gameType: 'football',
    roomCode: onlineRoom?.roomCode,
    playerId: profile.playerId,
    displayName: profile.name || 'Striker',
    mode: 'team',
    teamId: myFootballTeamId,
    remoteParticipantUids: footballRemoteUids,
    participantDirectory: footballParticipantDirectory,
    matchActive:
      playMode === 'online' &&
      Boolean(onlineRoom?.roomCode) &&
      onlineRoom?.status !== 'finished',
  });

  const buildLocalMergedLeaderboard = useCallback((prof: FootballPlayerProfile): FootballLeaderboardEntry[] => {
    const merged = [...SEED_LEADERBOARD.filter((e) => e.playerId !== prof.playerId), prof];
    return merged
      .sort((a, b) => {
        if (b.wins !== a.wins) return b.wins - a.wins;
        if (b.goals !== a.goals) return b.goals - a.goals;
        return b.bestFreeKickScore - a.bestFreeKickScore;
      })
      .slice(0, 25);
  }, []);

  const loadLeaderboard = useCallback(async () => {
    try {
      const resp = await fetch(resolveApiUrl('/api/games/football/leaderboard'));
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (resp.ok && ct.includes('application/json')) {
        const data = await safeReadJson<{ leaderboard?: FootballLeaderboardEntry[] }>(resp);
        if (data && Array.isArray(data.leaderboard)) {
          setLeaderboard(data.leaderboard);
          return;
        }
      }
    } catch {
      // Quietly fall back to local leaderboard when game API server is absent
    }
    setLeaderboard(buildLocalMergedLeaderboard(profileRef.current));
  }, [buildLocalMergedLeaderboard]);

  useEffect(() => {
    void loadLeaderboard();
  }, [loadLeaderboard]);

  useEffect(() => {
    const local = loadLocalGameSettings(signedInUid, 'football');
    setMuted(!local.soundEnabled);
    stadiumAudio.setMuted(!local.soundEnabled);
    setVibrationEnabled(local.vibrationEnabled);
    vibrationRef.current = local.vibrationEnabled;
    setDifficulty(toFootballDifficulty(local.difficulty));

    if (!signedInUid) return;
    let cancelled = false;
    void fetchGameSettingsFromFirestore(signedInUid, 'football').then((remote) => {
      if (cancelled || !remote) return;
      if (remote.updatedAtMs >= local.updatedAtMs) {
        saveLocalGameSettings(signedInUid, remote);
        setMuted(!remote.soundEnabled);
        stadiumAudio.setMuted(!remote.soundEnabled);
        setVibrationEnabled(remote.vibrationEnabled);
        vibrationRef.current = remote.vibrationEnabled;
        setDifficulty(toFootballDifficulty(remote.difficulty));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [signedInUid]);

  const applyFootballSettingsUpdate = useCallback(
    (patch: {
      soundEnabled?: boolean;
      vibrationEnabled?: boolean;
      difficulty?: CommonDifficulty;
    }) => {
      const nextSound = patch.soundEnabled ?? !muted;
      const nextVib = patch.vibrationEnabled ?? vibrationRef.current;
      const nextCommonDiff = patch.difficulty ?? fromFootballDifficulty(difficulty);

      setMuted(!nextSound);
      stadiumAudio.setMuted(!nextSound);
      setVibrationEnabled(nextVib);
      vibrationRef.current = nextVib;
      setDifficulty(toFootballDifficulty(nextCommonDiff));

      void persistGameSettings(signedInUid, {
        gameId: 'football',
        soundEnabled: nextSound,
        vibrationEnabled: nextVib,
        difficulty: nextCommonDiff,
        updatedAtMs: Date.now(),
      });
    },
    [difficulty, muted, signedInUid]
  );

  const handleResetFootballSettings = useCallback(() => {
    const def = getDefaultGameSettings('football');
    applyFootballSettingsUpdate({
      soundEnabled: def.soundEnabled,
      vibrationEnabled: def.vibrationEnabled,
      difficulty: def.difficulty,
    });
  }, [applyFootballSettingsUpdate]);

  const dismissTutorial = useCallback(() => {
    setShowTutorial(false);
    try {
      window.localStorage.setItem(TUTORIAL_SEEN_KEY, '1');
    } catch {
      // ignore
    }
  }, []);

  const toggleMute = useCallback(() => {
    applyFootballSettingsUpdate({ soundEnabled: muted });
  }, [applyFootballSettingsUpdate, muted]);

  const saveProfile = async () => {
    const cleanName = profileNameDraft.trim().slice(0, 28) || 'Striker';
    const nextProf: FootballPlayerProfile = {
      ...profile,
      name: cleanName,
      avatarId: profileAvatarDraft,
      updatedAt: new Date().toISOString(),
    };
    setProfile(nextProf);
    try {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(nextProf));
    } catch {
      // ignore
    }

    if (socketRef.current?.connected) {
      socketRef.current.emit('player:register', {
        playerId: nextProf.playerId,
        name: nextProf.name,
        avatarId: nextProf.avatarId,
      });
    }

    try {
      const resp = await fetch(resolveApiUrl('/api/games/football/profile'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerId: nextProf.playerId,
          name: nextProf.name,
          avatarId: nextProf.avatarId,
        }),
      });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (resp.ok && ct.includes('application/json')) {
        const data = await safeReadJson<{
          profile?: FootballPlayerProfile;
          leaderboard?: FootballLeaderboardEntry[];
        }>(resp);
        if (data?.profile) setProfile(data.profile);
        if (data && Array.isArray(data.leaderboard)) setLeaderboard(data.leaderboard);
      } else {
        setLeaderboard(buildLocalMergedLeaderboard(nextProf));
      }
    } catch {
      setLeaderboard(buildLocalMergedLeaderboard(nextProf));
    }

    setProfileSavedToast(true);
    window.setTimeout(() => setProfileSavedToast(false), 2000);
  };

  const recordBotResultToServer = useCallback(
    async (won: boolean, goals: number, saves: number, freeKickScore: number) => {
      // Update local profile immediately so wins/goals persist without a separate game server
      let updatedLocal: FootballPlayerProfile | null = null;
      setProfile((prev) => {
        updatedLocal = {
          ...prev,
          wins: prev.wins + (won ? 1 : 0),
          losses: prev.losses + (won ? 0 : 1),
          goals: prev.goals + Math.max(0, Math.round(goals)),
          saves: prev.saves + Math.max(0, Math.round(saves)),
          bestFreeKickScore: Math.max(prev.bestFreeKickScore, Math.round(freeKickScore)),
          updatedAt: new Date().toISOString(),
        };
        try {
          window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(updatedLocal));
        } catch {
          // ignore
        }
        return updatedLocal;
      });

      try {
        const curProf = profileRef.current;
        const resp = await fetch(resolveApiUrl('/api/games/football/record-result'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            playerId: curProf.playerId,
            name: curProf.name,
            avatarId: curProf.avatarId,
            won,
            goals,
            saves,
            freeKickScore,
          }),
        });
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (resp.ok && ct.includes('application/json')) {
          const data = await safeReadJson<{
            profile?: FootballPlayerProfile;
            leaderboard?: FootballLeaderboardEntry[];
          }>(resp);
          if (data?.profile) setProfile(data.profile);
          if (data && Array.isArray(data.leaderboard)) setLeaderboard(data.leaderboard);
          return;
        }
      } catch {
        // Ignore offline/static-host errors; local fallback below updates leaderboard
      }
      if (updatedLocal) {
        setLeaderboard(buildLocalMergedLeaderboard(updatedLocal));
      }
    },
    [buildLocalMergedLeaderboard]
  );

  // Advance Bot Match after kick animation & replay conclude
  const advanceBotAfterKick = useCallback(
    (sim: KickSimulationResult) => {
      const cur = botMatchRef.current;
      if (!cur) return;

      if (cur.mode === 'freekick') {
        const nextScore = cur.freeKickScore + sim.pointsAwarded;
        const nextGoals = cur.playerGoals + (sim.scored ? 1 : 0);
        const nextHistory = [...cur.playerHistory, sim.scored ? ('goal' as const) : ('miss' as const)];

        if (cur.roundNumber >= 5) {
          const updated: BotMatchState = {
            ...cur,
            freeKickScore: nextScore,
            playerGoals: nextGoals,
            playerHistory: nextHistory,
            winner: nextScore >= 250 ? 'player' : 'bot',
          };
          setBotMatch(updated);
          setPhase('result');
          void recordBotResultToServer(nextScore >= 250, nextGoals, 0, nextScore);
          return;
        }

        const nextSpot = createRandomFreeKickSpot();
        setBotMatch({
          ...cur,
          roundNumber: cur.roundNumber + 1,
          freeKickScore: nextScore,
          playerGoals: nextGoals,
          playerHistory: nextHistory,
          spot: nextSpot,
        });
        sceneRef.current?.setRoundSetup('freekick', nextSpot);
        setBannerText(null);
        setIsAnimatingKick(false);
        setIsSlowMoReplay(false);
        stadiumAudio.playWhistle();
        return;
      }

      // Penalty Shootout Bot Turn Logic
      const next = { ...cur };
      if (cur.turnRole === 'shooter') {
        next.playerHistory = [...cur.playerHistory, sim.scored ? 'goal' : 'miss'];
        if (sim.scored) next.playerGoals += 1;
      } else {
        next.botHistory = [...cur.botHistory, sim.scored ? 'goal' : 'miss'];
        if (sim.scored) next.botGoals += 1;
      }

      const pKicks = next.playerHistory.length;
      const bKicks = next.botHistory.length;

      let winner: 'player' | 'bot' | null = null;
      if (!next.suddenDeath) {
        const remP = Math.max(0, 5 - pKicks);
        const remB = Math.max(0, 5 - bKicks);
        if (next.playerGoals - next.botGoals > remB) winner = 'player';
        else if (next.botGoals - next.playerGoals > remP) winner = 'bot';
        else if (pKicks === 5 && bKicks === 5) {
          if (next.playerGoals > next.botGoals) winner = 'player';
          else if (next.botGoals > next.playerGoals) winner = 'bot';
          else next.suddenDeath = true;
        }
      } else if (pKicks === bKicks) {
        if (next.playerGoals > next.botGoals) winner = 'player';
        else if (next.botGoals > next.playerGoals) winner = 'bot';
      }

      if (winner) {
        next.winner = winner;
        setBotMatch(next);
        setPhase('result');
        void recordBotResultToServer(winner === 'player', next.playerGoals, 0, 0);
        return;
      }

      next.turnRole = cur.turnRole === 'shooter' ? 'keeper' : 'shooter';
      if (next.turnRole === 'shooter') {
        next.roundNumber += 1;
      }
      const spot = getPenaltySpot();
      next.spot = spot;
      setBotMatch(next);
      sceneRef.current?.setRoundSetup('penalty', spot);
      setBannerText(null);
      setIsAnimatingKick(false);
      setIsSlowMoReplay(false);
      stadiumAudio.playWhistle();
    },
    [recordBotResultToServer]
  );

  // Trigger live kick animation + slow-mo replay + sound choreography
  const playKickSequence = useCallback(
    (sim: KickSimulationResult, onComplete?: () => void) => {
      if (replayTimeoutRef.current) clearTimeout(replayTimeoutRef.current);
      if (nextTurnTimeoutRef.current) clearTimeout(nextTurnTimeoutRef.current);

      setIsAnimatingKick(true);
      setIsSlowMoReplay(false);
      setLastSim(sim);
      stadiumAudio.playKick(sim.shotInput.power);
      triggerGameVibration(vibrationRef.current, 18);
      sceneRef.current?.playSimulation(sim, false);

      const bannerDelay = 760;
      window.setTimeout(() => {
        if (sim.outcome === 'goal') {
          setBannerText({
            title: 'GOAL!',
            sub: sim.bonusLabels.join(' · ') || 'Back of the net!',
            tone: 'gold',
          });
          stadiumAudio.playCrowdCheer();
          triggerGameVibration(vibrationRef.current, [35, 25, 50]);
        } else if (sim.outcome === 'saved') {
          setBannerText({
            title: 'SAVED!',
            sub: 'Brilliant fingertip stop by the keeper!',
            tone: 'red',
          });
          stadiumAudio.playMissGroan();
          triggerGameVibration(vibrationRef.current, [25, 20, 25]);
        } else if (sim.outcome === 'post') {
          setBannerText({
            title: 'OFF THE WOODWORK!',
            sub: 'Inches away from glory!',
            tone: 'zinc',
          });
          stadiumAudio.playMissGroan();
          triggerGameVibration(vibrationRef.current, [25, 20, 25]);
        } else if (sim.outcome === 'wall_block') {
          setBannerText({
            title: 'WALL BLOCK!',
            sub: 'The jumping wall deflected the strike!',
            tone: 'zinc',
          });
          stadiumAudio.playMissGroan();
          triggerGameVibration(vibrationRef.current, [25, 20, 25]);
        } else {
          setBannerText({
            title: 'WIDE OF THE TARGET',
            sub: 'Keep your curve tighter next kick.',
            tone: 'zinc',
          });
          stadiumAudio.playMissGroan();
        }
      }, bannerDelay);

      // Slow-motion replay for dramatic highlights
      replayTimeoutRef.current = window.setTimeout(() => {
        setIsSlowMoReplay(true);
        sceneRef.current?.playSimulation(sim, true);
      }, 1750);

      nextTurnTimeoutRef.current = window.setTimeout(() => {
        setIsSlowMoReplay(false);
        setIsAnimatingKick(false);
        setBannerText(null);
        onComplete?.();
      }, 3950);
    },
    []
  );

  // Initialize Three.js Stadium Scene cleanly once
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const stadium = new StadiumScene(mount, {
      onAnimationEvent: (ev) => {
        if (ev === 'woodwork') stadiumAudio.playPostClang();
        else if (ev === 'save') stadiumAudio.playSaveThud();
        else if (ev === 'wall') stadiumAudio.playSaveThud();
        else if (ev === 'net') stadiumAudio.playNetSwish();
      },
      onQualityAdjusted: () => {
        setQualityNotice('Balanced graphics enabled to keep 60fps smooth.');
        window.setTimeout(() => setQualityNotice(null), 3500);
      },
    });
    sceneRef.current = stadium;

    return () => {
      if (replayTimeoutRef.current) clearTimeout(replayTimeoutRef.current);
      if (nextTurnTimeoutRef.current) clearTimeout(nextTurnTimeoutRef.current);
      stadium.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Sync paused state with Three.js render loop
  useEffect(() => {
    sceneRef.current?.setPaused(phase === 'paused');
  }, [phase]);

  const clearFsHostTimers = useCallback(() => {
    if (fsTurnTimerRef.current !== null) {
      window.clearTimeout(fsTurnTimerRef.current);
      fsTurnTimerRef.current = null;
    }
    if (fsAdvanceTimerRef.current !== null) {
      window.clearTimeout(fsAdvanceTimerRef.current);
      fsAdvanceTimerRef.current = null;
    }
  }, []);

  const cleanupFirestoreSession = useCallback(() => {
    clearFsHostTimers();
    try {
      unsubEventsRef.current?.();
    } catch {
      // ignore
    }
    unsubEventsRef.current = null;
    eventsAttachedRoomRef.current = null;

    try {
      unsubRoomRef.current?.();
    } catch {
      // ignore
    }
    unsubRoomRef.current = null;

    try {
      webrtcPeerRef.current?.close();
    } catch {
      // ignore
    }
    webrtcPeerRef.current = null;

    activeFsRoomCodeRef.current = null;
    isFsHostRef.current = false;
    lobbySlotCodeRef.current = null;
    fsMatchStartedRef.current = false;
    fsTurnIdRef.current = 0;
    fsPendingShotRef.current = null;
    fsPendingDiveRef.current = null;
    latestTurnAppliedRef.current = 0;
    fsRecordedMatchKeyRef.current = null;
    seenMsgIdsRef.current.clear();
    seenEventIdsRef.current.clear();
    resolvedTurnIdsRef.current.clear();
  }, [clearFsHostTimers]);

  // Clean up Firestore & WebRTC listeners on unmount
  useEffect(() => {
    return () => {
      cleanupFirestoreSession();
    };
  }, [cleanupFirestoreSession]);

  const toCompactOnlineRoom = (room: OnlineMatchRoomState): OnlineMatchRoomState => ({
    ...room,
    players: room.players.map((p) => ({ ...p, penaltyHistory: [...p.penaltyHistory] })),
    spot: { ...room.spot },
    lastResolution: null,
  });

  const makeMatchMsgId = () =>
    `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const sendFsMatchPayload = useCallback(
    (roomCode: string, payload: Record<string, unknown>) => {
      webrtcPeerRef.current?.sendData(payload);
      void publishGameRoomEvent({
        roomCode,
        gameId: 'football',
        senderName: profileRef.current.name,
        kind: 'state',
        payload,
      }).catch((err) => {
        const { code, message } = extractGameErrorDetails(err);
        console.error(code, message);
        setOnlineError(message);
      });
    },
    []
  );

  const checkOnlineMatchWinnerAfterTurn = (room: OnlineMatchRoomState): string | null | undefined => {
    const [p0, p1] = room.players;
    if (!p0 || !p1) return undefined;

    if (room.mode === 'penalty') {
      const k0 = p0.penaltyHistory.length;
      const k1 = p1.penaltyHistory.length;
      const g0 = p0.goals;
      const g1 = p1.goals;

      if (!room.suddenDeath) {
        const rem0 = Math.max(0, 5 - k0);
        const rem1 = Math.max(0, 5 - k1);
        if (g0 - g1 > rem1) return p0.playerId;
        if (g1 - g0 > rem0) return p1.playerId;
        if (k0 === 5 && k1 === 5) {
          if (g0 > g1) return p0.playerId;
          if (g1 > g0) return p1.playerId;
          room.suddenDeath = true;
        }
        return undefined;
      }
      if (k0 === k1) {
        if (g0 > g1) return p0.playerId;
        if (g1 > g0) return p1.playerId;
      }
      return undefined;
    }

    const equalTurns = room.shooterIndex === 1;
    if (!equalTurns) return undefined;
    if (room.roundNumber >= room.maxRounds) {
      if (p0.freeKickScore > p1.freeKickScore) return p0.playerId;
      if (p1.freeKickScore > p0.freeKickScore) return p1.playerId;
      room.suddenDeath = true;
    }
    return undefined;
  };

  const recordFinishedOnlineMatch = useCallback(
    (finalRoom: OnlineMatchRoomState) => {
      const myId = auth.currentUser?.uid || profileRef.current.playerId;
      const matchKey = `${finalRoom.roomCode}:${finalRoom.winnerPlayerId || 'draw'}:${finalRoom.players.map((p) => p.goals + ':' + p.freeKickScore).join('|')}`;
      if (fsRecordedMatchKeyRef.current === matchKey) return;
      fsRecordedMatchKeyRef.current = matchKey;

      const me = finalRoom.players.find((p) => p.playerId === myId);
      if (!me) return;
      const won = finalRoom.winnerPlayerId === myId;
      void recordBotResultToServer(won, me.goals, 0, me.freeKickScore);
    },
    [recordBotResultToServer]
  );

  const handleFsIncomingMessageRef = useRef<(raw: Record<string, unknown>) => void>(() => {});

  const startFsHostTurn = useCallback(
    (roomBase: OnlineMatchRoomState) => {
      clearFsHostTimers();
      if (roomBase.status !== 'active') return;
      const nextTurnId = fsTurnIdRef.current + 1;
      fsTurnIdRef.current = nextTurnId;
      fsPendingShotRef.current = null;
      fsPendingDiveRef.current = null;

      const nextRoom: OnlineMatchRoomState = {
        ...roomBase,
        shooterSubmitted: false,
        keeperSubmitted: false,
        turnDeadlineAt: Date.now() + TURN_DURATION_MS,
      };

      const msg: Record<string, unknown> = {
        msgId: makeMatchMsgId(),
        type: 'room_state',
        turnId: nextTurnId,
        roomState: toCompactOnlineRoom(nextRoom),
      };
      handleFsIncomingMessageRef.current(msg);
      sendFsMatchPayload(nextRoom.roomCode, msg);

      fsTurnTimerRef.current = window.setTimeout(() => {
        if (!isFsHostRef.current || fsTurnIdRef.current !== nextTurnId) return;
        const latest = onlineRoomRef.current;
        if (!latest || latest.status !== 'active') return;
        if (!fsPendingShotRef.current) {
          fsPendingShotRef.current = { aimX: 0, aimY: 0.35, power: 0.55, curve: 0, dip: 0.15 };
        }
        if (!fsPendingDiveRef.current) {
          fsPendingDiveRef.current = 'center';
        }
        resolveFsHostTurnRef.current(latest);
      }, TURN_DURATION_MS);
    },
    [clearFsHostTimers, sendFsMatchPayload]
  );

  const resolveFsHostTurnRef = useRef<(room: OnlineMatchRoomState) => void>(() => {});
  resolveFsHostTurnRef.current = (roomSnapshot: OnlineMatchRoomState) => {
    if (!isFsHostRef.current || roomSnapshot.status !== 'active') return;
    const currentTurnId = fsTurnIdRef.current;
    if (resolvedTurnIdsRef.current.has(currentTurnId)) return;
    clearFsHostTimers();

    const shot = sanitizeShotInput(
      fsPendingShotRef.current || { aimX: 0, aimY: 0.35, power: 0.55, curve: 0, dip: 0.15 }
    );
    const diveDir: KeeperDiveDirection = fsPendingDiveRef.current || 'center';
    const keeperStartX =
      roomSnapshot.mode === 'freekick'
        ? Math.max(-0.85, Math.min(0.85, -Math.sign(roomSnapshot.spot.x || 1) * 0.65))
        : 0;
    const keeperPlan = getKeeperDivePlan(diveDir, keeperStartX, 0.04, 1.05);
    const wallDeflectSeed = Number(Math.random().toFixed(4));

    const simulation = simulateKick({
      mode: roomSnapshot.mode,
      spot: roomSnapshot.spot,
      shotInput: shot,
      keeperPlan,
      wallDeflectSeed,
    });

    const nextPlayers = roomSnapshot.players.map((p) => ({
      ...p,
      penaltyHistory: [...p.penaltyHistory],
    }));
    const shooter = nextPlayers[roomSnapshot.shooterIndex];
    if (shooter) {
      if (roomSnapshot.mode === 'penalty') {
        shooter.penaltyHistory.push(simulation.scored ? 'goal' : 'miss');
      } else {
        shooter.freeKickScore += simulation.pointsAwarded;
      }
      if (simulation.scored) shooter.goals += 1;
    }

    const updatedRoom: OnlineMatchRoomState = {
      ...roomSnapshot,
      players: nextPlayers,
      turnDeadlineAt: null,
      shooterSubmitted: true,
      keeperSubmitted: true,
      lastResolution: null,
    };

    const winnerId = checkOnlineMatchWinnerAfterTurn(updatedRoom);

    const resolveMsg: Record<string, unknown> = {
      msgId: makeMatchMsgId(),
      type: 'kick_resolved',
      turnId: currentTurnId,
      mode: updatedRoom.mode,
      spot: updatedRoom.spot,
      shotInput: shot,
      keeperPlan,
      wallDeflectSeed,
      roomState: toCompactOnlineRoom(updatedRoom),
    };
    handleFsIncomingMessageRef.current(resolveMsg);
    sendFsMatchPayload(updatedRoom.roomCode, resolveMsg);

    fsAdvanceTimerRef.current = window.setTimeout(() => {
      if (!isFsHostRef.current || activeFsRoomCodeRef.current !== updatedRoom.roomCode) return;
      if (winnerId) {
        const finishedRoom: OnlineMatchRoomState = {
          ...updatedRoom,
          status: 'finished',
          turnDeadlineAt: null,
          winnerPlayerId: winnerId,
          winReason: 'score',
        };
        const finishMsg: Record<string, unknown> = {
          msgId: makeMatchMsgId(),
          type: 'match_finished',
          turnId: currentTurnId,
          roomState: toCompactOnlineRoom(finishedRoom),
        };
        handleFsIncomingMessageRef.current(finishMsg);
        sendFsMatchPayload(updatedRoom.roomCode, finishMsg);
        return;
      }

      const prevShooter = updatedRoom.shooterIndex;
      const nextShooter = updatedRoom.keeperIndex;
      const nextKeeper = prevShooter;
      const nextRound = nextShooter === 0 ? updatedRoom.roundNumber + 1 : updatedRoom.roundNumber;
      const nextSpot =
        updatedRoom.mode === 'penalty' ? getPenaltySpot() : createRandomFreeKickSpot();

      startFsHostTurn({
        ...updatedRoom,
        shooterIndex: nextShooter,
        keeperIndex: nextKeeper,
        roundNumber: nextRound,
        spot: nextSpot,
      });
    }, POST_KICK_PAUSE_MS);
  };

  handleFsIncomingMessageRef.current = (raw: Record<string, unknown>) => {
    const msgId = typeof raw.msgId === 'string' ? raw.msgId : '';
    if (msgId) {
      if (seenMsgIdsRef.current.has(msgId)) return;
      seenMsgIdsRef.current.add(msgId);
    }

    const type = typeof raw.type === 'string' ? raw.type : '';
    if (type === 'room_state') {
      const incomingState = raw.roomState as OnlineMatchRoomState | undefined;
      if (!incomingState) return;
      const turnId = typeof raw.turnId === 'number' ? raw.turnId : 0;
      if (turnId > 0 && turnId < latestTurnAppliedRef.current) return;
      if (turnId > 0) latestTurnAppliedRef.current = turnId;
      fsTurnIdRef.current = Math.max(fsTurnIdRef.current, turnId);

      setMatchmakingActive(false);
      setOnlineError(null);
      setOnlineRoom(incomingState);
      if (incomingState.status === 'active') {
        setPhase('playing');
        setGameMode(incomingState.mode);
        setPlayMode('online');
        if (!incomingState.shooterSubmitted && !incomingState.keeperSubmitted) {
          setBannerText(null);
          sceneRef.current?.setRoundSetup(incomingState.mode, incomingState.spot);
          stadiumAudio.playWhistle();
        }
      } else if (incomingState.status === 'finished') {
        setPhase('result');
        recordFinishedOnlineMatch(incomingState);
      }
      return;
    }

    if (type === 'submit_shot') {
      if (!isFsHostRef.current) return;
      const turnId = typeof raw.turnId === 'number' ? raw.turnId : 0;
      const room = onlineRoomRef.current;
      if (!room || room.status !== 'active' || turnId !== fsTurnIdRef.current) return;
      if (room.shooterSubmitted) return;
      const senderUid = typeof raw.senderUid === 'string' ? raw.senderUid : '';
      const shooter = room.players[room.shooterIndex];
      if (senderUid && shooter && shooter.playerId !== senderUid) return;

      fsPendingShotRef.current = sanitizeShotInput((raw.shotInput as Partial<ShotInput>) || {});
      const updated: OnlineMatchRoomState = { ...room, shooterSubmitted: true };
      setOnlineRoom(updated);
      if (updated.keeperSubmitted) {
        resolveFsHostTurnRef.current(updated);
      } else {
        const lockMsg: Record<string, unknown> = {
          msgId: makeMatchMsgId(),
          type: 'room_state',
          turnId: fsTurnIdRef.current,
          roomState: toCompactOnlineRoom(updated),
        };
        sendFsMatchPayload(updated.roomCode, lockMsg);
      }
      return;
    }

    if (type === 'submit_dive') {
      if (!isFsHostRef.current) return;
      const turnId = typeof raw.turnId === 'number' ? raw.turnId : 0;
      const room = onlineRoomRef.current;
      if (!room || room.status !== 'active' || turnId !== fsTurnIdRef.current) return;
      if (room.keeperSubmitted) return;
      const senderUid = typeof raw.senderUid === 'string' ? raw.senderUid : '';
      const keeper = room.players[room.keeperIndex];
      if (senderUid && keeper && keeper.playerId !== senderUid) return;

      const dive = (raw.dive as KeeperDiveDirection) || 'center';
      fsPendingDiveRef.current = dive;
      const updated: OnlineMatchRoomState = { ...room, keeperSubmitted: true };
      setOnlineRoom(updated);
      if (updated.shooterSubmitted) {
        resolveFsHostTurnRef.current(updated);
      } else {
        const lockMsg: Record<string, unknown> = {
          msgId: makeMatchMsgId(),
          type: 'room_state',
          turnId: fsTurnIdRef.current,
          roomState: toCompactOnlineRoom(updated),
        };
        sendFsMatchPayload(updated.roomCode, lockMsg);
      }
      return;
    }

    if (type === 'kick_resolved') {
      const turnId = typeof raw.turnId === 'number' ? raw.turnId : 0;
      if (turnId > 0 && resolvedTurnIdsRef.current.has(turnId)) return;
      if (turnId > 0) {
        resolvedTurnIdsRef.current.add(turnId);
        latestTurnAppliedRef.current = Math.max(latestTurnAppliedRef.current, turnId);
      }

      const incomingRoom = raw.roomState as OnlineMatchRoomState | undefined;
      const mode = (raw.mode as FootballGameMode) || incomingRoom?.mode || 'penalty';
      const spot = (raw.spot as FreeKickSpot) || incomingRoom?.spot || getPenaltySpot();
      const shotInput = sanitizeShotInput((raw.shotInput as Partial<ShotInput>) || {});
      const keeperPlan = raw.keeperPlan as KickSimulationResult['keeperPlan'];
      const wallDeflectSeed =
        typeof raw.wallDeflectSeed === 'number' ? raw.wallDeflectSeed : 0.5;

      if (!keeperPlan) return;
      const sim = simulateKick({ mode, spot, shotInput, keeperPlan, wallDeflectSeed });
      if (incomingRoom) {
        setOnlineRoom({
          ...incomingRoom,
          lastResolution: {
            roundId: turnId,
            shooterId: incomingRoom.players[incomingRoom.shooterIndex]?.playerId || '',
            keeperId: incomingRoom.players[incomingRoom.keeperIndex]?.playerId || '',
            simulation: sim,
          },
        });
      }
      playKickSequence(sim, () => {
        const latest = onlineRoomRef.current;
        if (latest && latest.status === 'active') {
          sceneRef.current?.setRoundSetup(latest.mode, latest.spot);
        }
      });
      return;
    }

    if (type === 'match_finished') {
      const finalRoom = raw.roomState as OnlineMatchRoomState | undefined;
      if (!finalRoom) return;
      setOnlineRoom(finalRoom);
      setOpponentReconnectLeft(null);
      setPhase('result');
      recordFinishedOnlineMatch(finalRoom);
      return;
    }

    if (type === 'player_left') {
      const leftUid = typeof raw.senderUid === 'string' ? raw.senderUid : '';
      const latest = onlineRoomRef.current;
      if (!latest || latest.status !== 'active') return;
      const survivor = latest.players.find((p) => p.playerId !== leftUid);
      const finishedRoom: OnlineMatchRoomState = {
        ...latest,
        status: 'finished',
        turnDeadlineAt: null,
        winnerPlayerId: survivor?.playerId || null,
        winReason: 'opponent_forfeit',
      };
      setOnlineRoom(finishedRoom);
      setPhase('result');
      recordFinishedOnlineMatch(finishedRoom);
    }
  };

  const attachFirestoreRoomSession = useCallback(
    (initialRoomDoc: GameRoomDocument, isHost: boolean, modeForMatch: FootballGameMode) => {
      const myUid = auth.currentUser?.uid;
      if (!myUid) {
        setOnlineError('Please log in to your Temple Cinema account to play Online 2-Player rooms.');
        return;
      }

      cleanupFirestoreSession();
      activeFsRoomCodeRef.current = initialRoomDoc.roomCode;
      isFsHostRef.current = isHost;
      fsActiveModeRef.current = modeForMatch;

      const peer = new GameWebRtcPeer({
        roomCode: initialRoomDoc.roomCode,
        gameId: 'football',
        myUid,
        myName: profileRef.current.name,
        isHost,
        onMessage: (rawJson) => {
          try {
            const parsed = JSON.parse(rawJson) as Record<string, unknown>;
            handleFsIncomingMessageRef.current(parsed);
          } catch {
            // ignore malformed P2P frame
          }
        },
        onError: (err) => {
          console.error(err.code, err.message);
        },
      });
      webrtcPeerRef.current = peer;

      const ensureEventsListener = (roomDoc: GameRoomDocument) => {
        // firestore.rules requires caller UID to be inside room.participantUids before listening to events
        if (!roomDoc.participantUids.includes(myUid)) return;
        if (unsubEventsRef.current && eventsAttachedRoomRef.current === roomDoc.roomCode) return;

        eventsAttachedRoomRef.current = roomDoc.roomCode;
        unsubEventsRef.current = subscribeGameRoomEvents(
          roomDoc.roomCode,
          (events: GameRoomEventRecord[]) => {
            for (const ev of events) {
              if (seenEventIdsRef.current.has(ev.eventId)) continue;
              seenEventIdsRef.current.add(ev.eventId);

              if (ev.kind === 'signal') {
                void webrtcPeerRef.current?.handleSignalEvent(ev);
              } else if (ev.kind === 'state') {
                try {
                  const parsed = JSON.parse(ev.payloadJson) as Record<string, unknown>;
                  if (!parsed.senderUid) parsed.senderUid = ev.senderUid;
                  handleFsIncomingMessageRef.current(parsed);
                } catch {
                  // ignore malformed state JSON
                }
              }
            }
          },
          (err) => {
            console.error(err.code, err.message);
            setOnlineError(`Game sync error (${err.code}): ${err.message}`);
          }
        );
      };

      const onRoomSnapshot = (roomDoc: GameRoomDocument | null) => {
        if (!roomDoc) {
          const curOnline = onlineRoomRef.current;
          if (curOnline?.status === 'active') {
            const finishedRoom: OnlineMatchRoomState = {
              ...curOnline,
              status: 'finished',
              turnDeadlineAt: null,
              winnerPlayerId: myUid,
              winReason: 'opponent_forfeit',
            };
            setOnlineRoom(finishedRoom);
            setPhase('result');
            recordFinishedOnlineMatch(finishedRoom);
          } else if (curOnline?.status === 'waiting') {
            setOnlineRoom(null);
            setMatchmakingActive(false);
            setOnlineError('Room was closed.');
          }
          cleanupFirestoreSession();
          return;
        }

        ensureEventsListener(roomDoc);
        void webrtcPeerRef.current?.handleRoomUpdate(roomDoc);

        // If active match drops below 2 participants, grant forfeit victory
        const curOnline = onlineRoomRef.current;
        if (
          fsMatchStartedRef.current &&
          curOnline?.status === 'active' &&
          roomDoc.participantUids.length < 2
        ) {
          const finishedRoom: OnlineMatchRoomState = {
            ...curOnline,
            status: 'finished',
            turnDeadlineAt: null,
            winnerPlayerId: myUid,
            winReason: 'opponent_forfeit',
          };
          setOnlineRoom(finishedRoom);
          setPhase('result');
          recordFinishedOnlineMatch(finishedRoom);
          return;
        }

        if (isHost && roomDoc.participantUids.length >= 2 && !fsMatchStartedRef.current) {
          fsMatchStartedRef.current = true;
          setMatchmakingActive(false);

          const initialPlayers = roomDoc.participants.slice(0, 2).map((p, idx) => ({
            playerId: p.userId,
            name: p.username,
            avatarId: p.avatarId || (idx === 0 ? 'crown-gold' : 'titan-keeper'),
            goals: 0,
            freeKickScore: 0,
            penaltyHistory: [] as Array<'goal' | 'miss'>,
            connected: true,
            disconnectedAt: null,
            reconnectDeadlineAt: null,
          }));

          const initialSpot =
            modeForMatch === 'penalty' ? getPenaltySpot() : createRandomFreeKickSpot();

          const initialMatchRoom: OnlineMatchRoomState = {
            roomCode: roomDoc.roomCode,
            mode: modeForMatch,
            status: 'active',
            players: initialPlayers,
            roundNumber: 1,
            maxRounds: 5,
            suddenDeath: false,
            shooterIndex: 0,
            keeperIndex: 1,
            spot: initialSpot,
            turnDeadlineAt: Date.now() + TURN_DURATION_MS,
            shooterSubmitted: false,
            keeperSubmitted: false,
            winnerPlayerId: null,
            winReason: null,
            lastResolution: null,
          };

          startFsHostTurn(initialMatchRoom);
        }
      };

      unsubRoomRef.current = subscribeGameRoom(
        initialRoomDoc.roomCode,
        onRoomSnapshot,
        (err) => {
          console.error(err.code, err.message);
          setOnlineError(`Room listener error (${err.code}): ${err.message}`);
        }
      );

      // Prime listeners immediately using initialRoomDoc
      onRoomSnapshot(initialRoomDoc);
    },
    [cleanupFirestoreSession, recordFinishedOnlineMatch, startFsHostTurn]
  );

  // Connect Socket.IO client ONLY when VITE_GAME_SERVER_URL is explicitly configured;
  // otherwise run in serverless Firestore gameRooms + WebRTC signaling mode.
  useEffect(() => {
    const rawGameBase = getGameServerUrl();
    if (!rawGameBase) {
      setSocketConnected(false);
      return;
    }

    let socket: Socket | null = null;
    try {
      socket = io(`${rawGameBase}/football`, {
        path: '/socket.io/',
        transports: ['websocket', 'polling'],
        autoConnect: true,
      });
      socketRef.current = socket;
    } catch (err) {
      console.error('game/socket-init-failed', err);
      setSocketConnected(false);
      setOnlineError('Unable to connect to game server. Bot mode remains ready.');
      return;
    }

    socket.on('connect', () => {
      setSocketConnected(true);
      socket?.emit('player:register', {
        playerId: profileRef.current.playerId,
        name: profileRef.current.name,
        avatarId: profileRef.current.avatarId,
      });
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
    });

    socket.on('connect_error', () => {
      setSocketConnected(false);
    });

    socket.on('room:error', (payload: { message?: string }) => {
      setOnlineError(payload?.message || 'Room error occurred.');
      setMatchmakingActive(false);
    });

    socket.on('matchmaking:searching', () => {
      setMatchmakingActive(true);
      setOnlineError(null);
    });

    socket.on('matchmaking:matched', () => {
      setMatchmakingActive(false);
      setOnlineError(null);
    });

    socket.on('matchmaking:cancelled', () => {
      setMatchmakingActive(false);
    });

    socket.on('room:state', (room: OnlineMatchRoomState) => {
      setOnlineRoom(room);
      setOnlineError(null);
      if (room.status === 'active') {
        setPhase('playing');
        setGameMode(room.mode);
        setPlayMode('online');
        // Update spot only when no kick is currently animating
        if (!room.lastResolution || (room.shooterSubmitted === false && room.keeperSubmitted === false)) {
          sceneRef.current?.setRoundSetup(room.mode, room.spot);
        }
      } else if (room.status === 'finished') {
        setPhase('result');
      }
    });

    socket.on(
      'match:kick_resolved',
      (payload: { simulation: KickSimulationResult; roomState: OnlineMatchRoomState }) => {
        setOnlineRoom(payload.roomState);
        playKickSequence(payload.simulation, () => {
          const latest = onlineRoomRef.current;
          if (latest && latest.status === 'active') {
            sceneRef.current?.setRoundSetup(latest.mode, latest.spot);
          }
        });
      }
    );

    socket.on(
      'opponent:disconnected',
      (payload: { reconnectDeadlineAt?: number }) => {
        if (payload?.reconnectDeadlineAt) {
          setOpponentReconnectLeft(
            Math.max(0, Math.ceil((payload.reconnectDeadlineAt - Date.now()) / 1000))
          );
        }
      }
    );

    socket.on('opponent:reconnected', () => {
      setOpponentReconnectLeft(null);
    });

    socket.on(
      'match:finished',
      (payload: {
        roomState: OnlineMatchRoomState;
        leaderboard?: FootballLeaderboardEntry[];
      }) => {
        setOnlineRoom(payload.roomState);
        if (Array.isArray(payload.leaderboard)) {
          setLeaderboard(payload.leaderboard);
        }
        setOpponentReconnectLeft(null);
        setPhase('result');
      }
    );

    return () => {
      socket?.disconnect();
      socketRef.current = null;
    };
  }, [playKickSequence]);

  // Countdown tickers for 10s turn timer & 30s reconnect window
  useEffect(() => {
    const id = window.setInterval(() => {
      const room = onlineRoomRef.current;
      if (room?.status === 'active' && room.turnDeadlineAt) {
        setTurnSecondsLeft(Math.max(0, Math.ceil((room.turnDeadlineAt - Date.now()) / 1000)));
      } else {
        setTurnSecondsLeft(10);
      }

      const disc = room?.players.find((p) => !p.connected && p.reconnectDeadlineAt);
      if (disc?.reconnectDeadlineAt) {
        setOpponentReconnectLeft(
          Math.max(0, Math.ceil((disc.reconnectDeadlineAt - Date.now()) / 1000))
        );
      } else {
        setOpponentReconnectLeft(null);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  // Firestore Room Actions (used whenever VITE_GAME_SERVER_URL is empty)
  const handleFirestoreCreateRoom = async (modeToCreate: FootballGameMode) => {
    setOnlineError(null);
    setOnlineActionBusy(true);
    try {
      const created = await createGameRoom({
        gameId: 'football',
        hostName: profile.name,
        avatarId: profile.avatarId,
        transport: 'online',
      });
      setPlayMode('online');
      setOnlineRoom({
        roomCode: created.roomCode,
        mode: modeToCreate,
        status: 'waiting',
        players: [
          {
            playerId: created.hostUserId,
            name: created.hostName,
            avatarId: profile.avatarId,
            goals: 0,
            freeKickScore: 0,
            penaltyHistory: [],
            connected: true,
            disconnectedAt: null,
            reconnectDeadlineAt: null,
          },
        ],
        roundNumber: 1,
        maxRounds: 5,
        suddenDeath: false,
        shooterIndex: 0,
        keeperIndex: 1,
        spot: modeToCreate === 'penalty' ? getPenaltySpot() : createRandomFreeKickSpot(),
        turnDeadlineAt: null,
        shooterSubmitted: false,
        keeperSubmitted: false,
        winnerPlayerId: null,
        winReason: null,
        lastResolution: null,
      });
      attachFirestoreRoomSession(created, true, modeToCreate);
    } catch (err) {
      const { code, message } = extractGameErrorDetails(err);
      console.error(code, message);
      setOnlineError(message);
    } finally {
      setOnlineActionBusy(false);
    }
  };

  const handleFirestoreQuickMatch = async (modeToPlay: FootballGameMode) => {
    setOnlineError(null);
    setOnlineActionBusy(true);
    const slotCode = modeToPlay === 'penalty' ? 'FB_QM_PENALTY' : 'FB_QM_FREEKICK';
    try {
      const res = await findOrCreateQuickMatchRoom({
        lobbySlotCode: slotCode,
        gameId: 'football',
        playerName: profile.name,
        avatarId: profile.avatarId,
      });
      lobbySlotCodeRef.current = res.status === 'waiting' ? res.lobbySlotCode : null;
      setPlayMode('online');
      if (res.status === 'waiting') {
        setMatchmakingActive(true);
        setOnlineRoom({
          roomCode: res.room.roomCode,
          mode: modeToPlay,
          status: 'waiting',
          players: res.room.participants.map((p) => ({
            playerId: p.userId,
            name: p.username,
            avatarId: p.avatarId || profile.avatarId,
            goals: 0,
            freeKickScore: 0,
            penaltyHistory: [],
            connected: true,
            disconnectedAt: null,
            reconnectDeadlineAt: null,
          })),
          roundNumber: 1,
          maxRounds: 5,
          suddenDeath: false,
          shooterIndex: 0,
          keeperIndex: 1,
          spot: modeToPlay === 'penalty' ? getPenaltySpot() : createRandomFreeKickSpot(),
          turnDeadlineAt: null,
          shooterSubmitted: false,
          keeperSubmitted: false,
          winnerPlayerId: null,
          winReason: null,
          lastResolution: null,
        });
        attachFirestoreRoomSession(res.room, true, modeToPlay);
      } else {
        setMatchmakingActive(false);
        setOnlineRoom({
          roomCode: res.room.roomCode,
          mode: modeToPlay,
          status: 'waiting',
          players: res.room.participants.map((p) => ({
            playerId: p.userId,
            name: p.username,
            avatarId: p.avatarId || profile.avatarId,
            goals: 0,
            freeKickScore: 0,
            penaltyHistory: [],
            connected: true,
            disconnectedAt: null,
            reconnectDeadlineAt: null,
          })),
          roundNumber: 1,
          maxRounds: 5,
          suddenDeath: false,
          shooterIndex: 0,
          keeperIndex: 1,
          spot: modeToPlay === 'penalty' ? getPenaltySpot() : createRandomFreeKickSpot(),
          turnDeadlineAt: null,
          shooterSubmitted: false,
          keeperSubmitted: false,
          winnerPlayerId: null,
          winReason: null,
          lastResolution: null,
        });
        attachFirestoreRoomSession(res.room, false, modeToPlay);
      }
    } catch (err) {
      const { code, message } = extractGameErrorDetails(err);
      console.error(code, message);
      setMatchmakingActive(false);
      setOnlineError(message);
    } finally {
      setOnlineActionBusy(false);
    }
  };

  const handleFirestoreJoinRoom = async (codeRaw: string) => {
    setOnlineError(null);
    setOnlineActionBusy(true);
    try {
      const joined = await joinGameRoom({
        roomCode: codeRaw,
        expectedGameId: 'football',
        playerName: profile.name,
        avatarId: profile.avatarId,
        transport: 'online',
        maxPlayers: 2,
      });
      setPlayMode('online');
      setOnlineRoom({
        roomCode: joined.roomCode,
        mode: gameMode,
        status: 'waiting',
        players: joined.participants.map((p) => ({
          playerId: p.userId,
          name: p.username,
          avatarId: p.avatarId || profile.avatarId,
          goals: 0,
          freeKickScore: 0,
          penaltyHistory: [],
          connected: true,
          disconnectedAt: null,
          reconnectDeadlineAt: null,
        })),
        roundNumber: 1,
        maxRounds: 5,
        suddenDeath: false,
        shooterIndex: 0,
        keeperIndex: 1,
        spot: gameMode === 'penalty' ? getPenaltySpot() : createRandomFreeKickSpot(),
        turnDeadlineAt: null,
        shooterSubmitted: false,
        keeperSubmitted: false,
        winnerPlayerId: null,
        winReason: null,
        lastResolution: null,
      });
      attachFirestoreRoomSession(joined, joined.hostUserId === auth.currentUser?.uid, gameMode);
    } catch (err) {
      const { code, message } = extractGameErrorDetails(err);
      console.error(code, message);
      setOnlineError(message);
    } finally {
      setOnlineActionBusy(false);
    }
  };

  // Start a Bot Match
  const startBotMatch = (modeToStart: FootballGameMode, diffToStart: BotDifficulty) => {
    stadiumAudio.unlock();
    const initialSpot =
      modeToStart === 'penalty' ? getPenaltySpot() : createRandomFreeKickSpot();
    const initialState: BotMatchState = {
      mode: modeToStart,
      difficulty: diffToStart,
      roundNumber: 1,
      turnRole: 'shooter',
      playerGoals: 0,
      botGoals: 0,
      playerHistory: [],
      botHistory: [],
      freeKickScore: 0,
      suddenDeath: false,
      spot: initialSpot,
      winner: null,
    };
    setPlayMode('bot');
    setGameMode(modeToStart);
    setDifficulty(diffToStart);
    setBotMatch(initialState);
    setOnlineRoom(null);
    setBannerText(null);
    setIsAnimatingKick(false);
    setIsSlowMoReplay(false);
    setPhase('playing');
    sceneRef.current?.setRoundSetup(modeToStart, initialSpot);
    stadiumAudio.playWhistle();
    triggerGameVibration(vibrationRef.current, 20);
  };

  const executeShot = useCallback(
    (shotInput: ShotInput) => {
      if (isAnimatingKick || phase !== 'playing') return;
      stadiumAudio.unlock();

      if (playMode === 'online') {
        const room = onlineRoomRef.current;
        if (!room || room.status !== 'active' || room.shooterSubmitted) return;
        const shooter = room.players[room.shooterIndex];
        const myId = auth.currentUser?.uid || profile.playerId;
        if (shooter?.playerId !== myId) return;

        if (useFirestoreMode) {
          const msg: Record<string, unknown> = {
            msgId: makeMatchMsgId(),
            type: 'submit_shot',
            turnId: fsTurnIdRef.current,
            senderUid: myId,
            shotInput,
          };
          if (isFsHostRef.current) {
            handleFsIncomingMessageRef.current(msg);
          } else {
            setOnlineRoom((prev) => (prev ? { ...prev, shooterSubmitted: true } : prev));
            sendFsMatchPayload(room.roomCode, msg);
          }
        } else {
          socketRef.current?.emit('match:submit_shot', {
            roomCode: room.roomCode,
            ...shotInput,
          });
        }
        setBannerText({
          title: 'SHOT LOCKED!',
          sub: room.keeperSubmitted ? 'Simulating strike...' : 'Waiting for keeper dive...',
          tone: 'gold',
        });
        return;
      }

      const cur = botMatchRef.current;
      if (!cur || cur.turnRole !== 'shooter') return;
      const keeperPlan = decideBotKeeperPlan(shotInput, cur.difficulty, cur.spot, cur.mode);
      const sim = simulateKick({
        mode: cur.mode,
        spot: cur.spot,
        shotInput,
        keeperPlan,
      });
      playKickSequence(sim, () => advanceBotAfterKick(sim));
    },
    [
      isAnimatingKick,
      phase,
      playMode,
      profile.playerId,
      useFirestoreMode,
      sendFsMatchPayload,
      playKickSequence,
      advanceBotAfterKick,
    ]
  );

  const executeKeeperDive = useCallback(
    (diveDir: KeeperDiveDirection) => {
      if (isAnimatingKick || phase !== 'playing') return;
      stadiumAudio.unlock();

      if (playMode === 'online') {
        const room = onlineRoomRef.current;
        if (!room || room.status !== 'active' || room.keeperSubmitted) return;
        const keeper = room.players[room.keeperIndex];
        const myId = auth.currentUser?.uid || profile.playerId;
        if (keeper?.playerId !== myId) return;

        if (useFirestoreMode) {
          const msg: Record<string, unknown> = {
            msgId: makeMatchMsgId(),
            type: 'submit_dive',
            turnId: fsTurnIdRef.current,
            senderUid: myId,
            dive: diveDir,
          };
          if (isFsHostRef.current) {
            handleFsIncomingMessageRef.current(msg);
          } else {
            setOnlineRoom((prev) => (prev ? { ...prev, keeperSubmitted: true } : prev));
            sendFsMatchPayload(room.roomCode, msg);
          }
        } else {
          socketRef.current?.emit('match:submit_dive', {
            roomCode: room.roomCode,
            dive: diveDir,
          });
        }
        setBannerText({
          title: 'DIVE READY!',
          sub: room.shooterSubmitted ? 'Here comes the kick...' : 'Waiting for striker to shoot...',
          tone: 'gold',
        });
        return;
      }

      const cur = botMatchRef.current;
      if (!cur || cur.turnRole !== 'keeper') return;
      const botShot = generateBotShot(cur.difficulty, cur.mode, cur.spot);
      const keeperPlan = getKeeperDivePlan(diveDir, 0, 0.04, 1.08);
      const sim = simulateKick({
        mode: cur.mode,
        spot: cur.spot,
        shotInput: botShot,
        keeperPlan,
      });
      playKickSequence(sim, () => advanceBotAfterKick(sim));
    },
    [
      isAnimatingKick,
      phase,
      playMode,
      profile.playerId,
      useFirestoreMode,
      sendFsMatchPayload,
      playKickSequence,
      advanceBotAfterKick,
    ]
  );

  // Determine active user turn role
  const currentTurnRole: PlayerRoleTurn | 'waiting' = (() => {
    if (playMode === 'bot') {
      return botMatch?.turnRole || 'shooter';
    }
    const room = onlineRoom;
    if (!room || room.status !== 'active') return 'waiting';
    const myId = signedInUid || profile.playerId;
    if (room.players[room.shooterIndex]?.playerId === myId) return 'shooter';
    if (room.players[room.keeperIndex]?.playerId === myId) return 'keeper';
    return 'waiting';
  })();

  // Convert swipe trace into realistic ShotInput (direction -> aim, speed -> power, lateral bow -> curve)
  const computeShotFromTrace = (
    trace: SwipeTracePoint[],
    rect: DOMRect
  ): { shot: ShotInput; powerPct: number; curveVal: number } | null => {
    if (trace.length < 2) return null;
    const first = trace[0];
    const last = trace[trace.length - 1];
    const dy = first.y - last.y; // Upward swipe is positive
    const dx = last.x - first.x;
    if (dy < 22) return null; // Too short / not upward

    const durationSec = Math.max(0.08, (last.t - first.t) / 1000);
    const distPx = Math.hypot(dx, dy);
    const velocityPx = distPx / durationSec;

    const power = Math.max(0.38, Math.min(1.0, (velocityPx - 160) / 1350 + (dy / rect.height) * 0.45));
    const aimX = Math.max(-1.25, Math.min(1.25, (dx / (rect.width * 0.34))));
    const aimY = Math.max(0.08, Math.min(1.18, (dy / (rect.height * 0.52))));

    // Measure lateral bow at swipe midpoint for realistic curved swerve!
    const mid = trace[Math.floor(trace.length / 2)];
    const expectedMidX = (first.x + last.x) / 2;
    const bowPx = mid.x - expectedMidX;
    const curve = Math.max(-1.0, Math.min(1.0, -bowPx / Math.max(24, rect.width * 0.085)));
    const dip = Math.max(0.1, Math.min(0.9, power * 0.65));

    return {
      shot: sanitizeShotInput({ aimX, aimY, power, curve, dip }),
      powerPct: Math.round(power * 100),
      curveVal: Number(curve.toFixed(2)),
    };
  };

  // Pointer handlers on the 3D canvas (touch-action: none)
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (phase !== 'playing' || isAnimatingKick || showTutorial) return;
    stadiumAudio.unlock();
    isPointerDownRef.current = true;
    swipeTraceRef.current = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPointerDownRef.current || phase !== 'playing' || isAnimatingKick) return;
    const trace = swipeTraceRef.current;
    trace.push({ x: e.clientX, y: e.clientY, t: performance.now() });

    if (currentTurnRole === 'shooter') {
      const rect = e.currentTarget.getBoundingClientRect();
      const computed = computeShotFromTrace(trace, rect);
      if (computed) {
        sceneRef.current?.updateAimPreview(
          computed.shot.aimX,
          computed.shot.aimY,
          computed.shot.curve,
          true
        );
        setShotReadout({ power: computed.powerPct, curve: computed.curveVal });
      }
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPointerDownRef.current) return;
    isPointerDownRef.current = false;
    sceneRef.current?.updateAimPreview(0, 0, 0, false);
    setShotReadout(null);

    if (phase !== 'playing' || isAnimatingKick || showTutorial) return;

    const trace = swipeTraceRef.current;
    const rect = e.currentTarget.getBoundingClientRect();
    trace.push({ x: e.clientX, y: e.clientY, t: performance.now() });

    if (currentTurnRole === 'shooter') {
      const computed = computeShotFromTrace(trace, rect);
      if (computed) {
        executeShot(computed.shot);
      }
    } else if (currentTurnRole === 'keeper') {
      const first = trace[0];
      const last = trace[trace.length - 1];
      const dx = last.x - first.x;
      const dy = first.y - last.y;
      const moved = Math.hypot(dx, dy);

      if (moved > 28) {
        // Swipe dive direction
        const isHigh = dy > 36;
        if (Math.abs(dx) < 28) {
          executeKeeperDive(isHigh ? 'up' : 'center');
        } else if (dx < 0) {
          executeKeeperDive(isHigh ? 'up-left' : 'left');
        } else {
          executeKeeperDive(isHigh ? 'up-right' : 'right');
        }
      } else {
        // Tap zone on goal
        const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
        const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
        const isHigh = relY < 0.45;
        if (relX < 0.37) executeKeeperDive(isHigh ? 'up-left' : 'left');
        else if (relX > 0.63) executeKeeperDive(isHigh ? 'up-right' : 'right');
        else executeKeeperDive(isHigh ? 'up' : 'center');
      }
    }
    swipeTraceRef.current = [];
  };

  const handleCopyCode = () => {
    if (!onlineRoom?.roomCode) return;
    void navigator.clipboard?.writeText(onlineRoom.roomCode);
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleLeaveToLobby = () => {
    if (playMode === 'online' && onlineRoom) {
      if (useFirestoreMode) {
        const roomCodeToLeave = activeFsRoomCodeRef.current || onlineRoom.roomCode;
        const slotCodeToLeave = lobbySlotCodeRef.current;
        if (onlineRoom.status === 'active') {
          sendFsMatchPayload(roomCodeToLeave, {
            msgId: makeMatchMsgId(),
            type: 'player_left',
            senderUid: auth.currentUser?.uid || profile.playerId,
          });
        }
        cleanupFirestoreSession();
        void leaveOrDeleteGameRoom(roomCodeToLeave);
        if (slotCodeToLeave) {
          void leaveOrDeleteGameRoom(slotCodeToLeave);
        }
      } else {
        socketRef.current?.emit('room:leave');
      }
      setOnlineRoom(null);
    } else if (useFirestoreMode && (activeFsRoomCodeRef.current || lobbySlotCodeRef.current)) {
      const code = activeFsRoomCodeRef.current;
      const slot = lobbySlotCodeRef.current;
      cleanupFirestoreSession();
      if (code) void leaveOrDeleteGameRoom(code);
      if (slot) void leaveOrDeleteGameRoom(slot);
    }
    setMatchmakingActive(false);
    setBotMatch(null);
    setBannerText(null);
    setIsAnimatingKick(false);
    setIsSlowMoReplay(false);
    setPhase('lobby');
  };

  // Match HUD scores
  const hudLeft = (() => {
    if (playMode === 'bot' && botMatch) {
      return {
        name: profile.name,
        avatarId: profile.avatarId,
        score: botMatch.mode === 'penalty' ? botMatch.playerGoals : botMatch.freeKickScore,
        history: botMatch.playerHistory,
      };
    }
    const p0 = onlineRoom?.players[0];
    return {
      playerId: p0?.playerId,
      name: p0?.name || 'Player 1',
      avatarId: p0?.avatarId || 'crown-gold',
      score: onlineRoom?.mode === 'penalty' ? p0?.goals || 0 : p0?.freeKickScore || 0,
      history: p0?.penaltyHistory || [],
    };
  })();

  const hudRight = (() => {
    if (playMode === 'bot' && botMatch) {
      return {
        playerId: undefined as string | undefined,
        name:
          botMatch.mode === 'freekick'
            ? `Target 250`
            : `Bot (${botMatch.difficulty.toUpperCase()})`,
        avatarId: 'titan-keeper',
        score: botMatch.mode === 'penalty' ? botMatch.botGoals : 250,
        history: botMatch.botHistory,
      };
    }
    const p1 = onlineRoom?.players[1];
    return {
      playerId: p1?.playerId,
      name: p1?.name || 'Opponent',
      avatarId: p1?.avatarId || 'titan-keeper',
      score: onlineRoom?.mode === 'penalty' ? p1?.goals || 0 : p1?.freeKickScore || 0,
      history: p1?.penaltyHistory || [],
    };
  })();

  const currentRoundDisplay =
    playMode === 'bot'
      ? `${botMatch?.suddenDeath ? 'SD ' : ''}Rd ${botMatch?.roundNumber || 1}/5`
      : `${onlineRoom?.suddenDeath ? 'SD ' : ''}Rd ${onlineRoom?.roundNumber || 1}/5`;

  return (
    <div className="studio-card relative w-full max-w-full overflow-hidden rounded-2xl border-white/[0.1] bg-[#050507] shadow-2xl select-none">
      {/* Top Compact Arena Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#08080D]/90 backdrop-blur-md px-3 sm:px-5 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (phase === 'playing') setPhase('paused');
              else onBackToCinema();
            }}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#121218] px-3 py-1.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#F5C563] transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Back to Temple Cinema</span>
            <span className="sm:hidden">Cinema</span>
          </button>

          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-bold text-[#F5C563] truncate">
              Temple Football Arena
            </h2>
            <p className="text-[11px] text-[#A1A1AA] truncate">
              {gameMode === 'penalty' ? 'Penalty Shootout' : 'Free Kick Challenge'} ·{' '}
              {playMode === 'online' ? 'Online 2P' : `Vs ${difficulty} Bot`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute game sound' : 'Mute game sound'}
            title={muted ? 'Unmute' : 'Mute'}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] cursor-pointer"
          >
            {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4 text-[#E6A93C]" />}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open Football settings"
            title="Game Settings"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#F5C563] cursor-pointer"
          >
            <Settings className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowTutorial(true)}
            aria-label="How to play"
            title="How to play"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] cursor-pointer"
          >
            <HelpCircle className="h-4 w-4" />
          </button>

          {phase === 'playing' && (
            <button
              type="button"
              onClick={() => setPhase('paused')}
              aria-label="Pause game"
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#121218] px-3 py-1.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer"
            >
              <Pause className="h-3.5 w-3.5 text-[#F5C563]" />
              <span className="hidden sm:inline">Pause</span>
            </button>
          )}
        </div>
      </div>

      {/* Football Team / All Voice Controls Bar */}
      {playMode === 'online' && onlineRoom?.roomCode && onlineRoom.status !== 'finished' && (
        <div className="border-b border-white/[0.08] bg-[#08080D] px-3 sm:px-5 py-2.5">
          <VoiceChatBar
            voice={voice}
            supportsTeamChannel
            compact
            roomLabel={`Pitch ${onlineRoom.roomCode}`}
          />
        </div>
      )}

      {/* 3D Stadium Viewport Container (supports both portrait & landscape smoothly) */}
      <div
        className="relative w-full h-[64dvh] min-h-[430px] max-h-[680px] sm:h-[580px] overflow-hidden bg-[#06080d]"
        style={{ touchAction: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
      >
        {/* Dedicated Three.js Canvas Mount */}
        <div
          ref={canvasMountRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={() => {
            isPointerDownRef.current = false;
            sceneRef.current?.updateAimPreview(0, 0, 0, false);
            setShotReadout(null);
          }}
          className="absolute inset-0 w-full h-full cursor-crosshair"
          style={{ touchAction: 'none' }}
        />

        {/* PLAYING HUD OVERLAY */}
        {phase === 'playing' && (
          <>
            {/* Top Scoreboard Overlay */}
            <div className="pointer-events-none absolute top-3 inset-x-3 z-10 flex flex-col items-center gap-2">
              <div className="studio-glass pointer-events-auto flex items-center justify-between gap-2 sm:gap-4 w-full max-w-xl rounded-2xl border-white/[0.12] px-3.5 py-2.5">
                {/* Left Player */}
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <SpeakingAvatarRing
                    speaking={Boolean(hudLeft.playerId && voice.speakingMap[hudLeft.playerId])}
                    muted={Boolean(
                      hudLeft.playerId && voice.getParticipantByUid(hudLeft.playerId)?.muted
                    )}
                    locallyMuted={Boolean(
                      hudLeft.playerId && voice.getParticipantByUid(hudLeft.playerId)?.locallyMuted
                    )}
                    size="xs"
                  >
                    <AvatarBadge avatarId={hudLeft.avatarId} size="sm" />
                  </SpeakingAvatarRing>
                  <div className="min-w-0">
                    <p className="text-[11px] sm:text-xs font-semibold text-[#FAFAFA] truncate">
                      {hudLeft.name}
                    </p>
                    <div className="flex items-center gap-1 mt-0.5">
                      {hudLeft.history.slice(-5).map((r, i) => (
                        <span
                          key={i}
                          className={`h-2 w-2 rounded-full ${r === 'goal' ? 'bg-[#E5A93B]' : 'bg-rose-500/80'}`}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                {/* Center Score + Round */}
                <div className="flex flex-col items-center shrink-0 px-2 border-x border-[#27272A]">
                  <span className="font-mono text-base sm:text-lg font-bold tabular-nums text-[#E5A93B] leading-none">
                    {hudLeft.score} - {hudRight.score}
                  </span>
                  <span className="font-mono text-[10px] text-[#A1A1AA] mt-1">
                    {currentRoundDisplay}
                  </span>
                </div>

                {/* Right Player / Target */}
                <div className="flex items-center justify-end gap-2 min-w-0 flex-1 text-right">
                  <div className="min-w-0">
                    <p className="text-[11px] sm:text-xs font-semibold text-[#FAFAFA] truncate">
                      {hudRight.name}
                    </p>
                    <div className="flex items-center justify-end gap-1 mt-0.5">
                      {hudRight.history.slice(-5).map((r, i) => (
                        <span
                          key={i}
                          className={`h-2 w-2 rounded-full ${r === 'goal' ? 'bg-[#E5A93B]' : 'bg-rose-500/80'}`}
                        />
                      ))}
                    </div>
                  </div>
                  <SpeakingAvatarRing
                    speaking={Boolean(hudRight.playerId && voice.speakingMap[hudRight.playerId])}
                    muted={Boolean(
                      hudRight.playerId && voice.getParticipantByUid(hudRight.playerId)?.muted
                    )}
                    locallyMuted={Boolean(
                      hudRight.playerId && voice.getParticipantByUid(hudRight.playerId)?.locallyMuted
                    )}
                    size="xs"
                  >
                    <AvatarBadge avatarId={hudRight.avatarId} size="sm" />
                  </SpeakingAvatarRing>
                </div>
              </div>

              {/* Turn indicator + 10s online timer */}
              <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] font-medium">
                <span className="rounded-lg border border-[#E5A93B]/40 bg-[#09090B]/90 px-3 py-1 text-[#E5A93B]">
                  {isSlowMoReplay
                    ? 'SLOW-MO REPLAY'
                    : currentTurnRole === 'shooter'
                      ? 'YOUR KICK · Swipe upward to shoot (curve sideways for bend!)'
                      : currentTurnRole === 'keeper'
                        ? 'YOUR SAVE · Tap or swipe left, right, or up to dive!'
                        : 'Waiting for players...'}
                </span>

                {playMode === 'online' && onlineRoom?.status === 'active' && !isAnimatingKick && (
                  <span
                    className={`rounded-lg border px-2.5 py-1 font-mono font-bold tabular-nums ${
                      turnSecondsLeft <= 3
                        ? 'border-rose-500 bg-rose-950/90 text-rose-200'
                        : 'border-[#27272A] bg-[#09090B]/90 text-[#FAFAFA]'
                    }`}
                  >
                    {turnSecondsLeft}s
                  </span>
                )}

                {gameMode === 'freekick' && (
                  <span className="rounded-lg border border-[#27272A] bg-[#09090B]/90 px-2.5 py-1 font-mono text-[#D4D4D8]">
                    {(playMode === 'online' ? onlineRoom?.spot.distance : botMatch?.spot.distance)?.toFixed(1)}m out
                  </span>
                )}

                <span className="hidden sm:inline rounded-lg border border-[#27272A] bg-[#09090B]/85 px-2.5 py-1 font-mono text-[10px] text-[#A1A1AA]">
                  Sound {muted ? 'Off' : 'On'} · Vibe {vibrationEnabled ? 'On' : 'Off'}
                  {playMode === 'bot'
                    ? ` · ${difficulty === 'medium' ? 'Normal' : difficulty.charAt(0).toUpperCase() + difficulty.slice(1)}`
                    : ''}
                </span>
              </div>

              {opponentReconnectLeft !== null && (
                <div className="rounded-lg border border-amber-500/60 bg-[#09090B]/95 px-3 py-1.5 text-xs font-medium text-amber-300">
                  Opponent disconnected — waiting {opponentReconnectLeft}s before forfeit win
                </div>
              )}

              {qualityNotice && (
                <div className="rounded-lg border border-[#27272A] bg-[#09090B]/90 px-3 py-1 text-[11px] text-[#A1A1AA]">
                  {qualityNotice}
                </div>
              )}
            </div>

            {/* Live Swipe Power/Curve Telemetry */}
            {shotReadout && (
              <div className="pointer-events-none absolute left-1/2 bottom-20 -translate-x-1/2 z-10 rounded-lg border border-[#E5A93B]/50 bg-[#09090B]/90 px-3 py-1.5 font-mono text-xs text-[#FAFAFA]">
                Power <span className="text-[#E5A93B] font-bold">{shotReadout.power}%</span> · Curve{' '}
                <span className="text-[#E5A93B] font-bold">{shotReadout.curve > 0 ? `+${shotReadout.curve}` : shotReadout.curve}</span>
              </div>
            )}

            {/* Kick Result Callout Banner */}
            {bannerText && (
              <div className="pointer-events-none absolute inset-x-4 top-1/3 -translate-y-1/2 z-20 flex justify-center">
                <div
                  className={`max-w-sm rounded-2xl border px-5 py-3 text-center shadow-2xl ${
                    bannerText.tone === 'gold'
                      ? 'border-[#E5A93B] bg-[#09090B]/95 text-[#E5A93B]'
                      : bannerText.tone === 'red'
                        ? 'border-rose-500/70 bg-[#09090B]/95 text-rose-300'
                        : 'border-[#3F3F46] bg-[#09090B]/95 text-[#FAFAFA]'
                  }`}
                >
                  <p className="font-display text-xl sm:text-2xl font-bold tracking-tight">
                    {bannerText.title}
                  </p>
                  <p className="mt-1 text-xs text-[#D4D4D8]">{bannerText.sub}</p>
                </div>
              </div>
            )}

            {/* Bottom Thumb Controls Dock (Goalkeeper dive buttons when keeping + Free Kick curve quick tip) */}
            {currentTurnRole === 'keeper' && !isAnimatingKick && (
              <div className="absolute bottom-3 inset-x-3 z-20 flex flex-col items-center gap-2">
                <div className="grid grid-cols-3 gap-2 w-full max-w-md rounded-xl border border-[#27272A] bg-[#09090B]/90 p-2">
                  {(
                    [
                      { dir: 'up-left', label: 'Top Left' },
                      { dir: 'up', label: 'Jump' },
                      { dir: 'up-right', label: 'Top Right' },
                      { dir: 'left', label: 'Dive Left' },
                      { dir: 'center', label: 'Hold' },
                      { dir: 'right', label: 'Dive Right' },
                    ] as Array<{ dir: KeeperDiveDirection; label: string }>
                  ).map((btn) => (
                    <button
                      key={btn.dir}
                      type="button"
                      onClick={() => executeKeeperDive(btn.dir)}
                      className="min-h-[44px] rounded-lg border border-[#27272A] bg-[#18181B] px-2 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] hover:bg-[#E5A93B] hover:text-[#09090B] active:scale-[0.97] transition-all cursor-pointer"
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {/* LOBBY OVERLAY */}
        {phase === 'lobby' && (
          <div className="absolute inset-0 z-20 overflow-y-auto bg-[#050507]/84 backdrop-blur-md p-4 sm:p-6">
            <div className="mx-auto max-w-3xl space-y-5">
              {/* Sub-Navigation Tabs */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="studio-glass flex items-center gap-1.5 rounded-xl p-1">
                  {[
                    { id: 'play', label: 'Kick Off', icon: Play },
                    { id: 'leaderboard', label: 'Leaderboard', icon: Trophy },
                    { id: 'profile', label: 'Profile', icon: UserIcon },
                  ].map((tab) => {
                    const Icon = tab.icon;
                    const active = lobbyTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setLobbyTab(tab.id as LobbyTab);
                          if (tab.id === 'leaderboard') void loadLeaderboard();
                        }}
                        className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                          active
                            ? 'studio-btn-gold font-bold'
                            : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                {(() => {
                  const isOnlineLive = useFirestoreMode ? Boolean(signedInUid) : socketConnected;
                  return (
                    <div className="flex items-center gap-2 text-xs text-[#A1A1AA]">
                      <Wifi
                        className={`h-3.5 w-3.5 ${isOnlineLive ? 'text-emerald-400' : 'text-zinc-500'}`}
                        aria-hidden="true"
                      />
                      <span>{isOnlineLive ? 'Multiplayer Live' : 'Offline Bot Ready'}</span>
                    </div>
                  );
                })()}
              </div>

              {lobbyTab === 'play' && (
                <div className="space-y-4">
                  {/* Game Mode Picker */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setGameMode('penalty')}
                      className={`studio-card text-left rounded-2xl p-4 transition-all cursor-pointer ${
                        gameMode === 'penalty'
                          ? 'border-[#E6A93C] ring-1 ring-[#E6A93C]/45 bg-[#E6A93C]/10'
                          : 'border-white/[0.1]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-display text-base font-bold text-[#FAFAFA]">
                          Penalty Shootout
                        </span>
                        <Target className="h-4 w-4 text-[#F5C563]" aria-hidden="true" />
                      </div>
                      <p className="text-xs text-[#A1A1AA] leading-relaxed">
                        5 kicks each, alternating as shooter &amp; goalkeeper, with sudden death on ties.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setGameMode('freekick')}
                      className={`studio-card text-left rounded-2xl p-4 transition-all cursor-pointer ${
                        gameMode === 'freekick'
                          ? 'border-[#E6A93C] ring-1 ring-[#E6A93C]/45 bg-[#E6A93C]/10'
                          : 'border-white/[0.1]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-display text-base font-bold text-[#FAFAFA]">
                          Free Kick Challenge
                        </span>
                        <Zap className="h-4 w-4 text-[#F5C563]" aria-hidden="true" />
                      </div>
                      <p className="text-xs text-[#A1A1AA] leading-relaxed">
                        5 attempts from random angles &amp; distances. Curl past the jumping wall &amp; keeper!
                      </p>
                    </button>
                  </div>

                  {/* Play Options: Vs Bot OR Online 2P */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* VS BOT CARD */}
                    <div className="studio-card rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-sm font-bold text-[#FAFAFA] flex items-center gap-2">
                          <Shield className="h-4 w-4 text-[#F5C563]" aria-hidden="true" />
                          <span>Play vs AI Bot</span>
                        </h3>
                        <span className="text-[11px] font-mono text-[#A1A1AA]">Instant Start</span>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        {(['easy', 'medium', 'hard'] as BotDifficulty[]).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() =>
                              applyFootballSettingsUpdate({
                                difficulty: fromFootballDifficulty(d),
                              })
                            }
                            className={`min-h-[40px] rounded-xl border text-xs font-semibold capitalize cursor-pointer transition-all ${
                              difficulty === d
                                ? 'studio-btn-gold border-transparent font-bold'
                                : 'border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C]/45'
                            }`}
                          >
                            {d === 'medium' ? 'Normal' : d}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => startBotMatch(gameMode, difficulty)}
                        className="studio-btn-gold w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold active:scale-[0.98] cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                        <span>
                          Start {gameMode === 'penalty' ? 'Shootout' : 'Free Kicks'} vs Bot
                        </span>
                      </button>
                    </div>

                    {/* ONLINE 2P MULTIPLAYER CARD */}
                    <div className="studio-card rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-sm font-bold text-[#FAFAFA] flex items-center gap-2">
                          <Users className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                          <span>Online 2-Player</span>
                        </h3>
                        <span className="text-[11px] font-mono text-[#A1A1AA]">10s Turns</span>
                      </div>

                      {onlineRoom && onlineRoom.status === 'waiting' ? (
                        <div className="rounded-xl border border-[#E5A93B]/40 bg-[#09090B] p-3 space-y-2.5">
                          <p className="text-xs text-[#D4D4D8]">
                            Share this 4-letter room code with your friend:
                          </p>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-2xl font-bold tracking-[0.25em] text-[#E5A93B]">
                              {onlineRoom.roomCode}
                            </span>
                            <button
                              type="button"
                              onClick={handleCopyCode}
                              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#18181B] px-3 py-1.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                            >
                              {copiedCode ? (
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
                          <button
                            type="button"
                            onClick={handleLeaveToLobby}
                            className="w-full min-h-[38px] rounded-lg border border-[#27272A] text-xs font-medium text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                          >
                            Cancel Room
                          </button>
                        </div>
                      ) : matchmakingActive ? (
                        <div className="rounded-xl border border-[#E5A93B]/40 bg-[#09090B] p-3 space-y-2.5 text-center">
                          <p className="text-xs font-semibold text-[#E5A93B]">
                            Searching for an online opponent ({gameMode === 'penalty' ? 'Penalty' : 'Free Kick'})...
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              if (useFirestoreMode) {
                                handleLeaveToLobby();
                              } else {
                                socketRef.current?.emit('matchmaking:cancel');
                                setMatchmakingActive(false);
                              }
                            }}
                            className="min-h-[38px] rounded-lg border border-[#27272A] px-4 text-xs font-semibold text-[#FAFAFA] hover:border-rose-500 cursor-pointer"
                          >
                            Cancel Search
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={useFirestoreMode ? onlineActionBusy : !socketConnected}
                              onClick={() => {
                                setOnlineError(null);
                                if (useFirestoreMode) {
                                  void handleFirestoreCreateRoom(gameMode);
                                } else {
                                  socketRef.current?.emit('room:create', { mode: gameMode });
                                }
                              }}
                              className="min-h-[42px] rounded-lg border border-[#E5A93B]/60 bg-[#E5A93B]/15 px-3 py-2 text-xs font-bold text-[#E5A93B] hover:bg-[#E5A93B] hover:text-[#09090B] disabled:opacity-45 transition-colors cursor-pointer"
                            >
                              Create Room
                            </button>

                            <button
                              type="button"
                              disabled={useFirestoreMode ? onlineActionBusy : !socketConnected}
                              onClick={() => {
                                setOnlineError(null);
                                if (useFirestoreMode) {
                                  void handleFirestoreQuickMatch(gameMode);
                                } else {
                                  socketRef.current?.emit('matchmaking:join', { mode: gameMode });
                                }
                              }}
                              className="min-h-[42px] rounded-lg bg-[#E5A93B] px-3 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-45 transition-colors cursor-pointer"
                            >
                              Quick Match
                            </button>
                          </div>

                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              setOnlineError(null);
                              if (useFirestoreMode) {
                                void handleFirestoreJoinRoom(joinCodeInput);
                              } else {
                                socketRef.current?.emit('room:join', { code: joinCodeInput });
                              }
                            }}
                            className="flex items-center gap-2"
                          >
                            <input
                              type="text"
                              maxLength={24}
                              value={joinCodeInput}
                              onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                              placeholder="4-letter code"
                              aria-label="4-letter room code"
                              className="flex-1 min-w-0 min-h-[42px] rounded-lg border border-[#3F3F46] bg-[#09090B] px-3 py-2 font-mono text-base uppercase tracking-widest text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={
                                useFirestoreMode
                                  ? onlineActionBusy || normalizeGameRoomCode(joinCodeInput).length < 4
                                  : !socketConnected || joinCodeInput.trim().length !== 4
                              }
                              className="min-h-[42px] rounded-lg border border-[#27272A] bg-[#18181B] px-4 py-2 text-xs font-bold text-[#FAFAFA] hover:border-[#E5A93B] disabled:opacity-45 cursor-pointer shrink-0"
                            >
                              Join
                            </button>
                          </form>

                          {onlineError && (
                            <p className="text-xs text-rose-400 font-medium">{onlineError}</p>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* LEADERBOARD TAB */}
              {lobbyTab === 'leaderboard' && (
                <div className="rounded-xl border border-[#27272A] bg-[#111114] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-bold text-[#FAFAFA] flex items-center gap-2">
                      <Award className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                      <span>Wins &amp; Goals Leaderboard</span>
                    </h3>
                    <button
                      type="button"
                      onClick={() => void loadLeaderboard()}
                      className="text-xs font-medium text-[#E5A93B] hover:underline cursor-pointer"
                    >
                      Refresh
                    </button>
                  </div>

                  <div className="divide-y divide-[#27272A]">
                    {leaderboard.length === 0 ? (
                      <p className="py-6 text-center text-xs text-[#71717A]">
                        Play a match to claim #1 on the Temple Arena board!
                      </p>
                    ) : (
                      leaderboard.slice(0, 10).map((entry, idx) => (
                        <div
                          key={entry.playerId}
                          className="flex items-center justify-between gap-3 py-2.5 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="font-mono text-xs font-bold text-[#E5A93B] w-6 shrink-0">
                              #{idx + 1}
                            </span>
                            <AvatarBadge avatarId={entry.avatarId} size="sm" />
                            <span className="font-semibold text-[#FAFAFA] truncate">
                              {entry.name}
                            </span>
                          </div>

                          <div className="flex items-center gap-3 font-mono tabular-nums text-[11px] text-[#D4D4D8] shrink-0">
                            <span>
                              <strong className="text-[#E5A93B]">{entry.wins}</strong> W
                            </span>
                            <span>
                              <strong>{entry.goals}</strong> G
                            </span>
                            <span className="hidden sm:inline text-[#A1A1AA]">
                              FK {entry.bestFreeKickScore}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* PROFILE TAB */}
              {lobbyTab === 'profile' && (
                <div className="rounded-xl border border-[#27272A] bg-[#111114] p-4 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <AvatarBadge avatarId={profileAvatarDraft} size="lg" />
                      <div>
                        <p className="font-display text-base font-bold text-[#FAFAFA]">
                          {profile.name}
                        </p>
                        <p className="font-mono text-xs text-[#A1A1AA]">
                          {profile.wins} Wins · {profile.goals} Goals · Best FK {profile.bestFreeKickScore}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label
                      htmlFor="football-player-name"
                      className="block text-xs font-medium text-[#D4D4D8]"
                    >
                      Player Display Name
                    </label>
                    <input
                      id="football-player-name"
                      type="text"
                      maxLength={28}
                      value={profileNameDraft}
                      onChange={(e) => setProfileNameDraft(e.target.value)}
                      className="w-full min-h-[42px] rounded-lg border border-[#3F3F46] bg-[#09090B] px-3 py-2 text-base text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-medium text-[#D4D4D8]">Club Crest Avatar</p>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      {FOOTBALL_AVATARS.map((av) => (
                        <button
                          key={av.id}
                          type="button"
                          onClick={() => setProfileAvatarDraft(av.id)}
                          className={`flex flex-col items-center gap-1 rounded-xl border p-2 cursor-pointer transition-colors ${
                            profileAvatarDraft === av.id
                              ? 'border-[#E5A93B] bg-[#E5A93B]/10'
                              : 'border-[#27272A] bg-[#09090B] hover:border-[#3F3F46]'
                          }`}
                        >
                          <AvatarBadge avatarId={av.id} size="sm" />
                          <span className="text-[10px] text-[#D4D4D8] truncate w-full text-center">
                            {av.label}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void saveProfile()}
                      className="min-h-[42px] rounded-xl bg-[#E5A93B] px-5 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                    >
                      Save Player Profile
                    </button>
                    {profileSavedToast && (
                      <span className="text-xs font-medium text-emerald-400">Saved!</span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* PAUSE OVERLAY */}
        {phase === 'paused' && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#09090B]/90 p-4">
            <div className="w-full max-w-sm rounded-2xl border border-[#27272A] bg-[#111114] p-6 space-y-3 text-center">
              <h3 className="font-display text-xl font-bold text-[#E5A93B]">Match Paused</h3>
              <p className="text-xs text-[#A1A1AA]">
                {playMode === 'online'
                  ? 'Note: Server turn clock keeps running in online matches.'
                  : 'Take a breather before your next strike.'}
              </p>

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPhase('playing')}
                  className="w-full min-h-[44px] rounded-xl bg-[#E5A93B] text-sm font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                >
                  Resume Match
                </button>
                {playMode === 'bot' && (
                  <button
                    type="button"
                    onClick={() => startBotMatch(gameMode, difficulty)}
                    className="w-full min-h-[44px] rounded-xl border border-[#27272A] bg-[#18181B] text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                  >
                    Restart Match
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowTutorial(true)}
                  className="w-full min-h-[44px] rounded-xl border border-[#27272A] bg-[#18181B] text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                >
                  Controls Tutorial
                </button>
                <button
                  type="button"
                  onClick={handleLeaveToLobby}
                  className="w-full min-h-[44px] rounded-xl border border-[#27272A] bg-[#18181B] text-xs font-semibold text-[#D4D4D8] hover:text-[#FAFAFA] cursor-pointer"
                >
                  Quit to Game Lobby
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleLeaveToLobby();
                    onBackToCinema();
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-[#27272A] text-xs font-semibold text-[#E5A93B] hover:bg-[#E5A93B]/10 cursor-pointer"
                >
                  Back to Temple Cinema
                </button>
              </div>
            </div>
          </div>
        )}

        {/* RESULT SCREEN */}
        {phase === 'result' && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#09090B]/92 p-4">
            <div className="w-full max-w-md rounded-2xl border border-[#E5A93B]/50 bg-[#111114] p-6 text-center space-y-4 shadow-2xl">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E5A93B]/15 text-[#E5A93B]">
                <Trophy className="h-6 w-6" aria-hidden="true" />
              </div>

              {(() => {
                const isOnline = playMode === 'online';
                const won = isOnline
                  ? onlineRoom?.winnerPlayerId === profile.playerId
                  : botMatch?.winner === 'player';
                return (
                  <>
                    <div>
                      <h3 className="font-display text-2xl font-bold text-[#FAFAFA]">
                        {won ? 'Victory in Temple Arena!' : 'Full Time'}
                      </h3>
                      <p className="mt-1 text-xs text-[#A1A1AA]">
                        {isOnline && onlineRoom?.winReason === 'opponent_forfeit'
                          ? 'Match settled after 30s reconnect window.'
                          : gameMode === 'penalty'
                            ? `Final Score: ${hudLeft.name} ${hudLeft.score} - ${hudRight.score} ${hudRight.name}`
                            : `Total Free Kick Points: ${hudLeft.score}`}
                      </p>
                    </div>
                  </>
                );
              })()}

              <div className="grid grid-cols-2 gap-2 pt-2">
                {playMode === 'bot' ? (
                  <button
                    type="button"
                    onClick={() => startBotMatch(gameMode, difficulty)}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#E5A93B] px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Play Again</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleLeaveToLobby}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#E5A93B] px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                  >
                    <span>Rematch Lobby</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    handleLeaveToLobby();
                    onBackToCinema();
                  }}
                  className="min-h-[44px] rounded-xl border border-[#27272A] bg-[#18181B] px-4 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                >
                  Back to Temple Cinema
                </button>
              </div>
            </div>
          </div>
        )}

        {/* FIRST-PLAY TUTORIAL MODAL */}
        {showTutorial && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#09090B]/92 p-4">
            <div className="w-full max-w-md rounded-2xl border border-[#E5A93B]/60 bg-[#111114] p-5 sm:p-6 space-y-4 shadow-2xl">
              <h3 className="font-display text-lg font-bold text-[#E5A93B]">
                How to Play Temple Football 3D
              </h3>
              <ul className="space-y-2.5 text-xs text-[#D4D4D8] leading-relaxed">
                <li>
                  <strong className="text-[#FAFAFA]">1. Swipe to Shoot:</strong> Touch near the ball and swipe upward toward the goal. Fast swipes blast harder; curving your swipe left or right bends the ball around the wall!
                </li>
                <li>
                  <strong className="text-[#FAFAFA]">2. Goalkeeper Dives:</strong> When defending, tap or swipe Left, Right, or Up (or use the bottom glove buttons) to parry the shot.
                </li>
                <li>
                  <strong className="text-[#FAFAFA]">3. Game Modes:</strong> Play 5-kick Penalty Shootouts (+ Sudden Death) or 5-attempt Free Kick Challenges vs AI Bot (Easy/Med/Hard) or Online 2P Friends!
                </li>
              </ul>
              <button
                type="button"
                onClick={dismissTutorial}
                className="w-full min-h-[44px] rounded-xl bg-[#E5A93B] px-4 py-2.5 text-sm font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
              >
                Got It — Step Onto the Pitch
              </button>
            </div>
          </div>
        )}
      </div>

      <GameSettingsModal
        open={settingsOpen}
        gameId="football"
        gameTitle="Temple Football Arena"
        soundEnabled={!muted}
        vibrationEnabled={vibrationEnabled}
        difficulty={fromFootballDifficulty(difficulty)}
        supportsDifficulty={true}
        difficultyLocked={phase === 'playing' || phase === 'paused'}
        onChangeSound={(next) => applyFootballSettingsUpdate({ soundEnabled: next })}
        onChangeVibration={(next) => applyFootballSettingsUpdate({ vibrationEnabled: next })}
        onChangeDifficulty={(next) => applyFootballSettingsUpdate({ difficulty: next })}
        onResetDefaults={handleResetFootballSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
