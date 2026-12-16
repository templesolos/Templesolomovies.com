import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Clock,
  Eye,
  Layers,
  RotateCcw,
  Shield,
  SkipForward,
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
  applyMove,
  createInitialDominoesState,
  getLegalMoves,
  pickAiMove,
  sanitizePublicDominoesState,
  startNextDominoesRound,
  tilePips,
} from './engine';
import type {
  DominoMove,
  DominoTile,
  DominoesMode,
  DominoesPublicState,
  DominoesState,
  PlacedDominoTile,
} from './types';

interface DominoesArenaProps {
  defaultPlayerId: string;
  defaultPlayerName: string;
  initialRoomCode?: string;
  onBackToCinema?: () => void;
}

interface OnlineDominoesRoom {
  code: string;
  hostUid: string;
  status: 'waiting' | 'playing' | 'finished';
  options: {
    dominoesMode?: DominoesMode;
    dominoesPlayerCount?: 2 | 3 | 4;
    dominoesTeamMode?: boolean;
    dominoesTargetScore?: number;
  };
  seats: Array<{
    seat: number;
    uid: string;
    name: string;
    connected: boolean;
    isBot: boolean;
  }>;
  turnDeadlineMs: number | null;
  state: DominoesPublicState | null;
}

type MatchMode = 'lobby' | 'ai' | 'pass' | 'online';

const PIP_POSITIONS: Record<number, Array<[number, number]>> = {
  0: [],
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 25],
    [72, 25],
    [28, 50],
    [72, 50],
    [28, 75],
    [72, 75],
  ],
};

function PipHalf({ value, dark = false }: { value: number; dark?: boolean }) {
  const dots = PIP_POSITIONS[value] || [];
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full">
      {dots.map(([cx, cy], idx) => (
        <circle
          key={idx}
          cx={cx}
          cy={cy}
          r={10.5}
          fill={dark ? '#F5C563' : '#181410'}
        />
      ))}
    </svg>
  );
}

function HandDominoCard({
  tile,
  selected,
  playable,
  onClick,
}: {
  tile: DominoTile;
  selected: boolean;
  playable: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={!playable}
      onClick={onClick}
      className={`flex h-20 w-11 flex-col overflow-hidden rounded-xl border-2 transition-all ${
        selected
          ? 'border-[#F5C563] -translate-y-1.5 ring-2 ring-[#F5C563]/60 shadow-[0_10px_24px_rgba(230,169,60,0.4)] cursor-pointer'
          : playable
            ? 'border-[#D6C7A8] hover:-translate-y-1 cursor-pointer shadow-md'
            : 'border-white/15 opacity-55 cursor-not-allowed'
      } bg-[#F7F1E3]`}
      aria-label={`Domino ${tile.a}-${tile.b}`}
    >
      <div className="flex-1 p-1">
        <PipHalf value={tile.a} />
      </div>
      <div className="h-[2px] w-full bg-[#B49A6D]" />
      <div className="flex-1 p-1">
        <PipHalf value={tile.b} />
      </div>
    </button>
  );
}

function ChainDominoTile({ tile, reversed }: { tile: PlacedDominoTile; reversed: boolean }) {
  const leftVal = reversed ? tile.right : tile.left;
  const rightVal = reversed ? tile.left : tile.right;
  return (
    <div
      className={`flex items-center overflow-hidden rounded-lg border border-[#E6A93C]/55 bg-[#191612] shadow ${
        tile.isDouble ? 'h-12 w-7 flex-col' : 'h-8 w-14 flex-row'
      }`}
    >
      <div className="flex-1 h-full w-full p-0.5">
        <PipHalf value={leftVal} dark />
      </div>
      <div
        className={
          tile.isDouble ? 'h-[1px] w-full bg-[#E6A93C]/45' : 'w-[1px] h-full bg-[#E6A93C]/45'
        }
      />
      <div className="flex-1 h-full w-full p-0.5">
        <PipHalf value={rightVal} dark />
      </div>
    </div>
  );
}

