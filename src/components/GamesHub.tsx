import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CircleDot,
  Coins,
  Crown,
  Dices,
  Flame,
  Gamepad2,
  Grid3x3,
  Layers,
  Moon,
  Paintbrush,
  Share2,
  Sparkles,
  Target,
  Trophy,
} from 'lucide-react';
import { buildPublicShareUrl } from '../utils/appUpdater';
import { loadLocalGameSettings } from '../services/gameSettingsService';
import {
  loadTempleWallet,
  subscribeTempleWallet,
  type TempleCoinsWallet,
} from '../services/templeCoinsService';
import { loadLudoStats } from '../games/ludo/types';
import { TempleWalletBadge } from '../games/shared/TempleMatchOverlays';
import { GameCreatorIntroGate } from './GameCreatorIntroGate';
import ludoKeyArt from '../assets/images/arcade_ludo_royal_1796255470447.jpg';
import footballKeyArt from '../assets/images/arcade_football_stadium_1796251492731.jpg';
import blocksKeyArt from '../assets/images/arcade_blocks_monolith_1796251494213.jpg';
import whotKeyArt from '../assets/images/arcade_whot_table_1796251493877.jpg';
import chessKeyArt from '../assets/images/arcade_chess_master_1796251493939.jpg';
import ayoKeyArt from '../assets/images/arcade_ayo_temple_1796941945349.jpg';
import draughtsKeyArt from '../assets/images/arcade_draughts_temple_1796941945926.jpg';
import dominoesKeyArt from '../assets/images/arcade_dominoes_temple_1796941946057.jpg';
import poolKeyArt from '../assets/images/arcade_pool_temple_1796941947489.jpg';
import mafiaKeyArt from '../assets/images/arcade_mafia_temple_1796941946907.jpg';
import drawGuessKeyArt from '../assets/images/arcade_draw_guess_temple_1796941946765.jpg';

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
const AyoArena = lazy(() =>
  import('../games/ayo/AyoArena').then((m) => ({ default: m.AyoArena }))
);
const DraughtsArena = lazy(() =>
  import('../games/draughts/DraughtsArena').then((m) => ({ default: m.DraughtsArena }))
);
const DominoesArena = lazy(() =>
  import('../games/dominoes/DominoesArena').then((m) => ({ default: m.DominoesArena }))
);
const PoolArena = lazy(() =>
  import('../games/pool/PoolArena').then((m) => ({ default: m.PoolArena }))
);
const MafiaArena = lazy(() =>
  import('../games/mafia/MafiaArena').then((m) => ({ default: m.MafiaArena }))
);
const DrawGuessArena = lazy(() =>
  import('../games/drawguess/DrawGuessArena').then((m) => ({ default: m.DrawGuessArena }))
);

interface GamesHubProps {
  defaultPlayerId: string;
  defaultPlayerName: string;
  onBackToCinema: () => void;
  onOpenChessLounge: () => void;
}

type ActiveGameTab =
  | 'ludo'
  | 'football'
  | 'blocks'
  | 'whot'
  | 'ayo'
  | 'draughts'
  | 'dominoes'
  | 'pool'
  | 'mafia'
  | 'drawguess';

