import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Film,
  Pause,
  Play,
  Star,
} from 'lucide-react';
import { getFallbackPosterByKey, resolveStaticPosterAsset } from '../data/staticShowcaseCatalog';
import { getOptimizedPosterSrcSet, getOptimizedPosterUrl } from '../services/cloudinary';
import type { Movie } from '../types/cinema';
import { isTrailerOnlyMovie } from '../utils/movieMetadata';

interface KdramaTrendingSliderProps {
  movies: Movie[];
  onSelectMovie: (movie: Movie) => void;
  onSeeAllKdramas: () => void;
}

const SLIDE_INTERVAL_MS = 4500;

function KdramaPoster({ src, title }: { src: string; title: string }) {
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);
  const resolvedSrc =
    fallbackLevel === 0
      ? src || resolveStaticPosterAsset('', title)
      : fallbackLevel === 1
        ? getFallbackPosterByKey(title)
        : '';

  if (!resolvedSrc || fallbackLevel === 2) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-[#18181B] to-[#0A0A0C] p-3 text-center">
        <Film className="mb-1.5 h-7 w-7 text-[#E6A93C]/55" aria-hidden="true" />
        <span className="line-clamp-2 font-display text-xs font-medium text-[#D4D4D8]">
          {title}
        </span>
      </div>
    );
  }

  return (
    <img
      src={getOptimizedPosterUrl(resolvedSrc, 360)}
      srcSet={getOptimizedPosterSrcSet(resolvedSrc) || undefined}
      sizes="(max-width: 640px) 42vw, 180px"
      alt={`${title} poster`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFallbackLevel((prev) => (prev === 0 ? 1 : 2))}
      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
    />
  );
}

