import { memo, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  Play,
  Plus,
  Star,
  Tv,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import {
  getOptimizedPosterSrcSet,
  getOptimizedPosterUrl,
  getOptimizedVideoUrl,
} from '../services/cloudinary';
import { useLowDataMode } from '../utils/lowDataMode';
import { getYouTubeEmbedUrl } from '../utils/youtube';
import { getFallbackPosterByKey, resolveStaticPosterAsset } from '../data/staticShowcaseCatalog';
import { isTrailerOnlyMovie } from '../utils/movieMetadata';
import type { Movie } from '../types/cinema';

interface HeroSpotlightProps {
  movies: Movie[];
  totalMovies: number;
  totalDownloads: number;
  onlineCount: number;
  isAdmin: boolean;
  isMovieSaved: (movieId: string) => boolean;
  onDownload: (movie: Movie) => void;
  onPreview: (movie: Movie) => void;
  onWatchTrailer?: (movie: Movie) => void;
  onToggleSave: (movie: Movie) => void;
  onStartWatchParty?: (movie: Movie) => void;
  onOpenUpload: () => void;
  pauseBackgroundActivity?: boolean;
}

const SLIDE_INTERVAL_MS = 5500;

export const HeroSpotlight = memo(function HeroSpotlight({
  movies,
  totalMovies,
  totalDownloads,
  onlineCount,
  isAdmin,
  isMovieSaved,
  onDownload,
  onPreview,
  onWatchTrailer,
  onToggleSave,
  onStartWatchParty,
  onOpenUpload,
  pauseBackgroundActivity = false,
}: HeroSpotlightProps) {
  const { t } = useLanguage();
  const { isLowDataActive } = useLowDataMode();
  const shouldThrottleCarousel = isLowDataActive || pauseBackgroundActivity;
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isHeroHovered, setIsHeroHovered] = useState(false);
  const [heroVideoReady, setHeroVideoReady] = useState(false);
  const [isInViewport, setIsInViewport] = useState(true);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const sectionRef = useRef<HTMLElement | null>(null);
  const hoverVideoTimerRef = useRef<number | null>(null);
  const touchPausedRef = useRef(false);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const slides = useMemo(() => {
    if (movies.length === 0) return [];
    return [...movies]
      .sort((a, b) => {
        if (a.featured !== b.featured) return a.featured ? -1 : 1;
        return b.downloads - a.downloads;
      })
      .slice(0, 5);
  }, [movies]);

  const safeIndex = slides.length > 0 ? activeIndex % slides.length : 0;
  const currentMovie = slides[safeIndex];

  useEffect(() => {
    setActiveIndex(0);
  }, [movies.length]);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsInViewport(entry.isIntersecting);
      },
      { threshold: 0.05 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (slides.length <= 1 || isPaused || !isInViewport || shouldThrottleCarousel) return;
    let timerId: number | null = null;

    const schedule = () => {
      if (document.hidden) return;
      timerId = window.setInterval(() => {
        if (!document.hidden && !touchPausedRef.current) {
          setActiveIndex((prev) => (prev + 1) % slides.length);
        }
      }, SLIDE_INTERVAL_MS);
    };

    const handleVisibility = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
      if (!document.hidden) {
        schedule();
      }
    };

    schedule();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      if (timerId !== null) window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [slides.length, isPaused, isInViewport, shouldThrottleCarousel]);

  useEffect(() => {
    if (slides.length <= 1 || !isInViewport || shouldThrottleCarousel) return;
    const nextMovie = slides[(safeIndex + 1) % slides.length];
    const nextSrc = nextMovie?.backdropUrl || nextMovie?.posterUrl;
    if (!nextSrc) return;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.src = getOptimizedPosterUrl(nextSrc, 1280);
  }, [slides, safeIndex, isInViewport, shouldThrottleCarousel]);

  const goPrev = () => {
    if (slides.length <= 1) return;
    setActiveIndex((prev) => (prev - 1 + slides.length) % slides.length);
  };

  const goNext = () => {
    if (slides.length <= 1) return;
    setActiveIndex((prev) => (prev + 1) % slides.length);
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
    touchPausedRef.current = true;
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const startX = touchStartXRef.current;
    const startY = touchStartYRef.current;
    const endX = e.changedTouches[0]?.clientX ?? null;
    const endY = e.changedTouches[0]?.clientY ?? null;
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    touchPausedRef.current = false;
    if (startX === null || endX === null) return;
    const dx = startX - endX;
    const dy = startY !== null && endY !== null ? startY - endY : 0;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    if (dx > 0) {
      goNext();
    } else {
      goPrev();
    }
  };

  const primaryHeroImage = getOptimizedPosterUrl(
    currentMovie?.backdropUrl || currentMovie?.posterUrl || '',
    isLowDataActive ? 480 : 1280,
    isLowDataActive
  );
  const hasPrimaryError = currentMovie ? Boolean(failedImages[currentMovie.id]) : false;
  const fallbackHeroImage = currentMovie
    ? resolveStaticPosterAsset(currentMovie?.backdropUrl || currentMovie?.posterUrl || '', currentMovie.title) ||
      getFallbackPosterByKey(currentMovie.title)
    : '';
  const heroImage =
    hasPrimaryError && fallbackHeroImage && fallbackHeroImage !== primaryHeroImage
      ? fallbackHeroImage
      : hasPrimaryError
        ? getFallbackPosterByKey(currentMovie?.title || '')
        : primaryHeroImage;
  const heroImageSrcSet = heroImage ? getOptimizedPosterSrcSet(heroImage, isLowDataActive) : '';
  const heroPreviewVideoUrl = useMemo(() => {
    if (!currentMovie || shouldThrottleCarousel || currentMovie.mimeType?.startsWith('audio/')) {
      return null;
    }
    const candidate =
      currentMovie.trailerUrl && !getYouTubeEmbedUrl(currentMovie.trailerUrl)
        ? currentMovie.trailerUrl
        : currentMovie.videoUrl;
    if (!candidate || /\.(mp3|m4a|wav|ogg|aac|flac)(\?.*)?$/i.test(candidate)) {
      return null;
    }
    return getOptimizedVideoUrl(candidate, '480p', false);
  }, [currentMovie, shouldThrottleCarousel]);

  useEffect(() => {
    setHeroVideoReady(false);
  }, [currentMovie?.id, safeIndex]);

  useEffect(() => {
    return () => {
      if (hoverVideoTimerRef.current !== null) {
        window.clearTimeout(hoverVideoTimerRef.current);
      }
    };
  }, []);

  const isSaved = currentMovie ? isMovieSaved(currentMovie.id) : false;

  return (
    <section
      ref={sectionRef}
      id="spotlight"
      aria-roledescription="carousel"
      aria-label="Featured releases carousel"
      className="relative w-full max-w-full border-b border-white/[0.06] bg-[#050507] studio-stage-aura overflow-hidden"
    >
      <div aria-hidden="true" className="studio-grid-field pointer-events-none absolute inset-0" />
      <div className="relative z-10 mx-auto max-w-[1440px] px-3 pt-4 pb-6 sm:px-6 lg:px-8">
        {currentMovie ? (
          <div
            onMouseEnter={() => {
              setIsPaused(true);
              if (
                !shouldThrottleCarousel &&
                typeof window !== 'undefined' &&
                window.matchMedia?.('(hover: hover) and (pointer: fine)').matches
              ) {
                if (hoverVideoTimerRef.current !== null) {
                  window.clearTimeout(hoverVideoTimerRef.current);
                }
                hoverVideoTimerRef.current = window.setTimeout(() => {
                  setIsHeroHovered(true);
                }, 480);
              }
            }}
            onMouseLeave={() => {
              setIsPaused(false);
              if (hoverVideoTimerRef.current !== null) {
                window.clearTimeout(hoverVideoTimerRef.current);
                hoverVideoTimerRef.current = null;
              }
              setIsHeroHovered(false);
            }}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            className="relative overflow-hidden rounded-[22px] border border-white/[0.1] bg-[#0B0B0F] min-h-[380px] sm:min-h-[470px] lg:min-h-[530px] flex flex-col justify-between touch-pan-y shadow-[0_28px_70px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.08)]"
          >
            {/* Full-bleed Cinema Still with Slow Ken Burns Motion */}
            {heroImage ? (
              <img
                key={`${currentMovie.id}-${safeIndex}-${hasPrimaryError ? 'fallback' : 'primary'}`}
                src={heroImage}
                srcSet={heroImageSrcSet || undefined}
                sizes="(max-width: 768px) 100vw, 1280px"
                alt={`${currentMovie.title} featured still`}
                decoding="async"
                fetchPriority="high"
                referrerPolicy="no-referrer"
                onError={() =>
                  setFailedImages((prev) =>
                    prev[currentMovie.id] ? prev : { ...prev, [currentMovie.id]: true }
                  )
                }
                className={`absolute inset-0 h-full w-full object-cover ${
                  !shouldThrottleCarousel && !isPaused ? 'animate-hero-kenburns' : ''
                }`}
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#18181B] to-[#050507]">
                <Film className="h-14 w-14 text-[#E6A93C]/40" aria-hidden="true" />
              </div>
            )}

            {/* Desktop Muted Live Trailer Preview on Hover */}
            {isHeroHovered && heroPreviewVideoUrl && !shouldThrottleCarousel && (
              <video
                key={`hero-vid-${currentMovie.id}`}
                src={heroPreviewVideoUrl}
                autoPlay
                muted
                loop
                playsInline
                preload="none"
                onCanPlay={() => setHeroVideoReady(true)}
                className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${
                  heroVideoReady ? 'opacity-100' : 'opacity-0'
                }`}
              />
            )}

            {/* Multi-Stop Optical Cinema Contrast Scrims + Specular 24K Gold Stage Rim */}
            <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/60 to-black/20" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#050507]/96 via-[#050507]/52 to-transparent" />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#E6A93C]/65 to-transparent"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[22px] ring-1 ring-inset ring-white/[0.08]"
            />

            {/* Top Row: Clean Editorial Kicker + Unboxed Live Telemetry + Carousel Arrows */}
            <div className="relative z-10 flex items-center justify-between gap-3 p-4 sm:p-7">
              <div className="flex items-center gap-3 text-xs font-medium text-[#E4E4E7]">
                <span className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-[#F5C563]">
                  {t('featuredPill')}
                </span>
                {slides.length > 1 && (
                  <>
                    <span aria-hidden="true" className="text-white/30">·</span>
                    <span className="font-mono text-xs tabular-nums text-white/80">
                      {String(safeIndex + 1).padStart(2, '0')} / {String(slides.length).padStart(2, '0')}
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-3">
                {isHeroHovered && heroVideoReady && (
                  <span className="hidden lg:inline-flex items-center gap-1.5 rounded-lg border border-[#E6A93C]/40 bg-[#050507]/85 px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#F5C563]">
                    <Film className="h-3 w-3" aria-hidden="true" />
                    <span>Trailer Preview</span>
                  </span>
                )}
                <div className="hidden md:flex items-center gap-2.5 text-xs font-mono tabular-nums text-white/85 rounded-xl bg-[#050507]/88 border border-white/[0.09] px-3.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                  <span className="text-[#F5C563]">{totalMovies} titles</span>
                  <span aria-hidden="true" className="text-white/30">·</span>
                  <span>
                    {totalDownloads.toLocaleString()} {t('downloadsLabel')}
                  </span>
                  <span aria-hidden="true" className="text-white/30">·</span>
                  <span>{onlineCount} active</span>
                </div>

                {slides.length > 1 && (
                  <div className="hidden sm:flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={goPrev}
                      aria-label="Previous featured movie"
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.12] bg-[#050507]/85 text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#F5C563] active:scale-[0.96] transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={goNext}
                      aria-label="Next featured movie"
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.12] bg-[#050507]/85 text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#F5C563] active:scale-[0.96] transition-colors cursor-pointer"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Content Overlay + Desktop Interactive Filmstrip */}
            <div className="relative z-10 p-4 sm:p-8 lg:p-10 flex flex-col gap-5">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 min-w-0">
                <div key={currentMovie.id} className="max-w-2xl min-w-0 w-full animate-studio-rise">
                  <p className="mb-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#E6A93C]">
                    {currentMovie.director ? `Directed by ${currentMovie.director}` : 'Temple Cinema Premiere'}
                  </p>
                  <h1 className="font-display text-3xl sm:text-5xl lg:text-[3.75rem] font-extrabold tracking-tight text-white leading-[1.02] text-balance break-words drop-shadow-[0_6px_28px_rgba(0,0,0,0.8)]">
                    {currentMovie.title}
                  </h1>

                  <div className="mt-3.5 flex flex-wrap items-center gap-2.5 text-xs sm:text-sm font-medium text-[#E4E4E7]/95 font-mono tabular-nums">
                    <span className="text-[#F5C563] font-bold">{currentMovie.year}</span>
                    <span aria-hidden="true" className="text-white/35">·</span>
                    <span>{currentMovie.genre}</span>
                    <span aria-hidden="true" className="text-white/35">·</span>
                    <span>{currentMovie.quality}</span>
                    <span aria-hidden="true" className="text-white/35">·</span>
                    <span>{currentMovie.duration}</span>
                    <span aria-hidden="true" className="text-white/35">·</span>
                    <span className="inline-flex items-center gap-1 text-[#F5C563]">
                      <Star className="h-3.5 w-3.5 fill-[#F5C563]" aria-hidden="true" />
                      <span>{(currentMovie.imdbRating ?? 8.2).toFixed(1)}</span>
                    </span>
                  </div>

                  <p className="hidden sm:block mt-3 text-sm sm:text-[15px] text-white/85 leading-relaxed line-clamp-2 max-w-xl">
                    {currentMovie.synopsis}
                  </p>

                  <div className="mt-5 flex flex-wrap items-center gap-2.5 sm:gap-3">
                    <button
                      type="button"
                      onClick={() => onPreview(currentMovie)}
                      className="studio-btn-gold min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl px-6 py-2.5 text-sm font-bold active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Play className="h-4 w-4 fill-current shrink-0" aria-hidden="true" />
                      <span>{t('playLabel')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleSave(currentMovie)}
                      className={`min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl border px-4 sm:px-5 py-2.5 text-sm font-semibold transition-colors active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer ${
                        isSaved
                          ? 'border-[#E6A93C] bg-[#E6A93C]/25 text-[#F5C563]'
                          : 'border-white/[0.15] bg-[#09090D]/85 text-[#FAFAFA] hover:border-[#E6A93C]/70'
                      }`}
                    >
                      {isSaved ? (
                        <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                      <span>{isSaved ? t('myListAdded') : t('myListAdd')}</span>
                    </button>

                    {!isTrailerOnlyMovie(currentMovie) && (
                      <button
                        type="button"
                        onClick={() => onDownload(currentMovie)}
                        aria-label={`Download ${currentMovie.title}`}
                        className="min-h-[46px] hidden sm:inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#09090D]/85 px-4 py-2.5 text-xs font-medium text-[#E4E4E7] hover:border-[#E6A93C]/70 hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Download className="h-4 w-4 text-[#E6A93C] shrink-0" aria-hidden="true" />
                        <span>{t('download')}</span>
                      </button>
                    )}

                    {onWatchTrailer && (
                      <button
                        type="button"
                        onClick={() => onWatchTrailer(currentMovie)}
                        className="min-h-[46px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#09090D]/85 px-3.5 py-2.5 text-xs font-medium text-[#F5C563] hover:border-[#E6A93C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Film className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Trailer</span>
                      </button>
                    )}

                    {onStartWatchParty && (
                      <button
                        type="button"
                        onClick={() => onStartWatchParty(currentMovie)}
                        className="min-h-[46px] hidden md:inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#09090D]/85 px-4 py-2.5 text-xs font-medium text-[#E4E4E7] hover:border-[#E6A93C]/70 hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Tv className="h-4 w-4 text-[#E6A93C] shrink-0" aria-hidden="true" />
                        <span>{t('navWatchParty')}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Desktop Filmstrip Thumbnail Rail + Mobile Progress Indicators */}
                {slides.length > 1 && (
                  <div className="flex flex-col items-center lg:items-end gap-3 shrink-0">
                    {/* Desktop Miniature Frame Switcher */}
                    <div
                      role="tablist"
                      aria-label="Featured slides"
                      className="hidden lg:flex items-center gap-2 rounded-2xl border border-white/[0.1] bg-[#050507]/88 p-1.5"
                    >
                      {slides.map((slide, idx) => {
                        const active = idx === safeIndex;
                        const thumbUrl = getOptimizedPosterUrl(
                          slide.backdropUrl || slide.posterUrl || '',
                          180,
                          isLowDataActive
                        );
                        return (
                          <button
                            key={slide.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            aria-label={`Show slide ${idx + 1}: ${slide.title}`}
                            onClick={() => setActiveIndex(idx)}
                            className={`relative h-12 w-20 overflow-hidden rounded-xl border transition-all cursor-pointer ${
                              active
                                ? 'border-[#E6A93C] scale-[1.03] shadow-[0_0_16px_rgba(230,169,60,0.35)]'
                                : 'border-white/[0.08] opacity-60 hover:opacity-95'
                            }`}
                          >
                            {thumbUrl ? (
                              <img
                                src={thumbUrl}
                                alt=""
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <span className="flex h-full w-full items-center justify-center bg-[#18181B] text-[9px] text-white/70">
                                {idx + 1}
                              </span>
                            )}
                            {active && !isPaused && !shouldThrottleCarousel && (
                              <span
                                key={`prog-${slide.id}-${safeIndex}`}
                                className="absolute inset-x-0 bottom-0 h-[2.5px] bg-[#F5C563] animate-hero-progress"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {/* Mobile / Tablet Sleek Progress Bars */}
                    <div
                      role="tablist"
                      aria-label="Featured slides mobile"
                      className="flex lg:hidden items-center justify-center gap-1.5"
                    >
                      {slides.map((slide, idx) => {
                        const active = idx === safeIndex;
                        return (
                          <button
                            key={slide.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            aria-label={`Show slide ${idx + 1}: ${slide.title}`}
                            onClick={() => setActiveIndex(idx)}
                            className="min-h-[44px] min-w-[30px] inline-flex items-center justify-center cursor-pointer"
                          >
                            <span
                              className={`relative h-1.5 overflow-hidden rounded-full transition-all ${
                                active
                                  ? 'w-8 bg-white/25'
                                  : 'w-2 bg-white/25 hover:bg-white/45'
                              }`}
                            >
                              {active && (
                                <span
                                  key={`mprog-${slide.id}-${safeIndex}`}
                                  className={`absolute inset-0 bg-[#F5C563] ${
                                    !isPaused && !shouldThrottleCarousel
                                      ? 'animate-hero-progress'
                                      : ''
                                  }`}
                                />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-[22px] border border-white/[0.08] bg-[#0B0B10] py-16 px-6 text-center">
            <Film className="h-10 w-10 text-[#E6A93C] mb-3" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold text-[#FAFAFA] mb-2">
              {t('vaultReadyTitle')}
            </h1>
            <p className="text-sm text-[#A1A1AA] max-w-md mb-6">
              {isAdmin ? t('vaultReadyAdmin') : t('vaultReadyViewer')}
            </p>
            {isAdmin && (
              <button
                type="button"
                onClick={onOpenUpload}
                className="studio-btn-gold min-h-[44px] rounded-xl px-5 py-2.5 text-sm font-semibold cursor-pointer"
              >
                {t('uploadFirstMovie')}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
});
