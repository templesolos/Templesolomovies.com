import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Crown,
  Dices,
  Flame,
  Gamepad2,
  Target,
  Trophy,
} from 'lucide-react';
import { loadLocalGameSettings } from '../services/gameSettingsService';
import { loadLudoStats } from '../games/ludo/types';
import { GameCreatorIntroGate } from './GameCreatorIntroGate';
import ludoKeyArt from '../assets/images/arcade_ludo_royal_1796255470447.jpg';
import footballKeyArt from '../assets/images/arcade_football_stadium_1796251492731.jpg';
import blocksKeyArt from '../assets/images/arcade_blocks_monolith_1796251494213.jpg';
import whotKeyArt from '../assets/images/arcade_whot_table_1796251493877.jpg';
import chessKeyArt from '../assets/images/arcade_chess_master_1796251493939.jpg';

const LudoArena = lazy(() =>
  import('../games/ludo/LudoArena').then((m) => ({ default: m.LudoArena }))
);
const FootballArena = lazy(() =>
  import('../games/football/FootballArena').then((m) => ({ default: m.FootballArena }))
);
const TempleBlockDrop = lazy(() =>
  import('../games/blocks/TempleBlockDrop').then((m) => ({ default: m.TempleBlockDrop }))
);
const WhotArena = lazy(() =>
  import('../games/whot/WhotArena').then((m) => ({ default: m.WhotArena }))
);

interface GamesHubProps {
  defaultPlayerId: string;
  defaultPlayerName: string;
  onBackToCinema: () => void;
  onOpenChessLounge: () => void;
}

type ActiveGameTab = 'ludo' | 'football' | 'blocks' | 'whot';

function readInitialArcadeRoute(): { game: ActiveGameTab; roomCode?: string } {
  if (typeof window === 'undefined') return { game: 'ludo' };
  const params = new URLSearchParams(window.location.search);
  const g = params.get('game');
  const room = params.get('room') || undefined;
  if (g === 'football' || g === 'blocks' || g === 'whot' || g === 'ludo') {
    return { game: g, roomCode: room };
  }
  return { game: 'ludo', roomCode: room };
}

function WhotCardTabIcon({ className = 'h-4 w-4 shrink-0' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="6" y="3" width="12" height="17" rx="2.2" />
      <path d="M4 7v11a2.2 2.2 0 0 0 2.2 2.2H15" opacity="0.55" />
      <circle cx="12" cy="11.5" r="2.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

const ARCADE_SHOWCASE = [
  {
    id: 'ludo' as const,
    title: 'Ludo Royal',
    eyebrow: '4P BOARD · BOT · BT · CODE',
    image: ludoKeyArt,
    fallbackGradient: 'from-[#281E0E] via-[#131018] to-[#050507]',
    icon: Dices,
  },
  {
    id: 'football' as const,
    title: '3D Football Shootout',
    eyebrow: '3D STADIUM · BOT & 2P',
    image: footballKeyArt,
    fallbackGradient: 'from-[#0F2418] via-[#0B1218] to-[#050507]',
    icon: Gamepad2,
  },
  {
    id: 'blocks' as const,
    title: 'Temple Block Drop',
    eyebrow: 'ARCADE PUZZLE · GHOST & HOLD',
    image: blocksKeyArt,
    fallbackGradient: 'from-[#221A10] via-[#12101A] to-[#050507]',
    icon: Crown,
  },
  {
    id: 'whot' as const,
    title: 'Nigerian Whot',
    eyebrow: '54-CARD DECK · HOUSE RULES',
    image: whotKeyArt,
    fallbackGradient: 'from-[#0E291C] via-[#18120B] to-[#050507]',
    icon: WhotCardTabIcon,
  },
];

function ShowcaseArtwork({
  src,
  alt,
  fallbackGradient,
}: {
  src: string;
  alt: string;
  fallbackGradient: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`h-full w-full bg-gradient-to-br ${fallbackGradient}`}
        aria-hidden="true"
      />
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="eager"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.05]"
    />
  );
}

interface ArcadePersonalBests {
  ludoWins: number;
  ludoCaptures: number;
  ludoMatches: number;
  footballWins: number;
  footballGoals: number;
  footballBestFreeKick: number;
  blockBestScore: number;
  blockBestLines: number;
  blockGamesPlayed: number;
  whotPresetLabel: string;
  whotDeckSize: number;
  chessDifficultyLabel: string;
}

