import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowLeft,
  BookOpen,
  Clock,
  Eraser,
  Globe,
  Paintbrush,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Undo2,
  UserMinus,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { VoiceChatBar } from '../../components/voice/VoiceChatBar';
import { SpeakingAvatarRing } from '../../components/voice/SpeakingAvatarRing';
import { useGameVoiceChat } from '../../hooks/useGameVoiceChat';
import { awardMatchTempleCoins } from '../../services/templeCoinsService';
import {
  TempleRulesModal,
  TempleSlowMoBanner,
  TempleVictoryOverlay,
  TempleWalletBadge,
} from '../shared/TempleMatchOverlays';
import { templeAudio, triggerTempleHaptic } from '../shared/templeArcadeAudio';
import { useDeadlineCountdown, useTempleGameSocket } from '../shared/useTempleGameSocket';
import {
  applyMove,
  buildBotDoodleStrokes,
  createDrawGuessGame,
  sanitizePublicDrawGuessState,
} from './engine';
import type { DrawGuessGameState, DrawGuessStroke, PublicDrawGuessState } from './types';

interface DrawGuessArenaProps {
  defaultPlayerId: string;
  defaultPlayerName: string;
  initialRoomCode?: string;
  onBackToCinema?: () => void;
}

interface OnlineDrawRoom {
  code: string;
  hostUid: string;
  isPublic: boolean;
  status: 'waiting' | 'playing' | 'finished';
  options: { roundsPerPlayer: number; turnSeconds: number };
  members: Array<{
    uid: string;
    name: string;
    seat: number;
    connected: boolean;
    isBot: boolean;
  }>;
  phaseDeadlineMs: number | null;
  state: PublicDrawGuessState | null;
}

type MatchMode = 'lobby' | 'ai' | 'online';

const PALETTE_COLORS = [
  '#FAFAFA',
  '#F5C563',
  '#EF4444',
  '#3B82F6',
  '#10B981',
  '#A855F7',
  '#F97316',
  '#38BDF8',
];

function DrawGuessInteractiveTutorial() {
  const [guess, setGuess] = useState('');
  const [solved, setSolved] = useState(false);

  return (
    <div className="space-y-3">
      <p className="text-xs font-medium text-[#F5C563]">
        {solved
          ? 'Spot on! Faster solves earn higher points (up to 100 pts) and reward the artist too!'
          : 'Hint: _ R O _ N (5 letters). Type CROWN below to test instant guess scoring!'}
      </p>
      <div className="flex justify-center rounded-2xl border border-[#E6A93C]/35 bg-[#0A0A0F] p-3">
        <svg viewBox="0 0 220 110" className="h-24 w-48">
          <polyline
            points="35,88 42,30 78,60 110,20 142,60 178,30 185,88 35,88"
            fill="none"
            stroke="#F5C563"
            strokeWidth="6"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div className="flex gap-2">
        <input
          type="text"
          value={guess}
          onChange={(e) => {
            setGuess(e.target.value);
            if (e.target.value.trim().toUpperCase() === 'CROWN') {
              templeAudio.playSuccessDing();
              setSolved(true);
            }
          }}
          placeholder="Type CROWN..."
          className="min-h-[40px] flex-1 rounded-xl border border-white/10 bg-[#07070B] px-3 text-xs text-[#FAFAFA]"
        />
        {solved && (
          <button
            type="button"
            onClick={() => {
              setSolved(false);
              setGuess('');
            }}
            className="rounded-xl border border-[#E6A93C]/40 px-3 text-xs font-semibold text-[#F5C563] cursor-pointer"
          >
            Reset
          </button>
        )}
      </div>
    </div>
  );
}

