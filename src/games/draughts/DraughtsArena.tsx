import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Clock,
  Crown,
  Handshake,
  RotateCcw,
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
  createInitialDraughtsState,
  getLegalMoves,
  isDarkSquare,
  offerDraughtsDraw,
  pickAiMove,
  respondDraughtsDraw,
} from './engine';
import type { DraughtsCoord, DraughtsMove, DraughtsOwner, DraughtsState, DraughtsVariant } from './types';

interface DraughtsArenaProps {
  defaultPlayerId: string;
  defaultPlayerName: string;
  initialRoomCode?: string;
  onBackToCinema?: () => void;
}

interface OnlineDraughtsRoom {
  code: string;
  hostUid: string;
  status: 'waiting' | 'playing' | 'finished';
  options: { draughtsVariant?: DraughtsVariant };
  seats: Array<{
    seat: number;
    uid: string;
    name: string;
    connected: boolean;
    isBot: boolean;
  }>;
  turnDeadlineMs: number | null;
  state: DraughtsState | null;
}

type MatchMode = 'lobby' | 'ai' | 'pass' | 'online';

function DraughtsInteractiveTutorial() {
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState(
    'In 10x10 International Draughts, captures are compulsory & you MUST pick the longest chain! Tap the glowing White piece (row 7, col 2).'
  );

  return (
    <div className="space-y-3">
      <p className="text-xs font-medium text-[#F5C563]">{status}</p>
      <div className="mx-auto grid w-60 grid-cols-5 gap-1 rounded-2xl border border-[#E6A93C]/35 bg-[#09090E] p-2">
        {Array.from({ length: 25 }, (_, idx) => {
          const r = Math.floor(idx / 5);
          const c = idx % 5;
          const dark = (r + c) % 2 === 1;
          const isWhiteStart = step === 0 && r === 4 && c === 1;
          const isWhiteEnd = step === 1 && r === 0 && c === 3;
          const isBlack1 = step === 0 && r === 3 && c === 2;
          const isBlack2 = step === 0 && r === 1 && c === 2;
          const isTarget = step === 0 && r === 0 && c === 3;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => {
                if (step === 0 && (isWhiteStart || isTarget)) {
                  templeAudio.playCaptureChime(2);
                  setStep(1);
                  setStatus(
                    'Double-Jump Complete! Both Black stones were cleared together and your piece crowned King because it ended on the back row!'
                  );
                }
              }}
              className={`flex h-10 w-10 items-center justify-center rounded-md border text-[10px] ${
                dark ? 'bg-[#1D1710] border-white/10' : 'bg-[#362C22] border-transparent'
              } ${isWhiteStart || isTarget ? 'ring-2 ring-[#F5C563] cursor-pointer' : 'cursor-default'}`}
            >
              {(isWhiteStart || isWhiteEnd) && (
                <span className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-[#F5C563] bg-[#F5F5F0] text-[#050507] shadow">
                  {isWhiteEnd && <Crown className="h-3.5 w-3.5 text-[#C8881E]" />}
                </span>
              )}
              {(isBlack1 || isBlack2) && (
                <span className="h-7 w-7 rounded-full border-2 border-[#E6A93C]/60 bg-[#18181F]" />
              )}
            </button>
          );
        })}
      </div>
      {step === 1 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => {
              setStep(0);
              setStatus(
                'Tap the glowing White stone (or final landing square) to perform the mandatory 2-piece jump!'
              );
            }}
            className="rounded-lg border border-[#E6A93C]/40 px-3 py-1 text-xs font-semibold text-[#F5C563] cursor-pointer"
          >
            Replay Tutorial
          </button>
        </div>
      )}
    </div>
  );
}