function DominoesInteractiveTutorial() {
  const [placed, setPlaced] = useState(false);
  return (
    <div className="space-y-3">
      <p className="text-xs font-medium text-[#F5C563]">
        {placed
          ? 'Perfect match! Both ends show [6] and [4], so your tile snapped onto the open [4] end.'
          : 'The board currently has [6|4] open on the right end (4). Tap your [4|2] tile below to extend the snake!'}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-[#E6A93C]/30 bg-[#0A0A0F] p-4">
        <ChainDominoTile
          tile={{ id: '4-6', left: 6, right: 4, isDouble: false, playedBy: 0 }}
          reversed={false}
        />
        {placed && (
          <ChainDominoTile
            tile={{ id: '2-4', left: 4, right: 2, isDouble: false, playedBy: 1 }}
            reversed={false}
          />
        )}
      </div>
      <div className="flex items-center justify-center gap-3">
        {!placed ? (
          <HandDominoCard
            tile={{ id: '2-4', a: 4, b: 2 }}
            selected={false}
            playable={true}
            onClick={() => {
              templeAudio.playStoneClack();
              setPlaced(true);
            }}
          />
        ) : (
          <button
            type="button"
            onClick={() => setPlaced(false)}
            className="rounded-lg border border-[#E6A93C]/45 px-3 py-1.5 text-xs font-semibold text-[#F5C563] cursor-pointer"
          >
            Reset Practice
          </button>
        )}
      </div>
    </div>
  );
}

export function DominoesArena({
  defaultPlayerId,
  defaultPlayerName,
  initialRoomCode,
  onBackToCinema,
}: DominoesArenaProps) {
  const [mode, setMode] = useState<MatchMode>(initialRoomCode ? 'online' : 'lobby');
  const [difficulty, setDifficulty] = useState<AiDifficulty>('medium');
  const [ruleMode, setRuleMode] = useState<DominoesMode>('block');
  const [playerCount, setPlayerCount] = useState<2 | 3 | 4>(2);
  const [teamMode, setTeamMode] = useState(false);
  const [targetScore, setTargetScore] = useState(100);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [rulesOpen, setRulesOpen] = useState(false);

  const [localState, setLocalState] = useState<DominoesState>(() =>
    createInitialDominoesState({ mode: 'block', playerCount: 2, targetScore: 100 })
  );
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null);
  const [passVeilOpen, setPassVeilOpen] = useState(false);
  const [slowMoActive, setSlowMoActive] = useState(false);
  const [showVictoryModal, setShowVictoryModal] = useState(false);
  const [coinsAwarded, setCoinsAwarded] = useState(0);
  const rewardedMatchRef = useRef('');

  const {
    connected,
    searching,
    room,
    errorMsg,
    noticeMsg,
    emit,
    leaveRoom,
  } = useTempleGameSocket<OnlineDominoesRoom>({
    namespace: 'dominoes',
    enabled: mode === 'lobby' || mode === 'online',
    playerId: defaultPlayerId,
    playerName: defaultPlayerName,
    initialRoomCode,
  });

  const turnSecondsLeft = useDeadlineCountdown(room?.turnDeadlineMs ?? null);

  const mySeat = useMemo(() => {
    if (mode === 'online' && room) {
      const idx = room.seats.findIndex((s) => s.uid === defaultPlayerId);
      return idx >= 0 ? idx : 0;
    }
    if (mode === 'pass') return localState.turn;
    return 0;
  }, [defaultPlayerId, localState.turn, mode, room]);

  const publicState: DominoesPublicState = useMemo(() => {
    if (mode === 'online' && room?.state) return room.state;
    return sanitizePublicDominoesState(localState, mySeat);
  }, [localState, mode, mySeat, room?.state]);

  const voice = useGameVoiceChat({
    enabled: mode === 'online' && Boolean(room?.code),
    gameType: 'dominoes',
    roomCode: room?.code,
    playerId: defaultPlayerId,
    displayName: defaultPlayerName,
    mode: publicState.playerCount > 2 ? 'group' : '1on1',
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

  useEffect(() => {
    setSelectedTileId(null);
  }, [publicState.turn, publicState.roundNumber, publicState.chain.length]);

  useEffect(() => {
    if (publicState.status !== 'finished') {
      setShowVictoryModal(false);
      setSlowMoActive(false);
      return;
    }
    const sig = `${mode}-${room?.code || 'local'}-${publicState.roundNumber}-${publicState.scores.join(',')}`;
    if (rewardedMatchRef.current === sig) return;
    rewardedMatchRef.current = sig;

    const myTeamOrSeat = publicState.teamMode ? mySeat % 2 : mySeat;
    const isHumanWin = mode === 'pass' ? true : publicState.winner === myTeamOrSeat;
    const res = awardMatchTempleCoins({
      uid: defaultPlayerId,
      gameId: 'dominoes',
      outcome: isHumanWin ? 'win' : 'loss',
      online: mode === 'online',
      scoreValue: publicState.scores[mySeat],
    });
    setCoinsAwarded(res.delta);

    setSlowMoActive(true);
    templeAudio.playWinCelebration();
    triggerTempleHaptic(true, [40, 50, 80]);
    const t = window.setTimeout(() => {
      setSlowMoActive(false);
      setShowVictoryModal(true);
    }, 1300);
    return () => window.clearTimeout(t);
  }, [defaultPlayerId, mode, mySeat, publicState.roundNumber, publicState.scores, publicState.status, publicState.teamMode, publicState.winner, room?.code]);

  // AI Turn in Offline Mode
  useEffect(() => {
    if (mode !== 'ai' || localState.status !== 'playing' || localState.turn === 0) return;
    const t = window.setTimeout(() => {
      const move = pickAiMove(localState, difficulty);
      if (!move) return;
      const res = applyMove(localState, { ...move, clientMoveId: `dom-ai-${Date.now()}` });
      if (res.ok) {
        if (move.type === 'play') templeAudio.playStoneClack();
        setLocalState(res.state);
      }
    }, 700);
    return () => window.clearTimeout(t);
  }, [difficulty, localState, mode]);

  const legalMovesForViewer = useMemo(() => {
    if (mode !== 'online') {
      return getLegalMoves(localState, localState.turn);
    }
    if (publicState.status !== 'playing' || publicState.turn !== mySeat) return [];
    const hand = publicState.viewerHand;
    const moves: DominoMove[] = [];
    if (publicState.chain.length === 0) {
      for (const tile of hand) {
        moves.push({ type: 'play', player: mySeat, tileId: tile.id, side: 'right' });
      }
      return moves;
    }
    for (const tile of hand) {
      if (tile.a === publicState.leftEnd || tile.b === publicState.leftEnd) {
        moves.push({ type: 'play', player: mySeat, tileId: tile.id, side: 'left' });
      }
      if (tile.a === publicState.rightEnd || tile.b === publicState.rightEnd) {
        moves.push({ type: 'play', player: mySeat, tileId: tile.id, side: 'right' });
      }
    }
    if (moves.length === 0) {
      if (publicState.mode === 'draw' && publicState.boneyardCount > 0) {
        moves.push({ type: 'draw', player: mySeat });
      } else {
        moves.push({ type: 'pass', player: mySeat });
      }
    }
    return moves;
  }, [localState, mode, mySeat, publicState]);

  const playableTileIds = useMemo(
    () =>
      new Set(
        legalMovesForViewer
          .filter((m): m is Extract<DominoMove, { type: 'play' }> => m.type === 'play')
          .map((m) => m.tileId)
      ),
    [legalMovesForViewer]
  );

  const canAct =
    publicState.status === 'playing' &&
    !passVeilOpen &&
    (mode === 'pass' ||
      (mode === 'ai' && publicState.turn === 0) ||
      (mode === 'online' && room?.status === 'playing' && publicState.turn === mySeat));

  const dispatchDominoMove = useCallback(
    (move: DominoMove) => {
      templeAudio.unlock();
      const payload = { ...move, clientMoveId: `dom-${defaultPlayerId}-${Date.now()}` };
      if (move.type === 'play') {
        templeAudio.playStoneClack(true);
        triggerTempleHaptic(true, 18);
      }

      if (mode === 'online') {
        emit('game:move', { move: payload });
        return;
      }

      const prevTurn = localState.turn;
      const res = applyMove(localState, payload);
      if (res.ok) {
        setLocalState(res.state);
        if (
          mode === 'pass' &&
          res.state.status === 'playing' &&
          res.state.turn !== prevTurn
        ) {
          setPassVeilOpen(true);
        }
      }
    },
    [defaultPlayerId, emit, localState, mode]
  );

  const selectedTileSides = useMemo(() => {
    if (!selectedTileId) return [];
    return legalMovesForViewer.filter(
      (m): m is Extract<DominoMove, { type: 'play' }> =>
        m.type === 'play' && m.tileId === selectedTileId
    );
  }, [legalMovesForViewer, selectedTileId]);

  const handleTileTap = (tile: DominoTile) => {
    if (!canAct || !playableTileIds.has(tile.id)) return;
    const options = legalMovesForViewer.filter(
      (m): m is Extract<DominoMove, { type: 'play' }> => m.type === 'play' && m.tileId === tile.id
    );
    if (options.length === 1 || publicState.chain.length === 0) {
      dispatchDominoMove(options[0]);
      setSelectedTileId(null);
      return;
    }
    setSelectedTileId((prev) => (prev === tile.id ? null : tile.id));
  };

  // Snake chain into clean rows of 5 for mobile & small screens
  const snakedRows = useMemo(() => {
    const chunkSize = 5;
    const rows: Array<{ rowIdx: number; reversed: boolean; items: PlacedDominoTile[] }> = [];
    for (let i = 0; i < publicState.chain.length; i += chunkSize) {
      const rowIdx = Math.floor(i / chunkSize);
      const reversed = rowIdx % 2 === 1;
      const slice = publicState.chain.slice(i, i + chunkSize);
      rows.push({
        rowIdx,
        reversed,
        items: reversed ? [...slice].reverse() : slice,
      });
    }
    return rows;
  }, [publicState.chain]);

  const startLocal = (targetMode: 'ai' | 'pass') => {
    rewardedMatchRef.current = '';
    setSelectedTileId(null);
    setLocalState(
      createInitialDominoesState({
        mode: ruleMode,
        playerCount,
        teamMode: playerCount === 4 && teamMode,
        targetScore,
      })
    );
    setPassVeilOpen(targetMode === 'pass');
    setMode(targetMode);
  };

  const seatNames = useMemo(() => {
    return Array.from({ length: publicState.playerCount }, (_, i) => {
      if (mode === 'online' && room?.seats[i]) return room.seats[i].name;
      if (mode === 'pass') return `Player ${i + 1}`;
      if (i === 0) return defaultPlayerName;
      return `Bot ${i}`;
    });
  }, [defaultPlayerName, mode, publicState.playerCount, room]);

  const canDraw = legalMovesForViewer.some((m) => m.type === 'draw');
  const canPass = legalMovesForViewer.some((m) => m.type === 'pass');

  return (
    <div className="space-y-4">
      <TempleSlowMoBanner
        active={slowMoActive}
        title={
          publicState.teamMode
            ? `Team ${publicState.winner === 0 ? 'A (Seats 1 & 3)' : 'B (Seats 2 & 4)'} Wins!`
            : `${seatNames[publicState.winner ?? 0]} Claims the Match!`
        }
        subtitle={`Reached ${publicState.targetScore} point target!`}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E6A93C]/25 bg-[#09090F] px-4 py-3">
        <div className="flex items-center gap-3">
          {onBackToCinema && mode === 'lobby' && (
            <button
              type="button"
              onClick={onBackToCinema}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141F] px-3 text-xs font-semibold text-[#D4D4D8] hover:text-white cursor-pointer"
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
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141F] px-3 text-xs font-semibold text-[#D4D4D8] hover:text-white cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Lobby</span>
            </button>
          )}
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#E6A93C]">
              Double-Six · {publicState.mode === 'draw' ? 'Draw Mode' : 'Block Mode'} · Target {publicState.targetScore}
            </p>
            <h2 className="font-display text-lg font-bold text-[#FAFAFA]">
              Temple Dominoes
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <TempleWalletBadge playerId={defaultPlayerId} />
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141F] px-3 text-xs font-semibold text-[#F5C563] hover:border-[#E6A93C]/60 cursor-pointer"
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
          gameSlug="dominoes"
          gameTitle="Temple Dominoes"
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
            emit('room:create', {
              uid: defaultPlayerId,
              playerName: defaultPlayerName,
              isPublic: true,
              options: {
                dominoesMode: ruleMode,
                dominoesPlayerCount: playerCount,
                dominoesTeamMode: playerCount === 4 && teamMode,
                dominoesTargetScore: targetScore,
              },
            });
          }}
          onJoinOnlineRoom={(code) => {
            setMode('online');
            emit('room:join', { code, uid: defaultPlayerId, playerName: defaultPlayerName });
          }}
          onQuickMatch={() => {
            setMode('online');
            emit('matchmaking:join', {
              uid: defaultPlayerId,
              playerName: defaultPlayerName,
              options: {
                dominoesMode: ruleMode,
                dominoesPlayerCount: playerCount,
                dominoesTeamMode: playerCount === 4 && teamMode,
                dominoesTargetScore: targetScore,
              },
            });
          }}
          onCancelQuickMatch={() => emit('matchmaking:cancel')}
          onOpenRules={() => setRulesOpen(true)}
          onlineError={errorMsg}
          extraSettingsSlot={
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                {(['block', 'draw'] as DominoesMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setRuleMode(m)}
                    className={`min-h-[38px] rounded-xl border text-xs font-semibold capitalize cursor-pointer ${
                      ruleMode === m
                        ? 'border-[#E6A93C] bg-[#E6A93C]/20 text-[#F5C563]'
                        : 'border-white/10 bg-[#13131C] text-[#D4D4D8]'
                    }`}
                  >
                    {m} Mode
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {([2, 3, 4] as Array<2 | 3 | 4>).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => {
                      setPlayerCount(cnt);
                      if (cnt !== 4) setTeamMode(false);
                    }}
                    className={`min-h-[36px] flex-1 rounded-lg border text-xs font-bold cursor-pointer ${
                      playerCount === cnt
                        ? 'border-[#E6A93C] bg-[#E6A93C]/20 text-[#F5C563]'
                        : 'border-white/10 bg-[#13131C] text-[#D4D4D8]'
                    }`}
                  >
                    {cnt}P
                  </button>
                ))}
                {[50, 100, 150].map((pts) => (
                  <button
                    key={pts}
                    type="button"
                    onClick={() => setTargetScore(pts)}
                    className={`min-h-[36px] flex-1 rounded-lg border text-xs font-mono font-bold cursor-pointer ${
                      targetScore === pts
                        ? 'border-[#E6A93C] bg-[#E6A93C]/20 text-[#F5C563]'
                        : 'border-white/10 bg-[#13131C] text-[#D4D4D8]'
                    }`}
                  >
                    {pts}pts
                  </button>
                ))}
              </div>
              {playerCount === 4 && (
                <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={teamMode}
                    onChange={(e) => setTeamMode(e.target.checked)}
                    className="accent-[#E6A93C]"
                  />
                  <span>4-Player Team Mode (Partners sit opposite: 1+3 vs 2+4)</span>
                </label>
              )}
            </div>
          }
        />
      ) : (
        <div className="space-y-4">
          {mode === 'online' && room?.code && (
            <VoiceChatBar voice={voice} roomLabel={`Dominoes ${room.code}`} compact />
          )}

          {mode === 'online' && (!room || room.status === 'waiting') && (
            <div className="rounded-2xl border border-[#E6A93C]/40 bg-[#0D0D14] p-5 text-center space-y-3">
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#F5C563]">
                Room {room?.code || '...'} · {room?.seats.length || 1} /{' '}
                {room?.options.dominoesPlayerCount || playerCount} Players
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {room?.seats.map((s) => (
                  <span
                    key={s.uid}
                    className="rounded-lg border border-white/10 bg-[#14141F] px-3 py-1 text-xs text-[#FAFAFA]"
                  >
                    {s.name}
                  </span>
                ))}
              </div>
              {errorMsg && <p className="text-xs text-rose-300">{errorMsg}</p>}
              <div className="flex flex-wrap items-center justify-center gap-2">
                {room?.hostUid === defaultPlayerId && (
                  <button
                    type="button"
                    onClick={() => emit('room:fill_bots_and_start')}
                    className="studio-btn-gold min-h-[42px] rounded-xl px-4 text-xs font-bold cursor-pointer"
                  >
                    Fill Remaining Seats with Bots &amp; Start
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    leaveRoom();
                    setMode('lobby');
                  }}
                  className="min-h-[42px] rounded-xl border border-white/15 bg-[#151520] px-4 text-xs font-semibold text-[#D4D4D8] hover:text-white cursor-pointer"
                >
                  Back to Lobby
                </button>
              </div>
            </div>
          )}

          {(mode !== 'online' || room?.state) && (
            <div className="rounded-3xl border border-[#E6A93C]/35 bg-gradient-to-b from-[#16130D] via-[#0B0B10] to-[#060608] p-4 sm:p-5 space-y-4">
              {/* Seats & Scores */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {seatNames.map((name, idx) => {
                  const isTurn = publicState.turn === idx && publicState.status === 'playing';
                  const seatUid = room?.seats[idx]?.uid;
                  return (
                    <div
                      key={idx}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                        isTurn
                          ? 'border-[#E6A93C] bg-[#E6A93C]/12'
                          : 'border-white/[0.08] bg-[#0B0B12]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <SpeakingAvatarRing
                          speaking={Boolean(seatUid && voice.speakingMap[seatUid])}
                        >
                          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1C1C28] font-mono text-[10px] font-bold text-[#F5C563]">
                            {publicState.teamMode ? (idx % 2 === 0 ? 'A' : 'B') : `P${idx + 1}`}
                          </span>
                        </SpeakingAvatarRing>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-[#FAFAFA]">{name}</p>
                          <p className="text-[10px] text-[#A1A1AA] tabular-nums">
                            {publicState.handCounts[idx]} tiles
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-[#F5C563] tabular-nums">
                        {publicState.scores[idx]}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Open Ends + Boneyard + Timer */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#09090E] px-3.5 py-2 text-xs">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 text-[#D4D4D8]">
                    <Layers className="h-3.5 w-3.5 text-[#E6A93C]" />
                    Boneyard: <strong className="text-[#FAFAFA] tabular-nums">{publicState.boneyardCount}</strong>
                  </span>
                  {publicState.chain.length > 0 && (
                    <span className="text-[#F5C563] font-mono">
                      Open Ends: [{publicState.leftEnd}] · [{publicState.rightEnd}]
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-[#FAFAFA]">
                    Round {publicState.roundNumber} ·{' '}
                    {publicState.turn === mySeat && canAct
                      ? 'Your Turn'
                      : `${seatNames[publicState.turn]}'s Turn`}
                  </span>
                  {mode === 'online' && publicState.status === 'playing' && (
                    <span className="inline-flex items-center gap-1 rounded bg-[#E6A93C]/15 px-2 py-0.5 font-mono text-[11px] text-[#F5C563] tabular-nums">
                      <Clock className="h-3 w-3" />
                      {turnSecondsLeft}s
                    </span>
                  )}
                </div>
              </div>

              {(noticeMsg || errorMsg) && (
                <p className="text-center text-xs text-[#F5C563]">{errorMsg || noticeMsg}</p>
              )}

              {/* Snaking Domino Line Table */}
              <div className="min-h-[190px] rounded-2xl border border-[#C8881E]/40 bg-gradient-to-br from-[#0F241A] via-[#0B1B13] to-[#08120D] p-4 shadow-inner flex flex-col justify-center gap-2.5">
                {publicState.chain.length === 0 ? (
                  <p className="text-center text-xs text-[#A1A1AA]">
                    Play the opening tile (highest double starts Round 1).
                  </p>
                ) : (
                  snakedRows.map((row) => (
                    <div
                      key={row.rowIdx}
                      className={`flex flex-wrap items-center gap-1 ${
                        row.reversed ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      {row.items.map((tile) => (
                        <ChainDominoTile
                          key={tile.id}
                          tile={tile}
                          reversed={row.reversed}
                        />
                      ))}
                    </div>
                  ))
                )}
              </div>

              {/* Dual-End Selector when tile matches both Left and Right */}
              {selectedTileSides.length > 1 && (
                <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-[#E6A93C]/50 bg-[#E6A93C]/10 px-4 py-2.5 text-xs">
                  <span className="font-bold text-[#F5C563]">Choose end to attach tile:</span>
                  {selectedTileSides.map((opt) => (
                    <button
                      key={opt.side}
                      type="button"
                      onClick={() => dispatchDominoMove(opt)}
                      className="min-h-[38px] rounded-lg bg-[#E6A93C] px-3.5 font-bold text-[#050507] cursor-pointer"
                    >
                      Attach {opt.side.toUpperCase()} ({opt.side === 'left' ? publicState.leftEnd : publicState.rightEnd})
                    </button>
                  ))}
                </div>
              )}

              {/* Round Over Summary */}
              {publicState.status === 'round_over' && (
                <div className="rounded-2xl border border-[#E6A93C]/50 bg-[#12100B] p-4 text-center space-y-3">
                  <p className="font-display text-base font-bold text-[#F5C563]">
                    Round {publicState.roundNumber} Complete ({publicState.roundEndReason === 'blocked' ? 'Blocked!' : 'Domino!'})
                  </p>
                  <p className="text-xs text-[#D4D4D8]">
                    {seatNames[publicState.lastRoundWinner ?? 0]} earned +{publicState.lastRoundPointsAwarded} pips!
                  </p>
                  {publicState.revealedHands && (
                    <div className="flex flex-wrap justify-center gap-2 text-[11px] text-[#A1A1AA]">
                      {publicState.revealedHands.map((hand, i) => (
                        <span key={i} className="rounded-lg border border-white/10 px-2.5 py-1">
                          {seatNames[i]}: {hand.reduce((s, t) => s + tilePips(t), 0)} pips left
                        </span>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (mode === 'online') emit('game:next_round');
                      else {
                        const next = startNextDominoesRound(localState);
                        setLocalState(next);
                        if (mode === 'pass') setPassVeilOpen(true);
                      }
                    }}
                    className="studio-btn-gold min-h-[42px] rounded-xl px-5 text-xs font-bold cursor-pointer"
                  >
                    Deal Round {publicState.roundNumber + 1}
                  </button>
                </div>
              )}

              {/* Viewer Hand + Pass-and-Play Privacy Shield */}
              {passVeilOpen && mode === 'pass' ? (
                <div className="rounded-2xl border border-[#E6A93C]/45 bg-[#09090F] p-5 text-center space-y-3">
                  <Shield className="mx-auto h-6 w-6 text-[#F5C563]" />
                  <p className="text-sm font-bold text-[#FAFAFA]">
                    Pass phone to {seatNames[localState.turn]}
                  </p>
                  <p className="text-xs text-[#A1A1AA]">
                    Other players&apos; tiles stay hidden until you tap reveal.
                  </p>
                  <button
                    type="button"
                    onClick={() => setPassVeilOpen(false)}
                    className="studio-btn-gold min-h-[42px] inline-flex items-center gap-2 rounded-xl px-5 text-xs font-bold cursor-pointer"
                  >
                    <Eye className="h-4 w-4" />
                    <span>Reveal My Tiles</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#D4D4D8]">
                      Your Hand ({publicState.viewerHand.length} tiles ·{' '}
                      {publicState.viewerHand.reduce((s, t) => s + tilePips(t), 0)} pips)
                    </span>
                    <div className="flex gap-2">
                      {canAct && canDraw && (
                        <button
                          type="button"
                          onClick={() => dispatchDominoMove({ type: 'draw', player: mySeat })}
                          className="min-h-[40px] rounded-xl border border-[#E6A93C] bg-[#E6A93C]/20 px-4 text-xs font-bold text-[#F5C563] cursor-pointer"
                        >
                          Draw Tile ({publicState.boneyardCount})
                        </button>
                      )}
                      {canAct && canPass && (
                        <button
                          type="button"
                          onClick={() => dispatchDominoMove({ type: 'pass', player: mySeat })}
                          className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-rose-500/45 bg-rose-500/15 px-4 text-xs font-bold text-rose-200 cursor-pointer"
                        >
                          <SkipForward className="h-3.5 w-3.5" />
                          <span>Pass Turn</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-white/[0.08] bg-[#08080D] p-3 min-h-[104px]">
                    {publicState.viewerHand.map((tile) => (
                      <HandDominoCard
                        key={tile.id}
                        tile={tile}
                        selected={selectedTileId === tile.id}
                        playable={canAct && playableTileIds.has(tile.id)}
                        onClick={() => handleTileTap(tile)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {mode !== 'online' && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => startLocal(mode === 'pass' ? 'pass' : 'ai')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141F] px-3 py-1.5 text-xs font-semibold text-[#FAFAFA] cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>New Match</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <TempleVictoryOverlay
        open={showVictoryModal}
        title={
          publicState.teamMode
            ? `Team ${publicState.winner === 0 ? 'A' : 'B'} Wins!`
            : `${seatNames[publicState.winner ?? 0]} Wins!`
        }
        subtitle={`Reached ${publicState.targetScore} point target across ${publicState.roundNumber} round(s).`}
        isWin={mode === 'pass' || publicState.winner === (publicState.teamMode ? mySeat % 2 : mySeat)}
        coinsEarned={coinsAwarded}
        statsSummary={seatNames.map((n, i) => ({
          label: n,
          value: `${publicState.scores[i]} pts`,
        }))}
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
        title="Temple Dominoes"
        subtitle="Double-Six (28 Tiles) · Block & Draw · Optional 4P Teams"
        onClose={() => setRulesOpen(false)}
        diagram={
          <svg viewBox="0 0 360 95" className="w-full h-22" aria-label="Domino chain diagram">
            <rect x="8" y="8" width="344" height="79" rx="12" fill="#0B1B13" stroke="#E6A93C" strokeOpacity="0.45" />
            <text x="180" y="34" textAnchor="middle" fill="#F5C563" fontSize="11" fontWeight="bold">
              Highest Double Starts R1 · Match Either Open End · Snake Wraps Automatically
            </text>
            <text x="180" y="60" textAnchor="middle" fill="#D4D4D8" fontSize="10">
              Empty hand OR lowest pips in a blocked game wins opponents&apos; remaining pips!
            </text>
          </svg>
        }
        rules={[
          {
            heading: 'Deal & Highest Double',
            text: 'Each player starts with 7 tiles from the 28-tile Double-Six set. Highest double starts Round 1; previous round winner starts later rounds.',
          },
          {
            heading: 'Block vs Draw Mode',
            text: 'In Block mode, pass if you cannot match either open end. In Draw mode, pull from the boneyard until you find a playable tile.',
          },
          {
            heading: 'Scoring & Target',
            text: 'Round winner scores the total pips remaining in all opponents’ hands (or lowest total pips if blocked). First to 100 (configurable) wins.',
          },
          {
            heading: 'Secret Hands & Teams',
            text: 'Opponents’ tiles stay hidden from your screen. In 4P Team mode, opposite seats share points!',
          },
        ]}
        tutorial={<DominoesInteractiveTutorial />}
      />
    </div>
  );
}
