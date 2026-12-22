import { useEffect, useMemo, useRef, useState } from 'react';
import { Clapperboard, Film, Loader2, Sparkles, Upload, Video, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  MAX_REEL_BYTES,
  MAX_REEL_DURATION_SEC,
  uploadReelVideo,
  validateMp4ReelFile,
} from '../services/socialService';
import type { Movie, ReelPost } from '../types/cinema';
import {
  extractVideoFirstFrameBlob,
  formatFilenameAsTitle,
  type ReelVideoQuality,
} from '../utils/reelMedia';

interface ReelUploadModalProps {
  isOpen: boolean;
  movies: Movie[];
  onClose: () => void;
  onUploaded: (reel: ReelPost) => void;
  onNotify: (msg: string) => void;
}

export function ReelUploadModal({
  isOpen,
  movies,
  onClose,
  onUploaded,
  onNotify,
}: ReelUploadModalProps) {
  const { user, profile, getIdToken } = useAuth();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [thumbnailBlob, setThumbnailBlob] = useState<Blob | null>(null);
  const [thumbnailPreviewUrl, setThumbnailPreviewUrl] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState<number>(0);
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [isAiGenerated, setIsAiGenerated] = useState<boolean | null>(null);
  const [uploadQuality, setUploadQuality] = useState<ReelVideoQuality>('360p');
  const [movieSearch, setMovieSearch] = useState('');
  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [validating, setValidating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [statusText, setStatusText] = useState('Uploading Reel video...');
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      if (thumbnailPreviewUrl) URL.revokeObjectURL(thumbnailPreviewUrl);
    };
  }, [previewUrl, thumbnailPreviewUrl]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploading) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, uploading, onClose]);

  const filteredMovies = useMemo(() => {
    const q = movieSearch.trim().toLowerCase();
    const list = q
      ? movies.filter(
          (m) =>
            m.title.toLowerCase().includes(q) ||
            m.genre.toLowerCase().includes(q)
        )
      : movies;
    return list.slice(0, 8);
  }, [movies, movieSearch]);

  if (!isOpen) return null;

  const processSelectedFile = async (file: File) => {
    setError(null);
    setValidating(true);
    try {
      const { durationSec: dur } = await validateMp4ReelFile(file);
      const firstFrame = await extractVideoFirstFrameBlob(file).catch(() => null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      if (thumbnailPreviewUrl) URL.revokeObjectURL(thumbnailPreviewUrl);
      const nextPreview = URL.createObjectURL(file);
      const nextThumbUrl = firstFrame ? URL.createObjectURL(firstFrame) : null;
      setSelectedFile(file);
      setThumbnailBlob(firstFrame);
      setThumbnailPreviewUrl(nextThumbUrl);
      setPreviewUrl(nextPreview);
      setDurationSec(dur);
      setTitle((prev) => prev.trim() || formatFilenameAsTitle(file.name));
    } catch (err) {
      const code = (err as { code?: string })?.code || 'reel/validation-failed';
      const message = err instanceof Error ? err.message : String(err);
      console.error(code, message);
      setSelectedFile(null);
      setThumbnailBlob(null);
      if (thumbnailPreviewUrl) {
        URL.revokeObjectURL(thumbnailPreviewUrl);
        setThumbnailPreviewUrl(null);
      }
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
      }
      setDurationSec(0);
      setError(code !== 'unknown' ? `[${code}] ${message}` : message);
    } finally {
      setValidating(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processSelectedFile(file);
  };

  const runUpload = async () => {
    if (!user || !selectedFile || uploading) return;

    if (isAiGenerated === null) {
      setError('Please select whether this reel is AI-generated or not before publishing.');
      return;
    }

    if (selectedFile.size <= 0 || selectedFile.size > MAX_REEL_BYTES) {
      const msg = `Video size (${selectedFile.size.toLocaleString()} bytes) exceeds the 25 MB (26,214,400 bytes) limit.`;
      console.error('reel/file-too-large', msg);
      setError(`[reel/file-too-large] ${msg}`);
      return;
    }
    if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > MAX_REEL_DURATION_SEC) {
      const msg = `Video duration (${durationSec.toFixed(1)}s) exceeds the ${MAX_REEL_DURATION_SEC}s limit.`;
      console.error('reel/duration-too-long', msg);
      setError(`[reel/duration-too-long] ${msg}`);
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setUploading(true);
    setProgressPct(0);
    setStatusText('Preparing Reel upload...');
    setError(null);
    try {
      const thumbToUpload =
        thumbnailBlob || (await extractVideoFirstFrameBlob(selectedFile).catch(() => null));
      const created = await uploadReelVideo({
        file: selectedFile,
        title: title.trim(),
        caption,
        isAiGenerated,
        thumbnailBlob: thumbToUpload,
        durationSec,
        movie: selectedMovie,
        authorUid: user.uid,
        authorName: profile?.displayName || user.displayName || 'Member',
        authorUsername: profile?.username,
        authorAvatarUrl: profile?.avatarUrl || user.photoURL || '',
        signal: controller.signal,
        onProgress: setProgressPct,
        onStatus: setStatusText,
        getAuthToken: (force = false) => getIdToken(force),
        videoQuality: uploadQuality,
      });
      onUploaded(created);
      onNotify('Reel published live!');
      setSelectedFile(null);
      setThumbnailBlob(null);
      if (thumbnailPreviewUrl) URL.revokeObjectURL(thumbnailPreviewUrl);
      setThumbnailPreviewUrl(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      setTitle('');
      setCaption('');
      setIsAiGenerated(null);
      setUploadQuality('360p');
      setSelectedMovie(null);
      setMovieSearch('');
      onClose();
    } catch (err) {
      const code = (err as { code?: string })?.code || (controller.signal.aborted ? 'reel/cancelled' : 'unknown');
      const message = err instanceof Error ? err.message : String(err || 'Upload failed.');
      console.error(code, message);
      if (controller.signal.aborted) {
        setError('Reel upload cancelled.');
      } else {
        setError(code !== 'unknown' ? `[${code}] ${message}` : message);
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runUpload();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Upload a Reel"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#050507]/90 p-3 sm:p-4 backdrop-blur-md overflow-y-auto"
    >
      <div className="studio-glass animate-studio-rise w-full max-w-lg rounded-2xl p-5 my-auto max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5 mb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E6A93C]/40 bg-[#E6A93C]/12 text-[#F5C563]">
              <Clapperboard className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-[#FAFAFA] tracking-tight">
                Publish Studio Reel
              </h2>
              <p className="font-mono text-[11px] tabular-nums text-[#A1A1AA]">
                MP4 · MOV · WEBM · Max {MAX_REEL_DURATION_SEC}s · {Math.round(MAX_REEL_BYTES / (1024 * 1024))} MB
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            aria-label="Close upload modal"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.08] bg-[#121218] text-[#A1A1AA] hover:border-[#E6A93C]/50 hover:text-[#FAFAFA] disabled:opacity-40 cursor-pointer transition-colors"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.mov,.webm,.m4v"
            onChange={handleFileChange}
            className="hidden"
          />

          {previewUrl && selectedFile ? (
            <div className="studio-card rounded-2xl p-3 space-y-2.5">
              <div className="relative aspect-[9/16] max-h-72 mx-auto overflow-hidden rounded-xl border border-white/[0.1] bg-[#050507]">
                <video
                  src={previewUrl}
                  poster={thumbnailPreviewUrl || undefined}
                  controls
                  playsInline
                  className="h-full w-full object-contain"
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-[#A1A1AA]">
                <div className="flex items-center gap-2 min-w-0">
                  {thumbnailPreviewUrl && (
                    <img
                      src={thumbnailPreviewUrl}
                      alt="Cover frame"
                      className="h-8 w-6 rounded object-cover border border-white/[0.12] shrink-0"
                    />
                  )}
                  <span className="truncate font-mono text-[11px] tabular-nums">
                    {selectedFile.name} · {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB ·{' '}
                    {durationSec.toFixed(1)}s
                  </span>
                </div>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-lg border border-white/[0.08] bg-[#121218] text-xs font-semibold text-[#F5C563] hover:border-[#E6A93C]/60 cursor-pointer shrink-0 transition-colors"
                >
                  Change video
                </button>
              </div>
              {durationSec > 0 && (selectedFile.size * 8) / durationSec > 3_500_000 && (
                <p className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  High-bitrate clip ({(((selectedFile.size * 8) / durationSec) / 1_000_000).toFixed(1)} Mbps). Keeping <strong>360p (Recommended)</strong> ensures smooth loading for viewers on mobile data.
                </p>
              )}
            </div>
          ) : (
            <button
              type="button"
              disabled={validating || uploading}
              onDragOver={(e) => {
                e.preventDefault();
                if (!uploading && !validating) setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (uploading || validating) return;
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) void processSelectedFile(dropped);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`w-full rounded-2xl border-2 border-dashed px-4 py-10 text-center transition-colors cursor-pointer ${
                isDragging
                  ? 'border-[#E6A93C] bg-[#E6A93C]/12'
                  : 'border-white/[0.14] bg-[#0B0B10] hover:border-[#E6A93C]/60'
              }`}
            >
              {validating ? (
                <div className="flex flex-col items-center gap-2.5 text-xs text-[#D4D4D8]">
                  <Loader2 className="h-7 w-7 animate-spin text-[#E6A93C]" aria-hidden="true" />
                  <span>Analyzing video duration &amp; cover frame...</span>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#E6A93C]/35 bg-[#E6A93C]/10 text-[#F5C563]">
                    <Video className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <span className="text-sm font-semibold text-[#FAFAFA]">
                    Drop or select Reel video
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA]">
                    MP4, MOV, or WEBM · Up to 30.5s · 25 MB max
                  </span>
                </div>
              )}
            </button>
          )}

          <div>
            <label htmlFor="reel-title" className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
              Title
            </label>
            <input
              id="reel-title"
              type="text"
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Give your reel a title (optional)..."
              className="w-full min-h-[44px] rounded-xl border border-white/[0.1] bg-[#0B0B10] px-3.5 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="reel-caption" className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
              Caption ({caption.length}/400)
            </label>
            <textarea
              id="reel-caption"
              rows={3}
              maxLength={400}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Share the story or scene highlight..."
              className="w-full rounded-xl border border-white/[0.1] bg-[#0B0B10] px-3.5 py-2.5 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none resize-none"
            />
          </div>

          <fieldset
            className={`rounded-2xl border p-3.5 space-y-2.5 transition-colors ${
              isAiGenerated === null
                ? 'border-[#E6A93C]/45 bg-[#E6A93C]/[0.05]'
                : 'border-white/[0.1] bg-[#0B0B10]'
            }`}
          >
            <legend className="px-1 text-xs font-semibold text-[#FAFAFA]">
              Content Tag: Is this reel AI-generated?{' '}
              <span className="text-[#F5C563]" aria-hidden="true">*</span>
            </legend>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={uploading}
                aria-pressed={isAiGenerated === true}
                onClick={() => {
                  setIsAiGenerated(true);
                  setError((prev) =>
                    prev?.includes('AI-generated') ? null : prev
                  );
                }}
                className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 ${
                  isAiGenerated === true
                    ? 'border-cyan-400/80 bg-cyan-500/20 text-cyan-100 shadow-[0_0_0_1px_rgba(34,211,238,0.3)]'
                    : 'border-white/[0.12] bg-[#121218] text-[#D4D4D8] hover:border-cyan-400/50 hover:text-[#FAFAFA]'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>AI-Generated</span>
              </button>
              <button
                type="button"
                disabled={uploading}
                aria-pressed={isAiGenerated === false}
                onClick={() => {
                  setIsAiGenerated(false);
                  setError((prev) =>
                    prev?.includes('AI-generated') ? null : prev
                  );
                }}
                className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 ${
                  isAiGenerated === false
                    ? 'border-[#F5C563]/85 bg-[#E6A93C]/20 text-[#FDE68A] shadow-[0_0_0_1px_rgba(245,197,99,0.3)]'
                    : 'border-white/[0.12] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C]/50 hover:text-[#FAFAFA]'
                }`}
              >
                <Video className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Not AI-Generated</span>
              </button>
            </div>
            <p className="text-[11px] text-[#A1A1AA]">
              {isAiGenerated === null
                ? 'Required: choose whether this reel contains AI-generated video or visuals.'
                : isAiGenerated
                  ? 'Tagged as AI-Generated. An AI badge will appear on this reel.'
                  : 'Tagged as Not AI-Generated (filmed or edited without generative AI).'}
            </p>
          </fieldset>

          <fieldset className="rounded-2xl border border-white/[0.1] bg-[#0B0B10] p-3.5 space-y-2.5">
            <legend className="px-1 text-xs font-semibold text-[#FAFAFA]">
              Playback Quality
            </legend>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={uploading}
                aria-pressed={uploadQuality === '360p'}
                onClick={() => setUploadQuality('360p')}
                className={`min-h-[44px] flex flex-col items-center justify-center rounded-xl border px-3 py-2 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 ${
                  uploadQuality === '360p'
                    ? 'border-[#F5C563]/85 bg-[#E6A93C]/20 text-[#FDE68A] shadow-[0_0_0_1px_rgba(245,197,99,0.3)]'
                    : 'border-white/[0.12] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C]/50 hover:text-[#FAFAFA]'
                }`}
              >
                <span>360p (Recommended)</span>
                <span className="text-[10px] font-normal text-[#A1A1AA]">
                  Fast load · Data saver
                </span>
              </button>
              <button
                type="button"
                disabled={uploading}
                aria-pressed={uploadQuality === 'original'}
                onClick={() => setUploadQuality('original')}
                className={`min-h-[44px] flex flex-col items-center justify-center rounded-xl border px-3 py-2 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 ${
                  uploadQuality === 'original'
                    ? 'border-[#F5C563]/85 bg-[#E6A93C]/20 text-[#FDE68A] shadow-[0_0_0_1px_rgba(245,197,99,0.3)]'
                    : 'border-white/[0.12] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C]/50 hover:text-[#FAFAFA]'
                }`}
              >
                <span>Original</span>
                <span className="text-[10px] font-normal text-[#A1A1AA]">
                  Full upload quality
                </span>
              </button>
            </div>
            <p className="text-[11px] text-[#A1A1AA]">
              {uploadQuality === '360p'
                ? 'Reels play automatically in 360p for fast loading; viewers can still switch to 720p HD anytime.'
                : 'Keeps the full uploaded video source. Viewers still start in 360p and can switch to 720p HD.'}
            </p>
          </fieldset>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#D4D4D8]">
              Tag a Movie (optional)
            </label>
            {selectedMovie ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E6A93C]/45 bg-[#E6A93C]/10 px-3 py-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={selectedMovie.posterUrl}
                    alt={selectedMovie.title}
                    className="h-10 w-7 rounded object-cover shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                      {selectedMovie.title}
                    </p>
                    <p className="font-mono text-[11px] tabular-nums text-[#D4D4D8]">
                      {selectedMovie.genre} · {selectedMovie.year}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedMovie(null)}
                  className="min-h-[44px] px-3 text-xs font-semibold text-[#F5C563] hover:underline cursor-pointer shrink-0"
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <input
                  type="search"
                  value={movieSearch}
                  onChange={(e) => setMovieSearch(e.target.value)}
                  placeholder="Search a movie to tag..."
                  className="w-full min-h-[44px] rounded-xl border border-white/[0.1] bg-[#0B0B10] px-3.5 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                />
                <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                  {filteredMovies.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedMovie(m)}
                      className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#0B0B10] px-3 py-1.5 text-xs text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                    >
                      <Film className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                      <span className="max-w-[150px] truncate">{m.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {uploading && (
            <div className="rounded-xl border border-[#E6A93C]/35 bg-[#0B0B10] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-[#F5C563] truncate">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{statusText || 'Uploading Reel video...'}</span>
                </span>
                <span className="font-mono font-bold tabular-nums text-[#FAFAFA] shrink-0">
                  {progressPct}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="h-full bg-gradient-to-r from-[#E6A93C] to-[#F5C563] transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 text-xs text-red-200 bg-red-500/10 border border-red-500/35 rounded-xl px-3.5 py-2.5"
            >
              <p className="break-words">{error}</p>
              <button
                type="button"
                disabled={uploading || validating}
                onClick={() => {
                  if (selectedFile) {
                    void runUpload();
                  } else {
                    setError(null);
                    fileInputRef.current?.click();
                  }
                }}
                className="min-h-[44px] shrink-0 rounded-xl border border-red-400/40 bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-red-100 hover:bg-red-500/30 disabled:opacity-40 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-white/[0.08]">
            {uploading ? (
              <button
                type="button"
                onClick={() => abortControllerRef.current?.abort()}
                className="min-h-[44px] rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/20 cursor-pointer"
              >
                Cancel Upload
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-white/[0.1] bg-[#121218] px-4 py-2 text-xs font-semibold text-[#D4D4D8] hover:text-[#FAFAFA] cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={!selectedFile || isAiGenerated === null || uploading || validating}
              className="studio-btn-gold min-h-[44px] inline-flex items-center gap-2 rounded-xl px-5 py-2 text-xs font-bold disabled:opacity-40 cursor-pointer"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>{uploading ? `Uploading ${progressPct}%` : 'Publish Reel'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