export function DraughtsArena({
  defaultPlayerId,
  defaultPlayerName,
  initialRoomCode,
  onBackToCinema,
}: DraughtsArenaProps) {
  const [mode, setMode] = useState<MatchMode>(initialRoomCode ? 'online' : 'lobby');
  const [difficulty, setDifficulty] = useState<AiDifficulty>('medium');
  const [variant, setVariant] = useState<DraughtsVariant>('international_10x10');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [rulesOpen, setRulesOpen] = useState(false);

  const [localState, setLocalState] = useState<DraughtsState>(() =>
    createInitialDraughtsState({ variant: 'international_10x10' })
  );
  const [selectedCoord, setSelectedCoord] = useState<DraughtsCoord | null>(null);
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
  } = useTempleGameSocket<OnlineDraughtsRoom>({
    namespace: 'draughts',
    enabled: mode === 'lobby' || mode === 'online',
    playerId: defaultPlayerId,
    playerName: defaultPlayerName,
    initialRoomCode,
  });

  const turnSecondsLeft = useDeadlineCountdown(room?.turnDeadlineMs ?? null);

  const activeState: DraughtsState = useMemo(() => {
    if (mode === 'online' && room?.state) return room.state;
    return localState;
  }, [localState, mode, room?.state]);

  const myOwner: DraughtsOwner = useMemo(() => {
    if (mode === 'online' && room) {
      const idx = room.seats.findIndex((s) => s.uid === defaultPlayerId);
      return idx === 1 ? 'black' : 'white';
    }
    return 'white';
  }, [defaultPlayerId, mode, room]);

  const voice = useGameVoiceChat({
    enabled: mode === 'online' && Boolean(room?.code),
    gameType: 'draughts',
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

  useEffect(() => {
    setSelectedCoord(null);
  }, [activeState.moveCount, activeState.turn]);

  useEffect(() => {
    if (activeState.status !== 'finished') {
      setShowVictoryModal(false);
      setSlowMoActive(false);
      return;
    }
    const sig = `${mode}-${room?.code || 'local'}-${activeState.moveCount}`;
    if (rewardedMatchRef.current === sig) return;
    rewardedMatchRef.current = sig;

    const isDraw = activeState.winner === 'draw';
    const isWin =
      !isDraw && (mode === 'pass' ? activeState.winner !== null : activeState.winner === myOwner);
    const res = awardMatchTempleCoins({
      uid: defaultPlayerId,
      gameId: 'draughts',
      outcome: isDraw ? 'draw' : isWin ? 'win' : 'loss',
      online: mode === 'online',
      scoreValue: activeState.moveCount,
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
  }, [activeState.moveCount, activeState.status, activeState.winner, defaultPlayerId, mode, myOwner, room?.code]);

  // AI Turn
  useEffect(() => {
    if (mode !== 'ai' || activeState.status !== 'playing' || activeState.turn !== 'black') return;
    const t = window.setTimeout(() => {
      const aiMove = pickAiMove(localState, difficulty);
      if (!aiMove) return;
      const res = applyMove(localState, {
        ...aiMove,
        clientMoveId: `dai-${Date.now()}`,
      });
      if (res.ok) {
        if (aiMove.captures.length > 0) templeAudio.playCaptureChime(aiMove.captures.length);
        else templeAudio.playStoneClack(aiMove.promotes);
        setLocalState(res.state);
      }
    }, 600);
    return () => window.clearTimeout(t);
  }, [activeState.status, activeState.turn, difficulty, localState, mode]);

  const legalMoves = useMemo(
    () => getLegalMoves(activeState, activeState.turn),
    [activeState]
  );

  const forcedPieceKeys = useMemo(() => {
    const keys = new Set<string>();
    const hasCapture = legalMoves.some((m) => m.captures.length > 0);
    if (hasCapture) {
      legalMoves.forEach((m) => {
        if (m.captures.length > 0) keys.add(`${m.from.r},${m.from.c}`);
      });
    }
    return keys;
  }, [legalMoves]);

  const movesForSelected = useMemo(() => {
    if (!selectedCoord) return [];
    return legalMoves.filter(
      (m) => m.from.r === selectedCoord.r && m.from.c === selectedCoord.c
    );
  }, [legalMoves, selectedCoord]);

  const canInteract =
    activeState.status === 'playing' &&
    (mode === 'pass' ||
      (mode === 'ai' && activeState.turn === 'white') ||
      (mode === 'online' && room?.status === 'playing' && activeState.turn === myOwner));

  const submitDraughtsMove = useCallback(
    (move: DraughtsMove) => {
      templeAudio.unlock();
      const withId: DraughtsMove = {
        ...move,
        clientMoveId: `dr-${defaultPlayerId}-${Date.now()}-${move.to.r}-${move.to.c}`,
      };
      if (move.captures.length > 0) {
        templeAudio.playCaptureChime(move.captures.length);
        triggerTempleHaptic(true, [24, 30, 24]);
      } else {
        templeAudio.playStoneClack(move.promotes);
        triggerTempleHaptic(true, 18);
      }

      if (mode === 'online') {
        emit('game:move', { move: withId });
        return;
      }

      const res = applyMove(localState, withId);
      if (res.ok) setLocalState(res.state);
    },
    [defaultPlayerId, emit, localState, mode]
  );

  const handleSquareTap = (r: number, c: number) => {
    if (!canInteract) return;

    // Check if tapped square is a legal destination for currently selected piece
    const destMatches = movesForSelected.filter((m) => m.to.r === r && m.to.c === c);
    if (destMatches.length > 0) {
      // Pick the first (or longest capture) path ending at (r,c)
      const chosen = destMatches.sort((a, b) => b.captures.length - a.captures.length)[0];
      submitDraughtsMove(chosen);
      return;
    }

    // Otherwise check if tapped square has a piece belonging to current turn with legal moves
    const piece = activeState.board[r]?.[c];
    if (piece && piece.owner === activeState.turn) {
      const hasMoves = legalMoves.some((m) => m.from.r === r && m.from.c === c);
      if (hasMoves) {
        setSelectedCoord({ r, c });
        return;
      }
    }
    setSelectedCoord(null);
  };

  const startLocal = (targetMode: 'ai' | 'pass') => {
    rewardedMatchRef.current = '';
    setSelectedCoord(null);
    setLocalState(createInitialDraughtsState({ variant }));
    setMode(targetMode);
  };

  const size = activeState.size;
  const rows = useMemo(() => {
    const arr = Array.from({ length: size }, (_, i) => i);
    return myOwner === 'black' ? [...arr].reverse() : arr;
  }, [myOwner, size]);
  const cols = useMemo(() => {
    const arr = Array.from({ length: size }, (_, i) => i);
    return myOwner === 'black' ? [...arr].reverse() : arr;
  }, [myOwner, size]);

  const counts = useMemo(() => {
    let white = 0;
    let black = 0;
    activeState.board.forEach((row) =>
      row.forEach((cell) => {
        if (cell?.owner === 'white') white++;
        else if (cell?.owner === 'black') black++;
      })
    );
    return { white, black };
  }, [activeState.board]);

  const whiteName =
    mode === 'online' && room
      ? room.seats[0]?.name || 'White'
      : mode === 'pass'
        ? 'Player 1 (White)'
        : defaultPlayerName;
  const blackName =
    mode === 'online' && room
      ? room.seats[1]?.name || 'Waiting...'
      : mode === 'ai'
        ? `Temple Strategist (${difficulty})`
        : 'Player 2 (Obsidian)';

  return (
    <div className="space-y-4">
      <TempleSlowMoBanner
        active={slowMoActive}
        title={
          activeState.winner === 'draw'
            ? 'Match Drawn'
            : `${activeState.winner === 'white' ? whiteName : blackName} Triumphs!`
        }
        subtitle={`Remaining pieces · White ${counts.white} – ${counts.black} Obsidian`}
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
              {activeState.variant === 'international_10x10'
                ? '10×10 International · Flying Kings'
                : '8×8 English · Classic'}
            </p>
            <h2 className="font-display text-lg font-bold text-[#FAFAFA]">
              Temple Draughts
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
            aria-label={soundEnabled ? 'Mute sound FX' : 'Enable sound FX'}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/10 bg-[#14141F] text-[#D4D4D8] hover:text-[#F5C563] cursor-pointer"
          >
            {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {mode === 'lobby' ? (
        <TempleOnlineLobbyPanel
          gameSlug="draughts"
          gameTitle="Temple Draughts"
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
              options: { draughtsVariant: variant },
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
              options: { draughtsVariant: variant },
            });
          }}
          onCancelQuickMatch={() => emit('matchmaking:cancel')}
          onOpenRules={() => setRulesOpen(true)}
          onlineError={errorMsg}
          extraSettingsSlot={
            <div className="space-y-1.5">
              <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
                Board Variant
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setVariant('international_10x10')}
                  className={`min-h-[40px] rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                    variant === 'international_10x10'
                      ? 'border-[#E6A93C] bg-[#E6A93C]/20 text-[#F5C563]'
                      : 'border-white/10 bg-[#13131C] text-[#D4D4D8]'
                  }`}
                >
                  10×10 International (Default)
                </button>
                <button
                  type="button"
                  onClick={() => setVariant('english_8x8')}
                  className={`min-h-[40px] rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                    variant === 'english_8x8'
                      ? 'border-[#E6A93C] bg-[#E6A93C]/20 text-[#F5C563]'
                      : 'border-white/10 bg-[#13131C] text-[#D4D4D8]'
                  }`}
                >
                  8×8 English
                </button>
              </div>
            </div>
          }
        />
      ) : (
        <div className="space-y-4">
          {mode === 'online' && room?.code && (
            <VoiceChatBar voice={voice} roomLabel={`Draughts ${room.code}`} compact />
          )}

          {mode === 'online' && (!room || room.status === 'waiting') && (
            <div className="rounded-2xl border border-[#E6A93C]/40 bg-[#0D0D14] p-5 text-center space-y-2.5">
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#F5C563]">
                {searching ? 'Searching Quick Match...' : `Room ${room?.code || '...'} Open`}
              </p>
              <p className="text-sm text-[#D4D4D8]">
                {searching
                  ? 'Finding a Draughts rival...'
                  : 'Share your 4-letter code so your friend can join.'}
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
            <div className="rounded-3xl border border-[#E6A93C]/35 bg-gradient-to-b from-[#15120D] via-[#0B0B10] to-[#060608] p-3.5 sm:p-5 space-y-4">
              {/* Top Score & Timer Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SpeakingAvatarRing
                    speaking={Boolean(
                      mode === 'online' &&
                        room?.seats[0]?.uid &&
                        voice.speakingMap[room.seats[0].uid]
                    )}
                  >
                    <span className="h-7 w-7 rounded-full border-2 border-[#E6A93C] bg-[#F4F1EA] shadow" />
                  </SpeakingAvatarRing>
                  <div className="text-xs">
                    <p className="font-bold text-[#FAFAFA]">{whiteName}</p>
                    <p className="font-mono text-[10px] text-[#E6A93C] tabular-nums">
                      {counts.white} stones
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 rounded-xl border border-[#E6A93C]/35 bg-[#09090D] px-3 py-1.5 text-xs">
                  <span className="font-bold text-[#F5C563]">
                    {activeState.status === 'finished'
                      ? 'Finished'
                      : activeState.turn === 'white'
                        ? 'White to Move'
                        : 'Obsidian to Move'}
                  </span>
                  {forcedPieceKeys.size > 0 && (
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                      Capture Required
                    </span>
                  )}
                  {mode === 'online' && activeState.status === 'playing' && (
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#FAFAFA] tabular-nums">
                      <Clock className="h-3 w-3 text-[#E6A93C]" />
                      {turnSecondsLeft}s
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <div className="text-right text-xs">
                    <p className="font-bold text-[#FAFAFA]">{blackName}</p>
                    <p className="font-mono text-[10px] text-[#E6A93C] tabular-nums">
                      {counts.black} stones
                    </p>
                  </div>
                  <SpeakingAvatarRing
                    speaking={Boolean(
                      mode === 'online' &&
                        room?.seats[1]?.uid &&
                        voice.speakingMap[room.seats[1].uid]
                    )}
                  >
                    <span className="h-7 w-7 rounded-full border-2 border-[#E6A93C]/65 bg-[#1B1B24] shadow" />
                  </SpeakingAvatarRing>
                </div>
              </div>

              {/* Draw Offer Notification */}
              {activeState.drawOfferedBy && activeState.status === 'playing' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E6A93C]/50 bg-[#E6A93C]/12 px-3.5 py-2 text-xs">
                  <span className="font-semibold text-[#F5C563]">
                    {activeState.drawOfferedBy === 'white' ? whiteName : blackName} offered a draw.
                  </span>
                  {(mode === 'pass' || activeState.drawOfferedBy !== myOwner) && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (mode === 'online') emit('game:draw_respond', { accept: true });
                          else {
                            const res = respondDraughtsDraw(
                              localState,
                              localState.drawOfferedBy === 'white' ? 'black' : 'white',
                              true
                            );
                            if (res.ok) setLocalState(res.state);
                          }
                        }}
                        className="rounded-lg bg-[#E6A93C] px-3 py-1 font-bold text-[#050507] cursor-pointer"
                      >
                        Accept Draw
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (mode === 'online') emit('game:draw_respond', { accept: false });
                          else {
                            const res = respondDraughtsDraw(
                              localState,
                              localState.drawOfferedBy === 'white' ? 'black' : 'white',
                              false
                            );
                            if (res.ok) setLocalState(res.state);
                          }
                        }}
                        className="rounded-lg border border-white/15 bg-[#14141F] px-3 py-1 font-semibold text-[#D4D4D8] cursor-pointer"
                      >
                        Decline
                      </button>
                    </div>
                  )}
                </div>
              )}

              {(noticeMsg || errorMsg) && (
                <p className="text-center text-xs text-[#F5C563]">{errorMsg || noticeMsg}</p>
              )}

              {/* Draughts Square Grid */}
              <div className="mx-auto w-full max-w-[560px] aspect-square overflow-hidden rounded-2xl border-2 border-[#C8881E]/60 shadow-[0_20px_50px_rgba(0,0,0,0.85)]">
                <div
                  className="grid h-full w-full"
                  style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}
                >
                  {rows.map((r) =>
                    cols.map((c) => {
                      const dark = isDarkSquare(r, c);
                      const piece = activeState.board[r]?.[c];
                      const coordKey = `${r},${c}`;
                      const isSelected = selectedCoord?.r === r && selectedCoord?.c === c;
                      const isForced = canInteract && forcedPieceKeys.has(coordKey);
                      const matchingMove = movesForSelected.find(
                        (m) => m.to.r === r && m.to.c === c
                      );
                      const isLastSquare =
                        (activeState.lastMove?.from.r === r && activeState.lastMove?.from.c === c) ||
                        (activeState.lastMove?.to.r === r && activeState.lastMove?.to.c === c);

                      return (
                        <button
                          key={coordKey}
                          type="button"
                          disabled={!dark}
                          onClick={() => handleSquareTap(r, c)}
                          aria-label={`Square ${r + 1},${c + 1}`}
                          className={`relative flex items-center justify-center transition-colors ${
                            dark
                              ? isLastSquare
                                ? 'bg-[#2C2214]'
                                : 'bg-[#17120C]'
                              : 'bg-[#3C3022]'
                          } ${matchingMove ? 'ring-2 ring-inset ring-emerald-400 cursor-pointer' : dark ? 'cursor-pointer' : 'cursor-default'}`}
                        >
                          {matchingMove && !piece && (
                            <span className="h-3.5 w-3.5 rounded-full bg-emerald-400/80 shadow-[0_0_12px_rgba(52,211,153,0.9)]" />
                          )}

                          {piece && (
                            <div
                              className={`flex h-[78%] w-[78%] items-center justify-center rounded-full border-2 transition-transform duration-150 ${
                                piece.owner === 'white'
                                  ? 'border-[#F5C563] bg-gradient-to-b from-[#FAF7F0] to-[#C8BFB0] text-[#784A12]'
                                  : 'border-[#C8881E]/75 bg-gradient-to-b from-[#2A2A35] to-[#0D0D14] text-[#F5C563]'
                              } ${
                                isSelected
                                  ? 'scale-110 ring-2 ring-emerald-400 shadow-[0_0_16px_rgba(52,211,153,0.75)]'
                                  : isForced
                                    ? 'ring-2 ring-[#F5C563] animate-pulse'
                                    : 'shadow-md'
                              }`}
                            >
                              {piece.king && <Crown className="h-[52%] w-[52%]" />}
                            </div>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Action Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={activeState.status !== 'playing' || Boolean(activeState.drawOfferedBy)}
                  onClick={() => {
                    if (mode === 'online') {
                      emit('game:draw_offer');
                    } else if (mode === 'ai') {
                      setLocalState((prev) => ({
                        ...prev,
                        status: 'finished',
                        winner: 'draw',
                        endReason: 'draw_agreed',
                      }));
                    } else {
                      const res = offerDraughtsDraw(localState, localState.turn);
                      if (res.ok) setLocalState(res.state);
                    }
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141F] px-3.5 text-xs font-semibold text-[#D4D4D8] hover:border-[#E6A93C]/50 cursor-pointer disabled:opacity-45"
                >
                  <Handshake className="h-3.5 w-3.5 text-[#E6A93C]" />
                  <span>Offer Draw</span>
                </button>

                {mode !== 'online' && (
                  <button
                    type="button"
                    onClick={() => startLocal(mode === 'pass' ? 'pass' : 'ai')}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141F] px-3.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C]/50 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>New Board</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <TempleVictoryOverlay
        open={showVictoryModal}
        title={
          activeState.winner === 'draw'
            ? 'Honorable Draw'
            : `${activeState.winner === 'white' ? whiteName : blackName} Wins!`
        }
        subtitle={
          activeState.endReason === 'threefold_repetition'
            ? 'Automatic 3-fold repetition draw declared.'
            : activeState.endReason === 'draw_agreed'
              ? 'Players agreed to split the match.'
              : activeState.endReason === 'no_legal_moves'
                ? 'Opponent left with zero legal moves.'
                : activeState.endReason === 'forfeit'
                  ? 'Victory awarded after disconnect timeout.'
                  : 'All enemy pieces cleared from the obsidian board.'
        }
        isWin={activeState.winner === myOwner || (mode === 'pass' && activeState.winner !== 'draw')}
        isDraw={activeState.winner === 'draw'}
        coinsEarned={coinsAwarded}
        statsSummary={[
          { label: 'Mode', value: activeState.variant === 'international_10x10' ? '10×10 Intl' : '8×8 English' },
          { label: 'Total Moves', value: String(activeState.moveCount) },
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
        title="Temple Draughts"
        subtitle="10×10 International (default) & 8×8 English"
        onClose={() => setRulesOpen(false)}
        diagram={
          <svg viewBox="0 0 360 110" className="w-full h-24" aria-label="Draughts rules diagram">
            <rect x="10" y="10" width="340" height="90" rx="12" fill="#14100B" stroke="#E6A93C" strokeOpacity="0.4" />
            <text x="180" y="34" textAnchor="middle" fill="#F5C563" fontSize="11" fontWeight="bold">
              10×10: Max Capture Compulsory · Flying Kings · End-on-Last-Row Crowns
            </text>
            <text x="180" y="60" textAnchor="middle" fill="#D4D4D8" fontSize="10">
              Pieces jump forward OR backward; jumped stones leave only after full chain
            </text>
            <text x="180" y="84" textAnchor="middle" fill="#34D399" fontSize="10">
              8×8 English: Forward-only pieces · Any capture sequence · 1-square Kings
            </text>
          </svg>
        }
        rules={[
          {
            heading: '10×10 International (Default)',
            text: '20 stones per player on dark squares. Normal pieces move diagonally forward, but capture BOTH forward & backward.',
          },
          {
            heading: 'Compulsory Maximum Capture',
            text: 'Whenever captures exist, they are highlighted in gold. In 10×10 you MUST take the sequence capturing the most pieces.',
          },
          {
            heading: 'Crowning & Flying Kings',
            text: 'In 10×10, a piece only crowns if it ENDS its turn on the far row (passing through mid-jump does not crown). Kings glide and capture across any empty diagonal distance.',
          },
          {
            heading: '8×8 English Mode & Draws',
            text: '12 stones each, forward-only move/capture, any capture choice, 1-square kings, and crowning ends the turn. 3-fold repetition triggers a draw.',
          },
        ]}
        tutorial={<DraughtsInteractiveTutorial />}
      />
    </div>
  );
}
