import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Captions,
  Check,
  Copy,
  Download,
  Edit3,
  FileUp,
  Film,
  History,
  ListVideo,
  Lock,
  Maximize2,
  MessageCircle,
  MessageSquare,
  Minimize2,
  Music2,
  Pause,
  PictureInPicture2,
  Play,
  QrCode,
  RotateCcw,
  RotateCw,
  Share2,
  SkipBack,
  SkipForward,
  Smartphone,
  Star,
  Sun,
  Trash2,
  Tv,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import { isAudioMediaFile, moviesToTempleMusicTracks } from '../constants/musicGenres';
import { useLanguage } from '../contexts/LanguageContext';
import { useMusicPlayer } from '../contexts/MusicPlayerContext';
import {
  getAdaptiveMovieHlsUrl,
  getOptimizedPosterUrl,
  getOptimizedVideoUrl,
  resolveApiUrl,
} from '../services/cloudinary';
import { resolveOfflineMovieUrl } from '../hooks/useDownloadManager';
import { buildPublicShareUrl } from '../utils/appUpdater';
import { attachAdaptiveHlsIfAvailable } from '../utils/hlsLoader';
import type { MovieRatingSummary } from '../hooks/useMovieRatings';
import type { SubmitReviewInput } from '../hooks/useMovieReviews';
import type {
  DownloadQualitySetting,
  Movie,
  MovieGenre,
  MovieQuality,
  MovieReview,
  SeriesEpisode,
  VideoQualitySetting,
  WatchProgressEntry,
} from '../types/cinema';
import {
  applyAudioBoostToElement,
  attachMediaBoostGraph,
  isCorsSafeMediaUrl,
  loadAudioBoostSettings,
  markUrlCorsBlocked,
  needsAnonymousCorsAttribute,
  resumeAudioBoostContext,
  saveAudioBoostSettings,
  subscribeAudioBoostSettings,
  type AudioBoostSettings,
  type BeatMode,
} from '../utils/audioBoostEngine';
import { formatFileSize, formatPlaybackTime } from '../utils/format';
import { generateSubtitleVttUrl, isTrailerOnlyMovie } from '../utils/movieMetadata';
import { fetchTmdbMovieDetails } from '../services/externalCatalog';
import { getYouTubeEmbedUrl } from '../utils/youtube';
import { BecauseYouWatchedRow } from './BecauseYouWatchedRow';
import { BeatVisualizerBars, CoolBeatVolumePanel } from './CoolBeatControls';
import { MovieReviewsSection } from './MovieReviewsSection';

interface MovieDetailModalProps {
  movie: Movie | null;
  allMovies?: Movie[];
  initialTrailerMode?: boolean;
  initialResumeSeconds?: number;
  isSaved: boolean;
  canManage: boolean;
  isAuthenticated: boolean;
  isAdmin: boolean;
  currentUserId?: string;
  currentAuthorName: string;
  ratingSummary?: MovieRatingSummary;
  reviews: MovieReview[];
  isLoadingReviews: boolean;
  savedProgress?: WatchProgressEntry;
  isInWatchHistory?: boolean;
  isOffline?: boolean;
  isPendingRatingSync?: boolean;
  isLowNetwork?: boolean;
  videoQuality?: VideoQualitySetting;
  downloadQuality?: DownloadQualitySetting;
  onSaveProgress?: (movieId: string, progressSeconds: number, durationSeconds: number) => void;
  onClearProgress?: (movieId: string) => void;
  onClearReadHistory?: (movieId: string) => void;
  onClose: () => void;
  onMinimizeToMiniPlayer?: (
    movie: Movie,
    currentTimeSec: number,
    wasTrailerMode: boolean
  ) => void;
  onSelectMovie?: (movie: Movie) => void;
  onDownload: (movie: Movie) => void;
  onShareToChat: (movie: Movie) => void;
  onShareToPrivateChat?: (movie: Movie) => void;
  onStartWatchParty?: (movie: Movie) => void;
  onToggleSave: (movie: Movie) => void;
  onRateMovie: (movieId: string, stars: number) => Promise<void>;
  onSubmitReview: (input: SubmitReviewInput) => Promise<void>;
  onDeleteReview: (movieId: string, targetUserId?: string) => Promise<void>;
  onRequireAuthForReview: () => void;
  onMoviePlayed?: (movieId: string) => void;
  onShareMovie?: (movie: Movie) => Promise<void> | void;
  onShareSuccess?: (message: string) => void;
  onUpdate: (
    movieId: string,
    updates: {
      title: string;
      genre: MovieGenre;
      quality: MovieQuality;
      director: string;
      country?: string;
      imdbRating?: number;
      trailerUrl?: string;
      synopsis: string;
    }
  ) => Promise<void>;
  onDelete: (movieId: string) => Promise<void>;
}

const GENRES: MovieGenre[] = [
  'Action',
  'Nollywood',
  'Sci-Fi',
  'Music',
  'Temple Music',
  'Drama',
  'Thriller',
  'Comedy',
  'Mystery',
  'Documentary',
  'Animation',
  'Horror',
  'AI Movies',
];

const QUALITIES: MovieQuality[] = ['4K UHD', '1080p HD', '720p HD', '480p HD', '360p HD'];

const REPORT_REASONS = [
  'Stream won’t play or buffers endlessly',
  'Download fails or file is corrupted',
  'Audio or subtitle language mismatch',
  'Wrong movie or broken episode link',
];

type ScreenOrientationWithLock = ScreenOrientation & {
  lock?: (orientation: 'landscape' | 'landscape-primary' | 'portrait' | 'any') => Promise<void>;
  unlock?: () => void;
};

type WebKitVideoElement = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitRequestFullscreen?: () => Promise<void> | void;
  webkitPresentationMode?: string;
  webkitSetPresentationMode?: (mode: string) => void;
};

function isPortraitViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(orientation: portrait)').matches || window.innerHeight > window.innerWidth;
  }
  return window.innerHeight > window.innerWidth;
}

function isMobileOrTabletViewport(): boolean {
  if (typeof window === 'undefined') return false;
  const coarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return window.innerWidth < 1024 || coarsePointer;
}

