import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Play,
  MessageSquare,
  Search,
  Film,
  Upload,
  Bookmark,
  Star,
  SlidersHorizontal,
  RotateCcw,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { getOptimizedPosterSrcSet, getOptimizedPosterUrl } from '../services/cloudinary';
import type { MovieRatingSummary } from '../hooks/useMovieRatings';
import type { Movie, MovieGenre, WatchProgressEntry } from '../types/cinema';
import { formatFileSize, formatPlaybackTime } from '../utils/format';
import { movieHasGenre } from '../utils/genres';
import { isTrailerOnlyMovie } from '../utils/movieMetadata';
import { searchOfflineIndex } from '../utils/offlineSearchIndex';

export type CollectionFilter = 'all' | 'saved' | 'uploads';
export type CatalogSortOption = 'newest' | 'imdb' | 'downloads' | 'title';

interface MovieGridProps {
  movies: Movie[];
  isOffline?: boolean;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  selectedGenre?: 'All' | MovieGenre;
  onSelectGenre?: (genre: 'All' | MovieGenre) => void;
  sortBy?: CatalogSortOption;
  onChangeSortBy?: (sort: CatalogSortOption) => void;
  collectionView: CollectionFilter;
  savedMovieIds: Set<string>;
  ratingsByMovie: Record<string, MovieRatingSummary>;
  reviewCountByMovie?: Record<string, number>;
  progressByMovie?: Record<string, WatchProgressEntry>;
  currentUserId?: string;
  isAdmin: boolean;
  onChangeCollectionView: (view: CollectionFilter) => void;
  onDownload: (movie: Movie) => void;
  onSelectMovie: (movie: Movie) => void;
  onPlayTrailer?: (movie: Movie) => void;
  onOpenRequestMovie?: () => void;
  onShareToChat: (movie: Movie) => void;
  onToggleSave: (movie: Movie) => void;
  onOpenUpload: () => void;
}

const GENRES: Array<'All' | MovieGenre> = [
  'All',
  'Action',
  'Nollywood',
  'Sci-Fi',
  'Music',
  'Temple Music',
  'Drama',
  'Thriller',
  'Mystery',
  'Comedy',
  'Documentary',
  'Animation',
  'Horror',
  'AI Movies',
];

const IMDB_RANGE_STEPS = ['6.0', '6.5', '7.0', '7.5', '8.0', '8.5', '9.0', '9.5', '10.0'];

function MoviePosterImage({ posterUrl, title }: { posterUrl: string; title: string }) {
  const [failed, setFailed] = useState(false);

  if (!posterUrl || failed) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-[#18181B] to-[#09090B] p-6 text-center">
        <Film className="h-10 w-10 text-[#E5A93B]/60 mb-3" aria-hidden="true" />
        <span className="font-display text-sm font-medium text-[#D4D4D8] line-clamp-2">
          {title}
        </span>
      </div>
    );
  }

  const srcSet = getOptimizedPosterSrcSet(posterUrl);

  return (
    <img
      src={getOptimizedPosterUrl(posterUrl, 420)}
      srcSet={srcSet || undefined}
      sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 22vw"
      alt={`${title} poster`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
    />
  );
}

