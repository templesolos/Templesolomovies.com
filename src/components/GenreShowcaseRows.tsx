import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Bookmark, Film, Play, Star } from 'lucide-react';
import { isUploadedTempleMusic } from '../constants/musicGenres';
import { useLanguage } from '../contexts/LanguageContext';
import {
  getOptimizedPosterSrcSet,
  getOptimizedPosterUrl,
  getOptimizedVideoUrl,
} from '../services/cloudinary';
import { useLowDataMode } from '../utils/lowDataMode';
import { getYouTubeEmbedUrl } from '../utils/youtube';
import { getFallbackPosterByKey, resolveStaticPosterAsset } from '../data/staticShowcaseCatalog';
import type { MovieRatingSummary } from '../hooks/useMovieRatings';
import type { Movie, MovieGenre } from '../types/cinema';

interface GenreShowcaseRowsProps {
  movies: Movie[];
  savedMovieIds: Set<string>;
  ratingsByMovie: Record<string, MovieRatingSummary>;
  onSelectMovie: (movie: Movie) => void;
  onToggleSave: (movie: Movie) => void;
  onSeeAllGenre: (genre: MovieGenre) => void;
}

const SHOWCASE_GENRES: MovieGenre[] = [
  'Action',
  'Nollywood',
  'AI Movies',
  'Sci-Fi',
  'Temple Music',
  'Music',
  'Thriller',
  'Drama',
  'Mystery',
  'Comedy',
  'Documentary',
  'Animation',
  'Horror',
];

const INITIAL_VISIBLE_GENRES = 3;
const GENRES_BATCH_STEP = 3;

function resolvePreviewVideoUrl(movie: Movie): string | null {
  if (movie.mimeType?.startsWith('audio/')) return null;
  const candidate =
    movie.trailerUrl && !getYouTubeEmbedUrl(movie.trailerUrl)
      ? movie.trailerUrl
      : movie.videoUrl;
  if (!candidate || /\.(mp3|m4a|wav|ogg|aac|flac)(\?.*)?$/i.test(candidate)) {
    return null;
  }
  return getOptimizedVideoUrl(candidate, '360p', true);
}

