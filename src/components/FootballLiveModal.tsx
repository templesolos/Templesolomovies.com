import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Gamepad2,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Shield,
  Trophy,
} from 'lucide-react';
import {
  buildYouTubeHighlightUrl,
  fetchFootballLiveData,
  isFinishedMatchStatus,
  matchesLeagueFilter,
  type FootballLivePayload,
  type FootballMatchItem,
} from '../services/footballLive';

interface FootballLiveModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPlayHalftimeGame?: (match: FootballMatchItem | null) => void;
}

type MatchTab = 'live' | 'upcoming' | 'results';

const LEAGUES = [
  'All Leagues',
  'Premier League',
  'Champions League',
  'La Liga',
  'Serie A',
  'Bundesliga',
  'AFCON & CAF',
] as const;

function TeamCrest({ name, logo }: { name: string; logo: string }) {
  const [failed, setFailed] = useState(false);

  if (!logo || failed) {
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-white/45">
        <Shield className="h-4 w-4" aria-hidden="true" />
      </span>
    );
  }

  return (
    <img
      src={logo}
      alt={name}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-8 w-8 shrink-0 object-contain"
    />
  );
}

function formatKickoffTime(iso: string): string {
  if (!iso) return 'TBD';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBD';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function MatchCard({
  match,
  mode,
  onPlayHalftimeGame,
}: {
  match: FootballMatchItem;
  mode: 'live' | 'upcoming' | 'results';
  onPlayHalftimeGame?: (match: FootballMatchItem | null) => void;
}) {
  const finished = mode === 'results' || isFinishedMatchStatus(match.statusShort);
  const statusLabel =
    mode === 'live' && !finished
      ? match.elapsed != null
        ? `${match.elapsed}'`
        : match.statusShort || 'LIVE'
      : finished
        ? match.statusShort || 'FT'
        : formatKickoffTime(match.kickoffIso);

  const hasScore = finished || match.homeGoals != null || match.awayGoals != null;
  const highlightUrl = buildYouTubeHighlightUrl(match);

  return (
    <article className="studio-card flex flex-col gap-3 rounded-2xl p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-2 text-white/60">
          {match.leagueLogo && (
            <img
              src={match.leagueLogo}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="h-4 w-4 shrink-0 object-contain"
            />
          )}
          <span className="truncate font-medium">
            {match.league}
            {match.country ? ` · ${match.country}` : ''}
          </span>
        </div>

        <span
          className={`shrink-0 font-mono text-xs font-bold tabular-nums ${
            mode === 'live' && !finished
              ? 'text-emerald-300'
              : finished
                ? 'text-white/65'
                : 'text-[#F5C563]'
          }`}
        >
          {statusLabel}
        </span>
      </div>

      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <TeamCrest name={match.home.name} logo={match.home.logo} />
          <span className="truncate font-display text-sm font-bold text-white">
            {match.home.name}
          </span>
        </div>

        <div className="flex items-center justify-center rounded-xl border border-white/[0.08] bg-[#050507] px-3 py-1.5 font-mono text-base font-bold tabular-nums text-[#F5C563]">
          {hasScore ? `${match.homeGoals ?? 0} – ${match.awayGoals ?? 0}` : 'vs'}
        </div>

        <div className="flex min-w-0 items-center justify-end gap-2.5 text-right">
          <span className="truncate font-display text-sm font-bold text-white">
            {match.away.name}
          </span>
          <TeamCrest name={match.away.name} logo={match.away.logo} />
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-2.5 text-[11px] text-white/45">
        <span className="truncate">{match.venue || match.statusLong || 'Stadium TBD'}</span>

        {finished ? (
          <a
            href={highlightUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Watch ${match.home.name} vs ${match.away.name} highlight on YouTube`}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#E6A93C]/45 bg-[#E6A93C]/12 px-2.5 py-1.5 text-[11px] font-bold text-[#F5C563] transition hover:border-[#F5C563] hover:bg-[#E6A93C]/20"
          >
            <Play className="h-3 w-3 fill-current" aria-hidden="true" />
            <span>Watch Highlight</span>
            <ExternalLink className="h-3 w-3 opacity-80" aria-hidden="true" />
          </a>
        ) : mode === 'live' && onPlayHalftimeGame ? (
          <button
            type="button"
            onClick={() => onPlayHalftimeGame(match)}
            aria-label={`Play a halftime game while tracking ${match.home.name} vs ${match.away.name}`}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#E6A93C]/45 bg-[#E6A93C]/12 px-2.5 py-1.5 text-[11px] font-bold text-[#F5C563] transition hover:border-[#F5C563] hover:bg-[#E6A93C]/20 cursor-pointer"
          >
            <Gamepad2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Halftime Game</span>
          </button>
        ) : (
          <span className="shrink-0">{match.statusLong}</span>
        )}
      </div>
    </article>
  );
}

export function FootballLiveModal({
  isOpen,
  onClose,
  onPlayHalftimeGame,
}: FootballLiveModalProps) {
  const [activeTab, setActiveTab] = useState<MatchTab>('live');
  const [selectedLeague, setSelectedLeague] = useState<string>('All Leagues');
  const [data, setData] = useState<FootballLivePayload | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const payload = await fetchFootballLiveData(forceRefresh);
      setData(payload);
    } catch {
      setErrorMsg('Unable to load Football Live right now. Please try again shortly.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadData(false);
  }, [isOpen, loadData]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const filteredLive = useMemo(
    () =>
      (data?.liveMatches || []).filter((m) =>
        matchesLeagueFilter(`${m.league} ${m.country}`, selectedLeague)
      ),
    [data?.liveMatches, selectedLeague]
  );

  const filteredFixtures = useMemo(
    () =>
      (data?.upcomingFixtures || []).filter((m) =>
        matchesLeagueFilter(`${m.league} ${m.country}`, selectedLeague)
      ),
    [data?.upcomingFixtures, selectedLeague]
  );

  const filteredResults = useMemo(
    () =>
      (data?.finishedMatches || []).filter((m) =>
        matchesLeagueFilter(`${m.league} ${m.country}`, selectedLeague)
      ),
    [data?.finishedMatches, selectedLeague]
  );

  if (!isOpen) return null;

  const isConfigured = Boolean(data?.configured.apiFootball);

  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col bg-[#050507] text-zinc-100"
      role="dialog"
      aria-modal="true"
      aria-label="Football Live"
    >
      {/* Top Safe-Area Header */}
      <header className="relative shrink-0 border-b border-white/[0.08] bg-[#0B0B10]/95 px-4 pt-[max(env(safe-area-inset-top),0.85rem)] pb-3 backdrop-blur-md">
        <div
          aria-hidden="true"
          className="studio-hairline-gold pointer-events-none absolute inset-x-0 top-0 h-[1px]"
        />
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to Cinema"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-200 transition hover:border-[#E6A93C]/60 hover:text-[#F5C563] cursor-pointer"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate font-display text-lg font-bold tracking-tight text-white">
                  Football Live
                </h1>
                {isConfigured && (
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-300">
                    Connected
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-white/55">
                Live scores, fixtures &amp; YouTube match highlights
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void loadData(true)}
              disabled={loading}
              aria-label="Refresh football scores"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-xs font-semibold text-white/85 transition hover:border-[#E6A93C]/50 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#F5C563]' : ''}`}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <div className="hidden sm:flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E6A93C]/35 bg-[#E6A93C]/10 text-[#F5C563]">
              <Trophy className="h-5 w-5" aria-hidden="true" />
            </div>
          </div>
        </div>
      </header>

      {/* Scrollable Body */}
      <main className="flex-1 overflow-y-auto px-4 py-5 pb-[max(env(safe-area-inset-bottom),2rem)]">
        <div className="mx-auto max-w-5xl space-y-5">
          {/* Primary Section Tabs */}
          <div className="grid grid-cols-3 gap-2 rounded-2xl border border-white/[0.08] bg-[#0B0B10] p-1.5">
            {(
              [
                { id: 'live', label: 'Live Now', count: filteredLive.length, icon: Radio },
                { id: 'upcoming', label: 'Fixtures', count: filteredFixtures.length, icon: Calendar },
                { id: 'results', label: 'Results', count: filteredResults.length, icon: CheckCircle2 },
              ] as const
            ).map(({ id, label, count, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-bold transition cursor-pointer ${
                    active
                      ? 'studio-btn-gold'
                      : 'text-white/60 hover:bg-white/[0.05] hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                  {count > 0 && (
                    <span
                      className={`font-mono text-[10px] tabular-nums ${
                        active ? 'text-[#050507]/80' : 'text-white/40'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* League Selector */}
          <div className="studio-scroll-fade-x flex gap-2 overflow-x-auto px-2 pb-1 no-scrollbar">
            {LEAGUES.map((league) => {
              const active = selectedLeague === league;
              return (
                <button
                  key={league}
                  type="button"
                  onClick={() => setSelectedLeague(league)}
                  className={`shrink-0 rounded-xl border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'border-[#F5C563]/70 bg-[#E6A93C]/15 text-[#F5C563]'
                      : 'border-white/[0.08] bg-[#0B0B10] text-white/60 hover:border-white/20 hover:text-white'
                  }`}
                >
                  {league}
                </button>
              );
            })}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-center gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {data && data.warnings.length > 0 && (
            <div className="rounded-2xl border border-amber-400/25 bg-amber-400/[0.06] px-4 py-2.5 text-xs text-amber-200/85">
              {data.warnings.slice(0, 2).join(' · ')}
            </div>
          )}

          {loading && !data ? (
            <div className="flex flex-col items-center justify-center gap-3 py-20 text-white/60">
              <Loader2 className="h-7 w-7 animate-spin text-[#F5C563]" />
              <p className="text-sm">Loading Football Live...</p>
            </div>
          ) : !isConfigured ? (
            <section className="rounded-3xl border border-[#E6A93C]/25 bg-[#0B0B10] px-6 py-12 text-center shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
              <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-[#E6A93C]/40 bg-[#E6A93C]/10 text-[#F5C563]">
                <Trophy className="h-8 w-8" aria-hidden="true" />
              </div>
              <h2 className="font-display text-xl font-bold text-white">
                Add API_FOOTBALL_KEY to activate Football Live
              </h2>
              <p className="mx-auto mt-2.5 max-w-md text-sm leading-relaxed text-white/60">
                Your server proxy is wired and cached automatically to protect your free quota.
                Once you add{' '}
                <span className="font-mono text-xs text-[#F5C563]">API_FOOTBALL_KEY</span> in
                your server environment variables, live scores, upcoming fixtures, and finished
                matches with one-tap YouTube highlight links will appear here automatically.
              </p>
              <div className="mt-7 flex justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void loadData(true)}
                  className="studio-btn-gold rounded-xl px-5 py-2.5 text-sm font-bold cursor-pointer"
                >
                  Check Again
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-white/15 bg-white/[0.04] px-5 py-2.5 text-sm font-semibold text-white/85 hover:bg-white/[0.09] cursor-pointer"
                >
                  Back to Cinema
                </button>
              </div>
            </section>
          ) : activeTab === 'live' ? (
            filteredLive.length === 0 ? (
              <section className="rounded-3xl border border-white/[0.08] bg-[#0B0B10] px-6 py-14 text-center">
                <Radio className="mx-auto h-8 w-8 text-white/25" />
                <h2 className="mt-3 font-display text-lg font-bold text-white">
                  No live matches right now
                </h2>
                <p className="mt-1 text-sm text-white/50">
                  {selectedLeague === 'All Leagues'
                    ? 'Check Fixtures for upcoming kick-offs or Results to watch YouTube highlights of played games.'
                    : `No live ${selectedLeague} matches right now. Try switching to All Leagues.`}
                </p>
              </section>
            ) : (
              <div className="space-y-3.5">
                {onPlayHalftimeGame && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E6A93C]/25 bg-[#0B0B10] px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-display text-xs font-bold text-white sm:text-sm">
                        Waiting for the next goal or halftime?
                      </p>
                      <p className="text-[11px] text-white/55">
                        Play Whot, Ludo, Football or Chess — tap any live match to keep its score pinned.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onPlayHalftimeGame(filteredLive[0] || null)}
                      className="studio-btn-gold inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer"
                    >
                      <Gamepad2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Play Halftime Game</span>
                    </button>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                  {filteredLive.map((match) => (
                    <MatchCard
                      key={match.id}
                      match={match}
                      mode="live"
                      onPlayHalftimeGame={onPlayHalftimeGame}
                    />
                  ))}
                </div>
              </div>
            )
          ) : activeTab === 'upcoming' ? (
            filteredFixtures.length === 0 ? (
              <section className="rounded-3xl border border-white/[0.08] bg-[#0B0B10] px-6 py-14 text-center">
                <Calendar className="mx-auto h-8 w-8 text-white/25" />
                <h2 className="mt-3 font-display text-lg font-bold text-white">
                  No upcoming fixtures listed
                </h2>
                <p className="mt-1 text-sm text-white/50">
                  {selectedLeague === 'All Leagues'
                    ? 'Today’s schedule is empty or still updating.'
                    : `No upcoming ${selectedLeague} fixtures today.`}
                </p>
              </section>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {filteredFixtures.map((match) => (
                  <MatchCard key={match.id} match={match} mode="upcoming" />
                ))}
              </div>
            )
          ) : filteredResults.length === 0 ? (
            <section className="rounded-3xl border border-white/[0.08] bg-[#0B0B10] px-6 py-14 text-center">
              <CheckCircle2 className="mx-auto h-8 w-8 text-white/25" />
              <h2 className="mt-3 font-display text-lg font-bold text-white">
                No completed matches yet today
              </h2>
              <p className="mt-1 text-sm text-white/50">
                {selectedLeague === 'All Leagues'
                  ? 'Once a match finishes, a Watch Highlight YouTube link appears on its card.'
                  : `No completed ${selectedLeague} matches yet today.`}
              </p>
            </section>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {filteredResults.map((match) => (
                <MatchCard key={match.id} match={match} mode="results" />
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
