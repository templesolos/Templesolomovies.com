import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Edit3,
  Film,
  Image as ImageIcon,
  Layers,
  Link as LinkIcon,
  Music2,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  Video,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import {
  isAudioMediaFile,
  TEMPLE_MUSIC_SUBGENRES,
} from '../constants/musicGenres';
import {
  clearCloudinaryResumeState,
  clearLocalCloudinaryConfig,
  CLOUDINARY_FREE_VIDEO_LIMIT_BYTES,
  CloudinaryFileTooLargeError,
  CloudinaryStorageRejectedError,
  CloudinaryUploadPausedError,
  compressPosterIfNeeded,
  getCloudinaryAutoPosterUrl,
  getCloudinaryConfig,
  hydrateCloudinaryConfigFromServer,
  inferMediaMimeType,
  normalizeCloudName,
  resolveApiUrl,
  saveLocalCloudinaryConfig,
  uploadToCloudinaryUnsigned,
  validatePosterFile,
  validateVideoFile,
} from '../services/cloudinary';
import {
  MAX_MOVIE_UPLOAD_BYTES,
  startResumableMovieUpload,
  type ResumableUploadController,
  type ResumableUploadProgress,
} from '../services/firebaseUploadService';
import { useAuth } from '../contexts/AuthContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type {
  HomeCategoryChip,
  Movie,
  MovieGenre,
  MovieQuality,
  MusicSubmission,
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

function isCellularNetworkConnection(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: { type?: string } }).connection;
  return conn?.type === 'cellular';
}

export interface AdminMovieUpdatePayload {
  title: string;
  synopsis: string;
  year: number;
  genre: MovieGenre;
  category: Exclude<HomeCategoryChip, 'All'>;
  ageRating: string;
  duration: string;
  director: string;
  imdbRating: number;
  trailerUrl?: string;
}

interface AdminUploadModalProps {
  isOpen: boolean;
  movies: Movie[];
  musicSubmissions?: MusicSubmission[];
  defaultUploader: string;
  onClose: () => void;
  onCreateMovie: (movie: Movie) => void;
  onEditMovie: (movieId: string, updates: AdminMovieUpdatePayload) => Promise<void> | void;
  onDeleteMovie: (movieId: string) => Promise<void> | void;
  onApproveMusicSubmission?: (submission: MusicSubmission) => Promise<void> | void;
  onRejectMusicSubmission?: (submissionId: string, reason: string) => Promise<void> | void;
  onDeleteMusicSubmission?: (submissionId: string) => Promise<void> | void;
  onNotify: (message: string) => void;
}

type AdminTab = 'upload' | 'approvals' | 'manage';
type CategoryOption = Exclude<HomeCategoryChip, 'All'>;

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

const CATEGORY_OPTIONS: Array<{ value: CategoryOption; label: string }> = [
  { value: 'Movies', label: 'Movie' },
  { value: 'Series', label: 'Series' },
  { value: 'Anime', label: 'Anime' },
  { value: 'Nollywood', label: 'Nollywood' },
  { value: 'K-Drama', label: 'K-Drama' },
  { value: 'AI Movies', label: 'AI Movies' },
  { value: 'Music', label: 'Music' },
];

const AGE_RATINGS = ['G', 'PG', '13+', '16+', '18+', 'R'] as const;