export function MovieDetailModal({
  movie,
  allMovies = [],
  initialTrailerMode = false,
  initialResumeSeconds = 0,
  isSaved,
  canManage,
  isAuthenticated,
  isAdmin,
  currentUserId,
  currentAuthorName,
  ratingSummary,
  reviews,
  isLoadingReviews,
  savedProgress,
  isInWatchHistory = false,
  isOffline = false,
  isPendingRatingSync = false,
  isLowNetwork = false,
  videoQuality = 'auto',
  downloadQuality = '480p',
  onSaveProgress,
  onClearProgress,
  onClearReadHistory,
  onClose,
  onMinimizeToMiniPlayer,
  onSelectMovie,
  onDownload,
  onShareToChat,
  onShareToPrivateChat,
  onStartWatchParty,
  onToggleSave,
  onRateMovie,
  onSubmitReview,
  onDeleteReview,
  onRequireAuthForReview,
  onMoviePlayed,
  onShareMovie,
  onShareSuccess,
  onUpdate,
  onDelete,
}: MovieDetailModalProps) {
  const { t } = useLanguage();
  const { playTrack, pauseMusic } = useMusicPlayer();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [hoveredStar, setHoveredStar] = useState<number>(0);
  const [isSubmittingRating, setIsSubmittingRating] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);

  const [editTitle, setEditTitle] = useState('');
  const [editGenre, setEditGenre] = useState<MovieGenre>('Drama');
  const [editQuality, setEditQuality] = useState<MovieQuality>('1080p HD');
  const [editDirector, setEditDirector] = useState('');
  const [editCountry, setEditCountry] = useState('');
  const [editImdbRating, setEditImdbRating] = useState('7.8');
  const [editTrailerUrl, setEditTrailerUrl] = useState('');
  const [editSynopsis, setEditSynopsis] = useState('');
  const [resumedFromSeconds, setResumedFromSeconds] = useState(0);

  // Stage 3 states: Series episodes, Subtitle/Audio, Trailer mode, PiP, Broken link report
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [activeEpisodeId, setActiveEpisodeId] = useState<string | null>(null);
  const [autoPlayNext, setAutoPlayNext] = useState<boolean>(true);
  const [nextEpisodeCountdown, setNextEpisodeCountdown] = useState<number | null>(null);

  const isTrailerOnly = isTrailerOnlyMovie(movie);
  const [isTrailerMode, setIsTrailerMode] = useState<boolean>(initialTrailerMode || isTrailerOnly);
  const [tmdbEnrichedMovie, setTmdbEnrichedMovie] = useState<Movie | null>(null);
  const [audioLang, setAudioLang] = useState<string>('English');
  const [subtitleLang, setSubtitleLang] = useState<string>('Off');
  const [subtitleVttUrl, setSubtitleVttUrl] = useState<string>('');
  const [customSubtitle, setCustomSubtitle] = useState<{ label: string; vttUrl: string } | null>(null);
  const [isPipActive, setIsPipActive] = useState<boolean>(false);

  const [reportOpen, setReportOpen] = useState<boolean>(false);
  const [reportReason, setReportReason] = useState<string>(REPORT_REASONS[0]);
  const [reportDetails, setReportDetails] = useState<string>('');
  const [reportSubmitting, setReportSubmitting] = useState<boolean>(false);
  const [reportSent, setReportSent] = useState<boolean>(false);

  // Landscape orientation lock & suggestion state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [hasStartedPlaying, setHasStartedPlaying] = useState<boolean>(false);
  const [isPortrait, setIsPortrait] = useState<boolean>(() => isPortraitViewport());
  const [isFullscreenActive, setIsFullscreenActive] = useState<boolean>(false);
  const [showLandscapeSuggestion, setShowLandscapeSuggestion] = useState<boolean>(false);
  const [landscapeNoticeDismissed, setLandscapeNoticeDismissed] = useState<boolean>(false);
  const [readingProgress, setReadingProgress] = useState<number>(0);
  const [historyCleared, setHistoryCleared] = useState<boolean>(false);
  const [offlineBlobUrl, setOfflineBlobUrl] = useState<string | null>(null);
  const [boostSettings, setBoostSettings] = useState<AudioBoostSettings>(() =>
    loadAudioBoostSettings()
  );

  // Modern Cinema Video Player HUD state
  const [videoCurrentTime, setVideoCurrentTime] = useState<number>(0);
  const [videoDuration, setVideoDuration] = useState<number>(0);
  const [videoBufferedEnd, setVideoBufferedEnd] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [videoFitMode, setVideoFitMode] = useState<'contain' | 'cover'>('contain');
  const [brightnessPct, setBrightnessPct] = useState<number>(100);
  const [isScreenLocked, setIsScreenLocked] = useState<boolean>(false);
  const [isVideoMuted, setIsVideoMuted] = useState<boolean>(false);
  const [showHudControls, setShowHudControls] = useState<boolean>(true);
  const [seekBadge, setSeekBadge] = useState<{ dir: 'back' | 'fwd'; key: number } | null>(null);

  const modalScrollRef = useRef<HTMLDivElement | null>(null);
  const stickyHeaderRef = useRef<HTMLDivElement | null>(null);
  const detailsSectionRef = useRef<HTMLDivElement | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const subtitleUploadInputRef = useRef<HTMLInputElement | null>(null);
  const customSubtitleUrlRef = useRef<string | null>(null);
  const orientationLockedRef = useRef<boolean>(false);
  const hasRestoredInitialSeekRef = useRef(false);
  const historyClearedGuardRef = useRef(false);
  const lastSavedWallMsRef = useRef(0);
  const latestPlaybackRef = useRef<{ movieId: string; time: number; duration: number } | null>(null);
  const hudHideTimerRef = useRef<number | null>(null);
  const lastTapZoneRef = useRef<{ side: 'left' | 'right'; time: number } | null>(null);

  const episodes = movie?.episodes ?? [];
  const seasons = useMemo(
    () => Array.from(new Set(episodes.map((ep) => ep.season))).sort((a, b) => a - b),
    [episodes]
  );

  const activeEpisode: SeriesEpisode | undefined = useMemo(() => {
    if (episodes.length === 0) return undefined;
    return episodes.find((ep) => ep.id === activeEpisodeId) || episodes[0];
  }, [episodes, activeEpisodeId]);

  const nextEpisode: SeriesEpisode | undefined = useMemo(() => {
    if (!activeEpisode || episodes.length <= 1) return undefined;
    const idx = episodes.findIndex((ep) => ep.id === activeEpisode.id);
    return idx >= 0 && idx + 1 < episodes.length ? episodes[idx + 1] : undefined;
  }, [activeEpisode, episodes]);

  const getActiveMediaElement = useCallback((): HTMLMediaElement | null => {
    return audioRef.current || videoRef.current;
  }, []);

  const flushPlaybackProgress = useCallback(() => {
    if (isTrailerMode || historyClearedGuardRef.current) return;
    const mediaEl = getActiveMediaElement();
    if (mediaEl && movie && Number.isFinite(mediaEl.duration) && mediaEl.duration > 0) {
      if (!hasRestoredInitialSeekRef.current && savedProgress && savedProgress.progressSeconds > 0) {
        return;
      }
      onSaveProgress?.(movie.id, mediaEl.currentTime, mediaEl.duration);
      return;
    }
    const latest = latestPlaybackRef.current;
    if (latest && latest.duration > 0) {
      onSaveProgress?.(latest.movieId, latest.time, latest.duration);
    }
  }, [getActiveMediaElement, isTrailerMode, movie, onSaveProgress, savedProgress]);

  const handleClearReadHistory = useCallback(() => {
    if (!movie) return;
    historyClearedGuardRef.current = true;
    latestPlaybackRef.current = null;
    lastSavedWallMsRef.current = Date.now();
    hasRestoredInitialSeekRef.current = false;

    const mediaEl = getActiveMediaElement();
    if (mediaEl) {
      if (!mediaEl.paused) {
        mediaEl.pause();
      }
      try {
        mediaEl.currentTime = 0;
      } catch {
        // Ignore seek errors before metadata is ready
      }
    }

    setIsPlaying(false);
    setHasStartedPlaying(false);
    setResumedFromSeconds(0);
    setHistoryCleared(true);
    if (onClearReadHistory) {
      onClearReadHistory(movie.id);
    } else {
      onClearProgress?.(movie.id);
    }
  }, [movie, onClearReadHistory, onClearProgress]);

  const updateReadingProgress = useCallback(() => {
    const scroller = modalScrollRef.current;
    if (!scroller) {
      setReadingProgress(0);
      return;
    }
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    if (maxScroll <= 24) {
      setReadingProgress(0);
      return;
    }

    const headerHeight = stickyHeaderRef.current?.offsetHeight ?? 68;
    const detailsTop = detailsSectionRef.current?.offsetTop ?? 0;
    const readableStart = Math.max(0, detailsTop - headerHeight - 24);
    const effectiveStart = maxScroll > readableStart + 40 ? readableStart : 0;
    const scrollableReadingDistance = Math.max(1, maxScroll - effectiveStart);

    if (scroller.scrollTop <= effectiveStart + 4) {
      setReadingProgress(0);
      return;
    }

    const pct = ((scroller.scrollTop - effectiveStart) / scrollableReadingDistance) * 100;
    setReadingProgress(Math.min(100, Math.max(0, pct)));
  }, []);

  const unlockLandscapeOrientation = useCallback(() => {
    if (!orientationLockedRef.current) return;
    try {
      const orientation = window.screen?.orientation as ScreenOrientationWithLock | undefined;
      orientation?.unlock?.();
    } catch {
      // Ignore unlock failures on unsupported browsers
    } finally {
      orientationLockedRef.current = false;
    }
  }, []);

  const attemptLandscapePlayback = useCallback(async (forceFullscreen = true) => {
    const video = videoRef.current as WebKitVideoElement | null;
    const container = playerContainerRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;

    let enteredFullscreen = Boolean(document.fullscreenElement);
    let lockedLandscape = false;

    if (forceFullscreen && !enteredFullscreen) {
      try {
        if (container && typeof container.requestFullscreen === 'function') {
          await container.requestFullscreen();
          enteredFullscreen = true;
        } else if (container && typeof container.webkitRequestFullscreen === 'function') {
          await container.webkitRequestFullscreen();
          enteredFullscreen = true;
        } else if (video && typeof video.requestFullscreen === 'function') {
          await video.requestFullscreen();
          enteredFullscreen = true;
        } else if (video && typeof video.webkitRequestFullscreen === 'function') {
          await video.webkitRequestFullscreen();
          enteredFullscreen = true;
        } else if (video && typeof video.webkitEnterFullscreen === 'function') {
          video.webkitEnterFullscreen();
          enteredFullscreen = true;
        }
      } catch {
        // Fullscreen may be blocked outside certain gestures or in strict sandboxes
      }
    }

    try {
      const orientation = window.screen?.orientation as ScreenOrientationWithLock | undefined;
      if (orientation && typeof orientation.lock === 'function') {
        await orientation.lock('landscape');
        orientationLockedRef.current = true;
        lockedLandscape = true;
        setShowLandscapeSuggestion(false);
      }
    } catch {
      lockedLandscape = false;
    }

    if (!lockedLandscape && isPortraitViewport() && isMobileOrTabletViewport()) {
      setShowLandscapeSuggestion(true);
    }

    return { enteredFullscreen, lockedLandscape };
  }, []);

  const handlePrimaryPlayClick = useCallback(
    async (fromTrailerSwitch = false) => {
      pauseMusic();
      setHasStartedPlaying(true);
      setLandscapeNoticeDismissed(false);

      const mediaEl = audioRef.current || videoRef.current;
      if (mediaEl) {
        resumeAudioBoostContext(mediaEl);
      }

      if (!audioRef.current && isMobileOrTabletViewport() && isPortraitViewport()) {
        void attemptLandscapePlayback(true);
      }

      if (fromTrailerSwitch) {
        window.setTimeout(() => {
          const target = audioRef.current || videoRef.current;
          if (target) {
            resumeAudioBoostContext(target);
            void target.play().catch(() => {});
          }
        }, 80);
      } else if (mediaEl) {
        void mediaEl.play().catch(() => {});
      }
    },
    [attemptLandscapePlayback, pauseMusic]
  );

  const scheduleHudAutoHide = useCallback(() => {
    if (hudHideTimerRef.current) {
      window.clearTimeout(hudHideTimerRef.current);
      hudHideTimerRef.current = null;
    }
    setShowHudControls(true);
    hudHideTimerRef.current = window.setTimeout(() => {
      const vid = videoRef.current;
      if (vid && !vid.paused && !vid.ended) {
        setShowHudControls(false);
      }
    }, 3200);
  }, []);

  const togglePlayPauseVideo = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      pauseMusic();
      setHasStartedPlaying(true);
      resumeAudioBoostContext(vid);
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
    scheduleHudAutoHide();
  }, [pauseMusic, scheduleHudAutoHide]);

  const seekVideoBy = useCallback(
    (deltaSec: number) => {
      const vid = videoRef.current;
      if (!vid) return;
      const cap =
        Number.isFinite(vid.duration) && vid.duration > 0
          ? vid.duration
          : videoDuration > 0
          ? videoDuration
          : vid.currentTime + 30;
      const target = Math.min(cap, Math.max(0, vid.currentTime + deltaSec));
      vid.currentTime = target;
      setVideoCurrentTime(target);
      setSeekBadge({ dir: deltaSec < 0 ? 'back' : 'fwd', key: Date.now() });
      scheduleHudAutoHide();
    },
    [scheduleHudAutoHide, videoDuration]
  );

  const toggleMuteVideo = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = !vid.muted;
    setIsVideoMuted(vid.muted);
    scheduleHudAutoHide();
  }, [scheduleHudAutoHide]);

  const handleScrubVideo = useCallback(
    (nextTimeSec: number) => {
      const vid = videoRef.current;
      if (!vid || !Number.isFinite(nextTimeSec)) return;
      vid.currentTime = nextTimeSec;
      setVideoCurrentTime(nextTimeSec);
      scheduleHudAutoHide();
    },
    [scheduleHudAutoHide]
  );

  useEffect(() => {
    if (!seekBadge) return;
    const tId = window.setTimeout(() => setSeekBadge(null), 650);
    return () => window.clearTimeout(tId);
  }, [seekBadge]);

  useEffect(() => {
    const vid = videoRef.current;
    if (vid) {
      vid.playbackRate = playbackRate;
    }
  }, [playbackRate, movie?.id, activeEpisodeId, isTrailerMode]);

  useEffect(() => {
    return () => {
      if (hudHideTimerRef.current) {
        window.clearTimeout(hudHideTimerRef.current);
      }
    };
  }, []);

  const onCloseRef = useRef(onClose);
  const onSaveProgressRef = useRef(onSaveProgress);
  onCloseRef.current = onClose;
  onSaveProgressRef.current = onSaveProgress;

  const handleRequestClose = useCallback(() => {
    flushPlaybackProgress();
    unlockLandscapeOrientation();
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    onCloseRef.current();
  }, [flushPlaybackProgress, unlockLandscapeOrientation]);

  const handleRequestCloseRef = useRef(handleRequestClose);
  handleRequestCloseRef.current = handleRequestClose;

  useEffect(() => {
    setConfirmDelete(false);
    setIsDeleting(false);
    setIsEditing(false);
    setHoveredStar(0);
    setIsSubmittingRating(false);
    setLinkCopied(false);
    setQrOpen(false);
    setQrDataUrl(null);
    setQrError(null);
    setIsTrailerMode(initialTrailerMode || isTrailerOnlyMovie(movie));
    setTmdbEnrichedMovie(null);
    setNextEpisodeCountdown(null);
    setReportOpen(false);
    setReportDetails('');
    setReportSent(false);
    setIsPlaying(false);
    setHasStartedPlaying(initialTrailerMode || isTrailerOnlyMovie(movie) || initialResumeSeconds > 0);
    setShowLandscapeSuggestion(false);
    setLandscapeNoticeDismissed(false);
    setVideoCurrentTime(initialResumeSeconds > 0 ? initialResumeSeconds : 0);
    setVideoDuration(0);
    setVideoBufferedEnd(0);
    setPlaybackRate(1);
    setIsScreenLocked(false);
    setShowHudControls(true);
    setSeekBadge(null);
    hasRestoredInitialSeekRef.current = false;
    historyClearedGuardRef.current = false;
    lastSavedWallMsRef.current = 0;
    latestPlaybackRef.current = null;
    setResumedFromSeconds(
      initialResumeSeconds > 0 ? initialResumeSeconds : (savedProgress?.progressSeconds ?? 0)
    );
    setReadingProgress(0);
    setHistoryCleared(false);
    if (customSubtitleUrlRef.current) {
      URL.revokeObjectURL(customSubtitleUrlRef.current);
      customSubtitleUrlRef.current = null;
    }
    setCustomSubtitle(null);
    if (modalScrollRef.current) {
      modalScrollRef.current.scrollTop = 0;
    }

    if (movie) {
      setEditTitle(movie.title);
      setEditGenre(movie.genre);
      setEditQuality(movie.quality);
      setEditDirector(movie.director);
      setEditCountry(movie.country || '');
      setEditImdbRating((movie.imdbRating ?? 7.8).toFixed(1));
      setEditTrailerUrl(movie.trailerUrl || '');
      setEditSynopsis(movie.synopsis);
      setAudioLang(movie.audioLanguages?.[0] || 'English');
      setSubtitleLang('Off');
      if (movie.episodes && movie.episodes.length > 0) {
        setSelectedSeason(movie.episodes[0].season);
        setActiveEpisodeId(movie.episodes[0].id);
      } else {
        setSelectedSeason(1);
        setActiveEpisodeId(null);
      }
    }
  }, [movie?.id, initialTrailerMode, initialResumeSeconds]);

  useEffect(() => {
    if (!movie) return;
    const rafId = window.requestAnimationFrame(() => updateReadingProgress());
    window.addEventListener('resize', updateReadingProgress);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateReadingProgress);
    };
  }, [movie?.id, reviews.length, episodes.length, isEditing, reportOpen, qrOpen, updateReadingProgress]);

  // Track viewport orientation & fullscreen transitions; auto-unlock when leaving fullscreen
  useEffect(() => {
    if (!movie) return;

    const updateOrientation = () => {
      const portraitNow = isPortraitViewport();
      setIsPortrait(portraitNow);
      if (!portraitNow) {
        setShowLandscapeSuggestion(false);
      }
    };

    const handleFullscreenChange = () => {
      const active = Boolean(
        document.fullscreenElement ||
          (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
      );
      setIsFullscreenActive(active);
      if (!active) {
        unlockLandscapeOrientation();
      }
    };

    updateOrientation();
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      unlockLandscapeOrientation();
    };
  }, [movie?.id, unlockLandscapeOrientation]);

  useEffect(() => {
    const onPauseAll = () => {
      videoRef.current?.pause();
      audioRef.current?.pause();
      setIsPlaying(false);
      pauseMusic();
    };
    window.addEventListener('temple:pause-all-media', onPauseAll);
    return () => window.removeEventListener('temple:pause-all-media', onPauseAll);
  }, [pauseMusic]);

  // Clean up uploaded custom subtitle URL on unmount
  useEffect(() => {
    return () => {
      if (customSubtitleUrlRef.current) {
        URL.revokeObjectURL(customSubtitleUrlRef.current);
        customSubtitleUrlRef.current = null;
      }
    };
  }, []);

  // Generate and clean up WebVTT subtitle track URL when subtitle language or active episode changes
  useEffect(() => {
    if (!movie || subtitleLang === 'Off') {
      setSubtitleVttUrl('');
      return;
    }
    if (subtitleLang === '__custom__' && customSubtitle) {
      setSubtitleVttUrl(customSubtitle.vttUrl);
      return;
    }
    const url = generateSubtitleVttUrl(movie, subtitleLang, activeEpisode);
    setSubtitleVttUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [movie, subtitleLang, activeEpisode, customSubtitle]);

  // Keep native HTML5 TextTrack visibility synced
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !video.textTracks || video.textTracks.length === 0) return;
    for (let i = 0; i < video.textTracks.length; i += 1) {
      video.textTracks[i].mode = subtitleLang === 'Off' ? 'disabled' : 'showing';
    }
  }, [subtitleLang, subtitleVttUrl]);

  // Sync Picture-in-Picture active state with native video element events
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnterPip = () => setIsPipActive(true);
    const onLeavePip = () => setIsPipActive(false);
    video.addEventListener('enterpictureinpicture', onEnterPip);
    video.addEventListener('leavepictureinpicture', onLeavePip);
    return () => {
      video.removeEventListener('enterpictureinpicture', onEnterPip);
      video.removeEventListener('leavepictureinpicture', onLeavePip);
    };
  }, [movie?.id, isTrailerMode, activeEpisode?.id]);

  // Next Episode Auto-Play countdown ticker
  useEffect(() => {
    if (nextEpisodeCountdown === null || !nextEpisode) return;
    if (nextEpisodeCountdown <= 0) {
      setSelectedSeason(nextEpisode.season);
      setActiveEpisodeId(nextEpisode.id);
      setNextEpisodeCountdown(null);
      window.setTimeout(() => {
        void videoRef.current?.play().catch(() => {});
      }, 120);
      return;
    }
    const timer = window.setTimeout(() => {
      setNextEpisodeCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [nextEpisodeCountdown, nextEpisode]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    if (!movie || isTrailerMode || activeEpisode) {
      setOfflineBlobUrl(null);
      return;
    }

    void resolveOfflineMovieUrl(movie.id).then((url) => {
      if (!active) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      createdUrl = url;
      setOfflineBlobUrl(url);
    });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [movie?.id, isTrailerMode, activeEpisode?.id]);

  useEffect(() => {
    return subscribeAudioBoostSettings((next) => {
      setBoostSettings(next);
    });
  }, []);

  const movieDeepLinkUrl = useMemo(
    () => (movie ? buildPublicShareUrl({ movie: movie.id }) : ''),
    [movie?.id]
  );

  const smsShareMessage = useMemo(() => {
    if (!movie || !movieDeepLinkUrl) return '';
    return `Watch "${movie.title}" (${movie.year}) on Temple Cinema! Stream or download here: ${movieDeepLinkUrl}`;
  }, [movie?.id, movie?.title, movie?.year, movieDeepLinkUrl]);

  const smsShareHref = useMemo(() => {
    if (!smsShareMessage) return '#';
    const isAppleMobile =
      typeof navigator !== 'undefined' &&
      (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
    const separator = isAppleMobile ? '&' : '?';
    return `sms:${separator}body=${encodeURIComponent(smsShareMessage)}`;
  }, [smsShareMessage]);

  useEffect(() => {
    let active = true;
    if (!qrOpen || !movieDeepLinkUrl) {
      return;
    }
    setQrError(null);
    void QRCode.toDataURL(movieDeepLinkUrl, {
      width: 512,
      margin: 3,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#09090B',
        light: '#FFFFFF',
      },
    })
      .then((dataUrl) => {
        if (!active) return;
        setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!active) return;
        setQrError('Unable to generate QR code for this movie link.');
      });
    return () => {
      active = false;
    };
  }, [qrOpen, movieDeepLinkUrl]);

  const isOfflineLocalBlob = Boolean(movie && !activeEpisode && offlineBlobUrl);
  const rawBaseVideoUrl = movie
    ? isOfflineLocalBlob
      ? offlineBlobUrl || movie.videoUrl
      : activeEpisode?.videoUrl || movie.videoUrl
    : '';
  const isAudioTrack = Boolean(
    movie &&
      !activeEpisode &&
      !isTrailerMode &&
      isAudioMediaFile(
        movie.mimeType,
        movie.fileName,
        isOfflineLocalBlob || !movie.videoUrl ? undefined : movie.videoUrl
      )
  );
  const baseVideoUrl = !movie
    ? ''
    : isOfflineLocalBlob
      ? rawBaseVideoUrl
      : getOptimizedVideoUrl(rawBaseVideoUrl, videoQuality, isLowNetwork);
  const activeTmdbEnriched =
    movie && tmdbEnrichedMovie && tmdbEnrichedMovie.id === movie.id ? tmdbEnrichedMovie : null;
  const resolvedTrailerUrl = activeTmdbEnriched?.trailerUrl || movie?.trailerUrl;
  const resolvedDirector = activeTmdbEnriched?.director || movie?.director || '';
  const resolvedDuration = activeTmdbEnriched?.duration || movie?.duration || '';

  useEffect(() => {
    if (!movie || movie.sourceType !== 'tmdb' || movie.trailerUrl) return;
    const controller = new AbortController();
    void fetchTmdbMovieDetails(
      movie.id,
      controller.signal,
      movie.id.startsWith('tmdb-kdrama-') ? 'tv' : 'movie'
    )
      .then((details) => {
        if (details && !controller.signal.aborted) {
          setTmdbEnrichedMovie(details);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [movie?.id, movie?.sourceType, movie?.trailerUrl, movie?.externalId]);

  const youtubeEmbedUrl = movie ? getYouTubeEmbedUrl(resolvedTrailerUrl) : null;
  const youtubeAutoplayEmbedUrl = movie
    ? getYouTubeEmbedUrl(resolvedTrailerUrl, { autoplay: true })
    : null;
  const effectiveVideoUrl = !movie
    ? ''
    : isTrailerMode && !youtubeEmbedUrl
      ? resolvedTrailerUrl || baseVideoUrl
      : baseVideoUrl;

  const [corsBlockedUrl, setCorsBlockedUrl] = useState<string | null>(null);
  const [hlsFailedUrl, setHlsFailedUrl] = useState<string | null>(null);
  const allowCorsBoost = Boolean(
    effectiveVideoUrl &&
      corsBlockedUrl !== effectiveVideoUrl &&
      isCorsSafeMediaUrl(effectiveVideoUrl)
  );
  const adaptiveHlsUrl =
    !isOfflineLocalBlob && !isTrailerMode && !isAudioTrack && videoQuality === 'auto'
      ? getAdaptiveMovieHlsUrl(rawBaseVideoUrl)
      : null;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !adaptiveHlsUrl || !effectiveVideoUrl || hlsFailedUrl === adaptiveHlsUrl) {
      return;
    }
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    void attachAdaptiveHlsIfAvailable({
      video,
      hlsUrl: adaptiveHlsUrl,
      fallbackMp4Url: effectiveVideoUrl,
      onFallbackToMp4: () => {
        if (!cancelled) {
          setHlsFailedUrl(adaptiveHlsUrl);
        }
      },
    }).then((attachment) => {
      if (cancelled) {
        attachment.destroy();
      } else {
        cleanup = attachment.destroy;
      }
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [adaptiveHlsUrl, effectiveVideoUrl, hlsFailedUrl]);

  useEffect(() => {
    if (!movie) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleRequestCloseRef.current();
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (isTrailerMode || isAudioTrack || isScreenLocked || !videoRef.current) return;
      const lower = e.key.toLowerCase();
      if (e.key === ' ' || lower === 'k') {
        e.preventDefault();
        togglePlayPauseVideo();
      } else if (e.key === 'ArrowLeft' || lower === 'j') {
        e.preventDefault();
        seekVideoBy(-10);
      } else if (e.key === 'ArrowRight' || lower === 'l') {
        e.preventDefault();
        seekVideoBy(10);
      } else if (lower === 'm') {
        e.preventDefault();
        toggleMuteVideo();
      } else if (lower === 'f') {
        e.preventDefault();
        if (document.fullscreenElement) {
          unlockLandscapeOrientation();
          void document.exitFullscreen().catch(() => {});
        } else {
          void attemptLandscapePlayback(true);
        }
      }
    };
    const handleBeforeUnload = () => {
      flushPlaybackProgress();
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      const latest = latestPlaybackRef.current;
      if (latest && latest.duration > 0) {
        onSaveProgressRef.current?.(latest.movieId, latest.time, latest.duration);
      }
    };
  }, [
    movie?.id,
    isTrailerMode,
    isAudioTrack,
    isScreenLocked,
    flushPlaybackProgress,
    togglePlayPauseVideo,
    seekVideoBy,
    toggleMuteVideo,
    unlockLandscapeOrientation,
    attemptLandscapePlayback,
  ]);

  useEffect(() => {
    if (!movie || (isTrailerMode && Boolean(youtubeEmbedUrl))) return;
    const mediaEl = isAudioTrack ? audioRef.current : videoRef.current;
    if (!mediaEl) return;

    if (allowCorsBoost) {
      attachMediaBoostGraph(mediaEl, boostSettings);
    } else {
      applyAudioBoostToElement(mediaEl, boostSettings);
    }
  }, [movie?.id, effectiveVideoUrl, isAudioTrack, isTrailerMode, youtubeEmbedUrl, boostSettings, allowCorsBoost]);

  const handleVolumeBoostChange = useCallback(
    (volumePct: number) => {
      const next: AudioBoostSettings = {
        volumePct: Math.min(200, Math.max(0, Math.round(volumePct))),
        beatMode: boostSettings.beatMode,
      };
      setBoostSettings(next);
      saveAudioBoostSettings(next);
      const mediaEl = getActiveMediaElement();
      if (mediaEl) {
        if (allowCorsBoost) {
          attachMediaBoostGraph(mediaEl, next);
          resumeAudioBoostContext(mediaEl);
        } else {
          applyAudioBoostToElement(mediaEl, next);
        }
      }
    },
    [allowCorsBoost, boostSettings.beatMode, getActiveMediaElement]
  );

  const handleBeatModeChange = useCallback(
    (beatMode: BeatMode) => {
      const next: AudioBoostSettings = {
        volumePct: boostSettings.volumePct,
        beatMode,
      };
      setBoostSettings(next);
      saveAudioBoostSettings(next);
      const mediaEl = getActiveMediaElement();
      if (mediaEl) {
        if (allowCorsBoost) {
          attachMediaBoostGraph(mediaEl, next);
          resumeAudioBoostContext(mediaEl);
        } else {
          applyAudioBoostToElement(mediaEl, next);
        }
      }
    },
    [allowCorsBoost, boostSettings.volumePct, getActiveMediaElement]
  );

  if (!movie) return null;

  const corsAnonymousActive =
    allowCorsBoost && needsAnonymousCorsAttribute(effectiveVideoUrl);
  const activeBoostElement = isAudioTrack ? audioRef.current : videoRef.current;
  const templeMusicTrackObj = isAudioTrack ? moviesToTempleMusicTracks([movie])[0] : undefined;
  const audioOptions = movie.audioLanguages?.length ? movie.audioLanguages : ['English', 'French', 'Spanish'];
  const subtitleOptions = movie.subtitleLanguages?.length
    ? movie.subtitleLanguages
    : ['English', 'French', 'Spanish', 'Pidgin'];

  const handleSelectEpisode = (ep: SeriesEpisode) => {
    setNextEpisodeCountdown(null);
    setIsTrailerMode(false);
    setHasStartedPlaying(true);
    setSelectedSeason(ep.season);
    setActiveEpisodeId(ep.id);
    window.setTimeout(() => {
      void videoRef.current?.play().catch(() => {});
      if (isMobileOrTabletViewport() && isPortraitViewport()) {
        void attemptLandscapePlayback(true);
      }
    }, 80);
  };

  const handleTogglePip = async () => {
    const video = videoRef.current as
      | (HTMLVideoElement & { webkitSetPresentationMode?: (mode: string) => void; webkitPresentationMode?: string })
      | null;
    if (!video) return;

    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setIsPipActive(false);
        return;
      }
      if (document.pictureInPictureEnabled && typeof video.requestPictureInPicture === 'function') {
        await video.requestPictureInPicture();
        setIsPipActive(true);
        return;
      }
      if (typeof video.webkitSetPresentationMode === 'function') {
        const nextMode =
          video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
        video.webkitSetPresentationMode(nextMode);
        setIsPipActive(nextMode === 'picture-in-picture');
        return;
      }
      onShareSuccess?.('Picture-in-Picture is not supported on this browser.');
    } catch {
      onShareSuccess?.('Start playing the video first to enter Picture-in-Picture mode.');
    }
  };

  const handleMinimizeToMini = () => {
    if (!onMinimizeToMiniPlayer) return;
    const video = videoRef.current;
    const currentSec = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
    if (video && !video.paused) {
      video.pause();
    }
    unlockLandscapeOrientation();
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    flushPlaybackProgress();
    onMinimizeToMiniPlayer(movie, currentSec, isTrailerMode);
  };

  const handleSubtitleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const rawText = await file.text();
      const cleaned = rawText.replace(/^\uFEFF/, '').replace(/\r+/g, '').trim();
      if (!cleaned) {
        onShareSuccess?.('Selected subtitle file is empty.');
        return;
      }
      const isVtt = /^WEBVTT/i.test(cleaned) || file.name.toLowerCase().endsWith('.vtt');
      const vttContent = isVtt
        ? /^WEBVTT/i.test(cleaned)
          ? cleaned
          : `WEBVTT\n\n${cleaned}`
        : `WEBVTT\n\n${cleaned.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
      const blob = new Blob([vttContent], { type: 'text/vtt;charset=utf-8' });
      const nextUrl = URL.createObjectURL(blob);
      if (customSubtitleUrlRef.current) {
        URL.revokeObjectURL(customSubtitleUrlRef.current);
      }
      customSubtitleUrlRef.current = nextUrl;
      const shortName = file.name.replace(/\.(srt|vtt)$/i, '').slice(0, 22) || 'Custom';
      setCustomSubtitle({ label: shortName, vttUrl: nextUrl });
      setSubtitleLang('__custom__');
      onShareSuccess?.(`Loaded subtitle file: ${file.name}`);
    } catch {
      onShareSuccess?.('Unable to read that .srt or .vtt subtitle file.');
    }
  };

  const handleSubmitBrokenLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setReportSubmitting(true);
    try {
      const res = await fetch(resolveApiUrl('/api/reports'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: movie.id,
          movieTitle: movie.title,
          reason: reportReason,
          details: reportDetails.trim() || undefined,
          reportedBy: currentAuthorName,
        }),
      });
      if (res.ok) {
        setReportSent(true);
        setReportOpen(false);
        setReportDetails('');
        onShareSuccess?.(`Thanks — reported broken link for "${movie.title}".`);
      } else {
        onShareSuccess?.('Unable to send report right now.');
      }
    } catch {
      onShareSuccess?.('Network error while reporting broken link.');
    } finally {
      setReportSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    setIsDeleting(true);
    await onDelete(movie.id);
    setIsDeleting(false);
    onClose();
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTitle.trim()) return;
    setIsSavingEdit(true);
    const parsedImdb = Number(editImdbRating);
    await onUpdate(movie.id, {
      title: editTitle.trim(),
      genre: editGenre,
      quality: editQuality,
      director: editDirector.trim() || movie.director,
      country: editCountry.trim() || undefined,
      imdbRating: Number.isFinite(parsedImdb)
        ? Math.round(Math.min(10, Math.max(1, parsedImdb)) * 10) / 10
        : movie.imdbRating,
      trailerUrl: editTrailerUrl.trim() || undefined,
      synopsis: editSynopsis.trim() || movie.synopsis,
    });
    setIsSavingEdit(false);
    setIsEditing(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#09090B]/95 md:bg-[#09090B]/90 md:backdrop-blur-sm p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-modal-title"
    >
      <div
        ref={modalScrollRef}
        onScroll={updateReadingProgress}
        className="w-full max-w-4xl rounded-xl border border-[#27272A] bg-[#111114] shadow-2xl overflow-hidden my-auto max-h-[95vh] overflow-y-auto"
      >
        {/* Header */}
        <div
          ref={stickyHeaderRef}
          className="flex items-center justify-between border-b border-[#27272A] px-4 sm:px-6 py-3.5 sm:py-4 sticky top-0 z-20 bg-[#111114] md:bg-[#111114]/95 md:backdrop-blur-md"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2
                id="detail-modal-title"
                className="font-display text-lg sm:text-xl font-bold text-[#FAFAFA] truncate"
              >
                {movie.title}
              </h2>
              {isTrailerMode && (
                <span className="rounded bg-[#E6A93C] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#0A0A0C] shrink-0">
                  Trailer
                </span>
              )}
              {!isTrailerMode && activeEpisode && (
                <span className="rounded border border-[#E6A93C]/50 bg-[#E6A93C]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#E6A93C] shrink-0">
                  S{activeEpisode.season} E{activeEpisode.episode}
                </span>
              )}
              {!isTrailerMode && !activeEpisode && offlineBlobUrl && (
                <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300 shrink-0">
                  Offline Ready
                </span>
              )}
            </div>
            <p className="text-xs text-[#A1A1AA] font-mono tabular-nums mt-0.5 truncate">
              {movie.genre}
              {movie.country ? ` · ${movie.country}` : ''} · {movie.year} ·{' '}
              {activeEpisode?.duration || movie.duration} · {movie.quality} · IMDb{' '}
              {(movie.imdbRating ?? 7.8).toFixed(1)} · Stream:{' '}
              {videoQuality === 'auto' ? t('settingsAutoOption') : videoQuality}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {readingProgress >= 1 && (
              <span
                aria-hidden="true"
                className="hidden sm:inline-flex items-center font-mono text-[10px] tabular-nums text-[#E6A93C]"
              >
                {Math.round(readingProgress)}%
              </span>
            )}
            <button
              type="button"
              onClick={handleRequestClose}
              aria-label="Close movie preview"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer shrink-0"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Reading Progress Bar */}
          <div
            role="progressbar"
            aria-label="Reading progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(readingProgress)}
            className={`pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-[#27272A]/70 transition-opacity duration-200 ${
              readingProgress > 0 ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div
              className="h-full bg-gradient-to-r from-[#E6A93C] via-[#F5C563] to-[#E6A93C] transition-[width] duration-150 ease-out"
              style={{ width: `${readingProgress}%` }}
            />
          </div>
        </div>

        {/* Video Stream Player (or YouTube Embed Player in Trailer Mode) */}
        <div ref={playerContainerRef} className="relative bg-[#09090B] border-b border-[#27272A]">
          <div className="relative">
            {isTrailerMode && youtubeEmbedUrl ? (
              <iframe
                key={`yt-top-${youtubeEmbedUrl}`}
                src={youtubeAutoplayEmbedUrl || youtubeEmbedUrl}
                title={`${movie.title} Official Trailer`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
                className="w-full aspect-video max-h-[420px] border-0 bg-black"
              />
            ) : isTrailerOnly && !effectiveVideoUrl ? (
              <div className="relative aspect-video max-h-[420px] w-full overflow-hidden bg-[#09090B]">
                <img
                  src={getOptimizedPosterUrl(movie.backdropUrl || movie.posterUrl, 1280, isLowNetwork)}
                  alt={`${movie.title} backdrop`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover opacity-45"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/60 to-black/30" />
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                  <Film className="h-10 w-10 text-[#E6A93C] mb-3" aria-hidden="true" />
                  <p className="font-display text-base sm:text-lg font-bold text-[#FAFAFA] mb-1">
                    {movie.title}
                  </p>
                  <p className="text-xs text-[#A1A1AA] max-w-md mb-4">
                    TMDB discovery title — full downloadable MP4 has not been uploaded to Temple Vault yet.
                  </p>
                  <a
                    href={`https://www.youtube.com/results?search_query=${encodeURIComponent(`${movie.title} ${movie.year} official trailer`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#E6A93C] px-5 py-2.5 text-xs font-bold text-[#09090B] hover:bg-[#F5C563]"
                  >
                    <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                    <span>Find Official Trailer on YouTube</span>
                  </a>
                </div>
              </div>
            ) : isAudioTrack ? (
              <div className="relative overflow-hidden bg-gradient-to-br from-[#18140C] via-[#101014] to-[#09090B] px-5 py-7 sm:px-8 sm:py-9">
                <div className="mx-auto flex max-w-2xl flex-col sm:flex-row items-center gap-5">
                  <div
                    className={`relative h-32 w-32 sm:h-36 sm:w-36 shrink-0 rounded-2xl border overflow-hidden shadow-xl transition-all duration-300 ${
                      isPlaying && boostSettings.beatMode !== 'off'
                        ? 'border-[#E6A93C] shadow-[0_0_28px_rgba(229,169,59,0.28)]'
                        : 'border-[#27272A]'
                    }`}
                  >
                    <img
                      src={getOptimizedPosterUrl(movie.backdropUrl || movie.posterUrl, 480, isLowNetwork) || '/app-icon.jpg'}
                      alt={`${movie.title} cover art`}
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between rounded-md bg-black/75 px-2 py-1">
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#E6A93C]">
                        <Music2 className="h-3 w-3" aria-hidden="true" />
                        <span>TEMPLE MUSIC</span>
                      </span>
                      <BeatVisualizerBars
                        mediaElement={audioRef.current}
                        isPlaying={isPlaying}
                        beatMode={boostSettings.beatMode}
                        barCount={5}
                        heightClass="h-3"
                      />
                    </div>
                  </div>

                  <div className="flex-1 min-w-0 w-full space-y-3 text-center sm:text-left">
                    <div>
                      <p className="font-mono text-[11px] uppercase tracking-wider text-[#E6A93C]">
                        {movie.musicGenre || movie.genre || 'Temple Music'} · Full Song
                      </p>
                      <h3 className="font-display text-xl sm:text-2xl font-bold text-[#FAFAFA] truncate">
                        {movie.title}
                      </h3>
                      <p className="text-sm text-[#A1A1AA] truncate">
                        {movie.artist || movie.director || movie.uploader}
                      </p>
                    </div>

                    <audio
                      ref={audioRef}
                      key={`${effectiveVideoUrl}-audio-${corsAnonymousActive ? 'cors' : 'plain'}`}
                      src={effectiveVideoUrl}
                      crossOrigin={corsAnonymousActive ? 'anonymous' : undefined}
                      controls
                      preload={isLowNetwork ? 'none' : 'metadata'}
                      onLoadedMetadata={() => {
                        const el = audioRef.current;
                        if (!el) return;
                        if (allowCorsBoost) {
                          attachMediaBoostGraph(el, boostSettings);
                        } else {
                          applyAudioBoostToElement(el, boostSettings);
                        }
                        if (
                          !hasRestoredInitialSeekRef.current &&
                          savedProgress &&
                          savedProgress.progressSeconds > 0
                        ) {
                          const safeDuration =
                            Number.isFinite(el.duration) && el.duration > 0
                              ? el.duration
                              : savedProgress.durationSeconds;
                          const target = Math.min(
                            savedProgress.progressSeconds,
                            Math.max(0, safeDuration - 0.5)
                          );
                          if (target > 0) {
                            el.currentTime = target;
                            setResumedFromSeconds(target);
                          }
                        }
                        hasRestoredInitialSeekRef.current = true;
                      }}
                      onPlay={() => {
                        pauseMusic();
                        const el = audioRef.current;
                        if (el) {
                          if (allowCorsBoost) {
                            attachMediaBoostGraph(el, boostSettings);
                            resumeAudioBoostContext(el);
                          } else {
                            applyAudioBoostToElement(el, boostSettings);
                          }
                        }
                        historyClearedGuardRef.current = false;
                        setHistoryCleared(false);
                        setIsPlaying(true);
                        setHasStartedPlaying(true);
                        onMoviePlayed?.(movie.id);
                      }}
                      onError={() => {
                        if (corsAnonymousActive && effectiveVideoUrl) {
                          markUrlCorsBlocked(effectiveVideoUrl);
                          setCorsBlockedUrl(effectiveVideoUrl);
                        }
                      }}
                      onTimeUpdate={() => {
                        const el = audioRef.current;
                        if (historyClearedGuardRef.current || !el || !Number.isFinite(el.duration) || el.duration <= 0) {
                          return;
                        }
                        latestPlaybackRef.current = {
                          movieId: movie.id,
                          time: el.currentTime,
                          duration: el.duration,
                        };
                        const now = Date.now();
                        if (now - lastSavedWallMsRef.current >= 2000) {
                          lastSavedWallMsRef.current = now;
                          onSaveProgress?.(movie.id, el.currentTime, el.duration);
                        }
                      }}
                      onPause={() => {
                        setIsPlaying(false);
                        const el = audioRef.current;
                        if (historyClearedGuardRef.current || !el || !Number.isFinite(el.duration) || el.duration <= 0) {
                          return;
                        }
                        latestPlaybackRef.current = {
                          movieId: movie.id,
                          time: el.currentTime,
                          duration: el.duration,
                        };
                        lastSavedWallMsRef.current = Date.now();
                        onSaveProgress?.(movie.id, el.currentTime, el.duration);
                      }}
                      onEnded={() => {
                        setIsPlaying(false);
                        latestPlaybackRef.current = null;
                        setResumedFromSeconds(0);
                        onClearProgress?.(movie.id);
                      }}
                      className="w-full"
                    />

                    {templeMusicTrackObj && (
                      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            audioRef.current?.pause();
                            void playTrack(templeMusicTrackObj, [templeMusicTrackObj]);
                          }}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[#E6A93C]/50 bg-[#E6A93C]/15 px-3 py-1.5 text-xs font-semibold text-[#E6A93C] hover:bg-[#E6A93C]/25 cursor-pointer"
                        >
                          <Music2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Open in Mini Player</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
            <div
              onMouseMove={scheduleHudAutoHide}
              onTouchStart={scheduleHudAutoHide}
              className="group/cinema relative bg-black select-none"
            >
              <video
                ref={videoRef}
                key={`${effectiveVideoUrl}-${isTrailerMode ? 'trailer' : 'full'}-${corsAnonymousActive ? 'cors' : 'plain'}`}
                src={effectiveVideoUrl}
                crossOrigin={corsAnonymousActive ? 'anonymous' : undefined}
                poster={getOptimizedPosterUrl(movie.backdropUrl || movie.posterUrl, 720, isLowNetwork)}
                playsInline
                autoPlay={isTrailerMode}
                loop={isTrailerMode}
                preload={isLowNetwork || videoQuality === '360p' ? 'none' : 'metadata'}
                style={{ filter: `brightness(${brightnessPct}%)` }}
                onLoadedMetadata={() => {
                  const video = videoRef.current;
                  if (!video) return;
                  if (Number.isFinite(video.duration) && video.duration > 0) {
                    setVideoDuration(video.duration);
                  }
                  video.playbackRate = playbackRate;
                  setIsVideoMuted(video.muted);
                  if (allowCorsBoost) {
                    attachMediaBoostGraph(video, boostSettings);
                  } else {
                    applyAudioBoostToElement(video, boostSettings);
                  }
                  if (!hasRestoredInitialSeekRef.current) {
                    const explicitResume = initialResumeSeconds > 0 ? initialResumeSeconds : 0;
                    const savedResume =
                      !isTrailerMode &&
                      !activeEpisode &&
                      savedProgress &&
                      savedProgress.progressSeconds > 0
                        ? savedProgress.progressSeconds
                        : 0;
                    const desiredResume = explicitResume > 0 ? explicitResume : savedResume;
                    if (desiredResume > 0) {
                      const safeDuration =
                        Number.isFinite(video.duration) && video.duration > 0
                          ? video.duration
                          : (savedProgress?.durationSeconds ?? desiredResume + 1);
                      const target = Math.min(desiredResume, Math.max(0, safeDuration - 0.5));
                      if (target > 0) {
                        video.currentTime = target;
                        setVideoCurrentTime(target);
                        setResumedFromSeconds(target);
                      }
                    }
                    if (explicitResume > 0) {
                      void video.play().catch(() => {});
                    }
                  }
                  hasRestoredInitialSeekRef.current = true;
                }}
                onProgress={() => {
                  const video = videoRef.current;
                  if (!video || video.buffered.length === 0) return;
                  try {
                    const end = video.buffered.end(video.buffered.length - 1);
                    if (Number.isFinite(end)) setVideoBufferedEnd(end);
                  } catch {
                    // Ignore out-of-range buffer query
                  }
                }}
                onPlay={() => {
                  pauseMusic();
                  const video = videoRef.current;
                  if (video) {
                    video.playbackRate = playbackRate;
                    if (allowCorsBoost) {
                      attachMediaBoostGraph(video, boostSettings);
                      resumeAudioBoostContext(video);
                    } else {
                      applyAudioBoostToElement(video, boostSettings);
                    }
                  }
                  historyClearedGuardRef.current = false;
                  setHistoryCleared(false);
                  setIsPlaying(true);
                  setHasStartedPlaying(true);
                  scheduleHudAutoHide();
                  onMoviePlayed?.(movie.id);
                  if (isMobileOrTabletViewport() && isPortraitViewport() && !orientationLockedRef.current) {
                    void attemptLandscapePlayback(false);
                  }
                }}
                onTimeUpdate={() => {
                  const video = videoRef.current;
                  if (!video) return;
                  setVideoCurrentTime(video.currentTime);
                  if (Number.isFinite(video.duration) && video.duration > 0) {
                    setVideoDuration(video.duration);
                  }
                  if (video.buffered.length > 0) {
                    try {
                      const end = video.buffered.end(video.buffered.length - 1);
                      if (Number.isFinite(end)) setVideoBufferedEnd(end);
                    } catch {
                      // Ignore
                    }
                  }
                  if (isTrailerMode || historyClearedGuardRef.current || !Number.isFinite(video.duration) || video.duration <= 0) {
                    return;
                  }
                  if (!hasRestoredInitialSeekRef.current && savedProgress && savedProgress.progressSeconds > 0) {
                    return;
                  }
                  latestPlaybackRef.current = {
                    movieId: movie.id,
                    time: video.currentTime,
                    duration: video.duration,
                  };
                  const now = Date.now();
                  if (now - lastSavedWallMsRef.current >= 2000) {
                    lastSavedWallMsRef.current = now;
                    onSaveProgress?.(movie.id, video.currentTime, video.duration);
                  }
                }}
                onPause={() => {
                  setIsPlaying(false);
                  setShowHudControls(true);
                  const video = videoRef.current;
                  if (isTrailerMode || historyClearedGuardRef.current || !video || !Number.isFinite(video.duration) || video.duration <= 0) {
                    return;
                  }
                  if (!hasRestoredInitialSeekRef.current && savedProgress && savedProgress.progressSeconds > 0) {
                    return;
                  }
                  latestPlaybackRef.current = {
                    movieId: movie.id,
                    time: video.currentTime,
                    duration: video.duration,
                  };
                  lastSavedWallMsRef.current = Date.now();
                  onSaveProgress?.(movie.id, video.currentTime, video.duration);
                }}
                onSeeked={() => {
                  const video = videoRef.current;
                  if (!video) return;
                  setVideoCurrentTime(video.currentTime);
                  if (isTrailerMode || historyClearedGuardRef.current || !Number.isFinite(video.duration) || video.duration <= 0) {
                    return;
                  }
                  if (!hasRestoredInitialSeekRef.current && savedProgress && savedProgress.progressSeconds > 0) {
                    return;
                  }
                  latestPlaybackRef.current = {
                    movieId: movie.id,
                    time: video.currentTime,
                    duration: video.duration,
                  };
                  lastSavedWallMsRef.current = Date.now();
                  onSaveProgress?.(movie.id, video.currentTime, video.duration);
                }}
                onError={() => {
                  if (corsAnonymousActive && effectiveVideoUrl) {
                    markUrlCorsBlocked(effectiveVideoUrl);
                    setCorsBlockedUrl(effectiveVideoUrl);
                  }
                }}
                onEnded={() => {
                  setIsPlaying(false);
                  setShowHudControls(true);
                  if (isTrailerMode) return;
                  latestPlaybackRef.current = null;
                  setResumedFromSeconds(0);
                  onClearProgress?.(movie.id);
                  if (autoPlayNext && nextEpisode) {
                    setNextEpisodeCountdown(5);
                  }
                }}
                className={`w-full bg-black ${
                  isFullscreenActive
                    ? 'h-full max-h-screen'
                    : 'aspect-video max-h-[460px]'
                } ${videoFitMode === 'cover' ? 'object-cover' : 'object-contain'}`}
              >
                {subtitleLang !== 'Off' && subtitleVttUrl && (
                  <track
                    kind="subtitles"
                    label={
                      subtitleLang === '__custom__' && customSubtitle
                        ? customSubtitle.label
                        : subtitleLang
                    }
                    srcLang={subtitleLang === '__custom__' ? 'en' : subtitleLang.slice(0, 2).toLowerCase()}
                    src={subtitleVttUrl}
                    default
                  />
                )}
              </video>

              {/* Double-tap seek & tap HUD gesture layer */}
              {(hasStartedPlaying || isPlaying || isTrailerMode) && !isScreenLocked && (
                <div className="absolute inset-0 grid grid-cols-3 z-10">
                  <button
                    type="button"
                    aria-label="Double tap to rewind 10 seconds"
                    onClick={() => {
                      const now = Date.now();
                      if (
                        lastTapZoneRef.current &&
                        lastTapZoneRef.current.side === 'left' &&
                        now - lastTapZoneRef.current.time < 320
                      ) {
                        seekVideoBy(-10);
                        lastTapZoneRef.current = null;
                      } else {
                        lastTapZoneRef.current = { side: 'left', time: now };
                        scheduleHudAutoHide();
                      }
                    }}
                    className="h-full w-full cursor-pointer focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={isPlaying ? 'Pause video' : 'Play video'}
                    onClick={togglePlayPauseVideo}
                    className="h-full w-full cursor-pointer focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label="Double tap to forward 10 seconds"
                    onClick={() => {
                      const now = Date.now();
                      if (
                        lastTapZoneRef.current &&
                        lastTapZoneRef.current.side === 'right' &&
                        now - lastTapZoneRef.current.time < 320
                      ) {
                        seekVideoBy(10);
                        lastTapZoneRef.current = null;
                      } else {
                        lastTapZoneRef.current = { side: 'right', time: now };
                        scheduleHudAutoHide();
                      }
                    }}
                    className="h-full w-full cursor-pointer focus:outline-none"
                  />
                </div>
              )}

              {/* Seek Flash Feedback (-10s / +10s) */}
              {seekBadge && (
                <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                  <div className="inline-flex items-center gap-2 rounded-full border border-[#E6A93C]/60 bg-black/80 px-4 py-2 font-mono text-sm font-bold text-[#F5C563] shadow-xl">
                    {seekBadge.dir === 'back' ? (
                      <>
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        <span>-10s</span>
                      </>
                    ) : (
                      <>
                        <span>+10s</span>
                        <RotateCw className="h-4 w-4" aria-hidden="true" />
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Locked Screen Unlock Pill */}
              {isScreenLocked && (
                <div
                  onClick={scheduleHudAutoHide}
                  className="absolute inset-0 z-25 flex items-start justify-end p-3"
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsScreenLocked(false);
                      scheduleHudAutoHide();
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-full border border-[#E6A93C]/60 bg-black/85 px-3.5 py-1.5 text-xs font-bold text-[#F5C563] shadow-lg cursor-pointer"
                  >
                    <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Unlock Screen</span>
                  </button>
                </div>
              )}

              {/* Modern Cinema HUD Controls Overlay */}
              {(hasStartedPlaying || isPlaying || isTrailerMode) && !isScreenLocked && (
                <div
                  className={`pointer-events-none absolute inset-0 z-20 flex flex-col justify-between transition-opacity duration-200 ${
                    showHudControls || !isPlaying ? 'opacity-100' : 'opacity-0'
                  }`}
                >
                  {/* Top HUD Strip */}
                  <div className="pointer-events-auto flex items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-3 py-2.5 sm:px-4">
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="inline-flex items-center rounded bg-[#E6A93C] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#09090B]">
                        {isTrailerMode ? 'Trailer' : activeEpisode ? `S${activeEpisode.season} E${activeEpisode.episode}` : movie.quality}
                      </span>
                      <span className="truncate text-xs font-semibold text-[#FAFAFA] drop-shadow">
                        {activeEpisode ? `${movie.title} · ${activeEpisode.title}` : movie.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setBrightnessPct((prev) =>
                            prev === 100 ? 80 : prev === 80 ? 60 : prev === 60 ? 115 : 100
                          )
                        }
                        title={`Brightness: ${brightnessPct}%`}
                        aria-label={`Adjust brightness (currently ${brightnessPct}%)`}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-black/65 px-2 text-[11px] font-mono text-[#E4E4E7] hover:border-[#E6A93C] hover:text-[#F5C563] cursor-pointer"
                      >
                        <Sun className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                        <span className="hidden sm:inline">{brightnessPct}%</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setVideoFitMode((prev) => (prev === 'contain' ? 'cover' : 'contain'))}
                        title={videoFitMode === 'contain' ? 'Fill screen (Zoom)' : 'Fit original ratio'}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-black/65 px-2 text-[11px] font-mono text-[#E4E4E7] hover:border-[#E6A93C] hover:text-[#F5C563] cursor-pointer"
                      >
                        <span>{videoFitMode === 'cover' ? 'Fill' : 'Fit'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setIsScreenLocked(true)}
                        title="Lock screen taps"
                        aria-label="Lock player screen controls"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-black/65 text-[#E4E4E7] hover:border-[#E6A93C] hover:text-[#F5C563] cursor-pointer"
                      >
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Center Quick Play/Pause + Skips (desktop hover or paused) */}
                  <div className="pointer-events-none flex items-center justify-center gap-5 sm:gap-8">
                    <button
                      type="button"
                      onClick={() => seekVideoBy(-10)}
                      aria-label="Rewind 10 seconds"
                      className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/65 text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#F5C563] active:scale-95 transition cursor-pointer"
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={togglePlayPauseVideo}
                      aria-label={isPlaying ? 'Pause video' : 'Play video'}
                      className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#E6A93C] text-[#09090B] shadow-xl hover:bg-[#F5C563] active:scale-95 transition cursor-pointer"
                    >
                      {isPlaying ? (
                        <Pause className="h-6 w-6 fill-current" aria-hidden="true" />
                      ) : (
                        <Play className="h-6 w-6 fill-current ml-0.5" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => seekVideoBy(10)}
                      aria-label="Forward 10 seconds"
                      className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/65 text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#F5C563] active:scale-95 transition cursor-pointer"
                    >
                      <RotateCw className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  {/* Bottom Timeline Scrubber + Control Bar */}
                  <div className="pointer-events-auto bg-gradient-to-t from-black/95 via-black/75 to-transparent px-3 pt-4 pb-2.5 sm:px-4 space-y-1.5">
                    {/* Scrubber */}
                    <div className="relative flex h-4 items-center">
                      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                        <div
                          className="absolute inset-y-0 left-0 bg-white/35"
                          style={{
                            width: `${
                              videoDuration > 0
                                ? Math.min(100, Math.max(0, (videoBufferedEnd / videoDuration) * 100))
                                : 0
                            }%`,
                          }}
                        />
                        <div
                          className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#E6A93C] to-[#F5C563]"
                          style={{
                            width: `${
                              videoDuration > 0
                                ? Math.min(100, Math.max(0, (videoCurrentTime / videoDuration) * 100))
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(1, videoDuration)}
                        step={0.5}
                        value={Math.min(videoCurrentTime, Math.max(1, videoDuration))}
                        onChange={(e) => handleScrubVideo(Number(e.target.value))}
                        aria-label="Seek video timeline"
                        className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
                      />
                    </div>

                    {/* Controls Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 sm:gap-2">
                        <button
                          type="button"
                          onClick={togglePlayPauseVideo}
                          aria-label={isPlaying ? 'Pause' : 'Play'}
                          className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-[#FAFAFA] hover:bg-[#E6A93C] hover:text-[#09090B] cursor-pointer"
                        >
                          {isPlaying ? (
                            <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                          ) : (
                            <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={toggleMuteVideo}
                          aria-label={isVideoMuted ? 'Unmute' : 'Mute'}
                          className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-[#FAFAFA] hover:text-[#F5C563] cursor-pointer"
                        >
                          {isVideoMuted ? (
                            <VolumeX className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Volume2 className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>

                        <span className="font-mono text-[11px] tabular-nums text-[#E4E4E7]">
                          {formatPlaybackTime(videoCurrentTime)}{' '}
                          <span className="text-[#71717A]">/</span>{' '}
                          {formatPlaybackTime(videoDuration)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {episodes.length > 1 && activeEpisode && (
                          <>
                            <button
                              type="button"
                              disabled={episodes.findIndex((ep) => ep.id === activeEpisode.id) <= 0}
                              onClick={() => {
                                const idx = episodes.findIndex((ep) => ep.id === activeEpisode.id);
                                if (idx > 0) handleSelectEpisode(episodes[idx - 1]);
                              }}
                              aria-label="Previous episode"
                              title="Previous episode"
                              className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-[#FAFAFA] hover:text-[#F5C563] disabled:opacity-35 cursor-pointer"
                            >
                              <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            {nextEpisode && (
                              <button
                                type="button"
                                onClick={() => handleSelectEpisode(nextEpisode)}
                                aria-label="Next episode"
                                title={`Next: S${nextEpisode.season}E${nextEpisode.episode}`}
                                className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-[#F5C563] hover:bg-[#E6A93C] hover:text-[#09090B] cursor-pointer"
                              >
                                <span className="hidden sm:inline">Next Ep</span>
                                <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </>
                        )}

                        <select
                          aria-label="Playback speed"
                          value={playbackRate}
                          onChange={(e) => setPlaybackRate(Number(e.target.value))}
                          className="h-8 rounded-lg border border-white/15 bg-black/75 px-1.5 font-mono text-[11px] font-semibold text-[#F5C563] focus:outline-none cursor-pointer"
                        >
                          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                            <option key={rate} value={rate} className="bg-[#111114] text-[#FAFAFA]">
                              {rate}x
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => void handleTogglePip()}
                          aria-label="Picture in Picture"
                          title="Picture-in-Picture"
                          className={`flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 cursor-pointer ${
                            isPipActive ? 'text-[#F5C563]' : 'text-[#FAFAFA] hover:text-[#F5C563]'
                          }`}
                        >
                          <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            if (isFullscreenActive && document.fullscreenElement) {
                              unlockLandscapeOrientation();
                              void document.exitFullscreen().catch(() => {});
                            } else {
                              void attemptLandscapePlayback(true);
                            }
                          }}
                          aria-label={isFullscreenActive ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                          title={isFullscreenActive ? 'Exit Fullscreen' : 'Fullscreen'}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-[#FAFAFA] hover:text-[#F5C563] cursor-pointer"
                        >
                          <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Primary Cinema Play Overlay (triggers playback + attempts landscape fullscreen on portrait mobile) */}
              {!hasStartedPlaying && !isPlaying && !isTrailerMode && !isAudioTrack && (
                <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-gradient-to-t from-[#0A0A0C]/85 via-[#0A0A0C]/30 to-transparent px-4">
                  <button
                    type="button"
                    onClick={() => void handlePrimaryPlayClick()}
                    aria-label={`Play ${movie.title} in cinema view`}
                    className="pointer-events-auto min-h-[48px] inline-flex items-center gap-2.5 rounded-xl bg-[#E6A93C] px-6 py-3 text-sm font-bold text-[#0A0A0C] shadow-lg shadow-black/60 hover:bg-[#F5C563] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                    <span>{activeEpisode ? `Play S${activeEpisode.season} E${activeEpisode.episode}` : 'Play'}</span>
                  </button>
                  {isPortrait && (
                    <p className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-[#0A0A0C]/80 border border-[#27272A] px-2.5 py-1 font-mono text-[10px] text-[#E6A93C]">
                      <RotateCw className="h-3 w-3" aria-hidden="true" />
                      <span>Best viewed in landscape</span>
                    </p>
                  )}
                </div>
              )}
            </div>
            )}
          </div>

          {/* Landscape Orientation Suggestion Banner (shown on portrait screens when browser blocks auto-rotation) */}
          {showLandscapeSuggestion && !landscapeNoticeDismissed && isPortrait && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#E6A93C]/40 bg-[#E6A93C]/10 px-4 py-2.5 text-xs"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E6A93C]/40 bg-[#0A0A0C] text-[#E6A93C]">
                  <Smartphone className="h-4 w-4 rotate-90" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="font-semibold text-[#FAFAFA]">Rotate device to landscape</p>
                  <p className="text-[11px] text-[#A1A1AA]">
                    Turn your phone sideways or tap Fullscreen for widescreen playback.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void attemptLandscapePlayback(true)}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-[#E6A93C] px-3 py-2 text-xs font-bold text-[#0A0A0C] hover:bg-[#F5C563] cursor-pointer"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Landscape</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLandscapeNoticeDismissed(true)}
                  aria-label="Dismiss landscape suggestion"
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-[#27272A] bg-[#18181B] text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* Next Episode Auto-Play Overlay Bar */}
          {nextEpisodeCountdown !== null && nextEpisode && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E6A93C]/40 bg-[#E6A93C]/10 px-4 py-2.5 text-xs">
              <span className="font-medium text-[#FAFAFA]">
                Playing Next: <span className="text-[#E6A93C] font-semibold">S{nextEpisode.season} E{nextEpisode.episode} · {nextEpisode.title}</span> in {nextEpisodeCountdown}s
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectEpisode(nextEpisode)}
                  className="min-h-[36px] rounded-lg bg-[#E6A93C] px-3 py-1 text-xs font-bold text-[#0A0A0C] hover:bg-[#F5C563] cursor-pointer"
                >
                  Play Now
                </button>
                <button
                  type="button"
                  onClick={() => setNextEpisodeCountdown(null)}
                  className="min-h-[36px] rounded-lg border border-[#27272A] bg-[#18181B] px-3 py-1 text-xs text-[#D4D4D8] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Player Stage 3 Toolbar: Full/Trailer switch, Subtitle, Audio, PiP */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#27272A] bg-[#111114] px-4 py-2.5">
            {isTrailerOnly ? (
              <div className="inline-flex items-center gap-2 rounded-lg border border-[#E6A93C]/35 bg-[#E6A93C]/10 px-3 py-1.5 text-xs font-semibold text-[#F5C563]">
                <Film className="h-3.5 w-3.5" aria-hidden="true" />
                <span>TMDB Trailer Preview · Full MP4 Pending Upload</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#0A0A0C] p-1">
                <button
                  type="button"
                  onClick={() => {
                    const wasTrailer = isTrailerMode;
                    setIsTrailerMode(false);
                    void handlePrimaryPlayClick(wasTrailer);
                  }}
                  className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                    !isTrailerMode ? 'bg-[#E6A93C] text-[#0A0A0C]' : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                  }`}
                >
                  <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                  <span>Full Feature</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsTrailerMode(true)}
                  className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                    isTrailerMode ? 'bg-[#E6A93C] text-[#0A0A0C]' : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                  }`}
                >
                  <Film className="h-3 w-3" aria-hidden="true" />
                  <span>Trailer Preview</span>
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {isLowNetwork && (
                <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-mono font-semibold text-emerald-300">
                  Low Data · 360p
                </span>
              )}
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#0A0A0C] px-2.5 py-1.5 text-xs text-[#D4D4D8]">
                <Volume2 className="h-3.5 w-3.5 text-[#E6A93C] shrink-0" aria-hidden="true" />
                <span className="sr-only">Audio language</span>
                <select
                  aria-label="Audio language"
                  value={audioLang}
                  onChange={(e) => {
                    setAudioLang(e.target.value);
                    onShareSuccess?.(`Audio language set to ${e.target.value}.`);
                  }}
                  className="bg-transparent text-xs text-[#FAFAFA] focus:outline-none cursor-pointer"
                >
                  {audioOptions.map((lang) => (
                    <option key={lang} value={lang} className="bg-[#111114]">
                      Audio: {lang}
                    </option>
                  ))}
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#0A0A0C] px-2.5 py-1.5 text-xs text-[#D4D4D8]">
                <Captions className="h-3.5 w-3.5 text-[#E6A93C] shrink-0" aria-hidden="true" />
                <span className="sr-only">Subtitles language</span>
                <select
                  aria-label="Subtitles language"
                  value={subtitleLang}
                  onChange={(e) => setSubtitleLang(e.target.value)}
                  className="bg-transparent text-xs text-[#FAFAFA] focus:outline-none cursor-pointer"
                >
                  <option value="Off" className="bg-[#111114]">
                    Subtitles: Off
                  </option>
                  {customSubtitle && (
                    <option value="__custom__" className="bg-[#111114]">
                      SRT: {customSubtitle.label}
                    </option>
                  )}
                  {subtitleOptions.map((lang) => (
                    <option key={lang} value={lang} className="bg-[#111114]">
                      Sub: {lang}
                    </option>
                  ))}
                </select>
              </label>

              <input
                ref={subtitleUploadInputRef}
                type="file"
                accept=".srt,.vtt,text/plain,text/vtt"
                onChange={(e) => void handleSubtitleFileChange(e)}
                className="hidden"
                aria-hidden="true"
              />
              <button
                type="button"
                onClick={() => subtitleUploadInputRef.current?.click()}
                title="Load custom .SRT or .VTT subtitle file"
                className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                  subtitleLang === '__custom__' && customSubtitle
                    ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#E6A93C]'
                    : 'border-[#27272A] bg-[#0A0A0C] text-[#D4D4D8] hover:border-[#E6A93C]'
                }`}
              >
                <FileUp className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                <span>.SRT</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isFullscreenActive && document.fullscreenElement) {
                    unlockLandscapeOrientation();
                    void document.exitFullscreen().catch(() => {});
                  } else {
                    void attemptLandscapePlayback(true);
                  }
                }}
                aria-pressed={isFullscreenActive}
                title="Landscape Fullscreen"
                className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                  isFullscreenActive
                    ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#E6A93C]'
                    : 'border-[#27272A] bg-[#0A0A0C] text-[#D4D4D8] hover:border-[#E6A93C]'
                }`}
              >
                <Maximize2 className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                <span>{isFullscreenActive ? 'Exit Full' : 'Landscape'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleTogglePip()}
                aria-pressed={isPipActive}
                title="Picture-in-Picture"
                className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                  isPipActive
                    ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#E6A93C]'
                    : 'border-[#27272A] bg-[#0A0A0C] text-[#D4D4D8] hover:border-[#E6A93C]'
                }`}
              >
                <PictureInPicture2 className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                <span>PiP</span>
              </button>

              {onMinimizeToMiniPlayer && !isAudioTrack && (
                <button
                  type="button"
                  onClick={handleMinimizeToMini}
                  title="Minimize to Floating Mini Theater"
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#0A0A0C] px-2.5 py-1.5 text-xs font-medium text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#F5C563] cursor-pointer transition-colors"
                >
                  <Minimize2 className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                  <span>Mini</span>
                </button>
              )}
            </div>
          </div>

          {/* Extra Volume 200% Boost + Cool Beat Controls (Movies, Series & Temple Music) */}
          {(!isTrailerMode || !youtubeEmbedUrl) && (
            <div className="border-t border-[#27272A] bg-[#0B0B0E] px-4 py-2.5">
              <CoolBeatVolumePanel
                volumePct={boostSettings.volumePct}
                beatMode={boostSettings.beatMode}
                isPlaying={isPlaying}
                mediaElement={activeBoostElement}
                compact
                onChangeVolume={handleVolumeBoostChange}
                onChangeBeatMode={handleBeatModeChange}
              />
            </div>
          )}

          {!isTrailerMode && resumedFromSeconds > 0 && (
            <div className="flex items-center justify-between gap-3 border-t border-[#27272A]/80 bg-[#111114] px-4 py-2 text-xs">
              <span className="font-mono tabular-nums text-[#E5A93B]">
                {t('resumedFrom')} {formatPlaybackTime(resumedFromSeconds)}
              </span>
              <button
                type="button"
                onClick={() => {
                  const mediaEl = getActiveMediaElement();
                  if (mediaEl) {
                    mediaEl.currentTime = 0;
                  }
                  latestPlaybackRef.current = null;
                  setResumedFromSeconds(0);
                  onClearProgress?.(movie.id);
                }}
                className="inline-flex items-center gap-1 text-[#A1A1AA] hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>{t('startFromBeginning')}</span>
              </button>
            </div>
          )}
        </div>

        {/* Series Seasons & Episodes Section */}
        {episodes.length > 0 && (
          <div className="border-b border-[#27272A] bg-[#0A0A0C] px-4 sm:px-6 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2">
                <ListVideo className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                <h3 className="font-display text-sm font-bold text-[#FAFAFA]">
                  Seasons &amp; Episodes
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 rounded-lg border border-[#27272A] bg-[#111114] p-1">
                  {seasons.map((seasonNum) => (
                    <button
                      key={seasonNum}
                      type="button"
                      onClick={() => setSelectedSeason(seasonNum)}
                      className={`min-h-[34px] rounded-md px-2.5 py-1 text-xs font-mono font-semibold cursor-pointer ${
                        selectedSeason === seasonNum
                          ? 'bg-[#E6A93C] text-[#0A0A0C]'
                          : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                      }`}
                    >
                      S{seasonNum}
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoPlayNext}
                    onChange={(e) => setAutoPlayNext(e.target.checked)}
                    className="h-4 w-4 accent-[#E6A93C] cursor-pointer"
                  />
                  <span>Auto-play next</span>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {episodes
                .filter((ep) => ep.season === selectedSeason)
                .map((ep) => {
                  const isCurrent = activeEpisode?.id === ep.id;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => handleSelectEpisode(ep)}
                      className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                        isCurrent
                          ? 'border-[#E6A93C] bg-[#E6A93C]/10'
                          : 'border-[#27272A] bg-[#111114] hover:border-[#3F3F46]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-7 w-7 items-center justify-center rounded-lg font-mono text-xs font-bold shrink-0 ${
                          isCurrent ? 'bg-[#E6A93C] text-[#0A0A0C]' : 'bg-[#18181B] text-[#E6A93C]'
                        }`}
                      >
                        E{ep.episode}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-[#FAFAFA] truncate">{ep.title}</p>
                          <span className="font-mono text-[10px] text-[#71717A] shrink-0">
                            {ep.duration}
                          </span>
                        </div>
                        {ep.synopsis && (
                          <p className="mt-1 text-[11px] text-[#A1A1AA] line-clamp-2">
                            {ep.synopsis}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
            </div>
          </div>
        )}

        {/* Movie Details / Inline Owner Edit Form */}
        <div ref={detailsSectionRef} className="p-4 sm:p-6 space-y-5">
          {isEditing ? (
            <form onSubmit={handleSaveEdit} className="space-y-4 rounded-lg border border-[#27272A] bg-[#09090B] p-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                    Title
                  </label>
                  <input
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                    Director
                  </label>
                  <input
                    type="text"
                    value={editDirector}
                    onChange={(e) => setEditDirector(e.target.value)}
                    className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                    Country
                  </label>
                  <input
                    type="text"
                    value={editCountry}
                    onChange={(e) => setEditCountry(e.target.value)}
                    placeholder="Nigeria, USA..."
                    className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                    Genre
                  </label>
                  <select
                    value={editGenre}
                    onChange={(e) => setEditGenre(e.target.value as MovieGenre)}
                    className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                  >
                    {GENRES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                    Quality
                  </label>
                  <select
                    value={editQuality}
                    onChange={(e) => setEditQuality(e.target.value as MovieQuality)}
                    className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                  >
                    {QUALITIES.map((q) => (
                      <option key={q} value={q}>
                        {q}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                    IMDb Rating
                  </label>
                  <input
                    type="number"
                    min={1.0}
                    max={10.0}
                    step={0.1}
                    value={editImdbRating}
                    onChange={(e) => setEditImdbRating(e.target.value)}
                    className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-sm font-mono tabular-nums text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                  Trailer URL (YouTube or Direct Video)
                </label>
                <input
                  type="url"
                  value={editTrailerUrl}
                  onChange={(e) => setEditTrailerUrl(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=..."
                  className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                  Synopsis
                </label>
                <textarea
                  rows={3}
                  value={editSynopsis}
                  onChange={(e) => setEditSynopsis(e.target.value)}
                  className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="rounded-lg border border-[#27272A] px-3.5 py-1.5 text-xs text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="rounded-lg bg-[#E5A93B] px-4 py-1.5 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-50 cursor-pointer"
                >
                  {isSavingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          ) : (
            <p className="text-sm text-[#D4D4D8] leading-relaxed">
              {activeEpisode?.synopsis || movie.synopsis}
            </p>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 rounded-lg border border-[#27272A] bg-[#09090B] p-4 text-xs">
            <div>
              <p className="text-[#71717A] mb-1">Director</p>
              <p className="font-medium text-[#FAFAFA] truncate">{resolvedDirector}</p>
            </div>
            <div>
              <p className="text-[#71717A] mb-1">Country</p>
              <p className="font-medium text-[#FAFAFA] truncate">{movie.country || 'International'}</p>
            </div>
            <div>
              <p className="text-[#71717A] mb-1">Duration / Size</p>
              <p className="font-mono tabular-nums font-medium text-[#FAFAFA]">
                {isTrailerOnly ? resolvedDuration : formatFileSize(movie.fileSizeBytes)}
              </p>
            </div>
            <div>
              <p className="text-[#71717A] mb-1">{isTrailerOnly ? 'Source' : 'Downloads'}</p>
              <p className="font-mono tabular-nums font-medium text-[#FAFAFA]">
                {isTrailerOnly ? 'TMDB Trending' : movie.downloads.toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-[#71717A] mb-1">Average Rating</p>
              <p className="inline-flex items-center gap-1.5 font-mono tabular-nums font-medium text-[#FAFAFA]">
                <Star
                  className={`h-3.5 w-3.5 ${
                    ratingSummary?.count ? 'text-[#E5A93B] fill-[#E5A93B]' : 'text-[#52525B]'
                  }`}
                  aria-hidden="true"
                />
                {ratingSummary?.count ? (
                  <span>
                    {ratingSummary.average.toFixed(1)} / 5 ({ratingSummary.count})
                  </span>
                ) : (
                  <span className="text-[#71717A]">No ratings yet</span>
                )}
              </p>
            </div>
          </div>

          {/* Dedicated YouTube Embed Trailer Player when movie.trailerUrl is present */}
          {youtubeEmbedUrl && !isTrailerMode && (
            <section
              aria-label="Official Trailer"
              className="rounded-xl border border-[#27272A] bg-[#09090B] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Film className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                  <h3 className="font-display text-sm font-bold text-[#FAFAFA]">
                    Official Trailer
                  </h3>
                  <span className="rounded bg-[#E6A93C]/15 border border-[#E6A93C]/30 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#E6A93C]">
                    YouTube
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsTrailerMode(true)}
                  className="text-xs font-medium text-[#E6A93C] hover:underline cursor-pointer"
                >
                  Open in Top Player
                </button>
              </div>
              <div className="aspect-video w-full overflow-hidden rounded-lg border border-[#27272A] bg-black">
                <iframe
                  key={`yt-section-${youtubeEmbedUrl}`}
                  src={youtubeEmbedUrl}
                  title={`${movie.title} Official Trailer`}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allowFullScreen
                  loading="lazy"
                  className="h-full w-full border-0"
                />
              </div>
            </section>
          )}

          {/* 5-Star Rating Control */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-[#27272A] bg-[#09090B] px-4 py-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-medium text-[#FAFAFA]">
                  {ratingSummary?.userRating
                    ? `Your Rating: ${ratingSummary.userRating} / 5`
                    : isAuthenticated || isOffline
                    ? 'Rate this Movie'
                    : 'Community 5-Star Rating'}
                </p>
                {isPendingRatingSync && (
                  <span className="rounded border border-[#E6A93C]/50 bg-[#E6A93C]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#E6A93C]">
                    Saved offline · Pending sync
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#71717A]">
                {isOffline
                  ? 'Offline mode — rating is saved locally and will sync once connected.'
                  : isPendingRatingSync && !isAuthenticated
                  ? 'Sign in now that you are online to sync your saved rating.'
                  : isAuthenticated
                  ? 'Click a star to submit or update your rating.'
                  : 'Log in or sign up to leave a 5-star rating.'}
              </p>
            </div>

            <div
              className="flex items-center gap-1"
              onMouseLeave={() => setHoveredStar(0)}
              role="group"
              aria-label={`Rate ${movie.title} from 1 to 5 stars`}
            >
              {[1, 2, 3, 4, 5].map((star) => {
                const activeValue = hoveredStar || ratingSummary?.userRating || 0;
                const filled = star <= activeValue;
                return (
                  <button
                    key={star}
                    type="button"
                    disabled={isSubmittingRating}
                    onMouseEnter={() => setHoveredStar(star)}
                    onClick={async () => {
                      setIsSubmittingRating(true);
                      await onRateMovie(movie.id, star);
                      setIsSubmittingRating(false);
                    }}
                    aria-label={`Rate ${star} ${star === 1 ? 'star' : 'stars'}`}
                    className="rounded p-1.5 hover:bg-[#18181B] disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#E5A93B]"
                  >
                    <Star
                      className={`h-5 w-5 transition-colors ${
                        filled
                          ? 'text-[#E5A93B] fill-[#E5A93B]'
                          : 'text-[#52525B] hover:text-[#A1A1AA]'
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Primary Actions + Report Broken Link */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex flex-wrap items-center gap-2.5">
              {isTrailerOnly ? (
                <button
                  type="button"
                  onClick={() => setIsTrailerMode(true)}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#E5A93B] px-5 py-2.5 text-sm font-semibold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                >
                  <Film className="h-4 w-4" aria-hidden="true" />
                  <span>{youtubeEmbedUrl ? 'Watch Official Trailer' : 'Trailer Only (TMDB)'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onDownload(movie)}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#E5A93B] px-5 py-2.5 text-sm font-semibold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Download ({downloadQuality} default)</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onToggleSave(movie)}
                className={`min-h-[44px] inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  isSaved
                    ? 'border-[#E5A93B] bg-[#E5A93B]/15 text-[#E5A93B]'
                    : 'border-[#27272A] bg-[#18181B] text-[#FAFAFA] hover:bg-[#27272A]'
                }`}
              >
                <Bookmark
                  className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`}
                  aria-hidden="true"
                />
                <span>{isSaved ? 'Saved' : 'My List'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onShareToChat(movie);
                  onClose();
                }}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-[#27272A] bg-[#18181B] px-4 py-2.5 text-sm font-medium text-[#FAFAFA] hover:bg-[#27272A] cursor-pointer"
              >
                <MessageSquare className="h-4 w-4" aria-hidden="true" />
                <span>Lounge</span>
              </button>

              {onShareToPrivateChat && (
                <button
                  type="button"
                  onClick={() => {
                    onShareToPrivateChat(movie);
                    onClose();
                  }}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-[#E5A93B]/40 bg-[#E5A93B]/10 px-4 py-2.5 text-sm font-medium text-[#E5A93B] hover:bg-[#E5A93B]/20 cursor-pointer"
                >
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                  <span>Send in Chat</span>
                </button>
              )}

              {onStartWatchParty && (
                <button
                  type="button"
                  onClick={() => {
                    onStartWatchParty(movie);
                    onClose();
                  }}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-[#E5A93B]/50 bg-[#E5A93B]/10 px-4 py-2.5 text-sm font-medium text-[#E5A93B] hover:bg-[#E5A93B]/20 cursor-pointer"
                >
                  <Tv className="h-4 w-4" aria-hidden="true" />
                  <span>{t('navWatchParty')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={async () => {
                  if (onShareMovie) {
                    await onShareMovie(movie);
                    setLinkCopied(true);
                    window.setTimeout(() => setLinkCopied(false), 2500);
                    return;
                  }
                  const shareUrl = buildPublicShareUrl({ movie: movie.id });
                  const copyToClipboard = async () => {
                    if (navigator.clipboard?.writeText) {
                      await navigator.clipboard.writeText(shareUrl);
                    } else {
                      const area = document.createElement('textarea');
                      area.value = shareUrl;
                      area.style.position = 'fixed';
                      area.style.opacity = '0';
                      document.body.appendChild(area);
                      area.select();
                      document.execCommand('copy');
                      area.remove();
                    }
                    setLinkCopied(true);
                    onShareSuccess?.(`Copied direct link for "${movie.title}" to clipboard.`);
                    window.setTimeout(() => setLinkCopied(false), 2500);
                  };

                  if (typeof navigator.share === 'function') {
                    try {
                      await navigator.share({
                        title: movie.title,
                        text: `Watch ${movie.title} (${movie.year}) on templesolosmovies.com`,
                        url: shareUrl,
                      });
                      await copyToClipboard().catch(() => {});
                      return;
                    } catch (err) {
                      if (err instanceof Error && err.name === 'AbortError') {
                        return;
                      }
                    }
                  }
                  await copyToClipboard();
                }}
                className={`min-h-[44px] inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  linkCopied
                    ? 'border-[#E5A93B] bg-[#E5A93B]/15 text-[#E5A93B]'
                    : 'border-[#27272A] bg-[#18181B] text-[#FAFAFA] hover:bg-[#27272A]'
                }`}
              >
                {linkCopied ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{linkCopied ? t('linkCopied') : t('shareLink')}</span>
              </button>

              <button
                type="button"
                onClick={() => setQrOpen((prev) => !prev)}
                aria-expanded={qrOpen}
                aria-controls="movie-qr-share-panel"
                className={`min-h-[44px] inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  qrOpen
                    ? 'border-[#E5A93B] bg-[#E5A93B]/15 text-[#E5A93B]'
                    : 'border-[#27272A] bg-[#18181B] text-[#FAFAFA] hover:bg-[#27272A]'
                }`}
              >
                <QrCode className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                <span>{qrOpen ? t('hideQrCode') : t('generateQrCode')}</span>
              </button>

              <a
                href={smsShareHref}
                onClick={() => {
                  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText && smsShareMessage) {
                    void navigator.clipboard.writeText(smsShareMessage).catch(() => {});
                  }
                  onShareSuccess?.(`Opening SMS share with direct link for "${movie.title}".`);
                }}
                aria-label={`SMS Share ${movie.title}`}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-[#27272A] bg-[#18181B] px-4 py-2.5 text-sm font-medium text-[#FAFAFA] hover:border-[#E5A93B] hover:bg-[#27272A] transition-colors cursor-pointer"
              >
                <MessageCircle className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                <span>{t('smsShare')}</span>
              </a>

              <button
                type="button"
                onClick={handleClearReadHistory}
                disabled={!(Boolean(savedProgress) || resumedFromSeconds > 0 || isInWatchHistory)}
                aria-label="Clear Read History"
                title={
                  Boolean(savedProgress) || resumedFromSeconds > 0 || isInWatchHistory
                    ? 'Remove this title from Continue Watching'
                    : historyCleared
                    ? 'Removed from Continue Watching'
                    : 'Not currently in Continue Watching'
                }
                className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors touch-manipulation ${
                  historyCleared
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 cursor-default'
                    : Boolean(savedProgress) || resumedFromSeconds > 0 || isInWatchHistory
                    ? 'border-[#E5A93B]/50 bg-[#E5A93B]/10 text-[#E5A93B] hover:bg-[#E5A93B]/20 cursor-pointer'
                    : 'border-[#27272A] bg-[#18181B] text-[#71717A] opacity-60 cursor-not-allowed'
                }`}
              >
                {historyCleared ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <History className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{historyCleared ? 'History Cleared' : 'Clear Read History'}</span>
              </button>

              <button
                type="button"
                onClick={() => setReportOpen((prev) => !prev)}
                className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                  reportSent
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-[#27272A] bg-[#18181B] text-[#A1A1AA] hover:border-amber-500/50 hover:text-amber-300'
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{reportSent ? 'Link Reported' : 'Report broken link'}</span>
              </button>
            </div>

            {canManage && (
              <div className="flex items-center gap-2">
                {!isEditing && (
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] px-3 py-2 text-xs font-medium text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA] cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </button>
                )}

                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] px-3 py-2 text-xs font-medium text-[#A1A1AA] hover:border-red-500/40 hover:text-red-300 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-red-300">Remove from vault?</span>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={handleConfirmDelete}
                      className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
                    >
                      {isDeleting ? 'Removing...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-md border border-[#27272A] px-2.5 py-1.5 text-xs text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Scannable QR Code Panel for Physical Venue Sharing */}
          {qrOpen && (
            <section
              id="movie-qr-share-panel"
              aria-label={`QR code for ${movie.title}`}
              className="rounded-xl border border-[#E5A93B]/40 bg-[#0A0A0C] p-4 sm:p-5"
            >
              <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 sm:gap-5">
                <div className="shrink-0 rounded-xl bg-white p-3 shadow-lg">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`Scannable QR code for ${movie.title}`}
                      className="h-44 w-44 sm:h-48 sm:w-48 block"
                    />
                  ) : (
                    <div className="h-44 w-44 sm:h-48 sm:w-48 flex items-center justify-center text-center text-xs font-medium text-[#52525B] px-3">
                      {qrError || 'Generating QR code...'}
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 w-full space-y-3 text-center sm:text-left">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-[#E5A93B]">
                        Physical Venue &amp; Poster Scan
                      </p>
                      <h3 className="font-display text-base font-bold text-[#FAFAFA] truncate">
                        {movie.title}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQrOpen(false)}
                      aria-label="Close QR code panel"
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer shrink-0"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <p className="text-xs text-[#A1A1AA] leading-relaxed">
                    Fans at live screenings, pop-up cinemas, or events can scan this QR code with their phone camera to jump straight to this title.
                  </p>

                  <code className="block w-full truncate rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 font-mono text-[11px] text-[#D4D4D8] select-all">
                    {movieDeepLinkUrl}
                  </code>

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          if (navigator.clipboard?.writeText) {
                            await navigator.clipboard.writeText(movieDeepLinkUrl);
                          } else {
                            const area = document.createElement('textarea');
                            area.value = movieDeepLinkUrl;
                            area.style.position = 'fixed';
                            area.style.opacity = '0';
                            document.body.appendChild(area);
                            area.select();
                            document.execCommand('copy');
                            area.remove();
                          }
                          setLinkCopied(true);
                          onShareSuccess?.(`Copied direct link for "${movie.title}" to clipboard.`);
                          window.setTimeout(() => setLinkCopied(false), 2500);
                        } catch {
                          onShareSuccess?.(`Share link: ${movieDeepLinkUrl}`);
                        }
                      }}
                      className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#18181B] px-3.5 py-2 text-xs font-medium text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                    >
                      {linkCopied ? (
                        <Check className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                      )}
                      <span>{linkCopied ? t('linkCopied') : 'Copy Deep-Link'}</span>
                    </button>

                    {qrDataUrl && (
                      <a
                        href={qrDataUrl}
                        download={`${movie.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || movie.id}-qr.png`}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#E5A93B] px-3.5 py-2 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F]"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download QR (PNG)</span>
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Inline Report Broken Link Drawer */}
          {reportOpen && (
            <form
              onSubmit={handleSubmitBrokenLink}
              className="rounded-xl border border-amber-500/40 bg-[#0A0A0C] p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#FAFAFA]">
                  Report broken stream or download link for &ldquo;{movie.title}&rdquo;
                </p>
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  className="text-xs text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  aria-label="Broken link reason"
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-xs text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                >
                  {REPORT_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  maxLength={200}
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                  placeholder="Optional details (quality, episode, error)..."
                  className="rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-xs text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={reportSubmitting}
                  className="min-h-[40px] rounded-lg bg-[#E6A93C] px-4 py-2 text-xs font-bold text-[#0A0A0C] hover:bg-[#F5C563] disabled:opacity-50 cursor-pointer"
                >
                  {reportSubmitting ? 'Sending...' : 'Send Report'}
                </button>
              </div>
            </form>
          )}

          {/* More Like This / Recommendations */}
          {allMovies.length > 1 && onSelectMovie && (
            <BecauseYouWatchedRow
              seedMovie={movie}
              allMovies={allMovies}
              onSelectMovie={onSelectMovie}
              headingPrefix="More like"
            />
          )}

          <MovieReviewsSection
            movieId={movie.id}
            movieTitle={movie.title}
            reviews={reviews}
            ratingSummary={ratingSummary}
            isAuthenticated={isAuthenticated}
            isAdmin={isAdmin}
            currentUserId={currentUserId}
            currentAuthorName={currentAuthorName}
            isLoadingReviews={isLoadingReviews}
            onRequireAuth={onRequireAuthForReview}
            onSubmitReview={onSubmitReview}
            onDeleteReview={onDeleteReview}
          />
        </div>
      </div>
    </div>
  );
}
