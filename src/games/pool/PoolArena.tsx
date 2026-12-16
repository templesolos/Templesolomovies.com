import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowLeft,
  BookOpen,
  Clock,
  Crosshair,
  Hand,
  RotateCcw,
  Target,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { VoiceChatBar } from '../../components/voice/VoiceChatBar';
import { SpeakingAvatarRing } from '../../components/voice/SpeakingAvatarRing';
import { useGameVoiceChat } from '../../hooks/useGameVoiceChat';
import { awardMatchTempleCoins } from '../../services/templeCoinsService';
import {
  TempleOnlineLobbyPanel,
  TempleRulesModal,
  TempleSlowMoBanner,
  TempleVictoryOverlay,
  TempleWalletBadge,
  type AiDifficulty,
} from '../shared/TempleMatchOverlays';
import { templeAudio, triggerTempleHaptic } from '../shared/templeArcadeAudio';
import { useDeadlineCountdown, useTempleGameSocket } from '../shared/useTempleGameSocket';
import {
  POOL_POCKETS,
  POOL_TABLE,
  applyMove,
  createInitialPoolState,
  isGroupCleared,
  isValidCuePlacement,
  pickAiMove,
  simulatePoolPhysics,
} from './engine';
import type { PoolBall, PoolPlayerIndex, PoolShotEvent, PoolShotInput, PoolState } from './types';

interface PoolArenaProps {
  defaultPlayerId: string;
  defaultPlayerName: string;
  initialRoomCode?: string;
  onBackToCinema?: () => void;
}

interface OnlinePoolRoom {
  code: string;
  hostUid: string;
  status: 'waiting' | 'playing' | 'finished';
  seats: Array<{
    seat: number;
    uid: string;
    name: string;
    connected: boolean;
    isBot: boolean;
  }>;
  turnDeadlineMs: number | null;
  state: PoolState | null;
  lastPoolShot: { input: PoolShotInput; event: PoolShotEvent } | null;
}

type MatchMode = 'lobby' | 'ai' | 'pass' | 'online';

const BALL_COLORS: Record<number, string> = {
  0: '#FAF9F5',
  1: '#EAB308',
  2: '#2563EB',
  3: '#DC2626',
  4: '#7C3AED',
  5: '#EA580C',
  6: '#16A34A',
  7: '#7F1D1D',
  8: '#111116',
  9: '#EAB308',
  10: '#2563EB',
  11: '#DC2626',
  12: '#7C3AED',
  13: '#EA580C',
  14: '#16A34A',
  15: '#7F1D1D',
};

function PoolInteractiveTutorial() {
  const [shotFired, setShotFired] = useState(false);
  return (
    <div className="space-y-3">
      <p className="text-xs font-medium text-[#F5C563]">
        {shotFired
          ? 'Clean pocket! Sinking your own ball keeps your turn. Remember: before shooting the 8-Ball, tap a Pocket Badge to call your pocket!'
          : 'Tap "Practice Break / Aim Shot" to see how cue-ball aim, power bar, and spin English sink a target ball cleanly.'}
      </p>
      <svg viewBox="0 0 320 150" className="w-full rounded-2xl border border-[#E6A93C]/35 bg-[#0A3524]">
        <rect x="14" y="14" width="292" height="122" rx="10" fill="#0E4A33" stroke="#C8881E" strokeWidth="6" />
        <circle cx="28" cy="28" r="10" fill="#050507" />
        <circle cx="160" cy="24" r="10" fill="#050507" />
        <circle cx="292" cy="28" r="10" fill="#050507" />
        <circle cx="28" cy="122" r="10" fill="#050507" />
        <circle cx="160" cy="126" r="10" fill="#050507" />
        <circle cx="292" cy="122" r="10" fill="#050507" />
        {!shotFired ? (
          <>
            <line x1="90" y1="75" x2="236" y2="75" stroke="#F5C563" strokeDasharray="4 4" strokeWidth="1.5" />
            <circle cx="90" cy="75" r="8" fill="#FAF9F5" />
            <circle cx="230" cy="75" r="8" fill="#EAB308" />
          </>
        ) : (
          <>
            <circle cx="195" cy="75" r="8" fill="#FAF9F5" />
            <circle cx="292" cy="28" r="7" fill="#EAB308" opacity="0.45" />
          </>
        )}
      </svg>
      <div className="flex justify-center">
        <button
          type="button"
          onClick={() => {
            if (!shotFired) {
              templeAudio.playPoolHit(0.9);
              window.setTimeout(() => templeAudio.playCaptureChime(1), 220);
            }
            setShotFired((v) => !v);
          }}
          className="studio-btn-gold min-h-[40px] rounded-xl px-4 text-xs font-bold cursor-pointer"
        >
          {shotFired ? 'Reset Tutorial Table' : 'Practice Aim Shot'}
        </button>
      </div>
    </div>
  );
}

