import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Clock,
  Disc3,
  Download,
  ExternalLink,
  Film,
  HardDrive,
  MessageSquare,
  Mic,
  MicOff,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  WifiOff,
  X,
} from 'lucide-react';
import {
  buildBoomplaySearchUrl,
  buildSpotifySearchUrl,
  moviesToTempleMusicTracks,
  MUSIC_GENRES,
} from '../constants/musicGenres';
import { useLanguage } from '../contexts/LanguageContext';
import { useMusicPlayer } from '../contexts/MusicPlayerContext';
import { getOptimizedPosterSrcSet, getOptimizedPosterUrl } from '../services/cloudinary';
import { useVoiceSearch } from '../hooks/useVoiceSearch';
import type { MovieRatingSummary } from '../hooks/useMovieRatings';
import type {
  Movie,
  MovieGenre,
  MovieQuality,
  WatchProgressEntry,
} from '../types/cinema';
import { formatFileSize, formatPlaybackTime } from '../utils/format';
import { isTrailerOnlyMovie } from '../utils/movieMetadata';
import { searchExternalCatalog } from '../services/externalCatalog';
import {
  clearRecentSearches,
  loadRecentSearches,
  queryCachedOfflineMovies,
  RECENT_SEARCHES_EVENT,
  RECENT_SEARCHES_KEY,
  removeRecentSearch,
  saveRecentSearch,
  type SearchSortOrder,
} from '../utils/offlineSearchIndex';

export interface SearchPageProps {
  movies: Movie[];
  isOffline: boolean;
  searchQuery: string;
  selectedGenre: 'All' | MovieGenre;
  selectedQuality: 'All' | MovieQuality;
  sortBy: SearchSortOrder;
  savedMovieIds: Set<string>;
  downloadedMovieIds: Set<string>;
  ratingsByMovie: Record<string, MovieRatingSummary>;
  reviewCountByMovie?: Record<string, number>;
  progressByMovie?: Record<string, WatchProgressEntry>;
  onSearchChange: (query: string) => void;
  onSelectGenre: (genre: 'All' | MovieGenre) => void;
  onSelectQuality: (quality: 'All' | MovieQuality) => void;
  onChangeSortBy: (sort: SearchSortOrder) => void;
  onBackHome: () => void;
  onOpenDownloads: () => void;
  onSelectMovie: (movie: Movie) => void;
  onPlayTrailer?: (movie: Movie) => void;
  onDownload: (movie: Movie) => void;
  onToggleSave: (movie: Movie) => void;
  onShareToChat: (movie: Movie) => void;
}

const GENRE_OPTIONS: Array<'All' | MovieGenre> = [
  'All',
  'Temple Music',
  'Action',
  'Nollywood',
  'Sci-Fi',
  'Music',
  'Thriller',
  'Drama',
  'Mystery',
  'Comedy',
  'Documentary',
  'Animation',
  'Horror',
  'AI Movies',
];

const QUALITY_OPTIONS: Array<'All' | MovieQuality> = [
  'All',
  '4K UHD',
  '1080p HD',
  '720p HD',
  '480p HD',
  '360p HD',
];

const IMDB_THRESHOLD_OPTIONS = [0, 6, 7, 7.5, 8, 8.5] as const;

