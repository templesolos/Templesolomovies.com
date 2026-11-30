import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Clock,
  Film,
  Music2,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type { Movie, SubmissionRecord } from '../types/cinema';
import { formatTime } from '../utils/format';

interface MySubmissionsModalProps {
  isOpen: boolean;
  submissions: SubmissionRecord[];
  movies: Movie[];
  focusedSubmissionId?: string | null;
  pushPermission?: NotificationPermission | 'unsupported';
  onEnablePushAlerts?: () => Promise<boolean> | void;
  onClose: () => void;
  onWithdrawSubmission?: (submissionId: string) => Promise<void> | void;
  onOpenMovie?: (movie: Movie) => void;
  onOpenUploadMusic?: () => void;
  onOpenRequestMovie?: () => void;
}

type MySubFilter = 'all' | 'music' | 'movie_request';

export function MySubmissionsModal({
  isOpen,
  submissions,
  movies,
  focusedSubmissionId = null,
  pushPermission = 'unsupported',
  onEnablePushAlerts,
  onClose,
  onWithdrawSubmission,
  onOpenMovie,
  onOpenUploadMusic,
  onOpenRequestMovie,
}: MySubmissionsModalProps) {
  const [filter, setFilter] = useState<MySubFilter>('all');
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [enablingPush, setEnablingPush] = useState(false);
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!isOpen) return;
    if (focusedSubmissionId) {
      const target = submissions.find((s) => s.id === focusedSubmissionId);
      if (target) {
        setFilter('all');
      }
      window.setTimeout(() => {
        itemRefs.current[focusedSubmissionId]?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 120);
    }
  }, [isOpen, focusedSubmissionId, submissions]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const movieById = useMemo(() => {
    const map = new Map<string, Movie>();
    for (const m of movies) map.set(m.id, m);
    return map;
  }, [movies]);

  const filtered = useMemo(() => {
    const sorted = [...submissions].sort((a, b) => b.created_at_ms - a.created_at_ms);
    if (filter === 'all') return sorted;
    if (filter === 'music') return sorted.filter((s) => s.type === 'music');
    return sorted.filter((s) => s.type === 'movie_request' || s.type === 'movie');
  }, [submissions, filter]);

  const musicCount = useMemo(
    () => submissions.filter((s) => s.type === 'music').length,
    [submissions]
  );
  const requestCount = useMemo(
    () =>
      submissions.filter((s) => s.type === 'movie_request' || s.type === 'movie')
        .length,
    [submissions]
  );

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="My submissions"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[#27272A] bg-[#111114] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#27272A] bg-[#09090B] px-5 py-3.5">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-[#FAFAFA]">
              My submissions
            </h2>
            <p className="text-[11px] text-[#A1A1AA]">
              Track your uploaded music &amp; movie requests in real time
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close my submissions"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Filter Tabs */}
        <div className="flex items-center gap-2 border-b border-[#27272A] bg-[#09090B]/70 px-4 py-2.5">
          {[
            { id: 'all' as const, label: `All (${submissions.length})` },
            { id: 'music' as const, label: `Music (${musicCount})` },
            { id: 'movie_request' as const, label: `Movie requests (${requestCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[36px] rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                filter === tab.id
                  ? 'bg-[#E5A93B] text-[#09090B]'
                  : 'border border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#E5A93B]/60'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Optional Push Notification Opt-in */}
        {pushPermission === 'default' && onEnablePushAlerts && (
          <div className="flex items-center justify-between gap-3 border-b border-[#27272A] bg-[#E5A93B]/10 px-4 py-2.5 text-xs">
            <span className="flex items-center gap-2 text-[#F5C563]">
              <Bell className="h-4 w-4 shrink-0" />
              <span>Enable alerts when an admin approves or declines your submission.</span>
            </span>
            <button
              type="button"
              disabled={enablingPush}
              onClick={() => {
                setEnablingPush(true);
                void Promise.resolve(onEnablePushAlerts()).finally(() => setEnablingPush(false));
              }}
              className="min-h-[34px] shrink-0 rounded-lg bg-[#E5A93B] px-3 py-1 text-[11px] font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-50 cursor-pointer"
            >
              {enablingPush ? 'Enabling...' : 'Enable'}
            </button>
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {filtered.length === 0 ? (
            <div className="rounded-2xl border border-[#27272A] bg-[#0A0A0C] p-8 text-center space-y-3">
              <Clock className="mx-auto h-8 w-8 text-[#71717A]" />
              <p className="text-sm font-semibold text-[#FAFAFA]">No submissions yet</p>
              <p className="text-xs text-[#A1A1AA]">
                Upload a music track or request a movie and track its approval status here.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                {onOpenUploadMusic && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenUploadMusic();
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#E5A93B] px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload Music</span>
                  </button>
                )}
                {onOpenRequestMovie && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenRequestMovie();
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#18181B] px-4 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                  >
                    <Film className="h-3.5 w-3.5 text-[#E5A93B]" />
                    <span>Request Movie</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            filtered.map((sub) => {
              const isMusic = sub.type === 'music';
              const isMovieUpload = sub.type === 'movie';
              const isFocused = focusedSubmissionId === sub.id;
              const publishedMovie = sub.approved_movie_id
                ? movieById.get(sub.approved_movie_id)
                : undefined;

              return (
                <div
                  key={sub.id}
                  ref={(el) => {
                    itemRefs.current[sub.id] = el;
                  }}
                  className={`rounded-2xl border p-3.5 transition-all space-y-2.5 ${
                    isFocused
                      ? 'border-[#E5A93B] bg-[#18150D] ring-2 ring-[#E5A93B]/40'
                      : 'border-[#27272A] bg-[#0A0A0C]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      {isMusic || (isMovieUpload && sub.cover_url) ? (
                        <img
                          src={sub.cover_url || '/app-icon.jpg'}
                          alt={sub.title}
                          className="h-12 w-12 rounded-xl border border-[#27272A] object-cover shrink-0 bg-[#18181B]"
                        />
                      ) : (
                        <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] shrink-0">
                          <Film className="h-5 w-5 text-[#E5A93B]" />
                        </div>
                      )}

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#27272A] bg-[#18181B] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#D4D4D8]">
                            {isMusic ? (
                              <Music2 className="h-3 w-3 text-[#E5A93B]" />
                            ) : (
                              <Film className="h-3 w-3 text-[#E5A93B]" />
                            )}
                            <span>
                              {isMusic ? 'Music' : isMovieUpload ? 'Movie upload' : 'Movie request'}
                            </span>
                          </span>
                          <span className="text-[11px] text-[#71717A]">
                            {formatTime(new Date(sub.created_at_ms).toISOString())}
                          </span>
                        </div>

                        <p className="mt-1 text-sm font-bold text-[#FAFAFA] break-words">
                          {sub.title}
                        </p>
                        <p className="text-xs text-[#A1A1AA] truncate">
                          {sub.artist_or_year || (isMusic ? 'Independent' : '')}
                          {sub.music_genre ? ` · ${sub.music_genre}` : ''}
                          {sub.country ? ` · ${sub.country}` : ''}
                          {sub.duration ? ` · ${sub.duration}` : ''}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold shrink-0 ${
                        sub.status === 'approved'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : sub.status === 'rejected'
                            ? 'bg-red-500/15 text-red-300'
                            : 'bg-[#E5A93B]/15 text-[#E5A93B]'
                      }`}
                    >
                      {sub.status === 'approved' ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : sub.status === 'rejected' ? (
                        <XCircle className="h-3.5 w-3.5" />
                      ) : (
                        <Clock className="h-3.5 w-3.5" />
                      )}
                      <span className="capitalize">{sub.status}</span>
                    </span>
                  </div>

                  {sub.status === 'pending' && (
                    <p className="rounded-lg border border-[#E5A93B]/25 bg-[#E5A93B]/5 px-3 py-1.5 text-xs text-[#F5C563]">
                      Submitted, waiting for admin approval
                    </p>
                  )}

                  {sub.status === 'rejected' && sub.reject_reason && (
                    <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-300">
                      Reason: {sub.reject_reason}
                    </p>
                  )}

                  {sub.description && (
                    <p className="text-xs text-[#A1A1AA] leading-relaxed line-clamp-2">
                      {sub.description}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {isMusic && sub.file_url ? (
                      <audio
                        controls
                        preload="none"
                        src={sub.file_url}
                        className="h-9 max-w-[260px]"
                      />
                    ) : isMovieUpload && sub.file_url ? (
                      <video
                        controls
                        preload="metadata"
                        poster={sub.cover_url || undefined}
                        src={sub.file_url}
                        className="max-h-36 w-full max-w-[260px] rounded-lg bg-black object-contain"
                      />
                    ) : (
                      <span />
                    )}

                    <div className="flex items-center gap-2">
                      {publishedMovie && onOpenMovie && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenMovie(publishedMovie);
                          }}
                          className="min-h-[38px] rounded-xl bg-emerald-500/15 border border-emerald-500/40 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                        >
                          Open Published
                        </button>
                      )}

                      {onWithdrawSubmission && sub.status !== 'approved' && (
                        <button
                          type="button"
                          disabled={withdrawingId === sub.id}
                          onClick={() => {
                            setWithdrawingId(sub.id);
                            void Promise.resolve(onWithdrawSubmission(sub.id)).finally(() =>
                              setWithdrawingId(null)
                            );
                          }}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/20 disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>{withdrawingId === sub.id ? 'Removing...' : 'Remove'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
