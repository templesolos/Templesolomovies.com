import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Crown,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  Square,
  Trophy,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { GameSettingsModal } from '../../components/GameSettingsModal';
import { VoiceChatBar } from '../../components/voice/VoiceChatBar';
import { SpeakingAvatarRing } from '../../components/voice/SpeakingAvatarRing';
import { useGameVoiceChat } from '../../hooks/useGameVoiceChat';
import {
  createGameRoom,
  extractGameErrorDetails,
  joinGameRoom,
  leaveOrDeleteGameRoom,
  normalizeGameRoomCode,
  type GameRoomDocument,
} from '../../services/gameRoomsService';
import { auth } from '../../lib/firebase';
import {
  fetchGameSettingsFromFirestore,
  getDefaultGameSettings,
  loadLocalGameSettings,
  persistGameSettings,
  saveLocalGameSettings,
  triggerGameVibration,
  type CommonDifficulty,
} from '../../services/gameSettingsService';

interface TempleBlockDropProps {
  defaultPlayerId?: string;
  defaultPlayerName?: string;
}

type GameStatus = 'TITLE_MENU' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';
type PieceKind = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';

interface ActivePiece {
  kind: PieceKind;
  matrix: number[][];
  x: number;
  y: number;
}

interface BestStats {
  bestScore: number;
  bestLines: number;
  bestLevel: number;
  gamesPlayed: number;
}

const COLS = 10;
const ROWS = 20;
const BEST_STATS_KEY = 'tsm_blockdrop_best_v1';
const MUTE_KEY = 'tsm_blockdrop_muted_v1';

const PIECE_COLORS: Record<PieceKind, { fill: string; edge: string; glow: string }> = {
  I: { fill: '#22D3EE', edge: '#67E8F9', glow: 'rgba(34,211,238,0.35)' },
  O: { fill: '#E5A93B', edge: '#FCD34D', glow: 'rgba(229,169,59,0.4)' },
  T: { fill: '#C084FC', edge: '#E9D5FF', glow: 'rgba(192,132,252,0.35)' },
  S: { fill: '#34D399', edge: '#6EE7B7', glow: 'rgba(52,211,153,0.35)' },
  Z: { fill: '#FB7185', edge: '#FDA4AF', glow: 'rgba(251,113,133,0.35)' },
  J: { fill: '#60A5FA', edge: '#93C5FD', glow: 'rgba(96,165,250,0.35)' },
  L: { fill: '#FB923C', edge: '#FDBA74', glow: 'rgba(251,146,60,0.35)' },
};

const BASE_SHAPES: Record<PieceKind, number[][]> = {
  I: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
  O: [
    [1, 1],
    [1, 1],
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0],
    [0, 0, 0],
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1],
    [0, 0, 0],
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 0],
  ],
};

function createEmptyBoard(): (PieceKind | null)[][] {
  return Array.from({ length: ROWS }, () => Array<PieceKind | null>(COLS).fill(null));
}

function cloneMatrix(matrix: number[][]): number[][] {
  return matrix.map((row) => [...row]);
}

function rotateMatrixCW(matrix: number[][]): number[][] {
  const n = matrix.length;
  const rotated = Array.from({ length: n }, () => Array<number>(n).fill(0));
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      rotated[c][n - 1 - r] = matrix[r][c];
    }
  }
  return rotated;
}

function createShuffledBag(): PieceKind[] {
  const bag: PieceKind[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];
  for (let i = bag.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = bag[i];
    bag[i] = bag[j];
    bag[j] = tmp;
  }
  return bag;
}

function spawnPiece(kind: PieceKind): ActivePiece {
  const matrix = cloneMatrix(BASE_SHAPES[kind]);
  const x = Math.floor((COLS - matrix[0].length) / 2);
  const y = kind === 'I' ? -1 : 0;
  return { kind, matrix, x, y };
}

function loadBestStats(): BestStats {
  try {
    const raw = window.localStorage.getItem(BEST_STATS_KEY);
    if (!raw) return { bestScore: 0, bestLines: 0, bestLevel: 1, gamesPlayed: 0 };
    const parsed = JSON.parse(raw) as Partial<BestStats>;
    return {
      bestScore: typeof parsed.bestScore === 'number' ? parsed.bestScore : 0,
      bestLines: typeof parsed.bestLines === 'number' ? parsed.bestLines : 0,
      bestLevel: typeof parsed.bestLevel === 'number' ? Math.max(1, parsed.bestLevel) : 1,
      gamesPlayed: typeof parsed.gamesPlayed === 'number' ? parsed.gamesPlayed : 0,
    };
  } catch {
    return { bestScore: 0, bestLines: 0, bestLevel: 1, gamesPlayed: 0 };
  }
}

function loadMutedFlag(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function MiniPiecePreview({ kind, label }: { kind: PieceKind | null; label?: string }) {
  const shape = kind ? BASE_SHAPES[kind] : null;
  const palette = kind ? PIECE_COLORS[kind] : null;

  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-[#27272A] bg-[#09090B] p-2.5 min-h-[68px]">
      {label && (
        <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] mb-1.5">
          {label}
        </span>
      )}
      {shape && palette ? (
        <div
          className="grid gap-[2px]"
          style={{ gridTemplateColumns: `repeat(${shape[0].length}, 12px)` }}
        >
          {shape.flatMap((row, rIdx) =>
            row.map((cell, cIdx) => (
              <span
                key={`${rIdx}-${cIdx}`}
                className="h-3 w-3 rounded-[2px]"
                style={
                  cell
                    ? {
                        backgroundColor: palette.fill,
                        boxShadow: `inset 0 1px 0 ${palette.edge}`,
                      }
                    : { backgroundColor: 'transparent' }
                }
              />
            ))
          )}
        </div>
      ) : (
        <span className="font-mono text-[11px] text-[#3F3F46]">Empty</span>
      )}
    </div>
  );
}