export function KdramaTrendingSlider({
  movies,
  onSelectMovie,
  onSeeAllKdramas,
}: KdramaTrendingSliderProps) {
  const kdramas = useMemo(() => {
    const seen = new Set<string>();
    const list: Movie[] = [];
    for (const m of movies) {
      if (m.mediaKind === 'music') continue;
      const isKdrama =
        m.category === 'K-Drama' ||
        m.language?.toLowerCase() === 'korean' ||
        m.country?.toLowerCase() === 'south korea' ||
        m.id.startsWith('tmdb-kdrama-') ||
        /\b(k-drama|kdrama|korean|seoul)\b/i.test(`${m.title} ${m.synopsis || ''}`);
      if (!isKdrama) continue;
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      list.push(m);
    }
    return list;
  }, [movies]);

  const slides = useMemo(() => kdramas.slice(0, 6), [kdramas]);
  const [activeSlide, setActiveSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const [bannerError, setBannerError] = useState<Record<string, boolean>>({});
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const safeIndex = slides.length === 0 ? 0 : activeSlide % slides.length;
  const activeDrama = slides[safeIndex] || null;

  useEffect(() => {
    if (slides.length <= 1 || paused) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setActiveSlide((prev) => (prev + 1) % slides.length);
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [slides.length, paused]);

  if (kdramas.length === 0 || !activeDrama) return null;

  const restKdramas = kdramas.filter((m) => m.id !== activeDrama.id).slice(0, 12);
  const isTrailerOnly = isTrailerOnlyMovie(activeDrama);

  const rawBannerSrc = activeDrama.backdropUrl || activeDrama.posterUrl || '';
  const bannerFailed = Boolean(bannerError[activeDrama.id]);
  const bannerSrc = bannerFailed
    ? getFallbackPosterByKey(activeDrama.title)
    : getOptimizedPosterUrl(rawBannerSrc, 1280);

  const goPrev = () => {
    setActiveSlide((prev) => (prev - 1 + slides.length) % slides.length);
  };

  const goNext = () => {
    setActiveSlide((prev) => (prev + 1) % slides.length);
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const startX = touchStartXRef.current;
    const startY = touchStartYRef.current;
    const endX = e.changedTouches[0]?.clientX ?? null;
    const endY = e.changedTouches[0]?.clientY ?? null;
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    if (startX === null || endX === null) return;
    const dx = startX - endX;
    const dy = startY !== null && endY !== null ? startY - endY : 0;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    if (dx > 0) goNext();
    else goPrev();
  };

  return (
    <section
      id="trending-kdramas"
      aria-label="Trending K-Dramas"
      className="perf-section perf-row border-b border-white/[0.06] bg-[#050507]"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-9 sm:px-6 lg:px-8">
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#E6A93C] mb-1">
              Seoul Spotlight · {kdramas.length} Titles
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]">
              Trending K-Dramas
            </h2>
          </div>

          <button
            type="button"
            onClick={onSeeAllKdramas}
            className="min-h-[44px] inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-[#E6A93C] hover:text-[#F5C563] transition-colors whitespace-nowrap shrink-0 cursor-pointer px-1"
          >
            <span>See All</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Featured K-Drama Stage Banner */}
        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="relative overflow-hidden rounded-[22px] border border-white/[0.09] bg-[#0B0B10] shadow-[0_24px_60px_rgba(0,0,0,0.65)] touch-pan-y"
        >
          <div
            aria-hidden="true"
            className="studio-hairline-gold pointer-events-none absolute inset-x-0 top-0 z-20 h-[1px]"
          />

          <div className="relative h-[280px] sm:h-[340px] md:h-[380px] w-full overflow-hidden">
            {bannerSrc ? (
              <img
                key={`${activeDrama.id}-${bannerFailed ? 'fb' : 'main'}`}
                src={bannerSrc}
                alt={activeDrama.title}
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() =>
                  setBannerError((prev) =>
                    prev[activeDrama.id] ? prev : { ...prev, [activeDrama.id]: true }
                  )
                }
                className="h-full w-full object-cover object-center transition-opacity duration-500"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#18181B] to-[#050507]">
                <Film className="h-12 w-12 text-[#E6A93C]/40" aria-hidden="true" />
              </div>
            )}

            <div className="absolute inset-0 bg-gradient-to-r from-[#050507]/96 via-[#050507]/68 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/25 to-black/20" />

            {/* Top Index */}
            <div className="absolute left-5 right-5 top-5 z-10 flex items-center justify-between sm:left-8 sm:right-8">
              <div className="flex items-center gap-2 font-mono text-xs tabular-nums text-white/85">
                <span className="font-bold text-[#F5C563]">
                  No. {String(safeIndex + 1).padStart(2, '0')}
                </span>
                <span aria-hidden="true" className="text-white/30">
                  /
                </span>
                <span className="text-white/60">
                  {String(slides.length).padStart(2, '0')}
                </span>
              </div>

              {slides.length > 1 && (
                <div className="hidden sm:flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={goPrev}
                    aria-label="Previous K-Drama slide"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.12] bg-[#050507]/82 text-white transition hover:border-[#E6A93C] hover:text-[#F5C563] cursor-pointer"
                  >
                    <ChevronLeft className="h-4.5 w-4.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={goNext}
                    aria-label="Next K-Drama slide"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.12] bg-[#050507]/82 text-white transition hover:border-[#E6A93C] hover:text-[#F5C563] cursor-pointer"
                  >
                    <ChevronRight className="h-4.5 w-4.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            {/* Bottom Content Overlay */}
            <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col justify-end p-5 sm:p-8 max-w-2xl">
              <div className="mb-2 flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-white/85">
                <span className="font-bold text-[#F5C563]">{activeDrama.year}</span>
                {activeDrama.duration && (
                  <>
                    <span aria-hidden="true" className="text-white/35">·</span>
                    <span>{activeDrama.duration}</span>
                  </>
                )}
                <span aria-hidden="true" className="text-white/35">·</span>
                <span className="inline-flex items-center gap-1 text-[#F5C563]">
                  <Star className="h-3.5 w-3.5 fill-[#F5C563]" aria-hidden="true" />
                  {(activeDrama.imdbRating ?? 7.9).toFixed(1)}
                </span>
                <span aria-hidden="true" className="text-white/35">·</span>
                <span>{isTrailerOnly ? 'Official Trailer' : 'Full Stream'}</span>
              </div>

              <h3 className="font-display text-2xl sm:text-3xl md:text-4xl font-extrabold leading-[1.06] text-white line-clamp-2 drop-shadow-[0_4px_20px_rgba(0,0,0,0.8)]">
                {activeDrama.title}
              </h3>

              <p className="mt-2 max-w-xl text-xs sm:text-sm leading-relaxed text-white/80 line-clamp-2">
                {activeDrama.synopsis}
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onSelectMovie(activeDrama)}
                  className="studio-btn-gold min-h-[44px] inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs sm:text-sm font-bold active:scale-[0.98] cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>{isTrailerOnly ? 'Watch Trailer' : 'Play K-Drama'}</span>
                </button>

                {slides.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setPaused((p) => !p)}
                    aria-label={paused ? 'Resume auto-slide' : 'Pause auto-slide'}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.14] bg-[#050507]/82 text-white/90 transition hover:border-[#E6A93C] hover:text-[#F5C563] cursor-pointer"
                  >
                    {paused ? (
                      <Play className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Pause className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Animated Progress Indicators */}
            {slides.length > 1 && (
              <div className="absolute bottom-5 right-5 z-10 flex items-center gap-1.5 sm:bottom-8 sm:right-8">
                {slides.map((slide, idx) => {
                  const active = idx === safeIndex;
                  return (
                    <button
                      key={slide.id}
                      type="button"
                      onClick={() => setActiveSlide(idx)}
                      aria-label={`Show K-Drama slide ${idx + 1}: ${slide.title}`}
                      className="min-h-[32px] min-w-[20px] inline-flex items-center justify-center cursor-pointer"
                    >
                      <span
                        className={`relative h-1.5 overflow-hidden rounded-full transition-all ${
                          active ? 'w-8 bg-white/25' : 'w-2 bg-white/30 hover:bg-white/55'
                        }`}
                      >
                        {active && (
                          <span
                            key={`kd-prog-${slide.id}-${safeIndex}`}
                            className={`absolute inset-0 bg-[#F5C563] ${
                              !paused ? 'animate-hero-progress' : ''
                            }`}
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Aligned Horizontal Poster Strip */}
        {restKdramas.length > 0 && (
          <div className="flex gap-3.5 overflow-x-auto pb-1 no-scrollbar snap-x snap-mandatory">
            {restKdramas.map((drama) => (
              <button
                key={drama.id}
                type="button"
                onClick={() => onSelectMovie(drama)}
                className="group w-[144px] sm:w-[168px] shrink-0 snap-start text-left cursor-pointer"
              >
                <div className="studio-card relative aspect-[2/3] w-full overflow-hidden rounded-2xl">
                  <KdramaPoster src={drama.posterUrl || drama.backdropUrl || ''} title={drama.title} />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#050507]/90 via-transparent to-black/25" />
                  <div className="absolute inset-x-2.5 bottom-2 flex items-center justify-between font-mono text-[11px] tabular-nums text-white/90">
                    <span className="inline-flex items-center gap-0.5 text-[#F5C563] font-semibold">
                      <Star className="h-3 w-3 fill-[#F5C563]" aria-hidden="true" />
                      {(drama.imdbRating ?? 7.9).toFixed(1)}
                    </span>
                    <span className="text-white/70">{drama.year}</span>
                  </div>
                </div>
                <p className="mt-2 truncate font-display text-xs sm:text-sm font-semibold text-[#FAFAFA] group-hover:text-[#F5C563] transition-colors">
                  {drama.title}
                </p>
                <p className="mt-0.5 truncate text-[11px] text-[#A1A1AA]">
                  {isTrailerOnlyMovie(drama) ? 'Official Trailer' : 'K-Drama'} · {drama.duration}
                </p>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
