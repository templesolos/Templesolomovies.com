import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Clock,
  RotateCcw,
  Sparkles,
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
import { applyMove, createInitialAyoState, getLegalMoves, pickAiMove } from './engine';
import type { AyoPlayerIndex, AyoRuleVariant, AyoState } from './types';

interface AyoArenaProps {
  defaultPlayerId: string;
  defaultPlayerName: string;
  initialRoomCode?: string;
  onBackToCinema?: () => void;
}

interface OnlineAyoRoom {
  code: string;
  hostUid: string;
  status: 'waiting' | 'playing' | 'finished';
  options: { ayoVariant?: AyoRuleVariant };
  seats: Array<{
    seat: number;
    uid: string;
    name: string;
    connected: boolean;
    isBot: boolean;
  }>;
  turnDeadlineMs: number | null;
  state: AyoState | null;
}

type MatchMode = 'lobby' | 'ai' | 'pass' | 'online';

function AyoSeedCluster({ count, active }: { count: number; active: boolean }) {
  const dots = Math.min(12, count);
  return (
    <div className="flex flex-wrap items-center justify-center gap-1 max-w-[54px] min-h-[26px]">
      {Array.from({ length: dots }, (_, i) => (
        <span
          key={i}
          className={`h-2.5 w-2.5 rounded-full transition-transform duration-150 ${
            active ? 'scale-125' : ''
          } bg-gradient-to-br from-[#FDE68A] via-[#D99B38] to-[#784A12] shadow-[0_1px_3px_rgba(0,0,0,0.85)]`}
        />
      ))}
      {count > 12 && (
        <span className="text-[10px] font-mono font-bold text-[#F5C563]">+{count - 12}</span>
      )}
    </div>
  );
}

