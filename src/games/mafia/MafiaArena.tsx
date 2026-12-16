import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Clock,
  Eye,
  EyeOff,
  Flame,
  Gavel,
  Globe,
  HeartPulse,
  Lock,
  Moon,
  RotateCcw,
  Search,
  ShieldAlert,
  Skull,
  Sun,
  UserMinus,
  Users,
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
  areAllNightActionsSubmitted,
  createMafiaGame,
  fillBotDayVotes,
  fillBotNightActions,
  sanitizePublicMafiaState,
} from './engine';
import type { MafiaGameState, MafiaRole, PublicMafiaState } from './types';

interface MafiaArenaProps {
  defaultPlayerId: string;
  defaultPlayerName: string;
  initialRoomCode?: string;
  onBackToCinema?: () => void;
}

interface OnlineMafiaRoom {
  code: string;
  hostUid: string;
  isPublic: boolean;
  status: 'waiting' | 'playing' | 'finished';
  options: { nightSeconds: number; discussionSeconds: number; voteSeconds: number };
  members: Array<{
    uid: string;
    name: string;
    seat: number;
    connected: boolean;
    isBot: boolean;
  }>;
  phaseDeadlineMs: number | null;
  forceMuted: boolean;
  forceMuteReason: string | null;
  state: PublicMafiaState | null;
}

type MatchMode = 'lobby' | 'ai' | 'online';

const ROLE_META: Record<MafiaRole, { title: string; accent: string; desc: string }> = {
  mafia: {
    title: 'Temple Mafia',
    accent: 'text-rose-400 border-rose-500/45 bg-rose-950/30',
    desc: 'Secretly pick one victim each night. Blend in by day until Mafia equal or outnumber townsfolk.',
  },
  doctor: {
    title: 'Temple Doctor',
    accent: 'text-emerald-400 border-emerald-500/45 bg-emerald-950/30',
    desc: 'Choose one living player each night to shield from Mafia assassination.',
  },
  detective: {
    title: 'Temple Detective',
    accent: 'text-sky-400 border-sky-500/45 bg-sky-950/30',
    desc: 'Investigate one player each night to learn whether they are Mafia or Innocent.',
  },
  villager: {
    title: 'Temple Citizen',
    accent: 'text-[#F5C563] border-[#E6A93C]/45 bg-[#E6A93C]/10',
    desc: 'Listen closely during day voice discussions and vote to exile the Mafia.',
  },
};

function MafiaInteractiveTutorial() {
  const [step, setStep] = useState<'night' | 'day'>('night');
  return (
    <div className="space-y-3">
      <p className="text-xs font-medium text-[#F5C563]">
        {step === 'night'
          ? 'NIGHT PHASE: All voices are auto-muted! As Detective, tap Suspect #3 to reveal their allegiance privately.'
          : 'DAY VOICE PHASE: Dawn revealed someone was saved! Voices unlock so living players debate & cast votes (ties spare everyone).'}
      </p>
      <div className="grid grid-cols-3 gap-2">
        {[1, 2, 3].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => {
              if (step === 'night' && n === 3) {
                templeAudio.playTempleGong(true);
                setStep('day');
              }
            }}
            className={`min-h-[54px] rounded-xl border p-2 text-xs font-bold ${
              step === 'night' && n === 3
                ? 'border-sky-400 bg-sky-500/15 text-sky-200 cursor-pointer animate-pulse'
                : 'border-white/10 bg-[#12121A] text-[#FAFAFA]'
            }`}
          >
            {step === 'day' && n === 3 ? 'Suspect #3 (MAFIA!)' : `Citizen #${n}`}
          </button>
        ))}
      </div>
      {step === 'day' && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setStep('night')}
            className="rounded-lg border border-[#E6A93C]/40 px-3 py-1 text-xs font-semibold text-[#F5C563] cursor-pointer"
          >
            Reset Practice
          </button>
        </div>
      )}
    </div>
  );
}

