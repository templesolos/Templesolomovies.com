import { memo, useMemo, useState } from 'react';
import { ArrowRight, Bookmark, Download, Film, Play, Sparkles, Star } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { getOptimizedPosterSrcSet, getOptimizedPosterUrl } from '../services/cloudinary';
import { getFallbackPosterByKey, resolveStaticPosterAsset } from '../data/staticShowcaseCatalog';
import { isTrailerOnlyMovie } from '../utils/movieMetadata';
import type { MovieRatingSummary } from '../hooks/useMovieRatings';
import type { Movie } from '../types/cinema';

interface NewReleasesRowProps {
  movies: Movie[];
  savedMovieIds: Set<string>;
  ratingsByMovie: Record<string, MovieRatingSummary>;
  onSelectMovie: (movie: Movie) => void;
  onDownload: (movie: Movie) => void;
  onToggleSave: (movie: Movie) => void;
  onSeeAll: () => void;
}

function NewReleasePoster({ posterUrl, title }: { posterUrl: string; title: string }) {
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);
  const resolvedSrc =
    fallbackLevel === 0
      ? posterUrl || resolveStaticPosterAsset('', title)
      : fallbackLevel === 1
        ? getFallbackPosterByKey(title)
        : '';

  if (!resolvedSrc || fallbackLevel === 2) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-[#18181B] to-[#0A0A0C] p-4 text-center">
        <Film className="h-8 w-8 text-[#E6A93C]/60 mb-2" aria-hidden="true" />
        <span className="font-display text-xs font-medium text-[#D4D4D8] line-clamp-2">
          {title}
        </span>
      </div>
    );
  }

  const srcSet = resolvedSrc ? getOptimizedPosterSrcSet(resolvedSrc) : '';

  return (
    <img
      src={getOptimizedPosterUrl(resolvedSrc, 360)}
      srcSet={srcSet || undefined}
      sizes="(max-width: 640px) 46vw, (max-width: 1024px) 32vw, 16vw"
      alt={`${title} poster`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFallbackLevel((prev) => (prev === 0 ? 1 : 2))}
      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
    />
  );
}

export const NewReleasesRow = memo(function NewReleasesRow({
  movies,
  savedMovieIds,
  ratingsByMovie,
  onSelectMovie,
  onDownload,
  onToggleSave,
  onSeeAll,
}: NewReleasesRowProps) {
  const { t } = useLanguage();

  const recentMovies = useMemo(() => {
    return [...movies]
      .sort((a, b) => {
        const aCustom = !a.isSeeded ? 1 : 0;
        const bCustom = !b.isSeeded ? 1 : 0;
        if (aCustom !== bCustom) return bCustom - aCustom;
        const timeA = new Date(a.createdAt).getTime() || 0;
        const timeB = new Date(b.createdAt).getTime() || 0;
        if (timeA !== timeB) return timeB - timeA;
        return b.year - a.year;
      })
      .slice(0, 6);
  }, [movies]);

  if (recentMovies.length === 0) return null;

  return (
    <section
      id="new-releases"
      aria-labelledby="new-releases-heading"
      className="perf-section perf-row border-b border-white/[0.06] bg-[#050507]"
    >
      <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex items-end justify-between gap-4 mb-5">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-mono uppercase tracking-[0.16em] text-[#E6A93C] mb-1">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('newReleasesEyebrow')}</span>
            </div>
            <h2
              id="new-releases-heading"
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#FAFAFA]"
            >
              {t('newReleasesTitle')}
            </h2>
          </div>

          <button
            type="button"
            onClick={onSeeAll}
            className="min-h-[44px] inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-[#E6A93C] hover:text-[#F5C563] transition-colors whitespace-nowrap shrink-0 cursor-pointer px-1"
          >
            <span>{t('seeAll')}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex overflow-x-auto snap-x snap-mandatory gap-3.5 pb-2 -mx-4 px-4 sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-3 lg:grid-cols-6 sm:gap-4 no-scrollbar">
          {recentMovies.map((movie) => {
            const isSaved = savedMovieIds.has(movie.id);
            const ratingSummary = ratingsByMovie[movie.id];
            const ratingLabel = ratingSummary?.count
              ? ratingSummary.average.toFixed(1)
              : (movie.imdbRating ?? 8.0).toFixed(1);

            return (
              <article
                key={movie.id}
                className="studio-card perf-card group w-[46vw] min-w-[162px] max-w-[210px] shrink-0 snap-start sm:w-auto sm:max-w-none flex flex-col overflow-hidden rounded-2xl md:hover:-translate-y-0.5 hover:border-[#E6A93C]/45"
              >
                <div
                  onClick={() => onSelectMovie(movie)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectMovie(movie);
                    }
                  }}
                  aria-label={`Play ${movie.title}`}
                  className="relative aspect-[3/4] w-full overflow-hidden bg-[#14141A] cursor-pointer"
                >
                  <NewReleasePoster posterUrl={movie.posterUrl} title={movie.title} />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/28 to-black/15" />

                  <span className="absolute top-2.5 left-2.5 font-mono text-[11px] font-bold tabular-nums text-[#F5C563] drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
                    {movie.year}
                  </span>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSave(movie);
                    }}
                    aria-label={
                      isSaved
                        ? `Remove ${movie.title} from My List`
                        : `Add ${movie.title} to My List`
                    }
                    className={`absolute top-2 right-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                      isSaved
                        ? 'bg-[#E6A93C] border-[#E6A93C] text-[#050507]'
                        : 'bg-[#050507]/85 border-white/[0.14] text-[#FAFAFA] hover:border-[#E6A93C]'
                    }`}
                  >
                    <Bookmark
                      className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`}
                      aria-hidden="true"
                    />
                  </button>

                  <div className="pointer-events-none hidden sm:flex absolute inset-0 items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                    <span className="flex h-12 w-12 items-center justify-center rounded-full border border-[#F5C563]/65 bg-[#050507]/88 text-[#F5C563] shadow-[0_8px_24px_rgba(0,0,0,0.7)]">
                      <Play className="h-4.5 w-4.5 fill-current ml-0.5" aria-hidden="true" />
                    </span>
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between p-3">
                  <div>
                    <h3 className="font-display text-xs sm:text-sm font-semibold text-[#FAFAFA] line-clamp-1">
                      <button
                        type="button"
                        onClick={() => onSelectMovie(movie)}
                        className="text-left hover:text-[#F5C563] transition-colors cursor-pointer"
                      >
                        {movie.title}
                      </button>
                    </h3>
                    <div className="mt-1 flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums text-[#8E8E98]">
                      <span className="truncate">{movie.genre}</span>
                      <span className="inline-flex items-center gap-0.5 text-[#F5C563] shrink-0">
                        <Star className="h-2.5 w-2.5 fill-[#F5C563]" aria-hidden="true" />
                        <span>{ratingLabel}</span>
                      </span>
                    </div>
                  </div>

                  {isTrailerOnlyMovie(movie) ? (
                    <button
                      type="button"
                      onClick={() => onSelectMovie(movie)}
                      className="mt-2.5 min-h-[44px] w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E6A93C]/35 bg-[#14141B] px-2.5 py-2 text-xs font-medium text-[#F5C563] hover:border-[#E6A93C] transition-colors cursor-pointer"
                    >
                      <Film className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                      <span>Watch Trailer</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onDownload(movie)}
                      className="mt-2.5 min-h-[44px] w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#14141B] px-2.5 py-2 text-xs font-medium text-[#FAFAFA] hover:border-[#E6A93C]/70 hover:text-[#F5C563] transition-colors cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                      <span>{t('download')}</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
});
