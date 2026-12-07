import { memo, useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getOptimizedPosterUrl, getOptimizedVideoUrl } from '../services/cloudinary';
import type { Movie } from '../types/cinema';
import { formatPlaybackTime } from '../utils/format';
import { getYouTubeEmbedUrl } from '../utils/youtube';

export interface MiniVideoPlayerSession {
  movie: Movie;
  currentTimeSec: number;
  isTrailerMode: boolean;
}

interface MiniVideoPlayerBarProps {
  session: MiniVideoPlayerSession;
  isLowNetwork?: boolean;
  onExpand: (movie: Movie, latestTimeSec: number, isTrailerMode: boolean) => void;
  onClose: () => void;
}

const MINI_SPEED_STEPS = [1, 1.25, 1.5, 2, 0.75] as const;

export const MiniVideoPlayerBar = memo(function MiniVideoPlayerBar({
  session,
  isLowNetwork = false,
  onExpand,
  onClose,
}: MiniVideoPlayerBarProps) {
  const { movie, currentTimeSec, isTrailerMode } = session;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hasSeekedRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [liveTimeSec, setLiveTimeSec] = useState(currentTimeSec);
  const [durationSec, setDurationSec] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);

  const playbackRate = MINI_SPEED_STEPS[speedIdx];
  const youtubeTrailerUrl = isTrailerMode ? getYouTubeEmbedUrl(movie.trailerUrl, { autoplay: true }) : null;
  const rawSrc =
    isTrailerMode && !youtubeTrailerUrl ? movie.trailerUrl || movie.videoUrl : movie.videoUrl;
  const optimizedSrc = getOptimizedVideoUrl(
    rawSrc,
    isLowNetwork ? '360p' : '480p',
    isLowNetwork
  );

  useEffect(() => {
    hasSeekedRef.current = false;
    setLiveTimeSec(currentTimeSec);
  }, [movie.id, isTrailerMode, currentTimeSec]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    const pauseHandler = () => {
      videoRef.current?.pause();
      setIsPlaying(false);
    };
    window.addEventListener('temple:pause-all-media', pauseHandler);
    return () => window.removeEventListener('temple:pause-all-media', pauseHandler);
  }, []);

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().catch(() => {});
      setIsPlaying(true);
    } else {
      vid.pause();
      setIsPlaying(false);
    }
  };

  const toggleMute = () => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = !vid.muted;
    setIsMuted(vid.muted);
  };

  const seekBy = (deltaSec: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    const cap = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : liveTimeSec + 30;
    const target = Math.min(cap, Math.max(0, vid.currentTime + deltaSec));
    vid.currentTime = target;
    setLiveTimeSec(target);
  };

  const handleScrub = (nextSec: number) => {
    const vid = videoRef.current;
    if (!vid || !Number.isFinite(nextSec)) return;
    vid.currentTime = nextSec;
    setLiveTimeSec(nextSec);
  };

  const handleTogglePip = async () => {
    const vid = videoRef.current as
      | (HTMLVideoElement & { webkitSetPresentationMode?: (mode: string) => void; webkitPresentationMode?: string })
      | null;
    if (!vid) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled && typeof vid.requestPictureInPicture === 'function') {
        await vid.requestPictureInPicture();
      } else if (typeof vid.webkitSetPresentationMode === 'function') {
        vid.webkitSetPresentationMode(
          vid.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture'
        );
      }
    } catch {
      // Ignore PiP rejection outside compatible state
    }
  };

  const handleExpand = () => {
    const latestTime = videoRef.current?.currentTime ?? liveTimeSec ?? currentTimeSec;
    onExpand(movie, Number.isFinite(latestTime) ? latestTime : 0, isTrailerMode);
  };

  const progressPct =
    durationSec > 0 ? Math.min(100, Math.max(0, (liveTimeSec / durationSec) * 100)) : 0;

  return (
    <aside
      aria-label={`Mini player: ${movie.title}`}
      className="fixed bottom-[calc(4.6rem+env(safe-area-inset-bottom))] right-3 sm:right-5 lg:bottom-5 z-45 w-[292px] sm:w-[348px] overflow-hidden rounded-2xl border border-[#E6A93C]/45 bg-[#09090E]/96 shadow-[0_20px_56px_rgba(0,0,0,0.85)] backdrop-blur-md [transform:translateZ(0)]"
    >
      <div className="relative aspect-video w-full bg-black">
        {youtubeTrailerUrl ? (
          <iframe
            src={youtubeTrailerUrl}
            title={`${movie.title} trailer mini player`}
            className="h-full w-full"
            allow="autoplay; encrypted-media; picture-in-picture"
          />
        ) : (
          <video
            ref={videoRef}
            src={optimizedSrc}
            poster={getOptimizedPosterUrl(movie.backdropUrl || movie.posterUrl, 480, isLowNetwork)}
            autoPlay
            playsInline
            muted={isMuted}
            onLoadedMetadata={() => {
              const vid = videoRef.current;
              if (!vid) return;
              if (Number.isFinite(vid.duration) && vid.duration > 0) {
                setDurationSec(vid.duration);
              }
              vid.playbackRate = playbackRate;
              if (hasSeekedRef.current) return;
              hasSeekedRef.current = true;
              if (currentTimeSec > 0 && Number.isFinite(vid.duration) && vid.duration > currentTimeSec) {
                vid.currentTime = currentTimeSec;
                setLiveTimeSec(currentTimeSec);
              }
            }}
            onTimeUpdate={() => {
              const vid = videoRef.current;
              if (!vid) return;
              setLiveTimeSec(vid.currentTime);
              if (Number.isFinite(vid.duration) && vid.duration > 0) {
                setDurationSec(vid.duration);
              }
            }}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onClick={handleExpand}
            className="h-full w-full object-cover cursor-pointer"
          />
        )}

        <div className="pointer-events-none absolute inset-x-0 top-0 h-11 bg-gradient-to-b from-black/80 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/85 to-transparent" />

        {!youtubeTrailerUrl && durationSec > 0 && (
          <span className="pointer-events-none absolute bottom-1.5 left-2 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#FAFAFA]">
            {formatPlaybackTime(liveTimeSec)} / {formatPlaybackTime(durationSec)}
          </span>
        )}

        <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
          {!youtubeTrailerUrl && (
            <button
              type="button"
              onClick={() => void handleTogglePip()}
              aria-label="Picture in picture"
              title="Picture-in-Picture"
              className="flex h-7 w-7 items-center justify-center rounded-lg bg-black/75 text-[#D4D4D8] border border-white/15 hover:border-[#E6A93C] hover:text-[#F5C563] cursor-pointer"
            >
              <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={handleExpand}
            aria-label="Expand to full theater"
            title="Expand theater"
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-black/75 text-[#F5C563] border border-white/15 hover:border-[#E6A93C] cursor-pointer"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close mini player"
            title="Close mini player"
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-black/75 text-[#D4D4D8] border border-white/15 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Interactive Scrub Bar */}
      {!youtubeTrailerUrl && (
        <div className="relative h-2 w-full bg-[#18181B]">
          <div
            className="pointer-events-none absolute inset-y-0 left-0 bg-[#E6A93C]"
            style={{ width: `${progressPct}%` }}
          />
          <input
            type="range"
            min={0}
            max={Math.max(1, durationSec)}
            step={0.5}
            value={Math.min(liveTimeSec, Math.max(1, durationSec))}
            onChange={(e) => handleScrub(Number(e.target.value))}
            aria-label="Seek mini player video"
            className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-white/[0.08]">
        <button
          type="button"
          onClick={handleExpand}
          className="min-w-0 flex-1 text-left cursor-pointer group"
        >
          <p className="font-display text-xs font-bold text-[#FAFAFA] truncate group-hover:text-[#F5C563] transition-colors">
            {movie.title}
          </p>
          <p className="font-mono text-[10px] text-[#A1A1AA] truncate">
            {isTrailerMode ? 'Trailer Mini Player' : 'Mini Theater · Tap to expand'}
          </p>
        </button>

        {!youtubeTrailerUrl && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => seekBy(-10)}
              aria-label="Rewind 10 seconds"
              title="-10s"
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#14141C] text-[#D4D4D8] hover:text-[#F5C563] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause mini player' : 'Play mini player'}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E6A93C] text-[#050507] hover:bg-[#F5C563] cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => seekBy(10)}
              aria-label="Forward 10 seconds"
              title="+10s"
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#14141C] text-[#D4D4D8] hover:text-[#F5C563] cursor-pointer"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setSpeedIdx((prev) => (prev + 1) % MINI_SPEED_STEPS.length)}
              aria-label={`Playback speed ${playbackRate}x`}
              title="Cycle speed"
              className="flex h-8 min-w-[34px] px-1.5 items-center justify-center rounded-lg bg-[#14141C] font-mono text-[10px] font-bold text-[#F5C563] hover:bg-[#1E1E28] cursor-pointer"
            >
              {playbackRate}x
            </button>
            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? 'Unmute mini player' : 'Mute mini player'}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#14141C] text-[#D4D4D8] hover:text-[#F5C563] cursor-pointer"
            >
              {isMuted ? (
                <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
});