function AyoInteractiveTutorial() {
  const [step, setStep] = useState(0);
  const [pits, setPits] = useState([4, 4, 4, 4, 4, 4, 2, 1, 4, 4, 4, 4]);
  const [captured, setCaptured] = useState(0);
  const [msg, setMsg] = useState(
    'Tap your highlighted pit #5 (with 2 seeds) to sow counter-clockwise and land on opponent pit #6 (which has 1 seed -> makes 2) to capture!'
  );

  useEffect(() => {
    if (step === 0) {
      setPits([4, 4, 4, 2, 4, 2, 1, 2, 4, 4, 4, 4]);
      setCaptured(0);
      setMsg(
        'Tap highlighted Pit #5 (has 2 seeds) to sow counter-clockwise into Pit #6 (1 -> 2) and Pit #7 (2 -> 3) for a backward chain capture!'
      );
    }
  }, [step]);

  const handleTutClick = (pitIdx: number) => {
    if (step === 0 && pitIdx === 5) {
      templeAudio.playSeedTok(1);
      window.setTimeout(() => templeAudio.playSeedTok(2), 140);
      window.setTimeout(() => templeAudio.playCaptureChime(2), 300);
      setPits([4, 4, 4, 2, 4, 0, 0, 0, 4, 4, 4, 4]);
      setCaptured(5);
      setMsg('Chain Capture! You dropped into Pit #6 (2) & Pit #7 (3), sweeping all 5 seeds!');
      setStep(1);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs font-medium text-[#F5C563]">{msg}</p>
      <div className="rounded-2xl border border-[#E6A93C]/30 bg-[#14100A] p-3 space-y-2">
        <div className="grid grid-cols-6 gap-1.5">
          {[11, 10, 9, 8, 7, 6].map((idx) => (
            <div
              key={idx}
              className="rounded-xl border border-white/10 bg-[#09090D] py-2 text-center"
            >
              <p className="text-[10px] font-mono text-[#71717A]">#{idx}</p>
              <p className="text-sm font-bold text-[#FAFAFA] tabular-nums">{pits[idx]}</p>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-6 gap-1.5">
          {[0, 1, 2, 3, 4, 5].map((idx) => {
            const highlight = step === 0 && idx === 5;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => handleTutClick(idx)}
                className={`min-h-[54px] rounded-xl border py-2 text-center cursor-pointer transition-all ${
                  highlight
                    ? 'border-[#F5C563] bg-[#E6A93C]/20 ring-2 ring-[#F5C563]/60 animate-pulse'
                    : 'border-white/10 bg-[#0B0B11]'
                }`}
              >
                <p className="text-[10px] font-mono text-[#A1A1AA]">#{idx}</p>
                <p className="text-sm font-bold text-[#F5C563] tabular-nums">{pits[idx]}</p>
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex items-center justify-between text-xs">
        <span className="text-[#D4D4D8] tabular-nums">Captured Store: {captured} seeds</span>
        {step > 0 && (
          <button
            type="button"
            onClick={() => setStep(0)}
            className="rounded-lg border border-[#E6A93C]/40 px-3 py-1 font-semibold text-[#F5C563] cursor-pointer"
          >
            Reset Practice
          </button>
        )}
      </div>
    </div>
  );
}

export function AyoArena({
  defaultPlayerId,
  defaultPlayerName,
  initialRoomCode,
  onBackToCinema,
}: AyoArenaProps) {
  const [mode, setMode] = useState<MatchMode>(initialRoomCode ? 'online' : 'lobby');
  const [difficulty, setDifficulty] = useState<AiDifficulty>('medium');
  const [variant, setVariant] = useState<AyoRuleVariant>('oware_abapa');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [rulesOpen, setRulesOpen] = useState(false);

  const [localState, setLocalState] = useState<AyoState>(() =>
    createInitialAyoState({ variant: 'oware_abapa' })
  );
  const [displayPits, setDisplayPits] = useState<number[]>(() => localState.pits);
  const [animPitIdx, setAnimPitIdx] = useState<number | null>(null);
  const [isAnimating, setIsAnimating] = useState(false);
  const [eventBanner, setEventBanner] = useState<string | null>(null);
  const [slowMoActive, setSlowMoActive] = useState(false);
  const [showVictoryModal, setShowVictoryModal] = useState(false);
  const [coinsAwarded, setCoinsAwarded] = useState(0);

  const animTimersRef = useRef<number[]>([]);
  const lastMoveKeyRef = useRef<string>('');
  const rewardedMatchRef = useRef<string>('');

  const {
    connected,
    searching,
    room,
    errorMsg,
    noticeMsg,
    emit,
    leaveRoom,
  } = useTempleGameSocket<OnlineAyoRoom>({
    namespace: 'ayo',
    enabled: mode === 'lobby' || mode === 'online',
    playerId: defaultPlayerId,
    playerName: defaultPlayerName,
    initialRoomCode,
  });

  const turnSecondsLeft = useDeadlineCountdown(room?.turnDeadlineMs ?? null);

  const activeState: AyoState = useMemo(() => {
    if (mode === 'online' && room?.state) return room.state;
    return localState;
  }, [localState, mode, room?.state]);

  const mySeat: AyoPlayerIndex = useMemo(() => {
    if (mode === 'online' && room) {
      const idx = room.seats.findIndex((s) => s.uid === defaultPlayerId);
      return (idx === 1 ? 1 : 0) as AyoPlayerIndex;
    }
    return 0;
  }, [defaultPlayerId, mode, room]);

  const voice = useGameVoiceChat({
    enabled: mode === 'online' && Boolean(room?.code),
    gameType: 'ayo',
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

  const clearAnimTimers = useCallback(() => {
    animTimersRef.current.forEach((id) => window.clearTimeout(id));
    animTimersRef.current = [];
  }, []);

  useEffect(() => clearAnimTimers, [clearAnimTimers]);

  // Animate seed drops one-by-one whenever lastMove advances
  useEffect(() => {
    const moveKey = `${activeState.moveCount}-${activeState.lastMove?.pitIndex ?? 'init'}`;
    if (moveKey === lastMoveKeyRef.current) return;
    lastMoveKeyRef.current = moveKey;
    clearAnimTimers();

    const lm = activeState.lastMove;
    if (!lm || lm.sowPath.length === 0) {
      setDisplayPits([...activeState.pits]);
      setAnimPitIdx(null);
      setIsAnimating(false);
      return;
    }

    // Reconstruct pre-sow snapshot by stepping backward cleanly
    const simulated = [...activeState.pits];
    // For captures, put captured seeds visually on board before clearing at drop end
    lm.capturedPits.forEach((pIdx) => {
      // approximate visual pulse; exact final pits settle right after sow loop
      simulated[pIdx] = Math.max(simulated[pIdx], 2);
    });

    const seedTotal = lm.sowPath.length;
    setIsAnimating(true);

    // Start visual pits by removing seeds from origin & rewinding sow increments
    const startPits = [...activeState.pits];
    lm.sowPath.forEach((idx) => {
      if (!lm.capturedPits.includes(idx)) {
        startPits[idx] = Math.max(0, startPits[idx] - 1);
      }
    });
    startPits[lm.pitIndex] = seedTotal;
    setDisplayPits(startPits);

    const stepMs = Math.min(135, Math.max(70, Math.floor(900 / Math.max(1, seedTotal))));
    const running = [...startPits];
    running[lm.pitIndex] = 0;

    lm.sowPath.forEach((pitIdx, i) => {
      const tId = window.setTimeout(() => {
        running[pitIdx] = (running[pitIdx] || 0) + 1;
        setDisplayPits([...running]);
        setAnimPitIdx(pitIdx);
        templeAudio.playSeedTok(i);
      }, (i + 1) * stepMs);
      animTimersRef.current.push(tId);
    });

    const settleId = window.setTimeout(() => {
      setDisplayPits([...activeState.pits]);
      setAnimPitIdx(null);
      setIsAnimating(false);
      if (lm.capturedCount > 0) {
        templeAudio.playCaptureChime(lm.capturedCount > 3 ? 2 : 1);
        triggerTempleHaptic(true, [22, 35, 22]);
        setEventBanner(`Captured ${lm.capturedCount} seeds!`);
      } else if (lm.grandSlamBlocked) {
        setEventBanner('Grand Slam protection — 0 seeds captured.');
      }
    }, (seedTotal + 1) * stepMs + 40);
    animTimersRef.current.push(settleId);
  }, [activeState, clearAnimTimers]);

  // Victory + Slow Motion finale
  useEffect(() => {
    if (activeState.status !== 'finished') {
      setShowVictoryModal(false);
      setSlowMoActive(false);
      return;
    }

    const matchSignature = `${mode}-${room?.code || 'local'}-${activeState.moveCount}`;
    if (rewardedMatchRef.current === matchSignature) return;
    rewardedMatchRef.current = matchSignature;

    const isDraw = activeState.winner === 'draw';
    const isHumanWin =
      !isDraw &&
      (mode === 'pass'
        ? activeState.winner !== null
        : activeState.winner === mySeat);

    const award = awardMatchTempleCoins({
      uid: defaultPlayerId,
      gameId: 'ayo',
      outcome: isDraw ? 'draw' : isHumanWin ? 'win' : 'loss',
      online: mode === 'online',
      scoreValue: activeState.stores[mySeat],
    });
    setCoinsAwarded(award.delta);

    setSlowMoActive(true);
    templeAudio.playWinCelebration();
    triggerTempleHaptic(true, [40, 50, 80]);

    const t = window.setTimeout(() => {
      setSlowMoActive(false);
      setShowVictoryModal(true);
    }, 1350);
    return () => window.clearTimeout(t);
  }, [activeState.moveCount, activeState.status, activeState.stores, activeState.winner, defaultPlayerId, mode, mySeat, room?.code]);

  // AI turn trigger
  useEffect(() => {
    if (mode !== 'ai' || activeState.status !== 'playing' || activeState.turn !== 1 || isAnimating) {
      return;
    }
    const timer = window.setTimeout(() => {
      const botMove = pickAiMove(localState, difficulty);
      if (!botMove) return;
      const res = applyMove(localState, {
        ...botMove,
        clientMoveId: `ai-${Date.now()}`,
      });
      if (res.ok) {
        setLocalState(res.state);
      }
    }, 750);
    return () => window.clearTimeout(timer);
  }, [activeState.status, activeState.turn, difficulty, isAnimating, localState, mode]);

  const legalMoves = useMemo(
    () => getLegalMoves(activeState, activeState.turn),
    [activeState]
  );
  const legalPitSet = useMemo(() => new Set(legalMoves.map((m) => m.pitIndex)), [legalMoves]);

  const canHumanInteract =
    activeState.status === 'playing' &&
    !isAnimating &&
    (mode === 'pass' ||
      (mode === 'ai' && activeState.turn === 0) ||
      (mode === 'online' && room?.status === 'playing' && activeState.turn === mySeat));

  const handlePitTap = (pitIndex: number) => {
    templeAudio.unlock();
    if (!canHumanInteract || !legalPitSet.has(pitIndex)) return;
    const moveId = `ayo-${defaultPlayerId}-${Date.now()}-${pitIndex}`;

    if (mode === 'online') {
      emit('game:move', {
        move: { player: mySeat, pitIndex, clientMoveId: moveId },
      });
      return;
    }

    const res = applyMove(localState, {
      player: localState.turn,
      pitIndex,
      clientMoveId: moveId,
    });
    if (res.ok) {
      setEventBanner(null);
      setLocalState(res.state);
    } else {
      setEventBanner(res.error);
    }
  };

  const startLocal = (targetMode: 'ai' | 'pass') => {
    clearAnimTimers();
    lastMoveKeyRef.current = '';
    rewardedMatchRef.current = '';
    setEventBanner(null);
    setLocalState(createInitialAyoState({ variant }));
    setMode(targetMode);
  };

  const seat0Name =
    mode === 'online' && room
      ? room.seats[0]?.name || 'South'
      : mode === 'pass'
        ? 'Player 1 (South)'
        : defaultPlayerName;
  const seat1Name =
    mode === 'online' && room
      ? room.seats[1]?.name || 'Waiting...'
      : mode === 'ai'
        ? `Temple Oracle (${difficulty})`
        : 'Player 2 (North)';

  const topPits = mySeat === 0 ? [11, 10, 9, 8, 7, 6] : [5, 4, 3, 2, 1, 0];
  const bottomPits = mySeat === 0 ? [0, 1, 2, 3, 4, 5] : [6, 7, 8, 9, 10, 11];
  const topOwner: AyoPlayerIndex = mySeat === 0 ? 1 : 0;
  const bottomOwner: AyoPlayerIndex = mySeat;

  return (
    <div className="space-y-4">
      <TempleSlowMoBanner
        active={slowMoActive}
        title={
          activeState.winner === 'draw'
            ? '24 – 24 Deadlock Draw!'
            : `${activeState.winner === 0 ? seat0Name : seat1Name} Claims the Board!`
        }
        subtitle={`${activeState.stores[0]} – ${activeState.stores[1]} Captured Seeds`}
      />

      {/* Top Arena Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E6A93C]/25 bg-[#09090F] px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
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
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#E6A93C]">
              Oware Abapa · 48 Seeds
            </p>
            <h2 className="font-display text-lg font-bold text-[#FAFAFA] truncate">
              Temple Ayo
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
          gameSlug="ayo"
          gameTitle="Temple Ayo"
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
              options: { ayoVariant: variant },
            });
          }}
          onJoinOnlineRoom={(code) => {
            setMode('online');
            emit('room:join', {
              code,
              uid: defaultPlayerId,
              playerName: defaultPlayerName,
            });
          }}
          onQuickMatch={() => {
            setMode('online');
            emit('matchmaking:join', {
              uid: defaultPlayerId,
              playerName: defaultPlayerName,
              options: { ayoVariant: variant },
            });
          }}
          onCancelQuickMatch={() => emit('matchmaking:cancel')}
          onOpenRules={() => setRulesOpen(true)}
          onlineError={errorMsg}
          extraSettingsSlot={
            <div className="space-y-1.5">
              <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
                Rule Variant
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setVariant('oware_abapa')}
                  className={`min-h-[40px] rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                    variant === 'oware_abapa'
                      ? 'border-[#E6A93C] bg-[#E6A93C]/20 text-[#F5C563]'
                      : 'border-white/10 bg-[#13131C] text-[#D4D4D8]'
                  }`}
                >
                  Oware Abapa (Official)
                </button>
                <button
                  type="button"
                  onClick={() => setVariant('ayo_temple_four')}
                  className={`min-h-[40px] rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                    variant === 'ayo_temple_four'
                      ? 'border-[#E6A93C] bg-[#E6A93C]/20 text-[#F5C563]'
                      : 'border-white/10 bg-[#13131C] text-[#D4D4D8]'
                  }`}
                >
                  Temple 2/3/4 Capture
                </button>
              </div>
            </div>
          }
        />
      ) : (
        <div className="space-y-4">
          {mode === 'online' && room?.code && (
            <VoiceChatBar
              voice={voice}
              roomLabel={`Ayo Room ${room.code}`}
              compact
            />
          )}

          {mode === 'online' && (!room || room.status === 'waiting') && (
            <div className="rounded-2xl border border-[#E6A93C]/40 bg-[#0D0D14] p-5 text-center space-y-3">
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#F5C563]">
                {searching ? 'Searching Quick Match...' : `Room ${room?.code || '...'} Ready`}
              </p>
              <p className="text-sm text-[#D4D4D8]">
                {searching
                  ? 'Matching you with an online Temple Ayo challenger...'
                  : 'Share the room code above so Player 2 can join.'}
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
            <div className="rounded-3xl border border-[#E6A93C]/35 bg-gradient-to-b from-[#17120C] via-[#0B0B10] to-[#060608] p-4 sm:p-6 shadow-[0_24px_65px_rgba(0,0,0,0.8)] space-y-5">
              {/* Opponent + Self HUD Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <SpeakingAvatarRing
                    speaking={Boolean(
                      mode === 'online' &&
                        room?.seats[topOwner]?.uid &&
                        voice.speakingMap[room.seats[topOwner].uid]
                    )}
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-[#19161E] font-mono text-xs font-bold text-[#F5C563]">
                      {topOwner === 0 ? 'P1' : 'P2'}
                    </div>
                  </SpeakingAvatarRing>
                  <div>
                    <p className="text-sm font-bold text-[#FAFAFA]">
                      {topOwner === 0 ? seat0Name : seat1Name}
                    </p>
                    <p className="text-[11px] font-mono text-[#E6A93C] tabular-nums">
                      Store: {activeState.stores[topOwner]} / 25
                    </p>
                  </div>
                </div>

                {/* Turn Status & Timer */}
                <div className="flex items-center gap-2 rounded-xl border border-[#E6A93C]/35 bg-[#0A0A0E] px-3.5 py-2 text-xs">
                  <Sparkles className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
                  <span className="font-bold text-[#FAFAFA]">
                    {activeState.status === 'finished'
                      ? 'Match Complete'
                      : activeState.turn === bottomOwner
                        ? 'Your Turn — Pick a Pit'
                        : `${activeState.turn === 0 ? seat0Name : seat1Name}'s Turn`}
                  </span>
                  {mode === 'online' && activeState.status === 'playing' && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#E6A93C]/15 px-2 py-0.5 font-mono text-[11px] font-bold text-[#F5C563] tabular-nums">
                      <Clock className="h-3 w-3" />
                      {turnSecondsLeft}s
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2.5">
                  <div className="text-right">
                    <p className="text-sm font-bold text-[#FAFAFA]">
                      {bottomOwner === 0 ? seat0Name : seat1Name}
                    </p>
                    <p className="text-[11px] font-mono text-[#E6A93C] tabular-nums">
                      Store: {activeState.stores[bottomOwner]} / 25
                    </p>
                  </div>
                  <SpeakingAvatarRing
                    speaking={Boolean(
                      mode === 'online' &&
                        room?.seats[bottomOwner]?.uid &&
                        voice.speakingMap[room.seats[bottomOwner].uid]
                    )}
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[#E6A93C]/50 bg-[#231B0E] font-mono text-xs font-bold text-[#F5C563]">
                      YOU
                    </div>
                  </SpeakingAvatarRing>
                </div>
              </div>

              {(eventBanner || noticeMsg || errorMsg) && (
                <div className="rounded-xl border border-[#E6A93C]/30 bg-[#E6A93C]/10 px-3.5 py-2 text-center text-xs font-medium text-[#F5C563]">
                  {errorMsg || eventBanner || noticeMsg}
                </div>
              )}

              {/* Carved Obsidian & Gold Ayo Board */}
              <div className="rounded-3xl border-2 border-[#C8881E]/45 bg-gradient-to-b from-[#23180D] via-[#18110A] to-[#120D08] p-3 sm:p-5 shadow-inner">
                <div className="flex flex-col md:flex-row items-stretch gap-3">
                  {/* Top/Left Opponent Store */}
                  <div className="flex md:w-24 flex-row md:flex-col items-center justify-between md:justify-center gap-2 rounded-2xl border border-[#E6A93C]/30 bg-[#0A0806]/85 p-3">
                    <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
                      {topOwner === 0 ? 'South' : 'North'}
                    </span>
                    <span className="font-display text-2xl font-extrabold text-[#F5C563] tabular-nums">
                      {activeState.stores[topOwner]}
                    </span>
                    <span className="text-[10px] text-[#71717A]">Captured</span>
                  </div>

                  {/* 2x6 Carved Pits */}
                  <div className="flex-1 space-y-3">
                    {/* Opponent Row */}
                    <div className="grid grid-cols-6 gap-1.5 sm:gap-2.5">
                      {topPits.map((pitIdx) => {
                        const count = displayPits[pitIdx] ?? 0;
                        const canTapTop =
                          mode === 'pass' &&
                          canHumanInteract &&
                          legalPitSet.has(pitIdx);
                        const activePulse = animPitIdx === pitIdx;
                        return (
                          <button
                            key={pitIdx}
                            type="button"
                            disabled={!canTapTop}
                            onClick={() => handlePitTap(pitIdx)}
                            className={`relative flex min-h-[82px] sm:min-h-[96px] flex-col items-center justify-between rounded-2xl border p-2 transition-all ${
                              activePulse
                                ? 'border-[#F5C563] bg-[#E6A93C]/25 scale-[1.03]'
                                : canTapTop
                                  ? 'border-[#E6A93C]/70 bg-[#1B130B] hover:border-[#F5C563] cursor-pointer shadow-[0_0_16px_rgba(230,169,60,0.2)]'
                                  : 'border-white/[0.1] bg-[#0B0806]/85 cursor-default'
                            }`}
                          >
                            <span className="text-[10px] font-mono text-[#71717A]">#{pitIdx + 1}</span>
                            <AyoSeedCluster count={count} active={activePulse} />
                            <span className="font-display text-sm font-extrabold text-[#FAFAFA] tabular-nums">
                              {count}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Player Row */}
                    <div className="grid grid-cols-6 gap-1.5 sm:gap-2.5">
                      {bottomPits.map((pitIdx) => {
                        const count = displayPits[pitIdx] ?? 0;
                        const legal = canHumanInteract && legalPitSet.has(pitIdx);
                        const activePulse = animPitIdx === pitIdx;
                        return (
                          <button
                            key={pitIdx}
                            type="button"
                            disabled={!legal}
                            onClick={() => handlePitTap(pitIdx)}
                            className={`relative flex min-h-[84px] sm:min-h-[98px] flex-col items-center justify-between rounded-2xl border p-2 transition-all ${
                              activePulse
                                ? 'border-[#F5C563] bg-[#E6A93C]/25 scale-[1.03]'
                                : legal
                                  ? 'border-[#E6A93C]/80 bg-[#241A0F] hover:border-[#FDE68A] hover:-translate-y-0.5 cursor-pointer shadow-[0_0_18px_rgba(230,169,60,0.22)]'
                                  : 'border-white/[0.08] bg-[#0B0806]/80 opacity-65 cursor-not-allowed'
                            }`}
                          >
                            <span className="font-display text-base font-extrabold text-[#F5C563] tabular-nums">
                              {count}
                            </span>
                            <AyoSeedCluster count={count} active={activePulse} />
                            <span className="text-[10px] font-mono text-[#A1A1AA]">
                              Pit {pitIdx + 1}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Bottom/Right Player Store */}
                  <div className="flex md:w-24 flex-row md:flex-col items-center justify-between md:justify-center gap-2 rounded-2xl border border-[#E6A93C]/45 bg-[#0A0806]/85 p-3">
                    <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#F5C563]">
                      {bottomOwner === 0 ? 'South' : 'North'}
                    </span>
                    <span className="font-display text-2xl font-extrabold text-[#F5C563] tabular-nums">
                      {activeState.stores[bottomOwner]}
                    </span>
                    <span className="text-[10px] text-[#A1A1AA]">Captured</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A1AA]">
                <span>
                  Variant:{' '}
                  <strong className="text-[#FAFAFA]">
                    {activeState.variant === 'oware_abapa' ? 'Oware Abapa' : 'Temple 2/3/4'}
                  </strong>{' '}
                  · Move #{activeState.moveCount}
                </span>
                {mode !== 'online' && (
                  <button
                    type="button"
                    onClick={() => startLocal(mode === 'pass' ? 'pass' : 'ai')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141E] px-3 py-1.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C]/50 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Restart Match</span>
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
            ? 'Honor Draw (24 – 24)'
            : activeState.winner === mySeat || mode === 'pass'
              ? `${activeState.winner === 0 ? seat0Name : seat1Name} Wins!`
              : `${seat1Name} Wins!`
        }
        subtitle={
          activeState.endReason === 'starvation_sweep'
            ? 'Remaining seeds swept cleanly under feeding rule.'
            : activeState.endReason === 'endless_loop_sweep'
              ? 'Endless seed cycle resolved by dividing remaining pits.'
              : activeState.endReason === 'forfeit'
                ? 'Victory awarded after opponent disconnect timeout.'
                : 'First to 25+ captured seeds takes the Temple crown.'
        }
        isWin={activeState.winner === mySeat || (mode === 'pass' && activeState.winner !== 'draw')}
        isDraw={activeState.winner === 'draw'}
        coinsEarned={coinsAwarded}
        statsSummary={[
          { label: seat0Name, value: `${activeState.stores[0]} seeds` },
          { label: seat1Name, value: `${activeState.stores[1]} seeds` },
        ]}
        onPlayAgain={() => {
          setShowVictoryModal(false);
          if (mode === 'online') {
            emit('game:rematch');
          } else {
            startLocal(mode === 'pass' ? 'pass' : 'ai');
          }
        }}
        onBackToLobby={() => {
          setShowVictoryModal(false);
          if (mode === 'online') leaveRoom();
          setMode('lobby');
        }}
      />

      <TempleRulesModal
        open={rulesOpen}
        title="Ayo (Oware Abapa)"
        subtitle="Sow 48 seeds counter-clockwise & chain-capture 2 or 3"
        onClose={() => setRulesOpen(false)}
        diagram={
          <svg viewBox="0 0 360 120" className="w-full h-28" aria-label="Ayo sowing and capture diagram">
            <rect x="8" y="8" width="344" height="104" rx="14" fill="#17110B" stroke="#E6A93C" strokeOpacity="0.45" />
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <g key={`top-${i}`}>
                <circle cx={42 + i * 55} cy="36" r="16" fill="#0B0806" stroke={i >= 4 ? '#F5C563' : '#3F3F46'} />
                <text x={42 + i * 55} y="40" textAnchor="middle" fill="#FAFAFA" fontSize="11" fontWeight="bold">
                  {i === 5 ? '2' : i === 4 ? '3' : '4'}
                </text>
              </g>
            ))}
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <g key={`bot-${i}`}>
                <circle cx={42 + i * 55} cy="84" r="16" fill="#23180D" stroke={i === 5 ? '#34D399' : '#E6A93C'} strokeOpacity="0.6" />
                <text x={42 + i * 55} y="88" textAnchor="middle" fill="#F5C563" fontSize="11" fontWeight="bold">
                  {i === 5 ? '0' : '4'}
                </text>
              </g>
            ))}
            <path d="M 317 66 C 335 55, 335 45, 317 38" fill="none" stroke="#34D399" strokeWidth="2.5" />
            <text x="180" y="63" textAnchor="middle" fill="#F5C563" fontSize="9">
              Counter-clockwise sowing → Backwards chain capture (2 or 3)
            </text>
          </svg>
        }
        rules={[
          {
            heading: 'Sowing & 12+ Skip',
            text: 'Pick any non-empty pit on your side and drop 1 seed per pit counter-clockwise. If a pit holds 12+ seeds, skip the starting pit on lap 2.',
          },
          {
            heading: 'Backward Chain Capture',
            text: 'If your last seed lands on an opponent pit and makes it 2 or 3 seeds, capture it — then keep capturing consecutive 2s or 3s going backwards.',
          },
          {
            heading: 'Grand Slam & Feeding',
            text: 'A Grand Slam (capturing ALL opponent seeds) is allowed but captures 0. If opponent has 0 seeds, you must feed them if any move can reach their side.',
          },
          {
            heading: '25 Seeds to Win',
            text: 'First player to 25 captured seeds wins. 24–24 is a draw. Endless loops divide remaining board seeds.',
          },
        ]}
        tutorial={<AyoInteractiveTutorial />}
      />
    </div>
  );
}