function readArcadePersonalBests(playerUid: string): ArcadePersonalBests {
  let footballWins = 0;
  let footballGoals = 0;
  let footballBestFreeKick = 0;
  let blockBestScore = 0;
  let blockBestLines = 0;
  let blockGamesPlayed = 0;

  if (typeof window !== 'undefined') {
    try {
      const rawFb = window.localStorage.getItem('tsm_football_profile_v1');
      if (rawFb) {
        const parsed = JSON.parse(rawFb) as {
          wins?: number;
          goals?: number;
          bestFreeKickScore?: number;
        };
        footballWins = Number.isFinite(parsed.wins) ? Number(parsed.wins) : 0;
        footballGoals = Number.isFinite(parsed.goals) ? Number(parsed.goals) : 0;
        footballBestFreeKick = Number.isFinite(parsed.bestFreeKickScore)
          ? Number(parsed.bestFreeKickScore)
          : 0;
      }
    } catch {
      // Ignore malformed football stats
    }

    try {
      const rawBlocks = window.localStorage.getItem('tsm_blockdrop_best_v1');
      if (rawBlocks) {
        const parsed = JSON.parse(rawBlocks) as {
          bestScore?: number;
          bestLines?: number;
          gamesPlayed?: number;
        };
        blockBestScore = Number.isFinite(parsed.bestScore) ? Number(parsed.bestScore) : 0;
        blockBestLines = Number.isFinite(parsed.bestLines) ? Number(parsed.bestLines) : 0;
        blockGamesPlayed = Number.isFinite(parsed.gamesPlayed) ? Number(parsed.gamesPlayed) : 0;
      }
    } catch {
      // Ignore malformed block drop stats
    }
  }

  const ludoStats = loadLudoStats();
  const whotSettings = loadLocalGameSettings(playerUid, 'whot');
  const chessSettings = loadLocalGameSettings(playerUid, 'chess');
  const presetRaw = whotSettings.whotHouseRules?.preset || 'classic';
  const whotPresetLabel = presetRaw.charAt(0).toUpperCase() + presetRaw.slice(1);
  const whotDeckSize = whotSettings.whotHouseRules?.extraWhotCards === false ? 50 : 54;
  const chessDiff = chessSettings.difficulty || 'normal';
  const chessDifficultyLabel = chessDiff.charAt(0).toUpperCase() + chessDiff.slice(1);

  return {
    ludoWins: ludoStats.humanWins,
    ludoCaptures: ludoStats.captures,
    ludoMatches: ludoStats.matchesPlayed,
    footballWins,
    footballGoals,
    footballBestFreeKick,
    blockBestScore,
    blockBestLines,
    blockGamesPlayed,
    whotPresetLabel,
    whotDeckSize,
    chessDifficultyLabel,
  };
}

