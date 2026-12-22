import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Link as LinkIcon,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import {
  isAudioMediaFile,
  TEMPLE_MUSIC_SUBGENRES,
} from '../constants/musicGenres';
import { useAuth } from '../contexts/AuthContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  clearCloudinaryResumeState,
  CLOUDINARY_FREE_VIDEO_LIMIT_BYTES,
  CloudinaryStorageRejectedError,
  CloudinaryUploadPausedError,
  compressPosterIfNeeded,
  getCloudinaryAutoPosterUrl,
  getCloudinaryConfig,
  hasCloudinaryResumeState,
  hydrateCloudinaryConfigFromServer,
  inferMediaMimeType,
  normalizeCloudName,
  readCloudinaryResumeState,
  resolveApiUrl,
  saveLocalCloudinaryConfig,
  uploadToCloudinaryUnsigned,
  validateMediaFile,
} from '../services/cloudinary';
import {
  MAX_MOVIE_UPLOAD_BYTES,
  startResumableMovieUpload,
  type ResumableUploadController,
  type ResumableUploadProgress,
} from '../services/firebaseUploadService';
import { createSubmission } from '../services/submissionsService';
import { assertValidCloudMediaUrl } from '../utils/submissionHelpers';
import type {
  Movie,
  MovieGenre,
  MovieQuality,
  MusicSubmission,
  SubmissionRecord,
} from '../types/cinema';
import { formatDurationSeconds, formatFileSize } from '../utils/format';
import { useLowDataMode } from '../utils/lowDataMode';
import { safeReadJson } from '../utils/safeJson';
import {
  discardSavedVaultUpload,
  formatUploadTelemetry,
  readVaultResumeState,
  StaticHostUploadError,
  uploadMovieToVaultServer,
  UploadPausedError,
} from '../utils/vaultUpload';
import {
  compressVideoInBrowser,
  isBrowserVideoCompressionSupported,
  type VideoCompressionPreset,
} from '../utils/videoCompressor';
import { VideoCompressPanel } from './VideoCompressPanel';

const UPLOAD_DRAFT_STORAGE_KEY = 'temple_upload_draft_v1';

interface UploadDraftState {
  uploadMediaKind: 'video' | 'music';
  title: string;
  artist: string;
  musicSubGenre: string;
  genre: MovieGenre;
  year: string;
  quality: MovieQuality;
  duration: string;
  director: string;
  country: string;
  category: 'Movies' | 'Series' | 'Music' | 'Anime' | 'Nollywood' | 'K-Drama' | 'AI Movies';
  trailerUrl: string;
  synopsis: string;
}

function readUploadDraft(): Partial<UploadDraftState> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(UPLOAD_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UploadDraftState>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function clearUploadDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(UPLOAD_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

function isCellularNetworkConnection(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: { type?: string } }).connection;
  return conn?.type === 'cellular';
}

interface UploadMovieModalProps {
  isOpen: boolean;
  defaultUploader: string;
  initialMediaKind?: 'video' | 'music';
  isAdmin?: boolean;
  onClose: () => void;
  onUploaded: (movie: Movie) => void;
  onSubmittedPendingMusic?: (submission: MusicSubmission) => void;
  onSubmittedPendingSubmission?: (submission: SubmissionRecord) => void;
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

const ALLOWED_POSTER_EXTS = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;
const ALLOWED_POSTER_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif',
  'image/heic',
  'image/heif',
]);

function validateSelectedVideoFile(file: File): string | null {
  return validateMediaFile(file, { allowAudio: true });
}

function validateSelectedPosterFile(file: File): string | null {
  const mime = (file.type || '').toLowerCase();
  const hasValidExt = ALLOWED_POSTER_EXTS.test(file.name || '');
  const hasValidMime = mime.startsWith('image/') || ALLOWED_POSTER_MIMES.has(mime);
  if (!hasValidExt && !hasValidMime) {
    return 'Poster must be an image file (JPG, PNG, WEBP, GIF, or AVIF).';
  }
  if (file.size > 10 * 1024 * 1024) {
    return `Poster image is too large (${formatFileSize(file.size)}). Maximum allowed is 10 MB.`;
  }
  return null;
}

