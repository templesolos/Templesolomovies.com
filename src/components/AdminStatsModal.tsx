import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowUpRight,
  Clapperboard,
  Film,
  Globe,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  deleteAppRating,
  fetchAdminDashboardData,
  type AdminDashboardData,
} from '../services/adminAnalyticsService';
import {
  computeRatingsBreakdown,
  computeUserAndReelStats,
  formatCompactNumber,
  formatRelativeTimeShort,
  getStarSentimentLabel,
  type CatalogSourceBreakdown,
} from '../utils/adminAnalytics';
import { UserAvatar } from './UserAvatar';

type AdminTab = 'overview' | 'users' | 'ratings' | 'content';
type UserSortKey = 'newest' | 'followers' | 'reels';
type PrivacyFilter = 'all' | 'public' | 'private';

interface AdminStatsModalProps {
  isOpen: boolean;
  catalogBreakdown: CatalogSourceBreakdown;
  livePendingApprovalsCount: number;
  onClose: () => void;
  onOpenApprovals?: () => void;
  onNotify: (msg: string) => void;
}

function RadialRatingGauge({
  average,
  total,
}: {
  average: number;
  total: number;
}) {
  const size = 220;
  const center = size / 2;
  const radius = 84;
  const circumference = 2 * Math.PI * radius;
  const ratio = total > 0 ? Math.min(1, Math.max(0, average / 5)) : 0;
  const dashOffset = circumference * (1 - ratio);

  const ticks = Array.from({ length: 40 }, (_, i) => {
    const angle = (i / 40) * 360 - 90;
    const rad = (angle * Math.PI) / 180;
    const outer = 104;
    const inner = i % 8 === 0 ? 96 : 99;
    return {
      x1: center + Math.cos(rad) * inner,
      y1: center + Math.sin(rad) * inner,
      x2: center + Math.cos(rad) * outer,
      y2: center + Math.sin(rad) * outer,
      major: i % 8 === 0,
    };
  });

  return (
    <div className="relative mx-auto flex h-[220px] w-[220px] items-center justify-center">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="h-full w-full"
        aria-label={total > 0 ? `Average rating ${average.toFixed(1)} out of 5` : 'No ratings yet'}
      >
        <defs>
          <linearGradient id="templeGoldGauge" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#F5C563" />
            <stop offset="55%" stopColor="#E6A93C" />
            <stop offset="100%" stopColor="#CC8C24" />
          </linearGradient>
        </defs>

        {ticks.map((tick, idx) => (
          <line
            key={idx}
            x1={tick.x1}
            y1={tick.y1}
            x2={tick.x2}
            y2={tick.y2}
            stroke={tick.major ? 'rgba(245,197,99,0.5)' : 'rgba(255,255,255,0.12)'}
            strokeWidth={tick.major ? 2 : 1}
            strokeLinecap="round"
          />
        ))}

        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={12}
        />

        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="url(#templeGoldGauge)"
          strokeWidth={12}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${center} ${center})`}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-mono text-4xl font-bold tracking-tight tabular-nums text-white">
          {total > 0 ? average.toFixed(1) : '—'}
        </span>
        <span className="mt-0.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-[#E6A93C]">
          {total > 0 ? getStarSentimentLabel(Math.round(average)) : 'No Ratings'}
        </span>
        <span className="mt-1 font-mono text-[11px] tabular-nums text-white/45">
          {total > 0 ? `${total} ${total === 1 ? 'review' : 'reviews'}` : 'Awaiting input'}
        </span>
      </div>
    </div>
  );
}

export function AdminStatsModal({
  isOpen,
  catalogBreakdown,
  livePendingApprovalsCount,
  onClose,
  onOpenApprovals,
  onNotify,
}: AdminStatsModalProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Users filters
  const [userSearch, setUserSearch] = useState<string>('');
  const [userSort, setUserSort] = useState<UserSortKey>('newest');
  const [privacyFilter, setPrivacyFilter] = useState<PrivacyFilter>('all');

  // Ratings filters
  const [ratingSearch, setRatingSearch] = useState<string>('');
  const [starFilter, setStarFilter] = useState<number | 'all'>('all');
  const [confirmDeleteRatingId, setConfirmDeleteRatingId] = useState<string | null>(null);
  const [deletingRatingId, setDeletingRatingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const result = await fetchAdminDashboardData();
      setData(result);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load admin statistics right now.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadData();
  }, [isOpen, loadData]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const ratingsBreakdown = useMemo(
    () => computeRatingsBreakdown(data?.ratings || []),
    [data?.ratings]
  );

  const userReelStats = useMemo(
    () => computeUserAndReelStats(data?.profiles || [], data?.reels || []),
    [data?.profiles, data?.reels]
  );

  const totalPendingCount = useMemo(() => {
    if (data?.counts.pendingSubmissions != null || data?.counts.pendingMusicSubmissions != null) {
      return (data.counts.pendingSubmissions || 0) + (data.counts.pendingMusicSubmissions || 0);
    }
    return livePendingApprovalsCount;
  }, [data?.counts.pendingMusicSubmissions, data?.counts.pendingSubmissions, livePendingApprovalsCount]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    const list = (data?.profiles || []).filter((p) => {
      if (privacyFilter === 'private' && !p.isPrivate) return false;
      if (privacyFilter === 'public' && p.isPrivate) return false;
      if (!q) return true;
      return (
        p.displayName.toLowerCase().includes(q) ||
        p.username.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (userSort === 'followers') {
        return b.followersCount - a.followersCount || a.displayName.localeCompare(b.displayName);
      }
      if (userSort === 'reels') {
        return b.reelsCount - a.reelsCount || b.followersCount - a.followersCount;
      }
      return b.createdAtMs - a.createdAtMs || b.updatedAtMs - a.updatedAtMs;
    });
  }, [data?.profiles, privacyFilter, userSearch, userSort]);

  const filteredRatings = useMemo(() => {
    const q = ratingSearch.trim().toLowerCase();
    return (data?.ratings || []).filter((r) => {
      if (starFilter !== 'all' && r.stars !== starFilter) return false;
      if (!q) return true;
      return (
        r.userName.toLowerCase().includes(q) ||
        r.comment.toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [data?.ratings, ratingSearch, starFilter]);

  const handleDeleteRating = async (ratingId: string) => {
    setDeletingRatingId(ratingId);
    try {
      await deleteAppRating(ratingId);
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          counts: {
            ...prev.counts,
            totalAppRatings:
              prev.counts.totalAppRatings != null
                ? Math.max(0, prev.counts.totalAppRatings - 1)
                : null,
          },
          ratings: prev.ratings.filter((r) => r.ratingId !== ratingId),
        };
      });
      setConfirmDeleteRatingId(null);
      onNotify('App rating removed.');
    } catch {
      onNotify('Could not remove rating. Please try again.');
    } finally {
      setDeletingRatingId(null);
    }
  };

  if (!isOpen) return null;

  const aiReelsCount = data?.counts.aiGeneratedReels ?? userReelStats.aiReelsCount;
  const nonAiReelsCount = data?.counts.nonAiReels ?? userReelStats.nonAiReelsCount;
  const totalReelsCount = data?.counts.totalReels ?? userReelStats.totalReelsLoaded;
  const untaggedReelsCount = Math.max(0, totalReelsCount - aiReelsCount - nonAiReelsCount);

  const aiPct = totalReelsCount > 0 ? Math.round((aiReelsCount / totalReelsCount) * 100) : 0;
  const nonAiPct = totalReelsCount > 0 ? Math.round((nonAiReelsCount / totalReelsCount) * 100) : 0;
  const untaggedPct = Math.max(0, 100 - aiPct - nonAiPct);

  const totalUsersDisplay =
    data?.counts.totalUsers != null
      ? formatCompactNumber(data.counts.totalUsers)
      : data
        ? formatCompactNumber(data.profiles.length)
        : '—';

  const totalRatingsDisplay =
    data?.counts.totalAppRatings != null
      ? formatCompactNumber(data.counts.totalAppRatings)
      : formatCompactNumber(ratingsBreakdown.total);

  const sourceTotal =
    catalogBreakdown.vaultMovies +
    catalogBreakdown.tmdbTrending +
    catalogBreakdown.tmdbKdramas +
    catalogBreakdown.archiveFreeMovies;

  const catalogRows = [
    {
      label: 'Vault / Firestore Uploads',
      count: catalogBreakdown.vaultMovies,
      icon: Layers,
      barClass: 'bg-[#F5C563]',
    },
    {
      label: 'TMDB Trending Movies',
      count: catalogBreakdown.tmdbTrending,
      icon: Film,
      barClass: 'bg-sky-400',
    },
    {
      label: 'TMDB K-Dramas',
      count: catalogBreakdown.tmdbKdramas,
      icon: Globe,
      barClass: 'bg-indigo-400',
    },
    {
      label: 'Internet Archive Free Films',
      count: catalogBreakdown.archiveFreeMovies,
      icon: Archive,
      barClass: 'bg-emerald-400',
    },
  ];

  const tabs: Array<{ id: AdminTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'users', label: 'Users', count: data?.counts.totalUsers ?? data?.profiles.length },
    { id: 'ratings', label: 'App Ratings', count: data?.counts.totalAppRatings ?? ratingsBreakdown.total },
    { id: 'content', label: 'Content & AI' },
  ];

  return (
    <div
      className="fixed inset-0 z-[105] flex flex-col bg-[#050507] text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Admin Command Center"
    >
      {/* Subtle top obsidian illumination */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,rgba(230,169,60,0.12),transparent_68%)]"
      />

      {/* Sticky Header */}
      <header className="relative z-10 border-b border-white/[0.08] bg-[#050507]/90 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#E6A93C]/35 bg-[#E6A93C]/12 text-[#F5C563]">
              <ShieldCheck className="h-5.5 w-5.5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate font-display text-lg font-bold tracking-tight text-white sm:text-xl">
                Command Center
              </h1>
              <p className="truncate text-xs text-white/55">
                Users, content &amp; Rate My App
                {data?.fetchedAtMs ? ` · Synced ${formatRelativeTimeShort(data.fetchedAtMs)}` : ''}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {onOpenApprovals && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenApprovals();
                }}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-white/90 transition hover:border-[#E6A93C]/40 hover:bg-[#E6A93C]/10 cursor-pointer"
              >
                Approvals
                {totalPendingCount > 0 && (
                  <span className="font-mono tabular-nums text-[#F5C563]">
                    ({totalPendingCount})
                  </span>
                )}
                <ArrowUpRight className="h-3.5 w-3.5 text-white/50" />
              </button>
            )}

            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              aria-label="Refresh statistics"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-3 text-xs font-semibold text-white/85 transition hover:bg-white/[0.09] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#F5C563]' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Command Center"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/12 bg-white/[0.04] text-white/75 transition hover:bg-white/[0.1] hover:text-white cursor-pointer"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>

        {/* Clean Underline Tabs */}
        <nav className="mx-auto flex w-full max-w-7xl items-center gap-1 overflow-x-auto px-4 sm:px-6 no-scrollbar">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative shrink-0 whitespace-nowrap px-4 py-3 text-sm font-semibold transition cursor-pointer ${
                  active ? 'text-[#F5C563]' : 'text-white/55 hover:text-white/85'
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span
                    className={`ml-1.5 font-mono text-xs tabular-nums ${
                      active ? 'text-[#F5C563]/80' : 'text-white/35'
                    }`}
                  >
                    {formatCompactNumber(tab.count)}
                  </span>
                )}
                {active && (
                  <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-[#F5C563]" />
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Scrollable Content */}
      <main className="relative z-10 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
          {errorMsg && (
            <div
              role="alert"
              className="mb-6 flex items-center gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {data && data.warnings.length > 0 && (
            <div className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/[0.07] px-4 py-3 text-xs text-amber-200/90">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <p className="font-semibold text-amber-100">Some metrics used a fallback snapshot</p>
                <p className="mt-0.5 text-amber-200/70">{data.warnings.slice(0, 3).join(' · ')}</p>
              </div>
            </div>
          )}

          {loading && !data ? (
            <div className="flex flex-col items-center justify-center gap-3 py-28 text-white/60">
              <Loader2 className="h-8 w-8 animate-spin text-[#F5C563]" />
              <p className="text-sm font-medium">Loading live statistics...</p>
            </div>
          ) : activeTab === 'overview' ? (
            <div className="space-y-6">
              {/* Primary KPI Strip */}
              <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 sm:gap-4">
                {[
                  {
                    label: 'Registered Users',
                    value: totalUsersDisplay,
                    sub: `${userReelStats.publicCount} public · ${userReelStats.privateCount} private`,
                    icon: Users,
                  },
                  {
                    label: 'Catalog Titles',
                    value: formatCompactNumber(catalogBreakdown.totalVisibleMovies),
                    sub: `${catalogBreakdown.archiveFreeMovies} free archive`,
                    icon: Film,
                  },
                  {
                    label: 'Reels Uploaded',
                    value: formatCompactNumber(totalReelsCount),
                    sub: `${userReelStats.creatorsCount} active creators`,
                    icon: Clapperboard,
                  },
                  {
                    label: 'AI-Generated Reels',
                    value: formatCompactNumber(aiReelsCount),
                    sub: totalReelsCount > 0 ? `${aiPct}% of all reels` : 'No reels yet',
                    icon: Sparkles,
                  },
                  {
                    label: 'Pending Approvals',
                    value: formatCompactNumber(totalPendingCount),
                    sub: 'Music & movie queue',
                    icon: ShieldCheck,
                  },
                  {
                    label: 'App Rating',
                    value: ratingsBreakdown.total > 0 ? `${ratingsBreakdown.average.toFixed(1)}★` : '—',
                    sub: `${totalRatingsDisplay} total ${ratingsBreakdown.total === 1 ? 'review' : 'reviews'}`,
                    icon: Star,
                  },
                ].map((kpi) => {
                  const Icon = kpi.icon;
                  return (
                    <div
                      key={kpi.label}
                      className="rounded-2xl border border-white/[0.08] bg-[#0B0B10] p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-white/50 truncate">
                          {kpi.label}
                        </p>
                        <Icon className="h-4 w-4 shrink-0 text-[#E6A93C]/80" />
                      </div>
                      <p className="mt-3 font-mono text-2xl font-bold tracking-tight tabular-nums text-white sm:text-[26px]">
                        {kpi.value}
                      </p>
                      <p className="mt-1 truncate text-xs text-white/45">{kpi.sub}</p>
                    </div>
                  );
                })}
              </section>

              {/* Centerpiece: Radial Rating Gauge + Distribution & AI Split */}
              <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="flex flex-col justify-between rounded-3xl border border-white/[0.08] bg-[#0B0B10] p-6 lg:col-span-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="font-display text-lg font-bold text-white">
                        Rate My App Score
                      </h2>
                      <p className="mt-0.5 text-xs text-white/50">
                        Live average across submitted member reviews
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('ratings')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#F5C563] hover:underline cursor-pointer shrink-0"
                    >
                      Reviews
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="my-4">
                    <RadialRatingGauge
                      average={ratingsBreakdown.average}
                      total={ratingsBreakdown.total}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3 border-t border-white/[0.06] pt-4 text-center">
                    <div>
                      <p className="font-mono text-lg font-bold tabular-nums text-white">
                        {ratingsBreakdown.withCommentCount}
                      </p>
                      <p className="text-[11px] text-white/45">Written Notes</p>
                    </div>
                    <div>
                      <p className="font-mono text-lg font-bold tabular-nums text-white">
                        {ratingsBreakdown.percentagesByStar[5]}%
                      </p>
                      <p className="text-[11px] text-white/45">Five-Star Share</p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-4 lg:col-span-7">
                  {/* Star Distribution */}
                  <div className="rounded-3xl border border-white/[0.08] bg-[#0B0B10] p-6">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display text-lg font-bold text-white">
                          Rating Distribution
                        </h2>
                        <p className="mt-0.5 text-xs text-white/50">
                          Breakdown from 5 stars down to 1 star
                        </p>
                      </div>
                      <span className="font-mono text-xs tabular-nums text-white/45">
                        {ratingsBreakdown.total} scored
                      </span>
                    </div>

                    <div className="mt-5 space-y-3">
                      {ratingsBreakdown.distribution.map((row) => (
                        <div key={row.star} className="flex items-center gap-3">
                          <span className="flex w-10 shrink-0 items-center justify-end gap-1 font-mono text-xs font-semibold tabular-nums text-white/80">
                            {row.star}
                            <Star className="h-3 w-3 fill-[#F5C563] text-[#F5C563]" />
                          </span>
                          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-[#CC8C24] to-[#F5C563] transition-[width] duration-500"
                              style={{ width: `${row.pct}%` }}
                            />
                          </div>
                          <span className="w-18 shrink-0 text-right font-mono text-xs tabular-nums text-white/55">
                            {row.count} ({row.pct}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* AI vs Standard Reels Disclosure */}
                  <div className="rounded-3xl border border-white/[0.08] bg-[#0B0B10] p-6">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display text-lg font-bold text-white">
                          Reels AI Disclosure
                        </h2>
                        <p className="mt-0.5 text-xs text-white/50">
                          Verified creator tags across uploaded Reels
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('content')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#F5C563] hover:underline cursor-pointer shrink-0"
                      >
                        Details
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-5 flex h-3 w-full overflow-hidden rounded-full bg-white/[0.06]">
                      {totalReelsCount > 0 ? (
                        <>
                          {aiPct > 0 && (
                            <div
                              className="h-full bg-[#F5C563] transition-[width] duration-500"
                              style={{ width: `${aiPct}%` }}
                            />
                          )}
                          {nonAiPct > 0 && (
                            <div
                              className="h-full bg-emerald-400 transition-[width] duration-500"
                              style={{ width: `${nonAiPct}%` }}
                            />
                          )}
                          {untaggedPct > 0 && (
                            <div
                              className="h-full bg-white/20 transition-[width] duration-500"
                              style={{ width: `${untaggedPct}%` }}
                            />
                          )}
                        </>
                      ) : null}
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-3 text-xs">
                      <div>
                        <div className="flex items-center gap-1.5 text-white/70">
                          <span className="h-2 w-2 rounded-full bg-[#F5C563]" />
                          <span>AI-Generated</span>
                        </div>
                        <p className="mt-1 font-mono text-sm font-bold tabular-nums text-white">
                          {aiReelsCount} · {aiPct}%
                        </p>
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5 text-white/70">
                          <span className="h-2 w-2 rounded-full bg-emerald-400" />
                          <span>Not AI</span>
                        </div>
                        <p className="mt-1 font-mono text-sm font-bold tabular-nums text-white">
                          {nonAiReelsCount} · {nonAiPct}%
                        </p>
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5 text-white/70">
                          <span className="h-2 w-2 rounded-full bg-white/30" />
                          <span>Untagged</span>
                        </div>
                        <p className="mt-1 font-mono text-sm font-bold tabular-nums text-white">
                          {untaggedReelsCount} · {untaggedPct}%
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* Top Creators Snapshot */}
              <section className="rounded-3xl border border-white/[0.08] bg-[#0B0B10] p-6">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-bold text-white">Top Creators</h2>
                    <p className="mt-0.5 text-xs text-white/50">
                      Ranked from loaded public member profiles by reels and followers
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('users')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#F5C563] hover:underline cursor-pointer"
                  >
                    All users
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {userReelStats.topCreators.length === 0 ? (
                  <p className="mt-6 text-sm text-white/45">No member profiles loaded yet.</p>
                ) : (
                  <div className="mt-4 divide-y divide-white/[0.06]">
                    {userReelStats.topCreators.map((member, index) => (
                      <div
                        key={member.uid}
                        className="flex items-center justify-between gap-4 py-3"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="w-5 shrink-0 font-mono text-xs tabular-nums text-white/35">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <UserAvatar
                            name={member.displayName}
                            avatarUrl={member.avatarUrl}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-white">
                              {member.displayName}
                              {member.role === 'admin' && (
                                <span className="ml-2 text-[11px] font-semibold text-[#F5C563]">
                                  Admin
                                </span>
                              )}
                            </p>
                            <p className="truncate text-xs text-white/45">
                              {member.username ? `@${member.username}` : 'Member'}
                              {member.isPrivate ? ' · Private' : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-5 font-mono text-xs tabular-nums text-white/75">
                          <div className="text-right">
                            <p className="font-bold text-white">{member.reelsCount}</p>
                            <p className="text-[10px] font-sans text-white/40">reels</p>
                          </div>
                          <div className="text-right">
                            <p className="font-bold text-white">
                              {formatCompactNumber(member.followersCount)}
                            </p>
                            <p className="text-[10px] font-sans text-white/40">followers</p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : activeTab === 'users' ? (
            <div className="space-y-4">
              {/* Controls */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search name or @username..."
                    className="w-full rounded-xl border border-white/10 bg-[#0B0B10] py-2.5 pl-10 pr-4 text-sm text-white placeholder:text-white/35 outline-none focus:border-[#E6A93C]/50"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(['all', 'public', 'private'] as PrivacyFilter[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setPrivacyFilter(mode)}
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold capitalize transition cursor-pointer ${
                        privacyFilter === mode
                          ? 'border-[#F5C563]/50 bg-[#E6A93C]/15 text-[#F5C563]'
                          : 'border-white/10 bg-[#0B0B10] text-white/60 hover:text-white'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}

                  <select
                    value={userSort}
                    onChange={(e) => setUserSort(e.target.value as UserSortKey)}
                    aria-label="Sort members"
                    className="rounded-xl border border-white/10 bg-[#0B0B10] px-3 py-2 text-xs font-semibold text-white/85 outline-none focus:border-[#E6A93C]/50 cursor-pointer"
                  >
                    <option value="newest">Sort: Newest</option>
                    <option value="followers">Sort: Followers</option>
                    <option value="reels">Sort: Reels</option>
                  </select>
                </div>
              </div>

              <p className="text-xs text-white/45">
                Showing {filteredUsers.length} of {data?.profiles.length || 0} recent public profiles
                {data?.counts.totalUsers && data.counts.totalUsers > (data.profiles.length || 0)
                  ? ` (${formatCompactNumber(data.counts.totalUsers)} total registered)`
                  : ''}. Private contact details are never exposed here.
              </p>

              {/* High-Density Members Table */}
              <div className="overflow-x-auto rounded-3xl border border-white/[0.08] bg-[#0B0B10]">
                <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] font-semibold uppercase tracking-[0.14em] text-white/45">
                      <th className="px-5 py-3.5">Member</th>
                      <th className="px-4 py-3.5">Visibility</th>
                      <th className="px-4 py-3.5 text-right">Followers</th>
                      <th className="px-4 py-3.5 text-right">Following</th>
                      <th className="px-4 py-3.5 text-right">Reels</th>
                      <th className="px-5 py-3.5 text-right">Joined</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredUsers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-5 py-12 text-center text-sm text-white/45">
                          No matching members found.
                        </td>
                      </tr>
                    ) : (
                      filteredUsers.map((member) => (
                        <tr key={member.uid} className="transition hover:bg-white/[0.025]">
                          <td className="px-5 py-3">
                            <div className="flex items-center gap-3">
                              <UserAvatar
                                name={member.displayName}
                                avatarUrl={member.avatarUrl}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-white">
                                  {member.displayName}
                                  {member.role === 'admin' && (
                                    <span className="ml-2 text-[11px] font-semibold text-[#F5C563]">
                                      Admin
                                    </span>
                                  )}
                                </p>
                                <p className="truncate text-xs text-white/45">
                                  {member.username ? `@${member.username}` : '—'}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {member.isPrivate ? (
                              <span className="inline-flex items-center gap-1 text-amber-300">
                                <Lock className="h-3.5 w-3.5" />
                                Private
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-emerald-300/90">
                                <Globe className="h-3.5 w-3.5" />
                                Public
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-white/85">
                            {formatCompactNumber(member.followersCount)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-white/60">
                            {formatCompactNumber(member.followingCount)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-white/85">
                            {member.reelsCount}
                          </td>
                          <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-white/50">
                            {formatRelativeTimeShort(member.createdAtMs)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : activeTab === 'ratings' ? (
            <div className="space-y-5">
              {/* Top Tag Highlights */}
              {ratingsBreakdown.topTags.length > 0 && (
                <div className="rounded-3xl border border-white/[0.08] bg-[#0B0B10] p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/50">
                    Top Mentioned Highlights
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    {ratingsBreakdown.topTags.map((item) => (
                      <div
                        key={item.tag}
                        className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5"
                      >
                        <p className="truncate text-xs font-semibold text-white">{item.tag}</p>
                        <p className="mt-1 font-mono text-xs tabular-nums text-[#F5C563]">
                          {item.count} · {item.pct}%
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Search & Star Filter */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" />
                  <input
                    type="text"
                    value={ratingSearch}
                    onChange={(e) => setRatingSearch(e.target.value)}
                    placeholder="Search feedback, member, or tag..."
                    className="w-full rounded-xl border border-white/10 bg-[#0B0B10] py-2.5 pl-10 pr-4 text-sm text-white placeholder:text-white/35 outline-none focus:border-[#E6A93C]/50"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setStarFilter('all')}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                      starFilter === 'all'
                        ? 'border-[#F5C563]/50 bg-[#E6A93C]/15 text-[#F5C563]'
                        : 'border-white/10 bg-[#0B0B10] text-white/60 hover:text-white'
                    }`}
                  >
                    All
                  </button>
                  {[5, 4, 3, 2, 1].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setStarFilter(s)}
                      className={`inline-flex items-center gap-1 rounded-xl border px-3 py-2 font-mono text-xs font-semibold tabular-nums transition cursor-pointer ${
                        starFilter === s
                          ? 'border-[#F5C563]/50 bg-[#E6A93C]/15 text-[#F5C563]'
                          : 'border-white/10 bg-[#0B0B10] text-white/60 hover:text-white'
                      }`}
                    >
                      {s}
                      <Star className="h-3 w-3 fill-current" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Reviews Feed */}
              {filteredRatings.length === 0 ? (
                <div className="rounded-3xl border border-white/[0.08] bg-[#0B0B10] px-6 py-16 text-center">
                  <Star className="mx-auto h-8 w-8 text-white/20" />
                  <h3 className="mt-3 font-display text-lg font-bold text-white">
                    {ratingsBreakdown.total === 0
                      ? 'No app ratings submitted yet'
                      : 'No reviews match your filter'}
                  </h3>
                  <p className="mt-1 text-sm text-white/45">
                    {ratingsBreakdown.total === 0
                      ? 'Members can rate Temple Cinema from Menu → Rate My App.'
                      : 'Try clearing the star filter or search keyword.'}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06] overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0B0B10]">
                  {filteredRatings.map((rating) => (
                    <article key={rating.ratingId} className="p-5 sm:p-6">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <UserAvatar
                            name={rating.userName}
                            avatarUrl={rating.userAvatarUrl}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-white">
                              {rating.userName}
                            </p>
                            <p className="text-xs text-white/45">
                              {formatRelativeTimeShort(rating.updatedAtMs || rating.createdAtMs)}
                              {rating.appVersion ? ` · v${rating.appVersion}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="flex items-center gap-0.5">
                            {[1, 2, 3, 4, 5].map((s) => (
                              <Star
                                key={s}
                                className={`h-4 w-4 ${
                                  s <= rating.stars
                                    ? 'fill-[#F5C563] text-[#F5C563]'
                                    : 'text-white/15'
                                }`}
                              />
                            ))}
                          </div>

                          {confirmDeleteRatingId === rating.ratingId ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={deletingRatingId === rating.ratingId}
                                onClick={() => void handleDeleteRating(rating.ratingId)}
                                className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-500 cursor-pointer"
                              >
                                {deletingRatingId === rating.ratingId ? '...' : 'Delete'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteRatingId(null)}
                                className="rounded-lg border border-white/15 px-2 py-1 text-[11px] text-white/70 hover:text-white cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Remove rating from ${rating.userName}`}
                              onClick={() => setConfirmDeleteRatingId(rating.ratingId)}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-white/35 transition hover:bg-rose-500/12 hover:text-rose-300 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {rating.comment && (
                        <p className="mt-3 text-sm leading-relaxed text-white/85">
                          {rating.comment}
                        </p>
                      )}

                      {rating.tags.length > 0 && (
                        <p className="mt-3 text-xs font-medium text-[#E6A93C]/85">
                          {rating.tags.join(' · ')}
                        </p>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* Content & AI Tab */
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="rounded-3xl border border-white/[0.08] bg-[#0B0B10] p-6 lg:col-span-7">
                <h2 className="font-display text-lg font-bold text-white">
                  Catalog Sources
                </h2>
                <p className="mt-0.5 text-xs text-white/50">
                  Live movie inventory currently loaded in Temple Cinema
                </p>

                <div className="mt-6 space-y-4">
                  {catalogRows.map((row) => {
                    const Icon = row.icon;
                    const pct = sourceTotal > 0 ? Math.round((row.count / sourceTotal) * 100) : 0;
                    return (
                      <div key={row.label} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <div className="flex items-center gap-2 text-white/85">
                            <Icon className="h-4 w-4 text-white/50" />
                            <span>{row.label}</span>
                          </div>
                          <span className="font-mono text-xs tabular-nums text-white/70">
                            {row.count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                          <div
                            className={`h-full rounded-full ${row.barClass} transition-[width] duration-500`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-6 grid grid-cols-2 gap-3 border-t border-white/[0.06] pt-4 sm:grid-cols-3">
                  <div>
                    <p className="font-mono text-xl font-bold tabular-nums text-white">
                      {catalogBreakdown.aiMoviesCount}
                    </p>
                    <p className="text-xs text-white/45">AI Movies Genre</p>
                  </div>
                  <div>
                    <p className="font-mono text-xl font-bold tabular-nums text-white">
                      {catalogBreakdown.tmdbUpcoming}
                    </p>
                    <p className="text-xs text-white/45">TMDB Upcoming</p>
                  </div>
                  <div>
                    <p className="font-mono text-xl font-bold tabular-nums text-white">
                      {data?.counts.vaultMovies != null
                        ? data.counts.vaultMovies
                        : catalogBreakdown.vaultMovies}
                    </p>
                    <p className="text-xs text-white/45">Firestore Vault Docs</p>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-4 lg:col-span-5">
                <div className="rounded-3xl border border-white/[0.08] bg-[#0B0B10] p-6">
                  <h2 className="font-display text-lg font-bold text-white">
                    Reels Engagement Sample
                  </h2>
                  <p className="mt-0.5 text-xs text-white/50">
                    Summed across {userReelStats.totalReelsLoaded} most recent reels
                  </p>

                  <div className="mt-5 grid grid-cols-3 gap-3">
                    <div>
                      <p className="font-mono text-xl font-bold tabular-nums text-white">
                        {formatCompactNumber(userReelStats.totalReelViews)}
                      </p>
                      <p className="text-xs text-white/45">Views</p>
                    </div>
                    <div>
                      <p className="font-mono text-xl font-bold tabular-nums text-white">
                        {formatCompactNumber(userReelStats.totalReelLikes)}
                      </p>
                      <p className="text-xs text-white/45">Likes</p>
                    </div>
                    <div>
                      <p className="font-mono text-xl font-bold tabular-nums text-white">
                        {formatCompactNumber(userReelStats.totalReelComments)}
                      </p>
                      <p className="text-xs text-white/45">Comments</p>
                    </div>
                  </div>
                </div>

                <div className="rounded-3xl border border-[#E6A93C]/25 bg-[#0B0B10] p-6">
                  <h2 className="font-display text-lg font-bold text-white">
                    Submission Queue
                  </h2>
                  <p className="mt-1 text-xs text-white/55">
                    {data?.counts.totalSubmissions ?? 0} movie requests ·{' '}
                    {data?.counts.totalMusicSubmissions ?? 0} music uploads total
                  </p>

                  <div className="mt-4 flex items-end justify-between gap-3">
                    <div>
                      <p className="font-mono text-3xl font-bold tabular-nums text-[#F5C563]">
                        {totalPendingCount}
                      </p>
                      <p className="text-xs text-white/50">Awaiting admin review</p>
                    </div>
                    {onOpenApprovals && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenApprovals();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#F5C563] to-[#CC8C24] px-4 py-2.5 text-xs font-bold text-[#050507] transition hover:brightness-110 cursor-pointer"
                      >
                        Open Approvals
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