export function TempleBlockDrop({
  defaultPlayerId,
  defaultPlayerName,
}: TempleBlockDropProps = {}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const initialLocalSettings = loadLocalGameSettings(auth.currentUser?.uid, 'blocks');
  const initialMuted = !initialLocalSettings.soundEnabled;
  const mutedRef = useRef<boolean>(initialMuted);
  const vibrationRef = useRef<boolean>(initialLocalSettings.vibrationEnabled);
  const touchStartRef = useRef<{ x: number; y: number; t: number } | null>(null);

  const [signedInUid, setSignedInUid] = useState<string | null>(() => auth.currentUser?.uid ?? null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [vibrationEnabled, setVibrationEnabled] = useState<boolean>(initialLocalSettings.vibrationEnabled);
  const [settingsDifficulty, setSettingsDifficulty] = useState<CommonDifficulty>(
    initialLocalSettings.difficulty
  );

  // Optional 2–4 player Voice Squad Lounge for Block Drop (backed by Firestore gameRooms)
  const [squadPanelOpen, setSquadPanelOpen] = useState(false);
  const [squadCodeInput, setSquadCodeInput] = useState('');
  const [activeSquadRoomDoc, setActiveSquadRoomDoc] = useState<GameRoomDocument | null>(null);
  const [squadBusy, setSquadBusy] = useState(false);
  const [squadError, setSquadError] = useState<string | null>(null);
  const activeSquadRoomCode = activeSquadRoomDoc?.roomCode ?? null;

  const voicePlayerUid = signedInUid || defaultPlayerId || 'blocks-player';
  const voiceRemoteUids = (activeSquadRoomDoc?.participants || [])
    .map((p) => p.userId)
    .filter((uid) => Boolean(uid) && uid !== voicePlayerUid);

  const voice = useGameVoiceChat({
    enabled: Boolean(activeSquadRoomCode),
    gameType: 'blocks',
    roomCode: activeSquadRoomCode,
    playerId: voicePlayerUid,
    displayName: defaultPlayerName || 'Player',
    mode: 'group',
    remoteParticipantUids: voiceRemoteUids,
    participantDirectory: (activeSquadRoomDoc?.participants || []).map((p) => ({
      uid: p.userId,
      displayName: p.username,
    })),
    matchActive: Boolean(activeSquadRoomCode),
  });

  const [status, setStatus] = useState<GameStatus>('TITLE_MENU');
  const statusRef = useRef<GameStatus>('TITLE_MENU');
  statusRef.current = status;

  const [muted, setMuted] = useState<boolean>(mutedRef.current);
  const [score, setScore] = useState(0);
  const [lines, setLines] = useState(0);
  const [level, setLevel] = useState(1);
  const [combo, setCombo] = useState(0);
  const [callout, setCallout] = useState<string | null>(null);
  const [holdKind, setHoldKind] = useState<PieceKind | null>(null);
  const [nextQueue, setNextQueue] = useState<PieceKind[]>(['T', 'I', 'O']);
  const [bestStats, setBestStats] = useState<BestStats>(() => loadBestStats());

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setSignedInUid(fbUser?.uid ?? null);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const local = loadLocalGameSettings(signedInUid, 'blocks');
    mutedRef.current = !local.soundEnabled;
    setMuted(!local.soundEnabled);
    vibrationRef.current = local.vibrationEnabled;
    setVibrationEnabled(local.vibrationEnabled);
    setSettingsDifficulty(local.difficulty);

    if (!signedInUid) return;
    let cancelled = false;
    void fetchGameSettingsFromFirestore(signedInUid, 'blocks').then((remote) => {
      if (cancelled || !remote) return;
      if (remote.updatedAtMs >= local.updatedAtMs) {
        saveLocalGameSettings(signedInUid, remote);
        mutedRef.current = !remote.soundEnabled;
        setMuted(!remote.soundEnabled);
        vibrationRef.current = remote.vibrationEnabled;
        setVibrationEnabled(remote.vibrationEnabled);
        setSettingsDifficulty(remote.difficulty);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [signedInUid]);

  const boardRef = useRef<(PieceKind | null)[][]>(createEmptyBoard());
  const activeRef = useRef<ActivePiece | null>(null);
  const bagRef = useRef<PieceKind[]>([]);
  const queueRef = useRef<PieceKind[]>([]);
  const holdRef = useRef<PieceKind | null>(null);
  const holdUsedRef = useRef<boolean>(false);
  const scoreRef = useRef(0);
  const linesRef = useRef(0);
  const levelRef = useRef(1);
  const comboRef = useRef(0);
  const b2bRef = useRef(false);
  const flashRowsRef = useRef<number[]>([]);
  const flashUntilRef = useRef<number>(0);
  const lastDropTimeRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);
  const calloutTimerRef = useRef<number | null>(null);

  const playTone = useCallback(
    (freq: number, duration = 0.06, type: OscillatorType = 'triangle', gainVal = 0.08) => {
      if (mutedRef.current || typeof window === 'undefined') return;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!audioCtxRef.current) {
          audioCtxRef.current = new AudioCtx();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, ctx.currentTime);
        gain.gain.setValueAtTime(gainVal, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + duration);
      } catch {
        // Ignore audio blocks
      }
    },
    []
  );

  const playLineClearSound = useCallback(
    (cleared: number) => {
      if (cleared >= 4) {
        playTone(523.25, 0.09, 'sine', 0.11);
        window.setTimeout(() => playTone(659.25, 0.09, 'sine', 0.11), 60);
        window.setTimeout(() => playTone(783.99, 0.11, 'sine', 0.11), 120);
        window.setTimeout(() => playTone(1046.5, 0.18, 'triangle', 0.12), 180);
      } else {
        playTone(440 + cleared * 80, 0.1, 'triangle', 0.09);
      }
    },
    [playTone]
  );

  const showCallout = useCallback((msg: string) => {
    setCallout(msg);
    if (calloutTimerRef.current) {
      window.clearTimeout(calloutTimerRef.current);
    }
    calloutTimerRef.current = window.setTimeout(() => {
      setCallout(null);
    }, 1250);
  }, []);

  const persistFinalBest = useCallback((finalScore: number, finalLines: number, finalLevel: number) => {
    setBestStats((prev) => {
      const next: BestStats = {
        bestScore: Math.max(prev.bestScore, finalScore),
        bestLines: Math.max(prev.bestLines, finalLines),
        bestLevel: Math.max(prev.bestLevel, finalLevel),
        gamesPlayed: prev.gamesPlayed + 1,
      };
      try {
        window.localStorage.setItem(BEST_STATS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  }, []);

  const collides = useCallback(
    (matrix: number[][], offsetX: number, offsetY: number, board = boardRef.current): boolean => {
      for (let r = 0; r < matrix.length; r += 1) {
        for (let c = 0; c < matrix[r].length; c += 1) {
          if (!matrix[r][c]) continue;
          const bx = offsetX + c;
          const by = offsetY + r;
          if (bx < 0 || bx >= COLS || by >= ROWS) return true;
          if (by >= 0 && board[by][bx] !== null) return true;
        }
      }
      return false;
    },
    []
  );

  const refillQueue = useCallback(() => {
    while (queueRef.current.length < 5) {
      if (bagRef.current.length === 0) {
        bagRef.current = createShuffledBag();
      }
      const next = bagRef.current.shift();
      if (next) queueRef.current.push(next);
    }
  }, []);

  const pullNextPiece = useCallback((): PieceKind => {
    refillQueue();
    const next = queueRef.current.shift() || 'T';
    refillQueue();
    setNextQueue(queueRef.current.slice(0, 3));
    return next;
  }, [refillQueue]);

  const drawBoard = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const displayW = canvas.clientWidth || 300;
    const displayH = canvas.clientHeight || 600;
    if (canvas.width !== Math.round(displayW * dpr) || canvas.height !== Math.round(displayH * dpr)) {
      canvas.width = Math.round(displayW * dpr);
      canvas.height = Math.round(displayH * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    const cellW = displayW / COLS;
    const cellH = displayH / ROWS;

    // Dark obsidian stage background
    ctx.fillStyle = '#070709';
    ctx.fillRect(0, 0, displayW, displayH);

    // Subtle board grid lines
    ctx.strokeStyle = 'rgba(63, 63, 70, 0.25)';
    ctx.lineWidth = 1;
    for (let c = 1; c < COLS; c += 1) {
      const x = Math.floor(c * cellW) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, displayH);
      ctx.stroke();
    }
    for (let r = 1; r < ROWS; r += 1) {
      const y = Math.floor(r * cellH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(displayW, y);
      ctx.stroke();
    }

    const drawCell = (gx: number, gy: number, kind: PieceKind, alpha = 1) => {
      if (gy < 0 || gy >= ROWS || gx < 0 || gx >= COLS) return;
      const palette = PIECE_COLORS[kind];
      const px = gx * cellW + 1;
      const py = gy * cellH + 1;
      const w = Math.max(4, cellW - 2);
      const h = Math.max(4, cellH - 2);

      ctx.globalAlpha = alpha;
      ctx.fillStyle = palette.fill;
      ctx.beginPath();
      ctx.roundRect(px, py, w, h, 4);
      ctx.fill();

      // Crystal top & left bevel highlight
      ctx.fillStyle = palette.edge;
      ctx.fillRect(px + 2, py + 1.5, Math.max(2, w - 4), 2.5);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(px + 2, py + 4, Math.max(2, w * 0.45), 1.5);

      // Subtle inner shadow at bottom
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.fillRect(px + 1, py + h - 3, Math.max(2, w - 2), 2.5);
      ctx.globalAlpha = 1;
    };

    const board = boardRef.current;
    const now = performance.now();
    const isFlashing = flashRowsRef.current.length > 0 && now < flashUntilRef.current;

    for (let r = 0; r < ROWS; r += 1) {
      const rowFlash = isFlashing && flashRowsRef.current.includes(r);
      for (let c = 0; c < COLS; c += 1) {
        const cell = board[r][c];
        if (cell) {
          if (rowFlash) {
            ctx.fillStyle = '#FEF3C7';
            ctx.fillRect(c * cellW + 1, r * cellH + 1, cellW - 2, cellH - 2);
          } else {
            drawCell(c, r, cell, 1);
          }
        }
      }
    }

    const piece = activeRef.current;
    if (piece && statusRef.current !== 'GAME_OVER') {
      // Compute ghost piece landing Y
      let ghostY = piece.y;
      while (!collides(piece.matrix, piece.x, ghostY + 1, board)) {
        ghostY += 1;
      }

      const palette = PIECE_COLORS[piece.kind];
      // Draw ghost silhouette
      if (ghostY !== piece.y) {
        for (let r = 0; r < piece.matrix.length; r += 1) {
          for (let c = 0; c < piece.matrix[r].length; c += 1) {
            if (!piece.matrix[r][c]) continue;
            const gx = piece.x + c;
            const gy = ghostY + r;
            if (gy < 0 || gy >= ROWS) continue;
            ctx.strokeStyle = palette.edge;
            ctx.globalAlpha = 0.35;
            ctx.lineWidth = 1.5;
            ctx.strokeRect(gx * cellW + 2, gy * cellH + 2, cellW - 4, cellH - 4);
            ctx.globalAlpha = 0.1;
            ctx.fillStyle = palette.fill;
            ctx.fillRect(gx * cellW + 2, gy * cellH + 2, cellW - 4, cellH - 4);
            ctx.globalAlpha = 1;
          }
        }
      }

      // Draw active piece
      for (let r = 0; r < piece.matrix.length; r += 1) {
        for (let c = 0; c < piece.matrix[r].length; c += 1) {
          if (!piece.matrix[r][c]) continue;
          drawCell(piece.x + c, piece.y + r, piece.kind, 1);
        }
      }
    }

    ctx.restore();
  }, [collides]);

  const lockActivePiece = useCallback(() => {
    const piece = activeRef.current;
    if (!piece) return;

    const board = boardRef.current;
    let toppedOut = false;

    for (let r = 0; r < piece.matrix.length; r += 1) {
      for (let c = 0; c < piece.matrix[r].length; c += 1) {
        if (!piece.matrix[r][c]) continue;
        const bx = piece.x + c;
        const by = piece.y + r;
        if (by < 0) {
          toppedOut = true;
          continue;
        }
        if (by < ROWS && bx >= 0 && bx < COLS) {
          board[by][bx] = piece.kind;
        }
      }
    }

    if (toppedOut) {
      activeRef.current = null;
      statusRef.current = 'GAME_OVER';
      setStatus('GAME_OVER');
      playTone(170, 0.3, 'sawtooth', 0.12);
      triggerGameVibration(vibrationRef.current, [60, 40, 90]);
      persistFinalBest(scoreRef.current, linesRef.current, levelRef.current);
      drawBoard();
      return;
    }

    // Identify full rows
    const fullRows: number[] = [];
    for (let r = 0; r < ROWS; r += 1) {
      if (board[r].every((cell) => cell !== null)) {
        fullRows.push(r);
      }
    }

    if (fullRows.length > 0) {
      flashRowsRef.current = fullRows;
      flashUntilRef.current = performance.now() + 110;

      const clearedCount = fullRows.length;
      const remaining = board.filter((_, idx) => !fullRows.includes(idx));
      while (remaining.length < ROWS) {
        remaining.unshift(Array<PieceKind | null>(COLS).fill(null));
      }
      boardRef.current = remaining;

      const basePoints = [0, 100, 300, 500, 800][clearedCount] || 800;
      const isQuad = clearedCount >= 4;
      const b2bMultiplier = isQuad && b2bRef.current ? 1.5 : 1;
      b2bRef.current = isQuad;

      comboRef.current += 1;
      const comboBonus = comboRef.current > 1 ? (comboRef.current - 1) * 50 * levelRef.current : 0;
      const gained = Math.round(basePoints * b2bMultiplier * levelRef.current + comboBonus);

      scoreRef.current += gained;
      linesRef.current += clearedCount;
      const nextLevel = Math.floor(linesRef.current / 10) + 1;
      const leveledUp = nextLevel > levelRef.current;
      levelRef.current = nextLevel;

      setScore(scoreRef.current);
      setLines(linesRef.current);
      setLevel(nextLevel);
      setCombo(comboRef.current);

      if (isQuad) {
        showCallout(b2bMultiplier > 1 ? `B2B TEMPLE QUAD +${gained}` : `TEMPLE QUAD +${gained}`);
      } else if (clearedCount >= 2 || comboRef.current > 1) {
        showCallout(
          comboRef.current > 1
            ? `${clearedCount} LINES · ${comboRef.current}× COMBO`
            : `${clearedCount} LINES +${gained}`
        );
      } else if (leveledUp) {
        showCallout(`LEVEL ${nextLevel}!`);
      }
      playLineClearSound(clearedCount);
      triggerGameVibration(
        vibrationRef.current,
        clearedCount >= 4 ? [30, 20, 40] : [20]
      );
    } else {
      comboRef.current = 0;
      setCombo(0);
      playTone(135, 0.05, 'square', 0.05);
    }

    holdUsedRef.current = false;
    const nextKind = pullNextPiece();
    const spawned = spawnPiece(nextKind);
    if (collides(spawned.matrix, spawned.x, Math.max(0, spawned.y), boardRef.current)) {
      activeRef.current = null;
      statusRef.current = 'GAME_OVER';
      setStatus('GAME_OVER');
      playTone(170, 0.3, 'sawtooth', 0.12);
      triggerGameVibration(vibrationRef.current, [60, 40, 90]);
      persistFinalBest(scoreRef.current, linesRef.current, levelRef.current);
      drawBoard();
      return;
    }

    activeRef.current = spawned;
    lastDropTimeRef.current = performance.now();
    drawBoard();
  }, [
    collides,
    drawBoard,
    persistFinalBest,
    playLineClearSound,
    playTone,
    pullNextPiece,
    showCallout,
  ]);

  const startNewGame = useCallback(() => {
    boardRef.current = createEmptyBoard();
    bagRef.current = createShuffledBag();
    queueRef.current = [];
    holdRef.current = null;
    holdUsedRef.current = false;
    scoreRef.current = 0;
    linesRef.current = 0;
    levelRef.current = 1;
    comboRef.current = 0;
    b2bRef.current = false;
    flashRowsRef.current = [];

    setHoldKind(null);
    setScore(0);
    setLines(0);
    setLevel(1);
    setCombo(0);
    setCallout(null);

    const firstKind = pullNextPiece();
    activeRef.current = spawnPiece(firstKind);
    lastDropTimeRef.current = performance.now();
    statusRef.current = 'PLAYING';
    setStatus('PLAYING');
    playTone(520, 0.08, 'triangle', 0.09);
    triggerGameVibration(vibrationRef.current, 15);
    drawBoard();
  }, [drawBoard, playTone, pullNextPiece]);

  const moveHorizontal = useCallback(
    (dir: -1 | 1) => {
      if (statusRef.current !== 'PLAYING' || !activeRef.current) return;
      const piece = activeRef.current;
      if (!collides(piece.matrix, piece.x + dir, piece.y)) {
        piece.x += dir;
        playTone(260, 0.025, 'sine', 0.035);
        drawBoard();
      }
    },
    [collides, drawBoard, playTone]
  );

  const softDrop = useCallback(() => {
    if (statusRef.current !== 'PLAYING' || !activeRef.current) return;
    const piece = activeRef.current;
    if (!collides(piece.matrix, piece.x, piece.y + 1)) {
      piece.y += 1;
      scoreRef.current += 1;
      setScore(scoreRef.current);
      lastDropTimeRef.current = performance.now();
      drawBoard();
    } else {
      lockActivePiece();
    }
  }, [collides, drawBoard, lockActivePiece]);

  const hardDrop = useCallback(() => {
    if (statusRef.current !== 'PLAYING' || !activeRef.current) return;
    const piece = activeRef.current;
    let dropDistance = 0;
    while (!collides(piece.matrix, piece.x, piece.y + 1)) {
      piece.y += 1;
      dropDistance += 1;
    }
    if (dropDistance > 0) {
      scoreRef.current += dropDistance * 2;
      setScore(scoreRef.current);
    }
    playTone(190, 0.06, 'triangle', 0.08);
    triggerGameVibration(vibrationRef.current, 15);
    lockActivePiece();
  }, [collides, lockActivePiece, playTone]);

  const rotatePiece = useCallback(() => {
    if (statusRef.current !== 'PLAYING' || !activeRef.current) return;
    const piece = activeRef.current;
    if (piece.kind === 'O') return;
    const rotated = rotateMatrixCW(piece.matrix);
    const kicks = [
      [0, 0],
      [-1, 0],
      [1, 0],
      [0, -1],
      [-2, 0],
      [2, 0],
    ];
    for (const [kx, ky] of kicks) {
      if (!collides(rotated, piece.x + kx, piece.y + ky)) {
        piece.matrix = rotated;
        piece.x += kx;
        piece.y += ky;
        playTone(360, 0.035, 'triangle', 0.045);
        drawBoard();
        return;
      }
    }
  }, [collides, drawBoard, playTone]);

  const triggerHold = useCallback(() => {
    if (statusRef.current !== 'PLAYING' || !activeRef.current || holdUsedRef.current) return;
    const currentKind = activeRef.current.kind;
    holdUsedRef.current = true;
    const prevHold = holdRef.current;
    holdRef.current = currentKind;
    setHoldKind(currentKind);

    const nextKind = prevHold || pullNextPiece();
    activeRef.current = spawnPiece(nextKind);
    lastDropTimeRef.current = performance.now();
    playTone(420, 0.05, 'sine', 0.06);
    drawBoard();
  }, [drawBoard, playTone, pullNextPiece]);

  const togglePause = useCallback(() => {
    if (statusRef.current === 'PLAYING') {
      statusRef.current = 'PAUSED';
      setStatus('PAUSED');
    } else if (statusRef.current === 'PAUSED') {
      lastDropTimeRef.current = performance.now();
      statusRef.current = 'PLAYING';
      setStatus('PLAYING');
    }
  }, []);

  const applySettingsUpdate = useCallback(
    (patch: {
      soundEnabled?: boolean;
      vibrationEnabled?: boolean;
      difficulty?: CommonDifficulty;
    }) => {
      const nextSound = patch.soundEnabled ?? !mutedRef.current;
      const nextVib = patch.vibrationEnabled ?? vibrationRef.current;
      const nextDiff = patch.difficulty ?? settingsDifficulty;

      mutedRef.current = !nextSound;
      setMuted(!nextSound);
      vibrationRef.current = nextVib;
      setVibrationEnabled(nextVib);
      setSettingsDifficulty(nextDiff);

      try {
        window.localStorage.setItem(MUTE_KEY, !nextSound ? '1' : '0');
      } catch {
        // Ignore
      }

      void persistGameSettings(signedInUid, {
        gameId: 'blocks',
        soundEnabled: nextSound,
        vibrationEnabled: nextVib,
        difficulty: nextDiff,
        updatedAtMs: Date.now(),
      });
    },
    [settingsDifficulty, signedInUid]
  );

  const handleResetSettings = useCallback(() => {
    const def = getDefaultGameSettings('blocks');
    applySettingsUpdate({
      soundEnabled: def.soundEnabled,
      vibrationEnabled: def.vibrationEnabled,
      difficulty: def.difficulty,
    });
  }, [applySettingsUpdate]);

  const toggleMute = useCallback(() => {
    applySettingsUpdate({ soundEnabled: mutedRef.current });
  }, [applySettingsUpdate]);

  // Main game loop (RAF)
  useEffect(() => {
    const tick = (now: number) => {
      if (statusRef.current === 'PLAYING' && activeRef.current) {
        const dropIntervalMs = Math.max(75, 800 - (levelRef.current - 1) * 65);
        if (now - lastDropTimeRef.current >= dropIntervalMs) {
          lastDropTimeRef.current = now;
          const piece = activeRef.current;
          if (!collides(piece.matrix, piece.x, piece.y + 1)) {
            piece.y += 1;
          } else {
            lockActivePiece();
          }
        }
      }
      drawBoard();
      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    rafIdRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, [collides, drawBoard, lockActivePiece]);

  // Clean up timers & WebAudio context on unmount
  useEffect(() => {
    return () => {
      if (calloutTimerRef.current) {
        window.clearTimeout(calloutTimerRef.current);
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  // Keyboard bindings
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
        if (statusRef.current === 'PLAYING' || statusRef.current === 'PAUSED') {
          e.preventDefault();
          togglePause();
        }
        return;
      }

      if (statusRef.current !== 'PLAYING') return;

      switch (e.key) {
        case 'ArrowLeft':
        case 'a':
        case 'A':
          e.preventDefault();
          moveHorizontal(-1);
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          e.preventDefault();
          moveHorizontal(1);
          break;
        case 'ArrowDown':
        case 's':
        case 'S':
          e.preventDefault();
          softDrop();
          break;
        case 'ArrowUp':
        case 'w':
        case 'W':
        case 'x':
        case 'X':
          e.preventDefault();
          rotatePiece();
          break;
        case ' ':
          e.preventDefault();
          hardDrop();
          break;
        case 'c':
        case 'C':
        case 'Shift':
          e.preventDefault();
          triggerHold();
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hardDrop, moveHorizontal, rotatePiece, softDrop, togglePause, triggerHold]);

  return (
    <div className="studio-card studio-stage-aura rounded-2xl p-4 sm:p-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5 mb-4">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-[#FAFAFA] flex items-center gap-2">
            <Crown className="h-5 w-5 text-[#F5C563]" aria-hidden="true" />
            <span>Temple Block Drop</span>
          </h2>
          <p className="text-xs text-[#A1A1AA]">
            Fast falling-block puzzle with ghost piece, Hold slot, combos &amp; level speedups
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute puzzle audio' : 'Mute puzzle audio'}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] cursor-pointer"
          >
            {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4 text-[#E6A93C]" />}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open Block Drop settings"
            title="Game Settings"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#F5C563] cursor-pointer"
          >
            <Settings className="h-4 w-4" />
          </button>

          {(status === 'PLAYING' || status === 'PAUSED') && (
            <button
              type="button"
              onClick={togglePause}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#121218] px-3.5 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer"
            >
              {status === 'PAUSED' ? (
                <>
                  <Play className="h-4 w-4 text-[#F5C563]" aria-hidden="true" />
                  <span>Resume</span>
                </>
              ) : (
                <>
                  <Pause className="h-4 w-4 text-[#F5C563]" aria-hidden="true" />
                  <span>Pause</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setSquadPanelOpen((v) => !v)}
            className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
              activeSquadRoomCode || squadPanelOpen
                ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#F5C563]'
                : 'border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C]'
            }`}
          >
            <Users className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
            <span className="hidden sm:inline">
              {activeSquadRoomCode ? `Voice: ${activeSquadRoomCode}` : 'Voice Squad'}
            </span>
          </button>

          <button
            type="button"
            onClick={startNewGame}
            className="studio-btn-gold min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>{status === 'TITLE_MENU' ? 'Start Game' : 'Restart'}</span>
          </button>
        </div>
      </div>

      {/* Block Drop Voice Squad Room Panel */}
      {(squadPanelOpen || activeSquadRoomCode) && (
        <div className="mb-4 space-y-2.5">
          {!activeSquadRoomCode ? (
            <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#0B0B12] p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={squadBusy}
                    onClick={async () => {
                      setSquadError(null);
                      setSquadBusy(true);
                      try {
                        const created = await createGameRoom({
                          gameId: 'blocks',
                          hostName: defaultPlayerName || 'Player',
                        });
                        setActiveSquadRoomDoc(created);
                        setSquadPanelOpen(false);
                      } catch (err) {
                        setSquadError(extractGameErrorDetails(err).message);
                      } finally {
                        setSquadBusy(false);
                      }
                    }}
                    className="min-h-[40px] rounded-xl bg-[#E6A93C] px-3.5 text-xs font-bold text-[#050507] hover:bg-[#F5C563] disabled:opacity-50 cursor-pointer"
                  >
                    {squadBusy ? 'Creating...' : 'Create Voice Room'}
                  </button>
                  <span className="text-[11px] text-[#A1A1AA] hidden sm:inline">
                    Talk with up to 4 logged-in friends while dropping blocks
                  </span>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const clean = normalizeGameRoomCode(squadCodeInput);
                    if (clean.length < 4) return;
                    setSquadError(null);
                    setSquadBusy(true);
                    try {
                      const joined = await joinGameRoom({
                        roomCode: clean,
                        expectedGameId: 'blocks',
                        playerName: defaultPlayerName || 'Player',
                        maxPlayers: 4,
                      });
                      setActiveSquadRoomDoc(joined);
                      setSquadPanelOpen(false);
                    } catch (err) {
                      setSquadError(extractGameErrorDetails(err).message);
                    } finally {
                      setSquadBusy(false);
                    }
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    maxLength={16}
                    value={squadCodeInput}
                    onChange={(e) => setSquadCodeInput(e.target.value.toUpperCase())}
                    placeholder="Room code..."
                    className="w-28 min-h-[40px] rounded-xl border border-white/[0.12] bg-[#050507] px-2.5 font-mono text-xs uppercase tracking-wider text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={squadBusy || normalizeGameRoomCode(squadCodeInput).length < 4}
                    className="min-h-[40px] rounded-xl border border-white/[0.12] bg-[#14141F] px-3 text-xs font-bold text-[#FAFAFA] hover:border-[#E6A93C] disabled:opacity-45 cursor-pointer"
                  >
                    Join
                  </button>
                </form>
              </div>
              {squadError && (
                <p className="text-[11px] font-medium text-rose-300">{squadError}</p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {voice.snapshot.participants.map((p) => (
                    <span
                      key={p.uid}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0B0B12] px-2 py-1 text-[11px] font-semibold text-[#FAFAFA]"
                    >
                      <SpeakingAvatarRing
                        speaking={p.isSpeakingNow}
                        muted={p.muted}
                        locallyMuted={p.locallyMuted}
                        size="xs"
                      >
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#181824] font-mono text-[9px] font-bold text-[#F5C563]">
                          {p.displayName.slice(0, 2).toUpperCase()}
                        </span>
                      </SpeakingAvatarRing>
                      <span>{p.displayName}</span>
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const codeToLeave = activeSquadRoomCode;
                    setActiveSquadRoomDoc(null);
                    setSquadCodeInput('');
                    if (codeToLeave) void leaveOrDeleteGameRoom(codeToLeave).catch(() => {});
                  }}
                  className="min-h-[36px] rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                >
                  Leave Voice ({activeSquadRoomCode})
                </button>
              </div>
              <VoiceChatBar
                voice={voice}
                compact
                roomLabel={`Block Squad ${activeSquadRoomCode}`}
              />
            </div>
          )}
        </div>
      )}

      {/* Active Settings Strip during match */}
      {status !== 'TITLE_MENU' && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#A1A1AA]">
          <span className="rounded-lg border border-white/[0.08] bg-[#0B0B10] px-2.5 py-1">
            Sound: <strong className="text-[#FAFAFA]">{muted ? 'Off' : 'On'}</strong>
          </span>
          <span className="rounded-lg border border-white/[0.08] bg-[#0B0B10] px-2.5 py-1">
            Vibration: <strong className="text-[#FAFAFA]">{vibrationEnabled ? 'On' : 'Off'}</strong>
          </span>
          <span className="rounded-lg border border-white/[0.08] bg-[#0B0B10] px-2.5 py-1">
            Level: <strong className="text-[#F5C563]">{level}</strong>
          </span>
        </div>
      )}

      {/* Main Arena Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[160px_minmax(0,320px)_1fr] gap-4 items-start justify-center">
        {/* Left: Hold + Live Score Telemetry (Desktop) */}
        <div className="grid grid-cols-3 lg:grid-cols-1 gap-2.5">
          <MiniPiecePreview kind={holdKind} label="Hold (C)" />

          <div className="studio-card rounded-xl p-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">Score</p>
            <p className="font-mono text-lg sm:text-xl font-bold tabular-nums text-[#F5C563]">
              {score.toLocaleString()}
            </p>
            {combo > 1 && (
              <p className="font-mono text-[11px] font-semibold text-emerald-400">
                {combo}× Combo
              </p>
            )}
          </div>

          <div className="studio-card rounded-xl p-3 flex lg:flex-col justify-between gap-2">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">Level</p>
              <p className="font-mono text-base font-bold tabular-nums text-[#FAFAFA]">{level}</p>
            </div>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">Lines</p>
              <p className="font-mono text-base font-bold tabular-nums text-[#FAFAFA]">{lines}</p>
            </div>
          </div>
        </div>

        {/* Center: 10x20 Game Canvas */}
        <div className="mx-auto w-full max-w-[320px]">
          <div
            className="relative aspect-[1/2] w-full rounded-2xl border border-[#E6A93C]/35 bg-[#050508] overflow-hidden shadow-[0_0_50px_rgba(230,169,60,0.12),inset_0_0_32px_rgba(0,0,0,0.85)]"
            style={{ touchAction: 'none' }}
            onPointerDown={(e) => {
              touchStartRef.current = { x: e.clientX, y: e.clientY, t: performance.now() };
            }}
            onPointerUp={(e) => {
              const start = touchStartRef.current;
              touchStartRef.current = null;
              if (!start || statusRef.current !== 'PLAYING') return;
              const dx = e.clientX - start.x;
              const dy = e.clientY - start.y;
              if (Math.abs(dx) < 18 && Math.abs(dy) < 18) {
                rotatePiece();
              } else if (Math.abs(dx) > Math.abs(dy)) {
                moveHorizontal(dx > 0 ? 1 : -1);
              } else if (dy > 45 && performance.now() - start.t < 240) {
                hardDrop();
              } else if (dy > 20) {
                softDrop();
              }
            }}
          >
            <canvas ref={canvasRef} className="block h-full w-full" />

            {callout && status === 'PLAYING' && (
              <div className="pointer-events-none absolute inset-x-3 top-6 flex justify-center">
                <span className="studio-glass rounded-xl border-[#E6A93C] px-3 py-1.5 font-mono text-xs font-bold text-[#F5C563]">
                  {callout}
                </span>
              </div>
            )}

            {status === 'TITLE_MENU' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#050507]/85 p-5 text-center backdrop-blur-sm">
                <Crown className="h-10 w-10 text-[#F5C563] mb-2" aria-hidden="true" />
                <h3 className="font-display text-xl font-bold text-[#FAFAFA]">Ready to Drop?</h3>
                <p className="text-xs text-[#A1A1AA] mt-1.5 max-w-[230px]">
                  Clear 4 lines at once for a Temple Quad bonus. Tap or use arrows to rotate and stack!
                </p>
                <button
                  type="button"
                  onClick={startNewGame}
                  className="studio-btn-gold mt-4 min-h-[48px] w-full max-w-[200px] inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>Play Now</span>
                </button>
              </div>
            )}

            {status === 'PAUSED' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#050507]/85 p-5 text-center backdrop-blur-sm">
                <Pause className="h-9 w-9 text-[#F5C563] mb-2" aria-hidden="true" />
                <h3 className="font-display text-xl font-bold text-[#FAFAFA]">Game Paused</h3>
                <button
                  type="button"
                  onClick={togglePause}
                  className="studio-btn-gold mt-4 min-h-[46px] inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>Resume Game</span>
                </button>
              </div>
            )}

            {status === 'GAME_OVER' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#050507]/92 p-5 text-center backdrop-blur-sm">
                <Trophy className="h-10 w-10 text-[#F5C563] mb-2" aria-hidden="true" />
                <h3 className="font-display text-xl font-bold text-[#FAFAFA]">Stack Topped Out</h3>
                <p className="mt-1 font-mono text-sm text-[#F5C563] tabular-nums">
                  Final Score: {score.toLocaleString()}
                </p>
                <p className="font-mono text-xs text-[#A1A1AA] tabular-nums">
                  {lines} Lines · Level {level}
                </p>
                <button
                  type="button"
                  onClick={startNewGame}
                  className="studio-btn-gold mt-4 min-h-[48px] w-full max-w-[200px] inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>Play Again</span>
                </button>
              </div>
            )}
          </div>

          {/* Mobile & Touch Controls (always >= 44px height) */}
          <div className="mt-3 grid grid-cols-5 gap-1.5 select-none">
            <button
              type="button"
              onClick={() => moveHorizontal(-1)}
              aria-label="Move Left"
              className="min-h-[48px] inline-flex items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] text-[#FAFAFA] hover:border-[#E5A93B] active:bg-[#E5A93B] active:text-[#09090B] cursor-pointer"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={rotatePiece}
              aria-label="Rotate Piece"
              className="min-h-[48px] inline-flex items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] text-[#E5A93B] hover:border-[#E5A93B] active:bg-[#E5A93B] active:text-[#09090B] cursor-pointer"
            >
              <RotateCw className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={softDrop}
              aria-label="Soft Drop"
              className="min-h-[48px] inline-flex items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] text-[#FAFAFA] hover:border-[#E5A93B] active:bg-[#E5A93B] active:text-[#09090B] cursor-pointer"
            >
              <ArrowDown className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => moveHorizontal(1)}
              aria-label="Move Right"
              className="min-h-[48px] inline-flex items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] text-[#FAFAFA] hover:border-[#E5A93B] active:bg-[#E5A93B] active:text-[#09090B] cursor-pointer"
            >
              <ArrowRight className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={hardDrop}
              aria-label="Hard Drop"
              className="min-h-[48px] inline-flex items-center justify-center gap-1 rounded-xl border border-[#E5A93B]/60 bg-[#E5A93B]/15 text-[#E5A93B] hover:bg-[#E5A93B] hover:text-[#09090B] active:scale-95 cursor-pointer"
            >
              <ChevronDown className="h-5 w-5" />
            </button>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={triggerHold}
              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#27272A] bg-[#111114] px-3 py-2 text-xs font-semibold text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA] cursor-pointer"
            >
              <Square className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
              <span>Hold Piece (C)</span>
            </button>
          </div>
        </div>

        {/* Right: Next Queue + Personal Best + Controls */}
        <div className="space-y-3">
          <div className="rounded-xl border border-[#27272A] bg-[#111114] p-3.5">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#A1A1AA] mb-2">
              Next Pieces
            </p>
            <div className="grid grid-cols-3 lg:grid-cols-1 gap-2">
              {nextQueue.map((kind, idx) => (
                <MiniPiecePreview key={`${kind}-${idx}`} kind={kind} />
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[#27272A] bg-[#111114] p-3.5 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E5A93B]">
              <Trophy className="h-4 w-4" aria-hidden="true" />
              <span>Your Personal Bests</span>
            </div>
            <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
              <div className="rounded-lg border border-[#27272A] bg-[#09090B] p-2">
                <p className="text-[10px] text-[#71717A]">High Score</p>
                <p className="font-bold text-[#FAFAFA]">{bestStats.bestScore.toLocaleString()}</p>
              </div>
              <div className="rounded-lg border border-[#27272A] bg-[#09090B] p-2">
                <p className="text-[10px] text-[#71717A]">Best Lines</p>
                <p className="font-bold text-[#FAFAFA]">{bestStats.bestLines}</p>
              </div>
              <div className="rounded-lg border border-[#27272A] bg-[#09090B] p-2">
                <p className="text-[10px] text-[#71717A]">Top Level</p>
                <p className="font-bold text-[#FAFAFA]">Lv {bestStats.bestLevel}</p>
              </div>
              <div className="rounded-lg border border-[#27272A] bg-[#09090B] p-2">
                <p className="text-[10px] text-[#71717A]">Games</p>
                <p className="font-bold text-[#FAFAFA]">{bestStats.gamesPlayed}</p>
              </div>
            </div>
          </div>

          <div className="hidden lg:block rounded-xl border border-[#27272A] bg-[#111114] p-3.5 text-xs text-[#A1A1AA] space-y-1.5">
            <p className="font-semibold text-[#FAFAFA]">Keyboard Controls</p>
            <p className="flex justify-between font-mono text-[11px]">
              <span>Move</span>
              <span className="text-[#D4D4D8]">← / → or A / D</span>
            </p>
            <p className="flex justify-between font-mono text-[11px]">
              <span>Rotate</span>
              <span className="text-[#D4D4D8]">↑ / W / X</span>
            </p>
            <p className="flex justify-between font-mono text-[11px]">
              <span>Soft / Hard Drop</span>
              <span className="text-[#D4D4D8]">↓ / Space</span>
            </p>
            <p className="flex justify-between font-mono text-[11px]">
              <span>Hold / Pause</span>
              <span className="text-[#D4D4D8]">C / P</span>
            </p>
          </div>
        </div>
      </div>

      <GameSettingsModal
        open={settingsOpen}
        gameId="blocks"
        gameTitle="Temple Block Drop"
        soundEnabled={!muted}
        vibrationEnabled={vibrationEnabled}
        difficulty={settingsDifficulty}
        supportsDifficulty={false}
        onChangeSound={(next) => applySettingsUpdate({ soundEnabled: next })}
        onChangeVibration={(next) => applySettingsUpdate({ vibrationEnabled: next })}
        onChangeDifficulty={(next) => applySettingsUpdate({ difficulty: next })}
        onResetDefaults={handleResetSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
