import { memo, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  Play,
  Star,
} from 'lucide-react';
import { getOptimizedPosterSrcSet, getOptimizedPosterUrl } from '../services/cloudinary';
import { getFallbackPosterByKey, resolveStaticPosterAsset } from '../data/staticShowcaseCatalog';
import type { Movie } from '../types/cinema';

interface FreeMoviesRowProps {
  movies: Movie[];
  onSelectMovie: (movie: Movie) => void;
  onDownload: (movie: Movie) => void;
  onSeeAll: () => void;
}

function FreePosterImage({ posterUrl, title }: { posterUrl: string; title: string }) {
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
        <Film className="h-8 w-8 text-emerald-400/60 mb-2" aria-hidden="true" />
        <span className="font-display text-xs font-medium text-[#D4D4D8] line-clamp-2">
          {title}
        </span>
      </div>
    );
  }

  const srcSet = getOptimizedPosterSrcSet(resolvedSrc);

  return (
    <img
      src={getOptimizedPosterUrl(resolvedSrc, 360)}
      srcSet={srcSet || undefined}
      sizes="(max-width: 640px) 46vw, (max-width: 1024px) 28vw, 18vw"
      alt={`${title} poster`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFallbackLevel((prev) => (prev === 0 ? 1 : 2))}
      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
    />
  );
}

export const FreeMoviesRow = memo(function FreeMoviesRow({
  movies,
  onSelectMovie,
  onDownload,
  onSeeAll,
}: FreeMoviesRowProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const archiveMovies = useMemo(() => {
    const seen = new Set<string>();
    const list: Movie[] = [];
    for (const m of movies) {
      if (m.sourceType !== 'archive' || !m.videoUrl) continue;
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      list.push(m);
    }
    return list;
  }, [movies]);

  if (archiveMovies.length === 0) return null;

  const scrollRow = (dir: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(320, el.clientWidth * 0.72), behavior: 'smooth' });
  };

  return (
    <section
      id="free-movies"
      aria-label="Free Public Domain Full Movies"
      className="perf-section perf-row border-b border-white/[0.06] bg-[#050507]"
    >
      <div className="mx-auto w-full max-w-[1440px] px-4 py-9 sm:px-6 lg:px-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-emerald-400">
            Internet Archive · {archiveMovies.length} Full Movies Ready
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]">
            Watch Free Full Movies
          </h2>
          <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-2xl">
            Stream and download public-domain and open-licensed classic films in full MP4. TMDB titles stay live alongside them with ratings, details, and official trailers.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => scrollRow(-1)}
            aria-label="Scroll free movies left"
            className="hidden sm:inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.1] bg-[#0B0B10] text-[#D4D4D8] hover:border-emerald-400/60 hover:text-emerald-300 cursor-pointer transition-colors"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => scrollRow(1)}
            aria-label="Scroll free movies right"
            className="hidden sm:inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.1] bg-[#0B0B10] text-[#D4D4D8] hover:border-emerald-400/60 hover:text-emerald-300 cursor-pointer transition-colors"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onSeeAll}
            className="min-h-[44px] inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-[#E6A93C] hover:text-[#F5C563] cursor-pointer transition-colors whitespace-nowrap px-1"
          >
            <span>Explore Catalog</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="flex gap-3.5 overflow-x-auto no-scrollbar pb-2 snap-x snap-mandatory"
      >
        {archiveMovies.map((movie) => (
          <article
            key={movie.id}
            className="studio-card group relative flex w-[164px] sm:w-[188px] shrink-0 snap-start flex-col overflow-hidden rounded-2xl hover:border-emerald-400/45"
          >
            <button
              type="button"
              onClick={() => onSelectMovie(movie)}
              className="relative aspect-[2/3] w-full overflow-hidden bg-[#111116] text-left cursor-pointer"
            >
              <FreePosterImage posterUrl={movie.posterUrl} title={movie.title} />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#050507]/95 via-transparent to-black/45"
              />
              <div className="absolute inset-x-2.5 top-2 flex items-center justify-between font-mono text-[10px] tabular-nums">
                <span className="font-bold uppercase tracking-wider text-emerald-300 drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
                  Free
                </span>
                <span className="inline-flex items-center gap-0.5 font-semibold text-[#F5C563] drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
                  <Star className="h-2.5 w-2.5 fill-[#F5C563] text-[#F5C563]" aria-hidden="true" />
                  {(movie.imdbRating ?? 7.4).toFixed(1)}
                </span>
              </div>
              <div className="absolute inset-x-2.5 bottom-2 flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-200">
                <span>{movie.year}</span>
                <span>{movie.duration || 'Full MP4'}</span>
              </div>
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-400 text-[#050507] shadow-lg">
                  <Play className="h-5 w-5 fill-[#050507] ml-0.5" aria-hidden="true" />
                </span>
              </div>
            </button>

            <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectMovie(movie)}
                  className="w-full text-left font-display text-xs sm:text-sm font-bold text-[#FAFAFA] line-clamp-1 hover:text-emerald-300 cursor-pointer"
                >
                  {movie.title}
                </button>
                <p className="mt-0.5 truncate text-[11px] text-[#A1A1AA]">
                  {movie.genre} · {movie.quality || 'HD'}
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectMovie(movie)}
                  className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500/16 border border-emerald-400/35 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/26 cursor-pointer transition-colors"
                >
                  <Play className="h-3.5 w-3.5 fill-emerald-200 shrink-0" aria-hidden="true" />
                  <span>Watch</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDownload(movie)}
                  aria-label={`Download ${movie.title}`}
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C]/50 hover:text-[#F5C563] cursor-pointer transition-colors shrink-0"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
      </div>
    </section>
  );
});
