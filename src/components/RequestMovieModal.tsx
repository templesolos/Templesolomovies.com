import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock, Film, Send, ThumbsUp, X, XCircle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { resolveApiUrl } from '../services/cloudinary';
import { createSubmission, subscribeMySubmissions } from '../services/submissionsService';
import type { MovieRequestItem, SubmissionRecord } from '../types/cinema';
import { safeReadJson } from '../utils/safeJson';

interface RequestMovieModalProps {
  isOpen: boolean;
  requesterName: string;
  onSubmitted: (title: string) => void;
  onRequireAuth?: () => void;
  onOpenMySubmissions?: () => void;
  onClose: () => void;
}

export function RequestMovieModal({
  isOpen,
  requesterName,
  onSubmitted,
  onRequireAuth,
  onOpenMySubmissions,
  onClose,
}: RequestMovieModalProps) {
  const { user, profile, getIdToken } = useAuth();
  const [title, setTitle] = useState('');
  const [year, setYear] = useState('');
  const [country, setCountry] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submittedNotice, setSubmittedNotice] = useState('');
  const [requests, setRequests] = useState<MovieRequestItem[]>([]);
  const [myRequests, setMyRequests] = useState<SubmissionRecord[]>([]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    setSubmittedNotice('');
    let active = true;
    void fetch(resolveApiUrl('/api/requests'))
      .then((res) => (res.ok ? safeReadJson<{ requests?: MovieRequestItem[] }>(res) : null))
      .then((data) => {
        if (active && Array.isArray(data?.requests)) {
          setRequests(data.requests);
        }
      })
      .catch(() => {});

    let unsubMy: (() => void) | undefined;
    if (user?.uid) {
      unsubMy = subscribeMySubmissions(
        user.uid,
        (items) => {
          if (active) setMyRequests(items);
        },
        'movie_request'
      );
    } else {
      setMyRequests([]);
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      active = false;
      unsubMy?.();
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, user?.uid]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Please enter a movie or series title.');
      return;
    }
    if (!user) {
      setError('Please log in to submit a movie request so an admin can review it.');
      onRequireAuth?.();
      return;
    }

    setError('');
    setSubmittedNotice('');
    setSubmitting(true);
    try {
      const cleanTitle = title.trim();
      const cleanYear = year.trim();
      const cleanCountry = country.trim();
      const cleanNotes = notes.trim();
      const cleanRequester =
        profile?.displayName || user.displayName || requesterName || 'Member';

      const created = await createSubmission(
        {
          type: 'movie_request',
          user_id: user.uid,
          user_name: cleanRequester,
          user_avatar: profile?.avatarUrl || user.photoURL || '',
          title: cleanTitle,
          artist_or_year: cleanYear || String(new Date().getFullYear()),
          description: cleanNotes || `Requested ${cleanTitle}${cleanYear ? ` (${cleanYear})` : ''}`,
          country: cleanCountry || undefined,
        },
        () => getIdToken()
      );

      // Sync non-blockingly to Express community list when backend is available
      void fetch(resolveApiUrl('/api/requests'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: cleanTitle,
          year: cleanYear ? Number(cleanYear) : undefined,
          country: cleanCountry || undefined,
          notes: cleanNotes || undefined,
          requestedBy: cleanRequester,
        }),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = await safeReadJson<{ request?: MovieRequestItem }>(res);
          if (data?.request) {
            setRequests((prev) => [data.request!, ...prev]);
          }
        })
        .catch(() => {});

      setSubmittedNotice('Submitted, waiting for admin approval');
      onSubmitted(created.title);
      setTitle('');
      setYear('');
      setCountry('');
      setNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpvote = async (id: string) => {
    try {
      const res = await fetch(resolveApiUrl(`/api/requests/${encodeURIComponent(id)}/upvote`), {
        method: 'POST',
      });
      if (!res.ok) return;
      const data = await safeReadJson<{ request?: MovieRequestItem }>(res);
      if (!data?.request) return;
      setRequests((prev) => prev.map((r) => (r.id === id ? data.request! : r)));
    } catch {
      // Ignore network error
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="request-movie-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 md:bg-black/80 p-4 md:backdrop-blur-sm overflow-y-auto"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#27272A] bg-[#111114] p-5 sm:p-6 shadow-2xl my-auto">
        <div className="flex items-start justify-between gap-3 border-b border-[#27272A] pb-4 mb-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#E6A93C] mb-1">
              Community Vault Requests
            </p>
            <h2
              id="request-movie-title"
              className="font-display text-xl font-bold text-[#FAFAFA]"
            >
              Request a Movie or Series
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close request modal"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 mb-5">
          <div>
            <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
              Movie / Series Title *
            </label>
            <input
              type="text"
              required
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Gangs of Lagos, Dune Part Two..."
              className="w-full rounded-xl border border-[#27272A] bg-[#0A0A0C] px-3 py-2.5 text-sm text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                Release Year (optional)
              </label>
              <input
                type="number"
                min={1950}
                max={2030}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                placeholder="2025"
                className="w-full rounded-xl border border-[#27272A] bg-[#0A0A0C] px-3 py-2.5 text-sm font-mono text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                Country / Industry
              </label>
              <input
                type="text"
                maxLength={60}
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Nigeria, South Korea..."
                className="w-full rounded-xl border border-[#27272A] bg-[#0A0A0C] px-3 py-2.5 text-sm text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
              Language / Notes (optional)
            </label>
            <input
              type="text"
              maxLength={300}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Preferred audio/subtitles or season..."
              className="w-full rounded-xl border border-[#27272A] bg-[#0A0A0C] px-3 py-2.5 text-sm text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
            />
          </div>

          {error && <p className="text-xs text-red-400">{error}</p>}
          {submittedNotice && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-300">
              <span>{submittedNotice}</span>
              {onOpenMySubmissions && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenMySubmissions();
                  }}
                  className="font-bold underline text-emerald-200 hover:text-white cursor-pointer"
                >
                  View in My submissions
                </button>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#E6A93C] px-4 py-2.5 text-xs sm:text-sm font-bold text-[#0A0A0C] hover:bg-[#F5C563] disabled:opacity-50 cursor-pointer"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>{submitting ? 'Sending...' : 'Submit Request'}</span>
          </button>
        </form>

        {myRequests.length > 0 && (
          <div className="border-t border-[#27272A] pt-4 mb-4">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <p className="text-xs font-semibold text-[#FAFAFA]">
                My submissions ({myRequests.length})
              </p>
              {onOpenMySubmissions && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenMySubmissions();
                  }}
                  className="text-[11px] font-semibold text-[#E6A93C] hover:underline cursor-pointer"
                >
                  Open all submissions
                </button>
              )}
            </div>
            <div className="max-h-40 overflow-y-auto space-y-2 pr-1">
              {myRequests.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#27272A] bg-[#0A0A0C] px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                      {item.title}
                      {item.artist_or_year ? (
                        <span className="ml-1.5 font-mono text-[11px] text-[#71717A]">
                          ({item.artist_or_year})
                        </span>
                      ) : null}
                    </p>
                    {item.status === 'rejected' && item.reject_reason && (
                      <p className="text-[11px] text-red-300 truncate mt-0.5">
                        Reason: {item.reject_reason}
                      </p>
                    )}
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                      item.status === 'approved'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : item.status === 'rejected'
                          ? 'bg-red-500/15 text-red-300'
                          : 'bg-[#E6A93C]/15 text-[#E6A93C]'
                    }`}
                  >
                    {item.status === 'approved' ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : item.status === 'rejected' ? (
                      <XCircle className="h-3 w-3" />
                    ) : (
                      <Clock className="h-3 w-3" />
                    )}
                    <span className="capitalize">{item.status}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {requests.length > 0 && (
          <div className="border-t border-[#27272A] pt-4">
            <p className="text-xs font-semibold text-[#FAFAFA] mb-2.5">
              Recent Community Requests
            </p>
            <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
              {requests.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#27272A] bg-[#0A0A0C] px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#FAFAFA] truncate">
                      <Film className="h-3.5 w-3.5 text-[#E6A93C] shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.title}</span>
                      {item.year && (
                        <span className="font-mono text-[11px] text-[#71717A]">({item.year})</span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#71717A] truncate mt-0.5">
                      By {item.requestedBy}
                      {item.country ? ` · ${item.country}` : ''}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleUpvote(item.id)}
                    className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-[#27272A] bg-[#18181B] px-2.5 py-1 text-xs font-mono text-[#E6A93C] hover:border-[#E6A93C] cursor-pointer shrink-0"
                  >
                    <ThumbsUp className="h-3 w-3" aria-hidden="true" />
                    <span>{item.upvotes}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