function readInitialArcadeRoute(): { game: ActiveGameTab; roomCode?: string } {
  if (typeof window === 'undefined') return { game: 'ludo' };
  const params = new URLSearchParams(window.location.search);
  const g = params.get('game');
  const room = params.get('room') || undefined;
  if (
    g === 'football' ||
    g === 'blocks' ||
    g === 'whot' ||
    g === 'ludo' ||
    g === 'ayo' ||
    g === 'draughts' ||
    g === 'dominoes' ||
    g === 'pool' ||
    g === 'mafia' ||
    g === 'drawguess'
  ) {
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
  {
    id: 'ayo' as const,
    title: 'Temple Ayo',
    eyebrow: 'OWARE ABAPA · 48 SEEDS · 1V1',
    image: ayoKeyArt,
    fallbackGradient: 'from-[#2A1B0E] via-[#140E09] to-[#050507]',
    icon: Sparkles,
  },
  {
    id: 'draughts' as const,
    title: 'Temple Draughts',
    eyebrow: '10×10 INTL & 8×8 ENGLISH',
    image: draughtsKeyArt,
    fallbackGradient: 'from-[#201912] via-[#100E14] to-[#050507]',
    icon: Grid3x3,
  },
  {
    id: 'dominoes' as const,
    title: 'Temple Dominoes',
    eyebrow: '2–4P · BLOCK · DRAW · TEAMS',
    image: dominoesKeyArt,
    fallbackGradient: 'from-[#0E2419] via-[#15120C] to-[#050507]',
    icon: Layers,
  },
  {
    id: 'pool' as const,
    title: '8-Ball Pool',
    eyebrow: '1V1 BILLIARDS · SPIN & CALL',
    image: poolKeyArt,
    fallbackGradient: 'from-[#0B2E1E] via-[#0F1215] to-[#050507]',
    icon: CircleDot,
  },
  {
    id: 'mafia' as const,
    title: 'Temple Mafia',
    eyebrow: '5–12P VOICE SOCIAL DEDUCTION',
    image: mafiaKeyArt,
    fallbackGradient: 'from-[#271014] via-[#120D14] to-[#050507]',
    icon: Moon,
  },
  {
    id: 'drawguess' as const,
    title: 'Draw & Guess',
    eyebrow: '3–10P SKETCH · 80S SPRINT',
    image: drawGuessKeyArt,
    fallbackGradient: 'from-[#22170E] via-[#12101A] to-[#050507]',
    icon: Paintbrush,
  },
];

const GAME_DESCRIPTIONS: Record<ActiveGameTab, string> = {
  ludo: 'Ludo Royal Championship — play vs AI bots, Pass & Play, Online Room Codes, Player Search, Bluetooth or Offline P2P.',
  football: '3D Penalty Shootout & Free Kick Challenge — play solo vs AI or online 2P with friends.',
  blocks: 'Temple Block Drop — fast falling-block puzzle with ghost guide, Hold slot, combos & high scores.',
  whot: 'Nigerian Whot — classic 54-card deck (2–4 players) vs AI Bots, Online rooms, or Offline Hotspot / QR.',
  ayo: 'Temple Ayo (Oware Abapa) — sow 48 seeds counter-clockwise, chain-capture 2 or 3, Grand Slam & feeding rules vs AI or Live 1v1.',
  draughts: 'Temple Draughts — 10×10 International (flying kings, max capture) & 8×8 English with draw offers, AI bots, Pass & Play, and 1v1 Voice.',
  dominoes: 'Temple Dominoes — Double-Six set for 2–4 players in Block, Draw, or 4P Team mode with snaking boards & secret hands.',
  pool: 'Temple 8-Ball Pool — 60fps deterministic 2D physics, drag aim line, spin English, ball-in-hand fouls & called 8-ball pockets.',
  mafia: 'Temple Mafia — 5–12 player social deduction with night auto-muted voice, private role secrecy, Doctor saves, Detective checks & cinema reveal.',
  drawguess: 'Draw & Guess — 3–10 players sketching & guessing in 80-second rounds with progressive hints, AI doodles & live voice chat.',
};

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
  const [introGateGame, setIntroGateGame] = useState<ActiveGameTab | null>(
    initialRoute.roomCode ? null : initialRoute.game
  );
  const [personalBests, setPersonalBests] = useState<ArcadePersonalBests>(() =>
    readArcadePersonalBests(defaultPlayerId)
  );
  const [wallet, setWallet] = useState<TempleCoinsWallet>(() =>
    loadTempleWallet(defaultPlayerId)
  );

  const [copiedInvite, setCopiedInvite] = useState(false);

  const selectGame = useCallback((game: ActiveGameTab) => {
    setActiveGame(game);
    setIntroGateGame(game);
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('view', 'games');
        url.searchParams.set('game', game);
        if (initialRoute.game !== game) {
          url.searchParams.delete('room');
        }
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      } catch {
        // Ignore history API errors
      }
    }
  }, [initialRoute.game]);

  const handleShareGameInvite = useCallback(async () => {
    const shareParams: Record<string, string> = { view: 'games', game: activeGame };
    if (initialRoute.game === activeGame && initialRoute.roomCode) {
      shareParams.room = initialRoute.roomCode;
    }
    const shareUrl = buildPublicShareUrl(shareParams, '/');
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Play ${activeGame.toUpperCase()} on Temple Cinema Arcade`,
          text: 'Jump into our game room on Temple Cinema!',
          url: shareUrl,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    let copied = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 2200);
    }
  }, [activeGame, initialRoute.game, initialRoute.roomCode]);

  const refreshBests = useCallback(() => {
    setPersonalBests(readArcadePersonalBests(defaultPlayerId));
    setWallet(loadTempleWallet(defaultPlayerId));
  }, [defaultPlayerId]);

  useEffect(() => {
    refreshBests();
    return subscribeTempleWallet(defaultPlayerId, setWallet);
  }, [activeGame, defaultPlayerId, refreshBests]);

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

  const roomCodeForActiveGame =
    initialRoute.game === activeGame ? initialRoute.roomCode : undefined;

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
                {GAME_DESCRIPTIONS[activeGame]}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <TempleWalletBadge playerId={defaultPlayerId} />

              <button
                type="button"
                onClick={() => void handleShareGameInvite()}
                aria-label="Share 1-tap game invite link"
                className="studio-glass min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C]/60 hover:text-[#F5C563] transition-all cursor-pointer whitespace-nowrap"
              >
                {copiedInvite ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span className="text-emerald-300">Invite Copied</span>
                  </>
                ) : (
                  <>
                    <Share2 className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                    <span>Invite Link</span>
                  </>
                )}
              </button>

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

          {/* Visual 11-Title Key-Art Showcase Switcher */}
          <div
            role="tablist"
            aria-label="Choose arcade game"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-3.5"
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
                      : 'border-white/[0.1] hover:border-[#E6A93C]/55 opacity-95 hover:opacity-100'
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
                      <p className="font-mono text-[9px] tracking-[0.13em] uppercase text-[#F5C563] truncate">
                        {game.eyebrow}
                      </p>
                      <p className="font-display text-sm font-bold text-[#FAFAFA] truncate">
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

            {/* Grandmaster Chess Launcher */}
            <button
              type="button"
              onClick={onOpenChessLounge}
              className="group relative overflow-hidden rounded-2xl aspect-[16/9] text-left transition-all duration-300 cursor-pointer border border-white/[0.1] hover:border-[#E6A93C]/55 opacity-95 hover:opacity-100"
            >
              <ShowcaseArtwork
                src={chessKeyArt}
                alt="Grandmaster Chess Lounge key art"
                fallbackGradient="from-[#241B12] via-[#121016] to-[#050507]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/55 to-transparent" />
              <div className="absolute inset-x-3.5 bottom-3 flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-[9px] tracking-[0.13em] uppercase text-[#F5C563] truncate">
                    BOARD STRATEGY · BOT &amp; ONLINE
                  </p>
                  <p className="font-display text-sm font-bold text-[#FAFAFA] truncate">
                    Chess Lounge
                  </p>
                </div>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.14] bg-[#050507]/75 text-[#F5C563] group-hover:bg-[#E6A93C] group-hover:text-[#050507] transition-colors">
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
            </button>
          </div>

          {/* Arcade Personal Bests & Live Records */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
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
                <span>Block Drop</span>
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
                <span>Whot Rules</span>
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
              onClick={() => selectGame('ayo')}
              className="rounded-xl border border-white/[0.08] bg-[#0B0B11] hover:border-[#E6A93C]/55 px-3.5 py-2.5 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
                <span>Temple Coins</span>
                <Coins className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
              </div>
              <p className="mt-1 font-display text-sm font-bold text-[#F5C563] tabular-nums">
                {wallet.balance.toLocaleString()} Coins
              </p>
              <p className="text-[11px] text-[#A1A1AA] truncate">
                Streak: {wallet.winStreak} · {wallet.records.ayo.wins + wallet.records.draughts.wins + wallet.records.dominoes.wins + wallet.records.pool.wins + wallet.records.mafia.wins + wallet.records.drawguess.wins} new wins
              </p>
            </button>

            <button
              type="button"
              onClick={onOpenChessLounge}
              className="rounded-xl border border-white/[0.08] bg-[#0B0B11] hover:border-[#E6A93C]/55 px-3.5 py-2.5 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
                <span>Chess Lounge</span>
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
                initialRoomCode={roomCodeForActiveGame}
                onBackToCinema={onBackToCinema}
              />
            ) : activeGame === 'football' ? (
              <FootballArena
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
                onBackToCinema={onBackToCinema}
              />
            ) : activeGame === 'blocks' ? (
              <TempleBlockDrop
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
              />
            ) : activeGame === 'whot' ? (
              <WhotArena
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
                onBackToCinema={onBackToCinema}
              />
            ) : activeGame === 'ayo' ? (
              <AyoArena
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
                initialRoomCode={roomCodeForActiveGame}
                onBackToCinema={onBackToCinema}
              />
            ) : activeGame === 'draughts' ? (
              <DraughtsArena
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
                initialRoomCode={roomCodeForActiveGame}
                onBackToCinema={onBackToCinema}
              />
            ) : activeGame === 'dominoes' ? (
              <DominoesArena
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
                initialRoomCode={roomCodeForActiveGame}
                onBackToCinema={onBackToCinema}
              />
            ) : activeGame === 'pool' ? (
              <PoolArena
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
                initialRoomCode={roomCodeForActiveGame}
                onBackToCinema={onBackToCinema}
              />
            ) : activeGame === 'mafia' ? (
              <MafiaArena
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
                initialRoomCode={roomCodeForActiveGame}
                onBackToCinema={onBackToCinema}
              />
            ) : (
              <DrawGuessArena
                defaultPlayerId={defaultPlayerId}
                defaultPlayerName={defaultPlayerName}
                initialRoomCode={roomCodeForActiveGame}
                onBackToCinema={onBackToCinema}
              />
            )}
          </Suspense>
        )}
      </div>
    </section>
  );
}