export function DrawGuessArena({
  defaultPlayerId,
  defaultPlayerName,
  initialRoomCode,
  onBackToCinema,
}: DrawGuessArenaProps) {
  const [mode, setMode] = useState<MatchMode>(initialRoomCode ? 'online' : 'lobby');
  const [isPublicRoom, setIsPublicRoom] = useState(true);
  const [roundsPerPlayer, setRoundsPerPlayer] = useState(2);
  const [offlineBots, setOfflineBots] = useState(3);
  const [joinCode, setJoinCode] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [rulesOpen, setRulesOpen] = useState(false);

  const [brushColor, setBrushColor] = useState('#F5C563');
  const [brushSize, setBrushSize] = useState(7);
  const [isEraser, setIsEraser] = useState(false);
  const [guessText, setGuessText] = useState('');
  const [guessFeedback, setGuessFeedback] = useState<string | null>(null);

  const [localState, setLocalState] = useState<DrawGuessGameState | null>(null);
  const [liveStrokes, setLiveStrokes] = useState<DrawGuessStroke[]>([]);
  const [liveSecondsLeft, setLiveSecondsLeft] = useState<number>(80);

  const [slowMoActive, setSlowMoActive] = useState(false);
  const [showVictoryModal, setShowVictoryModal] = useState(false);
  const [coinsAwarded, setCoinsAwarded] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokeRef = useRef<DrawGuessStroke | null>(null);
  const rewardedMatchRef = useRef('');

  const {
    connected,
    room,
    publicRooms,
    errorMsg,
    emit,
    leaveRoom,
    socket,
  } = useTempleGameSocket<OnlineDrawRoom>({
    namespace: 'drawguess',
    enabled: mode === 'lobby' || mode === 'online',
    playerId: defaultPlayerId,
    playerName: defaultPlayerName,
    initialRoomCode,
  });

  const phaseSecondsLeft = useDeadlineCountdown(room?.phaseDeadlineMs ?? null);

  // Listen to compact real-time stroke relays, timer ticks, and private guess feedback
  useEffect(() => {
    if (!socket || mode !== 'online') return;
    const onStroke = (payload: { stroke?: DrawGuessStroke }) => {
      if (payload?.stroke) {
        setLiveStrokes((prev) => [...prev, payload.stroke!]);
      }
    };
    const onTimer = (payload: { secondsRemaining?: number }) => {
      if (typeof payload?.secondsRemaining === 'number') {
        setLiveSecondsLeft(payload.secondsRemaining);
      }
    };
    const onFeedback = (payload: { status?: string; message?: string }) => {
      if (payload?.message) {
        setGuessFeedback(payload.message);
        if (payload.status === 'correct') templeAudio.playSuccessDing();
        window.setTimeout(() => setGuessFeedback(null), 2600);
      }
    };
    socket.on('draw:stroke', onStroke);
    socket.on('draw:timer', onTimer);
    socket.on('draw:guess_feedback', onFeedback);
    return () => {
      socket.off('draw:stroke', onStroke);
      socket.off('draw:timer', onTimer);
      socket.off('draw:guess_feedback', onFeedback);
    };
  }, [mode, socket]);

  const publicState: PublicDrawGuessState | null = useMemo(() => {
    if (mode === 'online') return room?.state || null;
    if (localState) return sanitizePublicDrawGuessState(localState, defaultPlayerId);
    return null;
  }, [defaultPlayerId, localState, mode, room?.state]);

  // Keep liveStrokes & liveSecondsLeft synced when authoritative room state updates
  useEffect(() => {
    if (!publicState) return;
    setLiveStrokes(publicState.strokes);
    setLiveSecondsLeft(publicState.secondsRemaining);
  }, [publicState]);

  const voice = useGameVoiceChat({
    enabled: mode === 'online' && Boolean(room?.code),
    gameType: 'drawguess',
    roomCode: room?.code,
    playerId: defaultPlayerId,
    displayName: defaultPlayerName,
    mode: 'group',
    remoteParticipantUids: room?.members
      .filter((m) => m.uid !== defaultPlayerId)
      .map((m) => m.uid),
    participantDirectory: room?.members.map((m) => ({
      uid: m.uid,
      displayName: m.name,
    })),
    matchActive: mode === 'online' && room?.status !== 'finished',
  });

  useEffect(() => {
    templeAudio.setMuted(!soundEnabled);
  }, [soundEnabled]);

  // Victory Finale
  useEffect(() => {
    if (!publicState || publicState.phase !== 'finished') {
      setShowVictoryModal(false);
      setSlowMoActive(false);
      return;
    }
    const sig = `${mode}-${room?.code || 'local'}-${publicState.turnIndex}-${publicState.winnerUid}`;
    if (rewardedMatchRef.current === sig) return;
    rewardedMatchRef.current = sig;

    const myPlayer = publicState.players.find((p) => p.uid === defaultPlayerId);
    const isWin = publicState.winnerUid === defaultPlayerId;
    const res = awardMatchTempleCoins({
      uid: defaultPlayerId,
      gameId: 'drawguess',
      outcome: isWin ? 'win' : 'loss',
      online: mode === 'online',
      scoreValue: myPlayer?.score || 0,
    });
    setCoinsAwarded(res.delta);

    setSlowMoActive(true);
    templeAudio.playWinCelebration();
    triggerTempleHaptic(true, [40, 50, 80]);
    const t = window.setTimeout(() => {
      setSlowMoActive(false);
      setShowVictoryModal(true);
    }, 1350);
    return () => window.clearTimeout(t);
  }, [defaultPlayerId, mode, publicState, room?.code]);

  // Offline AI Bot Scheduler (Bot picks word, draws vector doodle, or submits smart guesses!)
  useEffect(() => {
    if (mode !== 'ai' || !localState || localState.phase === 'finished') return;

    const currentDrawer = localState.players.find((p) => p.uid === localState.drawerUid);

    if (localState.phase === 'choosing_word' && currentDrawer?.isBot) {
      const t = window.setTimeout(() => {
        const res = applyMove(localState, { type: 'advance_turn', playerUid: 'system' });
        if (res.ok) setLocalState(res.state);
      }, 900);
      return () => window.clearTimeout(t);
    }

    if (localState.phase === 'round_reveal') {
      const t = window.setTimeout(() => {
        const res = applyMove(localState, { type: 'advance_turn', playerUid: 'system' });
        if (res.ok) setLocalState(res.state);
      }, 3000);
      return () => window.clearTimeout(t);
    }

    if (localState.phase === 'drawing') {
      // Bot drawer paints progressive strokes
      if (currentDrawer?.isBot && localState.strokes.length === 0 && localState.secretWord) {
        const doodle = buildBotDoodleStrokes(localState.secretWord);
        doodle.forEach((stroke, idx) => {
          window.setTimeout(() => {
            setLocalState((prev) => {
              if (!prev || prev.phase !== 'drawing') return prev;
              const r = applyMove(prev, {
                type: 'add_stroke',
                playerUid: currentDrawer.uid,
                stroke,
              });
              return r.ok ? r.state : prev;
            });
          }, 600 + idx * 850);
        });
      }

      // 1s Offline Timer + Occasional Bot Guesses
      const iv = window.setInterval(() => {
        setLocalState((prev) => {
          if (!prev || prev.phase !== 'drawing') return prev;
          let cur = prev;
          const nextSec = cur.secondsRemaining - 1;
          const tick = applyMove(cur, {
            type: 'tick_timer',
            playerUid: 'system',
            secondsRemaining: nextSec,
          });
          if (tick.ok) cur = tick.state;

          // If human is drawing, let AI bots make fun guesses and eventually solve near 45-20s left
          if (cur.phase === 'drawing' && cur.drawerUid === defaultPlayerId && cur.secretWord) {
            const unsolvedBots = cur.players.filter(
              (p) => p.isBot && !cur.solvedUids.includes(p.uid)
            );
            if (unsolvedBots.length > 0 && nextSec % 9 === 0) {
              const bot = unsolvedBots[nextSec % unsolvedBots.length];
              const solveNow = nextSec <= 42;
              const res = applyMove(cur, {
                type: 'submit_guess',
                playerUid: bot.uid,
                text: solveNow ? cur.secretWord : 'TEMPLE ART',
              });
              if (res.ok) {
                if (solveNow) templeAudio.playSuccessDing();
                cur = res.state;
              }
            }
          }
          return cur;
        });
      }, 1000);
      return () => window.clearInterval(iv);
    }
  }, [defaultPlayerId, localState, mode]);

  // 60fps Canvas Stroke Renderer (dpr <= 1.75)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const W = 720;
    const H = 440;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0D0D14';
    ctx.fillRect(0, 0, W, H);

    // Subtle temple grid watermark
    ctx.strokeStyle = 'rgba(230, 169, 60, 0.05)';
    ctx.lineWidth = 1;
    for (let x = 40; x < W; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 40; y < H; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    const drawStrokeList = activeStrokeRef.current
      ? [...liveStrokes, activeStrokeRef.current]
      : liveStrokes;

    for (const s of drawStrokeList) {
      if (s.points.length === 0) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = s.isEraser ? '#0D0D14' : s.color;
      ctx.lineWidth = s.isEraser ? s.size * 1.9 : s.size;
      ctx.beginPath();
      const first = s.points[0];
      ctx.moveTo(first.x * W, first.y * H);
      if (s.points.length === 1) {
        ctx.lineTo(first.x * W + 0.5, first.y * H + 0.5);
      } else {
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x * W, s.points[i].y * H);
        }
      }
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }, [liveStrokes, publicState?.phase]);

  const amDrawer = publicState?.drawerUid === defaultPlayerId;
  const canPaint = Boolean(publicState && publicState.phase === 'drawing' && amDrawer);

  const getNormalizedCanvasPt = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleCanvasDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!canPaint) return;
    const pt = getNormalizedCanvasPt(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const stroke: DrawGuessStroke = {
      id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      color: brushColor,
      size: brushSize,
      isEraser,
      points: [pt],
    };
    activeStrokeRef.current = stroke;
    setLiveStrokes((prev) => [...prev]);
  };

  const handleCanvasMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!canPaint || !activeStrokeRef.current) return;
    const pt = getNormalizedCanvasPt(e);
    if (!pt) return;
    const pts = activeStrokeRef.current.points;
    const last = pts[pts.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.004) return;
    pts.push(pt);
    setLiveStrokes((prev) => [...prev]);
  };

  const finishStroke = () => {
    if (!activeStrokeRef.current) return;
    const finalized = activeStrokeRef.current;
    activeStrokeRef.current = null;
    setLiveStrokes((prev) => [...prev, finalized]);

    if (mode === 'online') {
      emit('draw:stroke', { stroke: finalized });
    } else if (localState) {
      const res = applyMove(localState, {
        type: 'add_stroke',
        playerUid: defaultPlayerId,
        stroke: finalized,
      });
      if (res.ok) setLocalState(res.state);
    }
  };

  const startOffline = () => {
    rewardedMatchRef.current = '';
    const botNames = ['Maya', 'Tariq', 'Zara', 'Leo', 'Kofi', 'Sora'];
    const players = [
      { uid: defaultPlayerId, name: defaultPlayerName, isBot: false },
      ...Array.from({ length: offlineBots }, (_, i) => ({
        uid: `dg-bot-${i + 1}`,
        name: botNames[i] || `Bot ${i + 1}`,
        isBot: true,
      })),
    ];
    setLocalState(
      createDrawGuessGame({
        players,
        roundsPerPlayer,
        turnSeconds: 80,
      })
    );
    setMode('ai');
  };

  const handleGuessSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!guessText.trim() || !publicState || publicState.phase !== 'drawing' || amDrawer) return;
    templeAudio.unlock();
    const cleaned = guessText.trim();
    setGuessText('');

    if (mode === 'online') {
      emit('game:move', { move: { type: 'submit_guess', text: cleaned } });
      return;
    }

    if (!localState) return;
    const res = applyMove(localState, {
      type: 'submit_guess',
      playerUid: defaultPlayerId,
      text: cleaned,
    });
    if (res.ok) {
      setLocalState(res.state);
      if (res.guessResult === 'correct') {
        templeAudio.playSuccessDing();
        setGuessFeedback('Spot on! Points awarded!');
      } else if (res.guessResult === 'close') {
        setGuessFeedback('Close! Very near the answer!');
      }
      if (res.guessResult !== 'miss') {
        window.setTimeout(() => setGuessFeedback(null), 2400);
      }
    }
  };

  const isHost = room?.hostUid === defaultPlayerId;
  const sortedStandings = useMemo(() => {
    if (!publicState) return [];
    return [...publicState.players].sort((a, b) => b.score - a.score || a.seat - b.seat);
  }, [publicState]);

  return (
    <div className="space-y-4">
      <TempleSlowMoBanner
        active={slowMoActive}
        title={`${sortedStandings[0]?.name || 'Grand Artist'} Wins Draw & Guess!`}
        subtitle={`${sortedStandings[0]?.score || 0} Total Points`}
      />

      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E6A93C]/25 bg-[#09090F] px-4 py-3">
        <div className="flex items-center gap-3">
          {onBackToCinema && mode === 'lobby' && (
            <button
              type="button"
              onClick={onBackToCinema}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141F] px-3 text-xs font-semibold text-[#D4D4D8] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Cinema</span>
            </button>
          )}
          {mode !== 'lobby' && (
            <button
              type="button"
              onClick={() => {
                if (mode === 'online') leaveRoom();
                setLocalState(null);
                setMode('lobby');
              }}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141F] px-3 text-xs font-semibold text-[#D4D4D8] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Lobby</span>
            </button>
          )}
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#E6A93C]">
              3–10 Players · 80s Sketch Sprint
            </p>
            <h2 className="font-display text-lg font-bold text-[#FAFAFA]">
              Draw &amp; Guess
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <TempleWalletBadge playerId={defaultPlayerId} />
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141F] px-3 text-xs font-semibold text-[#F5C563] cursor-pointer"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>Rules</span>
          </button>
          <button
            type="button"
            onClick={() => setSoundEnabled((s) => !s)}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/10 bg-[#14141F] text-[#D4D4D8] cursor-pointer"
          >
            {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {mode === 'lobby' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Offline Practice */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B11] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Paintbrush className="h-4 w-4 text-[#E6A93C]" />
                <h3 className="font-display text-base font-bold text-[#FAFAFA]">
                  Offline Sketch Practice (vs AI)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRulesOpen(true)}
                className="text-xs font-semibold text-[#F5C563] hover:underline cursor-pointer"
              >
                How to Play
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1 text-[#A1A1AA]">
                <span>AI Opponents</span>
                <select
                  value={offlineBots}
                  onChange={(e) => setOfflineBots(Number(e.target.value))}
                  className="w-full rounded-xl border border-white/10 bg-[#07070B] px-3 py-2 text-[#FAFAFA]"
                >
                  {[2, 3, 4, 5].map((b) => (
                    <option key={b} value={b}>
                      {b + 1} Total Players
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-[#A1A1AA]">
                <span>Rounds Each</span>
                <select
                  value={roundsPerPlayer}
                  onChange={(e) => setRoundsPerPlayer(Number(e.target.value))}
                  className="w-full rounded-xl border border-white/10 bg-[#07070B] px-3 py-2 text-[#FAFAFA]"
                >
                  {[1, 2, 3].map((r) => (
                    <option key={r} value={r}>
                      {r} Round{r > 1 ? 's' : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              type="button"
              onClick={startOffline}
              className="studio-btn-gold min-h-[46px] w-full rounded-xl text-xs font-bold cursor-pointer"
            >
              Start Offline Sketch Session
            </button>
          </div>

          {/* Online Rooms */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B11] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[#E6A93C]" />
                <h3 className="font-display text-base font-bold text-[#FAFAFA]">
                  Online Sketch Rooms (3–10 Players)
                </h3>
              </div>
              <span className={`text-[11px] font-semibold ${connected ? 'text-emerald-400' : 'text-amber-400'}`}>
                {connected ? 'Server Ready' : 'Connecting...'}
              </span>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
              <input
                type="checkbox"
                checked={isPublicRoom}
                onChange={(e) => setIsPublicRoom(e.target.checked)}
                className="accent-[#E6A93C]"
              />
              <span>List as Public Room</span>
            </label>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => {
                  setMode('online');
                  emit('room:create', {
                    uid: defaultPlayerId,
                    playerName: defaultPlayerName,
                    isPublic: isPublicRoom,
                    options: { roundsPerPlayer, turnSeconds: 80 },
                  });
                }}
                className="studio-btn-gold min-h-[44px] flex-1 rounded-xl px-4 text-xs font-bold cursor-pointer"
              >
                Create Draw Room
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (joinCode.trim().length >= 4) {
                    setMode('online');
                    emit('room:join', {
                      code: joinCode.trim().toUpperCase(),
                      uid: defaultPlayerId,
                      playerName: defaultPlayerName,
                    });
                  }
                }}
                className="flex flex-1 gap-2"
              >
                <input
                  type="text"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase().slice(0, 8))}
                  placeholder="Room Code"
                  className="min-h-[44px] flex-1 rounded-xl border border-white/10 bg-[#07070B] px-3 text-xs font-mono uppercase text-[#FAFAFA]"
                />
                <button
                  type="submit"
                  className="min-h-[44px] rounded-xl border border-white/15 bg-[#161622] px-4 text-xs font-bold text-[#FAFAFA] cursor-pointer"
                >
                  Join
                </button>
              </form>
            </div>

            {publicRooms.length > 0 && (
              <div className="space-y-1.5 border-t border-white/[0.06] pt-3">
                <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
                  Open Sketch Rooms
                </p>
                {publicRooms.map((r) => (
                  <div
                    key={r.code}
                    className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#12121A] px-3 py-2 text-xs"
                  >
                    <span>
                      <strong>{r.hostName}&apos;s Canvas</strong> ·{' '}
                      <span className="font-mono text-[#F5C563]">{r.code}</span> · {r.playerCount}/{r.maxPlayers}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('online');
                        emit('room:join', {
                          code: r.code,
                          uid: defaultPlayerId,
                          playerName: defaultPlayerName,
                        });
                      }}
                      className="rounded-lg bg-[#E6A93C] px-3 py-1 font-bold text-[#050507] cursor-pointer"
                    >
                      Join
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {mode === 'online' && room?.code && (
            <VoiceChatBar voice={voice} roomLabel={`Sketch ${room.code}`} compact />
          )}

          {mode === 'online' && (!room || room.status === 'waiting') && (
            <div className="rounded-3xl border border-[#E6A93C]/35 bg-[#0D0D14] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#F5C563]">
                    Room {room?.code || '...'} · {room?.members.length || 1} / 10 Players (Min 3)
                  </p>
                  <p className="text-xs text-[#A1A1AA]">Share your code to invite friends!</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {isHost && (
                    <>
                      <button
                        type="button"
                        onClick={() => emit('room:fill_bots', { targetCount: 4 })}
                        className="min-h-[40px] rounded-xl border border-white/15 bg-[#151520] px-3.5 text-xs font-semibold text-[#FAFAFA] cursor-pointer"
                      >
                        Fill to 4 with Bots
                      </button>
                      <button
                        type="button"
                        disabled={(room?.members.length || 0) < 3}
                        onClick={() => emit('room:start')}
                        className="studio-btn-gold min-h-[40px] rounded-xl px-4 text-xs font-bold cursor-pointer disabled:opacity-45"
                      >
                        Start Game
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      leaveRoom();
                      setMode('lobby');
                    }}
                    className="min-h-[40px] rounded-xl border border-white/15 bg-[#151520] px-3.5 text-xs font-semibold text-[#D4D4D8] hover:text-white cursor-pointer"
                  >
                    Leave
                  </button>
                </div>
              </div>

              {errorMsg && <p className="text-xs text-rose-300">{errorMsg}</p>}

              <div className="flex flex-wrap gap-2">
                {room?.members.map((m) => (
                  <div
                    key={m.uid}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#14141E] px-3 py-1.5 text-xs"
                  >
                    <span className="font-semibold text-[#FAFAFA]">
                      {m.name} {m.uid === room.hostUid ? '(Host)' : ''}
                    </span>
                    {isHost && m.uid !== defaultPlayerId && (
                      <button
                        type="button"
                        onClick={() => emit('room:kick', { targetUid: m.uid })}
                        className="text-rose-400 hover:text-rose-300 cursor-pointer"
                      >
                        <UserMinus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {publicState && (
            <div className="space-y-4">
              {/* Top Word Hint & 80s Timer Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E6A93C]/35 bg-[#0A0A10] px-4 py-3">
                <div className="text-xs">
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#E6A93C]">
                    Round {publicState.roundNumber} / {publicState.totalRounds} ·{' '}
                    {amDrawer
                      ? 'Your Turn to Draw!'
                      : `${publicState.players.find((p) => p.uid === publicState.drawerUid)?.name || 'Artist'} Drawing`}
                  </p>
                  <p className="mt-0.5 font-mono text-base sm:text-lg font-extrabold tracking-[0.18em] text-[#FAFAFA]">
                    {publicState.secretWord
                      ? publicState.secretWord
                      : publicState.wordHint || 'CHOOSING WORD...'}
                  </p>
                </div>

                <div className="flex items-center gap-2 rounded-xl border border-[#E6A93C]/40 bg-[#E6A93C]/10 px-3.5 py-2 font-mono text-sm font-bold text-[#F5C563] tabular-nums">
                  <Clock className="h-4 w-4" />
                  <span>
                    {publicState.phase === 'drawing'
                      ? `${liveSecondsLeft}s`
                      : publicState.phase === 'choosing_word'
                        ? `${mode === 'online' ? phaseSecondsLeft : 15}s`
                        : 'Reveal'}
                  </span>
                </div>
              </div>

              {/* Choosing 1 of 3 Secret Words Modal Card */}
              {publicState.phase === 'choosing_word' && amDrawer && (
                <div className="rounded-2xl border border-[#F5C563]/60 bg-[#14110B] p-5 text-center space-y-3">
                  <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#F5C563]">
                    Choose 1 of 3 Secret Words to Sketch
                  </p>
                  <div className="flex flex-wrap justify-center gap-2.5">
                    {publicState.wordChoices.map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => {
                          templeAudio.unlock();
                          if (mode === 'online') {
                            emit('game:move', { move: { type: 'pick_word', word: w } });
                          } else if (localState) {
                            const r = applyMove(localState, {
                              type: 'pick_word',
                              playerUid: defaultPlayerId,
                              word: w,
                            });
                            if (r.ok) setLocalState(r.state);
                          }
                        }}
                        className="studio-btn-gold min-h-[46px] rounded-xl px-5 text-xs font-extrabold tracking-wide cursor-pointer"
                      >
                        {w}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Canvas + Leaderboard + Guess Feed Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-8 space-y-2.5">
                  <div className="relative overflow-hidden rounded-2xl border border-[#E6A93C]/35 bg-[#0D0D14]">
                    <canvas
                      ref={canvasRef}
                      onPointerDown={handleCanvasDown}
                      onPointerMove={handleCanvasMove}
                      onPointerUp={finishStroke}
                      onPointerCancel={finishStroke}
                      className={`block w-full aspect-[16/10] touch-none ${
                        canPaint ? 'cursor-crosshair' : 'cursor-default'
                      }`}
                    />
                    {publicState.phase === 'round_reveal' && publicState.secretWord && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/70 backdrop-blur-sm">
                        <div className="rounded-2xl border border-[#F5C563]/60 bg-[#0A0A10] px-6 py-4 text-center">
                          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#E6A93C]">
                            The Secret Word Was
                          </p>
                          <p className="mt-1 font-display text-2xl font-extrabold text-[#FAFAFA]">
                            {publicState.secretWord}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Drawer Tools */}
                  {canPaint && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#0A0A10] p-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {PALETTE_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            aria-label={`Color ${c}`}
                            onClick={() => {
                              setIsEraser(false);
                              setBrushColor(c);
                            }}
                            style={{ backgroundColor: c }}
                            className={`h-8 w-8 rounded-full border-2 cursor-pointer ${
                              !isEraser && brushColor === c
                                ? 'border-white scale-110'
                                : 'border-black/40'
                            }`}
                          />
                        ))}
                        <button
                          type="button"
                          onClick={() => setIsEraser((e) => !e)}
                          className={`min-h-[34px] inline-flex items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold cursor-pointer ${
                            isEraser
                              ? 'border-[#F5C563] bg-[#E6A93C] text-[#050507]'
                              : 'border-white/10 bg-[#14141F] text-[#D4D4D8]'
                          }`}
                        >
                          <Eraser className="h-3.5 w-3.5" />
                          <span>Eraser</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {[4, 8, 16].map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => setBrushSize(sz)}
                            className={`h-8 w-8 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
                              brushSize === sz
                                ? 'border-[#F5C563] bg-[#E6A93C]/20 text-[#F5C563]'
                                : 'border-white/10 bg-[#14141F] text-[#A1A1AA]'
                            }`}
                          >
                            {sz}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            if (mode === 'online') emit('game:move', { move: { type: 'undo_stroke' } });
                            else if (localState) {
                              const r = applyMove(localState, {
                                type: 'undo_stroke',
                                playerUid: defaultPlayerId,
                              });
                              if (r.ok) setLocalState(r.state);
                            }
                          }}
                          aria-label="Undo last stroke"
                          className="min-h-[34px] rounded-lg border border-white/10 bg-[#14141F] px-2.5 text-xs text-[#D4D4D8] cursor-pointer"
                        >
                          <Undo2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (mode === 'online') emit('game:move', { move: { type: 'clear_canvas' } });
                            else if (localState) {
                              const r = applyMove(localState, {
                                type: 'clear_canvas',
                                playerUid: defaultPlayerId,
                              });
                              if (r.ok) setLocalState(r.state);
                            }
                          }}
                          aria-label="Clear canvas"
                          className="min-h-[34px] rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 text-xs text-rose-200 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Right Sidebar: Scoreboard + Guess Feed */}
                <div className="lg:col-span-4 flex flex-col gap-3">
                  {/* Live Players & Speaking Rings */}
                  <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A10] p-3 space-y-2 max-h-48 overflow-y-auto">
                    {sortedStandings.map((p) => {
                      const solved = publicState.solvedUids.includes(p.uid);
                      const isDrawing = p.uid === publicState.drawerUid;
                      return (
                        <div
                          key={p.uid}
                          className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs ${
                            solved
                              ? 'border-emerald-500/45 bg-emerald-950/25'
                              : isDrawing
                                ? 'border-[#E6A93C]/60 bg-[#E6A93C]/12'
                                : 'border-white/[0.06] bg-[#12121A]'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <SpeakingAvatarRing speaking={Boolean(voice.speakingMap[p.uid])}>
                              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1C1C28] font-mono text-[10px] font-bold text-[#F5C563]">
                                {p.name.slice(0, 2).toUpperCase()}
                              </span>
                            </SpeakingAvatarRing>
                            <span className="truncate font-bold text-[#FAFAFA]">
                              {p.name} {isDrawing ? '✏️' : solved ? '✓' : ''}
                            </span>
                          </div>
                          <span className="font-mono font-bold text-[#F5C563] tabular-nums">
                            {p.score}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Live Guess Feed */}
                  <div className="flex-1 min-h-[160px] max-h-[220px] overflow-y-auto rounded-2xl border border-white/[0.08] bg-[#0A0A10] p-3 space-y-1.5 text-xs">
                    {publicState.feed.map((f) => (
                      <div
                        key={f.id}
                        className={
                          f.kind === 'correct'
                            ? 'font-bold text-emerald-400'
                            : f.kind === 'system'
                              ? 'text-[#F5C563]'
                              : 'text-[#D4D4D8]'
                        }
                      >
                        {f.kind !== 'system' && (
                          <span className="font-semibold text-[#FAFAFA]">{f.name}: </span>
                        )}
                        <span>{f.text}</span>
                      </div>
                    ))}
                  </div>

                  {guessFeedback && (
                    <div className="rounded-xl border border-[#F5C563]/50 bg-[#E6A93C]/15 px-3 py-1.5 text-center text-xs font-bold text-[#F5C563]">
                      <Sparkles className="inline h-3.5 w-3.5 mr-1" />
                      {guessFeedback}
                    </div>
                  )}

                  {!amDrawer && publicState.phase === 'drawing' && (
                    <form onSubmit={handleGuessSubmit} className="flex gap-2">
                      <input
                        type="text"
                        value={guessText}
                        onChange={(e) => setGuessText(e.target.value)}
                        placeholder={
                          publicState.solvedUids.includes(defaultPlayerId)
                            ? 'You solved it!'
                            : 'Type your guess...'
                        }
                        disabled={publicState.solvedUids.includes(defaultPlayerId)}
                        className="min-h-[44px] flex-1 rounded-xl border border-white/10 bg-[#07070B] px-3 text-xs text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none disabled:opacity-50"
                      />
                      <button
                        type="submit"
                        disabled={publicState.solvedUids.includes(defaultPlayerId)}
                        className="studio-btn-gold min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl px-3.5 cursor-pointer disabled:opacity-45"
                      >
                        <Send className="h-4 w-4" />
                      </button>
                    </form>
                  )}

                  {mode !== 'online' && (
                    <button
                      type="button"
                      onClick={startOffline}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#14141F] py-2 text-xs font-semibold text-[#FAFAFA] cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Restart Offline Session</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <TempleVictoryOverlay
        open={showVictoryModal}
        title={`${sortedStandings[0]?.name || 'Artist'} Wins Draw & Guess!`}
        subtitle="Final Podium Standings"
        isWin={sortedStandings[0]?.uid === defaultPlayerId}
        coinsEarned={coinsAwarded}
        statsSummary={sortedStandings.slice(0, 4).map((p, idx) => ({
          label: `#${idx + 1} ${p.name}`,
          value: `${p.score} pts`,
        }))}
        onPlayAgain={() => {
          setShowVictoryModal(false);
          if (mode === 'online') emit('game:rematch');
          else startOffline();
        }}
        onBackToLobby={() => {
          setShowVictoryModal(false);
          if (mode === 'online') leaveRoom();
          setLocalState(null);
          setMode('lobby');
        }}
      />

      <TempleRulesModal
        open={rulesOpen}
        title="Draw & Guess"
        subtitle="3–10 Players · 80-Second Sketch & Guess"
        onClose={() => setRulesOpen(false)}
        diagram={
          <svg viewBox="0 0 360 88" className="w-full h-22" aria-label="Draw and Guess flow diagram">
            <rect x="8" y="8" width="344" height="72" rx="12" fill="#0D0D14" stroke="#E6A93C" strokeOpacity="0.4" />
            <text x="180" y="34" textAnchor="middle" fill="#F5C563" fontSize="11" fontWeight="bold">
              Pick 1 of 3 Secret Words → 80s Sketch → Progressive _ A _ _ Hints
            </text>
            <text x="180" y="58" textAnchor="middle" fill="#D4D4D8" fontSize="10">
              Fast solvers score up to 100 pts · Artist gains +25 pts per solver!
            </text>
          </svg>
        }
        rules={[
          {
            heading: 'Pick 1 of 3 Words',
            text: 'On your turn as Artist, choose one secret word from 3 choices (never sent to guessers’ phones).',
          },
          {
            heading: '80-Second Sketch Timer',
            text: 'Draw clearly with colors, brush sizes, eraser & undo. Masked letter hints reveal progressively over time.',
          },
          {
            heading: 'Close Guesses & Points',
            text: 'Close typos alert you privately without spoiling the chat. Solving quickly awards 40–100 pts plus +25 pts to the drawer!',
          },
          {
            heading: 'Private & Public Rooms',
            text: 'Play with friends via room code or join open lobbies with live group voice chat.',
          },
        ]}
        tutorial={<DrawGuessInteractiveTutorial />}
      />
    </div>
  );
}
