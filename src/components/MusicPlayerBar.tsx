import { memo, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  ChevronDown,
  ExternalLink,
  LogOut,
  Music2,
  Pause,
  Play,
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

const PLAYBACK_RATES: MusicPlaybackRate[] = [0.75, 1, 1.25, 1.5, 2];

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const MusicPlayerBar = memo(function MusicPlayerBar() {
  const {
    tracks,
    currentTrack,
    isPlaying,
    noticeMessage,
    playbackMode,
    playbackRate,
    isExpanded,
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
    playTrack,
    togglePlayPause,
    nextTrack,
    prevTrack,
    seekTo,
    setExpanded,
    dismissMiniPlayer,
    toggleMusicNotifications,
    connectSpotify,
    disconnectSpotify,
  } = useMusicPlayer();
  const { currentTimeSec, durationSec } = useMusicProgress();
  const { isMicBusy } = usePWAInstall();

  const [isMinimizedToPill, setIsMinimizedToPill] = useState(false);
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
            className="min-h-[48px] min-w-[48px] inline-flex items-center gap-2 rounded-full border border-[#E5A93B]/60 bg-[#09090B]/95 px-3 shadow-2xl backdrop-blur-md text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer touch-manipulation"
          >
            <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-[#E5A93B] text-[#09090B] shrink-0">
              <Music2 className="h-4 w-4" aria-hidden="true" />
              {isPlaying && (
                <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 border border-[#09090B] animate-pulse" />
              )}
            </span>
            <span className="max-w-[110px] truncate text-xs font-semibold">
              {currentTrack.title}
            </span>
          </button>
        </div>
      ) : (
        /* Fixed 64px Compact Mini Player above BottomNavBar (swipe down to minimize to pill) */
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
          className="fixed left-2 right-2 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] lg:left-auto lg:right-5 lg:bottom-20 lg:w-[430px] z-30 rounded-2xl border border-[#E5A93B]/45 bg-[#09090B] shadow-md lg:shadow-2xl overflow-hidden touch-manipulation transition-transform duration-150"
        >
          {/* Thin Top Progress Line */}
          <div className="h-1 w-full bg-[#27272A]">
            <div
              className="h-full bg-[#E5A93B] transition-[width] duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="flex h-[60px] items-center justify-between gap-2 px-2.5">
            {/* Expandable Track Info Trigger: Album Art + 14px Single-line Title & Artist */}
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
                  className="h-10 w-10 rounded-lg border border-[#27272A] object-cover shrink-0"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#27272A] bg-[#18181B] shrink-0">
                  <Music2 className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                </div>
              )}

              <div className="min-w-0 flex-1">
                <p className="text-[14px] leading-tight text-[#FAFAFA] truncate">
                  <span className="font-semibold">{currentTrack.title}</span>
                  <span className="text-[#A1A1AA] font-normal"> · {currentTrack.artist}</span>
                </p>
              </div>
            </button>

            {/* Transport Controls: Play/Pause, Next, Close (all 48x48px, gap-2) */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void togglePlayPause()}
                aria-label={isPlaying ? 'Pause music' : 'Play music'}
                className="h-12 w-12 flex items-center justify-center rounded-xl bg-[#E5A93B] text-[#09090B] hover:bg-[#F0B84F] active:scale-[0.96] transition-all touch-manipulation cursor-pointer"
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
                className="h-12 w-12 flex items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] text-[#FAFAFA] hover:border-[#E5A93B] hover:text-[#E5A93B] touch-manipulation cursor-pointer"
              >
                <SkipForward className="h-5 w-5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={dismissMiniPlayer}
                aria-label="Close music mini player"
                className="h-12 w-12 flex items-center justify-center rounded-xl text-[#71717A] hover:text-[#FAFAFA] touch-manipulation cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Expandable Full Music Player Sheet */}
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
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-[#E5A93B]/45 bg-[#09090B] px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6 shadow-2xl space-y-5"
          >
            {/* Header Bar */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label="Collapse full player"
                className="min-h-[48px] min-w-[48px] -ml-2 flex items-center justify-center rounded-xl text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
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
                    className="mt-1 min-h-[48px] inline-flex items-center gap-1.5 px-2 text-[11px] text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                  >
                    {showMusicNotifications && notificationPermission === 'granted' ? (
                      <>
                        <Bell className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        <span className="text-emerald-400">In App Notifications · Plays in Background</span>
                      </>
                    ) : (
                      <>
                        <BellOff className="h-3.5 w-3.5 text-[#71717A]" aria-hidden="true" />
                        <span>Tap to show Now Playing in Notifications</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label="Close full player"
                className="min-h-[48px] min-w-[48px] -mr-2 flex items-center justify-center rounded-xl text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {noticeMessage && (
              <p className="rounded-xl border border-[#E5A93B]/40 bg-[#E5A93B]/10 px-3.5 py-2 text-xs text-[#F5C563]">
                {noticeMessage}
              </p>
            )}

            {/* Cover Art & Track Metadata */}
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
                    className="h-40 w-40 sm:h-48 sm:w-48 rounded-2xl border border-[#E5A93B]/40 object-cover shadow-2xl"
                  />
                ) : (
                  <div className="flex h-40 w-40 sm:h-48 sm:w-48 items-center justify-center rounded-2xl border border-[#27272A] bg-[#18181B]">
                    <Music2 className="h-12 w-12 text-[#E5A93B]" aria-hidden="true" />
                  </div>
                )}
              </div>

              <div className="min-w-0 max-w-full px-2">
                <h2 className="font-display text-lg sm:text-xl font-bold text-[#FAFAFA] truncate">
                  {currentTrack.title}
                </h2>
                <p className="text-sm text-[#A1A1AA] truncate">
                  {currentTrack.artist} · {currentTrack.album}
                </p>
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

            {/* Transport Controls */}
            <div className="flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => void prevTrack()}
                aria-label="Previous track"
                className="min-h-[48px] min-w-[48px] flex items-center justify-center rounded-full border border-[#27272A] bg-[#111114] text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
              >
                <SkipBack className="h-5 w-5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => void togglePlayPause()}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="h-14 w-14 flex items-center justify-center rounded-full bg-[#E5A93B] text-[#09090B] hover:bg-[#F0B84F] shadow-lg active:scale-[0.96] transition-all cursor-pointer"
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
                className="min-h-[48px] min-w-[48px] flex items-center justify-center rounded-full border border-[#27272A] bg-[#111114] text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
              >
                <SkipForward className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Playback Speed Controls */}
            <div className="rounded-xl border border-[#27272A] bg-[#111114] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#FAFAFA]">Playback speed</span>
                <span className="font-mono text-[#E5A93B]">{playbackRate}x</span>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {PLAYBACK_RATES.map((rate) => {
                  const active = playbackRate === rate;
                  return (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => setPlaybackRate(rate)}
                      className={`min-h-[48px] rounded-xl font-mono text-xs font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                          : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#E5A93B]'
                      }`}
                    >
                      {rate}x
                    </button>
                  );
                })}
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

            {/* Open Full Track in Spotify / Boomplay */}
            {currentTrack.source !== 'local-device' && currentTrack.source !== 'temple-upload' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <a
                    href={currentTrack.spotifyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-500/45 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Open in Spotify</span>
                  </a>

                  <a
                    href={currentTrack.boomplayUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#E5A93B]/45 bg-[#E5A93B]/10 px-4 py-2.5 text-xs font-semibold text-[#E5A93B] hover:bg-[#E5A93B]/20 transition-colors"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Open in Boomplay</span>
                  </a>
                </div>

                {/* Spotify Premium Web Playback SDK Account Box */}
                <div className="rounded-xl border border-[#27272A] bg-[#111114] p-3.5 space-y-2">
                  {spotifyStatus.connected ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                          {spotifyStatus.displayName || 'Spotify User'}
                        </p>
                        <p className="text-[11px] text-[#A1A1AA]">
                          {spotifyStatus.isPremium
                            ? 'Spotify Premium · Full-track Web Playback SDK enabled'
                            : 'Non-Premium account · 30s previews + Open in Spotify / Boomplay'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void disconnectSpotify()}
                        className="min-h-[48px] inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] px-3 py-1.5 text-xs text-[#D4D4D8] hover:border-red-400 hover:text-red-300 cursor-pointer"
                      >
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Log out</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#FAFAFA]">
                          Spotify Premium Full Songs
                        </p>
                        <p className="text-[11px] text-[#A1A1AA]">
                          Log in with Spotify Premium for full streams via Web Playback SDK. Free users listen via legal 30s previews.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void connectSpotify()}
                        className="min-h-[48px] inline-flex items-center justify-center rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Log in with Spotify
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Up Next Queue */}
            {tracks.length > 1 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#A1A1AA]">Up Next ({tracks.length})</p>
                <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                  {tracks.map((item) => {
                    const active = item.id === currentTrack.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => void playTrack(item)}
                        className={`flex min-h-[48px] w-full items-center justify-between gap-2.5 rounded-xl border p-2 text-left transition-colors cursor-pointer ${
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
                              className="h-9 w-9 rounded object-cover shrink-0"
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
                          {active && isPlaying
                            ? 'Playing'
                            : item.source === 'local-device' || item.source === 'temple-upload'
                            ? item.fullDurationSec > 0
                              ? formatClock(item.fullDurationSec)
                              : item.source === 'temple-upload'
                              ? 'Full'
                              : 'Phone'
                            : '0:30'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
});