export function MafiaArena({
  defaultPlayerId,
  defaultPlayerName,
  initialRoomCode,
  onBackToCinema,
}: MafiaArenaProps) {
  const [mode, setMode] = useState<MatchMode>(initialRoomCode ? 'online' : 'lobby');
  const [offlineCount, setOfflineCount] = useState(7);
  const [discussionSec, setDiscussionSec] = useState(45);
  const [isPublicRoom, setIsPublicRoom] = useState(true);
  const [joinCode, setJoinCode] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [roleRevealed, setRoleRevealed] = useState(true);

  const [localState, setLocalState] = useState<MafiaGameState | null>(null);
  const [slowMoActive, setSlowMoActive] = useState(false);
  const [showVictoryModal, setShowVictoryModal] = useState(false);
  const [coinsAwarded, setCoinsAwarded] = useState(0);
  const rewardedMatchRef = useRef('');
  const prevPhaseRef = useRef('');

  const {
    connected,
    room,
    publicRooms,
    errorMsg,
    noticeMsg,
    emit,
    leaveRoom,
  } = useTempleGameSocket<OnlineMafiaRoom>({
    namespace: 'mafia',
    enabled: mode === 'lobby' || mode === 'online',
    playerId: defaultPlayerId,
    playerName: defaultPlayerName,
    initialRoomCode,
  });

  const phaseSecondsLeft = useDeadlineCountdown(room?.phaseDeadlineMs ?? null);

  const publicState: PublicMafiaState | null = useMemo(() => {
    if (mode === 'online') return room?.state || null;
    if (localState) return sanitizePublicMafiaState(localState, defaultPlayerId);
    return null;
  }, [defaultPlayerId, localState, mode, room?.state]);

  const amAlive = useMemo(() => {
    return publicState?.players.find((p) => p.uid === defaultPlayerId)?.alive ?? true;
  }, [defaultPlayerId, publicState?.players]);

  const computedForceMuted =
    mode === 'online'
      ? Boolean(room?.forceMuted)
      : Boolean(publicState && (publicState.phase === 'night' || !amAlive));

  const computedMuteReason =
    mode === 'online'
      ? room?.forceMuteReason || undefined
      : publicState?.phase === 'night'
        ? 'Night falls — all voices silenced'
        : !amAlive
          ? 'Eliminated spectators are muted'
          : undefined;

  const voice = useGameVoiceChat({
    enabled: mode === 'online' && Boolean(room?.code),
    gameType: 'mafia',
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
    forceMuted: computedForceMuted,
    forceMuteReason: computedMuteReason,
  });

  useEffect(() => {
    templeAudio.setMuted(!soundEnabled);
  }, [soundEnabled]);

  // Phase chime SFX
  useEffect(() => {
    if (!publicState) return;
    const key = `${publicState.round}-${publicState.phase}`;
    if (key === prevPhaseRef.current) return;
    prevPhaseRef.current = key;
    if (publicState.phase === 'night') templeAudio.playTempleGong(true);
    else if (publicState.phase === 'day_discuss') templeAudio.playTempleGong(false);
  }, [publicState]);

  // Victory cinema sequence
  useEffect(() => {
    if (!publicState || publicState.phase !== 'finished') {
      setShowVictoryModal(false);
      setSlowMoActive(false);
      return;
    }
    const sig = `${mode}-${room?.code || 'local'}-${publicState.round}-${publicState.winner}`;
    if (rewardedMatchRef.current === sig) return;
    rewardedMatchRef.current = sig;

    const myFaction = publicState.myRole === 'mafia' ? 'mafia' : 'villagers';
    const isWin = publicState.winner === myFaction;
    const res = awardMatchTempleCoins({
      uid: defaultPlayerId,
      gameId: 'mafia',
      outcome: isWin ? 'win' : 'loss',
      online: mode === 'online',
    });
    setCoinsAwarded(res.delta);

    setSlowMoActive(true);
    templeAudio.playWinCelebration();
    triggerTempleHaptic(true, [50, 60, 100]);
    const t = window.setTimeout(() => {
      setSlowMoActive(false);
      setShowVictoryModal(true);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [defaultPlayerId, mode, publicState, room?.code]);

  // Offline AI progression
  useEffect(() => {
    if (mode !== 'ai' || !localState || localState.phase === 'finished') return;
    if (localState.phase === 'night') {
      const myRole = localState.roles[defaultPlayerId];
      const humanAlive = localState.players.find((p) => p.uid === defaultPlayerId)?.alive;
      const needsHuman =
        humanAlive &&
        ((myRole === 'mafia' && !localState.nightKillVotes[defaultPlayerId]) ||
          (myRole === 'doctor' && !localState.doctorSaveTarget) ||
          (myRole === 'detective' && !localState.detectiveInspectTarget));
      if (needsHuman) return;

      const t = window.setTimeout(() => {
        let next = fillBotNightActions(localState, true);
        if (areAllNightActionsSubmitted(next) || myRole === 'villager' || !humanAlive) {
          const adv = applyMove(next, { type: 'advance_phase', playerUid: 'system' });
          if (adv.ok) next = adv.state;
        }
        setLocalState(next);
      }, 950);
      return () => window.clearTimeout(t);
    }

    if (localState.phase === 'day_vote') {
      const humanAlive = localState.players.find((p) => p.uid === defaultPlayerId)?.alive;
      if (humanAlive && !localState.dayVotes[defaultPlayerId]) return;
      const t = window.setTimeout(() => {
        const next = fillBotDayVotes(localState, true);
        setLocalState(next);
      }, 950);
      return () => window.clearTimeout(t);
    }
  }, [defaultPlayerId, localState, mode]);

  const startOfflineMatch = () => {
    rewardedMatchRef.current = '';
    const botNames = [
      'Amina',
      'Chidi',
      'Zuri',
      'Tariq',
      'Nadia',
      'Kofi',
      'Sora',
      'Darius',
      'Yara',
      'Kael',
      'Imani',
    ];
    const players = [
      { uid: defaultPlayerId, name: defaultPlayerName, isBot: false },
      ...Array.from({ length: offlineCount - 1 }, (_, i) => ({
        uid: `mafia-bot-${i + 1}`,
        name: botNames[i] || `Bot ${i + 1}`,
        isBot: true,
      })),
    ];
    setLocalState(createMafiaGame({ players, discussionSeconds: discussionSec }));
    setRoleRevealed(true);
    setMode('ai');
  };

  const dispatchMove = (move: Record<string, unknown>) => {
    templeAudio.unlock();
    if (mode === 'online') {
      emit('game:move', { move });
      return;
    }
    if (!localState) return;
    const res = applyMove(localState, { ...move, playerUid: defaultPlayerId } as never);
    if (res.ok) setLocalState(res.state);
  };

  const roleInfo = publicState?.myRole ? ROLE_META[publicState.myRole] : null;
  const isHost = room?.hostUid === defaultPlayerId;

  return (
    <div className="space-y-4">
      <TempleSlowMoBanner
        active={slowMoActive}
        title={
          publicState?.winner === 'villagers'
            ? 'The Temple Is Purified — Citizens Win!'
            : 'Shadows Conquer the Temple — Mafia Win!'
        }
        subtitle="Preparing full cast identity reveal..."
      />

      {/* Header */}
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
              5–12 Players · Voice Social Deduction
            </p>
            <h2 className="font-display text-lg font-bold text-[#FAFAFA]">
              Temple Mafia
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
          {/* Offline Practice vs AI */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B11] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Flame className="h-4 w-4 text-[#E6A93C]" />
                <h3 className="font-display text-base font-bold text-[#FAFAFA]">
                  Offline Deduction Arena (vs AI Bots)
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
            <div className="space-y-2">
              <div className="flex justify-between text-xs text-[#A1A1AA]">
                <span>Total Players (5–12)</span>
                <span className="font-mono font-bold text-[#F5C563]">{offlineCount} Players</span>
              </div>
              <input
                type="range"
                min={5}
                max={12}
                value={offlineCount}
                onChange={(e) => setOfflineCount(Number(e.target.value))}
                className="w-full accent-[#E6A93C]"
              />
            </div>
            <button
              type="button"
              onClick={startOfflineMatch}
              className="studio-btn-gold min-h-[46px] w-full rounded-xl text-xs font-bold cursor-pointer"
            >
              Start {offlineCount}-Player Offline Match
            </button>
          </div>

          {/* Online Private + Public Rooms */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B11] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[#E6A93C]" />
                <h3 className="font-display text-base font-bold text-[#FAFAFA]">
                  Online Voice Rooms (5–12 Players)
                </h3>
              </div>
              <span className={`text-[11px] font-semibold ${connected ? 'text-emerald-400' : 'text-amber-400'}`}>
                {connected ? 'Server Ready' : 'Connecting...'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-[#D4D4D8]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPublicRoom}
                  onChange={(e) => setIsPublicRoom(e.target.checked)}
                  className="accent-[#E6A93C]"
                />
                <span>Public Room (visible in lobby)</span>
              </label>
              <select
                value={discussionSec}
                onChange={(e) => setDiscussionSec(Number(e.target.value))}
                className="rounded-lg border border-white/10 bg-[#07070B] px-2.5 py-1.5 text-xs text-[#FAFAFA]"
              >
                <option value={30}>30s Discuss</option>
                <option value={45}>45s Discuss</option>
                <option value={75}>75s Discuss</option>
                <option value={120}>120s Discuss</option>
              </select>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => {
                  setMode('online');
                  emit('room:create', {
                    uid: defaultPlayerId,
                    playerName: defaultPlayerName,
                    isPublic: isPublicRoom,
                    options: { discussionSeconds: discussionSec },
                  });
                }}
                className="studio-btn-gold min-h-[44px] flex-1 rounded-xl px-4 text-xs font-bold cursor-pointer"
              >
                Create Mafia Room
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
                  Public Mafia Lobbies
                </p>
                {publicRooms.map((r) => (
                  <div
                    key={r.code}
                    className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#12121A] px-3 py-2 text-xs"
                  >
                    <span>
                      <strong>{r.hostName}&apos;s Temple</strong> ·{' '}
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
                      Enter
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
            <VoiceChatBar voice={voice} roomLabel={`Mafia ${room.code}`} compact />
          )}

          {/* Waiting Room with Host Kick & Fill Bots */}
          {mode === 'online' && (!room || room.status === 'waiting') && (
            <div className="rounded-3xl border border-[#E6A93C]/35 bg-[#0D0D14] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#F5C563]">
                    Room {room?.code || '...'} · {room?.isPublic ? 'Public' : 'Private'}
                  </p>
                  <p className="text-sm font-bold text-[#FAFAFA]">
                    Players Joined: {room?.members.length || 1} / 12 (Min 5)
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {isHost && (
                    <>
                      <button
                        type="button"
                        onClick={() => emit('room:fill_bots', { targetCount: 6 })}
                        className="min-h-[40px] rounded-xl border border-white/15 bg-[#151520] px-3.5 text-xs font-semibold text-[#FAFAFA] cursor-pointer"
                      >
                        Fill to 6 with Bots
                      </button>
                      <button
                        type="button"
                        disabled={(room?.members.length || 0) < 5}
                        onClick={() => emit('room:start')}
                        className="studio-btn-gold min-h-[40px] rounded-xl px-4 text-xs font-bold cursor-pointer disabled:opacity-45"
                      >
                        Start Temple Mafia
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

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {room?.members.map((m) => (
                  <div
                    key={m.uid}
                    className="flex items-center justify-between rounded-xl border border-white/10 bg-[#14141E] px-3 py-2 text-xs"
                  >
                    <span className="font-semibold text-[#FAFAFA] truncate">
                      {m.name} {m.uid === room.hostUid ? '(Host)' : m.isBot ? '(Bot)' : ''}
                    </span>
                    {isHost && m.uid !== defaultPlayerId && (
                      <button
                        type="button"
                        onClick={() => emit('room:kick', { targetUid: m.uid })}
                        title={`Kick ${m.name}`}
                        className="rounded-lg border border-rose-500/40 px-2 py-1 text-[10px] font-bold text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                      >
                        <UserMinus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Active Temple Mafia Match */}
          {publicState && (
            <div className="rounded-3xl border border-[#E6A93C]/35 bg-gradient-to-b from-[#171112] via-[#0B0B10] to-[#060608] p-4 sm:p-6 space-y-4">
              {/* Phase Banner */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0A0A0F] px-4 py-3">
                <div className="flex items-center gap-2.5">
                  {publicState.phase === 'night' ? (
                    <Moon className="h-5 w-5 text-sky-400" />
                  ) : publicState.phase === 'day_discuss' ? (
                    <Sun className="h-5 w-5 text-[#F5C563]" />
                  ) : (
                    <Gavel className="h-5 w-5 text-rose-400" />
                  )}
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#E6A93C]">
                      Round {publicState.round} · {publicState.aliveCount} Alive
                    </p>
                    <p className="font-display text-base font-bold text-[#FAFAFA]">
                      {publicState.phase === 'night'
                        ? 'Night Falls — Voices Silenced'
                        : publicState.phase === 'day_discuss'
                          ? 'Day Discussion — Speak & Deduce'
                          : publicState.phase === 'day_vote'
                            ? 'Council Vote — Choose Who to Exile'
                            : 'Final Verdict Revealed'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {computedForceMuted && (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-200">
                      <Lock className="h-3 w-3" />
                      Mic Locked
                    </span>
                  )}
                  {mode === 'online' && publicState.phase !== 'finished' && (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-[#E6A93C]/40 bg-[#E6A93C]/10 px-3 py-1 font-mono text-xs font-bold text-[#F5C563] tabular-nums">
                      <Clock className="h-3.5 w-3.5" />
                      {phaseSecondsLeft}s
                    </span>
                  )}
                </div>
              </div>

              {/* Secret Role Card (Strictly Only Viewer's Role) */}
              {roleInfo && (
                <div className={`rounded-2xl border p-3.5 ${roleInfo.accent}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="h-4 w-4 shrink-0" />
                      <span className="text-xs font-bold uppercase tracking-wider">
                        Secret Role: {roleRevealed ? roleInfo.title : 'HIDDEN'}
                      </span>
                      {!amAlive && (
                        <span className="rounded bg-black/50 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                          SPECTATOR (ELIMINATED)
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setRoleRevealed((r) => !r)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/35 px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                    >
                      {roleRevealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      <span>{roleRevealed ? 'Hide Card' : 'Peek Role'}</span>
                    </button>
                  </div>
                  {roleRevealed && (
                    <div className="mt-1.5 space-y-1 text-xs opacity-95">
                      <p>{roleInfo.desc}</p>
                      {publicState.myRole === 'mafia' && publicState.fellowMafiaUids.length > 1 && (
                        <p className="font-semibold text-rose-200">
                          Fellow Mafia:{' '}
                          {publicState.players
                            .filter((p) => publicState.fellowMafiaUids.includes(p.uid))
                            .map((p) => p.name)
                            .join(', ')}
                        </p>
                      )}
                      {publicState.myDetectiveChecks.length > 0 && (
                        <p className="font-semibold text-sky-200">
                          Investigation Log:{' '}
                          {publicState.myDetectiveChecks
                            .map(
                              (c) =>
                                `${c.targetName}: ${c.isMafia ? 'MAFIA!' : 'Innocent'}`
                            )
                            .join(' · ')}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Dawn / Council Announcement */}
              {publicState.lastAnnouncement && (
                <div className="rounded-2xl border border-[#E6A93C]/35 bg-[#120F0A] px-4 py-3 text-xs">
                  <p className="font-bold text-[#F5C563]">{publicState.lastAnnouncement.headline}</p>
                  <p className="mt-0.5 text-[#D4D4D8]">{publicState.lastAnnouncement.detail}</p>
                </div>
              )}

              {/* Player Roster Grid with Night / Day Action Buttons */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                {publicState.players.map((p) => {
                  const isMe = p.uid === defaultPlayerId;
                  const fellowMafia =
                    publicState.myRole === 'mafia' && publicState.fellowMafiaUids.includes(p.uid);
                  const voteCount = Object.values(publicState.dayVotes).filter(
                    (v) => v === p.uid
                  ).length;
                  const iVotedFor = publicState.dayVotes[defaultPlayerId] === p.uid;
                  const myNightTarget = publicState.myNightActionTarget === p.uid;

                  const canMafiaKill =
                    amAlive &&
                    publicState.phase === 'night' &&
                    publicState.myRole === 'mafia' &&
                    p.alive &&
                    !fellowMafia;
                  const canDocSave =
                    amAlive &&
                    publicState.phase === 'night' &&
                    publicState.myRole === 'doctor' &&
                    p.alive;
                  const canDetCheck =
                    amAlive &&
                    publicState.phase === 'night' &&
                    publicState.myRole === 'detective' &&
                    p.alive &&
                    !isMe;
                  const canDayVote =
                    amAlive && publicState.phase === 'day_vote' && p.alive && !isMe;

                  return (
                    <div
                      key={p.uid}
                      className={`flex flex-col justify-between gap-2 rounded-2xl border p-3 transition-colors ${
                        !p.alive
                          ? 'border-white/[0.06] bg-[#09090D] opacity-55'
                          : myNightTarget || iVotedFor
                            ? 'border-[#F5C563] bg-[#E6A93C]/12'
                            : 'border-white/10 bg-[#111119]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <SpeakingAvatarRing
                          speaking={p.alive && Boolean(voice.speakingMap[p.uid])}
                          muted={!p.alive || publicState.phase === 'night'}
                        >
                          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#1B1B26] font-mono text-xs font-bold text-[#F5C563]">
                            {p.alive ? p.name.slice(0, 2).toUpperCase() : <Skull className="h-4 w-4 text-rose-400" />}
                          </div>
                        </SpeakingAvatarRing>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-[#FAFAFA]">
                            {p.name} {isMe ? '(You)' : ''}
                          </p>
                          <p className="text-[10px] font-mono text-[#A1A1AA]">
                            {!p.alive
                              ? 'Eliminated'
                              : fellowMafia
                                ? 'Mafia Ally'
                                : publicState.revealedRoles?.[p.uid]
                                  ? ROLE_META[publicState.revealedRoles[p.uid]].title
                                  : 'Alive'}
                          </p>
                        </div>
                      </div>

                      {canMafiaKill && (
                        <button
                          type="button"
                          onClick={() => dispatchMove({ type: 'night_kill', targetUid: p.uid })}
                          className="min-h-[34px] inline-flex items-center justify-center gap-1 rounded-lg bg-rose-600/85 px-2 text-[11px] font-bold text-white cursor-pointer"
                        >
                          <Skull className="h-3 w-3" />
                          <span>{myNightTarget ? 'Targeted' : 'Eliminate'}</span>
                        </button>
                      )}
                      {canDocSave && (
                        <button
                          type="button"
                          onClick={() => dispatchMove({ type: 'night_save', targetUid: p.uid })}
                          className="min-h-[34px] inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600/85 px-2 text-[11px] font-bold text-white cursor-pointer"
                        >
                          <HeartPulse className="h-3 w-3" />
                          <span>{myNightTarget ? 'Protected' : 'Save'}</span>
                        </button>
                      )}
                      {canDetCheck && (
                        <button
                          type="button"
                          onClick={() => dispatchMove({ type: 'night_check', targetUid: p.uid })}
                          className="min-h-[34px] inline-flex items-center justify-center gap-1 rounded-lg bg-sky-600/85 px-2 text-[11px] font-bold text-white cursor-pointer"
                        >
                          <Search className="h-3 w-3" />
                          <span>{myNightTarget ? 'Checked' : 'Inspect'}</span>
                        </button>
                      )}
                      {canDayVote && (
                        <button
                          type="button"
                          onClick={() => dispatchMove({ type: 'day_vote', targetUid: p.uid })}
                          className={`min-h-[34px] inline-flex items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-bold cursor-pointer ${
                            iVotedFor
                              ? 'bg-[#E6A93C] text-[#050507]'
                              : 'border border-white/15 bg-[#1B1B28] text-[#FAFAFA]'
                          }`}
                        >
                          <Gavel className="h-3 w-3" />
                          <span>Vote ({voteCount})</span>
                        </button>
                      )}
                      {!canDayVote && publicState.phase === 'day_vote' && p.alive && (
                        <span className="text-center font-mono text-[10px] text-[#A1A1AA]">
                          {voteCount} vote(s)
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Phase Action Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3">
                {publicState.phase === 'day_discuss' && amAlive && (
                  <button
                    type="button"
                    onClick={() => {
                      if (mode === 'ai') dispatchMove({ type: 'advance_phase' });
                      else dispatchMove({ type: 'ready_for_vote' });
                    }}
                    className="studio-btn-gold min-h-[42px] inline-flex items-center gap-2 rounded-xl px-4 text-xs font-bold cursor-pointer"
                  >
                    <Users className="h-4 w-4" />
                    <span>
                      {mode === 'ai'
                        ? 'Proceed to Council Vote'
                        : `Ready to Vote (${publicState.readyToVoteUids.length})`}
                    </span>
                  </button>
                )}

                {publicState.phase === 'day_vote' && amAlive && (
                  <button
                    type="button"
                    onClick={() => dispatchMove({ type: 'day_vote', targetUid: 'skip' })}
                    className="min-h-[42px] rounded-xl border border-white/15 bg-[#14141F] px-4 text-xs font-semibold text-[#D4D4D8] cursor-pointer"
                  >
                    Skip Vote
                  </button>
                )}

                {mode === 'online' && isHost && publicState.phase !== 'finished' && (
                  <button
                    type="button"
                    onClick={() => dispatchMove({ type: 'advance_phase' })}
                    className="min-h-[40px] rounded-xl border border-[#E6A93C]/40 bg-[#E6A93C]/10 px-3.5 text-xs font-semibold text-[#F5C563] cursor-pointer"
                  >
                    Host: Advance Phase
                  </button>
                )}

                {mode !== 'online' && (
                  <button
                    type="button"
                    onClick={startOfflineMatch}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141F] px-3.5 text-xs font-semibold text-[#FAFAFA] cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>New Cast</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Dramatic Role Reveal Cinema Victory Modal */}
      <TempleVictoryOverlay
        open={showVictoryModal}
        title={
          publicState?.winner === 'villagers'
            ? 'Citizens Victory!'
            : 'Mafia Victory!'
        }
        subtitle={publicState?.winReason || 'Full Temple Mafia cast revealed.'}
        isWin={
          Boolean(publicState) &&
          publicState!.winner === (publicState!.myRole === 'mafia' ? 'mafia' : 'villagers')
        }
        coinsEarned={coinsAwarded}
        onPlayAgain={() => {
          setShowVictoryModal(false);
          if (mode === 'online') emit('game:rematch');
          else startOfflineMatch();
        }}
        onBackToLobby={() => {
          setShowVictoryModal(false);
          if (mode === 'online') leaveRoom();
          setLocalState(null);
          setMode('lobby');
        }}
      >
        {publicState?.revealedRoles && (
          <div className="max-h-40 overflow-y-auto rounded-2xl border border-[#E6A93C]/30 bg-[#0A0A10] p-3 text-left space-y-1.5">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#E6A93C]">
              Full Identity Reveal
            </p>
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              {publicState.players.map((p) => {
                const role = publicState.revealedRoles![p.uid];
                return (
                  <div key={p.uid} className="flex justify-between rounded-lg bg-[#14141E] px-2.5 py-1">
                    <span className="truncate font-semibold text-[#FAFAFA]">{p.name}</span>
                    <span className={role === 'mafia' ? 'text-rose-400 font-bold' : 'text-[#F5C563]'}>
                      {ROLE_META[role]?.title.replace('Temple ', '')}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </TempleVictoryOverlay>

      <TempleRulesModal
        open={rulesOpen}
        title="Temple Mafia"
        subtitle="5–12 Players · Secret Roles · Voice Discussion"
        onClose={() => setRulesOpen(false)}
        diagram={
          <svg viewBox="0 0 360 90" className="w-full h-22" aria-label="Temple Mafia cycle diagram">
            <rect x="8" y="8" width="344" height="74" rx="12" fill="#130E12" stroke="#E6A93C" strokeOpacity="0.4" />
            <text x="180" y="34" textAnchor="middle" fill="#F5C563" fontSize="11" fontWeight="bold">
              NIGHT (Mics Muted) → DAWN REPORT → DAY VOICE DEBATE → COUNCIL VOTE
            </text>
            <text x="180" y="60" textAnchor="middle" fill="#D4D4D8" fontSize="10">
              Eliminated players become muted spectators · Tie vote exiles no one!
            </text>
          </svg>
        }
        rules={[
          {
            heading: 'Secret Roles & Secrecy',
            text: 'About 1 in 4 players is Mafia (only Mafia see each other). Plus 1 Doctor, 1 Detective, and Villagers. Never sent to other phones.',
          },
          {
            heading: 'Night Phase (Muted)',
            text: 'All mics lock automatically. Mafia pick a target, Doctor saves one soul, Detective checks one player for Mafia allegiance.',
          },
          {
            heading: 'Day Voice Debate & Vote',
            text: 'Voices unlock for living players to debate who the Mafia are, then vote. Ties spare everyone.',
          },
          {
            heading: 'Victory Conditions',
            text: 'Citizens win when all Mafia are eliminated. Mafia win as soon as they equal or outnumber remaining citizens.',
          },
        ]}
        tutorial={<MafiaInteractiveTutorial />}
      />
    </div>
  );
}
