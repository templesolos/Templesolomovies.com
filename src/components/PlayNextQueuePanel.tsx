import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ListMusic,
  ListPlus,
  Music2,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMusicPlayer } from '../contexts/MusicPlayerContext';
import type { MusicTrack } from '../types/music';

interface PlayNextQueuePanelProps {
  variant?: 'embedded' | 'drawer';
  availableTracks?: MusicTrack[];
  playlistLabel?: string;
  onClose?: () => void;
}

export function PlayNextQueuePanel({
  variant = 'embedded',
  availableTracks,
  playlistLabel,
  onClose,
}: PlayNextQueuePanelProps) {
  const {
    tracks,
    playNextQueue,
    maxPlayNext,
    currentTrack,
    addToPlayNext,
    addPlaylistBatchToPlayNext,
    removeFromPlayNext,
    moveInPlayNext,
    clearPlayNext,
    playFromPlayNext,
  } = useMusicPlayer();

  const [pickerQuery, setPickerQuery] = useState('');

  const candidateTracks = useMemo(() => {
    const base = availableTracks && availableTracks.length > 0 ? availableTracks : tracks;
    const seen = new Set<string>();
    const deduped: MusicTrack[] = [];
    for (const t of base) {
      if (!t || !t.id || seen.has(t.id)) continue;
      seen.add(t.id);
      deduped.push(t);
    }
    const clean = pickerQuery.trim().toLowerCase();
    if (!clean) return deduped;
    return deduped.filter((t) =>
      `${t.title} ${t.artist} ${t.album} ${t.genre || ''}`.toLowerCase().includes(clean)
    );
  }, [availableTracks, tracks, pickerQuery]);

  const queuedIds = useMemo(() => new Set(playNextQueue.map((t) => t.id)), [playNextQueue]);
  const pct = Math.min(100, Math.round((playNextQueue.length / maxPlayNext) * 100));

  const body = (
    <div className="flex h-full flex-col gap-3 min-h-0">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#27272A]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#E6A93C]/15 border border-[#E6A93C]/40 text-[#E6A93C] shrink-0">
            <ListMusic className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="font-display text-sm font-bold text-[#FAFAFA] truncate">
              Play Next Queue
            </h3>
            <p className="font-mono text-[11px] tabular-nums text-[#A1A1AA]">
              {playNextQueue.length} / {maxPlayNext} songs queued
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {playNextQueue.length > 0 && (
            <button
              type="button"
              onClick={clearPlayNext}
              aria-label="Clear Play Next queue"
              className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-[#27272A] bg-[#141418] px-2.5 text-[11px] font-semibold text-[#A1A1AA] hover:border-red-500/40 hover:text-red-300 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
          {variant === 'drawer' && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Play Next side panel"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-[#27272A] bg-[#141418] text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Capacity Progress Bar */}
      <div className="space-y-1.5">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1C1C22]">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#E6A93C] to-[#F5C563] transition-[width] duration-200"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-[#A1A1AA] truncate">
            {currentTrack ? `Now: ${currentTrack.title}` : 'Select songs to play next'}
          </span>
          {candidateTracks.length > 0 && playNextQueue.length < maxPlayNext && (
            <button
              type="button"
              onClick={() => addPlaylistBatchToPlayNext(candidateTracks)}
              className="inline-flex items-center gap-1 font-semibold text-[#E6A93C] hover:text-[#F5C563] whitespace-nowrap cursor-pointer"
            >
              <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Fill up to 20</span>
            </button>
          )}
        </div>
      </div>

      {/* Active Play Next List */}
      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
        {playNextQueue.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#27272A] bg-[#0B0B0F] px-3 py-4 text-center space-y-1">
            <p className="text-xs font-semibold text-[#D4D4D8]">Play Next queue is empty</p>
            <p className="text-[11px] text-[#71717A]">
              Pick up to 20 songs below or tap + Next on any song or playlist.
            </p>
          </div>
        ) : (
          playNextQueue.map((item, idx) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-[#27272A] bg-[#111116] p-2 hover:border-[#3F3F46] transition-colors"
            >
              <button
                type="button"
                onClick={() => void playFromPlayNext(item.id)}
                className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer group"
              >
                <span className="w-5 font-mono text-[11px] font-bold tabular-nums text-[#E6A93C] shrink-0 text-center">
                  {idx + 1}
                </span>
                {item.artworkUrl ? (
                  <img
                    src={item.artworkUrl}
                    alt=""
                    className="h-9 w-9 rounded-lg object-cover shrink-0 border border-[#27272A]"
                  />
                ) : (
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#18181F] shrink-0">
                    <Music2 className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#FAFAFA] truncate group-hover:text-[#F5C563]">
                    {item.title}
                  </p>
                  <p className="text-[11px] text-[#71717A] truncate">{item.artist}</p>
                </div>
              </button>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => moveInPlayNext(idx, idx - 1)}
                  disabled={idx === 0}
                  aria-label={`Move ${item.title} up`}
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-[#27272A] bg-[#0B0B0F] text-[#A1A1AA] hover:text-[#FAFAFA] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => moveInPlayNext(idx, idx + 1)}
                  disabled={idx === playNextQueue.length - 1}
                  aria-label={`Move ${item.title} down`}
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-[#27272A] bg-[#0B0B0F] text-[#A1A1AA] hover:text-[#FAFAFA] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void playFromPlayNext(item.id)}
                  aria-label={`Play ${item.title} now`}
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-[#E6A93C]/15 text-[#E6A93C] hover:bg-[#E6A93C] hover:text-[#09090B] cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => removeFromPlayNext(item.id)}
                  aria-label={`Remove ${item.title} from Play Next`}
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[#71717A] hover:text-red-400 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Quick-Select Side Picker (Pick up to 20 songs from Playlist / Library) */}
      <div className="pt-2 border-t border-[#27272A] flex-1 min-h-0 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold text-[#FAFAFA] truncate">
            {playlistLabel ? `Pick from ${playlistLabel}` : 'Select Up to 20 Play Next'}
          </p>
          <span className="font-mono text-[10px] text-[#71717A]">
            {maxPlayNext - playNextQueue.length} left
          </span>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={pickerQuery}
            onChange={(e) => setPickerQuery(e.target.value)}
            placeholder="Filter songs to queue..."
            aria-label="Filter songs to add to Play Next"
            className="w-full rounded-xl border border-[#27272A] bg-[#0B0B0F] py-2 pl-8 pr-3 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
          />
        </div>

        <div className="flex-1 min-h-[140px] max-h-64 overflow-y-auto space-y-1.5 pr-1">
          {candidateTracks.map((song) => {
            const isQueued = queuedIds.has(song.id);
            const isCurrentlyPlaying = currentTrack?.id === song.id;
            const atLimit = playNextQueue.length >= maxPlayNext && !isQueued;
            return (
              <div
                key={song.id}
                className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 transition-colors ${
                  isQueued
                    ? 'border-[#E6A93C]/50 bg-[#E6A93C]/10'
                    : 'border-[#27272A]/80 bg-[#0D0D12] hover:border-[#3F3F46]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {song.artworkUrl ? (
                    <img
                      src={song.artworkUrl}
                      alt=""
                      className="h-8 w-8 rounded-md object-cover shrink-0"
                    />
                  ) : (
                    <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[#18181F] shrink-0">
                      <Music2 className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                      {song.title}
                    </p>
                    <p className="text-[10px] text-[#71717A] truncate">
                      {song.artist}
                      {isCurrentlyPlaying ? ' · Playing' : ''}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={atLimit}
                  onClick={() => {
                    if (isQueued) {
                      removeFromPlayNext(song.id);
                    } else {
                      addToPlayNext(song);
                    }
                  }}
                  aria-label={
                    isQueued
                      ? `Remove ${song.title} from Play Next`
                      : `Add ${song.title} to Play Next`
                  }
                  className={`min-h-[34px] px-2.5 inline-flex items-center gap-1 rounded-lg text-[11px] font-bold transition-colors shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    isQueued
                      ? 'bg-[#E6A93C] text-[#09090B] hover:bg-[#F5C563]'
                      : 'border border-[#27272A] bg-[#141418] text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#E6A93C]'
                  }`}
                >
                  {isQueued ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Queued</span>
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Play Next</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
          {candidateTracks.length === 0 && (
            <p className="py-6 text-center text-xs text-[#71717A]">
              No matching songs found in this playlist.
            </p>
          )}
        </div>
      </div>
    </div>
  );

  if (variant === 'drawer') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Play Next Queue Side Panel"
        className="fixed inset-0 z-[72] flex justify-end bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      >
        <aside
          onClick={(e) => e.stopPropagation()}
          className="h-full w-full max-w-md border-l border-[#E6A93C]/35 bg-[#0D0D12] p-4 sm:p-5 shadow-2xl flex flex-col pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        >
          {body}
        </aside>
      </div>
    );
  }

  return body;
}
