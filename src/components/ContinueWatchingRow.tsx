import { memo, useMemo, useState } from 'react';
import { Film, Play, X } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { getFallbackPosterByKey, resolveStaticPosterAsset } from '../data/staticShowcaseCatalog';
import type { Movie, WatchProgressEntry } from '../types/cinema';
import { formatPlaybackTime } from '../utils/format';

interface ContinueWatchingRowProps {
  movies: Movie[];
  entries: WatchProgressEntry[];
  onResumeMovie: (movie: Movie) => void;
  onRemoveProgress: (movieId: string) => void;
}

function ContinueThumbnail({
  src,
  title,
}: {
  src: string;
  title: string;
}) {
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);
  const resolvedSrc =
    fallbackLevel === 0
      ? src || resolveStaticPosterAsset('', title)
      : fallbackLevel === 1
        ? getFallbackPosterByKey(title)
        : '';

  if (!resolvedSrc || fallbackLevel === 2) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#18181B] to-[#09090B]">
        <Film className="h-7 w-7 text-[#E5A93B]/60" aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={`${title} frame`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFallbackLevel((prev) => (prev === 0 ? 1 : 2))}
      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
    />
  );
}

export const ContinueWatchingRow = memo(function ContinueWatchingRow({
  movies,
  entries,
  onResumeMovie,
  onRemoveProgress,
}: ContinueWatchingRowProps) {
  const { t } = useLanguage();

  const { items, starterPicks } = useMemo(() => {
    const movieMap = new Map(movies.map((m) => [m.id, m]));
    const resolved = entries
      .map((entry) => {
        const movie = movieMap.get(entry.movieId);
        if (!movie) return null;
        const pct = Math.min(
          99,
          Math.max(2, Math.round((entry.progressSeconds / entry.durationSeconds) * 100))
        );
        return { movie, entry, pct };
      })
      .filter((item): item is { movie: Movie; entry: WatchProgressEntry; pct: number } => item !== null)
      .slice(0, 8);
    return {
      items: resolved,
      starterPicks: resolved.length === 0 ? movies.slice(0, 4) : [],
    };
  }, [movies, entries]);

  if (movies.length === 0) return null;

  return (
    <section
      id="continue-watching"
      aria-label={t('continueWatchingTitle')}
      className="perf-section perf-row border-b border-white/[0.06] bg-[#050507]"
    >
      <div className="mx-auto max-w-[1440px] px-4 py-7 sm:px-6 lg:px-8">
        <div className="flex items-end justify-between gap-4 mb-5">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#FAFAFA]">
              {t('continueWatchingTitle')}
            </h2>
            <p className="text-xs sm:text-sm text-[#A1A1AA] mt-0.5">
              {items.length > 0
                ? t('continueWatchingSubtitle')
                : 'Start watching any movie below to save your timestamp and resume right where you stopped.'}
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-[#8E8E98] shrink-0">
            {items.length > 0
              ? `${items.length} ${items.length === 1 ? t('movieSingular') : t('moviePlural')}`
              : `${starterPicks.length} ready`}
          </span>
        </div>

        {items.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            {items.map(({ movie, entry, pct }) => {
              const remaining = Math.max(0, entry.durationSeconds - entry.progressSeconds);
              return (
                <article
                  key={movie.id}
                  onClick={() => onResumeMovie(movie)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onResumeMovie(movie);
                    }
                  }}
                  aria-label={`${t('resumePlayback')} ${movie.title} at ${formatPlaybackTime(entry.progressSeconds)}`}
                  className="studio-card perf-card group relative flex flex-col overflow-hidden rounded-2xl cursor-pointer md:hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93B]"
                >
                  <div className="relative aspect-video w-full overflow-hidden bg-[#14141A]">
                    <ContinueThumbnail
                      src={movie.backdropUrl || movie.posterUrl}
                      title={movie.title}
                    />

                    <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-black/25 to-transparent" />

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveProgress(movie.id);
                      }}
                      aria-label={`${t('removeContinueWatching')} ${movie.title}`}
                      title={t('removeContinueWatching')}
                      className="absolute top-2.5 right-2.5 rounded-xl border border-white/[0.14] bg-[#050507]/85 p-1.5 text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA] opacity-90 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <span className="flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-[#050507]/80 text-[#F5C563] shadow-lg transition-transform duration-200 group-hover:scale-110 group-hover:bg-[#E6A93C] group-hover:text-[#050507] group-hover:border-[#F5C563]">
                        <Play className="h-4.5 w-4.5 fill-current ml-0.5" aria-hidden="true" />
                      </span>
                    </div>

                    <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#E4E4E7]">
                      <span className="text-[#F5C563] font-semibold">
                        {t('resumePlayback')} · {formatPlaybackTime(entry.progressSeconds)}
                      </span>
                      <span className="text-white/70">
                        {formatPlaybackTime(remaining)} {t('timeLeftLabel')}
                      </span>
                    </div>

                    {/* Luminous Playback progress bar */}
                    <div className="absolute bottom-0 inset-x-0 h-[3px] bg-white/10">
                      <div
                        className="h-full bg-gradient-to-r from-[#E6A93C] to-[#F5C563] shadow-[0_0_10px_rgba(245,197,99,0.65)] transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <h3 className="font-display text-sm font-semibold text-[#FAFAFA] truncate group-hover:text-[#F5C563] transition-colors">
                        {movie.title}
                      </h3>
                      <p className="text-[11px] text-[#8E8E98] font-mono tabular-nums truncate">
                        {movie.genre} · {formatPlaybackTime(entry.progressSeconds)} /{' '}
                        {formatPlaybackTime(entry.durationSeconds)}
                      </p>
                    </div>
                    <span className="font-mono text-xs tabular-nums font-semibold text-[#F5C563] shrink-0">
                      {pct}%
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            {starterPicks.map((movie) => (
              <article
                key={movie.id}
                onClick={() => onResumeMovie(movie)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onResumeMovie(movie);
                  }
                }}
                aria-label={`Start watching ${movie.title}`}
                className="studio-card perf-card group relative flex flex-col overflow-hidden rounded-2xl cursor-pointer md:hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93B]"
              >
                <div className="relative aspect-video w-full overflow-hidden bg-[#14141A]">
                  <ContinueThumbnail
                    src={movie.backdropUrl || movie.posterUrl}
                    title={movie.title}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-black/25 to-transparent" />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-[#050507]/80 text-[#F5C563] shadow-lg transition-transform duration-200 group-hover:scale-110 group-hover:bg-[#E6A93C] group-hover:text-[#050507] group-hover:border-[#F5C563]">
                      <Play className="h-4.5 w-4.5 fill-current ml-0.5" aria-hidden="true" />
                    </span>
                  </div>
                  <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#E4E4E7]">
                    <span className="text-[#F5C563] font-semibold">Watch Now</span>
                    <span className="text-white/70">{movie.duration}</span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-semibold text-[#FAFAFA] truncate group-hover:text-[#F5C563] transition-colors">
                      {movie.title}
                    </h3>
                    <p className="text-[11px] text-[#8E8E98] font-mono tabular-nums truncate">
                      {movie.genre} · {movie.quality}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-[#F5C563] shrink-0">0%</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
});