export function GamesHub({
  defaultPlayerId,
  defaultPlayerName,
  onBackToCinema,
  onOpenChessLounge,
}: GamesHubProps) {
  const [initialRoute] = useState(() => readInitialArcadeRoute());
  const [activeGame, setActiveGame] = useState<ActiveGameTab>(initialRoute.game);
  const [introGateGame, setIntroGateGame] = useState<ActiveGameTab | null>(initialRoute.game);
  const [personalBests, setPersonalBests] = useState<ArcadePersonalBests>(() =>
    readArcadePersonalBests(defaultPlayerId)
  );

  const selectGame = useCallback((game: ActiveGameTab) => {
    setActiveGame(game);
    setIntroGateGame(game);
  }, []);

  const refreshBests = useCallback(() => {
    setPersonalBests(readArcadePersonalBests(defaultPlayerId));
  }, [defaultPlayerId]);

  useEffect(() => {
    refreshBests();
  }, [activeGame, refreshBests]);

  useEffect(() => {
    const onFocusOrStorage = () => refreshBests();
    window.addEventListener('focus', onFocusOrStorage);
    window.addEventListener('storage', onFocusOrStorage);
    return () => {
      window.removeEventListener('focus', onFocusOrStorage);
      window.removeEventListener('storage', onFocusOrStorage);
    };
  }, [refreshBests]);

  const activeShowcaseMeta =
    ARCADE_SHOWCASE.find((g) => g.id === activeGame) || ARCADE_SHOWCASE[0];

  return (
    <section
      id="games-section"
      aria-labelledby="games-hub-heading"
      className="studio-stage-aura min-h-[82vh] w-full max-w-full bg-[#050507]"
    >
      <div className="border-b border-white/[0.08] bg-[#07070B]/85 backdrop-blur-xl">
        <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-[#E6A93C] mb-1">
                <Gamepad2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Temple Cinema Arcade</span>
              </div>
              <h1
                id="games-hub-heading"
                className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#FAFAFA]"
              >
                Games
              </h1>
              <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 max-w-2xl">
                {activeGame === 'ludo'
                  ? 'Ludo Royal Championship — play vs AI bots, Pass & Play, Online Room Codes, Player Search, Bluetooth or Offline P2P.'
                  : activeGame === 'football'
                    ? '3D Penalty Shootout & Free Kick Challenge — play solo vs AI or online 2P with friends.'
                    : activeGame === 'blocks'
                      ? 'Temple Block Drop — fast falling-block puzzle with ghost guide, Hold slot, combos & high scores.'
                      : 'Nigerian Whot — classic 54-card deck (2–4 players) vs AI Bots, Online rooms, or Offline Hotspot / QR.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onOpenChessLounge}
                className="studio-glass min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C]/60 hover:text-[#F5C563] transition-all cursor-pointer whitespace-nowrap"
              >
                <Trophy className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                <span>Chess Lounge</span>
              </button>

              <button
                type="button"
                onClick={onBackToCinema}
                className="studio-btn-gold min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back to Temple Cinema</span>
              </button>
            </div>
          </div>

          {/* Visual 5-Title Key-Art Showcase Switcher */}
          <div
            role="tablist"
            aria-label="Choose arcade game"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5"
          >
            {ARCADE_SHOWCASE.map((game) => {
              const Icon = game.icon;
              const isSelected = activeGame === game.id;
              return (
                <button
                  key={game.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => selectGame(game.id)}
                  className={`group relative overflow-hidden rounded-2xl aspect-[16/9] text-left transition-all duration-300 cursor-pointer border ${
                    isSelected
                      ? 'border-[#E6A93C] ring-1 ring-[#E6A93C]/50 shadow-[0_14px_34px_rgba(230,169,60,0.18)]'
                      : 'border-white/[0.08] hover:border-[#E6A93C]/45 opacity-85 hover:opacity-100'
                  }`}
                >
                  <ShowcaseArtwork
                    src={game.image}
                    alt={`${game.title} key art`}
                    fallbackGradient={game.fallbackGradient}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/55 to-transparent" />
                  {isSelected && (
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#F5C563] to-transparent"
                    />
                  )}
                  <div className="absolute inset-x-3.5 bottom-3 flex items-end justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-[10px] tracking-[0.14em] uppercase text-[#F5C563] truncate">
                        {game.eyebrow}
                      </p>
                      <p className="font-display text-sm sm:text-base font-bold text-[#FAFAFA] truncate">
                        {game.title}
                      </p>
                    </div>
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                        isSelected
                          ? 'bg-[#E6A93C] border-[#F5C563] text-[#050507]'
                          : 'bg-[#050507]/75 border-white/[0.14] text-[#F5C563]'
                      }`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </div>
                </button>
              );
            })}

            {/* 5th Key-Art Card: Grandmaster Chess Launcher */}
            <button
              type="button"
              onClick={onOpenChessLounge}
              className="group relative overflow-hidden rounded-2xl aspect-[16/9] text-left transition-all duration-300 cursor-pointer border border-white/[0.08] hover:border-[#E6A93C]/55 opacity-90 hover:opacity-100"
            >
              <ShowcaseArtwork
                src={chessKeyArt}
                alt="Grandmaster Chess Lounge key art"
                fallbackGradient="from-[#241B12] via-[#121016] to-[#050507]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/55 to-transparent" />
              <div className="absolute inset-x-3.5 bottom-3 flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-[10px] tracking-[0.14em] uppercase text-[#F5C563] truncate">
                    BOARD STRATEGY · BOT &amp; ONLINE
                  </p>
                  <p className="font-display text-sm sm:text-base font-bold text-[#FAFAFA] truncate">
                    Chess Lounge
                  </p>
                </div>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.14] bg-[#050507]/75 text-[#F5C563] group-hover:bg-[#E6A93C] group-hover:text-[#050507] transition-colors">
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
            </button>
          </div>

          {/* Arcade Personal Bests & Live Rule Profiles */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <button
              type="button"
              onClick={() => selectGame('ludo')}
              className={`rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                activeGame === 'ludo'
                  ? 'border-[#E6A93C]/60 bg-[#E6A93C]/10'
                  : 'border-white/[0.08] bg-[#0B0B11] hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
                <span>Ludo Royal</span>
                <Dices className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
              </div>
              <p className="mt-1 font-display text-sm font-bold text-[#FAFAFA] tabular-nums">
                {personalBests.ludoWins} Wins
              </p>
              <p className="text-[11px] text-[#A1A1AA] truncate">
                {personalBests.ludoCaptures} captures · {personalBests.ludoMatches} matches
              </p>
            </button>

            <button
              type="button"
              onClick={() => selectGame('football')}
              className={`rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                activeGame === 'football'
                  ? 'border-[#E6A93C]/60 bg-[#E6A93C]/10'
                  : 'border-white/[0.08] bg-[#0B0B11] hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
                <span>Football Best</span>
                <Target className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
              </div>
              <p className="mt-1 font-display text-sm font-bold text-[#FAFAFA] tabular-nums">
                {personalBests.footballBestFreeKick > 0
                  ? `${personalBests.footballBestFreeKick} pts`
                  : `${personalBests.footballWins}W · ${personalBests.footballGoals}G`}
              </p>
              <p className="text-[11px] text-[#A1A1AA] truncate">
                {personalBests.footballWins} wins · {personalBests.footballGoals} goals
              </p>
            </button>

            <button
              type="button"
              onClick={() => selectGame('blocks')}
              className={`rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                activeGame === 'blocks'
                  ? 'border-[#E6A93C]/60 bg-[#E6A93C]/10'
                  : 'border-white/[0.08] bg-[#0B0B11] hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
                <span>Block Drop Record</span>
                <Flame className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
              </div>
              <p className="mt-1 font-display text-sm font-bold text-[#FAFAFA] tabular-nums">
                {personalBests.blockBestScore.toLocaleString()} pts
              </p>
              <p className="text-[11px] text-[#A1A1AA] truncate">
                {personalBests.blockBestLines} best lines · {personalBests.blockGamesPlayed} runs
              </p>
            </button>

            <button
              type="button"
              onClick={() => selectGame('whot')}
              className={`rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                activeGame === 'whot'
                  ? 'border-[#E6A93C]/60 bg-[#E6A93C]/10'
                  : 'border-white/[0.08] bg-[#0B0B11] hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
                <span>Whot House Rules</span>
                <Crown className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
              </div>
              <p className="mt-1 font-display text-sm font-bold text-[#FAFAFA] truncate">
                {personalBests.whotPresetLabel} Preset
              </p>
              <p className="text-[11px] text-[#A1A1AA] truncate">
                {personalBests.whotDeckSize}-card Nigerian deck
              </p>
            </button>

            <button
              type="button"
              onClick={onOpenChessLounge}
              className="rounded-xl border border-white/[0.08] bg-[#0B0B11] hover:border-[#E6A93C]/55 px-3.5 py-2.5 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
                <span>Grandmaster Chess</span>
                <Trophy className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
              </div>
              <p className="mt-1 font-display text-sm font-bold text-[#FAFAFA] truncate">
                {personalBests.chessDifficultyLabel} Engine
              </p>
              <p className="text-[11px] text-[#E6A93C] truncate">
                Bot &amp; Live Online Rooms
              </p>
            </button>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-[1440px] px-3 py-6 sm:px-6 lg:px-8">
        {introGateGame === activeGame ? (
          <GameCreatorIntroGate
            key={`intro-${activeGame}`}
            gameTitle={activeShowcaseMeta.title}
            eyebrow={activeShowcaseMeta.eyebrow}
            artworkSrc={activeShowcaseMeta.image}
            onEnter={() => setIntroGateGame(null)}
          />
        ) : (
          <Suspense
            fallback={
              <div className="studio-card rounded-2xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="skeleton-shimmer h-6 w-48 rounded-lg" />
                  <div className="skeleton-shimmer h-9 w-28 rounded-xl" />
                </div>
                <div className="skeleton-shimmer h-[360px] w-full rounded-xl" />
              </div>
            }
          >
            {activeGame === 'ludo' ? (
              <LudoArena
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
                initialRoomCode={initialRoute.roomCode}
                onBackToCinema={onBackToCinema}
              />
            ) : activeGame === 'football' ? (
              <FootballArena
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
                onBackToCinema={onBackToCinema}
              />
            ) : activeGame === 'blocks' ? (
              <TempleBlockDrop />
            ) : (
              <WhotArena
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
                onBackToCinema={onBackToCinema}
              />
            )}
          </Suspense>
        )}
      </div>
    </section>
  );
}