export const MovieGrid = memo(function MovieGrid({
  movies,
  isOffline = false,
  searchQuery,
  onSearchChange,
  selectedGenre: controlledGenre,
  onSelectGenre,
  sortBy: controlledSort,
  onChangeSortBy,
  collectionView,
  savedMovieIds,
  ratingsByMovie,
  reviewCountByMovie = {},
  progressByMovie = {},
  currentUserId,
  isAdmin,
  onChangeCollectionView,
  onDownload,
  onSelectMovie,
  onPlayTrailer,
  onOpenRequestMovie,
  onShareToChat,
  onToggleSave,
  onOpenUpload,
}: MovieGridProps) {
  const { t } = useLanguage();
  const [internalGenre, setInternalGenre] = useState<'All' | MovieGenre>('All');
  const [internalSort, setInternalSort] = useState<CatalogSortOption>('newest');

  const [filtersOpen, setFiltersOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : false
  );
  const [selectedDirector, setSelectedDirector] = useState<string>('All');
  const [selectedCountry, setSelectedCountry] = useState<string>('All');
  const [yearFrom, setYearFrom] = useState<string>('');
  const [yearTo, setYearTo] = useState<string>('');
  const [imdbMin, setImdbMin] = useState<string>('');
  const [imdbMax, setImdbMax] = useState<string>('');

  const selectedGenre = controlledGenre ?? internalGenre;
  const setSelectedGenre = onSelectGenre ?? setInternalGenre;
  const sortBy = controlledSort ?? internalSort;
  const setSortBy = onChangeSortBy ?? setInternalSort;

  const availableYears = useMemo(() => {
    const years = Array.from(
      new Set(movies.map((m) => m.year).filter((y) => Number.isFinite(y)))
    );
    return years.sort((a, b) => a - b);
  }, [movies]);

  const availableDirectors = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of movies) {
      const name = m.director?.trim();
      if (name) {
        counts.set(name, (counts.get(name) || 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [movies]);

  const availableCountries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of movies) {
      const country = m.country?.trim() || 'International';
      counts.set(country, (counts.get(country) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [movies]);

  const handleYearFromChange = (val: string) => {
    setYearFrom(val);
    if (val && yearTo && Number(val) > Number(yearTo)) {
      setYearTo(val);
    }
  };

  const handleYearToChange = (val: string) => {
    setYearTo(val);
    if (val && yearFrom && Number(val) < Number(yearFrom)) {
      setYearFrom(val);
    }
  };

  const handleImdbMinChange = (val: string) => {
    setImdbMin(val);
    if (val && imdbMax && Number(val) > Number(imdbMax)) {
      setImdbMax(val);
    }
  };

  const handleImdbMaxChange = (val: string) => {
    setImdbMax(val);
    if (val && imdbMin && Number(val) < Number(imdbMin)) {
      setImdbMin(val);
    }
  };

  const activeAdvancedCount =
    (selectedDirector !== 'All' ? 1 : 0) +
    (selectedCountry !== 'All' ? 1 : 0) +
    (yearFrom !== '' || yearTo !== '' ? 1 : 0) +
    (imdbMin !== '' || imdbMax !== '' ? 1 : 0);

  const hasAnyFilter =
    Boolean(searchQuery.trim()) ||
    selectedGenre !== 'All' ||
    activeAdvancedCount > 0;

  const resetAdvancedFilters = () => {
    setSelectedDirector('All');
    setSelectedCountry('All');
    setYearFrom('');
    setYearTo('');
    setImdbMin('');
    setImdbMax('');
  };

  const resetAllFilters = () => {
    onSearchChange('');
    setSelectedGenre('All');
    resetAdvancedFilters();
    onChangeCollectionView('all');
  };

  const createdAtMsById = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of movies) {
      map.set(m.id, new Date(m.createdAt).getTime() || 0);
    }
    return map;
  }, [movies]);

  const offlineSearchResult = useMemo(
    () => searchOfflineIndex(searchQuery, movies),
    [searchQuery, movies]
  );

  const scopedMovies = useMemo(() => {
    const hasQuery = Boolean(searchQuery.trim());
    const minYear = yearFrom !== '' ? Number(yearFrom) : null;
    const maxYear = yearTo !== '' ? Number(yearTo) : null;
    const minScore = imdbMin !== '' ? Number(imdbMin) : null;
    const maxScore = imdbMax !== '' ? Number(imdbMax) : null;

    return movies.filter((m) => {
      if (collectionView === 'saved' && !savedMovieIds.has(m.id)) return false;
      if (collectionView === 'uploads' && (!currentUserId || m.ownerUid !== currentUserId)) {
        return false;
      }
      if (selectedDirector !== 'All' && m.director.trim() !== selectedDirector) {
        return false;
      }
      if (selectedCountry !== 'All' && (m.country?.trim() || 'International') !== selectedCountry) {
        return false;
      }
      if (minYear !== null && m.year < minYear) {
        return false;
      }
      if (maxYear !== null && m.year > maxYear) {
        return false;
      }
      const score = m.imdbRating ?? 7.8;
      if (minScore !== null && score < minScore) {
        return false;
      }
      if (maxScore !== null && score > maxScore) {
        return false;
      }
      if (!hasQuery) return true;
      return offlineSearchResult.matchedIds.has(m.id);
    });
  }, [
    movies,
    collectionView,
    savedMovieIds,
    currentUserId,
    selectedDirector,
    selectedCountry,
    yearFrom,
    yearTo,
    imdbMin,
    imdbMax,
    searchQuery,
    offlineSearchResult,
  ]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: scopedMovies.length };
    for (const genre of GENRES) {
      if (genre !== 'All') counts[genre] = 0;
    }
    for (const m of scopedMovies) {
      for (const genre of GENRES) {
        if (genre !== 'All' && movieHasGenre(m, genre)) {
          counts[genre] = (counts[genre] || 0) + 1;
        }
      }
    }
    return counts;
  }, [scopedMovies]);

  const filtered = useMemo(() => {
    const hasQuery = Boolean(searchQuery.trim());
    return scopedMovies
      .filter((m) => (selectedGenre === 'All' ? true : movieHasGenre(m, selectedGenre)))
      .sort((a, b) => {
        if (hasQuery) {
          const rankDiff =
            (offlineSearchResult.scores.get(b.id) || 0) -
            (offlineSearchResult.scores.get(a.id) || 0);
          if (rankDiff !== 0) return rankDiff;
        }
        if (sortBy === 'imdb') return (b.imdbRating ?? 7.8) - (a.imdbRating ?? 7.8);
        if (sortBy === 'downloads') return b.downloads - a.downloads;
        if (sortBy === 'title') return a.title.localeCompare(b.title);
        return (createdAtMsById.get(b.id) || 0) - (createdAtMsById.get(a.id) || 0);
      });
  }, [scopedMovies, selectedGenre, searchQuery, offlineSearchResult, sortBy, createdAtMsById]);

  const GRID_BATCH_SIZE = 18;
  const [visibleCount, setVisibleCount] = useState(GRID_BATCH_SIZE);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleCount(GRID_BATCH_SIZE);
  }, [
    collectionView,
    selectedGenre,
    searchQuery,
    sortBy,
    selectedDirector,
    selectedCountry,
    yearFrom,
    yearTo,
    imdbMin,
    imdbMax,
  ]);

  const visibleFiltered = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount]
  );
  const hasMoreGridMovies = visibleCount < filtered.length;

  useEffect(() => {
    if (!hasMoreGridMovies) return;
    const sentinel = loadMoreRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') {
      setVisibleCount(filtered.length);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(filtered.length, prev + GRID_BATCH_SIZE));
        }
      },
      { rootMargin: '650px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreGridMovies, filtered.length]);

  return (
    <section id="catalog" className="py-8 w-full max-w-full min-w-0 overflow-x-clip">
      <div className="flex flex-col gap-5 mb-6 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]">
              {t('catalogTitle')}
            </h2>
            <p className="text-sm text-[#A1A1AA] mt-1">
              {t('catalogSubtitle')}
            </p>
            {(isOffline || offlineSearchResult.usedLocalIndex) && (
              <p className="mt-1.5 inline-flex items-center gap-1.5 font-mono text-[11px] text-[#E6A93C]">
                <span>
                  {isOffline ? 'Offline Search Index Active' : 'Local Search Index Ready'} ·{' '}
                  {offlineSearchResult.indexedCount} cached titles
                </span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <div className="relative flex-1 min-w-0 w-full sm:w-60">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={t('searchPlaceholder')}
                aria-label={t('searchPlaceholder')}
                className="w-full rounded-xl border border-white/[0.1] bg-[#0B0B10]/90 py-2.5 pl-9 pr-3 text-sm text-[#FAFAFA] placeholder:text-[#71717A] shadow-inner focus:border-[#E6A93C] focus:outline-none transition-colors"
              />
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as CatalogSortOption)}
              aria-label="Sort movies"
              className="min-h-[44px] rounded-xl border border-white/[0.1] bg-[#0B0B10]/90 px-3 py-2.5 text-sm text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none cursor-pointer transition-colors"
            >
              <option value="newest">{t('sortNewest')}</option>
              <option value="imdb">{t('sortImdb')}</option>
              <option value="downloads">{t('sortDownloads')}</option>
              <option value="title">{t('sortTitle')}</option>
            </select>

            <button
              type="button"
              onClick={() => setFiltersOpen((prev) => !prev)}
              aria-expanded={filtersOpen}
              aria-controls="catalog-advanced-filters"
              className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                filtersOpen || activeAdvancedCount > 0
                  ? 'border-[#E6A93C]/65 bg-[#E6A93C]/12 text-[#F5C563] shadow-[0_0_18px_rgba(230,169,60,0.14)]'
                  : 'border-white/[0.1] bg-[#0B0B10]/90 text-[#FAFAFA] hover:border-[#E6A93C]/45'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('filtersToggle')}</span>
              {activeAdvancedCount > 0 && (
                <span className="font-mono text-xs tabular-nums">({activeAdvancedCount})</span>
              )}
            </button>
          </div>
        </div>

        {/* Advanced Filtering Controls: Release Year Range, Director, Country, IMDb Rating Range */}
        {filtersOpen && (
          <div
            id="catalog-advanced-filters"
            className="studio-glass rounded-2xl p-4 sm:p-5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Release Year Range */}
              <div>
                <span className="block text-[11px] font-mono uppercase tracking-wider text-[#A1A1AA] mb-1.5">
                  {t('filterYearRange')}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={yearFrom}
                    onChange={(e) => handleYearFromChange(e.target.value)}
                    aria-label={`${t('filterYearRange')} ${t('fromLabel')}`}
                    className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-2 text-xs font-mono tabular-nums text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none cursor-pointer"
                  >
                    <option value="">{t('fromLabel')}: {t('anyOption')}</option>
                    {availableYears.map((y) => (
                      <option key={`from-${y}`} value={String(y)}>
                        {y}
                      </option>
                    ))}
                  </select>

                  <select
                    value={yearTo}
                    onChange={(e) => handleYearToChange(e.target.value)}
                    aria-label={`${t('filterYearRange')} ${t('toLabel')}`}
                    className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-2 text-xs font-mono tabular-nums text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none cursor-pointer"
                  >
                    <option value="">{t('toLabel')}: {t('anyOption')}</option>
                    {availableYears.map((y) => (
                      <option key={`to-${y}`} value={String(y)}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Director Filter */}
              <div>
                <label
                  htmlFor="catalog-director-filter"
                  className="block text-[11px] font-mono uppercase tracking-wider text-[#A1A1AA] mb-1.5"
                >
                  {t('filterDirector')}
                </label>
                <select
                  id="catalog-director-filter"
                  value={selectedDirector}
                  onChange={(e) => setSelectedDirector(e.target.value)}
                  className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none cursor-pointer"
                >
                  <option value="All">{t('allDirectors')}</option>
                  {availableDirectors.map(([director, count]) => (
                    <option key={director} value={director}>
                      {director} ({count})
                    </option>
                  ))}
                </select>
              </div>

              {/* Country Filter */}
              <div>
                <label
                  htmlFor="catalog-country-filter"
                  className="block text-[11px] font-mono uppercase tracking-wider text-[#A1A1AA] mb-1.5"
                >
                  Country
                </label>
                <select
                  id="catalog-country-filter"
                  value={selectedCountry}
                  onChange={(e) => setSelectedCountry(e.target.value)}
                  className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none cursor-pointer"
                >
                  <option value="All">All Countries</option>
                  {availableCountries.map(([country, count]) => (
                    <option key={country} value={country}>
                      {country} ({count})
                    </option>
                  ))}
                </select>
              </div>

              {/* IMDb Rating Range */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-[#A1A1AA]">
                    {t('filterImdbRange')}
                  </span>
                  {activeAdvancedCount > 0 && (
                    <button
                      type="button"
                      onClick={resetAdvancedFilters}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E5A93B] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>{t('resetFilters')}</span>
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={imdbMin}
                    onChange={(e) => handleImdbMinChange(e.target.value)}
                    aria-label={`${t('filterImdbRange')} ${t('fromLabel')}`}
                    className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-2 text-xs font-mono tabular-nums text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none cursor-pointer"
                  >
                    <option value="">Min: {t('anyOption')}</option>
                    {IMDB_RANGE_STEPS.slice(0, -1).map((val) => (
                      <option key={`imdb-min-${val}`} value={val}>
                        {val}+
                      </option>
                    ))}
                  </select>

                  <select
                    value={imdbMax}
                    onChange={(e) => handleImdbMaxChange(e.target.value)}
                    aria-label={`${t('filterImdbRange')} ${t('toLabel')}`}
                    className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-2 text-xs font-mono tabular-nums text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none cursor-pointer"
                  >
                    <option value="">Max: {t('anyOption')}</option>
                    {IMDB_RANGE_STEPS.slice(1).map((val) => (
                      <option key={`imdb-max-${val}`} value={val}>
                        {val}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Collection Scope + Genre Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
          <div className="studio-glass flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-xl p-1">
            {(
              [
                { id: 'all', label: t('allMovies') },
                { id: 'saved', label: `${t('navSaved')} (${savedMovieIds.size})` },
                ...(isAdmin ? [{ id: 'uploads' as const, label: t('navUploads') }] : []),
              ] as const
            ).map((tab) => {
              const active = collectionView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onChangeCollectionView(tab.id)}
                  className={`min-h-[44px] rounded-lg px-3.5 py-1.5 text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'studio-btn-gold font-bold'
                      : 'text-[#A1A1AA] hover:text-[#FAFAFA] font-medium'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenRequestMovie && (
              <button
                type="button"
                onClick={onOpenRequestMovie}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#E6A93C]/50 bg-[#E6A93C]/10 px-3.5 py-2 text-xs font-semibold text-[#F5C563] hover:bg-[#E6A93C]/20 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Film className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Request a Movie</span>
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={onOpenUpload}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#121218] px-3.5 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                <span>{t('uploadNewMovie')}</span>
              </button>
            )}
          </div>
        </div>

        <div className="border-b border-white/[0.08] min-w-0 max-w-full">
          <div
            className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full"
            role="tablist"
            aria-label="Filter movies by category"
          >
            {GENRES.map((genre) => {
              const active = selectedGenre === genre;
              const count = categoryCounts[genre] ?? 0;
              return (
                <button
                  key={genre}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedGenre(genre)}
                  className={`min-h-[44px] relative inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#E6A93C] text-[#FAFAFA] font-semibold'
                      : 'border-transparent text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-white/20'
                  }`}
                >
                  <span>{genre === 'All' ? t('allCategory') : genre}</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      active ? 'text-[#F5C563]' : 'text-[#71717A]'
                    }`}
                  >
                    ({count})
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {hasAnyFilter && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A1AA] min-w-0">
            <p className="font-mono tabular-nums break-words min-w-0">
              {t('showingLabel')} {filtered.length}{' '}
              {filtered.length === 1 ? t('movieSingular') : t('moviePlural')}
              {selectedGenre !== 'All' ? ` ${t('inCategory')} ${selectedGenre}` : ''}
              {selectedCountry !== 'All' ? ` · ${selectedCountry}` : ''}
              {selectedDirector !== 'All' ? ` · ${t('filterDirector')}: ${selectedDirector}` : ''}
              {(yearFrom || yearTo)
                ? ` · ${yearFrom || availableYears[0] || ''}–${yearTo || availableYears[availableYears.length - 1] || ''}`
                : ''}
              {(imdbMin || imdbMax)
                ? ` · IMDb ${imdbMin || '1.0'}–${imdbMax || '10.0'}`
                : ''}
              {searchQuery.trim() ? ` ${t('matchingQuery')} “${searchQuery.trim()}”` : ''}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {selectedGenre !== 'All' && (
                <button
                  type="button"
                  onClick={() => setSelectedGenre('All')}
                  className="text-[#E5A93B] hover:underline cursor-pointer"
                >
                  {t('allCategoriesReset')}
                </button>
              )}
              {activeAdvancedCount > 0 && (
                <button
                  type="button"
                  onClick={resetAdvancedFilters}
                  className="text-[#E5A93B] hover:underline cursor-pointer"
                >
                  {t('resetFilters')}
                </button>
              )}
              {searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  className="text-[#E5A93B] hover:underline cursor-pointer"
                >
                  {t('clearSearch')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Movie Grid */}
      {filtered.length === 0 ? (
        <div className="studio-card rounded-2xl py-16 px-6 text-center">
          <Film className="mx-auto h-9 w-9 text-[#71717A] mb-3" aria-hidden="true" />
          <p className="text-base font-medium text-[#FAFAFA] mb-1">
            {collectionView === 'saved'
              ? t('emptySavedTitle')
              : collectionView === 'uploads'
              ? t('emptyUploadsTitle')
              : t('emptyMatchTitle')}
          </p>
          <p className="text-sm text-[#A1A1AA] mb-5">
            {collectionView === 'saved'
              ? t('emptySavedHint')
              : collectionView === 'uploads'
              ? t('emptyUploadsHint')
              : isAdmin
              ? t('emptyMatchAdminHint')
              : t('emptyMatchViewerHint')}
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={resetAllFilters}
              className="rounded-xl border border-white/[0.1] bg-[#121218] px-4 py-2 text-xs font-medium text-[#FAFAFA] hover:border-[#E6A93C]/50 cursor-pointer"
            >
              {t('viewAllMovies')}
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={onOpenUpload}
                className="studio-btn-gold inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('uploadMovie')}</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6">
          {visibleFiltered.map((movie) => {
            const isSaved = savedMovieIds.has(movie.id);
            const imdbScore = (movie.imdbRating ?? 7.8).toFixed(1);
            const watchProgress = progressByMovie[movie.id];
            const progressPct =
              watchProgress && watchProgress.durationSeconds > 0
                ? Math.min(
                    99,
                    Math.max(2, Math.round((watchProgress.progressSeconds / watchProgress.durationSeconds) * 100))
                  )
                : 0;
            return (
              <article
                key={movie.id}
                className="studio-card perf-grid-card group flex flex-col overflow-hidden rounded-2xl md:hover:-translate-y-0.5 hover:border-[#E6A93C]/45"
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
                  aria-label={`Open details for ${movie.title}`}
                  className="relative aspect-[3/4] w-full overflow-hidden bg-[#121218] cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#E6A93C]"
                >
                  <MoviePosterImage posterUrl={movie.posterUrl} title={movie.title} />

                  <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/30 to-black/15" />

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSave(movie);
                    }}
                    aria-label={isSaved ? `Remove ${movie.title} from watchlist` : `Save ${movie.title} to watchlist`}
                    title={isSaved ? 'Saved in watchlist' : 'Save to watchlist'}
                    className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center absolute top-3 right-3 rounded-xl p-2 border transition-colors cursor-pointer ${
                      isSaved
                        ? 'bg-[#E6A93C] border-[#F5C563] text-[#050507] shadow-md'
                        : 'bg-[#050507]/85 border-white/[0.15] text-[#FAFAFA] hover:border-[#E6A93C]'
                    }`}
                  >
                    <Bookmark
                      className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`}
                      aria-hidden="true"
                    />
                  </button>

                  <div className="hidden sm:flex absolute inset-0 items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none">
                    <span className="flex h-12 w-12 items-center justify-center rounded-full border border-[#F5C563]/65 bg-[#050507]/85 text-[#F5C563] shadow-lg">
                      <Play className="h-5 w-5 fill-current ml-0.5" aria-hidden="true" />
                    </span>
                  </div>

                  <div className="absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#E4E4E7]">
                    <span>
                      {movie.quality} · IMDb {imdbScore}
                      {watchProgress
                        ? ` · ${t('resumePlayback')} ${formatPlaybackTime(watchProgress.progressSeconds)}`
                        : ''}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#F5C563] opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('preview')}
                    </span>
                  </div>

                  {progressPct > 0 && (
                    <div className="absolute bottom-0 inset-x-0 h-1 bg-white/10">
                      <div
                        className="h-full bg-gradient-to-r from-[#E6A93C] to-[#F5C563] shadow-[0_0_10px_rgba(230,169,60,0.55)]"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#A1A1AA] mb-1.5">
                      <span>{movie.genre}</span>
                      {movie.country && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{movie.country}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{movie.year}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{movie.duration}</span>
                    </div>

                    <h3 className="font-display text-lg font-semibold text-[#FAFAFA] leading-snug line-clamp-1 mb-1">
                      <button
                        type="button"
                        onClick={() => onSelectMovie(movie)}
                        className="text-left hover:text-[#F5C563] transition-colors cursor-pointer"
                      >
                        {movie.title}
                      </button>
                    </h3>

                    <p className="text-[11px] text-[#71717A] mb-2 truncate">
                      {t('directedBy')} <span className="text-[#D4D4D8]">{movie.director}</span>
                    </p>

                    <p className="text-xs text-[#A1A1AA] line-clamp-2 leading-relaxed mb-4">
                      {movie.synopsis}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-white/[0.08]">
                    <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#71717A] mb-3">
                      <span className="truncate">
                        {isTrailerOnlyMovie(movie)
                          ? `TMDB · Trailer Only`
                          : `${formatFileSize(movie.fileSizeBytes)} · ${movie.downloads.toLocaleString()} dl`}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[#D4D4D8] shrink-0">
                        <Star
                          className={`h-3.5 w-3.5 ${
                            ratingsByMovie[movie.id]?.count
                              ? 'text-[#E6A93C] fill-[#E6A93C]'
                              : 'text-[#52525B]'
                          }`}
                          aria-hidden="true"
                        />
                        {ratingsByMovie[movie.id]?.count ? (
                          <span>
                            {ratingsByMovie[movie.id].average.toFixed(1)} ({ratingsByMovie[movie.id].count})
                            {reviewCountByMovie[movie.id]
                              ? ` · ${reviewCountByMovie[movie.id]} rev`
                              : ''}
                          </span>
                        ) : (
                          <span className="text-[#71717A]">{t('unrated')}</span>
                        )}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {isTrailerOnlyMovie(movie) ? (
                        <button
                          type="button"
                          onClick={() => (onPlayTrailer ? onPlayTrailer(movie) : onSelectMovie(movie))}
                          className="studio-btn-gold min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold active:scale-[0.98] whitespace-nowrap cursor-pointer"
                        >
                          <Film className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Watch Trailer</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onDownload(movie)}
                          className="studio-btn-gold min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold active:scale-[0.98] whitespace-nowrap cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{t('download')}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onSelectMovie(movie)}
                        className="min-h-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] px-3 py-2 text-xs font-medium text-[#FAFAFA] hover:border-[#E6A93C]/50 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {t('watch')}
                      </button>

                      {onPlayTrailer && (
                        <button
                          type="button"
                          onClick={() => onPlayTrailer(movie)}
                          title="Watch trailer preview"
                          className="min-h-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] px-2.5 py-2 text-xs font-medium text-[#F5C563] hover:border-[#E6A93C] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Trailer
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onShareToChat(movie)}
                        aria-label={`Share ${movie.title} in chat`}
                        title="Share to community chat"
                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] p-2 text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-[#E6A93C]/50 transition-colors cursor-pointer"
                      >
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        {hasMoreGridMovies && (
          <div ref={loadMoreRef} className="mt-6 flex justify-center">
            <button
              type="button"
              onClick={() => setVisibleCount(filtered.length)}
              className="min-h-[44px] rounded-xl border border-white/[0.1] bg-[#101016] px-5 py-2 text-xs font-semibold text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#F5C563] transition-colors cursor-pointer"
            >
              Show more ({filtered.length - visibleCount} remaining)
            </button>
          </div>
        )}
        </>
      )}
    </section>
  );
});
