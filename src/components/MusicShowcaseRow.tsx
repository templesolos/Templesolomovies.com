import { memo, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Disc3,
  Download,
  ExternalLink,
  ListMusic,
  ListPlus,
  Music2,
  Pause,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  buildBoomplaySearchUrl,
  buildSpotifySearchUrl,
  moviesToTempleMusicTracks,
  MUSIC_GENRES,
} from '../constants/musicGenres';
import { useMusicPlayer } from '../contexts/MusicPlayerContext';
import type { Movie, MusicSubmission } from '../types/cinema';
import { PlayNextQueuePanel } from './PlayNextQueuePanel';

interface MusicShowcaseRowProps {
  movies?: Movie[];
  mySubmissions?: MusicSubmission[];
  onWithdrawSubmission?: (submissionId: string) => void;
  onOpenMovie?: (movie: Movie) => void;
  onDownloadMovie?: (movie: Movie) => void;
  isAdmin?: boolean;
  onOpenUpload?: () => void;
}

function TrackArtwork({ src, title }: { src?: string; title: string }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-white/[0.1] bg-[#14141B] shrink-0">
        <Music2 className="h-5 w-5 text-[#E6A93C]" aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`${title} artwork`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-14 w-14 rounded-xl border border-white/[0.1] object-cover shrink-0 bg-[#14141B]"
    />
  );
}

function PlayingEqualizer() {
  return (
    <span aria-hidden="true" className="inline-flex items-end gap-0.5 h-3.5 shrink-0">
      <span className="studio-eq-bar w-0.5 h-full rounded-full bg-[#F5C563]" />
      <span
        className="studio-eq-bar w-0.5 h-full rounded-full bg-[#E6A93C]"
        style={{ animationDelay: '180ms' }}
      />
      <span
        className="studio-eq-bar w-0.5 h-full rounded-full bg-[#F5C563]"
        style={{ animationDelay: '340ms' }}
      />
    </span>
  );
}

export const MusicShowcaseRow = memo(function MusicShowcaseRow({
  movies = [],
  mySubmissions = [],
  onWithdrawSubmission,
  onOpenMovie,
  onDownloadMovie,
  isAdmin = false,
  onOpenUpload,
}: MusicShowcaseRowProps) {
  const {
    tracks,
    playNextQueue,
    maxPlayNext,
    currentTrack,
    isPlaying,
    isLoadingTracks,
    trackError,
    noticeMessage,
    selectedGenre,
    spotifyStatus,
    searchTracks,
    selectGenre,
    playTrack,
    togglePlayPause,
    addToPlayNext,
    removeFromPlayNext,
    addPlaylistBatchToPlayNext,
    connectSpotify,
    setExpanded,
  } = useMusicPlayer();

  const [draftQuery, setDraftQuery] = useState('');
  const [isSideQueueOpen, setIsSideQueueOpen] = useState(false);

  const allUploadedTempleTracks = useMemo(
    () => moviesToTempleMusicTracks(movies, ''),
    [movies]
  );

  const filteredTempleTracks = useMemo(
    () => moviesToTempleMusicTracks(movies, draftQuery),
    [movies, draftQuery]
  );

  const movieById = useMemo(() => {
    const map = new Map<string, Movie>();
    for (const m of movies) map.set(m.id, m);
    return map;
  }, [movies]);

  const isTempleMusicMode = selectedGenre === 'Temple Music';
  const activePlaylistTracks = isTempleMusicMode ? filteredTempleTracks : tracks;
  const queuedIdSet = useMemo(
    () => new Set(playNextQueue.map((item) => item.id)),
    [playNextQueue]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!isTempleMusicMode) {
      void searchTracks(draftQuery.trim(), selectedGenre);
    }
  };

  const spotifyDirectSearchUrl = buildSpotifySearchUrl(draftQuery, selectedGenre);
  const boomplayDirectSearchUrl = buildBoomplaySearchUrl(draftQuery, selectedGenre);

  return (
    <section
      id="music-soundtracks"
      aria-labelledby="music-soundtracks-heading"
      className="perf-section perf-row border-b border-white/[0.06] bg-[#050507]"
    >
      <div className="mx-auto max-w-[1440px] px-4 py-9 sm:px-6 lg:px-8 space-y-5">
        {/* Header & Spotify Login */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[#E5A93B] mb-1">
              <Music2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {isTempleMusicMode
                  ? 'Temple Music · Uploaded Vault Tracks Only'
                  : 'Music Genres · Temple Music, Spotify & Boomplay'}
              </span>
            </div>
            <h2
              id="music-soundtracks-heading"
              className="font-display text-2xl font-bold tracking-tight text-[#FAFAFA]"
            >
              {isTempleMusicMode ? 'Temple Music (Uploaded Only)' : 'Temple Music & Music Player'}
            </h2>
            <p className="text-xs text-[#A1A1AA] mt-1">
              {isTempleMusicMode
                ? 'Search and listen to full songs uploaded to Temple Cinema (only your uploaded tracks appear here — works online and offline).'
                : 'Select Temple Music to browse and listen only to songs you uploaded, or explore global genres & 200% Cool Beat playback.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsSideQueueOpen(true)}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#E5A93B]/45 bg-[#141418] px-3.5 py-2 text-xs font-bold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
            >
              <ListMusic className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
              <span>Play Next Side</span>
              <span className="font-mono text-[11px] tabular-nums text-[#E5A93B]">
                ({playNextQueue.length}/{maxPlayNext})
              </span>
            </button>

            {activePlaylistTracks.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  addPlaylistBatchToPlayNext(activePlaylistTracks);
                  setIsSideQueueOpen(true);
                }}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#111114] px-3.5 py-2 text-xs font-semibold text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#E5A93B] cursor-pointer"
              >
                <ListPlus className="h-4 w-4" aria-hidden="true" />
                <span>Queue Playlist (up to 20)</span>
              </button>
            )}

            {onOpenUpload && (
              <button
                type="button"
                onClick={onOpenUpload}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#E5A93B]/50 bg-[#E5A93B]/15 px-4 py-2 text-xs font-bold text-[#E5A93B] hover:bg-[#E5A93B]/25 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isAdmin ? 'Upload Music' : 'Upload Music (Approval)'}</span>
              </button>
            )}

            {!isTempleMusicMode &&
              (spotifyStatus.connected ? (
                <button
                  type="button"
                  onClick={() => setExpanded(true)}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-emerald-500/45 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                >
                  <span>
                    {spotifyStatus.isPremium
                      ? `Spotify Premium (${spotifyStatus.displayName || 'Connected'})`
                      : `Spotify Free (${spotifyStatus.displayName || '30s Previews'})`}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void connectSpotify()}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-4 py-2 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                >
                  <span>Log in with Spotify</span>
                </button>
              ))}
          </div>
        </div>

        {/* Search Input + Direct Spotify & Boomplay Search Links */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <form onSubmit={handleSubmit} className="relative flex-1 max-w-xl flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A1A1AA]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={draftQuery}
                onChange={(e) => setDraftQuery(e.target.value)}
                placeholder={
                  isTempleMusicMode
                    ? 'Search uploaded Temple Music songs or artists...'
                    : selectedGenre !== 'All'
                      ? `Search ${selectedGenre} songs or artists...`
                      : 'Search songs, artists, soundtracks...'
                }
                aria-label="Search music tracks"
                className="w-full rounded-xl border border-white/[0.1] bg-[#0B0B10]/90 py-2.5 pl-10 pr-3 text-base text-[#FAFAFA] placeholder:text-[#71717A] shadow-inner focus:border-[#E6A93C] focus:outline-none transition-colors"
              />
            </div>
            <button
              type="submit"
              className="studio-btn-gold min-h-[44px] rounded-xl px-4 py-2 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Search
            </button>
          </form>

          {!isTempleMusicMode && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a
                href={spotifyDirectSearchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/45 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors whitespace-nowrap"
              >
                <span>Search Spotify</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </a>
              <a
                href={boomplayDirectSearchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#E5A93B]/45 bg-[#E5A93B]/10 px-3.5 py-2 text-xs font-semibold text-[#E5A93B] hover:bg-[#E5A93B]/20 transition-colors whitespace-nowrap"
              >
                <span>Search Boomplay</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </a>
            </div>
          )}
        </div>

        {/* Music Genres Filter Bar */}
        <div
          role="tablist"
          aria-label="Music genres"
          className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5"
        >
          {MUSIC_GENRES.map((genre) => {
            const active = selectedGenre === genre.id;
            const isTempleTab = genre.id === 'Temple Music';
            return (
              <button
                key={genre.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  void selectGenre(genre.id, draftQuery.trim());
                }}
                className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                  active
                    ? 'studio-btn-gold border-[#F5C563]/80 font-bold'
                    : 'border-white/[0.08] bg-[#101016] text-[#D4D4D8] hover:border-[#E6A93C]/70 hover:text-[#FAFAFA]'
                }`}
              >
                <Disc3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {genre.label}
                  {isTempleTab && allUploadedTempleTracks.length > 0
                    ? ` (${allUploadedTempleTracks.length})`
                    : ''}
                </span>
              </button>
            );
          })}
        </div>

        {noticeMessage && !isTempleMusicMode && (
          <p className="rounded-xl border border-[#E5A93B]/35 bg-[#E5A93B]/10 px-4 py-2.5 text-xs text-[#F5C563]">
            {noticeMessage}
          </p>
        )}

        {/* Uploader's Personal Music Approval Queue (Pending / Approved / Declined) */}
        {mySubmissions.length > 0 && (
          <div className="rounded-2xl border border-[#27272A] bg-[#111114] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#FAFAFA]">
                  Your Music Submissions ({mySubmissions.length})
                </h3>
                <p className="text-[11px] text-[#A1A1AA]">
                  Music tracks remain in Pending status until reviewed and approved by an admin.
                </p>
              </div>
            </div>
            <div className="divide-y divide-[#27272A]">
              {mySubmissions.map((sub) => (
                <div
                  key={sub.submissionId}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 first:pt-1 last:pb-0"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={sub.posterUrl || '/app-icon.jpg'}
                      alt={sub.title}
                      className="h-12 w-12 rounded-lg border border-[#27272A] object-cover shrink-0 bg-[#18181B]"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#FAFAFA] truncate">{sub.title}</p>
                      <p className="text-xs text-[#A1A1AA] truncate">
                        {sub.artist} · {sub.musicGenre} · {sub.duration}
                      </p>
                      <div className="mt-1 flex items-center gap-1.5 text-xs font-medium">
                        {sub.status === 'approved' ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                            <span className="text-emerald-300">Approved &amp; Published</span>
                          </>
                        ) : sub.status === 'rejected' ? (
                          <>
                            <XCircle className="h-3.5 w-3.5 text-red-400 shrink-0" aria-hidden="true" />
                            <span className="text-red-300">
                              Declined{sub.reviewNote ? ` · ${sub.reviewNote}` : ''}
                            </span>
                          </>
                        ) : (
                          <>
                            <Clock className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
                            <span className="text-[#E5A93B]">Pending admin approval</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {sub.audioUrl && (
                      <audio
                        controls
                        preload="none"
                        src={sub.audioUrl}
                        className="h-9 max-w-[210px]"
                      />
                    )}
                    {onWithdrawSubmission && sub.status !== 'approved' && (
                      <button
                        type="button"
                        onClick={() => onWithdrawSubmission(sub.submissionId)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Uploaded-Only Temple Music Grid */}
        {isTempleMusicMode ? (
          filteredTempleTracks.length === 0 ? (
            <div className="rounded-2xl border border-[#27272A] bg-[#111114] p-7 text-center space-y-3">
              <Music2 className="mx-auto h-9 w-9 text-[#E5A93B]/80" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-display text-base font-bold text-[#FAFAFA]">
                  {allUploadedTempleTracks.length === 0
                    ? 'No Temple Music uploaded yet'
                    : `No uploaded songs match “${draftQuery.trim()}”`}
                </p>
                <p className="text-xs text-[#A1A1AA] max-w-md mx-auto">
                  {allUploadedTempleTracks.length === 0
                    ? 'Only approved songs uploaded to Temple Cinema appear inside Temple Music.'
                    : 'Try searching by song title, artist name, or music style.'}
                </p>
              </div>
              {draftQuery.trim() ? (
                <button
                  type="button"
                  onClick={() => setDraftQuery('')}
                  className="min-h-[42px] rounded-xl border border-[#27272A] bg-[#09090B] px-4 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                >
                  Show all uploaded songs ({allUploadedTempleTracks.length})
                </button>
              ) : onOpenUpload ? (
                <button
                  type="button"
                  onClick={onOpenUpload}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#E5A93B] px-5 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  <span>{isAdmin ? 'Upload First Temple Music Track' : 'Submit Music for Approval'}</span>
                </button>
              ) : null}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {filteredTempleTracks.map((track) => {
                const active = currentTrack?.id === track.id;
                const playingThis = active && isPlaying;
                const sourceMovie = track.movieId ? movieById.get(track.movieId) : undefined;
                return (
                  <article
                    key={track.id}
                    className={`studio-card flex flex-col justify-between gap-3 rounded-2xl p-4 transition-all ${
                      active ? 'border-[#E6A93C]/80 shadow-[0_14px_34px_rgba(230,169,60,0.16)]' : ''
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <TrackArtwork src={track.artworkUrl || '/app-icon.jpg'} title={track.title} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <h3 className="font-display text-sm font-semibold text-[#FAFAFA] truncate">
                            {track.title}
                          </h3>
                          {playingThis && <PlayingEqualizer />}
                        </div>
                        <p className="text-xs text-[#A1A1AA] truncate">{track.artist}</p>
                        <p className="text-[11px] font-mono text-[#E6A93C] truncate mt-0.5">
                          {track.genre || 'Temple Music'} · Full Song
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => {
                          if (active) {
                            void togglePlayPause();
                          } else {
                            void playTrack(track, filteredTempleTracks);
                          }
                        }}
                        className="studio-btn-gold min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold active:scale-[0.98] whitespace-nowrap cursor-pointer"
                      >
                        {playingThis ? (
                          <>
                            <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                            <span>Play Song</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (queuedIdSet.has(track.id)) {
                            removeFromPlayNext(track.id);
                          } else {
                            addToPlayNext(track);
                          }
                        }}
                        title={
                          queuedIdSet.has(track.id)
                            ? 'In Play Next queue'
                            : 'Add to Play Next (up to 20)'
                        }
                        aria-label={
                          queuedIdSet.has(track.id)
                            ? `Remove ${track.title} from Play Next`
                            : `Add ${track.title} to Play Next`
                        }
                        className={`min-h-[44px] inline-flex items-center justify-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                          queuedIdSet.has(track.id)
                            ? 'border-[#E5A93B] bg-[#E5A93B]/20 text-[#F5C563]'
                            : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#E5A93B]'
                        }`}
                      >
                        {queuedIdSet.has(track.id) ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Next</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Next</span>
                          </>
                        )}
                      </button>

                      {sourceMovie && onDownloadMovie && (
                        <button
                          type="button"
                          onClick={() => onDownloadMovie(sourceMovie)}
                          title={`Save ${track.title} for offline listening`}
                          aria-label={`Save ${track.title} offline`}
                          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#E5A93B] cursor-pointer"
                        >
                          <Download className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}

                      {sourceMovie && onOpenMovie && (
                        <button
                          type="button"
                          onClick={() => onOpenMovie(sourceMovie)}
                          title={`Open ${track.title} details`}
                          className="min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[#27272A] bg-[#09090B] px-3 text-[11px] font-semibold text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#E5A93B] cursor-pointer"
                        >
                          Open
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : trackError && tracks.length === 0 ? (
          <div className="rounded-xl border border-[#27272A] bg-[#111114] p-6 text-center text-xs text-[#A1A1AA]">
            {trackError}
          </div>
        ) : isLoadingTracks && tracks.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className="h-24 rounded-xl border border-[#27272A] bg-[#111114] animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {tracks.slice(0, 8).map((track) => {
              const active = currentTrack?.id === track.id;
              const playingThis = active && isPlaying;
              return (
                <article
                  key={track.id}
                  className={`studio-card flex flex-col justify-between gap-3 rounded-2xl p-4 transition-all ${
                    active ? 'border-[#E6A93C]/80 shadow-[0_14px_34px_rgba(230,169,60,0.16)]' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <TrackArtwork src={track.artworkUrl} title={track.title} />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <h3 className="font-display text-sm font-semibold text-[#FAFAFA] truncate">
                          {track.title}
                        </h3>
                        {playingThis && <PlayingEqualizer />}
                      </div>
                      <p className="text-xs text-[#A1A1AA] truncate">{track.artist}</p>
                      <p className="text-[11px] font-mono text-[#71717A] truncate mt-0.5">
                        {track.genre ? `${track.genre} · ` : ''}
                        {spotifyStatus.isPremium && track.spotifyUri
                          ? 'Full Song'
                          : track.previewUrl
                            ? '30s Preview'
                            : 'External'}
                      </p>
                    </div>
                  </div>

                    <div className="flex items-center justify-between gap-1.5 pt-3 border-t border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => {
                          if (active) {
                            void togglePlayPause();
                          } else {
                            void playTrack(track, tracks);
                          }
                        }}
                        className="studio-btn-gold min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold active:scale-[0.98] whitespace-nowrap cursor-pointer"
                      >
                        {playingThis ? (
                          <>
                            <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                            <span>{track.spotifyUri && spotifyStatus.isPremium ? 'Play' : '30s'}</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (queuedIdSet.has(track.id)) {
                            removeFromPlayNext(track.id);
                          } else {
                            addToPlayNext(track);
                          }
                        }}
                        title={
                          queuedIdSet.has(track.id)
                            ? 'In Play Next queue'
                            : 'Add to Play Next (up to 20)'
                        }
                        aria-label={
                          queuedIdSet.has(track.id)
                            ? `Remove ${track.title} from Play Next`
                            : `Add ${track.title} to Play Next`
                        }
                        className={`min-h-[44px] inline-flex items-center justify-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                          queuedIdSet.has(track.id)
                            ? 'border-[#E5A93B] bg-[#E5A93B]/20 text-[#F5C563]'
                            : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#E5A93B]'
                        }`}
                      >
                        {queuedIdSet.has(track.id) ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Next</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Next</span>
                          </>
                        )}
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <a
                          href={track.spotifyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open in Spotify"
                          className="min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 py-1.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <span>Spotify</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                        <a
                          href={track.boomplayUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open in Boomplay"
                          className="min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-[#E5A93B]/40 bg-[#E5A93B]/10 px-2 py-1.5 text-[11px] font-medium text-[#E5A93B] hover:bg-[#E5A93B]/20"
                        >
                          <span>Boom</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {isSideQueueOpen && (
          <PlayNextQueuePanel
            variant="drawer"
            availableTracks={activePlaylistTracks}
            playlistLabel={selectedGenre === 'All' ? 'Trending Playlist' : selectedGenre}
            onClose={() => setIsSideQueueOpen(false)}
          />
        )}
      </section>
    );
  });