export function UploadMovieModal({
  isOpen,
  defaultUploader,
  initialMediaKind = 'video',
  isAdmin = false,
  onClose,
  onUploaded,
  onSubmittedPendingMusic,
  onSubmittedPendingSubmission,
}: UploadMovieModalProps) {
  const { user, profile, getIdToken } = useAuth();
  const { isLowDataActive, connectionLabel } = useLowDataMode();
  const initialDraft = readUploadDraft();
  const [uploadMediaKind, setUploadMediaKind] = useState<'video' | 'music'>(
    () => initialDraft?.uploadMediaKind || initialMediaKind
  );
  const [uploadTarget, setUploadTarget] = useState<'firebase' | 'server' | 'cloudinary'>('firebase');
  const [wifiOnlyUpload, setWifiOnlyUpload] = useState<boolean>(false);
  const [isCellular, setIsCellular] = useState<boolean>(() => isCellularNetworkConnection());
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState(0);
  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [posterPreviewUrl, setPosterPreviewUrl] = useState<string>('');
  const [title, setTitle] = useState(() => initialDraft?.title || '');
  const [artist, setArtist] = useState(() => initialDraft?.artist || '');
  const [musicSubGenre, setMusicSubGenre] = useState<string>(() => initialDraft?.musicSubGenre || 'Afrobeats');
  const [genre, setGenre] = useState<MovieGenre>(() =>
    initialDraft?.genre || (initialMediaKind === 'music' ? 'Temple Music' : 'Action')
  );
  const [year, setYear] = useState(() => initialDraft?.year || String(new Date().getFullYear()));
  const [quality, setQuality] = useState<MovieQuality>(() => initialDraft?.quality || '1080p HD');
  const [duration, setDuration] = useState(() => initialDraft?.duration || '');
  const [director, setDirector] = useState(() => initialDraft?.director || '');
  const [uploader, setUploader] = useState(defaultUploader || 'TempleSolo');
  const [imdbRating, setImdbRating] = useState('7.8');
  const [country, setCountry] = useState(() => initialDraft?.country || 'Nigeria');
  const [category, setCategory] = useState<
    'Movies' | 'Series' | 'Music' | 'Anime' | 'Nollywood' | 'K-Drama' | 'AI Movies'
  >(() => initialDraft?.category || (initialMediaKind === 'music' ? 'Music' : 'Movies'));
  const [trailerUrl, setTrailerUrl] = useState(() => initialDraft?.trailerUrl || '');
  const [synopsis, setSynopsis] = useState(() => initialDraft?.synopsis || '');

  const [isDragging, setIsDragging] = useState(false);
  const [isDraggingPoster, setIsDraggingPoster] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isStalled, setIsStalled] = useState(false);
  const [hasSavedResume, setHasSavedResume] = useState(false);
  const [isQuickCompressing, setIsQuickCompressing] = useState(false);
  const [quickCompressPct, setQuickCompressPct] = useState(0);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatusText, setUploadStatusText] = useState('');
  const [uploadSpeedText, setUploadSpeedText] = useState('');
  const [error, setError] = useState('');
  const [cloudConfig, setCloudConfig] = useState(() => getCloudinaryConfig());
  const [needsCloudSetup, setNeedsCloudSetup] = useState(false);
  const [cloudNameInput, setCloudNameInput] = useState(() => getCloudinaryConfig().cloudName);
  const [cloudPresetInput, setCloudPresetInput] = useState(() => getCloudinaryConfig().uploadPreset);

  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const posterInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const pauseControllerRef = useRef<AbortController | null>(null);
  const compressAbortRef = useRef<AbortController | null>(null);
  const firebaseUploadRef = useRef<ResumableUploadController | null>(null);
  const firebasePosterRef = useRef<ResumableUploadController | null>(null);

  useEffect(() => {
    if (defaultUploader) {
      setUploader(defaultUploader);
    }
  }, [defaultUploader]);

  useEffect(() => {
    const syncConn = () => {
      const cellular = isCellularNetworkConnection();
      setIsCellular(cellular);
      if (wifiOnlyUpload && cellular && firebaseUploadRef.current && isUploading) {
        firebaseUploadRef.current.pause();
        setIsPaused(true);
        setIsUploading(false);
        setUploadStatusText('Paused on cellular network (Wi-Fi only enabled).');
      }
    };
    const conn = (navigator as Navigator & { connection?: EventTarget }).connection;
    conn?.addEventListener?.('change', syncConn);
    window.addEventListener('online', syncConn);
    return () => {
      conn?.removeEventListener?.('change', syncConn);
      window.removeEventListener('online', syncConn);
    };
  }, [wifiOnlyUpload, isUploading]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    if (!title && !synopsis && !artist && !director && !trailerUrl) return;
    try {
      const draft: UploadDraftState = {
        uploadMediaKind,
        title,
        artist,
        musicSubGenre,
        genre,
        year,
        quality,
        duration,
        director,
        country,
        category,
        trailerUrl,
        synopsis,
      };
      window.localStorage.setItem(UPLOAD_DRAFT_STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // Ignore draft persistence errors
    }
  }, [
    isOpen,
    uploadMediaKind,
    title,
    artist,
    musicSubGenre,
    genre,
    year,
    quality,
    duration,
    director,
    country,
    category,
    trailerUrl,
    synopsis,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    if (initialMediaKind === 'music') {
      setUploadMediaKind('music');
      setCategory('Music');
      setGenre('Temple Music');
    } else if (!initialDraft?.uploadMediaKind) {
      setUploadMediaKind('video');
      setCategory((prev) => (prev === 'Music' ? 'Movies' : prev));
      setGenre((prev) => (prev === 'Temple Music' || prev === 'Music' ? 'Action' : prev));
    }
    void hydrateCloudinaryConfigFromServer().then((cfg) => {
      setCloudConfig(cfg);
      if (cfg.cloudName) setCloudNameInput(cfg.cloudName);
      if (cfg.uploadPreset) setCloudPresetInput(cfg.uploadPreset);
      if (cfg.isConfigured) {
        setNeedsCloudSetup(false);
      }
    });
  }, [isOpen, initialMediaKind]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isUploading) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isUploading]);

  const { setBusyActivity } = usePWAInstall();

  // Keep the browser tab alive and warn before closing mid-upload
  useEffect(() => {
    setBusyActivity('upload', isUploading);
    if (!isUploading) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'A movie upload is currently in progress. Leaving now will cancel the upload.';
      return e.returnValue;
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      setBusyActivity('upload', false);
    };
  }, [isUploading, setBusyActivity]);

  if (!isOpen) return null;

  const isAudioSelected = videoFile
    ? isAudioMediaFile(videoFile.type, videoFile.name)
    : false;

  const handleSelectUploadMediaKind = (kind: 'video' | 'music') => {
    setUploadMediaKind(kind);
    if (kind === 'music') {
      setCategory('Music');
      setGenre('Temple Music');
    } else {
      if (category === 'Music') setCategory('Movies');
      if (genre === 'Temple Music' || genre === 'Music') setGenre('Action');
    }
  };

  const inspectVideoFile = (file: File) => {
    const validationError = validateSelectedVideoFile(file);
    if (validationError) {
      setError(validationError);
      if (videoInputRef.current) videoInputRef.current.value = '';
      return;
    }

    const detectedAudio = isAudioMediaFile(file.type, file.name);
    if (detectedAudio && uploadMediaKind !== 'music') {
      setUploadMediaKind('music');
      setCategory('Music');
      setGenre('Temple Music');
    }

    const cldResume = readCloudinaryResumeState(file);
    const hasCldResume = hasCloudinaryResumeState(file) && Boolean(cldResume);
    const hasVaultResume = Boolean(readVaultResumeState(file));

    setVideoFile(file);
    setVideoDurationSec(0);
    setIsPaused(false);
    setHasSavedResume(hasCldResume || hasVaultResume);
    if (hasCldResume && cldResume && file.size <= CLOUDINARY_FREE_VIDEO_LIMIT_BYTES) {
      setUploadTarget('cloudinary');
      const pct = Math.min(
        99,
        Math.round(((cldResume.nextChunkIndex * cldResume.chunkSizeBytes) / file.size) * 100)
      );
      setUploadProgress(pct);
      setUploadStatusText(
        `Saved Cloudinary progress (${cldResume.nextChunkIndex}/${cldResume.totalChunks} chunks) — tap Resume Upload.`
      );
    } else {
      setUploadProgress(0);
      setUploadStatusText('');
    }
    setError('');

    if (!title.trim()) {
      const cleanName = file.name
        .replace(/\.[^/.]+$/, '')
        .replace(/[._-]+/g, ' ')
        .trim();
      setTitle(cleanName);
    }

    const objectUrl = URL.createObjectURL(file);
    let probeCleaned = false;
    const cleanupObjectUrl = () => {
      if (probeCleaned) return;
      probeCleaned = true;
      window.clearTimeout(probeSafetyTimer);
      URL.revokeObjectURL(objectUrl);
    };
    const probeSafetyTimer = window.setTimeout(cleanupObjectUrl, 15_000);

    if (detectedAudio) {
      const probeAudio = document.createElement('audio');
      probeAudio.preload = 'metadata';
      probeAudio.src = objectUrl;
      probeAudio.onloadedmetadata = () => {
        if (probeAudio.duration && Number.isFinite(probeAudio.duration)) {
          setVideoDurationSec(probeAudio.duration);
          setDuration((prev) => prev || formatDurationSeconds(probeAudio.duration));
        }
        cleanupObjectUrl();
      };
      probeAudio.onerror = cleanupObjectUrl;
      return;
    }

    const probeVideo = document.createElement('video');
    probeVideo.preload = 'metadata';
    probeVideo.muted = true;
    probeVideo.src = objectUrl;

    probeVideo.onloadedmetadata = () => {
      if (probeVideo.duration && Number.isFinite(probeVideo.duration)) {
        setVideoDurationSec(probeVideo.duration);
        setDuration((prev) => prev || formatDurationSeconds(probeVideo.duration));
        probeVideo.currentTime = Math.min(2, probeVideo.duration / 2);
      } else {
        cleanupObjectUrl();
      }
    };

    probeVideo.onseeked = () => {
      try {
        if (probeVideo.videoWidth > 0 && probeVideo.videoHeight > 0) {
          const canvas = document.createElement('canvas');
          canvas.width = probeVideo.videoWidth;
          canvas.height = probeVideo.videoHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(probeVideo, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(
              (blob) => {
                if (blob) {
                  const captured = new File([blob], 'captured-poster.jpg', {
                    type: 'image/jpeg',
                  });
                  setPosterFile((prev) => {
                    if (prev) return prev;
                    setPosterPreviewUrl((oldUrl) => {
                      if (oldUrl) URL.revokeObjectURL(oldUrl);
                      return URL.createObjectURL(captured);
                    });
                    return captured;
                  });
                }
                cleanupObjectUrl();
              },
              'image/jpeg',
              0.88
            );
            return;
          }
        }
      } catch {
        // Ignore frame capture errors on unsupported codecs
      }
      cleanupObjectUrl();
    };

    probeVideo.onerror = cleanupObjectUrl;
  };

  const handlePosterSelect = (file: File) => {
    const posterErr = validateSelectedPosterFile(file);
    if (posterErr) {
      setError(posterErr);
      if (posterInputRef.current) posterInputRef.current.value = '';
      return;
    }
    setError('');
    if (posterPreviewUrl) URL.revokeObjectURL(posterPreviewUrl);
    setPosterFile(file);
    setPosterPreviewUrl(URL.createObjectURL(file));
  };

  const resetForm = () => {
    if (posterPreviewUrl) URL.revokeObjectURL(posterPreviewUrl);
    clearUploadDraft();
    setUploadMediaKind(initialMediaKind);
    setUploadTarget('firebase');
    setVideoFile(null);
    setVideoDurationSec(0);
    setPosterFile(null);
    setPosterPreviewUrl('');
    setTitle('');
    setArtist('');
    setMusicSubGenre('Afrobeats');
    setGenre(initialMediaKind === 'music' ? 'Temple Music' : 'Action');
    setYear(String(new Date().getFullYear()));
    setQuality('1080p HD');
    setDuration('');
    setDirector('');
    setImdbRating('7.8');
    setCountry('Nigeria');
    setCategory(initialMediaKind === 'music' ? 'Music' : 'Movies');
    setTrailerUrl('');
    setSynopsis('');
    setUploadProgress(0);
    setIsPaused(false);
    setIsStalled(false);
    setHasSavedResume(false);
    setUploadStatusText('');
    setUploadSpeedText('');
    setError('');
  };

  const handlePauseUpload = () => {
    if (firebaseUploadRef.current) {
      firebaseUploadRef.current.pause();
      setIsPaused(true);
      setIsStalled(false);
      setHasSavedResume(true);
      setIsUploading(false);
      setUploadSpeedText('');
      setUploadStatusText('Upload paused — tap Resume Upload anytime.');
      return;
    }
    pauseControllerRef.current?.abort();
    setIsPaused(true);
    setHasSavedResume(true);
    setIsUploading(false);
    setUploadSpeedText('');
    setUploadStatusText('Upload paused — saved progress ready to resume anytime.');
  };

  const handleResumeOrRetryUpload = () => {
    if (wifiOnlyUpload && isCellularNetworkConnection()) {
      setError('Upload on Wi-Fi only is enabled. Connect to Wi-Fi or turn off the toggle to resume.');
      return;
    }
    if (firebaseUploadRef.current) {
      setError('');
      setIsStalled(false);
      setIsPaused(false);
      setIsUploading(true);
      setUploadStatusText('Resuming upload...');
      firebaseUploadRef.current.resume();
      return;
    }
    void startMovieUpload();
  };

  const handleCancelUpload = () => {
    if (firebasePosterRef.current) {
      firebasePosterRef.current.cancel();
      firebasePosterRef.current = null;
    }
    if (firebaseUploadRef.current) {
      firebaseUploadRef.current.cancel();
      firebaseUploadRef.current = null;
    }
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    pauseControllerRef.current = null;
    compressAbortRef.current?.abort();
    compressAbortRef.current = null;
    setIsUploading(false);
    setIsPaused(false);
    setIsStalled(false);
    setIsQuickCompressing(false);
    setQuickCompressPct(0);
    setHasSavedResume(false);
    setUploadProgress(0);
    setUploadSpeedText('');
    setUploadStatusText('');
    if (videoFile) {
      clearCloudinaryResumeState(videoFile);
      void getIdToken()
        .then((token) => discardSavedVaultUpload(videoFile, token))
        .catch(() => {});
    }
  };

  const handleQuickCompressAndReupload = async (preset: VideoCompressionPreset) => {
    if (!videoFile || isQuickCompressing) return;
    handleCancelUpload();
    setError('');
    setIsQuickCompressing(true);
    setQuickCompressPct(0);
    setUploadStatusText(`Compressing movie (${preset}) to upload faster...`);

    const compController = new AbortController();
    compressAbortRef.current = compController;

    try {
      const result = await compressVideoInBrowser({
        file: videoFile,
        preset,
        signal: compController.signal,
        onProgress: (pct) => setQuickCompressPct(pct),
        onStatus: (msg) => setUploadStatusText(msg),
      });
      const recQuality: MovieQuality =
        result.height <= 360 ? '360p HD' : result.height <= 480 ? '480p HD' : '720p HD';
      setVideoFile(result.file);
      setQuality(recQuality);
      setIsQuickCompressing(false);
      compressAbortRef.current = null;
      setUploadStatusText(
        `Compressed to ${formatFileSize(result.compressedSizeBytes)} (${recQuality}) — starting fast upload...`
      );
      void startMovieUpload(result.file, recQuality);
    } catch (err) {
      setIsQuickCompressing(false);
      compressAbortRef.current = null;
      setUploadStatusText('');
      if (!compController.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Could not compress movie.');
      }
    }
  };

  const appendMetadataFields = (formData: FormData, overrideQuality?: MovieQuality) => {
    const isMusicMode = uploadMediaKind === 'music';
    formData.append('title', title.trim());
    formData.append('genre', isMusicMode ? 'Temple Music' : genre);
    formData.append('category', isMusicMode ? 'Music' : category);
    formData.append('mediaKind', isMusicMode ? 'music' : 'video');
    if (isMusicMode) {
      if (artist.trim()) formData.append('artist', artist.trim());
      if (musicSubGenre.trim()) formData.append('musicGenre', musicSubGenre.trim());
    }
    formData.append('year', year.trim() || String(new Date().getFullYear()));
    formData.append('quality', overrideQuality || quality);
    formData.append('duration', duration.trim() || (isMusicMode ? '3m 30s' : '1h 45m'));
    formData.append('director', (isMusicMode ? artist.trim() : '') || director.trim() || 'TempleSolo');
    formData.append('uploader', uploader.trim() || defaultUploader || 'Community');
    formData.append('imdbRating', imdbRating.trim() || '7.8');
    if (country.trim()) formData.append('country', country.trim());
    if (trailerUrl.trim()) formData.append('trailerUrl', trailerUrl.trim());
    formData.append('synopsis', synopsis.trim());
  };

  const submitPendingUserUpload = async (params: {
    fileToUpload: File;
    downloadUrl: string;
    posterUrl: string;
    bytes: number;
    storagePath?: string;
    cloudinaryPublicId?: string;
    posterPublicId?: string;
    overrideQuality?: MovieQuality;
    derivedDuration?: string;
  }): Promise<void> => {
    if (!user) throw new Error('Please sign in before submitting.');
    const isMusicMode = uploadMediaKind === 'music';
    const cleanTitle = title.trim();
    const parsedYear = Math.min(2035, Math.max(1900, Number(year) || new Date().getFullYear()));
    const cleanDuration =
      params.derivedDuration ||
      duration.trim() ||
      (videoDurationSec > 0
        ? formatDurationSeconds(videoDurationSec)
        : isMusicMode
          ? '3m 30s'
          : '1h 45m');
    const cleanArtist =
      artist.trim() || uploader.trim() || profile?.displayName || user.displayName || 'Artist';
    const cleanDirector = (isMusicMode ? cleanArtist : '') || director.trim() || 'TempleSolo';
    const cleanUploader =
      uploader.trim() || profile?.displayName || user.displayName || defaultUploader || 'Member';
    const cleanSubGenre = musicSubGenre.trim() || 'Afrobeats';

    const validFileUrl = assertValidCloudMediaUrl(params.downloadUrl, true);
    const validCoverUrl = assertValidCloudMediaUrl(params.posterUrl, false);

    setUploadStatusText('Submitting for admin approval...');
    const sub = await createSubmission(
      {
        type: isMusicMode ? 'music' : 'movie',
        user_id: user.uid,
        user_name: cleanUploader,
        user_avatar: profile?.avatarUrl || user.photoURL || '',
        title: cleanTitle,
        artist_or_year: isMusicMode ? cleanArtist : String(parsedYear),
        description:
          synopsis.trim() ||
          (isMusicMode
            ? `${cleanTitle} by ${cleanArtist} (${cleanSubGenre}) — submitted for admin approval.`
            : `${cleanTitle} (${parsedYear}) — uploaded by ${cleanUploader} for admin approval.`),
        file_url: validFileUrl,
        cover_url: validCoverUrl,
        storage_path: params.storagePath,
        cloudinary_public_id: params.cloudinaryPublicId,
        poster_public_id: params.posterPublicId,
        music_genre: isMusicMode ? cleanSubGenre : genre,
        duration: cleanDuration,
        quality: params.overrideQuality || quality,
        country: country.trim() || undefined,
        file_name: params.fileToUpload.name || `${cleanTitle}.${isMusicMode ? 'mp3' : 'mp4'}`,
        file_size_bytes: params.bytes || params.fileToUpload.size,
        mime_type: inferMediaMimeType(params.fileToUpload),
      },
      () => getIdToken()
    );
    setUploadProgress(100);
    setUploadStatusText('Submitted, waiting for admin approval.');
    if (isMusicMode) {
      onSubmittedPendingMusic?.({
        submissionId: sub.id,
        submitterUid: sub.user_id,
        submitterName: sub.user_name,
        submitterAvatarUrl: sub.user_avatar,
        title: sub.title,
        artist: cleanArtist,
        musicGenre: cleanSubGenre,
        director: cleanDirector,
        year: parsedYear,
        duration: cleanDuration,
        quality: params.overrideQuality || quality,
        country: sub.country,
        synopsis: sub.description,
        posterUrl: validCoverUrl || '/app-icon.jpg',
        audioUrl: validFileUrl,
        fileName: sub.file_name || params.fileToUpload.name,
        fileSizeBytes: params.bytes,
        mimeType: sub.mime_type || inferMediaMimeType(params.fileToUpload),
        cloudinaryPublicId: params.cloudinaryPublicId,
        posterPublicId: params.posterPublicId,
        status: 'pending',
        createdAtMs: sub.created_at_ms,
        updatedAtMs: sub.updated_at_ms,
      });
    }
    onSubmittedPendingSubmission?.(sub);
    resetForm();
    onClose();
  };

  const uploadViaCloudinaryChunked = async (
    signal: AbortSignal,
    pauseSignal: AbortSignal,
    fileToUpload: File,
    preparedPoster: File | null,
    overrideQuality?: MovieQuality,
    token?: string
  ): Promise<Movie | null> => {
    const isMusicMode = uploadMediaKind === 'music';
    const cleanTitle = title.trim();
    const parsedYear = Math.min(2035, Math.max(1900, Number(year) || new Date().getFullYear()));
    const cleanDuration = duration.trim() || (isMusicMode ? '3m 30s' : '1h 45m');
    const cleanDirector = (isMusicMode ? artist.trim() : '') || director.trim() || 'TempleSolo';
    const cleanUploader = uploader.trim() || defaultUploader || 'TempleSolo';

    setUploadStatusText(
      isMusicMode
        ? 'Uploading cover art and Temple Music track via Cloudinary...'
        : 'Uploading poster and video via Cloudinary chunked transfer...'
    );
    const posterPromise = preparedPoster
      ? uploadToCloudinaryUnsigned(preparedPoster, {
          folder: isMusicMode ? 'temple-cinema/music-covers' : 'temple-cinema/posters',
          signal,
          pauseSignal,
          onStatus: setUploadStatusText,
          getAuthToken: (force = false) => getIdToken(force),
        }).catch((posterErr) => {
          if (
            posterErr instanceof CloudinaryUploadPausedError ||
            pauseSignal.aborted ||
            signal.aborted
          ) {
            throw posterErr;
          }
          console.warn('[UploadMovieModal] Cloudinary poster upload failed, using auto cover:', posterErr);
          return null;
        })
      : Promise.resolve(null);

    const videoPromise = uploadToCloudinaryUnsigned(fileToUpload, {
      folder: isMusicMode ? 'temple-cinema/music' : 'temple-cinema/videos',
      signal,
      pauseSignal,
      getAuthToken: (force = false) => getIdToken(force),
      onProgress: (pct) => setUploadProgress(Math.min(99, pct)),
      onStatus: setUploadStatusText,
      onStats: (stats) => setUploadSpeedText(formatUploadTelemetry(stats)),
    });

    const [pRes, vRes] = await Promise.all([posterPromise, videoPromise]);
    const autoPosterUrl = !isMusicMode ? getCloudinaryAutoPosterUrl(vRes.secure_url) : null;
    const posterUrl =
      pRes?.secure_url ||
      autoPosterUrl ||
      (isMusicMode ? '/app-icon.jpg' : '/storage/posters/midnight_meridian_poster.jpg');
    const posterPublicId = pRes?.public_id;

    const finalDuration =
      duration.trim() ||
      (vRes.duration && Number.isFinite(vRes.duration)
        ? formatDurationSeconds(vRes.duration)
        : cleanDuration);

    if (!isAdmin) {
      await submitPendingUserUpload({
        fileToUpload,
        downloadUrl: vRes.secure_url,
        posterUrl,
        bytes: vRes.bytes || fileToUpload.size,
        storagePath: `cloudinary/${vRes.public_id}`.slice(0, 400),
        cloudinaryPublicId: vRes.public_id,
        posterPublicId,
        overrideQuality,
        derivedDuration: finalDuration,
      });
      return null;
    }

    const draftMovie: Movie = {
      id: `movie-cld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle,
      genre: isMusicMode ? 'Temple Music' : genre,
      category: isMusicMode ? 'Music' : category,
      mediaKind: isMusicMode ? 'music' : 'video',
      ...(isMusicMode && artist.trim() ? { artist: artist.trim() } : {}),
      ...(isMusicMode && musicSubGenre.trim() ? { musicGenre: musicSubGenre.trim() } : {}),
      country: country.trim() || undefined,
      year: parsedYear,
      duration: finalDuration,
      quality: overrideQuality || quality,
      director: cleanDirector,
      uploader: cleanUploader,
      synopsis:
        synopsis.trim() ||
        (isMusicMode
          ? `${cleanTitle} by ${cleanDirector} — uploaded to Temple Music vault.`
          : `${cleanTitle} (${parsedYear}) — uploaded to Temple Cinema vault.`),
      imdbRating: Number.isFinite(Number(imdbRating))
        ? Math.round(Math.min(10, Math.max(1, Number(imdbRating))) * 10) / 10
        : 7.8,
      ageRating: '16+',
      posterUrl,
      backdropUrl: posterUrl,
      ...(trailerUrl.trim() ? { trailerUrl: trailerUrl.trim() } : {}),
      videoUrl: vRes.secure_url,
      fileName: fileToUpload.name || `${cleanTitle}.${isMusicMode ? 'mp3' : 'mp4'}`,
      fileSizeBytes: vRes.bytes || fileToUpload.size,
      mimeType: inferMediaMimeType(fileToUpload),
      downloads: 0,
      featured: false,
      isSeeded: false,
      ...(user?.uid ? { ownerUid: user.uid } : {}),
      cloudinaryPublicId: vRes.public_id,
      posterPublicId,
      videoPublicId: vRes.public_id,
      cloudinaryUploaded: true,
      createdAt: new Date().toISOString(),
    };

    try {
      const activeToken = token || (await getIdToken());
      if (activeToken) {
        const regRes = await fetch(resolveApiUrl('/api/movies/cloudinary'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${activeToken}`,
          },
          body: JSON.stringify(draftMovie),
        });
        if (regRes.ok) {
          const regData = await safeReadJson<{ movie?: Movie }>(regRes);
          if (regData?.movie) {
            return {
              ...regData.movie,
              ownerUid: regData.movie.ownerUid || draftMovie.ownerUid,
            };
          }
        }
      }
    } catch {
      // Static CDN deploy keeps movie synced via Firestore client SDK
    }

    return draftMovie;
  };

  const handleSaveCloudSetup = () => {
    const cleanCloud = normalizeCloudName(cloudNameInput);
    const cleanPreset = cloudPresetInput.trim();
    if (!cleanCloud || !cleanPreset) {
      setError('Enter both your public Cloudinary Cloud Name and Unsigned Upload Preset.');
      return;
    }
    saveLocalCloudinaryConfig(cleanCloud, cleanPreset);
    setCloudConfig(getCloudinaryConfig());
    setUploadTarget('cloudinary');
    setNeedsCloudSetup(false);
    setError('');
  };

  const uploadViaFirebaseStorage = async (
    fileToUpload: File,
    preparedPoster: File | null,
    signal: AbortSignal,
    overrideQuality?: MovieQuality,
    token?: string
  ): Promise<void> => {
    if (!user) {
      throw new Error('Please sign in before uploading.');
    }
    const isMusicMode = uploadMediaKind === 'music';
    const cleanTitle = title.trim();
    const parsedYear = Math.min(2035, Math.max(1900, Number(year) || new Date().getFullYear()));
    const cleanDuration =
      duration.trim() ||
      (videoDurationSec > 0
        ? formatDurationSeconds(videoDurationSec)
        : isMusicMode
          ? '3m 30s'
          : '1h 45m');
    const cleanArtist =
      artist.trim() || uploader.trim() || profile?.displayName || user.displayName || 'Artist';
    const cleanDirector = (isMusicMode ? cleanArtist : '') || director.trim() || 'TempleSolo';
    const cleanUploader =
      uploader.trim() || profile?.displayName || user.displayName || defaultUploader || 'Member';

    let posterUrl = isMusicMode
      ? '/app-icon.jpg'
      : '/storage/posters/midnight_meridian_poster.jpg';

    if (preparedPoster) {
      setUploadStatusText(isMusicMode ? 'Uploading cover art...' : 'Uploading poster image...');
      const posterTask = startResumableMovieUpload({
        uid: user.uid,
        file: preparedPoster,
        folderPrefix: 'uploads/posters',
        signal,
        onProgress: () => {},
      });
      firebasePosterRef.current = posterTask;
      try {
        const posterResult = await posterTask.promise;
        posterUrl = posterResult.downloadUrl;
      } catch (posterErr) {
        const code = (posterErr as { code?: string } | undefined)?.code;
        if (signal.aborted || code === 'storage/canceled') {
          throw posterErr;
        }
        console.warn('[UploadMovieModal] Poster upload to Cloud Storage failed, falling back:', posterErr);
        const cfg = await hydrateCloudinaryConfigFromServer();
        if (cfg.isConfigured) {
          try {
            const cldPoster = await uploadToCloudinaryUnsigned(preparedPoster, {
              folder: isMusicMode ? 'temple-cinema/music-covers' : 'temple-cinema/posters',
              signal,
              getAuthToken: (force = false) => getIdToken(force),
            });
            posterUrl = cldPoster.secure_url;
          } catch {
            // Keep default cover art if fallback fails
          }
        }
      } finally {
        firebasePosterRef.current = null;
      }
    }

    setUploadStatusText(
      isMusicMode
        ? 'Uploading music track to cloud storage...'
        : 'Uploading movie to cloud storage...'
    );

    const handleProgress = (prog: ResumableUploadProgress) => {
      setUploadProgress(prog.pct);
      const byteLabel = `${formatFileSize(prog.bytesTransferred)} / ${formatFileSize(prog.totalBytes)}`;
      const speedLabel = prog.speedBps > 0 ? ` · ${formatFileSize(prog.speedBps)}/s` : '';
      const etaLabel =
        prog.etaSeconds !== null && prog.etaSeconds > 0 ? ` · ~${prog.etaSeconds}s left` : '';
      setUploadSpeedText(`${byteLabel}${speedLabel}${etaLabel}`);

      if (prog.status === 'stalled') {
        setIsStalled(true);
        setIsPaused(true);
        setIsUploading(false);
        setUploadStatusText('Upload stalled. Tap to retry.');
      } else if (prog.status === 'paused') {
        setIsPaused(true);
        setIsUploading(false);
        setUploadStatusText(prog.errorMessage || 'Upload paused — tap Resume Upload anytime.');
      } else if (prog.status === 'running') {
        setIsStalled(false);
        setIsPaused(false);
        setIsUploading(true);
      }
    };

    const controller = startResumableMovieUpload({
      uid: user.uid,
      file: fileToUpload,
      folderPrefix: isMusicMode ? 'uploads/music' : 'uploads/movies',
      signal,
      onProgress: handleProgress,
    });
    firebaseUploadRef.current = controller;

    const uploadRes = await controller.promise.finally(() => {
      firebaseUploadRef.current = null;
    });
    setIsStalled(false);

    if (!isAdmin) {
      await submitPendingUserUpload({
        fileToUpload,
        downloadUrl: uploadRes.downloadUrl,
        posterUrl,
        bytes: uploadRes.bytes,
        storagePath: uploadRes.storagePath,
        overrideQuality,
      });
      return;
    }

    const draftMovie: Movie = {
      id: `movie-fb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle,
      genre: isMusicMode ? 'Temple Music' : genre,
      category: isMusicMode ? 'Music' : category,
      mediaKind: isMusicMode ? 'music' : 'video',
      ...(isMusicMode && artist.trim() ? { artist: artist.trim() } : {}),
      ...(isMusicMode && musicSubGenre.trim() ? { musicGenre: musicSubGenre.trim() } : {}),
      country: country.trim() || undefined,
      year: parsedYear,
      duration: cleanDuration,
      quality: overrideQuality || quality,
      director: cleanDirector,
      uploader: cleanUploader,
      synopsis:
        synopsis.trim() ||
        (isMusicMode
          ? `${cleanTitle} by ${cleanDirector} — uploaded to Temple Music vault.`
          : `${cleanTitle} (${parsedYear}) — uploaded to Temple Cinema vault.`),
      imdbRating: Number.isFinite(Number(imdbRating))
        ? Math.round(Math.min(10, Math.max(1, Number(imdbRating))) * 10) / 10
        : 7.8,
      ageRating: '16+',
      posterUrl,
      backdropUrl: posterUrl,
      ...(trailerUrl.trim() ? { trailerUrl: trailerUrl.trim() } : {}),
      videoUrl: uploadRes.downloadUrl,
      fileName: fileToUpload.name || `${cleanTitle}.${isMusicMode ? 'mp3' : 'mp4'}`,
      fileSizeBytes: uploadRes.bytes || fileToUpload.size,
      mimeType: inferMediaMimeType(fileToUpload),
      downloads: 0,
      featured: false,
      isSeeded: false,
      cloudinaryUploaded: false,
      ...(user?.uid ? { ownerUid: user.uid } : {}),
      createdAt: new Date().toISOString(),
    };

    let publishedMovie = draftMovie;
    try {
      const activeToken = token || (await getIdToken());
      if (activeToken) {
        const regRes = await fetch(resolveApiUrl('/api/movies/cloudinary'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${activeToken}`,
          },
          body: JSON.stringify({ ...draftMovie, cloudinaryUploaded: false }),
        });
        if (regRes.ok) {
          const regData = await safeReadJson<{ movie?: Movie }>(regRes);
          if (regData?.movie) {
            publishedMovie = {
              ...regData.movie,
              ownerUid: regData.movie.ownerUid || draftMovie.ownerUid,
            };
          }
        }
      }
    } catch {
      // Static deploy persists movie directly via Firestore
    }

    setUploadProgress(100);
    setUploadStatusText('Upload complete!');
    onUploaded(publishedMovie);
    resetForm();
    onClose();
  };

  const startMovieUpload = async (overrideVideo?: File, overrideQuality?: MovieQuality) => {
    const activeVideo = overrideVideo || videoFile;
    const isMusicMode = uploadMediaKind === 'music';

    if (wifiOnlyUpload && isCellularNetworkConnection()) {
      setError('Upload on Wi-Fi only is enabled while you are on cellular data. Connect to Wi-Fi or turn off Wi-Fi only.');
      return;
    }

    if (!activeVideo) {
      setError(
        isMusicMode
          ? 'Please choose a song or music video file (MP3, M4A, WAV, FLAC, OGG, or MP4).'
          : 'Please choose a video file to upload.'
      );
      return;
    }
    if (activeVideo.size > MAX_MOVIE_UPLOAD_BYTES) {
      setError(`Selected file exceeds the ${formatFileSize(MAX_MOVIE_UPLOAD_BYTES)} maximum limit.`);
      return;
    }
    const videoValidationErr = validateSelectedVideoFile(activeVideo);
    if (videoValidationErr) {
      setError(videoValidationErr);
      return;
    }
    if (!title.trim()) {
      setError(isMusicMode ? 'Please enter a song title.' : 'Please enter a movie title.');
      return;
    }
    if (trailerUrl.trim() && !/^https?:\/\//i.test(trailerUrl.trim())) {
      setError('Trailer URL must start with http:// or https://.');
      return;
    }

    const token = await getIdToken();
    if (!user || !token) {
      setError('Please sign in to upload movies or music.');
      return;
    }

    const resuming = !overrideVideo && (isPaused || hasSavedResume);
    const savedCldResume = !overrideVideo ? readCloudinaryResumeState(activeVideo) : null;
    setError('');
    setIsStalled(false);
    setIsUploading(true);
    setIsPaused(false);
    if (!resuming) {
      setUploadProgress(0);
    }
    setUploadStatusText(
      resuming && savedCldResume && savedCldResume.nextChunkIndex > 0
        ? `Resuming Cloudinary chunk ${savedCldResume.nextChunkIndex + 1}/${savedCldResume.totalChunks}...`
        : resuming
          ? 'Resuming upload from saved parts...'
          : 'Preparing upload...'
    );
    setUploadSpeedText('');

    const controller = new AbortController();
    const pauseController = new AbortController();
    abortControllerRef.current = controller;
    pauseControllerRef.current = pauseController;

    // Request Screen Wake Lock so mobile devices stay awake during large uploads
    let wakeLock: { release?: () => Promise<void> } | null = null;
    try {
      const navWithWake = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release?: () => Promise<void> }> };
      };
      if (navWithWake.wakeLock) {
        wakeLock = await navWithWake.wakeLock.request('screen').catch(() => null);
      }
    } catch {
      wakeLock = null;
    }

    let preparedPoster: File | null = null;

    const isPauseOrAbort = (err: unknown) =>
      err instanceof UploadPausedError ||
      err instanceof CloudinaryUploadPausedError ||
      pauseController.signal.aborted ||
      controller.signal.aborted ||
      (err as { code?: string } | undefined)?.code === 'storage/canceled';

    try {
      preparedPoster = posterFile
        ? await compressPosterIfNeeded(posterFile, 280 * 1024, true)
        : null;

      const isOverCloudinaryLimit = activeVideo.size > CLOUDINARY_FREE_VIDEO_LIMIT_BYTES;

      if (!isAdmin) {
        try {
          await uploadViaFirebaseStorage(
            activeVideo,
            preparedPoster,
            controller.signal,
            overrideQuality,
            token
          );
          return;
        } catch (fbErr) {
          if (isPauseOrAbort(fbErr)) throw fbErr;
          if (!isOverCloudinaryLimit) {
            const refreshed = await hydrateCloudinaryConfigFromServer();
            setCloudConfig(refreshed);
            if (refreshed.isConfigured) {
              setUploadProgress(0);
              setUploadStatusText('Cloud Storage unavailable — switching automatically to Cloudinary...');
              await uploadViaCloudinaryChunked(
                controller.signal,
                pauseController.signal,
                activeVideo,
                preparedPoster,
                overrideQuality,
                token
              );
              return;
            }
          }
          throw fbErr;
        }
      }

      if (uploadTarget === 'firebase') {
        try {
          await uploadViaFirebaseStorage(
            activeVideo,
            preparedPoster,
            controller.signal,
            overrideQuality,
            token
          );
          return;
        } catch (fbErr) {
          if (isPauseOrAbort(fbErr)) throw fbErr;
          console.warn('[UploadMovieModal] Cloud Storage upload failed, trying fallback:', fbErr);
          if (!isOverCloudinaryLimit) {
            const cfg = await hydrateCloudinaryConfigFromServer();
            setCloudConfig(cfg);
            if (cfg.isConfigured) {
              setUploadTarget('cloudinary');
              setUploadProgress(0);
              setUploadStatusText('Cloud Storage unavailable — switching automatically to Cloudinary...');
              try {
                const cloudMovie = await uploadViaCloudinaryChunked(
                  controller.signal,
                  pauseController.signal,
                  activeVideo,
                  preparedPoster,
                  overrideQuality,
                  token
                );
                if (cloudMovie) {
                  setUploadProgress(100);
                  setUploadStatusText('Upload complete!');
                  onUploaded(cloudMovie);
                  resetForm();
                  onClose();
                }
                return;
              } catch (cldErr) {
                if (isPauseOrAbort(cldErr)) throw cldErr;
              }
            }
          }

          try {
            setUploadTarget('server');
            setUploadProgress(0);
            setUploadStatusText('Switching automatically to Temple Vault Server...');
            const vaultMovie = await uploadMovieToVaultServer({
              videoFile: activeVideo,
              posterFile: preparedPoster,
              appendMetadata: (fd) => appendMetadataFields(fd, overrideQuality),
              initialToken: token,
              refreshToken: () => getIdToken(true),
              signal: controller.signal,
              pauseSignal: pauseController.signal,
              onProgress: setUploadProgress,
              onStatus: setUploadStatusText,
              onStats: (stats) => setUploadSpeedText(formatUploadTelemetry(stats)),
            });
            setUploadProgress(100);
            setUploadStatusText('Upload complete!');
            onUploaded(vaultMovie);
            resetForm();
            onClose();
            return;
          } catch (vaultErr) {
            if (isPauseOrAbort(vaultErr)) throw vaultErr;
            if (vaultErr instanceof StaticHostUploadError) throw fbErr;
            throw vaultErr;
          }
        }
      }

      const preferCloudinary = uploadTarget === 'cloudinary' && !isOverCloudinaryLimit;

      if (preferCloudinary) {
        const refreshedCloud = await hydrateCloudinaryConfigFromServer();
        setCloudConfig(refreshedCloud);
        if (!refreshedCloud.isConfigured) {
          setNeedsCloudSetup(true);
          setError(
            'Enter your public Cloudinary Cloud Name and Unsigned Upload Preset below, or switch Upload Destination to Cloud Storage (2 GB).'
          );
          return;
        }
        try {
          const cloudMovie = await uploadViaCloudinaryChunked(
            controller.signal,
            pauseController.signal,
            activeVideo,
            preparedPoster,
            overrideQuality,
            token
          );
          if (cloudMovie) {
            setUploadProgress(100);
            setUploadStatusText('Upload complete!');
            onUploaded(cloudMovie);
            resetForm();
            onClose();
          }
          return;
        } catch (cloudErr) {
          if (isPauseOrAbort(cloudErr)) throw cloudErr;
          setUploadProgress(0);
          setUploadStatusText(
            cloudErr instanceof CloudinaryStorageRejectedError
              ? 'Cloudinary limit reached — switching automatically to Cloud Storage...'
              : 'Cloudinary upload interrupted — switching automatically to Cloud Storage...'
          );
          try {
            await uploadViaFirebaseStorage(
              activeVideo,
              preparedPoster,
              controller.signal,
              overrideQuality,
              token
            );
            return;
          } catch (fbFallbackErr) {
            if (isPauseOrAbort(fbFallbackErr)) throw fbFallbackErr;
            const serverMovie = await uploadMovieToVaultServer({
              videoFile: activeVideo,
              posterFile: preparedPoster,
              appendMetadata: (fd) => appendMetadataFields(fd, overrideQuality),
              initialToken: token,
              refreshToken: () => getIdToken(true),
              signal: controller.signal,
              pauseSignal: pauseController.signal,
              onProgress: setUploadProgress,
              onStatus: setUploadStatusText,
              onStats: (stats) => setUploadSpeedText(formatUploadTelemetry(stats)),
            });
            setUploadProgress(100);
            setUploadStatusText('Upload complete!');
            onUploaded(serverMovie);
            resetForm();
            onClose();
            return;
          }
        }
      }

      const movie = await uploadMovieToVaultServer({
        videoFile: activeVideo,
        posterFile: preparedPoster,
        appendMetadata: (fd) => appendMetadataFields(fd, overrideQuality),
        initialToken: token,
        refreshToken: () => getIdToken(true),
        signal: controller.signal,
        pauseSignal: pauseController.signal,
        onProgress: setUploadProgress,
        onStatus: setUploadStatusText,
        onStats: (stats) => setUploadSpeedText(formatUploadTelemetry(stats)),
      });

      setUploadProgress(100);
      setUploadStatusText('Upload complete!');
      onUploaded(movie);
      resetForm();
      onClose();
    } catch (err) {
      if (
        err instanceof UploadPausedError ||
        err instanceof CloudinaryUploadPausedError ||
        pauseController.signal.aborted
      ) {
        setIsPaused(true);
        setHasSavedResume(true);
        setError('');
        setUploadStatusText(
          `Upload paused at ${uploadProgress}% — saved parts ready to resume anytime.`
        );
        return;
      }

      if (err instanceof StaticHostUploadError) {
        try {
          setUploadTarget('firebase');
          setUploadProgress(0);
          setUploadStatusText('Vault server unavailable — switching automatically to Cloud Storage (2 GB)...');
          await uploadViaFirebaseStorage(
            activeVideo,
            preparedPoster,
            controller.signal,
            overrideQuality,
            token
          );
          return;
        } catch (fbErr) {
          if (isPauseOrAbort(fbErr)) throw fbErr;
          if (activeVideo.size > CLOUDINARY_FREE_VIDEO_LIMIT_BYTES) {
            setError(
              'Files over 100 MB require Cloud Storage or Temple Vault Server. Use "Compress Movie (Fit < 95 MB)" below or verify your connection.'
            );
            return;
          }
          const cloudCfg = await hydrateCloudinaryConfigFromServer();
          if (cloudCfg.isConfigured) {
            try {
              const cloudMovie = await uploadViaCloudinaryChunked(
                controller.signal,
                pauseController.signal,
                activeVideo,
                preparedPoster,
                overrideQuality,
                token
              );
              if (cloudMovie) {
                setUploadProgress(100);
                setUploadStatusText('Upload complete!');
                onUploaded(cloudMovie);
                resetForm();
                onClose();
              }
              return;
            } catch (cloudErr) {
              setError(
                cloudErr instanceof Error
                  ? cloudErr.message
                  : 'Cloudinary fallback failed. Please try again.'
              );
              return;
            }
          } else {
            setNeedsCloudSetup(true);
            setError(
              'This host has no Node upload backend at /api/movies. Enter your public Cloudinary Cloud Name & Unsigned Upload Preset below to upload directly.'
            );
            return;
          }
        }
      }

      if (
        controller.signal.aborted ||
        (err as { code?: string } | undefined)?.code === 'storage/canceled'
      ) {
        setError('');
        setUploadStatusText('');
        return;
      }

      console.error('[UploadMovieModal] Upload failed:', err);
      setError(err instanceof Error ? err.message : 'Movie upload failed. Please try again.');
    } finally {
      abortControllerRef.current = null;
      pauseControllerRef.current = null;
      setIsUploading(false);
      setUploadSpeedText('');
      try {
        await wakeLock?.release?.();
      } catch {
        // Ignore WakeLock release errors
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void startMovieUpload();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#050507]/95 md:bg-[#050507]/85 md:backdrop-blur-md p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
    >
      <div className="studio-glass animate-studio-rise w-full max-w-2xl rounded-2xl overflow-hidden my-auto">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-white/10 bg-[#050507]/90 px-6 py-4">
          <div>
            <h2
              id="upload-modal-title"
              className="font-display text-lg font-semibold text-[#FAFAFA]"
            >
              {!isAdmin
                ? uploadMediaKind === 'music'
                  ? 'Upload Music (Admin Approval Required)'
                  : 'Upload Movie (Admin Approval Required)'
                : uploadMediaKind === 'music'
                  ? 'Upload Temple Music to templesolosmovies.com'
                  : 'Upload Movie to templesolosmovies.com'}
            </h2>
            <p className="text-xs text-[#A1A1AA] mt-0.5">
              {!isAdmin
                ? 'Submit movies or music up to 2 GB via resumable cloud upload. Status stays Pending until approved by an admin.'
                : uploadMediaKind === 'music'
                  ? 'Upload full songs or music videos (MP3, M4A, WAV, FLAC, MP4) into your Temple Music genre.'
                  : 'Add a movie file (MP4, WEBM, MKV, MOV up to 2 GB) for streaming and download.'}
            </p>
          </div>

          <button
            type="button"
            disabled={isUploading}
            onClick={onClose}
            aria-label="Close upload modal"
            className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] disabled:opacity-40 cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {!isAdmin && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
              <strong className="text-[#E5A93B]">Admin Approval Queue:</strong> Movie and music uploads go into your <strong>Pending</strong> queue until reviewed and approved by an admin.
            </div>
          )}

          {(isLowDataActive || isCellular) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5A93B]/35 bg-[#E5A93B]/10 px-4 py-3 text-xs">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <Wifi className="h-4 w-4 text-[#E5A93B] shrink-0 mt-0.5" aria-hidden="true" />
                <span className="text-[#F5C563]">
                  {isLowDataActive
                    ? `Low Data Mode active (${connectionLabel}). Large video uploads use significant data.`
                    : 'Cellular connection detected. Large movie uploads may incur carrier data charges.'}
                </span>
              </div>
              <label className="min-h-[48px] inline-flex items-center gap-2 rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs font-medium text-[#FAFAFA] cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={wifiOnlyUpload}
                  onChange={(e) => setWifiOnlyUpload(e.target.checked)}
                  className="h-4 w-4 accent-[#E5A93B]"
                />
                <span>Upload on Wi-Fi only</span>
              </label>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {needsCloudSetup && (
            <div className="rounded-lg border border-[#E5A93B]/45 bg-[#09090B] p-3.5 space-y-2.5 text-xs">
              <p className="font-semibold text-[#E5A93B]">
                Direct Cloudinary Setup (Unsigned Preset Only — No API Key Required)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={cloudNameInput}
                  onChange={(e) => setCloudNameInput(e.target.value)}
                  placeholder="Cloud Name (e.g. my-cinema)"
                  aria-label="Cloudinary Cloud Name"
                  className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                />
                <input
                  type="text"
                  value={cloudPresetInput}
                  onChange={(e) => setCloudPresetInput(e.target.value)}
                  placeholder="Unsigned Upload Preset"
                  aria-label="Cloudinary Unsigned Upload Preset"
                  className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSaveCloudSetup}
                  className="studio-btn-gold min-h-[44px] rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  Save &amp; Continue Upload
                </button>
              </div>
            </div>
          )}

          {/* Upload Type Selector: Movie / Video vs Temple Music */}
          <div>
            <span className="block text-xs font-medium text-[#D4D4D8] mb-2">
              Upload Type
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => handleSelectUploadMediaKind('video')}
                className={`min-h-[48px] flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                  uploadMediaKind === 'video'
                    ? 'studio-btn-gold border-transparent'
                    : 'border-white/10 bg-[#050507] text-[#D4D4D8] hover:border-[#E6A93C]/60'
                }`}
              >
                <Film className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Movie / Video</span>
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => handleSelectUploadMediaKind('music')}
                className={`min-h-[48px] flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                  uploadMediaKind === 'music'
                    ? 'studio-btn-gold border-transparent'
                    : 'border-white/10 bg-[#050507] text-[#D4D4D8] hover:border-[#E6A93C]/60'
                }`}
              >
                <Music2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Temple Music</span>
              </button>
            </div>
          </div>

          {/* Destination Selector: Admin can pick Cloud Storage vs Cloudinary vs Vault Server */}
          {isAdmin && (
            <div className="studio-card rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#D4D4D8]">Upload Destination</span>
                <div className="grid grid-cols-3 gap-2 rounded-lg border border-white/10 bg-[#050507] p-1">
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => setUploadTarget('firebase')}
                    className={`min-h-[48px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      uploadTarget === 'firebase'
                        ? 'studio-btn-gold font-semibold'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    Cloud Storage (2 GB)
                  </button>
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => {
                      setUploadTarget('cloudinary');
                      if (!cloudConfig.isConfigured) setNeedsCloudSetup(true);
                    }}
                    className={`min-h-[48px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      uploadTarget === 'cloudinary'
                        ? 'studio-btn-gold font-semibold'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    Cloudinary (100 MB)
                  </button>
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => setUploadTarget('server')}
                    className={`min-h-[48px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      uploadTarget === 'server'
                        ? 'studio-btn-gold font-semibold'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    Vault Server
                  </button>
                </div>
              </div>
              {uploadTarget === 'cloudinary' && cloudConfig.isConfigured && (
                <div className="flex items-center justify-between text-[11px] font-mono text-[#A1A1AA]">
                  <span>
                    Cloud: <strong className="text-[#E6A93C]">{cloudConfig.cloudName}</strong>
                    {cloudConfig.uploadPreset ? ` · Preset: ${cloudConfig.uploadPreset}` : ' · Signed Admin Upload'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setNeedsCloudSetup((v) => !v)}
                    className="min-h-[44px] px-2 text-[#71717A] hover:text-[#E6A93C] cursor-pointer"
                  >
                    {needsCloudSetup ? 'Hide setup' : 'Edit preset'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Media File Dropzone */}
          <div>
            <label className="block text-xs font-medium text-[#D4D4D8] mb-2">
              {uploadMediaKind === 'music'
                ? 'Music Audio or Video File (MP3, M4A, AAC, WAV, FLAC, MP4)'
                : 'Movie Video File (MP4, WEBM, MKV, MOV)'}
            </label>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!isUploading) setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (isUploading) return;
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) inspectVideoFile(dropped);
              }}
              onClick={() => !isUploading && videoInputRef.current?.click()}
              className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-7 text-center transition-colors cursor-pointer ${
                isDragging
                  ? 'border-[#E5A93B] bg-[#E5A93B]/10'
                  : videoFile
                  ? 'border-emerald-500/50 bg-[#18181B]'
                  : 'border-[#3F3F46] bg-[#09090B] hover:border-[#E5A93B]'
              }`}
            >
              <input
                ref={videoInputRef}
                type="file"
                accept={
                  uploadMediaKind === 'music'
                    ? 'audio/*,.mp3,.m4a,.m4b,.m4r,.aac,.wav,.ogg,.oga,.flac,.opus,.wma,.weba,.amr,.aif,.aiff,.caf,.mpga,video/*,.mp4,.webm,.mkv,.mov'
                    : 'video/*,.mp4,.webm,.mkv,.mov,.m4v,.3gp,.3g2,.avi,.mpeg,.mpg,.ts,.mts,.m2ts,audio/*,.mp3,.m4a,.aac,.wav,.ogg,.flac'
                }
                className="hidden"
                onChange={(e) => {
                  const selected = e.target.files?.[0];
                  e.currentTarget.value = '';
                  if (selected) inspectVideoFile(selected);
                }}
              />

              {videoFile ? (
                <>
                  <CheckCircle2
                    className="h-7 w-7 text-emerald-400 mb-2"
                    aria-hidden="true"
                  />
                  <p className="text-sm font-medium text-[#FAFAFA] break-all">
                    {videoFile.name}
                  </p>
                  <p className="text-xs font-mono tabular-nums text-[#A1A1AA] mt-1">
                    {formatFileSize(videoFile.size)} · Click to choose a different {isAudioSelected ? 'song' : 'file'}
                  </p>
                </>
              ) : (
                <>
                  {uploadMediaKind === 'music' ? (
                    <Music2 className="h-7 w-7 text-[#E5A93B] mb-2" aria-hidden="true" />
                  ) : (
                    <Upload className="h-7 w-7 text-[#E5A93B] mb-2" aria-hidden="true" />
                  )}
                  <p className="text-sm font-medium text-[#FAFAFA]">
                    {uploadMediaKind === 'music'
                      ? 'Drop a music file here, or click to browse'
                      : 'Drop a video file here, or click to browse'}
                  </p>
                  <p className="text-xs text-[#71717A] mt-1">
                    {uploadMediaKind === 'music'
                      ? 'MP3, M4A, AAC, WAV, OGG, FLAC, or MP4 · Full song upload up to 2 GB'
                      : 'MP4, WEBM, MKV, or MOV · Chunked transfer supports up to 2 GB'}
                  </p>
                </>
              )}
            </div>

            {videoFile && videoFile.size > CLOUDINARY_FREE_VIDEO_LIMIT_BYTES && (
              <div className="mt-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-100">
                Over 100 MB detected (<strong>{formatFileSize(videoFile.size)}</strong>) — routed to <strong>Temple Vault Server</strong> (up to 2 GB, pause &amp; resume anytime) and synced across all domains via Cloud Firestore.
              </div>
            )}

            <p className="mt-2 text-[11px] text-[#71717A]">
              All published titles sync in real time across every domain via Cloud Firestore. Files up to 100 MB upload directly via Cloudinary adaptive chunking (5–8 MB chunks with automatic unstable-network retries &amp; pause/resume); files up to 2 GB automatically overflow to Temple Vault Server.
            </p>

            {videoFile && isAudioSelected ? (
              <div className="mt-3 rounded-xl border border-emerald-500/35 bg-[#09090B] px-3.5 py-2.5 flex items-center gap-3">
                <Music2 className="h-4 w-4 text-[#E5A93B] shrink-0" aria-hidden="true" />
                <span className="text-xs font-medium text-[#D4D4D8]">
                  Audio track ready for Temple Music — users can search and listen to the full song.
                </span>
              </div>
            ) : videoFile ? (
              <div className="mt-3">
                <VideoCompressPanel
                  videoFile={videoFile}
                  durationSec={videoDurationSec}
                  disabled={isUploading}
                  isUploading={isUploading || isPaused}
                  onPauseOrAbortForCompress={handleCancelUpload}
                  onCompressedFile={(compressedFile, recommendedQuality, autoUpload) => {
                    setVideoFile(compressedFile);
                    setQuality(recommendedQuality);
                    setUploadProgress(0);
                    setIsPaused(false);
                    setHasSavedResume(false);
                    setError('');
                    if (autoUpload) {
                      setUploadStatusText(
                        `Compressed to ${formatFileSize(compressedFile.size)} (${recommendedQuality}) — restarting faster upload...`
                      );
                      void startMovieUpload(compressedFile, recommendedQuality);
                    } else {
                      setUploadStatusText(
                        `Compressed to ${formatFileSize(compressedFile.size)} (${recommendedQuality})`
                      );
                    }
                  }}
                  onRestoreOriginal={(originalFile) => {
                    setVideoFile(originalFile);
                    setUploadProgress(0);
                    setUploadStatusText('');
                  }}
                />
              </div>
            ) : (
              <p className="mt-2 text-[11px] text-[#A1A1AA]">
                Built-in <strong className="text-[#E5A93B]">Compress Movie (360p Fastest / 480p / Fit &lt; 95 MB)</strong> lets you reduce size before or during upload for much faster speed.
              </p>
            )}
          </div>

          {/* Title & Poster */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2 space-y-4">
              <div>
                <label
                  htmlFor="movie-title"
                  className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                >
                  {uploadMediaKind === 'music' ? 'Song / Track Title' : 'Movie Title'}
                </label>
                <input
                  id="movie-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={uploadMediaKind === 'music' ? 'e.g. Temple Worship Anthem' : 'e.g. The Last Horizon'}
                  className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                />
              </div>

              {uploadMediaKind === 'music' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="music-artist"
                      className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                    >
                      Artist / Singer
                    </label>
                    <input
                      id="music-artist"
                      type="text"
                      value={artist}
                      onChange={(e) => setArtist(e.target.value)}
                      placeholder="e.g. TempleSolo"
                      className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="music-style"
                      className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                    >
                      Music Style
                    </label>
                    <select
                      id="music-style"
                      value={musicSubGenre}
                      onChange={(e) => setMusicSubGenre(e.target.value)}
                      className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                    >
                      {TEMPLE_MUSIC_SUBGENRES.map((style) => (
                        <option key={style} value={style}>
                          {style}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="movie-genre"
                      className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                    >
                      Genre
                    </label>
                    <select
                      id="movie-genre"
                      value={genre}
                      onChange={(e) => setGenre(e.target.value as MovieGenre)}
                      className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                    >
                      {GENRES.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="movie-quality"
                      className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                    >
                      Quality
                    </label>
                    <select
                      id="movie-quality"
                      value={quality}
                      onChange={(e) => setQuality(e.target.value as MovieQuality)}
                      className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                    >
                      {QUALITIES.map((q) => (
                        <option key={q} value={q}>
                          {q}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* Optional Poster / Cover Art Box */}
            <div>
              <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                {uploadMediaKind === 'music' ? 'Cover Art (Optional)' : 'Poster Cover (Optional)'}
              </label>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isUploading) setIsDraggingPoster(true);
                }}
                onDragLeave={() => setIsDraggingPoster(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingPoster(false);
                  if (isUploading) return;
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped) handlePosterSelect(dropped);
                }}
                onClick={() => !isUploading && posterInputRef.current?.click()}
                className={`relative flex aspect-[3/4] max-h-36 sm:max-h-full w-full flex-col items-center justify-center overflow-hidden rounded-lg border border-dashed transition-colors cursor-pointer ${
                  isDraggingPoster
                    ? 'border-[#E6A93C] bg-[#E6A93C]/10'
                    : 'border-white/15 bg-[#050507] hover:border-[#E6A93C]'
                }`}
              >
                <input
                  ref={posterInputRef}
                  type="file"
                  accept="image/*,.jpg,.jpeg,.png,.webp,.gif,.avif"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.currentTarget.value = '';
                    if (f) handlePosterSelect(f);
                  }}
                />
                {posterPreviewUrl ? (
                  <img
                    src={posterPreviewUrl}
                    alt="Selected poster preview"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="p-3 text-center">
                    <ImageIcon
                      className="mx-auto h-5 w-5 text-[#71717A] mb-1"
                      aria-hidden="true"
                    />
                    <span className="block text-[11px] text-[#71717A]">
                      {uploadMediaKind === 'music'
                        ? 'Drop or tap cover art'
                        : 'Auto-captured or drop JPG/PNG'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Year, Runtime, Director, IMDb, Uploader */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <label
                htmlFor="movie-year"
                className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
              >
                Release Year
              </label>
              <input
                id="movie-year"
                type="number"
                min={1900}
                max={2035}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm font-mono tabular-nums text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="movie-duration"
                className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
              >
                {uploadMediaKind === 'music' ? 'Track Length' : 'Runtime'}
              </label>
              <input
                id="movie-duration"
                type="text"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                placeholder={uploadMediaKind === 'music' ? 'e.g. 3m 45s' : 'e.g. 2h 05m'}
                className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm font-mono text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="movie-director"
                className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
              >
                {uploadMediaKind === 'music' ? 'Producer' : 'Director'}
              </label>
              <input
                id="movie-director"
                type="text"
                value={director}
                onChange={(e) => setDirector(e.target.value)}
                placeholder={uploadMediaKind === 'music' ? 'Producer / Label' : 'Director name'}
                className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="movie-imdb"
                className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
              >
                IMDb Rating
              </label>
              <input
                id="movie-imdb"
                type="number"
                min={1.0}
                max={10.0}
                step={0.1}
                value={imdbRating}
                onChange={(e) => setImdbRating(e.target.value)}
                className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm font-mono tabular-nums text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>

            <div className="col-span-2 sm:col-span-1">
              <label
                htmlFor="movie-uploader"
                className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
              >
                Uploaded By
              </label>
              <input
                id="movie-uploader"
                type="text"
                value={uploader}
                onChange={(e) => setUploader(e.target.value)}
                placeholder="Your name"
                className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="movie-country"
                className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
              >
                Country
              </label>
              <input
                id="movie-country"
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Nigeria, USA, UK..."
                className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="movie-category"
                className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
              >
                Catalog Category
              </label>
              <select
                id="movie-category"
                value={category}
                onChange={(e) =>
                  setCategory(
                    e.target.value as
                      | 'Movies'
                      | 'Series'
                      | 'Music'
                      | 'Anime'
                      | 'Nollywood'
                      | 'K-Drama'
                      | 'AI Movies'
                  )
                }
                className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
              >
                <option value="Movies">Movies</option>
                <option value="Series">Series</option>
                <option value="Music">Music</option>
                <option value="Nollywood">Nollywood</option>
                <option value="Anime">Anime</option>
                <option value="K-Drama">K-Drama</option>
                <option value="AI Movies">AI Movies</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="movie-trailer-url"
                className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
              >
                Trailer URL (YouTube)
              </label>
              <div className="relative">
                <LinkIcon
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]"
                  aria-hidden="true"
                />
                <input
                  id="movie-trailer-url"
                  type="url"
                  value={trailerUrl}
                  onChange={(e) => setTrailerUrl(e.target.value)}
                  placeholder="https://youtube.com/watch?v=..."
                  className="w-full rounded-lg border border-[#27272A] bg-[#09090B] pl-9 pr-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Synopsis */}
          <div>
            <label
              htmlFor="movie-synopsis"
              className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
            >
              Synopsis
            </label>
            <textarea
              id="movie-synopsis"
              rows={3}
              value={synopsis}
              onChange={(e) => setSynopsis(e.target.value)}
              placeholder="Write a brief overview of the film..."
              className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none resize-none"
            />
          </div>

          {/* Upload Progress */}
          {(isUploading || isPaused || isStalled || isQuickCompressing) && (
            <div className="rounded-lg border border-[#E5A93B]/30 bg-[#09090B] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#FAFAFA]">
                <span>{uploadStatusText || 'Uploading file to cloud storage...'}</span>
                <span className="text-[#E5A93B] font-bold">
                  {isQuickCompressing
                    ? `${quickCompressPct}%`
                    : `${uploadProgress}%${uploadSpeedText ? ` · ${uploadSpeedText}` : ''}`}
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#27272A]">
                <div
                  className="h-full bg-[#E5A93B] transition-all duration-150"
                  style={{ width: `${isQuickCompressing ? quickCompressPct : uploadProgress}%` }}
                />
              </div>
              {isStalled && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                  <span>Upload stalled. Tap to retry.</span>
                  <button
                    type="button"
                    onClick={handleResumeOrRetryUpload}
                    className="min-h-[48px] inline-flex items-center gap-1.5 rounded-lg bg-[#E5A93B] px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>Retry Upload</span>
                  </button>
                </div>
              )}
              <p className="text-[11px] text-[#A1A1AA]">
                {isQuickCompressing
                  ? 'Compressing movie right in your browser — upload will restart automatically once smaller.'
                  : isStalled
                    ? 'No byte progress for 30 seconds — tap Retry Upload to resume from your uploaded bytes.'
                    : isPaused
                      ? 'Upload paused safely — tap Resume Upload anytime, or compress below to upload faster.'
                      : 'Resumable cloud transfer active — automatically pauses offline and resumes when reconnected.'}
              </p>
              {isBrowserVideoCompressionSupported() && videoFile && !isAudioSelected && !isQuickCompressing && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#27272A]/80">
                  <span className="text-[11px] text-[#A1A1AA]">
                    Upload slow? Compress movie to speed up:
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleQuickCompressAndReupload('360p')}
                      className="min-h-[48px] rounded-lg border border-[#E5A93B]/45 bg-[#E5A93B]/10 px-3 py-1.5 text-xs font-semibold text-[#F0B84F] hover:bg-[#E5A93B]/20 cursor-pointer"
                    >
                      360p Fastest
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleQuickCompressAndReupload('480p')}
                      className="min-h-[48px] rounded-lg border border-[#27272A] bg-[#111114] px-3 py-1.5 text-xs font-medium text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA] cursor-pointer"
                    >
                      480p HD
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleQuickCompressAndReupload('fit-100mb')}
                      className="min-h-[48px] rounded-lg border border-[#27272A] bg-[#111114] px-3 py-1.5 text-xs font-medium text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA] cursor-pointer"
                    >
                      Fit &lt; 95 MB
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Footer Buttons */}
          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-[#27272A]">
            {isUploading ? (
              <>
                <button
                  type="button"
                  onClick={handlePauseUpload}
                  className="min-h-[48px] inline-flex items-center gap-1.5 rounded-lg border border-[#E5A93B]/45 bg-[#E5A93B]/10 px-4 py-2 text-sm font-medium text-[#F5C563] hover:bg-[#E5A93B]/20 cursor-pointer"
                >
                  <Pause className="h-4 w-4" aria-hidden="true" />
                  <span>Pause</span>
                </button>
                <button
                  type="button"
                  onClick={handleCancelUpload}
                  className="min-h-[48px] rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-200 hover:bg-red-500/20 cursor-pointer"
                >
                  Cancel Upload
                </button>
              </>
            ) : isQuickCompressing ? (
              <button
                type="button"
                onClick={handleCancelUpload}
                className="min-h-[48px] rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-200 hover:bg-red-500/20 cursor-pointer"
              >
                Stop Compressing
              </button>
            ) : isPaused || isStalled ? (
              <button
                type="button"
                onClick={handleCancelUpload}
                className="min-h-[48px] rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-200 hover:bg-red-500/20 cursor-pointer"
              >
                Discard Upload
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[48px] rounded-lg border border-[#27272A] bg-[#18181B] px-4 py-2 text-sm font-medium text-[#FAFAFA] hover:bg-[#27272A] cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type={isPaused || isStalled ? 'button' : 'submit'}
              onClick={isPaused || isStalled ? handleResumeOrRetryUpload : undefined}
              disabled={isUploading || isQuickCompressing}
              className="studio-btn-gold min-h-[48px] inline-flex items-center gap-2 rounded-xl px-5 py-2 text-sm font-bold disabled:opacity-50 cursor-pointer"
            >
              {isStalled ? (
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
              ) : isPaused || hasSavedResume ? (
                <Play className="h-4 w-4" aria-hidden="true" />
              ) : uploadMediaKind === 'music' ? (
                <Music2 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Film className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {isQuickCompressing
                  ? `Compressing (${quickCompressPct}%)...`
                  : isUploading
                    ? `Uploading (${uploadProgress}%)...`
                    : isStalled
                      ? `Retry Upload (${uploadProgress}%)`
                      : isPaused
                        ? `Resume Upload (${uploadProgress}%)`
                        : hasSavedResume
                          ? 'Resume Upload'
                          : uploadMediaKind === 'music'
                            ? isAdmin
                              ? 'Publish Temple Music'
                              : 'Submit Music for Approval'
                            : isAdmin
                              ? 'Publish Movie'
                              : 'Submit Movie for Approval'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