function ShowcasePosterImage({
  posterUrl,
  title,
  previewUrl,
  isHoverPreviewActive,
}: {
  posterUrl: string;
  title: string;
  previewUrl: string | null;
  isHoverPreviewActive: boolean;
}) {
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);
  const [videoReady, setVideoReady] = useState(false);
  const resolvedSrc =
    fallbackLevel === 0
      ? posterUrl || resolveStaticPosterAsset('', title)
      : fallbackLevel === 1
        ? getFallbackPosterByKey(title)
        : '';

  const srcSet = resolvedSrc ? getOptimizedPosterSrcSet(resolvedSrc) : '';

  return (
    <>
      {!resolvedSrc || fallbackLevel === 2 ? (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-[#18181B] to-[#09090B] p-4 text-center">
          <Film className="h-9 w-9 text-[#E5A93B]/60 mb-2" aria-hidden="true" />
          <span className="font-display text-xs font-semibold text-[#D4D4D8] line-clamp-2">
            {title}
          </span>
        </div>
      ) : (
        <img
          src={getOptimizedPosterUrl(resolvedSrc, 360)}
          srcSet={srcSet || undefined}
          sizes="(max-width: 768px) 47vw, 24vw"
          alt={`${title} poster`}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFallbackLevel((prev) => (prev === 0 ? 1 : 2))}
          className="h-full w-full object-cover md:transition-transform md:duration-300 md:group-hover:scale-[1.04]"
        />
      )}

      {isHoverPreviewActive && previewUrl && (
        <video
          src={previewUrl}
          autoPlay
          muted
          loop
          playsInline
          preload="none"
          onCanPlay={() => setVideoReady(true)}
          className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
            videoReady ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </>
  );
}

export const GenreShowcaseRows = memo(function GenreShowcaseRows({
  movies,
  savedMovieIds,
  ratingsByMovie,
  onSelectMovie,
  onToggleSave,
  onSeeAllGenre,
}: GenreShowcaseRowsProps) {
  const { t } = useLanguage();
  const { isLowDataActive } = useLowDataMode();
  const [visibleGenreCount, setVisibleGenreCount] = useState(INITIAL_VISIBLE_GENRES);
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    };
  }, []);

  const handleCardMouseEnter = (cardKey: string) => {
    if (isLowDataActive) return;
    if (typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      return;
    }
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      setHoveredCardId(cardKey);
    }, 620);
  };

  const handleCardMouseLeave = (cardKey: string) => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoveredCardId((prev) => (prev === cardKey ? null : prev));
  };

  const groupedByGenre = useMemo(() => {
    const map = new Map<MovieGenre, Movie[]>();
    const seenMovieIds = new Set<string>();
    for (const movie of movies) {
      if (!movie?.id || seenMovieIds.has(movie.id)) continue;
      seenMovieIds.add(movie.id);

      if (isUploadedTempleMusic(movie)) {
        const templeList = map.get('Temple Music') || [];
        if (templeList.length < 4 && !templeList.some((m) => m.id === movie.id)) {
          templeList.push(movie);
          map.set('Temple Music', templeList);
        }
      }
      const list = map.get(movie.genre);
      if (list) {
        if (list.length < 4 && !list.some((m) => m.id === movie.id)) {
          list.push(movie);
        }
      } else {
        map.set(movie.genre, [movie]);
      }
    }
    return map;
  }, [movies]);

  const activeGenres = useMemo(
    () =>
      SHOWCASE_GENRES.filter((genre) => {
        const items = groupedByGenre.get(genre);
        return Boolean(items && items.length > 0);
      }),
    [groupedByGenre]
  );

  const visibleGenres = activeGenres.slice(0, visibleGenreCount);
  const hasMoreGenres = visibleGenreCount < activeGenres.length;

  useEffect(() => {
    if (!hasMoreGenres) return;
    const sentinel = loadMoreRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') {
      setVisibleGenreCount(activeGenres.length);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleGenreCount((prev) => Math.min(activeGenres.length, prev + GENRES_BATCH_STEP));
        }
      },
      { rootMargin: '450px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreGenres, activeGenres.length]);

  return (
    <section aria-label="Curated Genre Rows" className="perf-section perf-row border-b border-white/[0.06] bg-[#050507]">
      <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8 space-y-10">
        {visibleGenres.map((genre) => {
          const items = groupedByGenre.get(genre) || [];

          return (
            <div key={genre}>
              <div className="flex items-center justify-between gap-4 mb-4">
                <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#F5C563]">
                  {genre}
                </h2>

                <button
                  type="button"
                  onClick={() => onSeeAllGenre(genre)}
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-[#E5A93B] hover:text-[#F5C563] transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] px-1"
                >
                  <span>{t('seeAll')}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex overflow-x-auto snap-x snap-mandatory gap-3.5 pb-2 -mx-4 px-4 md:mx-0 md:px-0 md:pb-0 md:grid md:grid-cols-4 md:gap-5 no-scrollbar">
                {items.map((movie) => {
                  const isSaved = savedMovieIds.has(movie.id);
                  const ratingSummary = ratingsByMovie[movie.id];
                  const ratingLabel = ratingSummary?.count
                    ? ratingSummary.average.toFixed(1)
                    : (movie.imdbRating ?? 8.2).toFixed(1);
                  const cardKey = `${genre}:${movie.id}`;
                  const previewUrl = !isLowDataActive ? resolvePreviewVideoUrl(movie) : null;

                  return (
                    <article
                      key={movie.id}
                      onClick={() => onSelectMovie(movie)}
                      onMouseEnter={() => handleCardMouseEnter(cardKey)}
                      onMouseLeave={() => handleCardMouseLeave(cardKey)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectMovie(movie);
                        }
                      }}
                      aria-label={`Watch ${movie.title}`}
                      className="studio-card perf-card group relative w-[47vw] min-w-[162px] max-w-[220px] shrink-0 snap-start md:w-auto md:max-w-none aspect-[3/4] overflow-hidden rounded-2xl cursor-pointer md:hover:-translate-y-0.5 hover:border-[#E6A93C]/45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93B]"
                    >
                      <ShowcasePosterImage
                        posterUrl={movie.posterUrl}
                        title={movie.title}
                        previewUrl={previewUrl}
                        isHoverPreviewActive={hoveredCardId === cardKey}
                      />

                      {/* Cinematic contrast scrim */}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/35 to-black/20" />

                      {/* Top row: Save button + unboxed age indicator */}
                      <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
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
                          className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl p-2 border transition-colors cursor-pointer ${
                            isSaved
                              ? 'bg-[#E5A93B] border-[#E5A93B] text-[#050507]'
                              : 'bg-[#050507]/85 border-white/[0.14] text-[#FAFAFA] opacity-90 sm:opacity-0 sm:group-hover:opacity-100 hover:border-[#E5A93B]'
                          }`}
                        >
                          <Bookmark
                            className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`}
                            aria-hidden="true"
                          />
                        </button>

                        <span className="font-mono text-[10px] font-semibold tabular-nums text-white/85 drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
                          {movie.ageRating || '16+'}
                        </span>
                      </div>

                      {/* Center subtle hover play cue (desktop hover only) */}
                      <div className="hidden sm:flex pointer-events-none absolute inset-0 items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                        <span className="flex h-12 w-12 items-center justify-center rounded-full border border-[#F5C563]/65 bg-[#050507]/88 text-[#F5C563] shadow-[0_8px_24px_rgba(0,0,0,0.7)]">
                          <Play className="h-5 w-5 fill-current ml-0.5" aria-hidden="true" />
                        </span>
                      </div>

                      {/* Bottom poster title + rating bar */}
                      <div className="absolute bottom-0 inset-x-0 p-3.5 sm:p-4">
                        <h3 className="font-display text-sm sm:text-base font-bold tracking-tight text-[#FAFAFA] line-clamp-2 leading-tight group-hover:text-[#F5C563] transition-colors">
                          {movie.title}
                        </h3>
                        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#D4D4D8]">
                          <span className="truncate">{movie.genre} · {movie.quality}</span>
                          <span className="inline-flex items-center gap-1 text-[#F5C563] shrink-0">
                            <Star className="h-3 w-3 fill-[#F5C563]" aria-hidden="true" />
                            <span>{ratingLabel}</span>
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          );
        })}

        {hasMoreGenres && (
          <div ref={loadMoreRef} className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setVisibleGenreCount(activeGenres.length)}
              className="min-h-[44px] rounded-xl border border-white/[0.1] bg-[#101016] px-5 py-2 text-xs font-semibold text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#F5C563] transition-colors cursor-pointer"
            >
              Show more genres ({activeGenres.length - visibleGenreCount} more)
            </button>
          </div>
        )}
      </div>
    </section>
  );
});
