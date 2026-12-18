import { memo, useMemo, useState } from 'react';
import { Download, Film, Play, TrendingUp } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { getOptimizedPosterUrl } from '../services/cloudinary';
import { getFallbackPosterByKey, resolveStaticPosterAsset } from '../data/staticShowcaseCatalog';
import { isTrailerOnlyMovie } from '../utils/movieMetadata';
import type { Movie } from '../types/cinema';

interface TrendingNowProps {
  movies: Movie[];
  onDownload: (movie: Movie) => void;
  onSelectMovie: (movie: Movie) => void;
}

function TrendingPoster({ posterUrl, title }: { posterUrl: string; title: string }) {
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);
  const resolvedSrc =
    fallbackLevel === 0
      ? posterUrl || resolveStaticPosterAsset('', title)
      : fallbackLevel === 1
        ? getFallbackPosterByKey(title)
        : '';

  if (!resolvedSrc || fallbackLevel === 2) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-[#18181B] to-[#09090B] p-4 text-center">
        <Film className="h-8 w-8 text-[#E5A93B]/60 mb-2" aria-hidden="true" />
        <span className="font-display text-xs font-medium text-[#D4D4D8] line-clamp-2">
          {title}
        </span>
      </div>
    );
  }

  return (
    <img
      src={getOptimizedPosterUrl(resolvedSrc, 360)}
      alt={`${title} poster`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFallbackLevel((prev) => (prev === 0 ? 1 : 2))}
      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
    />
  );
}

export const TrendingNow = memo(function TrendingNow({ movies, onDownload, onSelectMovie }: TrendingNowProps) {
  const { t } = useLanguage();
  const topFive = useMemo(() => {
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    return [...movies]
      .sort((a, b) => {
        const aIsVaultCustom =
          !a.isSeeded && a.sourceType !== 'tmdb' && a.sourceType !== 'archive' &&
          now - (new Date(a.createdAt).getTime() || 0) < sevenDaysMs
            ? 1
            : 0;
        const bIsVaultCustom =
          !b.isSeeded && b.sourceType !== 'tmdb' && b.sourceType !== 'archive' &&
          now - (new Date(b.createdAt).getTime() || 0) < sevenDaysMs
            ? 1
            : 0;
        if (aIsVaultCustom !== bIsVaultCustom) return bIsVaultCustom - aIsVaultCustom;
        const aTmdb = a.sourceType === 'tmdb' ? 1 : 0;
        const bTmdb = b.sourceType === 'tmdb' ? 1 : 0;
        if (aTmdb !== bTmdb) return bTmdb - aTmdb;
        return b.downloads - a.downloads;
      })
      .slice(0, 5);
  }, [movies]);

  if (topFive.length === 0) return null;

  return (
    <section
      id="trending-now"
      aria-labelledby="trending-heading"
      className="perf-section perf-row border-b border-white/[0.06] bg-[#050507]"
    >
      <div className="mx-auto max-w-[1440px] px-4 py-9 sm:px-6 lg:px-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-6">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-[0.16em] text-[#E5A93B] mb-1.5">
              <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('trendingEyebrow')}</span>
            </div>
            <h2
              id="trending-heading"
              className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]"
            >
              {t('trendingHeading')}
            </h2>
          </div>

          <p className="text-xs text-[#8E8E98] font-mono tabular-nums">
            {t('trendingSubtitle', { count: topFive.length })}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 sm:gap-5">
          {topFive.map((movie, index) => {
            const rank = String(index + 1).padStart(2, '0');
            return (
              <article
                key={movie.id}
                className="studio-card perf-card group flex flex-col overflow-hidden rounded-2xl md:hover:-translate-y-0.5 hover:border-[#E6A93C]/45"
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
                  aria-label={`Preview ${movie.title}`}
                  className="relative aspect-[4/3] w-full overflow-hidden bg-[#14141A] cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#E5A93B]"
                >
                  <TrendingPoster posterUrl={movie.posterUrl} title={movie.title} />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/28 to-black/15" />

                  <span className="studio-rank-numeral absolute top-2 left-3 font-display text-3xl sm:text-4xl font-extrabold tabular-nums tracking-tight leading-none">
                    {rank}
                  </span>

                  <div className="pointer-events-none hidden sm:flex absolute inset-0 items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full border border-[#F5C563]/65 bg-[#050507]/88 text-[#F5C563] shadow-[0_8px_24px_rgba(0,0,0,0.75)]">
                      <Play className="h-4.5 w-4.5 fill-current ml-0.5" aria-hidden="true" />
                    </span>
                  </div>

                  <span className="absolute bottom-2.5 right-3 inline-flex items-center gap-1 text-[11px] font-semibold text-[#FAFAFA] opacity-0 group-hover:opacity-100 transition-opacity">
                    <Play className="h-3 w-3 text-[#F5C563] fill-current" aria-hidden="true" />
                    {t('preview')}
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <div className="flex items-center gap-1.5 text-[11px] text-[#A1A1AA] mb-1">
                      <span>{movie.genre}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{movie.quality}</span>
                    </div>

                    <h3 className="font-display text-sm font-semibold text-[#FAFAFA] line-clamp-1 mb-2">
                      <button
                        type="button"
                        onClick={() => onSelectMovie(movie)}
                        className="text-left hover:text-[#F5C563] transition-colors cursor-pointer"
                      >
                        {movie.title}
                      </button>
                    </h3>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.06]">
                    <span className="font-mono text-xs tabular-nums text-[#D4D4D8]">
                      {isTrailerOnlyMovie(movie)
                        ? `TMDB · ${(movie.imdbRating ?? 7.8).toFixed(1)}★`
                        : `${movie.downloads.toLocaleString()} ${t('downloadsLabel')}`}
                    </span>

                    {isTrailerOnlyMovie(movie) ? (
                      <button
                        type="button"
                        onClick={() => onSelectMovie(movie)}
                        aria-label={`Watch trailer for ${movie.title}`}
                        title={`Watch trailer for ${movie.title}`}
                        className="studio-btn-gold min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl p-2 active:scale-[0.96] cursor-pointer"
                      >
                        <Film className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onDownload(movie)}
                        aria-label={`Download ${movie.title}`}
                        title={`Download ${movie.title}`}
                        className="studio-btn-gold min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl p-2 active:scale-[0.96] cursor-pointer"
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
});