function SearchPosterImage({ posterUrl, title }: { posterUrl: string; title: string }) {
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

export const SearchPage = memo(function SearchPage({
  movies,
  isOffline,
  searchQuery,
  selectedGenre,
  selectedQuality,
  sortBy,
  savedMovieIds,
  downloadedMovieIds,
  ratingsByMovie,
  reviewCountByMovie = {},
  progressByMovie = {},
  onSearchChange,
  onSelectGenre,
  onSelectQuality,
  onChangeSortBy,
  onBackHome,
  onOpenDownloads,
  onSelectMovie,
  onPlayTrailer,
  onDownload,
  onToggleSave,
  onShareToChat,
}: SearchPageProps) {
  const { t } = useLanguage();
  const {
    tracks: musicTracks,
    currentTrack: activeMusicTrack,
    isPlaying: isMusicPlaying,
    isLoadingTracks: isLoadingMusicTracks,
    selectedGenre: selectedMusicGenre,
    spotifyStatus,
    searchTracks: searchMusicTracks,
    selectGenre: selectMusicGenre,
    playTrack: playMusicTrack,
    togglePlayPause: toggleMusicPlayPause,
  } = useMusicPlayer();
  const [savedOnly, setSavedOnly] = useState(false);
  const [downloadedOnly, setDownloadedOnly] = useState(false);
  const [minImdbRating, setMinImdbRating] = useState<number>(0);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false);
  const [mobileFiltersExpanded, setMobileFiltersExpanded] = useState(true);
  const [externalSearchMovies, setExternalSearchMovies] = useState<Movie[]>([]);
  const [isSearchingExternal, setIsSearchingExternal] = useState(false);

  const { isListening: isVoiceListening, startListening: toggleVoiceSearch } = useVoiceSearch({
    onTranscript: (spokenText, isFinal) => {
      onSearchChange(spokenText);
      setSearchDropdownOpen(false);
      if (isFinal) {
        setRecentSearches(saveRecentSearch(spokenText));
      }
    },
  });

  useEffect(() => {
    const syncFromEvent = (e: Event) => {
      const detail = (e as CustomEvent<string[]>).detail;
      setRecentSearches(Array.isArray(detail) ? detail : loadRecentSearches());
    };
    const syncFromStorage = (e: StorageEvent) => {
      if (e.key === RECENT_SEARCHES_KEY) {
        setRecentSearches(loadRecentSearches());
      }
    };
    window.addEventListener(RECENT_SEARCHES_EVENT, syncFromEvent);
    window.addEventListener('storage', syncFromStorage);
    return () => {
      window.removeEventListener(RECENT_SEARCHES_EVENT, syncFromEvent);
      window.removeEventListener('storage', syncFromStorage);
    };
  }, []);

  // Automatically record settled live search terms (>= 2 chars) into the last 5 recent searches
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) return;
    const timer = window.setTimeout(() => {
      setRecentSearches(saveRecentSearch(trimmed));
    }, 1100);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const isTempleMusicPanelActive =
    selectedGenre === 'Temple Music' ||
    (selectedGenre === 'Music' && selectedMusicGenre === 'Temple Music');

  const uploadedTempleTracks = useMemo(
    () => moviesToTempleMusicTracks(movies, searchQuery),
    [movies, searchQuery]
  );

  const movieById = useMemo(() => {
    const map = new Map<string, Movie>();
    for (const m of movies) map.set(m.id, m);
    return map;
  }, [movies]);

  useEffect(() => {
    if (selectedGenre !== 'Music' || selectedMusicGenre === 'Temple Music') return;
    const timer = window.setTimeout(() => {
      void searchMusicTracks(searchQuery.trim(), selectedMusicGenre);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [selectedGenre, searchQuery, selectedMusicGenre, searchMusicTracks]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (isOffline || trimmed.length < 2 || selectedGenre === 'Music' || selectedGenre === 'Temple Music') {
      setExternalSearchMovies([]);
      setIsSearchingExternal(false);
      return;
    }
    const controller = new AbortController();
    setIsSearchingExternal(true);
    const timer = window.setTimeout(() => {
      void searchExternalCatalog(trimmed, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setExternalSearchMovies(res.movies);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setExternalSearchMovies([]);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsSearchingExternal(false);
          }
        });
    }, 380);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [searchQuery, isOffline, selectedGenre]);

  const mergedSearchCatalog = useMemo(() => {
    if (externalSearchMovies.length === 0) return movies;
    const seen = new Set(movies.map((m) => m.id));
    const additions = externalSearchMovies.filter((m) => m?.id && !seen.has(m.id));
    return additions.length > 0 ? [...movies, ...additions] : movies;
  }, [movies, externalSearchMovies]);

  const queryOutput = useMemo(
    () =>
      queryCachedOfflineMovies(
        {
          query: searchQuery,
          genre: selectedGenre,
          quality: selectedQuality,
          minImdbRating,
          sortBy,
          savedOnly,
          savedMovieIds,
          downloadedOnly,
          downloadedMovieIds,
        },
        mergedSearchCatalog
      ),
    [
      searchQuery,
      selectedGenre,
      selectedQuality,
      minImdbRating,
      sortBy,
      savedOnly,
      savedMovieIds,
      downloadedOnly,
      downloadedMovieIds,
      mergedSearchCatalog,
    ]
  );

  const {
    results,
    totalCatalogCount,
    indexedCount,
    updatedAt,
    usedLocalIndex,
    genreCounts,
    qualityCounts,
    ratingThresholdCounts,
  } = queryOutput;

  const SEARCH_BATCH_SIZE = 18;
  const [visibleCount, setVisibleCount] = useState(SEARCH_BATCH_SIZE);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleCount(SEARCH_BATCH_SIZE);
  }, [searchQuery, selectedGenre, selectedQuality, minImdbRating, sortBy, savedOnly, downloadedOnly]);

  const visibleResults = useMemo(
    () => results.slice(0, visibleCount),
    [results, visibleCount]
  );
  const hasMoreSearchResults = visibleCount < results.length;

  useEffect(() => {
    if (!hasMoreSearchResults) return;
    const sentinel = loadMoreRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') {
      setVisibleCount(results.length);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(results.length, prev + SEARCH_BATCH_SIZE));
        }
      },
      { rootMargin: '650px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreSearchResults, results.length]);

  const activeFilterItems = useMemo(() => {
    const sortLabels: Record<SearchSortOrder, string> = {
      relevance: 'Best Match',
      newest: t('sortNewest'),
      imdb: t('sortImdb'),
      downloads: t('sortDownloads'),
      year: 'Release Year',
      title: t('sortTitle'),
      oldest: 'Oldest First',
    };

    const items: Array<{ id: string; label: string; onClear: () => void }> = [];
    if (selectedGenre !== 'All') {
      items.push({
        id: 'genre',
        label: `Genre: ${selectedGenre}`,
        onClear: () => onSelectGenre('All'),
      });
    }
    if (selectedQuality !== 'All') {
      items.push({
        id: 'quality',
        label: `Quality: ${selectedQuality}`,
        onClear: () => onSelectQuality('All'),
      });
    }
    if (minImdbRating > 0) {
      items.push({
        id: 'minImdbRating',
        label: `IMDb ≥ ${minImdbRating.toFixed(1)}`,
        onClear: () => setMinImdbRating(0),
      });
    }
    if (searchQuery.trim()) {
      items.push({
        id: 'query',
        label: `Search: “${searchQuery.trim()}”`,
        onClear: () => onSearchChange(''),
      });
    }
    if (savedOnly) {
      items.push({
        id: 'saved',
        label: 'Scope: Saved',
        onClear: () => setSavedOnly(false),
      });
    }
    if (downloadedOnly) {
      items.push({
        id: 'downloaded',
        label: 'Scope: Offline Ready',
        onClear: () => setDownloadedOnly(false),
      });
    }
    if (sortBy !== 'relevance') {
      items.push({
        id: 'sort',
        label: `Sort: ${sortLabels[sortBy]}`,
        onClear: () => onChangeSortBy('relevance'),
      });
    }
    return items;
  }, [
    selectedGenre,
    selectedQuality,
    minImdbRating,
    searchQuery,
    savedOnly,
    downloadedOnly,
    sortBy,
    onSelectGenre,
    onSelectQuality,
    onSearchChange,
    onChangeSortBy,
    t,
  ]);

  const hasActiveFilters = activeFilterItems.length > 0;

  const formattedUpdatedAt = useMemo(() => {
    if (!updatedAt) return '';
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(updatedAt));
    } catch {
      return '';
    }
  }, [updatedAt]);

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      setRecentSearches(saveRecentSearch(searchQuery));
    }
    setSearchDropdownOpen(false);
  };

  const handleResetAll = () => {
    onSearchChange('');
    onSelectGenre('All');
    onSelectQuality('All');
    setMinImdbRating(0);
    onChangeSortBy('relevance');
    setSavedOnly(false);
    setDownloadedOnly(false);
  };

  const commitCurrentSearchToHistory = () => {
    const trimmed = searchQuery.trim();
    if (trimmed.length >= 2) {
      setRecentSearches(saveRecentSearch(trimmed));
    }
  };

  const handleApplyRecent = (term: string) => {
    onSearchChange(term);
    setRecentSearches(saveRecentSearch(term));
    setSearchDropdownOpen(false);
  };

  return (
    <section
      id="search-page"
      aria-label="Dedicated movie search page"
      className="mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-8 pt-5 pb-12 overflow-x-clip min-w-0"
    >
      {/* Top Page Navigation Bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 min-w-0">
        <button
          type="button"
          onClick={onBackHome}
          className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#27272A] bg-[#111114] px-4 py-2 text-xs font-medium text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('navHome')}</span>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileFiltersExpanded((prev) => !prev)}
            aria-expanded={mobileFiltersExpanded}
            aria-controls="search-filters-panel"
            className={`sm:hidden min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              mobileFiltersExpanded
                ? 'border-[#E6A93C]/60 bg-[#E6A93C]/10 text-[#E6A93C]'
                : 'border-[#27272A] bg-[#111114] text-[#D4D4D8]'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('filtersToggle')}</span>
          </button>

          <button
            type="button"
            onClick={onOpenDownloads}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#111114] px-4 py-2 text-xs font-semibold text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] whitespace-nowrap cursor-pointer transition-colors"
          >
            <Download className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
            <span>{t('navDownloads')}</span>
          </button>
        </div>
      </div>

      {/* Dedicated Search Hero Header & Primary Search Input */}
      <div className="rounded-2xl border border-[#27272A] bg-[#111114] p-4 sm:p-6 mb-6 min-w-0">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-5 min-w-0">
          <div className="min-w-0">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]">
              {t('navSearch')}
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#A1A1AA]">
              {isOffline ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-[#E6A93C]">
                  <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Offline Mode</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-[#E6A93C]">
                  <HardDrive className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{usedLocalIndex ? 'Cached Search Index Ready' : 'Live Search'}</span>
                </span>
              )}
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {indexedCount} cached {indexedCount === 1 ? 'title' : 'titles'}
              </span>
              {formattedUpdatedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Synced {formattedUpdatedAt}</span>
                </>
              )}
            </div>
          </div>

          {/* Dedicated Search Input */}
          <form
            onSubmit={handleSubmitSearch}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                const trimmed = searchQuery.trim();
                if (trimmed.length >= 2) {
                  setRecentSearches(saveRecentSearch(trimmed));
                }
                setSearchDropdownOpen(false);
              }
            }}
            role="search"
            aria-label="Search cached movies"
            className="relative w-full lg:max-w-md min-w-0"
          >
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A1A1AA]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onFocus={() => {
                setRecentSearches(loadRecentSearches());
                setSearchDropdownOpen(true);
              }}
              onClick={() => {
                setRecentSearches(loadRecentSearches());
                setSearchDropdownOpen(true);
              }}
              onChange={(e) => {
                onSearchChange(e.target.value);
                setSearchDropdownOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchDropdownOpen(false);
                }
              }}
              aria-expanded={searchDropdownOpen && recentSearches.length > 0}
              aria-controls="searchpage-recent-searches-dropdown"
              aria-autocomplete="list"
              placeholder={
                isVoiceListening
                  ? 'Listening... speak title, actor, or genre'
                  : 'Title, director, genre, year, or keyword...'
              }
              aria-label="Search cached movies"
              className={`w-full min-h-[44px] rounded-xl border bg-[#09090B] py-2.5 pl-10 ${
                searchQuery ? 'pr-20' : 'pr-12'
              } text-base text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none transition-colors ${
                isVoiceListening ? 'border-[#E6A93C] ring-1 ring-[#E6A93C]/40' : 'border-[#3F3F46]'
              }`}
            />
            {searchQuery && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onSearchChange('');
                  setSearchDropdownOpen(true);
                }}
                aria-label={t('clearSearch')}
                className="absolute right-11 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleVoiceSearch}
              aria-pressed={isVoiceListening}
              aria-label={isVoiceListening ? 'Stop voice search' : 'Voice search'}
              title={isVoiceListening ? 'Tap to stop listening' : 'Search by voice'}
              className={`absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg transition-colors cursor-pointer touch-manipulation ${
                isVoiceListening
                  ? 'bg-[#E6A93C] text-[#09090B] animate-pulse'
                  : 'text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#E6A93C]'
              }`}
            >
              {isVoiceListening ? (
                <MicOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Mic className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {searchDropdownOpen && recentSearches.length > 0 && (
              <div
                id="searchpage-recent-searches-dropdown"
                role="listbox"
                aria-label="Recent Searches"
                className="absolute left-0 right-0 top-full mt-2 z-40 rounded-xl border border-[#27272A] bg-[#111114] shadow-2xl overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[#27272A] px-3.5 py-2 bg-[#09090B]">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
                    <Clock className="h-3 w-3 text-[#E6A93C]" aria-hidden="true" />
                    <span>Recent Searches</span>
                  </span>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setRecentSearches(clearRecentSearches());
                      setSearchDropdownOpen(false);
                    }}
                    className="text-[11px] font-medium text-[#71717A] hover:text-[#E6A93C] transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                <ul className="py-1 divide-y divide-[#27272A]/50">
                  {recentSearches.map((term) => (
                    <li
                      key={term}
                      className="flex items-center justify-between gap-1 px-1.5 hover:bg-[#18181B] transition-colors"
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={searchQuery.trim().toLowerCase() === term.toLowerCase()}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleApplyRecent(term)}
                        className="flex-1 min-h-[42px] flex items-center gap-2.5 px-2.5 py-2 text-left text-xs sm:text-sm text-[#FAFAFA] truncate cursor-pointer"
                      >
                        <Clock className="h-3.5 w-3.5 text-[#71717A] shrink-0" aria-hidden="true" />
                        <span className="truncate">{term}</span>
                      </button>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          const next = removeRecentSearch(term);
                          setRecentSearches(next);
                          if (next.length === 0) setSearchDropdownOpen(false);
                        }}
                        aria-label={`Remove ${term} from recent searches`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#FAFAFA] hover:bg-[#27272A]/60 transition-colors cursor-pointer shrink-0"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </form>
        </div>

        {/* Recent Searches (Last 5 stored in localStorage) */}
        {recentSearches.length > 0 && (
          <div
            role="region"
            aria-label="Recent Searches"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#27272A]/80 bg-[#09090B]/70 px-3 py-2.5 max-w-full"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[#A1A1AA] shrink-0">
                <Clock className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                <span>Recent Searches:</span>
              </span>
              {recentSearches.map((term) => {
                const isActive = searchQuery.trim().toLowerCase() === term.toLowerCase();
                return (
                  <div
                    key={term}
                    className={`inline-flex items-center rounded-lg border transition-colors max-w-full ${
                      isActive
                        ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#E6A93C]'
                        : 'border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#E6A93C]/70'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleApplyRecent(term)}
                      className="min-h-[34px] px-2.5 py-1 text-xs font-medium hover:text-[#FAFAFA] truncate max-w-[180px] cursor-pointer"
                    >
                      {term}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRecentSearches(removeRecentSearch(term))}
                      aria-label={`Remove ${term} from recent searches`}
                      className="min-h-[34px] px-2 border-l border-[#27272A] text-[#71717A] hover:text-[#FAFAFA] hover:bg-[#18181B] rounded-r-lg cursor-pointer"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setRecentSearches(clearRecentSearches())}
              className="min-h-[32px] px-2 text-xs font-medium text-[#71717A] hover:text-[#E6A93C] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Clear history
            </button>
          </div>
        )}

        {/* Filter Controls: Quality, Sort Order, Scope Toggles & Genre Tabs */}
        {mobileFiltersExpanded && (
          <div id="search-filters-panel" className="space-y-4 border-t border-[#27272A] pt-4 min-w-0">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end min-w-0">
              {/* Quality Filter */}
              <div className="md:col-span-6 min-w-0">
                <span className="block text-xs font-medium text-[#A1A1AA] mb-2">
                  Video Quality
                </span>
                <div
                  role="group"
                  aria-label="Filter by video quality"
                  className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full"
                >
                  {QUALITY_OPTIONS.map((q) => {
                    const active = selectedQuality === q;
                    const count = qualityCounts[q] ?? 0;
                    return (
                      <button
                        key={q}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onSelectQuality(q)}
                        className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          active
                            ? 'border-[#E6A93C] bg-[#E6A93C] text-[#09090B] font-semibold'
                            : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#3F3F46] hover:text-[#FAFAFA]'
                        }`}
                      >
                        <span>{q === 'All' ? 'All Qualities' : q}</span>
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            active ? 'text-[#09090B]/80' : 'text-[#71717A]'
                          }`}
                        >
                          ({count})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Sort Order Selector */}
              <div className="md:col-span-3 min-w-0">
                <label
                  htmlFor="search-sort-select"
                  className="block text-xs font-medium text-[#A1A1AA] mb-2"
                >
                  Sort Order
                </label>
                <select
                  id="search-sort-select"
                  value={sortBy}
                  onChange={(e) => onChangeSortBy(e.target.value as SearchSortOrder)}
                  className="w-full min-h-[44px] rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-base text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none cursor-pointer"
                >
                  <option value="relevance">Best Match</option>
                  <option value="newest">{t('sortNewest')}</option>
                  <option value="imdb">{t('sortImdb')}</option>
                  <option value="downloads">{t('sortDownloads')}</option>
                  <option value="year">Release Year (Newest)</option>
                  <option value="title">{t('sortTitle')}</option>
                  <option value="oldest">Oldest First</option>
                </select>
              </div>

              {/* Quick Library Scope */}
              <div className="md:col-span-3 min-w-0">
                <span className="block text-xs font-medium text-[#A1A1AA] mb-2">
                  Library Scope
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={savedOnly}
                    onClick={() => setSavedOnly((prev) => !prev)}
                    className={`flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      savedOnly
                        ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#E6A93C]'
                        : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#3F3F46]'
                    }`}
                  >
                    <Bookmark className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Saved ({savedMovieIds.size})</span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={downloadedOnly}
                    onClick={() => setDownloadedOnly((prev) => !prev)}
                    className={`flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      downloadedOnly
                        ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#E6A93C]'
                        : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#3F3F46]'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Offline ({downloadedMovieIds.size})</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Minimum IMDb Rating Threshold Filter */}
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1AA]">
                  <Star className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                  <span>Minimum IMDb Rating</span>
                </span>
                {minImdbRating > 0 && (
                  <button
                    type="button"
                    onClick={() => setMinImdbRating(0)}
                    className="text-xs font-medium text-[#E6A93C] hover:underline cursor-pointer"
                  >
                    Reset rating
                  </button>
                )}
              </div>
              <div
                role="group"
                aria-label="Filter by minimum IMDb rating"
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full"
              >
                {IMDB_THRESHOLD_OPTIONS.map((threshold) => {
                  const active = minImdbRating === threshold;
                  const count = ratingThresholdCounts[String(threshold)] ?? 0;
                  return (
                    <button
                      key={threshold}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMinImdbRating(threshold)}
                      className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        active
                          ? 'border-[#E6A93C] bg-[#E6A93C] text-[#09090B] font-semibold'
                          : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#3F3F46] hover:text-[#FAFAFA]'
                      }`}
                    >
                      <span>{threshold === 0 ? 'Any Rating' : `${threshold.toFixed(1)}+ IMDb`}</span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          active ? 'text-[#09090B]/80' : 'text-[#71717A]'
                        }`}
                      >
                        ({count})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Genre Filter Tabs */}
            <div className="border-t border-[#27272A] pt-3 min-w-0 max-w-full">
              <div
                className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full"
                role="tablist"
                aria-label="Filter search results by genre"
              >
                {GENRE_OPTIONS.map((genre) => {
                  const active = selectedGenre === genre;
                  const count = genreCounts[genre] ?? 0;
                  return (
                    <button
                      key={genre}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => onSelectGenre(genre)}
                      className={`min-h-[44px] inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'border-[#E6A93C] text-[#FAFAFA] font-semibold'
                          : 'border-transparent text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-[#3F3F46]'
                      }`}
                    >
                      <span>{genre === 'All' ? t('allCategory') : genre}</span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          active ? 'text-[#E6A93C]' : 'text-[#71717A]'
                        }`}
                      >
                        ({count})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Current Filters Active Label Summary & Results Count */}
      <div className="mb-5 space-y-3 min-w-0">
        {hasActiveFilters && (
          <div
            role="region"
            aria-label="Current filters"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#27272A] bg-[#111114] px-4 py-3 min-w-0"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-[#FAFAFA] whitespace-nowrap shrink-0">
                Current filters:
              </span>
              {activeFilterItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClear}
                  aria-label={`Remove ${item.label}`}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[#E6A93C]/40 bg-[#E6A93C]/10 px-3 py-1.5 text-xs font-medium text-[#E6A93C] hover:bg-[#E6A93C]/20 transition-colors max-w-full cursor-pointer"
                >
                  <span className="truncate max-w-[200px] sm:max-w-[260px]">{item.label}</span>
                  <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleResetAll}
              className="min-h-[44px] self-start sm:self-auto inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#09090B] px-3.5 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#E6A93C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Clear all filters</span>
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#A1A1AA] min-w-0">
          <p className="font-mono tabular-nums break-words min-w-0">
            {t('showingLabel')} {results.length} of {totalCatalogCount}{' '}
            {totalCatalogCount === 1 ? t('movieSingular') : t('moviePlural')}
            {selectedGenre !== 'All' ? ` · Genre: ${selectedGenre}` : ''}
            {selectedQuality !== 'All' ? ` · Quality: ${selectedQuality}` : ''}
            {minImdbRating > 0 ? ` · IMDb ≥ ${minImdbRating.toFixed(1)}` : ''}
            {savedOnly ? ' · Saved' : ''}
            {downloadedOnly ? ' · Offline Ready' : ''}
            {searchQuery.trim() ? ` · “${searchQuery.trim()}”` : ''}
            {isSearchingExternal ? ' · Searching TMDB & Archive...' : ''}
          </p>
        </div>
      </div>

      {/* Music Genre Mode: Temple Music (Uploaded Only) or Spotify & Boomplay Previews */}
      {(selectedGenre === 'Music' || selectedGenre === 'Temple Music') && (
        <div className="mb-7 rounded-2xl border border-[#E5A93B]/35 bg-[#111114] p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#E5A93B]">
                <Music2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {isTempleMusicPanelActive
                    ? 'Temple Music · Uploaded Tracks Only'
                    : 'Music Genre Search · Temple Music, Spotify & Boomplay'}
                </span>
              </div>
              <h2 className="font-display text-lg font-bold text-[#FAFAFA] mt-0.5">
                {isTempleMusicPanelActive
                  ? searchQuery.trim()
                    ? `Uploaded Temple Music for “${searchQuery.trim()}”`
                    : 'Temple Music (Uploaded Only)'
                  : searchQuery.trim()
                    ? `Music results for “${searchQuery.trim()}”`
                    : `${selectedMusicGenre === 'All' ? 'All Music Genres' : selectedMusicGenre} Tracks`}
              </h2>
            </div>

            {!isTempleMusicPanelActive && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <a
                  href={buildSpotifySearchUrl(searchQuery, selectedMusicGenre)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-4 py-2 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 transition-colors whitespace-nowrap"
                >
                  <span>Search on Spotify</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                <a
                  href={buildBoomplaySearchUrl(searchQuery, selectedMusicGenre)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#E5A93B]/45 bg-[#E5A93B]/15 px-4 py-2 text-xs font-bold text-[#E5A93B] hover:bg-[#E5A93B]/25 transition-colors whitespace-nowrap"
                >
                  <span>Search on Boomplay</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            )}
          </div>

          {selectedGenre === 'Music' && (
            <div
              role="tablist"
              aria-label="Music sub-genres"
              className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5"
            >
              {MUSIC_GENRES.map((genre) => {
                const active = selectedMusicGenre === genre.id;
                return (
                  <button
                    key={genre.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => void selectMusicGenre(genre.id, searchQuery.trim())}
                    className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                        : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#E5A93B]/70 hover:text-[#FAFAFA]'
                    }`}
                  >
                    <Disc3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{genre.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {isTempleMusicPanelActive ? (
            uploadedTempleTracks.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {uploadedTempleTracks.map((track) => {
                  const isActive = activeMusicTrack?.id === track.id;
                  const isThisPlaying = isActive && isMusicPlaying;
                  const sourceMovie = track.movieId ? movieById.get(track.movieId) : undefined;
                  return (
                    <article
                      key={track.id}
                      className={`flex flex-col justify-between gap-2.5 rounded-xl border p-3 transition-colors ${
                        isActive
                          ? 'border-[#E5A93B] bg-[#14120D]'
                          : 'border-[#27272A] bg-[#09090B] hover:border-[#3F3F46]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={track.artworkUrl || '/app-icon.jpg'}
                          alt={`${track.title} cover`}
                          loading="lazy"
                          decoding="async"
                          className="h-12 w-12 rounded-lg border border-[#27272A] object-cover shrink-0 bg-[#18181B]"
                        />
                        <div className="min-w-0 flex-1">
                          <h3 className="text-xs font-semibold text-[#FAFAFA] truncate">{track.title}</h3>
                          <p className="text-[11px] text-[#A1A1AA] truncate">{track.artist}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-mono text-[#E5A93B] truncate">
                              {track.genre || 'Temple Music'} · Full Song
                            </span>
                            {sourceMovie && (
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                                  downloadedMovieIds.has(sourceMovie.id)
                                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                                    : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                                }`}
                              >
                                {downloadedMovieIds.has(sourceMovie.id) ? (
                                  <>
                                    <CheckCircle2 className="h-2.5 w-2.5 text-emerald-400 shrink-0" aria-hidden="true" />
                                    <span>Offline Available</span>
                                  </>
                                ) : (
                                  <>
                                    <Download className="h-2.5 w-2.5 text-amber-400 shrink-0" aria-hidden="true" />
                                    <span>Needs Download</span>
                                  </>
                                )}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-[#27272A]/80">
                        <button
                          type="button"
                          onClick={() => {
                            if (isActive) {
                              void toggleMusicPlayPause();
                            } else {
                              void playMusicTrack(track, uploadedTempleTracks);
                            }
                          }}
                          className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-[#E5A93B] px-3 py-1.5 text-[11px] font-bold text-[#09090B] hover:bg-[#F0B84F] whitespace-nowrap cursor-pointer"
                        >
                          {isThisPlaying ? (
                            <>
                              <Pause className="h-3 w-3 fill-current" aria-hidden="true" />
                              <span>Pause</span>
                            </>
                          ) : (
                            <>
                              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                              <span>Play Song</span>
                            </>
                          )}
                        </button>

                        {sourceMovie && (
                          <>
                            <button
                              type="button"
                              onClick={() => onDownload(sourceMovie)}
                              aria-label={`Download ${track.title} offline`}
                              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#E5A93B] cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectMovie(sourceMovie)}
                              className="min-h-[40px] inline-flex items-center rounded-lg border border-[#27272A] bg-[#111114] px-2.5 text-[11px] font-medium text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#E5A93B] cursor-pointer"
                            >
                              Open
                            </button>
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-[#A1A1AA]">
                {searchQuery.trim()
                  ? `No uploaded Temple Music songs match “${searchQuery.trim()}”.`
                  : 'No Temple Music songs uploaded yet. Only tracks uploaded directly to Temple Cinema appear here.'}
              </p>
            )
          ) : isLoadingMusicTracks && musicTracks.length === 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {[1, 2, 3, 4].map((idx) => (
                <div
                  key={idx}
                  className="h-24 rounded-xl border border-[#27272A] bg-[#09090B] animate-pulse"
                />
              ))}
            </div>
          ) : musicTracks.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {musicTracks.slice(0, 8).map((track) => {
                const isActive = activeMusicTrack?.id === track.id;
                const isThisPlaying = isActive && isMusicPlaying;
                return (
                  <article
                    key={track.id}
                    className={`flex flex-col justify-between gap-2.5 rounded-xl border p-3 transition-colors ${
                      isActive
                        ? 'border-[#E5A93B] bg-[#14120D]'
                        : 'border-[#27272A] bg-[#09090B] hover:border-[#3F3F46]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {track.artworkUrl ? (
                        <img
                          src={track.artworkUrl}
                          alt={`${track.title} cover`}
                          loading="lazy"
                          decoding="async"
                          className="h-12 w-12 rounded-lg border border-[#27272A] object-cover shrink-0"
                        />
                      ) : (
                        <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[#27272A] bg-[#18181B] shrink-0">
                          <Music2 className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <h3 className="text-xs font-semibold text-[#FAFAFA] truncate">{track.title}</h3>
                        <p className="text-[11px] text-[#A1A1AA] truncate">{track.artist}</p>
                        <p className="text-[10px] font-mono text-[#71717A] truncate">
                          {track.genre || 'Music'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-[#27272A]/80">
                      <button
                        type="button"
                        onClick={() => {
                          if (isActive) {
                            void toggleMusicPlayPause();
                          } else {
                            void playMusicTrack(track, musicTracks);
                          }
                        }}
                        className="min-h-[40px] inline-flex items-center gap-1 rounded-lg bg-[#E5A93B] px-3 py-1.5 text-[11px] font-bold text-[#09090B] hover:bg-[#F0B84F] whitespace-nowrap cursor-pointer"
                      >
                        {isThisPlaying ? (
                          <>
                            <Pause className="h-3 w-3 fill-current" aria-hidden="true" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                            <span>
                              {track.spotifyUri && spotifyStatus.isPremium ? 'Play' : '30s Preview'}
                            </span>
                          </>
                        )}
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <a
                          href={track.spotifyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <span>Spotify</span>
                        </a>
                        <a
                          href={track.boomplayUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-[#E5A93B]/40 bg-[#E5A93B]/10 px-2 py-1 text-[11px] font-medium text-[#E5A93B] hover:bg-[#E5A93B]/20"
                        >
                          <span>Boomplay</span>
                        </a>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-[#A1A1AA]">
              Use Search on Spotify or Search on Boomplay above to explore more tracks in this genre.
            </p>
          )}
        </div>
      )}

      {/* Results Grid or Empty State */}
      {results.length === 0 ? (
        <div className="rounded-2xl border border-[#27272A] bg-[#111114] py-16 px-6 text-center">
          <Film className="mx-auto h-10 w-10 text-[#71717A] mb-3" aria-hidden="true" />
          <p className="font-display text-lg font-semibold text-[#FAFAFA] mb-1">
            {totalCatalogCount === 0
              ? 'No cached movies indexed yet'
              : t('emptyMatchTitle')}
          </p>
          <p className="text-sm text-[#A1A1AA] max-w-md mx-auto mb-6">
            {totalCatalogCount === 0
              ? 'Connect to the internet once to sync the catalog into your local search index.'
              : 'Try adjusting your genre, quality, sort order, or search keywords.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetAll}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#E6A93C] px-5 py-2 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('viewAllMovies')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onBackHome}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#27272A] bg-[#18181B] px-5 py-2 text-xs font-medium text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer"
            >
              <span>← {t('navHome')}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {visibleResults.map((movie) => {
            const isSaved = savedMovieIds.has(movie.id);
            const isOfflineReady = downloadedMovieIds.has(movie.id);
            const imdbScore = (movie.imdbRating ?? 7.8).toFixed(1);
            const watchProgress = progressByMovie[movie.id];
            const progressPct =
              watchProgress && watchProgress.durationSeconds > 0
                ? Math.min(
                    99,
                    Math.max(
                      2,
                      Math.round((watchProgress.progressSeconds / watchProgress.durationSeconds) * 100)
                    )
                  )
                : 0;

            return (
              <article
                key={movie.id}
                className="perf-grid-card group flex flex-col overflow-hidden rounded-2xl border border-[#27272A] bg-[#111114] transition-transform duration-150 md:hover:-translate-y-0.5 hover:border-[#3F3F46]"
              >
                <div
                  onClick={() => {
                    commitCurrentSearchToHistory();
                    onSelectMovie(movie);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      commitCurrentSearchToHistory();
                      onSelectMovie(movie);
                    }
                  }}
                  aria-label={`Open details for ${movie.title}`}
                  className="relative aspect-[3/4] w-full overflow-hidden bg-[#18181B] cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#E6A93C]"
                >
                  <SearchPosterImage posterUrl={movie.posterUrl} title={movie.title} />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-transparent to-transparent opacity-80" />

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSave(movie);
                    }}
                    aria-label={
                      isSaved
                        ? `Remove ${movie.title} from watchlist`
                        : `Save ${movie.title} to watchlist`
                    }
                    className={`absolute top-3 right-3 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                      isSaved
                        ? 'bg-[#E6A93C] border-[#E6A93C] text-[#09090B]'
                        : 'bg-[#09090B]/85 border-[#27272A] text-[#FAFAFA] hover:border-[#E6A93C]'
                    }`}
                  >
                    <Bookmark
                      className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`}
                      aria-hidden="true"
                    />
                  </button>

                  <div className="absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#D4D4D8]">
                    <span className="truncate">
                      {movie.quality} · IMDb {imdbScore}
                      {watchProgress
                        ? ` · ${formatPlaybackTime(watchProgress.progressSeconds)}`
                        : ''}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#FAFAFA] opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      <Play className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                      <span>{t('preview')}</span>
                    </span>
                  </div>

                  {progressPct > 0 && (
                    <div className="absolute bottom-0 inset-x-0 h-1 bg-[#27272A]">
                      <div className="h-full bg-[#E6A93C]" style={{ width: `${progressPct}%` }} />
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between p-4 min-w-0">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      {isTrailerOnlyMovie(movie) ? (
                        <>
                          <span
                            data-testid={`offline-status-badge-${movie.id}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6A93C]/40 bg-[#E6A93C]/10 px-2.5 py-1 text-[11px] font-semibold tracking-wide whitespace-nowrap text-[#F5C563]"
                          >
                            <Film className="h-3.5 w-3.5 text-[#E6A93C] shrink-0" aria-hidden="true" />
                            <span>Trailer Only · TMDB</span>
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-[#71717A] truncate">
                            Stream Trailer
                          </span>
                        </>
                      ) : (
                        <>
                          <span
                            data-testid={`offline-status-badge-${movie.id}`}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold tracking-wide whitespace-nowrap ${
                              isOfflineReady
                                ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                                : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                            }`}
                          >
                            {isOfflineReady ? (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                                <span>Offline Available</span>
                              </>
                            ) : (
                              <>
                                <Download className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                                <span>Needs Download</span>
                              </>
                            )}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-[#71717A] truncate">
                            {isOfflineReady ? 'Plays without data' : formatFileSize(movie.fileSizeBytes)}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#A1A1AA] mb-1.5">
                      <span>{movie.genre}</span>
                      <span aria-hidden="true">·</span>
                      <span>{movie.quality}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{movie.year}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{movie.duration}</span>
                    </div>

                    <h2 className="font-display text-lg font-semibold text-[#FAFAFA] leading-snug line-clamp-1 mb-1">
                      <button
                        type="button"
                        onClick={() => {
                          commitCurrentSearchToHistory();
                          onSelectMovie(movie);
                        }}
                        className="text-left hover:text-[#E6A93C] transition-colors cursor-pointer"
                      >
                        {movie.title}
                      </button>
                    </h2>

                    <p className="text-[11px] text-[#71717A] mb-2 truncate">
                      {t('directedBy')} <span className="text-[#D4D4D8]">{movie.director}</span>
                      {movie.country ? ` · ${movie.country}` : ''}
                    </p>

                    <p className="text-xs text-[#A1A1AA] line-clamp-2 leading-relaxed mb-4">
                      {movie.synopsis}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-[#27272A]/80">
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
                            {ratingsByMovie[movie.id].average.toFixed(1)} (
                            {ratingsByMovie[movie.id].count})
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
                          onClick={() => {
                            commitCurrentSearchToHistory();
                            if (onPlayTrailer) {
                              onPlayTrailer(movie);
                            } else {
                              onSelectMovie(movie);
                            }
                          }}
                          className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#E6A93C] px-3.5 py-2 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] active:scale-[0.98] transition-all whitespace-nowrap cursor-pointer"
                        >
                          <Film className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Watch Trailer</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            commitCurrentSearchToHistory();
                            if (isOfflineReady) {
                              onSelectMovie(movie);
                            } else {
                              onDownload(movie);
                            }
                          }}
                          className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#E6A93C] px-3.5 py-2 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] active:scale-[0.98] transition-all whitespace-nowrap cursor-pointer"
                        >
                          {isOfflineReady ? (
                            <>
                              <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Play Offline</span>
                            </>
                          ) : (
                            <>
                              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>{t('download')}</span>
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          commitCurrentSearchToHistory();
                          onSelectMovie(movie);
                        }}
                        className="min-h-[44px] inline-flex items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] px-3 py-2 text-xs font-medium text-[#FAFAFA] hover:bg-[#27272A] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {t('watch')}
                      </button>

                      {onPlayTrailer && (
                        <button
                          type="button"
                          onClick={() => {
                            commitCurrentSearchToHistory();
                            onPlayTrailer(movie);
                          }}
                          title="Watch trailer preview"
                          className="min-h-[44px] inline-flex items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] px-2.5 py-2 text-xs font-medium text-[#E6A93C] hover:border-[#E6A93C] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Trailer
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onShareToChat(movie)}
                        aria-label={`Share ${movie.title} in chat`}
                        title="Share to community chat"
                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-[#27272A] transition-colors cursor-pointer"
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
        {hasMoreSearchResults && (
          <div ref={loadMoreRef} className="mt-6 flex justify-center">
            <button
              type="button"
              onClick={() => setVisibleCount(results.length)}
              className="min-h-[44px] rounded-xl border border-[#27272A] bg-[#111114] px-5 py-2 text-xs font-semibold text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#F5C563] transition-colors cursor-pointer"
            >
              Show more results ({results.length - visibleCount} remaining)
            </button>
          </div>
        )}
        </>
      )}
    </section>
  );
});