export function AdminUploadModal({
  isOpen,
  movies,
  musicSubmissions = [],
  defaultUploader,
  onClose,
  onCreateMovie,
  onEditMovie,
  onDeleteMovie,
  onApproveMusicSubmission,
  onRejectMusicSubmission,
  onDeleteMusicSubmission,
  onNotify,
}: AdminUploadModalProps) {
  const { user, getIdToken } = useAuth();
  const { isLowDataActive, connectionLabel } = useLowDataMode();
  const [cloudinaryConfig, setCloudinaryConfig] = useState(() => getCloudinaryConfig());
  const [uploadTarget, setUploadTarget] = useState<'firebase' | 'cloudinary' | 'server'>('firebase');
  const [wifiOnlyUpload, setWifiOnlyUpload] = useState(false);
  const [isCellular, setIsCellular] = useState(() => isCellularNetworkConnection());
  const [cloudNameInput, setCloudNameInput] = useState(() => getCloudinaryConfig().cloudName);
  const [presetInput, setPresetInput] = useState(() => getCloudinaryConfig().uploadPreset);
  const [activeTab, setActiveTab] = useState<AdminTab>('upload');
  const [moderatingId, setModeratingId] = useState<string | null>(null);
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});

  // Upload form fields
  const [uploadMediaKind, setUploadMediaKind] = useState<'video' | 'music'>('video');
  const [title, setTitle] = useState('');
  const [director, setDirector] = useState('');
  const [artist, setArtist] = useState('');
  const [musicSubGenre, setMusicSubGenre] = useState<string>('Afrobeats');
  const [description, setDescription] = useState('');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [genre, setGenre] = useState<MovieGenre>('Action');
  const [category, setCategory] = useState<CategoryOption>('Movies');
  const [ageRating, setAgeRating] = useState<string>('16+');
  const [runtime, setRuntime] = useState('');
  const [imdbRating, setImdbRating] = useState('8.0');
  const [quality, setQuality] = useState<MovieQuality>('1080p HD');
  const [trailerUrl, setTrailerUrl] = useState('');

  // File selections & local previews
  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [posterPreviewUrl, setPosterPreviewUrl] = useState('');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState('');
  const [videoDurationSec, setVideoDurationSec] = useState(0);

  // Upload state & per-file XHR progress
  const [isUploading, setIsUploading] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isStalled, setIsStalled] = useState(false);
  const [hasSavedResume, setHasSavedResume] = useState(false);
  const [isQuickCompressing, setIsQuickCompressing] = useState(false);
  const [quickCompressPct, setQuickCompressPct] = useState(0);
  const [posterProgress, setPosterProgress] = useState(0);
  const [videoProgress, setVideoProgress] = useState(0);
  const [uploadStatusNote, setUploadStatusNote] = useState('');
  const [uploadSpeedText, setUploadSpeedText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isDraggingPoster, setIsDraggingPoster] = useState(false);
  const [isDraggingVideo, setIsDraggingVideo] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const pauseControllerRef = useRef<AbortController | null>(null);
  const compressAbortRef = useRef<AbortController | null>(null);
  const firebaseUploadRef = useRef<ResumableUploadController | null>(null);
  const firebasePosterRef = useRef<ResumableUploadController | null>(null);

  const posterInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  // Manage Titles inline edit / delete state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editYear, setEditYear] = useState('2026');
  const [editGenre, setEditGenre] = useState<MovieGenre>('Action');
  const [editCategory, setEditCategory] = useState<CategoryOption>('Movies');
  const [editAgeRating, setEditAgeRating] = useState('16+');
  const [editRuntime, setEditRuntime] = useState('2h 00m');
  const [editDirector, setEditDirector] = useState('');
  const [editImdbRating, setEditImdbRating] = useState('8.0');
  const [editTrailerUrl, setEditTrailerUrl] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    void hydrateCloudinaryConfigFromServer().then((cfg) => {
      setCloudinaryConfig(cfg);
      if (cfg.cloudName) setCloudNameInput(cfg.cloudName);
      if (cfg.uploadPreset) setPresetInput(cfg.uploadPreset);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isUploading) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isUploading]);

  useEffect(() => {
    const syncConn = () => {
      const cellular = isCellularNetworkConnection();
      setIsCellular(cellular);
      if (wifiOnlyUpload && cellular && firebaseUploadRef.current && isUploading) {
        firebaseUploadRef.current.pause();
        setIsPaused(true);
        setIsUploading(false);
        setUploadStatusNote('Paused on cellular network (Wi-Fi only enabled).');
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

  const { setBusyActivity } = usePWAInstall();

  useEffect(() => {
    setBusyActivity('upload', isUploading);
    if (!isUploading) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'Upload in progress.';
      return e.returnValue;
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      setBusyActivity('upload', false);
    };
  }, [isUploading, setBusyActivity]);

  useEffect(() => {
    return () => {
      if (posterPreviewUrl) URL.revokeObjectURL(posterPreviewUrl);
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [posterPreviewUrl, videoPreviewUrl]);

  if (!isOpen) return null;

  const handleSelectPoster = (file: File | undefined) => {
    if (!file) return;
    const err = validatePosterFile(file);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    if (posterPreviewUrl) URL.revokeObjectURL(posterPreviewUrl);
    setPosterFile(file);
    setPosterPreviewUrl(URL.createObjectURL(file));
    setPosterProgress(0);
  };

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

  const handleSelectVideo = (file: File | undefined) => {
    if (!file) return;
    const err = validateVideoFile(file);
    if (err) {
      setFormError(err);
      return;
    }
    const detectedAudio = isAudioMediaFile(file.type, file.name);
    if (detectedAudio && uploadMediaKind !== 'music') {
      setUploadMediaKind('music');
      setCategory('Music');
      setGenre('Temple Music');
    }

    setFormError(null);
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    const objUrl = URL.createObjectURL(file);
    setVideoFile(file);
    setVideoPreviewUrl(objUrl);
    setVideoProgress(0);
    setIsPaused(false);
    setHasSavedResume(Boolean(readVaultResumeState(file)));
    setVideoDurationSec(0);

    if (!title.trim()) {
      const cleanName = file.name
        .replace(/\.[^/.]+$/, '')
        .replace(/[._-]+/g, ' ')
        .trim();
      setTitle(cleanName);
    }

    const probe = document.createElement(detectedAudio ? 'audio' : 'video');
    probe.preload = 'metadata';
    if (!detectedAudio) {
      (probe as HTMLVideoElement).muted = true;
    }
    const probeUrl = URL.createObjectURL(file);
    let probeCleaned = false;
    const cleanupProbeUrl = () => {
      if (probeCleaned) return;
      probeCleaned = true;
      window.clearTimeout(probeSafetyTimer);
      URL.revokeObjectURL(probeUrl);
    };
    const probeSafetyTimer = window.setTimeout(cleanupProbeUrl, 15_000);
    probe.src = probeUrl;
    probe.onloadedmetadata = () => {
      if (probe.duration && Number.isFinite(probe.duration)) {
        setVideoDurationSec(probe.duration);
        setRuntime((prev) => prev || formatDurationSeconds(probe.duration));
        if (!detectedAudio) {
          (probe as HTMLVideoElement).currentTime = Math.min(2, probe.duration / 2);
          return;
        }
      }
      cleanupProbeUrl();
    };
    if (!detectedAudio) {
      const videoProbe = probe as HTMLVideoElement;
      videoProbe.onseeked = () => {
        try {
          if (videoProbe.videoWidth > 0 && videoProbe.videoHeight > 0) {
            const canvas = document.createElement('canvas');
            canvas.width = videoProbe.videoWidth;
            canvas.height = videoProbe.videoHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(videoProbe, 0, 0, canvas.width, canvas.height);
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
                  cleanupProbeUrl();
                },
                'image/jpeg',
                0.88
              );
              return;
            }
          }
        } catch {
          // Ignore unsupported codec frame capture failures
        }
        cleanupProbeUrl();
      };
      videoProbe.onerror = cleanupProbeUrl;
    } else {
      probe.onerror = cleanupProbeUrl;
    }

    if (file.size > MAX_MOVIE_UPLOAD_BYTES) {
      setFormError(`Selected file exceeds the ${formatFileSize(MAX_MOVIE_UPLOAD_BYTES)} maximum limit.`);
      return;
    }

    if (file.size > CLOUDINARY_FREE_VIDEO_LIMIT_BYTES && uploadTarget === 'cloudinary') {
      setUploadTarget('firebase');
      setUploadStatusNote(
        `${formatFileSize(file.size)} is over 100 MB — automatically routed to Cloud Storage (up to 2 GB, pause & resume supported).`
      );
      onNotify(
        `${formatFileSize(file.size)} is over 100 MB — routed to Cloud Storage (2 GB).`
      );
    }
  };

  const resetUploadForm = () => {
    if (posterPreviewUrl) URL.revokeObjectURL(posterPreviewUrl);
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setUploadMediaKind('video');
    setTitle('');
    setDirector('');
    setArtist('');
    setMusicSubGenre('Afrobeats');
    setDescription('');
    setYear(String(new Date().getFullYear()));
    setGenre('Action');
    setCategory('Movies');
    setAgeRating('16+');
    setRuntime('');
    setImdbRating('8.0');
    setQuality('1080p HD');
    setTrailerUrl('');
    setPosterFile(null);
    setPosterPreviewUrl('');
    setVideoFile(null);
    setVideoPreviewUrl('');
    setVideoDurationSec(0);
    setPosterProgress(0);
    setVideoProgress(0);
    setIsPaused(false);
    setIsStalled(false);
    setHasSavedResume(false);
    setUploadStatusNote('');
    setUploadSpeedText('');
    setFormError(null);
  };

  const handlePauseUpload = () => {
    if (firebaseUploadRef.current) {
      firebaseUploadRef.current.pause();
      setIsPaused(true);
      setIsStalled(false);
      setHasSavedResume(true);
      setIsUploading(false);
      setUploadSpeedText('');
      setUploadStatusNote('Upload paused — tap Resume Upload anytime.');
      return;
    }
    pauseControllerRef.current?.abort();
    setIsPaused(true);
    setHasSavedResume(true);
    setIsUploading(false);
    setUploadSpeedText('');
    setUploadStatusNote('Upload paused — saved progress ready to resume anytime.');
  };

  const handleResumeOrRetryUpload = () => {
    if (wifiOnlyUpload && isCellularNetworkConnection()) {
      setFormError('Upload on Wi-Fi only is enabled. Connect to Wi-Fi or turn off the toggle to resume.');
      return;
    }
    if (firebaseUploadRef.current) {
      setFormError(null);
      setIsStalled(false);
      setIsPaused(false);
      setIsUploading(true);
      setUploadStatusNote('Resuming upload...');
      firebaseUploadRef.current.resume();
      return;
    }
    void startAdminUpload();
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
    setPosterProgress(0);
    setVideoProgress(0);
    setUploadSpeedText('');
    setUploadStatusNote('');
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
    setFormError(null);
    setIsQuickCompressing(true);
    setQuickCompressPct(0);
    setUploadStatusNote(`Compressing video (${preset}) for faster upload...`);

    const compController = new AbortController();
    compressAbortRef.current = compController;

    try {
      const result = await compressVideoInBrowser({
        file: videoFile,
        preset,
        signal: compController.signal,
        onProgress: (pct) => setQuickCompressPct(pct),
        onStatus: (msg) => setUploadStatusNote(msg),
      });
      const recQuality: MovieQuality =
        result.height <= 360 ? '360p HD' : result.height <= 480 ? '480p HD' : '720p HD';
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
      setVideoFile(result.file);
      setVideoPreviewUrl(URL.createObjectURL(result.file));
      setQuality(recQuality);
      setIsQuickCompressing(false);
      compressAbortRef.current = null;
      onNotify(
        `Compressed ${formatFileSize(videoFile.size)} → ${formatFileSize(result.compressedSizeBytes)} (${recQuality}) — restarting fast upload!`
      );
      void startAdminUpload(result.file, recQuality);
    } catch (err) {
      setIsQuickCompressing(false);
      compressAbortRef.current = null;
      setUploadStatusNote('');
      if (!compController.signal.aborted) {
        setFormError(err instanceof Error ? err.message : 'Could not compress video.');
      }
    }
  };

  const handleSaveCloudSettings = () => {
    const cleanCloud = normalizeCloudName(cloudNameInput);
    const cleanPreset = presetInput.trim();
    if (!cleanCloud || !cleanPreset) {
      setFormError('Enter both your public Cloudinary Cloud Name and Unsigned Upload Preset.');
      return;
    }
    saveLocalCloudinaryConfig(cleanCloud, cleanPreset);
    const updated = getCloudinaryConfig();
    setCloudinaryConfig(updated);
    setCloudNameInput(updated.cloudName);
    setUploadTarget('cloudinary');
    setFormError(null);
    onNotify('Saved public Cloudinary preset for direct browser uploads.');
  };

  const handleClearCloudSettings = () => {
    clearLocalCloudinaryConfig();
    const updated = getCloudinaryConfig();
    setCloudinaryConfig(updated);
    setCloudNameInput(updated.cloudName);
    setPresetInput(updated.uploadPreset);
    if (!updated.isConfigured) {
      setUploadTarget('server');
    }
  };

  const uploadViaVaultServer = async (params: {
    cleanTitle: string;
    cleanDescription: string;
    cleanDirector: string;
    parsedYear: number;
    parsedRating: number;
    cleanRuntime: string;
    cleanTrailer: string;
    activeQuality: MovieQuality;
    video: File;
    poster: File | null;
    signal: AbortSignal;
    pauseSignal?: AbortSignal;
  }): Promise<Movie> => {
    const token = await getIdToken();
    if (!token) {
      throw new Error('Administrator sign-in required for Temple Vault Server uploads.');
    }

    const preparedPoster = params.poster
      ? await compressPosterIfNeeded(params.poster, 280 * 1024, true)
      : null;

    const movie = await uploadMovieToVaultServer({
      videoFile: params.video,
      posterFile: preparedPoster,
      appendMetadata: (fd) => {
        const isMusicMode = uploadMediaKind === 'music';
        fd.append('title', params.cleanTitle);
        fd.append('genre', isMusicMode ? 'Temple Music' : genre);
        fd.append('category', isMusicMode ? 'Music' : category);
        fd.append('mediaKind', isMusicMode ? 'music' : 'video');
        if (isMusicMode) {
          if (artist.trim()) fd.append('artist', artist.trim());
          if (musicSubGenre.trim()) fd.append('musicGenre', musicSubGenre.trim());
        }
        fd.append('director', params.cleanDirector);
        fd.append('imdbRating', String(params.parsedRating));
        fd.append('ageRating', ageRating);
        fd.append('year', String(params.parsedYear));
        fd.append('duration', params.cleanRuntime);
        fd.append('quality', params.activeQuality);
        fd.append('uploader', defaultUploader || 'TempleSolo Admin');
        fd.append('synopsis', params.cleanDescription);
        if (params.cleanTrailer) fd.append('trailerUrl', params.cleanTrailer);
      },
      initialToken: token,
      refreshToken: () => getIdToken(true),
      signal: params.signal,
      pauseSignal: params.pauseSignal,
      onProgress: (pct) => setVideoProgress(pct),
      onStatus: (note) => setUploadStatusNote(note),
      onStats: (stats) => setUploadSpeedText(formatUploadTelemetry(stats)),
    });

    setPosterProgress(100);
    setVideoProgress(100);
    return movie;
  };

  const uploadViaFirebaseStorage = async (params: {
    cleanTitle: string;
    cleanDescription: string;
    cleanDirector: string;
    parsedYear: number;
    parsedRating: number;
    cleanRuntime: string;
    cleanTrailer: string;
    activeQuality: MovieQuality;
    video: File;
    poster: File | null;
    signal: AbortSignal;
  }): Promise<Movie> => {
    if (!user) {
      throw new Error('Administrator sign-in required for Cloud Storage uploads.');
    }
    const isMusicMode = uploadMediaKind === 'music';
    let finalPosterUrl = isMusicMode
      ? '/app-icon.jpg'
      : '/storage/posters/midnight_meridian_poster.jpg';

    if (params.poster) {
      setUploadStatusNote(isMusicMode ? 'Uploading cover art...' : 'Uploading poster image...');
      const preparedPoster = await compressPosterIfNeeded(params.poster, 280 * 1024, true);
      const posterTask = startResumableMovieUpload({
        uid: user.uid,
        file: preparedPoster,
        folderPrefix: 'uploads/posters',
        signal: params.signal,
        onProgress: (prog) => setPosterProgress(prog.pct),
      });
      firebasePosterRef.current = posterTask;
      try {
        const posterResult = await posterTask.promise;
        finalPosterUrl = posterResult.downloadUrl;
        setPosterProgress(100);
      } catch (posterErr) {
        const code = (posterErr as { code?: string } | undefined)?.code;
        if (params.signal.aborted || code === 'storage/canceled') {
          throw posterErr;
        }
        console.warn('[AdminUploadModal] Poster upload to Cloud Storage failed, attempting fallback:', posterErr);
        const cfg = await hydrateCloudinaryConfigFromServer();
        if (cfg.isConfigured) {
          try {
            const cldPoster = await uploadToCloudinaryUnsigned(preparedPoster, {
              folder: isMusicMode ? 'temple-cinema/music-covers' : 'temple-cinema/posters',
              signal: params.signal,
              onProgress: (pct) => setPosterProgress(pct),
              getAuthToken: (force = false) => getIdToken(force),
            });
            finalPosterUrl = cldPoster.secure_url;
            setPosterProgress(100);
          } catch {
            // Keep default poster if poster fallback also fails
          }
        }
      } finally {
        firebasePosterRef.current = null;
      }
    }

    setUploadStatusNote(
      isMusicMode
        ? 'Uploading Temple Music track to Cloud Storage...'
        : 'Uploading movie to Cloud Storage...'
    );

    const handleProgress = (prog: ResumableUploadProgress) => {
      setVideoProgress(prog.pct);
      const byteLabel = `${formatFileSize(prog.bytesTransferred)} / ${formatFileSize(prog.totalBytes)}`;
      const speedLabel = prog.speedBps > 0 ? ` · ${formatFileSize(prog.speedBps)}/s` : '';
      const etaLabel =
        prog.etaSeconds !== null && prog.etaSeconds > 0 ? ` · ~${prog.etaSeconds}s left` : '';
      setUploadSpeedText(`${byteLabel}${speedLabel}${etaLabel}`);

      if (prog.status === 'stalled') {
        setIsStalled(true);
        setIsPaused(true);
        setIsUploading(false);
        setUploadStatusNote('Upload stalled. Tap to retry.');
      } else if (prog.status === 'paused') {
        setIsPaused(true);
        setIsUploading(false);
        setUploadStatusNote(prog.errorMessage || 'Upload paused — tap Resume Upload anytime.');
      } else if (prog.status === 'running') {
        setIsStalled(false);
        setIsPaused(false);
        setIsUploading(true);
      }
    };

    const controller = startResumableMovieUpload({
      uid: user.uid,
      file: params.video,
      folderPrefix: isMusicMode ? 'uploads/music' : 'uploads/movies',
      signal: params.signal,
      onProgress: handleProgress,
    });
    firebaseUploadRef.current = controller;

    const uploadRes = await controller.promise.finally(() => {
      firebaseUploadRef.current = null;
    });
    setIsStalled(false);
    setVideoProgress(100);

    const newMovie: Movie = {
      id: `movie-fb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: params.cleanTitle,
      genre: isMusicMode ? 'Temple Music' : genre,
      category: isMusicMode ? 'Music' : category,
      mediaKind: isMusicMode ? 'music' : 'video',
      ...(isMusicMode && artist.trim() ? { artist: artist.trim() } : {}),
      ...(isMusicMode && musicSubGenre.trim() ? { musicGenre: musicSubGenre.trim() } : {}),
      year: params.parsedYear,
      duration: params.cleanRuntime,
      quality: params.activeQuality,
      director: params.cleanDirector,
      uploader: defaultUploader || 'TempleSolo Admin',
      synopsis: params.cleanDescription,
      imdbRating: params.parsedRating,
      ageRating,
      posterUrl: finalPosterUrl,
      backdropUrl: finalPosterUrl,
      ...(params.cleanTrailer ? { trailerUrl: params.cleanTrailer } : {}),
      videoUrl: uploadRes.downloadUrl,
      fileName: params.video.name || `${params.cleanTitle}.${isMusicMode ? 'mp3' : 'mp4'}`,
      fileSizeBytes: uploadRes.bytes || params.video.size,
      mimeType: inferMediaMimeType(params.video),
      downloads: 0,
      featured: false,
      isSeeded: false,
      cloudinaryUploaded: false,
      ownerUid: user.uid,
      createdAt: new Date().toISOString(),
    };

    let publishedMovie = newMovie;
    try {
      const token = await getIdToken();
      if (token) {
        const syncRes = await fetch(resolveApiUrl('/api/movies/cloudinary'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ ...newMovie, cloudinaryUploaded: false }),
        });
        if (syncRes.ok) {
          const syncData = await safeReadJson<{ movie?: Movie }>(syncRes);
          if (syncData?.movie) {
            publishedMovie = {
              ...syncData.movie,
              ownerUid: syncData.movie.ownerUid || newMovie.ownerUid,
            };
          }
        }
      }
    } catch {
      // Static CDN deploy keeps movie synced via Firestore client SDK
    }

    return publishedMovie;
  };

  const uploadViaCloudinary = async (params: {
    cleanTitle: string;
    cleanDescription: string;
    cleanDirector: string;
    parsedYear: number;
    parsedRating: number;
    cleanRuntime: string;
    cleanTrailer: string;
    activeQuality: MovieQuality;
    video: File;
    poster: File | null;
    signal: AbortSignal;
    pauseSignal: AbortSignal;
    resuming: boolean;
  }): Promise<Movie> => {
    const isMusicMode = uploadMediaKind === 'music';
    const cfg = await hydrateCloudinaryConfigFromServer();
    setCloudinaryConfig(cfg);
    if (!cfg.isConfigured) {
      throw new Error(
        'Cloudinary preset is not configured. Enter your Cloud Name & Unsigned Upload Preset above or switch to Cloud Storage (2 GB).'
      );
    }

    setUploadStatusNote(
      params.resuming
        ? 'Resuming upload to Cloudinary...'
        : isMusicMode
          ? 'Uploading Temple Music to Cloudinary...'
          : 'Uploading poster and video to Cloudinary...'
    );

    const compressedPoster = params.poster
      ? await compressPosterIfNeeded(params.poster, 280 * 1024, true)
      : null;

    const posterPromise = compressedPoster
      ? uploadToCloudinaryUnsigned(compressedPoster, {
          folder: isMusicMode ? 'temple-cinema/music-covers' : 'temple-cinema/posters',
          onProgress: (pct) => setPosterProgress(pct),
          signal: params.signal,
          pauseSignal: params.pauseSignal,
          getAuthToken: (force = false) => getIdToken(force),
        }).catch((err) => {
          if (
            err instanceof CloudinaryUploadPausedError ||
            params.pauseSignal.aborted ||
            params.signal.aborted
          ) {
            throw err;
          }
          console.warn('[AdminUploadModal] Cloudinary poster upload failed, falling back to auto poster:', err);
          return null;
        })
      : Promise.resolve(null);

    const videoPromise = uploadToCloudinaryUnsigned(params.video, {
      folder: isMusicMode ? 'temple-cinema/music' : 'temple-cinema/videos',
      onProgress: (pct) => setVideoProgress(pct),
      onStats: (stats) => setUploadSpeedText(formatUploadTelemetry(stats)),
      signal: params.signal,
      pauseSignal: params.pauseSignal,
      getAuthToken: (force = false) => getIdToken(force),
    });

    const [posterRes, videoRes] = await Promise.all([posterPromise, videoPromise]);

    const derivedRuntime =
      runtime.trim() ||
      (videoRes.duration && Number.isFinite(videoRes.duration)
        ? formatDurationSeconds(videoRes.duration)
        : params.cleanRuntime);

    const cloudinaryAutoPosterUrl = !isMusicMode
      ? getCloudinaryAutoPosterUrl(videoRes.secure_url)
      : null;

    const finalPosterUrl =
      posterRes?.secure_url ||
      cloudinaryAutoPosterUrl ||
      (isMusicMode ? '/app-icon.jpg' : '/storage/posters/midnight_meridian_poster.jpg');

    const movieId = `movie-cld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newMovie: Movie = {
      id: movieId,
      title: params.cleanTitle,
      genre: isMusicMode ? 'Temple Music' : genre,
      category: isMusicMode ? 'Music' : category,
      mediaKind: isMusicMode ? 'music' : 'video',
      ...(isMusicMode && artist.trim() ? { artist: artist.trim() } : {}),
      ...(isMusicMode && musicSubGenre.trim() ? { musicGenre: musicSubGenre.trim() } : {}),
      year: params.parsedYear,
      duration: derivedRuntime,
      quality: params.activeQuality,
      director: params.cleanDirector,
      uploader: defaultUploader || 'TempleSolo Admin',
      synopsis: params.cleanDescription,
      imdbRating: params.parsedRating,
      ageRating,
      posterUrl: finalPosterUrl,
      backdropUrl: finalPosterUrl,
      ...(params.cleanTrailer ? { trailerUrl: params.cleanTrailer } : {}),
      videoUrl: videoRes.secure_url,
      fileName: params.video.name || `${params.cleanTitle}.${isMusicMode ? 'mp3' : 'mp4'}`,
      fileSizeBytes: videoRes.bytes || params.video.size,
      mimeType: inferMediaMimeType(params.video),
      downloads: 0,
      featured: false,
      isSeeded: false,
      ...(user?.uid ? { ownerUid: user.uid } : {}),
      cloudinaryPublicId: videoRes.public_id,
      ...(posterRes?.public_id ? { posterPublicId: posterRes.public_id } : {}),
      videoPublicId: videoRes.public_id,
      cloudinaryUploaded: true,
      createdAt: new Date().toISOString(),
    };

    let publishedMovie: Movie = newMovie;
    try {
      const token = await getIdToken();
      if (token) {
        const syncRes = await fetch(resolveApiUrl('/api/movies/cloudinary'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(newMovie),
        });
        if (syncRes.ok) {
          const syncData = await safeReadJson<{ movie?: Movie }>(syncRes);
          if (syncData?.movie) {
            publishedMovie = {
              ...syncData.movie,
              ownerUid: syncData.movie.ownerUid || newMovie.ownerUid,
            };
          }
        }
      }
    } catch {
      // Static CDN deploy keeps movie synced via Firestore client SDK
    }

    return publishedMovie;
  };

  const startAdminUpload = async (overrideVideo?: File, overrideQuality?: MovieQuality) => {
    setFormError(null);
    if (wifiOnlyUpload && isCellularNetworkConnection()) {
      setFormError(
        'Upload on Wi-Fi only is enabled while you are on cellular data. Connect to Wi-Fi or turn off Wi-Fi only.'
      );
      return;
    }

    const activeVideo = overrideVideo || videoFile;
    const activeQuality = overrideQuality || quality;
    const isMusicMode = uploadMediaKind === 'music';

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setFormError(isMusicMode ? 'Please enter a song title.' : 'Please enter a movie title.');
      return;
    }

    const isOverCloudinaryFreeLimit = activeVideo
      ? activeVideo.size > CLOUDINARY_FREE_VIDEO_LIMIT_BYTES
      : false;

    if (isOverCloudinaryFreeLimit && uploadTarget === 'cloudinary') {
      setUploadTarget('firebase');
    }

    const effectiveTarget =
      isOverCloudinaryFreeLimit && uploadTarget === 'cloudinary' ? 'firebase' : uploadTarget;

    if (posterFile) {
      const posterValidationError = validatePosterFile(posterFile);
      if (posterValidationError) {
        setFormError(posterValidationError);
        return;
      }
    }

    if (!activeVideo) {
      setFormError(
        isMusicMode
          ? 'Please select a song or music video file (MP3, M4A, WAV, FLAC, OGG, or MP4).'
          : 'Please select a video file (MP4, WEBM, MKV, or MOV, up to 2 GB).'
      );
      return;
    }
    if (activeVideo.size > MAX_MOVIE_UPLOAD_BYTES) {
      setFormError(`Selected file exceeds the ${formatFileSize(MAX_MOVIE_UPLOAD_BYTES)} maximum limit.`);
      return;
    }
    const videoValidationError = validateVideoFile(activeVideo);
    if (videoValidationError) {
      setFormError(videoValidationError);
      return;
    }

    const parsedYear = Math.min(2035, Math.max(1900, Number(year) || new Date().getFullYear()));
    const parsedRating = Math.round(Math.min(10, Math.max(1, Number(imdbRating) || 8.0)) * 10) / 10;
    const cleanDirector =
      (isMusicMode ? artist.trim() : director.trim()) || defaultUploader || 'TempleSolo Admin';
    const cleanRuntime = runtime.trim() || (isMusicMode ? '3m 30s' : '1h 45m');
    const cleanDescription =
      description.trim() ||
      (isMusicMode
        ? `${cleanTitle} by ${artist.trim() || defaultUploader || 'TempleSolo'} — uploaded to Temple Music.`
        : `${cleanTitle} (${parsedYear}) — directed by ${cleanDirector}. Uploaded to Temple Cinema vault.`);
    const cleanTrailer = trailerUrl.trim();
    if (cleanTrailer && !/^https?:\/\//i.test(cleanTrailer)) {
      setFormError('Trailer URL must start with http:// or https://.');
      return;
    }

    if (effectiveTarget === 'cloudinary') {
      const refreshed = await hydrateCloudinaryConfigFromServer();
      setCloudinaryConfig(refreshed);
      if (!refreshed.isConfigured && !user) {
        setFormError(
          'Enter your public Cloudinary Cloud Name & Unsigned Upload Preset above and click Save Preset, or switch to Cloud Storage (2 GB).'
        );
        return;
      }
    }

    const controller = new AbortController();
    const pauseController = new AbortController();
    abortControllerRef.current = controller;
    pauseControllerRef.current = pauseController;

    const resuming = !overrideVideo && (isPaused || hasSavedResume);
    setIsStalled(false);
    setIsUploading(true);
    setIsPaused(false);
    if (!resuming) {
      setPosterProgress(0);
      setVideoProgress(0);
    }
    setUploadStatusNote(resuming ? 'Resuming upload from saved parts...' : 'Preparing upload...');
    setUploadSpeedText('');

    const sharedParams = {
      cleanTitle,
      cleanDescription,
      cleanDirector,
      parsedYear,
      parsedRating,
      cleanRuntime,
      cleanTrailer,
      activeQuality,
      video: activeVideo,
      poster: posterFile,
    };

    const isPauseOrAbort = (err: unknown) =>
      err instanceof UploadPausedError ||
      err instanceof CloudinaryUploadPausedError ||
      pauseController.signal.aborted ||
      controller.signal.aborted ||
      (err as { code?: string } | undefined)?.code === 'storage/canceled';

    const finishSuccess = (uploadedMovie: Movie, note: string) => {
      onCreateMovie(uploadedMovie);
      onNotify(note);
      resetUploadForm();
      setActiveTab('manage');
    };

    try {
      if (effectiveTarget === 'firebase') {
        try {
          const uploadedMovie = await uploadViaFirebaseStorage({
            ...sharedParams,
            signal: controller.signal,
          });
          finishSuccess(
            uploadedMovie,
            isMusicMode
              ? `"${uploadedMovie.title}" published to Temple Music!`
              : `"${uploadedMovie.title}" uploaded to Cloud Storage and published!`
          );
          return;
        } catch (fbErr) {
          if (isPauseOrAbort(fbErr)) throw fbErr;
          console.warn('[AdminUploadModal] Cloud Storage upload failed, trying fallback:', fbErr);

          if (!isOverCloudinaryFreeLimit) {
            const cfg = await hydrateCloudinaryConfigFromServer();
            setCloudinaryConfig(cfg);
            if (cfg.isConfigured) {
              setUploadTarget('cloudinary');
              setVideoProgress(0);
              setPosterProgress(0);
              setUploadStatusNote('Cloud Storage unavailable — switching automatically to Cloudinary...');
              try {
                const cldMovie = await uploadViaCloudinary({
                  ...sharedParams,
                  signal: controller.signal,
                  pauseSignal: pauseController.signal,
                  resuming: false,
                });
                finishSuccess(
                  cldMovie,
                  isMusicMode
                    ? `"${cldMovie.title}" published to Temple Music via Cloudinary!`
                    : `"${cldMovie.title}" uploaded via Cloudinary fallback and published!`
                );
                return;
              } catch (cldFallbackErr) {
                if (isPauseOrAbort(cldFallbackErr)) throw cldFallbackErr;
                console.warn('[AdminUploadModal] Cloudinary fallback failed, trying Vault Server:', cldFallbackErr);
              }
            }
          }

          try {
            setUploadTarget('server');
            setVideoProgress(0);
            setUploadStatusNote('Switching automatically to Temple Vault Server...');
            const vaultMovie = await uploadViaVaultServer({
              ...sharedParams,
              signal: controller.signal,
              pauseSignal: pauseController.signal,
            });
            finishSuccess(vaultMovie, `"${vaultMovie.title}" uploaded via Temple Vault Server and published!`);
            return;
          } catch (vaultFallbackErr) {
            if (isPauseOrAbort(vaultFallbackErr)) throw vaultFallbackErr;
            if (vaultFallbackErr instanceof StaticHostUploadError) {
              throw fbErr;
            }
            throw vaultFallbackErr;
          }
        }
      }

      if (effectiveTarget === 'server') {
        try {
          const uploadedMovie = await uploadViaVaultServer({
            ...sharedParams,
            signal: controller.signal,
            pauseSignal: pauseController.signal,
          });
          finishSuccess(
            uploadedMovie,
            isMusicMode
              ? `"${uploadedMovie.title}" published to Temple Music!`
              : `"${uploadedMovie.title}" uploaded and published to Home, Trending, and Search!`
          );
          return;
        } catch (vaultErr) {
          if (isPauseOrAbort(vaultErr)) throw vaultErr;
          console.warn('[AdminUploadModal] Vault server upload failed, switching to Cloud Storage:', vaultErr);
          try {
            setUploadTarget('firebase');
            setVideoProgress(0);
            setUploadStatusNote(
              vaultErr instanceof StaticHostUploadError
                ? 'Vault server unavailable — automatically switching to Cloud Storage (2 GB)...'
                : 'Vault server interrupted — automatically switching to Cloud Storage (2 GB)...'
            );
            const uploadedMovie = await uploadViaFirebaseStorage({
              ...sharedParams,
              signal: controller.signal,
            });
            finishSuccess(uploadedMovie, `"${uploadedMovie.title}" uploaded to Cloud Storage and published!`);
            return;
          } catch (fbFallbackErr) {
            if (isPauseOrAbort(fbFallbackErr)) throw fbFallbackErr;
            if (!isOverCloudinaryFreeLimit) {
              const cfg = await hydrateCloudinaryConfigFromServer();
              if (cfg.isConfigured) {
                setUploadTarget('cloudinary');
                setVideoProgress(0);
                setUploadStatusNote('Trying Cloudinary direct upload...');
                const cldMovie = await uploadViaCloudinary({
                  ...sharedParams,
                  signal: controller.signal,
                  pauseSignal: pauseController.signal,
                  resuming: false,
                });
                finishSuccess(cldMovie, `"${cldMovie.title}" uploaded via Cloudinary and published!`);
                return;
              }
            }
            throw fbFallbackErr;
          }
        }
      }

      try {
        const publishedMovie = await uploadViaCloudinary({
          ...sharedParams,
          signal: controller.signal,
          pauseSignal: pauseController.signal,
          resuming,
        });
        finishSuccess(
          publishedMovie,
          isMusicMode
            ? `"${publishedMovie.title}" published to Temple Music!`
            : `"${publishedMovie.title}" uploaded via Cloudinary and published to Home, Trending, and Search!`
        );
        return;
      } catch (cloudErr) {
        if (isPauseOrAbort(cloudErr)) throw cloudErr;
        const reasonLabel =
          cloudErr instanceof CloudinaryFileTooLargeError
            ? 'size limit'
            : cloudErr instanceof CloudinaryStorageRejectedError
              ? 'storage/quota limit'
              : 'upload error';
        setPosterProgress(0);
        setVideoProgress(0);
        setUploadSpeedText('');

        try {
          setUploadTarget('server');
          setUploadStatusNote(
            `Cloudinary (${reasonLabel}) — automatically uploading to Temple Vault Server...`
          );
          const fallbackMovie = await uploadViaVaultServer({
            ...sharedParams,
            signal: controller.signal,
            pauseSignal: pauseController.signal,
          });
          finishSuccess(
            fallbackMovie,
            `"${fallbackMovie.title}" was automatically saved to Temple Vault Server!`
          );
          return;
        } catch (vaultFallbackErr) {
          if (isPauseOrAbort(vaultFallbackErr)) throw vaultFallbackErr;
          if (user) {
            setUploadTarget('firebase');
            setVideoProgress(0);
            setUploadStatusNote('Automatically switching to Cloud Storage (2 GB)...');
            const fbMovie = await uploadViaFirebaseStorage({
              ...sharedParams,
              signal: controller.signal,
            });
            finishSuccess(fbMovie, `"${fbMovie.title}" uploaded to Cloud Storage and published!`);
            return;
          }
          if (vaultFallbackErr instanceof StaticHostUploadError) {
            throw cloudErr;
          }
          throw vaultFallbackErr;
        }
      }
    } catch (err) {
      if (
        err instanceof UploadPausedError ||
        err instanceof CloudinaryUploadPausedError ||
        pauseController.signal.aborted
      ) {
        setIsPaused(true);
        setHasSavedResume(true);
        setFormError(null);
        setUploadStatusNote(
          `Upload paused at ${videoProgress}% — parts saved. Tap Resume Upload anytime.`
        );
        return;
      }
      if (controller.signal.aborted || (err as { code?: string } | undefined)?.code === 'storage/canceled') {
        setFormError(null);
        setUploadStatusNote('');
        return;
      }
      console.error('[AdminUploadModal] Upload failed:', err);
      setFormError(err instanceof Error ? err.message : 'Upload failed. Please try again.');
    } finally {
      setIsUploading(false);
      setUploadSpeedText('');
      if (!pauseController.signal.aborted) {
        setUploadStatusNote('');
      }
      abortControllerRef.current = null;
      pauseControllerRef.current = null;
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void startAdminUpload();
  };

  const beginEdit = (movie: Movie) => {
    setEditingId(movie.id);
    setEditTitle(movie.title);
    setEditDescription(movie.synopsis);
    setEditYear(String(movie.year));
    setEditGenre(movie.genre);
    setEditCategory((movie.category as CategoryOption) || 'Movies');
    setEditAgeRating(movie.ageRating || '16+');
    setEditRuntime(movie.duration || '1h 45m');
    setEditDirector(movie.director || 'Independent');
    setEditImdbRating(String(movie.imdbRating ?? 8.0));
    setEditTrailerUrl(movie.trailerUrl || '');
    setConfirmDeleteId(null);
  };

  const handleSaveEdit = async (movieId: string) => {
    if (!editTitle.trim()) return;
    setSavingEdit(true);
    try {
      await onEditMovie(movieId, {
        title: editTitle.trim(),
        synopsis: editDescription.trim() || editTitle.trim(),
        year: Math.min(2035, Math.max(1900, Number(editYear) || new Date().getFullYear())),
        genre: editGenre,
        category: editCategory,
        ageRating: editAgeRating,
        duration: editRuntime.trim() || '1h 45m',
        director: editDirector.trim() || 'Independent',
        imdbRating: Math.round(Math.min(10, Math.max(1, Number(editImdbRating) || 8.0)) * 10) / 10,
        trailerUrl: editTrailerUrl.trim() || undefined,
      });
      setEditingId(null);
      onNotify(`Updated "${editTitle.trim()}".`);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (movie: Movie) => {
    await onDeleteMovie(movie.id);
    setConfirmDeleteId(null);
    if (editingId === movie.id) setEditingId(null);
    onNotify(`Deleted "${movie.title}" from catalog.`);
  };

  const sortedManageMovies = [...movies].sort((a, b) => {
    const aCld = a.cloudinaryUploaded ? 1 : 0;
    const bCld = b.cloudinaryUploaded ? 1 : 0;
    if (aCld !== bCld) return bCld - aCld;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  const pendingSubmissions = useMemo(
    () => musicSubmissions.filter((s) => s.status === 'pending'),
    [musicSubmissions]
  );

  const sortedSubmissions = useMemo(() => {
    const orderRank = (s: MusicSubmission) => (s.status === 'pending' ? 0 : s.status === 'rejected' ? 1 : 2);
    return [...musicSubmissions].sort((a, b) => {
      const rankDiff = orderRank(a) - orderRank(b);
      if (rankDiff !== 0) return rankDiff;
      return b.createdAtMs - a.createdAtMs;
    });
  }, [musicSubmissions]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#050507]/95 md:bg-[#050507]/85 md:backdrop-blur-md p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-panel-title"
    >
      <div className="studio-glass animate-studio-rise w-full max-w-3xl rounded-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4 bg-[#050507]/90">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E6A93C]/40 bg-[#E6A93C]/10 text-[#E6A93C]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="admin-panel-title"
                className="font-display text-base sm:text-lg font-bold text-[#FAFAFA] truncate"
              >
                Admin Studio — Media Vault
              </h2>
              <p className="text-xs text-[#A1A1AA] truncate">
                Direct resilient uploads, music approvals &amp; catalog management
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isUploading}
            onClick={onClose}
            aria-label="Close Admin panel"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] disabled:opacity-40 cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-[#050507]/80 px-5 py-2.5">
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'upload'
                ? 'studio-btn-gold'
                : 'border border-white/10 bg-[#0B0B10] text-[#D4D4D8] hover:text-[#FAFAFA]'
            }`}
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>Upload Media</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('approvals')}
            className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'approvals'
                ? 'studio-btn-gold'
                : pendingSubmissions.length > 0
                  ? 'border border-[#E6A93C]/60 bg-[#E6A93C]/15 text-[#E6A93C] hover:bg-[#E6A93C]/25'
                  : 'border border-white/10 bg-[#0B0B10] text-[#D4D4D8] hover:text-[#FAFAFA]'
            }`}
          >
            <Music2 className="h-4 w-4" aria-hidden="true" />
            <span>
              Music Approvals{pendingSubmissions.length > 0 ? ` (${pendingSubmissions.length})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('manage')}
            className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'manage'
                ? 'studio-btn-gold'
                : 'border border-white/10 bg-[#0B0B10] text-[#D4D4D8] hover:text-[#FAFAFA]'
            }`}
          >
            <Layers className="h-4 w-4" aria-hidden="true" />
            <span>Manage Titles ({movies.length})</span>
          </button>
        </div>

        {/* Tab 1: Upload Movie / Temple Music */}
        {activeTab === 'upload' && (
          <form
            onSubmit={handleSubmit}
            className="p-5 sm:p-6 space-y-5 max-h-[78vh] overflow-y-auto"
          >
            {/* Upload Media Selection: Movie / Video vs Temple Music */}
            <div className="studio-card rounded-xl p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold text-[#FAFAFA]">Upload Type</span>
                  <p className="text-[11px] text-[#71717A]">
                    Select Temple Music to publish songs (MP3, M4A, WAV, FLAC) or music videos
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-white/10 bg-[#050507] p-1">
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => handleSelectUploadMediaKind('video')}
                    className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      uploadMediaKind === 'video'
                        ? 'studio-btn-gold'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    <Film className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Movie / Video</span>
                  </button>
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => handleSelectUploadMediaKind('music')}
                    className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      uploadMediaKind === 'music'
                        ? 'studio-btn-gold'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    <Music2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Temple Music</span>
                  </button>
                </div>
              </div>
            </div>

            {(isLowDataActive || isCellular) && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E6A93C]/35 bg-[#E6A93C]/10 px-4 py-3 text-xs">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <Wifi className="h-4 w-4 text-[#E6A93C] shrink-0 mt-0.5" aria-hidden="true" />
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
                    className="h-4 w-4 accent-[#E6A93C]"
                  />
                  <span>Upload on Wi-Fi only</span>
                </label>
              </div>
            )}

            {/* Upload Destination Switcher + Optional Public Cloudinary Unsigned Preset */}
            <div className="studio-card rounded-xl p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#FAFAFA]">Upload Destination</span>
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
                    onClick={() => setUploadTarget('cloudinary')}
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

              {uploadTarget === 'cloudinary' && !cloudinaryConfig.isConfigured && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 space-y-2.5 text-xs">
                  <p className="text-amber-100 font-medium">
                    Connect Cloudinary (Unsigned Upload Preset only — no API key or secret)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={cloudNameInput}
                      onChange={(e) => setCloudNameInput(e.target.value)}
                      placeholder="Public Cloud Name (e.g. my-cinema)"
                      aria-label="Cloudinary Cloud Name"
                      className="min-h-[44px] w-full rounded-lg border border-white/10 bg-[#050507] px-3 py-1.5 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={presetInput}
                      onChange={(e) => setPresetInput(e.target.value)}
                      placeholder="Unsigned Upload Preset (e.g. temple_unsigned)"
                      aria-label="Cloudinary Unsigned Upload Preset"
                      className="min-h-[44px] w-full rounded-lg border border-white/10 bg-[#050507] px-3 py-1.5 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-amber-200/80">
                      Or use Cloud Storage (2 GB) for direct resumable uploads without presets.
                    </span>
                    <button
                      type="button"
                      onClick={handleSaveCloudSettings}
                      className="studio-btn-gold min-h-[44px] rounded-lg px-3.5 py-1.5 text-xs font-bold cursor-pointer"
                    >
                      Save Preset
                    </button>
                  </div>
                </div>
              )}

              {uploadTarget === 'cloudinary' && cloudinaryConfig.isConfigured && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#A1A1AA]">
                  <span>
                    Active cloud: <strong className="text-[#E6A93C]">{cloudinaryConfig.cloudName}</strong> · preset:{' '}
                    <strong className="text-[#FAFAFA]">{cloudinaryConfig.uploadPreset}</strong>
                  </span>
                  {cloudinaryConfig.source === 'local' && (
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={handleClearCloudSettings}
                      className="min-h-[44px] px-2 text-[#71717A] hover:text-red-300 cursor-pointer"
                    >
                      Change preset
                    </button>
                  )}
                </div>
              )}

              {videoFile &&
                videoFile.size > CLOUDINARY_FREE_VIDEO_LIMIT_BYTES && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-100">
                    <span>
                      Selected file is <strong>{formatFileSize(videoFile.size)}</strong> (&gt;100 MB) — automatically directed to <strong>Cloud Storage (2 GB)</strong> with resumable chunking, pause &amp; retry.
                    </span>
                    {uploadTarget === 'cloudinary' && (
                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() => setUploadTarget('firebase')}
                        className="studio-btn-gold min-h-[48px] rounded-md px-3 py-1.5 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                      >
                        Use Cloud Storage (2 GB)
                      </button>
                    )}
                  </div>
                )}

              <p className="text-[11px] text-[#71717A] leading-relaxed">
                Automatic multi-backend failover active: if one upload server stalls or rejects, Temple Studio automatically fails over cleanly.
              </p>
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            {/* Poster & Media File Upload Pickers */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Poster Image Upload */}
              <div className="studio-card rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#FAFAFA] flex items-center gap-1.5">
                    <ImageIcon className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                    {uploadMediaKind === 'music' ? 'Cover Art (Optional)' : 'Poster Image'}
                  </span>
                  <span className="font-mono text-[10px] text-[#71717A]">
                    JPG / PNG / WEBP · Max 10 MB
                  </span>
                </div>

                <input
                  ref={posterInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    e.currentTarget.value = '';
                    handleSelectPoster(selected);
                  }}
                />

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
                    handleSelectPoster(dropped);
                  }}
                  onClick={() => !isUploading && posterInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ' ') && !isUploading) {
                      e.preventDefault();
                      posterInputRef.current?.click();
                    }
                  }}
                  className={`relative flex aspect-[16/10] w-full flex-col items-center justify-center overflow-hidden rounded-lg border border-dashed transition-colors cursor-pointer ${
                    isDraggingPoster
                      ? 'border-[#E6A93C] bg-[#E6A93C]/10'
                      : 'border-white/15 bg-[#050507] hover:border-[#E6A93C]'
                  }`}
                >
                  {posterPreviewUrl ? (
                    <img
                      src={posterPreviewUrl}
                      alt="Poster preview"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="p-4 text-center">
                      <ImageIcon className="mx-auto h-6 w-6 text-[#E6A93C] mb-1.5" aria-hidden="true" />
                      <p className="text-xs font-medium text-[#FAFAFA]">
                        {uploadMediaKind === 'music' || uploadTarget === 'server'
                          ? 'Drop or tap cover art'
                          : 'Drop or tap poster'}
                      </p>
                      <p className="text-[11px] text-[#71717A] mt-0.5">Up to 10 MB</p>
                    </div>
                  )}
                </div>

                {posterFile && (
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#A1A1AA]">
                    <span className="truncate">{posterFile.name}</span>
                    <span className="shrink-0">{formatFileSize(posterFile.size)}</span>
                  </div>
                )}

                {(isUploading || posterProgress > 0) && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#E6A93C]">
                      <span>Poster upload</span>
                      <span>{posterProgress}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full bg-[#E6A93C] transition-all duration-150"
                        style={{ width: `${posterProgress}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Media File Upload (Video or Music) */}
              <div className="studio-card rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#FAFAFA] flex items-center gap-1.5">
                    {uploadMediaKind === 'music' ? (
                      <Music2 className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                    ) : (
                      <Video className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                    )}
                    {uploadMediaKind === 'music' ? 'Music / Audio File' : 'Video File'}
                  </span>
                  <span className="font-mono text-[10px] text-[#71717A]">
                    {uploadMediaKind === 'music'
                      ? 'MP3 / M4A / WAV / MP4 · Max 2 GB'
                      : 'MP4 / WEBM / MKV / MOV · Max 2 GB'}
                  </span>
                </div>

                <input
                  ref={videoInputRef}
                  type="file"
                  accept={
                    uploadMediaKind === 'music'
                      ? 'audio/*,.mp3,.m4a,.m4b,.m4r,.wav,.aac,.ogg,.oga,.flac,.opus,.wma,.weba,.amr,.aif,.aiff,.caf,.mpga,video/*,.mp4,.webm,.mkv,.mov'
                      : 'video/*,.mp4,.webm,.mkv,.mov,.m4v,.3gp,.3g2,.avi,.mpeg,.mpg,.ts,.mts,.m2ts,audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac'
                  }
                  className="hidden"
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    e.currentTarget.value = '';
                    handleSelectVideo(selected);
                  }}
                />

                {videoPreviewUrl ? (
                  <div className="space-y-2">
                    {isAudioSelected ? (
                      <div className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-3 rounded-lg border border-[#E6A93C]/40 bg-[#050507] p-4">
                        <Music2 className="h-8 w-8 text-[#E6A93C]" aria-hidden="true" />
                        <audio src={videoPreviewUrl} controls className="w-full" />
                      </div>
                    ) : (
                      <div className="aspect-[16/10] w-full overflow-hidden rounded-lg border border-white/10 bg-black">
                        <video
                          src={videoPreviewUrl}
                          controls
                          playsInline
                          className="h-full w-full object-contain"
                        />
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => videoInputRef.current?.click()}
                      className="min-h-[44px] inline-flex items-center text-xs font-medium text-[#E6A93C] hover:underline disabled:opacity-40 cursor-pointer"
                    >
                      Choose a different {isAudioSelected ? 'song or media file' : 'video file'}
                    </button>
                  </div>
                ) : (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (!isUploading) setIsDraggingVideo(true);
                    }}
                    onDragLeave={() => setIsDraggingVideo(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDraggingVideo(false);
                      if (isUploading) return;
                      const dropped = e.dataTransfer.files?.[0];
                      handleSelectVideo(dropped);
                    }}
                    onClick={() => !isUploading && videoInputRef.current?.click()}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && !isUploading) {
                        e.preventDefault();
                        videoInputRef.current?.click();
                      }
                    }}
                    className={`flex aspect-[16/10] w-full flex-col items-center justify-center rounded-lg border border-dashed transition-colors cursor-pointer ${
                      isDraggingVideo
                        ? 'border-[#E6A93C] bg-[#E6A93C]/10'
                        : 'border-white/15 bg-[#050507] hover:border-[#E6A93C]'
                    }`}
                  >
                    {uploadMediaKind === 'music' ? (
                      <Music2 className="h-6 w-6 text-[#E6A93C] mb-1.5" aria-hidden="true" />
                    ) : (
                      <Film className="h-6 w-6 text-[#E6A93C] mb-1.5" aria-hidden="true" />
                    )}
                    <p className="text-xs font-medium text-[#FAFAFA]">
                      {uploadMediaKind === 'music' ? 'Drop or tap to select song' : 'Drop or tap to select video'}
                    </p>
                    <p className="text-[11px] text-[#71717A] mt-0.5">
                      {uploadMediaKind === 'music'
                        ? 'MP3, M4A, WAV, FLAC, OGG, or MP4 · Up to 2 GB'
                        : 'MP4, WEBM, MKV, MOV · Up to 2 GB'}
                    </p>
                  </div>
                )}

                {videoFile ? (
                  <>
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#A1A1AA]">
                      <span className="truncate">{videoFile.name}</span>
                      <span className="shrink-0">{formatFileSize(videoFile.size)}</span>
                    </div>

                    {!isAudioSelected && (
                      <VideoCompressPanel
                        videoFile={videoFile}
                        durationSec={videoDurationSec}
                        disabled={isUploading}
                        isUploading={isUploading || isPaused}
                        onPauseOrAbortForCompress={handleCancelUpload}
                        onCompressedFile={(compressedFile, recommendedQuality, autoUpload) => {
                          if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
                          setVideoFile(compressedFile);
                          setVideoPreviewUrl(URL.createObjectURL(compressedFile));
                          setQuality(recommendedQuality);
                          setVideoProgress(0);
                          setHasSavedResume(false);
                          setIsPaused(false);
                          setFormError(null);
                          if (autoUpload) {
                            onNotify(
                              `Compressed to ${formatFileSize(compressedFile.size)} (${recommendedQuality}) — restarting fast upload!`
                            );
                            void startAdminUpload(compressedFile, recommendedQuality);
                          } else {
                            onNotify(
                              `Video compressed to ${formatFileSize(compressedFile.size)} (${recommendedQuality}). Ready to upload!`
                            );
                          }
                        }}
                        onRestoreOriginal={(originalFile) => {
                          if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
                          setVideoFile(originalFile);
                          setVideoPreviewUrl(URL.createObjectURL(originalFile));
                          setVideoProgress(0);
                        }}
                      />
                    )}
                  </>
                ) : uploadMediaKind === 'video' ? (
                  <p className="text-[11px] text-[#A1A1AA]">
                    Built-in <strong className="text-[#E6A93C]">Compress Movie (360p / 480p / Fit &lt; 95 MB)</strong> lets you shrink file size before or while uploading for much faster transfer.
                  </p>
                ) : null}

                {(isUploading || videoProgress > 0) && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#E6A93C]">
                      <span>{uploadMediaKind === 'music' ? 'Music upload' : 'Video upload'}</span>
                      <span>
                        {uploadSpeedText ? `${uploadSpeedText} · ` : ''}
                        {videoProgress}%
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#27272A]">
                      <div
                        className="h-full bg-[#E6A93C] transition-all duration-150"
                        style={{ width: `${videoProgress}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Metadata Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="admin-movie-title"
                  className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                >
                  {uploadMediaKind === 'music' ? 'Song Title *' : 'Title *'}
                </label>
                <input
                  id="admin-movie-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={uploadMediaKind === 'music' ? 'e.g. Temple Worship Anthem' : 'e.g. Lagos Horizon'}
                  className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                />
              </div>

              {uploadMediaKind === 'music' ? (
                <div>
                  <label
                    htmlFor="admin-music-artist"
                    className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                  >
                    Artist / Performer
                  </label>
                  <input
                    id="admin-music-artist"
                    type="text"
                    value={artist}
                    onChange={(e) => setArtist(e.target.value)}
                    placeholder="e.g. TempleSolo"
                    className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                  />
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="admin-movie-director"
                    className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                  >
                    Director
                  </label>
                  <input
                    id="admin-movie-director"
                    type="text"
                    value={director}
                    onChange={(e) => setDirector(e.target.value)}
                    placeholder="e.g. Temple Solos"
                    className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="admin-movie-trailer"
                  className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                >
                  Optional Trailer URL
                </label>
                <div className="relative">
                  <LinkIcon
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]"
                    aria-hidden="true"
                  />
                  <input
                    id="admin-movie-trailer"
                    type="url"
                    value={trailerUrl}
                    onChange={(e) => setTrailerUrl(e.target.value)}
                    placeholder="https://..."
                    className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] pl-9 pr-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="admin-movie-description"
                className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
              >
                Description
              </label>
              <textarea
                id="admin-movie-description"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Write a synopsis or description..."
                className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none resize-none"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
              <div>
                <label
                  htmlFor="admin-movie-year"
                  className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                >
                  Year
                </label>
                <input
                  id="admin-movie-year"
                  type="number"
                  min={1900}
                  max={2035}
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm font-mono tabular-nums text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-movie-rating"
                  className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                >
                  Rating (1-10)
                </label>
                <input
                  id="admin-movie-rating"
                  type="number"
                  min={1}
                  max={10}
                  step="0.1"
                  value={imdbRating}
                  onChange={(e) => setImdbRating(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm font-mono tabular-nums text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                />
              </div>

                {uploadMediaKind === 'music' ? (
                  <div>
                    <label
                      htmlFor="admin-music-subgenre"
                      className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                    >
                      Music Style
                    </label>
                    <select
                      id="admin-music-subgenre"
                      value={musicSubGenre}
                      onChange={(e) => setMusicSubGenre(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-2 text-sm text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                    >
                      {TEMPLE_MUSIC_SUBGENRES.map((sg) => (
                        <option key={sg} value={sg}>
                          {sg}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <>
                    <div>
                      <label
                        htmlFor="admin-movie-genre"
                        className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                      >
                        Genre
                      </label>
                      <select
                        id="admin-movie-genre"
                        value={genre}
                        onChange={(e) => setGenre(e.target.value as MovieGenre)}
                        className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-2 text-sm text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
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
                        htmlFor="admin-movie-category"
                        className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                      >
                        Category
                      </label>
                      <select
                        id="admin-movie-category"
                        value={category}
                        onChange={(e) => setCategory(e.target.value as CategoryOption)}
                        className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-2 text-sm text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                      >
                        {CATEGORY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

              <div>
                <label
                  htmlFor="admin-movie-age"
                  className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                >
                  Age Rating
                </label>
                <select
                  id="admin-movie-age"
                  value={ageRating}
                  onChange={(e) => setAgeRating(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-2 text-sm font-mono text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                >
                  {AGE_RATINGS.map((rating) => (
                    <option key={rating} value={rating}>
                      {rating}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="admin-movie-runtime"
                  className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                >
                  Runtime
                </label>
                <input
                  id="admin-movie-runtime"
                  type="text"
                  value={runtime}
                  onChange={(e) => setRuntime(e.target.value)}
                  placeholder={uploadMediaKind === 'music' ? 'e.g. 3m 45s' : 'e.g. 2h 05m'}
                  className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm font-mono text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-movie-quality"
                  className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                >
                  Quality
                </label>
                <select
                  id="admin-movie-quality"
                  value={quality}
                  onChange={(e) => setQuality(e.target.value as MovieQuality)}
                  className="min-h-[44px] w-full rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-2 text-sm text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                >
                  <option value="4K UHD">4K UHD</option>
                  <option value="1080p HD">1080p HD</option>
                  <option value="720p HD">720p HD</option>
                  <option value="480p HD">480p HD</option>
                  <option value="360p HD">360p HD</option>
                </select>
              </div>
            </div>

            {(isUploading || isPaused || isStalled || isQuickCompressing) && (
              <div className="rounded-xl border border-[#E6A93C]/30 bg-[#09090B] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#E6A93C]">
                  <span>
                    {isQuickCompressing
                      ? `${uploadStatusNote || 'Compressing movie...'} (${quickCompressPct}%)`
                      : uploadStatusNote || 'Uploading...'}
                  </span>
                  <span className="text-[#FAFAFA] font-bold">
                    {isQuickCompressing
                      ? `${quickCompressPct}%`
                      : `${uploadSpeedText ? `${uploadSpeedText} · ` : ''}${videoProgress}%`}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#27272A]">
                  <div
                    className="h-full bg-[#E6A93C] transition-all duration-150"
                    style={{ width: `${isQuickCompressing ? quickCompressPct : videoProgress}%` }}
                  />
                </div>
                {isStalled && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                    <span>Upload stalled. Tap to retry.</span>
                    <button
                      type="button"
                      onClick={handleResumeOrRetryUpload}
                      className="min-h-[48px] inline-flex items-center gap-1.5 rounded-lg bg-[#E6A93C] px-4 py-2 text-xs font-bold text-[#0A0A0C] hover:bg-[#F5C563] cursor-pointer"
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      <span>Retry Upload</span>
                    </button>
                  </div>
                )}
                {isBrowserVideoCompressionSupported() && videoFile && !isAudioSelected && !isQuickCompressing && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#27272A]/80">
                    <span className="text-[11px] text-[#A1A1AA]">
                      Upload slow? Compress movie to upload faster:
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleQuickCompressAndReupload('360p')}
                        className="min-h-[48px] rounded-lg border border-[#E6A93C]/45 bg-[#E6A93C]/10 px-3 py-1.5 text-xs font-semibold text-[#F5C563] hover:bg-[#E6A93C]/20 cursor-pointer"
                      >
                        360p Fastest
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleQuickCompressAndReupload('480p')}
                        className="min-h-[48px] rounded-lg border border-[#27272A] bg-[#111114] px-3 py-1.5 text-xs font-medium text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] cursor-pointer"
                      >
                        480p HD
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleQuickCompressAndReupload('fit-100mb')}
                        className="min-h-[48px] rounded-lg border border-[#27272A] bg-[#111114] px-3 py-1.5 text-xs font-medium text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] cursor-pointer"
                      >
                        Fit &lt; 95 MB
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-end gap-3 pt-3 border-t border-[#27272A]">
              {isUploading ? (
                <>
                  <button
                    type="button"
                    onClick={handlePauseUpload}
                    className="min-h-[48px] inline-flex items-center gap-1.5 rounded-xl border border-[#E6A93C]/45 bg-[#E6A93C]/10 px-4 py-2 text-xs sm:text-sm font-semibold text-[#F5C563] hover:bg-[#E6A93C]/20 cursor-pointer"
                  >
                    <Pause className="h-4 w-4" aria-hidden="true" />
                    <span>Pause</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelUpload}
                    className="min-h-[48px] rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs sm:text-sm font-semibold text-red-200 hover:bg-red-500/20 cursor-pointer"
                  >
                    Cancel Upload
                  </button>
                </>
              ) : isQuickCompressing ? (
                <button
                  type="button"
                  onClick={handleCancelUpload}
                  className="min-h-[48px] rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs sm:text-sm font-semibold text-red-200 hover:bg-red-500/20 cursor-pointer"
                >
                  Stop Compressing
                </button>
              ) : isPaused || isStalled ? (
                <button
                  type="button"
                  onClick={handleCancelUpload}
                  className="min-h-[48px] rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs sm:text-sm font-semibold text-red-200 hover:bg-red-500/20 cursor-pointer"
                >
                  Cancel Upload
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[48px] rounded-xl border border-[#27272A] bg-[#18181B] px-4 py-2 text-xs sm:text-sm font-medium text-[#FAFAFA] hover:bg-[#27272A] cursor-pointer"
                >
                  Close
                </button>
              )}

              <button
                type={isPaused || isStalled ? 'button' : 'submit'}
                onClick={isPaused || isStalled ? handleResumeOrRetryUpload : undefined}
                disabled={isUploading || isQuickCompressing}
                className="studio-btn-gold min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2 text-xs sm:text-sm font-bold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {isStalled ? (
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                ) : isPaused || hasSavedResume ? (
                  <Play className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Upload className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {isQuickCompressing
                    ? `Compressing (${quickCompressPct}%)...`
                    : isUploading
                      ? `Uploading (${videoProgress}%)...`
                      : isStalled
                        ? `Retry Upload (${videoProgress}%)`
                        : isPaused
                          ? `Resume Upload (${videoProgress}%)`
                          : hasSavedResume
                            ? 'Resume Upload'
                            : 'Upload & Publish'}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* Tab 2: Manage Titles */}
        {activeTab === 'manage' && (
          <div className="p-5 sm:p-6 space-y-4 max-h-[78vh] overflow-y-auto">
            {sortedManageMovies.length === 0 ? (
              <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-8 text-center">
                <Film className="mx-auto h-8 w-8 text-[#71717A] mb-2" aria-hidden="true" />
                <p className="text-sm font-semibold text-[#FAFAFA]">No titles in the vault yet</p>
                <p className="text-xs text-[#71717A] mt-1">
                  Switch to Upload Movie to publish your first Cloudinary release.
                </p>
              </div>
            ) : (
              sortedManageMovies.map((movie) => {
                const isEditing = editingId === movie.id;
                const isConfirmDelete = confirmDeleteId === movie.id;

                return (
                  <div
                    key={movie.id}
                    className="rounded-xl border border-[#27272A] bg-[#09090B] p-3.5 sm:p-4 space-y-3"
                  >
                    <div className="flex items-start gap-3">
                      <div className="h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-[#18181B] border border-[#27272A]">
                        {movie.posterUrl ? (
                          <img
                            src={movie.posterUrl}
                            alt={movie.title}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center">
                            <Film className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-display text-sm font-semibold text-[#FAFAFA] truncate">
                            {movie.title}
                          </h3>
                          {movie.cloudinaryUploaded && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              Cloudinary
                            </span>
                          )}
                        </div>

                        <p className="text-[11px] font-mono text-[#A1A1AA] mt-0.5">
                          {movie.category || 'Movies'} · {movie.genre} · {movie.year} ·{' '}
                          {movie.ageRating || '16+'} · {movie.duration}
                        </p>

                        {(movie.videoPublicId || movie.posterPublicId || movie.cloudinaryPublicId) && (
                          <p className="text-[10px] font-mono text-[#71717A] mt-1 truncate">
                            public_id:{' '}
                            {movie.videoPublicId || movie.cloudinaryPublicId || movie.posterPublicId}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => (isEditing ? setEditingId(null) : beginEdit(movie))}
                          aria-label={`Edit ${movie.title}`}
                          className="min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#050507] px-3 py-1.5 text-xs font-medium text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                          <span className="hidden sm:inline">{isEditing ? 'Close' : 'Edit'}</span>
                        </button>

                        {!isConfirmDelete ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(movie.id)}
                            aria-label={`Delete ${movie.title}`}
                            className="min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#050507] px-3 py-1.5 text-xs font-medium text-red-300 hover:border-red-500/50 hover:bg-red-500/10 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="hidden sm:inline">Delete</span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDelete(movie)}
                              className="min-h-[44px] rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[44px] rounded-lg border border-white/10 bg-[#050507] px-3 py-1.5 text-xs text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {isEditing && (
                      <div className="border-t border-[#27272A] pt-3 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div>
                            <label className="block text-[11px] text-[#A1A1AA] mb-1">Title</label>
                            <input
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              className="min-h-[40px] w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-1.5 text-xs text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#A1A1AA] mb-1">Director</label>
                            <input
                              type="text"
                              value={editDirector}
                              onChange={(e) => setEditDirector(e.target.value)}
                              className="min-h-[40px] w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-1.5 text-xs text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#A1A1AA] mb-1">
                              Trailer URL
                            </label>
                            <input
                              type="url"
                              value={editTrailerUrl}
                              onChange={(e) => setEditTrailerUrl(e.target.value)}
                              placeholder="https://..."
                              className="min-h-[40px] w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-1.5 text-xs text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] text-[#A1A1AA] mb-1">
                            Description
                          </label>
                          <textarea
                            rows={2}
                            value={editDescription}
                            onChange={(e) => setEditDescription(e.target.value)}
                            className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-1.5 text-xs text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none resize-none"
                          />
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
                          <div>
                            <label className="block text-[11px] text-[#A1A1AA] mb-1">Year</label>
                            <input
                              type="number"
                              min={1900}
                              max={2035}
                              value={editYear}
                              onChange={(e) => setEditYear(e.target.value)}
                              className="min-h-[40px] w-full rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-1.5 text-xs font-mono text-[#FAFAFA]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#A1A1AA] mb-1">Rating</label>
                            <input
                              type="number"
                              min={1}
                              max={10}
                              step="0.1"
                              value={editImdbRating}
                              onChange={(e) => setEditImdbRating(e.target.value)}
                              className="min-h-[40px] w-full rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-1.5 text-xs font-mono text-[#FAFAFA]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#A1A1AA] mb-1">Genre</label>
                            <select
                              value={editGenre}
                              onChange={(e) => setEditGenre(e.target.value as MovieGenre)}
                              className="min-h-[40px] w-full rounded-lg border border-[#27272A] bg-[#111114] px-2 py-1.5 text-xs text-[#FAFAFA]"
                            >
                              {GENRES.map((g) => (
                                <option key={g} value={g}>
                                  {g}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#A1A1AA] mb-1">Category</label>
                            <select
                              value={editCategory}
                              onChange={(e) => setEditCategory(e.target.value as CategoryOption)}
                              className="min-h-[40px] w-full rounded-lg border border-[#27272A] bg-[#111114] px-2 py-1.5 text-xs text-[#FAFAFA]"
                            >
                              {CATEGORY_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#A1A1AA] mb-1">
                              Age Rating
                            </label>
                            <select
                              value={editAgeRating}
                              onChange={(e) => setEditAgeRating(e.target.value)}
                              className="min-h-[40px] w-full rounded-lg border border-[#27272A] bg-[#111114] px-2 py-1.5 text-xs font-mono text-[#FAFAFA]"
                            >
                              {AGE_RATINGS.map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#A1A1AA] mb-1">Runtime</label>
                            <input
                              type="text"
                              value={editRuntime}
                              onChange={(e) => setEditRuntime(e.target.value)}
                              className="min-h-[40px] w-full rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-1.5 text-xs font-mono text-[#FAFAFA]"
                            />
                          </div>
                        </div>

                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="min-h-[44px] rounded-lg border border-white/10 bg-[#050507] px-3.5 py-1.5 text-xs text-[#D4D4D8] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingEdit}
                            onClick={() => void handleSaveEdit(movie.id)}
                            className="studio-btn-gold min-h-[44px] rounded-lg px-4 py-1.5 text-xs font-bold disabled:opacity-50 cursor-pointer"
                          >
                            {savingEdit ? 'Saving...' : 'Save Changes'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab 3: Pending Music Approvals */}
        {activeTab === 'approvals' && (
          <div className="p-5 sm:p-6 space-y-4 max-h-[78vh] overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#FAFAFA]">
                  Community Music Queue
                </h3>
                <p className="text-xs text-[#A1A1AA]">
                  Reels go live immediately without review; user-uploaded music stays Pending until you approve it.
                </p>
              </div>
              <span className="text-xs font-mono text-[#E6A93C]">
                {pendingSubmissions.length} pending
              </span>
            </div>

            {sortedSubmissions.length === 0 ? (
              <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-8 text-center">
                <Music2 className="mx-auto h-8 w-8 text-[#71717A] mb-2" aria-hidden="true" />
                <p className="text-sm font-semibold text-[#FAFAFA]">No music submissions yet</p>
                <p className="text-xs text-[#71717A] mt-1">
                  When members upload music tracks, they will appear here as Pending for your approval.
                </p>
              </div>
            ) : (
              sortedSubmissions.map((sub) => {
                const isBusy = moderatingId === sub.submissionId;
                const isVideoTrack = sub.mimeType.startsWith('video/');
                return (
                  <div
                    key={sub.submissionId}
                    className="rounded-xl border border-[#27272A] bg-[#09090B] p-4 space-y-3"
                  >
                    <div className="flex items-start gap-3">
                      <img
                        src={sub.posterUrl || '/app-icon.jpg'}
                        alt={sub.title}
                        className="h-14 w-14 rounded-lg border border-[#27272A] object-cover shrink-0 bg-[#18181B]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-display text-sm font-semibold text-[#FAFAFA] truncate">
                            {sub.title}
                          </h4>
                          <span className="text-xs font-medium inline-flex items-center gap-1">
                            {sub.status === 'approved' ? (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                                <span className="text-emerald-300">Approved</span>
                              </>
                            ) : sub.status === 'rejected' ? (
                              <>
                                <XCircle className="h-3.5 w-3.5 text-red-400" aria-hidden="true" />
                                <span className="text-red-300">Declined</span>
                              </>
                            ) : (
                              <>
                                <Clock className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                                <span className="text-[#E5A93B]">Pending</span>
                              </>
                            )}
                          </span>
                        </div>

                        <p className="text-xs text-[#D4D4D8] mt-0.5">
                          Artist: <strong>{sub.artist}</strong> · {sub.musicGenre} · {sub.duration} · {formatFileSize(sub.fileSizeBytes)}
                        </p>
                        <p className="text-[11px] text-[#71717A] mt-0.5">
                          Uploaded by {sub.submitterName} · {new Date(sub.createdAtMs).toLocaleString()}
                        </p>
                        {sub.synopsis && (
                          <p className="text-xs text-[#A1A1AA] mt-1.5 line-clamp-2">
                            {sub.synopsis}
                          </p>
                        )}
                      </div>
                    </div>

                    {sub.audioUrl && (
                      <div>
                        {isVideoTrack ? (
                          <video
                            controls
                            preload="metadata"
                            src={sub.audioUrl}
                            className="w-full max-h-48 rounded-lg bg-black"
                          />
                        ) : (
                          <audio
                            controls
                            preload="metadata"
                            src={sub.audioUrl}
                            className="w-full h-10"
                          />
                        )}
                      </div>
                    )}

                    {sub.status === 'pending' ? (
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-white/10">
                        <input
                          type="text"
                          value={rejectReasons[sub.submissionId] || ''}
                          onChange={(e) =>
                            setRejectReasons((prev) => ({
                              ...prev,
                              [sub.submissionId]: e.target.value,
                            }))
                          }
                          placeholder="Optional decline note for uploader..."
                          className="flex-1 min-h-[44px] rounded-lg border border-white/10 bg-[#050507] px-3 py-1.5 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                        />
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {onApproveMusicSubmission && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setModeratingId(sub.submissionId);
                                try {
                                  await onApproveMusicSubmission(sub);
                                } finally {
                                  setModeratingId(null);
                                }
                              }}
                              className="studio-btn-gold min-h-[44px] inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold disabled:opacity-50 cursor-pointer"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{isBusy ? 'Approving...' : 'Approve & Publish'}</span>
                            </button>
                          )}
                          {onRejectMusicSubmission && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setModeratingId(sub.submissionId);
                                try {
                                  await onRejectMusicSubmission(
                                    sub.submissionId,
                                    rejectReasons[sub.submissionId] || ''
                                  );
                                } finally {
                                  setModeratingId(null);
                                }
                              }}
                              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/20 disabled:opacity-50 cursor-pointer"
                            >
                              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Decline</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs">
                        <span className="text-[#A1A1AA]">
                          {sub.reviewNote || (sub.status === 'approved' ? 'Published to Temple Music.' : 'Declined.')}
                        </span>
                        {onDeleteMusicSubmission && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setModeratingId(sub.submissionId);
                              try {
                                await onDeleteMusicSubmission(sub.submissionId);
                              } finally {
                                setModeratingId(null);
                              }
                            }}
                            className="min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#050507] px-3 py-1.5 text-xs text-[#A1A1AA] hover:text-red-300 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}