export function PoolArena({
  defaultPlayerId,
  defaultPlayerName,
  initialRoomCode,
  onBackToCinema,
}: PoolArenaProps) {
  const [mode, setMode] = useState<MatchMode>(initialRoomCode ? 'online' : 'lobby');
  const [difficulty, setDifficulty] = useState<AiDifficulty>('medium');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [rulesOpen, setRulesOpen] = useState(false);

  const [localState, setLocalState] = useState<PoolState>(() => createInitialPoolState());
  const [displayBalls, setDisplayBalls] = useState<PoolBall[]>(() => localState.balls);
  const [isSimulating, setIsSimulating] = useState(false);

  const [aimAngle, setAimAngle] = useState<number>(0);
  const [power, setPower] = useState<number>(0.72);
  const [spinX, setSpinX] = useState<number>(0);
  const [spinY, setSpinY] = useState<number>(0);
  const [calledPocket, setCalledPocket] = useState<number | null>(null);
  const [cuePlacement, setCuePlacement] = useState<{ x: number; y: number } | null>(null);
  const [shotBanner, setShotBanner] = useState<string | null>(null);

  const [slowMoActive, setSlowMoActive] = useState(false);
  const [showVictoryModal, setShowVictoryModal] = useState(false);
  const [coinsAwarded, setCoinsAwarded] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingCueRef = useRef(false);
  const draggingAimRef = useRef(false);
  const animRafRef = useRef<number>(0);
  const prevShotCountRef = useRef<number>(0);
  const rewardedMatchRef = useRef<string>('');
  // Stores pre-shot balls so client animates the deterministic trajectory cleanly
  const preShotBallsRef = useRef<PoolBall[]>(localState.balls);

  const {
    connected,
    searching,
    room,
    errorMsg,
    noticeMsg,
    emit,
    leaveRoom,
  } = useTempleGameSocket<OnlinePoolRoom>({
    namespace: 'pool',
    enabled: mode === 'lobby' || mode === 'online',
    playerId: defaultPlayerId,
    playerName: defaultPlayerName,
    initialRoomCode,
  });

  const turnSecondsLeft = useDeadlineCountdown(room?.turnDeadlineMs ?? null);

  const activeState: PoolState = useMemo(() => {
    if (mode === 'online' && room?.state) return room.state;
    return localState;
  }, [localState, mode, room?.state]);

  const mySeat: PoolPlayerIndex = useMemo(() => {
    if (mode === 'online' && room) {
      const idx = room.seats.findIndex((s) => s.uid === defaultPlayerId);
      return (idx === 1 ? 1 : 0) as PoolPlayerIndex;
    }
    return 0;
  }, [defaultPlayerId, mode, room]);

  const voice = useGameVoiceChat({
    enabled: mode === 'online' && Boolean(room?.code),
    gameType: 'pool',
    roomCode: room?.code,
    playerId: defaultPlayerId,
    displayName: defaultPlayerName,
    mode: '1on1',
    remoteParticipantUids: room?.seats
      .filter((s) => s.uid !== defaultPlayerId)
      .map((s) => s.uid),
    participantDirectory: room?.seats.map((s) => ({
      uid: s.uid,
      displayName: s.name,
    })),
    matchActive: mode === 'online' && room?.status !== 'finished',
  });

  useEffect(() => {
    templeAudio.setMuted(!soundEnabled);
  }, [soundEnabled]);

  useEffect(() => () => window.cancelAnimationFrame(animRafRef.current), []);

  // Trigger deterministic animation replay whenever shotCount increments
  useEffect(() => {
    if (activeState.shotCount === 0) {
      prevShotCountRef.current = 0;
      preShotBallsRef.current = activeState.balls;
      setDisplayBalls(activeState.balls);
      setIsSimulating(false);
      return;
    }

    if (activeState.shotCount === prevShotCountRef.current) return;
    prevShotCountRef.current = activeState.shotCount;

    const shotInput = activeState.lastShotInput;
    const shotEv = activeState.lastShotEvent;
    if (!shotInput) {
      preShotBallsRef.current = activeState.balls;
      setDisplayBalls(activeState.balls);
      return;
    }

    const baseBalls = preShotBallsRef.current.map((b) => ({ ...b }));
    if (shotInput.cuePlacement) {
      const cue = baseBalls.find((b) => b.id === 0);
      if (cue) {
        cue.x = shotInput.cuePlacement.x;
        cue.y = shotInput.cuePlacement.y;
        cue.pocketed = false;
      }
    }

    const sim = simulatePoolPhysics(baseBalls, shotInput, true);
    const frames = sim.frames || [];
    if (frames.length === 0) {
      preShotBallsRef.current = activeState.balls;
      setDisplayBalls(activeState.balls);
      return;
    }

    setIsSimulating(true);
    templeAudio.playPoolHit(shotInput.power);
    triggerTempleHaptic(true, 16);

    let frameIdx = 0;
    let pocketChimePlayed = false;
    // Replay 2 physics frames per animation tick (~60fps crisp smooth playback)
    const step = () => {
      frameIdx = Math.min(frames.length - 1, frameIdx + 2);
      setDisplayBalls(frames[frameIdx].balls.map((b) => ({ ...b, vx: 0, vy: 0 })));

      if (!pocketChimePlayed && frameIdx > frames.length * 0.4 && shotEv?.pocketedBalls.length) {
        pocketChimePlayed = true;
        templeAudio.playCaptureChime(shotEv.pocketedBalls.length);
      }

      if (frameIdx < frames.length - 1) {
        animRafRef.current = window.requestAnimationFrame(step);
      } else {
        preShotBallsRef.current = activeState.balls;
        setDisplayBalls(activeState.balls);
        setIsSimulating(false);
        if (shotEv?.foulReason) {
          setShotBanner(`FOUL: ${shotEv.foulReason} — Opponent gets Ball-in-Hand`);
        } else if (shotEv?.pocketedBalls.length) {
          setShotBanner(
            `Sunk ${shotEv.pocketedBalls.map((p) => (p.id === 0 ? 'Cue' : `#${p.id}`)).join(', ')}`
          );
        } else {
          setShotBanner(null);
        }
      }
    };
    animRafRef.current = window.requestAnimationFrame(step);
  }, [activeState]);

  // Reset cue placement & called pocket whenever turn/state changes
  useEffect(() => {
    setCuePlacement(null);
    setCalledPocket(null);
  }, [activeState.shotCount, activeState.turn]);

  // Victory + Slow-Motion finale
  useEffect(() => {
    if (activeState.status !== 'finished') {
      setShowVictoryModal(false);
      setSlowMoActive(false);
      return;
    }
    const sig = `${mode}-${room?.code || 'local'}-${activeState.shotCount}`;
    if (rewardedMatchRef.current === sig) return;
    rewardedMatchRef.current = sig;

    const isWin = mode === 'pass' ? activeState.winner !== null : activeState.winner === mySeat;
    const res = awardMatchTempleCoins({
      uid: defaultPlayerId,
      gameId: 'pool',
      outcome: isWin ? 'win' : 'loss',
      online: mode === 'online',
      scoreValue: activeState.shotCount,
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
  }, [activeState.shotCount, activeState.status, activeState.winner, defaultPlayerId, mode, mySeat, room?.code]);

  // AI Turn in Offline Mode
  useEffect(() => {
    if (mode !== 'ai' || activeState.status !== 'playing' || activeState.turn !== 1 || isSimulating) {
      return;
    }
    const t = window.setTimeout(() => {
      preShotBallsRef.current = localState.balls;
      const aiShot = pickAiMove(localState, difficulty);
      if (!aiShot) return;
      const res = applyMove(localState, {
        ...aiShot,
        clientMoveId: `pool-ai-${Date.now()}`,
      });
      if (res.ok) setLocalState(res.state);
    }, 850);
    return () => window.clearTimeout(t);
  }, [activeState.status, activeState.turn, difficulty, isSimulating, localState, mode]);

  const activeGroup = activeState.groups[activeState.turn];
  const shootingEight = Boolean(activeGroup && isGroupCleared(activeState.balls, activeGroup));

  const canShoot =
    activeState.status === 'playing' &&
    !isSimulating &&
    (mode === 'pass' ||
      (mode === 'ai' && activeState.turn === 0) ||
      (mode === 'online' && room?.status === 'playing' && activeState.turn === mySeat));

  const renderedBalls = useMemo(() => {
    if (!cuePlacement || !activeState.ballInHand || isSimulating) return displayBalls;
    return displayBalls.map((b) =>
      b.id === 0 ? { ...b, x: cuePlacement.x, y: cuePlacement.y, pocketed: false } : b
    );
  }, [activeState.ballInHand, cuePlacement, displayBalls, isSimulating]);

  // Raycast aiming guide line for active cue ball
  const aimGuide = useMemo(() => {
    const cue = renderedBalls.find((b) => b.id === 0 && !b.pocketed);
    if (!cue || !canShoot) return null;
    const dx = Math.cos(aimAngle);
    const dy = Math.sin(aimAngle);
    const rSum = POOL_TABLE.ballRadius * 2;
    let bestT = 9999;
    let hitBall: PoolBall | null = null;

    for (const ball of renderedBalls) {
      if (ball.id === 0 || ball.pocketed) continue;
      const fx = cue.x - ball.x;
      const fy = cue.y - ball.y;
      const b = 2 * (fx * dx + fy * dy);
      const c = fx * fx + fy * fy - rSum * rSum;
      const disc = b * b - 4 * c;
      if (disc < 0) continue;
      const sqrtDisc = Math.sqrt(disc);
      const t = (-b - sqrtDisc) / 2;
      if (t > 0.5 && t < bestT) {
        bestT = t;
        hitBall = ball;
      }
    }

    // Check cushion intersection if no ball hit earlier
    const minX = POOL_TABLE.ballRadius;
    const maxX = POOL_TABLE.width - POOL_TABLE.ballRadius;
    const minY = POOL_TABLE.ballRadius;
    const maxY = POOL_TABLE.height - POOL_TABLE.ballRadius;
    let wallT = 9999;
    if (dx > 1e-4) wallT = Math.min(wallT, (maxX - cue.x) / dx);
    if (dx < -1e-4) wallT = Math.min(wallT, (minX - cue.x) / dx);
    if (dy > 1e-4) wallT = Math.min(wallT, (maxY - cue.y) / dy);
    if (dy < -1e-4) wallT = Math.min(wallT, (minY - cue.y) / dy);

    const hitDist = hitBall && bestT < wallT ? bestT : wallT;
    const endX = cue.x + dx * hitDist;
    const endY = cue.y + dy * hitDist;

    let objectTip: { x: number; y: number } | null = null;
    if (hitBall && bestT < wallT) {
      const nx = (hitBall.x - endX) / rSum;
      const ny = (hitBall.y - endY) / rSum;
      objectTip = { x: hitBall.x + nx * 62, y: hitBall.y + ny * 62 };
    }

    return {
      start: { x: cue.x, y: cue.y },
      end: { x: endX, y: endY },
      ghostHit: Boolean(hitBall && bestT < wallT),
      objectBall: hitBall ? { x: hitBall.x, y: hitBall.y } : null,
      objectTip,
    };
  }, [aimAngle, canShoot, renderedBalls]);

  // Canvas 60fps Renderer (dpr capped at 1.75 for low-end Android phones)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const pad = 28;
    const totalW = POOL_TABLE.width + pad * 2;
    const totalH = POOL_TABLE.height + pad * 2;
    canvas.width = Math.round(totalW * dpr);
    canvas.height = Math.round(totalH * dpr);

    ctx.save();
    ctx.scale(dpr, dpr);

    // Outer Obsidian & Gold Rail Frame
    ctx.fillStyle = '#18110B';
    ctx.fillRect(0, 0, totalW, totalH);
    ctx.strokeStyle = '#C8881E';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, totalW - 4, totalH - 4);

    // Emerald Temple Felt
    const feltGrad = ctx.createRadialGradient(
      totalW / 2,
      totalH / 2,
      40,
      totalW / 2,
      totalH / 2,
      totalW * 0.65
    );
    feltGrad.addColorStop(0, '#136143');
    feltGrad.addColorStop(1, '#093B28');
    ctx.fillStyle = feltGrad;
    ctx.fillRect(pad, pad, POOL_TABLE.width, POOL_TABLE.height);

    // Baulk Head Line + Foot Spot
    ctx.strokeStyle = 'rgba(245, 197, 99, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pad + POOL_TABLE.width * 0.25, pad);
    ctx.lineTo(pad + POOL_TABLE.width * 0.25, pad + POOL_TABLE.height);
    ctx.stroke();

    // 6 Brushed Gold Pockets (and highlight called pocket)
    POOL_POCKETS.forEach((p, idx) => {
      const px = pad + p.x;
      const py = pad + p.y;
      ctx.beginPath();
      ctx.arc(px, py, p.r + 3, 0, Math.PI * 2);
      ctx.fillStyle = calledPocket === idx ? '#F5C563' : '#784A12';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(px, py, p.r, 0, Math.PI * 2);
      ctx.fillStyle = '#040406';
      ctx.fill();

      if (shootingEight && calledPocket === idx) {
        ctx.strokeStyle = '#34D399';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
    });

    // Aiming Guide Line + Cue Stick
    if (aimGuide) {
      ctx.save();
      ctx.strokeStyle = 'rgba(250, 250, 250, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(pad + aimGuide.start.x, pad + aimGuide.start.y);
      ctx.lineTo(pad + aimGuide.end.x, pad + aimGuide.end.y);
      ctx.stroke();

      if (aimGuide.ghostHit) {
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(
          pad + aimGuide.end.x,
          pad + aimGuide.end.y,
          POOL_TABLE.ballRadius,
          0,
          Math.PI * 2
        );
        ctx.strokeStyle = 'rgba(245, 197, 99, 0.85)';
        ctx.stroke();

        if (aimGuide.objectBall && aimGuide.objectTip) {
          ctx.beginPath();
          ctx.moveTo(pad + aimGuide.objectBall.x, pad + aimGuide.objectBall.y);
          ctx.lineTo(pad + aimGuide.objectTip.x, pad + aimGuide.objectTip.y);
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.9)';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }

      // Draw Cue Stick behind cue ball proportional to power
      const pullOffset = 18 + power * 42;
      const sx = pad + aimGuide.start.x - Math.cos(aimAngle) * pullOffset;
      const sy = pad + aimGuide.start.y - Math.sin(aimAngle) * pullOffset;
      const ex = sx - Math.cos(aimAngle) * 140;
      const ey = sy - Math.sin(aimAngle) * 140;

      ctx.setLineDash([]);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#E6A93C';
      ctx.stroke();
      ctx.restore();
    }

    // Draw Balls
    renderedBalls.forEach((b) => {
      if (b.pocketed) return;
      const bx = pad + b.x;
      const by = pad + b.y;
      const r = POOL_TABLE.ballRadius;

      // Drop Shadow
      ctx.beginPath();
      ctx.arc(bx + 2, by + 3, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fill();

      // Base Sphere
      const isStripe = b.id >= 9 && b.id <= 15;
      ctx.beginPath();
      ctx.arc(bx, by, r, 0, Math.PI * 2);
      ctx.fillStyle = isStripe ? '#FAF7EE' : BALL_COLORS[b.id] || '#FAFAFA';
      ctx.fill();

      if (isStripe) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(bx, by, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = BALL_COLORS[b.id] || '#EAB308';
        ctx.fillRect(bx - r, by - r * 0.48, r * 2, r * 0.96);
        ctx.restore();
      }

      // Specular highlight
      ctx.beginPath();
      ctx.arc(bx - r * 0.32, by - r * 0.32, r * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fill();

      // Number badge on object balls (1..15)
      if (b.id > 0) {
        ctx.beginPath();
        ctx.arc(bx, by, r * 0.48, 0, Math.PI * 2);
        ctx.fillStyle = '#FAFAFA';
        ctx.fill();
        ctx.fillStyle = '#09090D';
        ctx.font = 'bold 8px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(b.id), bx, by + 0.5);
      } else if (activeState.ballInHand && canShoot) {
        ctx.beginPath();
        ctx.arc(bx, by, r + 4, 0, Math.PI * 2);
        ctx.strokeStyle = '#34D399';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    });

    ctx.restore();
  }, [activeState.ballInHand, aimAngle, aimGuide, calledPocket, canShoot, power, renderedBalls, shootingEight]);

  const clientToTableCoords = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const pad = 28;
    const totalW = POOL_TABLE.width + pad * 2;
    const totalH = POOL_TABLE.height + pad * 2;
    const x = ((e.clientX - rect.left) / rect.width) * totalW - pad;
    const y = ((e.clientY - rect.top) / rect.height) * totalH - pad;
    return { x, y };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!canShoot) return;
    templeAudio.unlock();
    const pt = clientToTableCoords(e);
    if (!pt) return;

    // Check if tapping near cue ball while ball-in-hand is active
    const cue = renderedBalls.find((b) => b.id === 0);
    if (
      activeState.ballInHand &&
      cue &&
      Math.hypot(pt.x - cue.x, pt.y - cue.y) < POOL_TABLE.ballRadius * 2.4
    ) {
      draggingCueRef.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // Check if tapping a pocket when shooting 8-ball
    if (shootingEight) {
      const pocketIdx = POOL_POCKETS.findIndex((p) => Math.hypot(pt.x - p.x, pt.y - p.y) < p.r + 16);
      if (pocketIdx >= 0) {
        setCalledPocket(pocketIdx);
        return;
      }
    }

    draggingAimRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (cue) {
      setAimAngle(Math.atan2(pt.y - cue.y, pt.x - cue.x));
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!canShoot) return;
    const pt = clientToTableCoords(e);
    if (!pt) return;

    if (draggingCueRef.current && activeState.ballInHand) {
      const clampedX = Math.min(
        POOL_TABLE.width - POOL_TABLE.ballRadius,
        Math.max(POOL_TABLE.ballRadius, pt.x)
      );
      const clampedY = Math.min(
        POOL_TABLE.height - POOL_TABLE.ballRadius,
        Math.max(POOL_TABLE.ballRadius, pt.y)
      );
      if (isValidCuePlacement(activeState.balls, clampedX, clampedY)) {
        setCuePlacement({ x: clampedX, y: clampedY });
      }
      return;
    }

    if (draggingAimRef.current) {
      const cue = renderedBalls.find((b) => b.id === 0);
      if (cue) {
        setAimAngle(Math.atan2(pt.y - cue.y, pt.x - cue.x));
      }
    }
  };

  const handlePointerUp = () => {
    draggingCueRef.current = false;
    draggingAimRef.current = false;
  };

  const handleStrike = () => {
    if (!canShoot) return;
    if (shootingEight && calledPocket === null) {
      setShotBanner('Call a pocket first before shooting the 8-Ball!');
      return;
    }
    templeAudio.unlock();
    const shot: PoolShotInput = {
      player: activeState.turn,
      angle: aimAngle,
      power,
      spinX,
      spinY,
      calledPocket: shootingEight ? calledPocket : null,
      cuePlacement: activeState.ballInHand ? cuePlacement : null,
      clientMoveId: `pool-${defaultPlayerId}-${Date.now()}`,
    };

    if (mode === 'online') {
      preShotBallsRef.current = activeState.balls;
      emit('game:move', { move: shot });
      return;
    }

    preShotBallsRef.current = localState.balls;
    const res = applyMove(localState, shot);
    if (res.ok) {
      setLocalState(res.state);
    } else {
      setShotBanner(res.error);
    }
  };

  const startLocal = (targetMode: 'ai' | 'pass') => {
    rewardedMatchRef.current = '';
    prevShotCountRef.current = 0;
    const fresh = createInitialPoolState();
    preShotBallsRef.current = fresh.balls;
    setDisplayBalls(fresh.balls);
    setLocalState(fresh);
    setShotBanner(null);
    setMode(targetMode);
  };

  const p0Name =
    mode === 'online' && room
      ? room.seats[0]?.name || 'Player 1'
      : mode === 'pass'
        ? 'Player 1'
        : defaultPlayerName;
  const p1Name =
    mode === 'online' && room
      ? room.seats[1]?.name || 'Waiting...'
      : mode === 'ai'
        ? `Temple Shark (${difficulty})`
        : 'Player 2';

  return (
    <div className="space-y-4">
      <TempleSlowMoBanner
        active={slowMoActive}
        title={`${activeState.winner === 0 ? p0Name : p1Name} Wins the Rack!`}
        subtitle={activeState.endReason || '8-Ball cleanly sunk!'}
      />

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
              Deterministic 2D Physics · 1v1
            </p>
            <h2 className="font-display text-lg font-bold text-[#FAFAFA]">
              Temple 8-Ball Pool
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
        <TempleOnlineLobbyPanel
          gameSlug="pool"
          gameTitle="Temple 8-Ball Pool"
          playerId={defaultPlayerId}
          socketConnected={connected}
          roomCode={room?.code || null}
          searching={searching}
          difficulty={difficulty}
          onChangeDifficulty={setDifficulty}
          onStartAi={() => startLocal('ai')}
          onStartPassAndPlay={() => startLocal('pass')}
          onCreateOnlineRoom={() => {
            setMode('online');
            emit('room:create', { uid: defaultPlayerId, playerName: defaultPlayerName });
          }}
          onJoinOnlineRoom={(code) => {
            setMode('online');
            emit('room:join', { code, uid: defaultPlayerId, playerName: defaultPlayerName });
          }}
          onQuickMatch={() => {
            setMode('online');
            emit('matchmaking:join', { uid: defaultPlayerId, playerName: defaultPlayerName });
          }}
          onCancelQuickMatch={() => emit('matchmaking:cancel')}
          onOpenRules={() => setRulesOpen(true)}
          onlineError={errorMsg}
        />
      ) : (
        <div className="space-y-4">
          {mode === 'online' && room?.code && (
            <VoiceChatBar voice={voice} roomLabel={`8-Ball ${room.code}`} compact />
          )}

          {mode === 'online' && (!room || room.status === 'waiting') && (
            <div className="rounded-2xl border border-[#E6A93C]/40 bg-[#0D0D14] p-5 text-center space-y-2.5">
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#F5C563]">
                {searching ? 'Finding 8-Ball Challenger...' : `Table ${room?.code || '...'} Ready`}
              </p>
              <p className="text-sm text-[#D4D4D8]">
                {searching
                  ? 'Searching matchmaking pool...'
                  : 'Share your 4-letter code so a challenger can join.'}
              </p>
              {errorMsg && <p className="text-xs text-rose-300">{errorMsg}</p>}
              <div>
                <button
                  type="button"
                  onClick={() => {
                    leaveRoom();
                    setMode('lobby');
                  }}
                  className="min-h-[38px] rounded-xl border border-white/15 bg-[#151520] px-4 text-xs font-semibold text-[#D4D4D8] hover:text-white cursor-pointer"
                >
                  Back to Lobby
                </button>
              </div>
            </div>
          )}

          {(mode !== 'online' || room?.state) && (
            <div className="rounded-3xl border border-[#E6A93C]/35 bg-gradient-to-b from-[#15120D] via-[#0A0A0F] to-[#060608] p-3.5 sm:p-5 space-y-3.5">
              {/* Match HUD */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SpeakingAvatarRing
                    speaking={Boolean(
                      mode === 'online' &&
                        room?.seats[0]?.uid &&
                        voice.speakingMap[room.seats[0].uid]
                    )}
                  >
                    <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E6A93C]/60 bg-[#1B160E] font-mono text-xs font-bold text-[#F5C563]">
                      P1
                    </span>
                  </SpeakingAvatarRing>
                  <div className="text-xs">
                    <p className="font-bold text-[#FAFAFA]">{p0Name}</p>
                    <p className="font-mono text-[10px] uppercase text-[#E6A93C]">
                      {activeState.groups[0] || 'Open Table'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 rounded-xl border border-[#E6A93C]/35 bg-[#09090D] px-3 py-1.5 text-xs">
                  <span className="font-bold text-[#FAFAFA]">
                    {isSimulating
                      ? 'Balls in Motion...'
                      : activeState.turn === 0
                        ? `${p0Name}'s Shot`
                        : `${p1Name}'s Shot`}
                  </span>
                  {activeState.ballInHand && (
                    <span className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                      <Hand className="h-3 w-3" />
                      Ball-in-Hand
                    </span>
                  )}
                  {mode === 'online' && activeState.status === 'playing' && (
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#F5C563] tabular-nums">
                      <Clock className="h-3 w-3" />
                      {turnSecondsLeft}s
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <div className="text-right text-xs">
                    <p className="font-bold text-[#FAFAFA]">{p1Name}</p>
                    <p className="font-mono text-[10px] uppercase text-[#E6A93C]">
                      {activeState.groups[1] || 'Open Table'}
                    </p>
                  </div>
                  <SpeakingAvatarRing
                    speaking={Boolean(
                      mode === 'online' &&
                        room?.seats[1]?.uid &&
                        voice.speakingMap[room.seats[1].uid]
                    )}
                  >
                    <span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-[#191924] font-mono text-xs font-bold text-[#D4D4D8]">
                      P2
                    </span>
                  </SpeakingAvatarRing>
                </div>
              </div>

              {(shotBanner || errorMsg || noticeMsg) && (
                <div className="rounded-xl border border-[#E6A93C]/35 bg-[#E6A93C]/10 px-3 py-1.5 text-center text-xs font-medium text-[#F5C563]">
                  {errorMsg || shotBanner || noticeMsg}
                </div>
              )}

              {/* Call Pocket Strip when on 8-Ball */}
              {shootingEight && canShoot && (
                <div className="flex flex-wrap items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-950/25 px-3 py-2 text-xs">
                  <span className="font-bold text-emerald-300 mr-1">
                    <Target className="inline h-3.5 w-3.5 mr-1" />
                    Call 8-Ball Pocket:
                  </span>
                  {POOL_POCKETS.map((p, idx) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setCalledPocket(idx)}
                      className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-bold cursor-pointer ${
                        calledPocket === idx
                          ? 'bg-emerald-400 text-[#050507]'
                          : 'border border-white/15 bg-[#12121A] text-[#D4D4D8]'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              )}

              {/* 60fps Pool Table Canvas */}
              <div className="overflow-hidden rounded-2xl border border-[#E6A93C]/30 bg-[#050507]">
                <canvas
                  ref={canvasRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className="block w-full aspect-[2/1] touch-none cursor-crosshair"
                />
              </div>

              {/* Power Bar, Spin Control & Shoot Button */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center rounded-2xl border border-white/[0.08] bg-[#0B0B11] p-3">
                {/* Cue Spin Control */}
                <div className="sm:col-span-3 flex items-center gap-3">
                  <div className="relative h-14 w-14 shrink-0 rounded-full border-2 border-[#E6A93C]/60 bg-[#FAF7EE] shadow-inner">
                    {[-1, 0, 1].map((sx) =>
                      [-1, 0, 1].map((sy) => {
                        const active = Math.abs(spinX - sx * 0.7) < 0.25 && Math.abs(spinY - sy * 0.7) < 0.25;
                        return (
                          <button
                            key={`${sx}-${sy}`}
                            type="button"
                            aria-label={`Set cue spin ${sx},${sy}`}
                            onClick={() => {
                              setSpinX(sx * 0.7);
                              setSpinY(sy * 0.7);
                            }}
                            style={{
                              left: `${50 + sx * 28}%`,
                              top: `${50 - sy * 28}%`,
                            }}
                            className={`absolute -translate-x-1/2 -translate-y-1/2 h-3.5 w-3.5 rounded-full cursor-pointer ${
                              active ? 'bg-rose-600 ring-2 ring-[#E6A93C]' : 'bg-black/20 hover:bg-black/45'
                            }`}
                          />
                        );
                      })
                    )}
                  </div>
                  <div className="text-[11px] text-[#A1A1AA]">
                    <p className="font-bold text-[#FAFAFA]">Cue Spin</p>
                    <p>Top / Back / Side</p>
                  </div>
                </div>

                {/* Power Pull Slider */}
                <div className="sm:col-span-5 space-y-1">
                  <div className="flex justify-between text-[11px] font-mono">
                    <span className="text-[#A1A1AA]">SHOT POWER</span>
                    <span className="text-[#F5C563] font-bold tabular-nums">
                      {Math.round(power * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.18}
                    max={1}
                    step={0.02}
                    value={power}
                    onChange={(e) => setPower(Number(e.target.value))}
                    aria-label="Shot power"
                    className="w-full accent-[#E6A93C] cursor-pointer"
                  />
                </div>

                {/* Shoot Button */}
                <div className="sm:col-span-4 flex gap-2">
                  <button
                    type="button"
                    disabled={!canShoot}
                    onClick={handleStrike}
                    className="studio-btn-gold min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold cursor-pointer disabled:opacity-45"
                  >
                    <Crosshair className="h-4 w-4" />
                    <span>Shoot ({Math.round(power * 100)}%)</span>
                  </button>
                  {mode !== 'online' && (
                    <button
                      type="button"
                      onClick={() => startLocal(mode === 'pass' ? 'pass' : 'ai')}
                      aria-label="Re-rack table"
                      className="min-h-[46px] min-w-[46px] inline-flex items-center justify-center rounded-xl border border-white/10 bg-[#14141F] text-[#FAFAFA] cursor-pointer"
                    >
                      <RotateCcw className="h-4 w-4" />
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
        title={`${activeState.winner === 0 ? p0Name : p1Name} Wins 8-Ball!`}
        subtitle={activeState.endReason || '8-ball pocketed cleanly in the called pocket.'}
        isWin={mode === 'pass' || activeState.winner === mySeat}
        coinsEarned={coinsAwarded}
        statsSummary={[
          { label: 'Total Shots', value: String(activeState.shotCount) },
          {
            label: 'Sunk Balls',
            value: String(activeState.balls.filter((b) => b.id > 0 && b.pocketed).length),
          },
        ]}
        onPlayAgain={() => {
          setShowVictoryModal(false);
          if (mode === 'online') emit('game:rematch');
          else startLocal(mode === 'pass' ? 'pass' : 'ai');
        }}
        onBackToLobby={() => {
          setShowVictoryModal(false);
          if (mode === 'online') leaveRoom();
          setMode('lobby');
        }}
      />

      <TempleRulesModal
        open={rulesOpen}
        title="Temple 8-Ball Pool"
        subtitle="Deterministic Physics · Call the 8-Ball Pocket"
        onClose={() => setRulesOpen(false)}
        diagram={
          <svg viewBox="0 0 360 90" className="w-full h-22" aria-label="8-Ball Pool controls diagram">
            <rect x="8" y="8" width="344" height="74" rx="12" fill="#0B3323" stroke="#E6A93C" strokeOpacity="0.45" />
            <text x="180" y="34" textAnchor="middle" fill="#F5C563" fontSize="11" fontWeight="bold">
              Drag on Table to Aim · Adjust Power &amp; Spin · Drag Cue Ball on Fouls
            </text>
            <text x="180" y="60" textAnchor="middle" fill="#D4D4D8" fontSize="10">
              Clear Solids (1–7) or Stripes (9–15), then CALL POCKET to sink the 8-Ball!
            </text>
          </svg>
        }
        rules={[
          {
            heading: 'Open Break & Groups',
            text: 'Table stays open after the break. Your first clean non-break pot decides Solids (1–7) vs Stripes (9–15).',
          },
          {
            heading: 'Fouls & Ball-in-Hand',
            text: 'Scratching, missing all balls, hitting the wrong group first, or failing to reach a cushion awards your rival Ball-in-Hand anywhere.',
          },
          {
            heading: 'Call the 8-Ball',
            text: 'Once your group is cleared, select one of the 6 pocket buttons (or tap a pocket) before shooting the 8-Ball.',
          },
          {
            heading: 'Instant Losses',
            text: 'Sinking the 8-Ball early, in the wrong pocket, or while committing a foul loses the rack immediately.',
          },
        ]}
        tutorial={<PoolInteractiveTutorial />}
      />
    </div>
  );
}
