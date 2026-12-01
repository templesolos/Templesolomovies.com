import { useEffect, useMemo, useRef, useState } from 'react';
import { Clapperboard, Film, Loader2, Upload, Video, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  MAX_REEL_BYTES,
  MAX_REEL_DURATION_SEC,
  uploadReelVideo,
  validateMp4ReelFile,
} from '../services/socialService';
import type { Movie, ReelPost } from '../types/cinema';
import { extractVideoFirstFrameBlob, formatFilenameAsTitle } from '../utils/reelMedia';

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
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState<number>(0);
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [movieSearch, setMovieSearch] = useState('');
  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null);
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
    };
  }, [previewUrl]);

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

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setValidating(true);
    try {
      const { durationSec: dur } = await validateMp4ReelFile(file);
      const firstFrame = await extractVideoFirstFrameBlob(file).catch(() => null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const nextPreview = URL.createObjectURL(file);
      setSelectedFile(file);
      setThumbnailBlob(firstFrame);
      setPreviewUrl(nextPreview);
      setDurationSec(dur);
      setTitle((prev) => prev.trim() || formatFilenameAsTitle(file.name));
    } catch (err) {
      const code = (err as { code?: string })?.code || 'reel/validation-failed';
      const message = err instanceof Error ? err.message : String(err);
      console.error(code, message);
      setSelectedFile(null);
      setThumbnailBlob(null);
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

  const runUpload = async () => {
    if (!user || !selectedFile || uploading) return;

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
      });
      onUploaded(created);
      onNotify('Reel published!');
      setSelectedFile(null);
      setThumbnailBlob(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      setTitle('');
      setCaption('');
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-4 backdrop-blur-sm overflow-y-auto"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#27272A] bg-[#111114] p-5 shadow-2xl my-auto max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-3 border-b border-[#27272A] pb-3 mb-4">
          <div className="flex items-center gap-2">
            <Clapperboard className="h-5 w-5 text-[#E5A93B]" />
            <div>
              <h2 className="font-display text-base font-bold text-[#FAFAFA]">Upload Reel</h2>
              <p className="text-[11px] text-[#A1A1AA]">
                MP4, MOV, or WEBM · Max {MAX_REEL_DURATION_SEC}s · Max {Math.round(MAX_REEL_BYTES / (1024 * 1024))} MB · Publishes live immediately
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            aria-label="Close upload modal"
            className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] disabled:opacity-40 cursor-pointer"
          >
            <X className="h-5 w-5" />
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
            <div className="space-y-2">
              <div className="relative aspect-[9/16] max-h-72 mx-auto overflow-hidden rounded-xl border border-[#27272A] bg-black">
                <video
                  src={previewUrl}
                  controls
                  playsInline
                  className="h-full w-full object-contain"
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#A1A1AA]">
                <span className="truncate">
                  {selectedFile.name} · {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB ·{' '}
                  {durationSec.toFixed(1)}s
                </span>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[48px] px-2 text-[#E5A93B] hover:underline cursor-pointer shrink-0"
                >
                  Change video
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={validating || uploading}
              onClick={() => fileInputRef.current?.click()}
              className="w-full rounded-2xl border-2 border-dashed border-[#27272A] bg-[#09090B] px-4 py-10 text-center hover:border-[#E5A93B]/60 transition-colors cursor-pointer"
            >
              {validating ? (
                <div className="flex flex-col items-center gap-2 text-xs text-[#A1A1AA]">
                  <Loader2 className="h-7 w-7 animate-spin text-[#E5A93B]" />
                  <span>Checking MP4 duration &amp; size...</span>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <Video className="h-8 w-8 text-[#E5A93B]" />
                  <span className="text-sm font-semibold text-[#FAFAFA]">Select Reel Video</span>
                  <span className="text-xs text-[#71717A]">
                    MP4, MOV, or WEBM · Up to 30.5 seconds · 25 MB max
                  </span>
                </div>
              )}
            </button>
          )}

          <div>
            <label htmlFor="reel-title" className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
              Title
            </label>
            <input
              id="reel-title"
              type="text"
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Give your reel a title (optional)..."
              className="w-full min-h-[48px] rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="reel-caption" className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
              Add a caption ({caption.length}/400)
            </label>
            <textarea
              id="reel-caption"
              rows={3}
              maxLength={400}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Add a caption..."
              className="w-full rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#A1A1AA]">
              Tag a Movie (optional)
            </label>
            {selectedMovie ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E5A93B]/40 bg-[#E5A93B]/10 px-3 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={selectedMovie.posterUrl}
                    alt={selectedMovie.title}
                    className="h-9 w-7 rounded object-cover shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                      {selectedMovie.title}
                    </p>
                    <p className="text-[10px] text-[#A1A1AA]">
                      {selectedMovie.genre} · {selectedMovie.year}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedMovie(null)}
                  className="text-xs text-[#E5A93B] hover:underline cursor-pointer shrink-0"
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <input
                  type="search"
                  value={movieSearch}
                  onChange={(e) => setMovieSearch(e.target.value)}
                  placeholder="Search a movie to tag..."
                  className="w-full rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                />
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {filteredMovies.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedMovie(m)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-1.5 text-[11px] text-[#D4D4D8] hover:border-[#E5A93B] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Film className="h-3 w-3 text-[#E5A93B]" />
                      <span className="max-w-[140px] truncate">{m.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {uploading && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#E5A93B]">
                <span className="truncate">{statusText || 'Uploading Reel video...'}</span>
                <span className="font-mono shrink-0">{progressPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#27272A]">
                <div
                  className="h-full bg-[#E5A93B] transition-all"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-center justify-between gap-2 text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-xl px-3 py-2">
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
                className="shrink-0 rounded-lg border border-red-400/40 bg-red-500/20 px-2.5 py-1 text-[11px] font-semibold text-red-200 hover:bg-red-500/30 disabled:opacity-40 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            {uploading ? (
              <button
                type="button"
                onClick={() => abortControllerRef.current?.abort()}
                className="min-h-[48px] rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/20 cursor-pointer"
              >
                Cancel Upload
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[48px] rounded-xl border border-[#27272A] bg-[#09090B] px-4 py-2 text-xs font-semibold text-[#D4D4D8] hover:text-[#FAFAFA] cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={!selectedFile || uploading || validating}
              className="min-h-[48px] inline-flex items-center gap-2 rounded-xl bg-[#E5A93B] px-5 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-40 cursor-pointer"
            >
              <Upload className="h-4 w-4" />
              <span>{uploading ? `Uploading ${progressPct}%` : 'Publish Reel'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
