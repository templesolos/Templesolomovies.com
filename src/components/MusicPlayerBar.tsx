import { memo, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  ChevronDown,
  Clock,
  ExternalLink,
  Heart,
  ListMusic,
  LogOut,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import {
  useMusicPlayer,
  useMusicProgress,
  type MusicPlaybackRate,
} from '../contexts/MusicPlayerContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { CoolBeatVolumePanel } from './CoolBeatControls';
import { PlayNextQueuePanel } from './PlayNextQueuePanel';

const PLAYBACK_RATES: MusicPlaybackRate[] = [0.75, 1, 1.25, 1.5, 2];
const SLEEP_OPTIONS: Array<{ label: string; minutes: number | null }> = [
  { label: 'Off', minutes: null },
  { label: '15m', minutes: 15 },
  { label: '30m', minutes: 30 },
  { label: '60m', minutes: 60 },
];

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const MusicPlayerBar = memo(function MusicPlayerBar() {
  const {
    tracks,
    playNextQueue,
    maxPlayNext,
    currentTrack,
    isPlaying,
    noticeMessage,
    playbackMode,
    playbackRate,
    isShuffle,
    repeatMode,
    sleepTimerMin,
    sleepRemainingSec,
    likedTrackIds,
    isExpanded,
    isPlayNextDrawerOpen,
    isMiniDismissed,
    spotifyStatus,
    volumePct,
    beatMode,
    activeAudioElement,
    showMusicNotifications,
    notificationPermission,
    setVolumeBoost,
    setBeatMode,
    setPlaybackRate,
    toggleShuffle,
    cycleRepeatMode,
    setSleepTimerMinutes,
    toggleLikeTrack,
    playTrack,
    togglePlayPause,
    nextTrack,
    prevTrack,
    seekTo,
    seekBy,
    setExpanded,
    setPlayNextDrawerOpen,
    dismissMiniPlayer,
    toggleMusicNotifications,
    connectSpotify,
    disconnectSpotify,
  } = useMusicPlayer();
  const { currentTimeSec, durationSec } = useMusicProgress();
  const { isMicBusy } = usePWAInstall();

  const [isMinimizedToPill, setIsMinimizedToPill] = useState(false);
  const [mobileExpandedTab, setMobileExpandedTab] = useState<'player' | 'queue'>('player');
  const [swipeOffsetY, setSwipeOffsetY] = useState(0);
  const swipeStartYRef = useRef<number | null>(null);
  const suppressMiniClickRef = useRef(false);

  useEffect(() => {
    if (isMicBusy && isExpanded) {
      setExpanded(false);
    }
  }, [isMicBusy, isExpanded, setExpanded]);

  if (!currentTrack || isMiniDismissed || isMicBusy) {
    return null;
  }

  const progressPct =
    durationSec > 0 ? Math.min(100, Math.max(0, (currentTimeSec / durationSec) * 100)) : 0;
  const isCurrentLiked = likedTrackIds.includes(currentTrack.id);

  const handleMiniPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    swipeStartYRef.current = e.clientY;
    setSwipeOffsetY(0);
  };

  const handleMiniPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (swipeStartYRef.current === null) return;
    const delta = Math.max(0, e.clientY - swipeStartYRef.current);
    if (delta > 6) {
      setSwipeOffsetY(Math.min(52, delta));
    }
  };

  const handleMiniPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (swipeStartYRef.current === null) return;
    const delta = e.clientY - swipeStartYRef.current;
    swipeStartYRef.current = null;
    setSwipeOffsetY(0);
    if (delta > 34) {
      suppressMiniClickRef.current = true;
      window.setTimeout(() => {
        suppressMiniClickRef.current = false;
      }, 120);
      setIsMinimizedToPill(true);
    }
  };

  return (
    <>
      {isMinimizedToPill && !isExpanded ? (
        <div className="fixed right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:right-5 lg:bottom-20 z-30">
          <button
            type="button"
            onClick={() => setIsMinimizedToPill(false)}
            aria-label={`Restore music player for ${currentTrack.title}`}
            className="studio-glass min-h-[48px] min-w-[48px] inline-flex items-center gap-2 rounded-full border-[#E6A93C]/50 px-3 text-[#FAFAFA] hover:border-[#F5C563] cursor-pointer touch-manipulation transition-all"
          >
            <span className="studio-btn-gold relative flex h-8 w-8 items-center justify-center rounded-full shrink-0">
              <Music2 className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="max-w-[110px] truncate text-xs font-semibold">
              {currentTrack.title}
            </span>
          </button>
        </div>
      ) : (
        <aside
          aria-label="Music Mini Player"
          onPointerDown={handleMiniPointerDown}
          onPointerMove={handleMiniPointerMove}
          onPointerUp={handleMiniPointerUp}
          onPointerCancel={() => {
            swipeStartYRef.current = null;
            setSwipeOffsetY(0);
          }}
          style={
            swipeOffsetY > 0
              ? { transform: `translateY(${swipeOffsetY}px)` }
              : undefined
          }
          className="studio-glass fixed left-2 right-2 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] lg:left-auto lg:right-5 lg:bottom-20 lg:w-[460px] z-30 rounded-2xl border-[#E6A93C]/35 overflow-hidden touch-manipulation transition-transform duration-150"
        >
          {/* Luminous Top Progress Line */}
          <div className="h-1 w-full bg-white/[0.08]">
            <div
              className="h-full bg-gradient-to-r from-[#E6A93C] to-[#F5C563] shadow-[0_0_12px_rgba(230,169,60,0.45)] transition-[width] duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="flex h-[60px] items-center justify-between gap-1.5 px-2.5">
            <button
              type="button"
              onClick={() => {
                if (suppressMiniClickRef.current) return;
                setExpanded(true);
              }}
              aria-label={`Expand full player for ${currentTrack.title}`}
              className="flex min-h-[48px] flex-1 items-center gap-2.5 min-w-0 text-left touch-manipulation cursor-pointer"
            >
              {currentTrack.artworkUrl ? (
                <img
                  src={currentTrack.artworkUrl}
                  alt={`${currentTrack.title} cover`}
                  className="h-10 w-10 rounded-xl border border-white/[0.12] object-cover shrink-0 shadow-md"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218] shrink-0">
                  <Music2 className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                </div>
              )}

              <div className="min-w-0 flex-1">
                <p className="text-[14px] leading-tight text-[#FAFAFA] truncate">
                  <span className="font-semibold">{currentTrack.title}</span>
                  <span className="text-[#A1A1AA] font-normal"> · {currentTrack.artist}</span>
                </p>
                <p className="font-mono text-[10px] tabular-nums text-[#71717A] truncate">
                  {formatClock(currentTimeSec)} / {formatClock(durationSec)}
                  {playNextQueue.length > 0 ? ` · ${playNextQueue.length}/20 Next` : ''}
                </p>
              </div>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setPlayNextDrawerOpen(true)}
                aria-label={`Open Play Next queue (${playNextQueue.length} of ${maxPlayNext})`}
                title={`Play Next (${playNextQueue.length}/${maxPlayNext})`}
                className="h-11 px-2.5 inline-flex items-center gap-1 rounded-xl border border-white/[0.1] bg-[#121218]/90 text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#F5C563] text-[11px] font-mono font-bold tabular-nums touch-manipulation cursor-pointer transition-colors"
              >
                <ListMusic className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                <span>{playNextQueue.length}</span>
              </button>

              <button
                type="button"
                onClick={() => void togglePlayPause()}
                aria-label={isPlaying ? 'Pause music' : 'Play music'}
                className="studio-btn-gold h-11 w-11 flex items-center justify-center rounded-xl active:scale-[0.96] touch-manipulation cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="h-5 w-5 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="h-5 w-5 fill-current ml-0.5" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => void nextTrack()}
                aria-label="Next track"
                className="h-11 w-11 flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#121218]/90 text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#F5C563] touch-manipulation cursor-pointer transition-colors"
              >
                <SkipForward className="h-5 w-5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={dismissMiniPlayer}
                aria-label="Close music mini player"
                className="h-10 w-10 flex items-center justify-center rounded-xl text-[#71717A] hover:text-[#FAFAFA] touch-manipulation cursor-pointer transition-colors"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Dedicated Play Next Side Drawer (can be triggered from mini bar or showcases) */}
      {isPlayNextDrawerOpen && !isExpanded && (
        <PlayNextQueuePanel
          variant="drawer"
          onClose={() => setPlayNextDrawerOpen(false)}
        />
      )}

      {/* Expandable Full Modern Music Player + Side Play Next Queue */}
      {isExpanded && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Full Music Player"
          className="fixed inset-0 z-[65] flex items-end sm:items-center justify-center bg-black/90 md:bg-black/80 md:backdrop-blur-md p-0 sm:p-4 touch-manipulation overflow-y-auto"
          onClick={() => setExpanded(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="studio-glass studio-stage-aura w-full max-w-4xl max-h-[94vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border-[#E6A93C]/35 px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6 space-y-4"
          >
            {/* Header Bar */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label="Collapse full player"
                className="min-h-[44px] min-w-[44px] -ml-1 flex items-center justify-center rounded-xl text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
              >
                <ChevronDown className="h-5 w-5" aria-hidden="true" />
              </button>

              <div className="text-center min-w-0 flex-1">
                <p className="text-[11px] font-mono uppercase tracking-wider text-[#E5A93B] truncate">
                  {playbackMode === 'spotify-sdk'
                    ? 'Spotify Premium · Full Song'
                    : playbackMode === 'temple-upload'
                    ? 'Temple Music · Full Uploaded Track'
                    : playbackMode === 'local-audio'
                    ? 'Phone Storage · Full Local Audio'
                    : '30s Preview · HTML5 Audio'}
                </p>
                {notificationPermission !== 'unsupported' && (
                  <button
                    type="button"
                    onClick={() => void toggleMusicNotifications()}
                    className="mt-0.5 inline-flex items-center gap-1.5 px-2 py-1 text-[11px] text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                  >
                    {showMusicNotifications && notificationPermission === 'granted' ? (
                      <>
                        <Bell className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        <span className="text-emerald-400">Now Playing Notifications On</span>
                      </>
                    ) : (
                      <>
                        <BellOff className="h-3.5 w-3.5 text-[#71717A]" aria-hidden="true" />
                        <span>Enable Tray Notifications</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label="Close full player"
                className="min-h-[44px] min-w-[44px] -mr-1 flex items-center justify-center rounded-xl text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Mobile Tab Switcher: Now Playing vs Play Next Side Queue (0/20 - 20/20) */}
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#27272A] bg-[#0B0B10] p-1 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileExpandedTab('player')}
                className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  mobileExpandedTab === 'player'
                    ? 'bg-[#E6A93C] text-[#09090B]'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                }`}
              >
                Now Playing
              </button>
              <button
                type="button"
                onClick={() => setMobileExpandedTab('queue')}
                className={`min-h-[40px] rounded-lg text-xs font-bold font-mono tabular-nums transition-colors cursor-pointer ${
                  mobileExpandedTab === 'queue'
                    ? 'bg-[#E6A93C] text-[#09090B]'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                }`}
              >
                Play Next ({playNextQueue.length}/{maxPlayNext})
              </button>
            </div>

            {noticeMessage && (
              <p className="rounded-xl border border-[#E5A93B]/40 bg-[#E5A93B]/10 px-3.5 py-2 text-xs text-[#F5C563]">
                {noticeMessage}
              </p>
            )}

            {/* Split Grid: Player Deck (Left) + Play Next Side Panel (Right) */}
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-6 items-start">
              {/* LEFT: Modern Music Player Deck */}
              <div
                className={`space-y-4 ${
                  mobileExpandedTab === 'queue' ? 'hidden lg:block' : 'block'
                }`}
              >
                {/* Cover Art & Favorite Action */}
                <div className="flex flex-col items-center text-center space-y-3">
                  <div
                    className={`relative rounded-2xl p-1 transition-all duration-300 ${
                      isPlaying && beatMode !== 'off'
                        ? beatMode === 'club'
                          ? 'ring-2 ring-emerald-400/65 shadow-[0_0_28px_rgba(52,211,153,0.28)]'
                          : 'ring-2 ring-[#E5A93B]/65 shadow-[0_0_24px_rgba(229,169,59,0.25)]'
                        : ''
                    }`}
                  >
                    {currentTrack.artworkUrl ? (
                      <img
                        src={currentTrack.artworkUrl}
                        alt={`${currentTrack.title} album art`}
                        className="h-36 w-36 sm:h-44 sm:w-44 rounded-2xl border border-[#E5A93B]/40 object-cover shadow-2xl"
                      />
                    ) : (
                      <div className="flex h-36 w-36 sm:h-44 sm:w-44 items-center justify-center rounded-2xl border border-[#27272A] bg-[#18181B]">
                        <Music2 className="h-12 w-12 text-[#E5A93B]" aria-hidden="true" />
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-center gap-3 min-w-0 max-w-full px-2">
                    <div className="min-w-0">
                      <h2 className="font-display text-lg sm:text-xl font-bold text-[#FAFAFA] truncate">
                        {currentTrack.title}
                      </h2>
                      <p className="text-sm text-[#A1A1AA] truncate">
                        {currentTrack.artist} · {currentTrack.album}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleLikeTrack(currentTrack.id)}
                      aria-label={isCurrentLiked ? 'Remove from favorites' : 'Save to favorites'}
                      className={`min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-full border transition-colors cursor-pointer shrink-0 ${
                        isCurrentLiked
                          ? 'border-rose-500/50 bg-rose-500/15 text-rose-400'
                          : 'border-[#27272A] bg-[#121218] text-[#A1A1AA] hover:text-[#FAFAFA]'
                      }`}
                    >
                      <Heart
                        className={`h-4 w-4 ${isCurrentLiked ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                </div>

                {/* Progress Scrubber */}
                <div className="space-y-1.5">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, durationSec)}
                    value={Math.min(currentTimeSec, durationSec)}
                    onChange={(e) => void seekTo(Number(e.target.value))}
                    aria-label="Track playback position"
                    className="w-full accent-[#E5A93B] cursor-pointer h-3"
                  />
                  <div className="flex items-center justify-between font-mono text-xs tabular-nums text-[#A1A1AA]">
                    <span>{formatClock(currentTimeSec)}</span>
                    <span>
                      {formatClock(durationSec)}
                      {playbackMode === 'preview' ? ' preview' : ''}
                    </span>
                  </div>
                </div>

                {/* Modern Transport Controls: Shuffle | -10s | Prev | Play/Pause | Next | +10s | Repeat */}
                <div className="flex items-center justify-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={toggleShuffle}
                    aria-label="Toggle shuffle"
                    title={isShuffle ? 'Shuffle On' : 'Shuffle Off'}
                    className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full border transition-colors cursor-pointer ${
                      isShuffle
                        ? 'border-[#E6A93C] bg-[#E6A93C]/20 text-[#F5C563]'
                        : 'border-white/[0.1] bg-[#121218] text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    <Shuffle className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void seekBy(-10)}
                    aria-label="Rewind 10 seconds"
                    title="-10s"
                    className="min-h-[44px] min-w-[44px] hidden sm:flex items-center justify-center rounded-full border border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C] cursor-pointer transition-colors"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void prevTrack()}
                    aria-label="Previous track"
                    className="min-h-[46px] min-w-[46px] flex items-center justify-center rounded-full border border-white/[0.1] bg-[#121218] text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer transition-colors"
                  >
                    <SkipBack className="h-5 w-5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void togglePlayPause()}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    className="studio-btn-gold h-14 w-14 flex items-center justify-center rounded-full active:scale-[0.96] cursor-pointer shadow-xl"
                  >
                    {isPlaying ? (
                      <Pause className="h-6 w-6 fill-current" aria-hidden="true" />
                    ) : (
                      <Play className="h-6 w-6 fill-current ml-0.5" aria-hidden="true" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void nextTrack()}
                    aria-label="Next track"
                    className="min-h-[46px] min-w-[46px] flex items-center justify-center rounded-full border border-white/[0.1] bg-[#121218] text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer transition-colors"
                  >
                    <SkipForward className="h-5 w-5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void seekBy(10)}
                    aria-label="Forward 10 seconds"
                    title="+10s"
                    className="min-h-[44px] min-w-[44px] hidden sm:flex items-center justify-center rounded-full border border-white/[0.1] bg-[#121218] text-[#D4D4D8] hover:border-[#E6A93C] cursor-pointer transition-colors"
                  >
                    <RotateCw className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={cycleRepeatMode}
                    aria-label={`Repeat mode: ${repeatMode}`}
                    title={`Repeat: ${repeatMode.toUpperCase()}`}
                    className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full border transition-colors cursor-pointer ${
                      repeatMode !== 'off'
                        ? 'border-[#E6A93C] bg-[#E6A93C]/20 text-[#F5C563]'
                        : 'border-white/[0.1] bg-[#121218] text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    {repeatMode === 'one' ? (
                      <Repeat1 className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Repeat className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {/* Sleep Timer + Playback Speed */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="studio-card rounded-2xl p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#FAFAFA]">Playback speed</span>
                      <span className="font-mono text-[#F5C563] tabular-nums">{playbackRate}x</span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {PLAYBACK_RATES.map((rate) => {
                        const active = playbackRate === rate;
                        return (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => setPlaybackRate(rate)}
                            className={`min-h-[38px] rounded-xl font-mono text-[11px] font-semibold border transition-all cursor-pointer ${
                              active
                                ? 'studio-btn-gold border-transparent font-bold'
                                : 'border-white/[0.08] bg-[#0B0B10] text-[#D4D4D8] hover:border-[#E6A93C]/50'
                            }`}
                          >
                            {rate}x
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="studio-card rounded-2xl p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#FAFAFA]">
                        <Clock className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                        <span>Sleep Timer</span>
                      </span>
                      <span className="font-mono text-[#F5C563] tabular-nums">
                        {sleepRemainingSec !== null ? formatClock(sleepRemainingSec) : 'Off'}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {SLEEP_OPTIONS.map((opt) => {
                        const active = sleepTimerMin === opt.minutes;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => setSleepTimerMinutes(opt.minutes)}
                            className={`min-h-[38px] rounded-xl font-mono text-[11px] font-semibold border transition-all cursor-pointer ${
                              active
                                ? 'studio-btn-gold border-transparent font-bold'
                                : 'border-white/[0.08] bg-[#0B0B10] text-[#D4D4D8] hover:border-[#E6A93C]/50'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 200% Volume Booster + Cool Beat Visualizer & EQ */}
                <CoolBeatVolumePanel
                  volumePct={volumePct}
                  beatMode={beatMode}
                  isPlaying={isPlaying}
                  mediaElement={activeAudioElement}
                  onChangeVolume={setVolumeBoost}
                  onChangeBeatMode={setBeatMode}
                />

                {/* Spotify / Boomplay */}
                {currentTrack.source !== 'local-device' && currentTrack.source !== 'temple-upload' && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-2.5">
                      <a
                        href={currentTrack.spotifyUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-500/45 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors"
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Open in Spotify</span>
                      </a>

                      <a
                        href={currentTrack.boomplayUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#E5A93B]/45 bg-[#E5A93B]/10 px-3 py-2 text-xs font-semibold text-[#E5A93B] hover:bg-[#E5A93B]/20 transition-colors"
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Open in Boomplay</span>
                      </a>
                    </div>

                    <div className="rounded-xl border border-[#27272A] bg-[#111114] p-3">
                      {spotifyStatus.connected ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                              {spotifyStatus.displayName || 'Spotify User'}
                            </p>
                            <p className="text-[11px] text-[#A1A1AA]">
                              {spotifyStatus.isPremium
                                ? 'Spotify Premium · Full-track Web Playback SDK enabled'
                                : 'Non-Premium · 30s previews + external links'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void disconnectSpotify()}
                            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] px-3 py-1.5 text-xs text-[#D4D4D8] hover:border-red-400 hover:text-red-300 cursor-pointer"
                          >
                            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Log out</span>
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <p className="text-[11px] text-[#A1A1AA]">
                            Log in with Spotify Premium for full streams via Web Playback SDK.
                          </p>
                          <button
                            type="button"
                            onClick={() => void connectSpotify()}
                            className="min-h-[44px] inline-flex items-center justify-center rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-[#09090B] hover:bg-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Log in with Spotify
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Quick Playlist Switcher */}
                {tracks.length > 1 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[#A1A1AA]">
                      Current Playlist ({tracks.length})
                    </p>
                    <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                      {tracks.map((item) => {
                        const active = item.id === currentTrack.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => void playTrack(item)}
                            className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-xl border p-2 text-left transition-colors cursor-pointer ${
                              active
                                ? 'border-[#E5A93B] bg-[#E5A93B]/10'
                                : 'border-[#27272A] bg-[#111114] hover:border-[#3F3F46]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {item.artworkUrl && (
                                <img
                                  src={item.artworkUrl}
                                  alt=""
                                  className="h-8 w-8 rounded object-cover shrink-0"
                                />
                              )}
                              <div className="min-w-0">
                                <p
                                  className={`text-xs font-semibold truncate ${
                                    active ? 'text-[#E5A93B]' : 'text-[#FAFAFA]'
                                  }`}
                                >
                                  {item.title}
                                </p>
                                <p className="text-[11px] text-[#71717A] truncate">{item.artist}</p>
                              </div>
                            </div>
                            <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA] shrink-0">
                              {active && isPlaying ? 'Playing' : 'Play'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* RIGHT: Dedicated Play Next Queue Side Panel (Select Up to 20 Songs) */}
              <div
                className={`lg:border-l lg:border-[#27272A] lg:pl-5 lg:h-[640px] ${
                  mobileExpandedTab === 'queue' ? 'block h-[72vh]' : 'hidden lg:block'
                }`}
              >
                <PlayNextQueuePanel variant="embedded" />
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
});
