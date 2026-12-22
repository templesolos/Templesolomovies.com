import { useEffect, useState } from 'react';
import { ChevronRight, Clapperboard, Gamepad2, Play, Radio } from 'lucide-react';
import {
  fetchFootballLiveData,
  type FootballMatchItem,
} from '../services/footballLive';
import type { Movie } from '../types/cinema';

interface TonightOnTemplePulseProps {
  featuredMovie: Movie | null;
  isResuming: boolean;
  resumeProgressPct?: number;
  onOpenMovie: (movie: Movie) => void;
  onOpenFootballLive: () => void;
  onOpenGamesHub: () => void;
}

function formatShortTime(iso: string): string {
  if (!iso) return 'Today';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Today';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function TonightOnTemplePulse({
  featuredMovie,
  isResuming,
  resumeProgressPct,
  onOpenMovie,
  onOpenFootballLive,
  onOpenGamesHub,
}: TonightOnTemplePulseProps) {
  const [liveMatch, setLiveMatch] = useState<FootballMatchItem | null>(null);
  const [nextFixture, setNextFixture] = useState<FootballMatchItem | null>(null);
  const [liveCount, setLiveCount] = useState(0);

  useEffect(() => {
    let active = true;
    fetchFootballLiveData(false)
      .then((payload) => {
        if (!active) return;
        setLiveCount(payload.liveMatches.length);
        setLiveMatch(payload.liveMatches[0] || null);
        setNextFixture(payload.upcomingFixtures[0] || null);
      })
      .catch(() => {
        // Keep silent if offline or unconfigured
      });
    return () => {
      active = false;
    };
  }, []);

  const matchHeading = liveMatch
    ? `${liveMatch.home.name} vs ${liveMatch.away.name}`
    : nextFixture
      ? `${nextFixture.home.name} vs ${nextFixture.away.name}`
      : 'Live Scores & Highlights';

  const matchMeta = liveMatch
    ? `${liveMatch.homeGoals ?? 0}–${liveMatch.awayGoals ?? 0} · ${
        liveMatch.elapsed != null ? `${liveMatch.elapsed}'` : liveMatch.statusShort || 'LIVE'
      }`
    : nextFixture
      ? `Kickoff ${formatShortTime(nextFixture.kickoffIso)} · ${nextFixture.league}`
      : 'Follow scores & YouTube match highlights';

  const matchEyebrow = liveMatch
    ? liveCount > 1
      ? `LIVE NOW · ${liveCount} MATCHES`
      : 'LIVE MATCH'
    : nextFixture
      ? 'UPCOMING FIXTURE'
      : 'MATCHDAY HUB';

  return (
    <section
      aria-label="Tonight on Temple"
      className="mx-auto max-w-[1440px] px-4 pt-5 pb-1 sm:px-6 lg:px-8"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#F5C563] shadow-[0_0_10px_rgba(245,197,99,0.75)]" />
          <h2 className="font-display text-sm font-bold tracking-wide text-white sm:text-base">
            Tonight on Temple
          </h2>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/45">
          Live Hangout
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {/* 1. Matchday Pulse */}
        <button
          type="button"
          onClick={onOpenFootballLive}
          className="studio-card group flex min-h-[82px] w-full items-center justify-between gap-3 rounded-2xl p-4 text-left transition hover:border-[#F5C563]/55 cursor-pointer"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                liveMatch
                  ? 'border-emerald-400/45 bg-emerald-400/12 text-emerald-300'
                  : 'border-[#E6A93C]/35 bg-[#E6A93C]/10 text-[#F5C563]'
              }`}
            >
              <Radio className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p
                className={`truncate font-mono text-[10px] font-bold uppercase tracking-[0.14em] ${
                  liveMatch ? 'text-emerald-300' : 'text-[#F5C563]'
                }`}
              >
                {matchEyebrow}
              </p>
              <p className="truncate font-display text-sm font-bold text-white">
                {matchHeading}
              </p>
              <p className="truncate text-xs text-white/55">{matchMeta}</p>
            </div>
          </div>
          <ChevronRight
            className="h-4 w-4 shrink-0 text-white/35 transition group-hover:translate-x-0.5 group-hover:text-[#F5C563]"
            aria-hidden="true"
          />
        </button>

        {/* 2. Tonight's Movie / Resume */}
        <button
          type="button"
          onClick={() => {
            if (featuredMovie) onOpenMovie(featuredMovie);
          }}
          disabled={!featuredMovie}
          className="studio-card group flex min-h-[82px] w-full items-center justify-between gap-3 rounded-2xl p-4 text-left transition hover:border-[#F5C563]/55 disabled:opacity-60 cursor-pointer"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#E6A93C]/35 bg-[#E6A93C]/10 text-[#F5C563]">
              {isResuming ? (
                <Play className="h-4.5 w-4.5 fill-current ml-0.5" aria-hidden="true" />
              ) : (
                <Clapperboard className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#F5C563]">
                {isResuming ? 'CONTINUE WATCHING' : "TONIGHT'S PICK"}
              </p>
              <p className="truncate font-display text-sm font-bold text-white">
                {featuredMovie ? featuredMovie.title : 'Explore Temple Vault'}
              </p>
              <p className="truncate text-xs text-white/55">
                {featuredMovie
                  ? `${featuredMovie.genre}${featuredMovie.year ? ` · ${featuredMovie.year}` : ''}`
                  : 'Movies, trailers & free classics'}
              </p>
              {isResuming && typeof resumeProgressPct === 'number' && resumeProgressPct > 0 && (
                <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-[#F5C563]"
                    style={{ width: `${Math.min(100, Math.max(4, Math.round(resumeProgressPct)))}%` }}
                  />
                </div>
              )}
            </div>
          </div>
          <ChevronRight
            className="h-4 w-4 shrink-0 text-white/35 transition group-hover:translate-x-0.5 group-hover:text-[#F5C563]"
            aria-hidden="true"
          />
        </button>

        {/* 3. Halftime & Friends Arcade */}
        <button
          type="button"
          onClick={onOpenGamesHub}
          className="studio-card group flex min-h-[82px] w-full items-center justify-between gap-3 rounded-2xl p-4 text-left transition hover:border-[#F5C563]/55 cursor-pointer"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#E6A93C]/35 bg-[#E6A93C]/10 text-[#F5C563]">
              <Gamepad2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="truncate font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#F5C563]">
                PLAY WITH FRIENDS
              </p>
              <p className="truncate font-display text-sm font-bold text-white">
                Halftime &amp; Arcade Rooms
              </p>
              <p className="truncate text-xs text-white/55">
                Whot, Ludo, Football, Chess &amp; Ayo
              </p>
            </div>
          </div>
          <ChevronRight
            className="h-4 w-4 shrink-0 text-white/35 transition group-hover:translate-x-0.5 group-hover:text-[#F5C563]"
            aria-hidden="true"
          />
        </button>
      </div>
    </section>
  );
}
