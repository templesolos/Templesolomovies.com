import { useEffect, useState } from 'react';
import { Check, Loader2, Sparkles, Star, Trash2, X } from 'lucide-react';
import {
  deleteAppRating,
  fetchMyAppRating,
  submitAppRating,
} from '../services/adminAnalyticsService';
import {
  ALLOWED_APP_RATING_TAGS,
  getStarSentimentLabel,
  MAX_APP_RATING_COMMENT_LENGTH,
  type AppRatingRecord,
} from '../utils/adminAnalytics';

interface RateAppModalProps {
  isOpen: boolean;
  userId: string;
  userName: string;
  userAvatarUrl: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function RateAppModal({
  isOpen,
  userId,
  userName,
  userAvatarUrl,
  onClose,
  onNotify,
}: RateAppModalProps) {
  const [stars, setStars] = useState<number>(0);
  const [hoveredStar, setHoveredStar] = useState<number>(0);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [comment, setComment] = useState<string>('');
  const [existingRating, setExistingRating] = useState<AppRatingRecord | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);
  const [savedView, setSavedView] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !userId) return;
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    setSavedView(false);
    setConfirmDelete(false);

    fetchMyAppRating(userId)
      .then((record) => {
        if (!active) return;
        if (record) {
          setExistingRating(record);
          setStars(record.stars);
          setSelectedTags(record.tags);
          setComment(record.comment);
        } else {
          setExistingRating(null);
          setStars(0);
          setSelectedTags([]);
          setComment('');
        }
      })
      .catch(() => {
        if (!active) return;
        setErrorMsg('Could not load your previous rating right now.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, userId]);

  if (!isOpen) return null;

  const activeStarDisplay = hoveredStar || stars;

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag].slice(0, 6)
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (stars < 1 || stars > 5) {
      setErrorMsg('Tap a star from 1 to 5 before sending.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const saved = await submitAppRating({
        uid: userId,
        userName,
        userAvatarUrl,
        input: {
          stars,
          tags: selectedTags,
          comment,
        },
      });
      setExistingRating(saved);
      setSavedView(true);
      onNotify(
        existingRating
          ? 'Your Temple Cinema rating has been updated.'
          : 'Thank you for rating Temple Cinema!'
      );
    } catch (err) {
      const message =
        err instanceof Error && err.message && !err.message.startsWith('{')
          ? err.message
          : 'Unable to save your rating right now. Please try again.';
      setErrorMsg(message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existingRating) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await deleteAppRating(existingRating.ratingId);
      setExistingRating(null);
      setStars(0);
      setSelectedTags([]);
      setComment('');
      setConfirmDelete(false);
      setSavedView(false);
      onNotify('Your rating was removed.');
    } catch {
      setErrorMsg('Could not remove your rating right now.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Rate Temple Cinema"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-lg overflow-hidden rounded-3xl border border-[#E6A93C]/25 bg-[#0B0B10] shadow-[0_32px_100px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 h-56 w-80 -translate-x-1/2 rounded-full bg-[#E6A93C]/12 blur-[70px]"
        />

        {/* Header */}
        <div className="relative flex items-start justify-between gap-4 border-b border-white/[0.08] px-6 py-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#E6A93C]">
              Temple Cinema Feedback
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-white">
              Rate My App
            </h2>
            <p className="mt-1 text-sm text-white/60">
              {existingRating
                ? 'Update your score anytime — your voice goes straight to the admin team.'
                : 'Share how Temple Cinema feels for streaming, reels, games, and chats.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rate app modal"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-white/70 transition hover:bg-white/[0.1] hover:text-white cursor-pointer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Body */}
        <div className="relative px-6 py-6">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-12 text-white/60">
              <Loader2 className="h-7 w-7 animate-spin text-[#E6A93C]" />
              <p className="text-sm">Loading your rating...</p>
            </div>
          ) : savedView && existingRating ? (
            <div className="py-6 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-[#E6A93C]/40 bg-[#E6A93C]/15 text-[#F5C563] shadow-[0_0_40px_rgba(230,169,60,0.22)]">
                <Check className="h-8 w-8 stroke-[2.5]" />
              </div>
              <h3 className="mt-5 font-display text-2xl font-bold text-white">
                Thanks for rating us {existingRating.stars} / 5
              </h3>
              <p className="mt-2 text-sm text-white/65 max-w-sm mx-auto">
                Your rating is saved directly to the Temple Cinema Command Center so we can keep sharpening the experience.
              </p>

              <div className="mt-5 flex items-center justify-center gap-1.5">
                {[1, 2, 3, 4, 5].map((value) => (
                  <Star
                    key={value}
                    className={`h-6 w-6 ${
                      value <= existingRating.stars
                        ? 'fill-[#F5C563] text-[#F5C563]'
                        : 'text-white/15'
                    }`}
                  />
                ))}
              </div>

              {existingRating.comment && (
                <p className="mt-4 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-3 text-sm text-white/80 italic">
                  “{existingRating.comment}”
                </p>
              )}

              <div className="mt-6 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setSavedView(false)}
                  className="rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/[0.09] cursor-pointer"
                >
                  Edit rating
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl bg-gradient-to-r from-[#F5C563] to-[#CC8C24] px-5 py-2.5 text-sm font-bold text-[#050507] transition hover:brightness-110 cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              {/* Interactive Star Selector */}
              <div className="text-center">
                <div
                  className="flex items-center justify-center gap-2 sm:gap-3"
                  onMouseLeave={() => setHoveredStar(0)}
                >
                  {[1, 2, 3, 4, 5].map((value) => {
                    const active = value <= activeStarDisplay;
                    return (
                      <button
                        key={value}
                        type="button"
                        onClick={() => {
                          setStars(value);
                          setErrorMsg(null);
                        }}
                        onMouseEnter={() => setHoveredStar(value)}
                        onFocus={() => setHoveredStar(value)}
                        onBlur={() => setHoveredStar(0)}
                        aria-label={`Rate ${value} out of 5 stars`}
                        aria-pressed={stars === value}
                        className={`group flex h-13 w-13 sm:h-14 sm:w-14 items-center justify-center rounded-2xl border transition-all duration-150 cursor-pointer ${
                          active
                            ? 'border-[#F5C563]/60 bg-[#E6A93C]/15 shadow-[0_0_24px_rgba(230,169,60,0.22)] scale-105'
                            : 'border-white/10 bg-white/[0.03] hover:border-white/25'
                        }`}
                      >
                        <Star
                          className={`h-7 w-7 transition-transform duration-150 group-active:scale-90 ${
                            active
                              ? 'fill-[#F5C563] text-[#F5C563]'
                              : 'text-white/30 group-hover:text-white/60'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 flex items-center justify-center gap-2">
                  <Sparkles
                    className={`h-3.5 w-3.5 ${
                      activeStarDisplay >= 4 ? 'text-[#F5C563]' : 'text-white/30'
                    }`}
                  />
                  <span className="font-mono text-sm font-semibold tabular-nums text-[#F5C563]">
                    {activeStarDisplay > 0 ? `${activeStarDisplay}.0 / 5.0` : '— / 5.0'}
                  </span>
                  <span className="text-white/25">·</span>
                  <span className="text-sm font-medium text-white/75">
                    {getStarSentimentLabel(activeStarDisplay)}
                  </span>
                </div>
              </div>

              {/* Optional Highlights */}
              <div>
                <p className="mb-2.5 text-xs font-semibold uppercase tracking-[0.14em] text-white/50">
                  What stood out? <span className="normal-case font-normal text-white/35">(optional)</span>
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ALLOWED_APP_RATING_TAGS.map((tag) => {
                    const selected = selectedTags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => toggleTag(tag)}
                        aria-pressed={selected}
                        className={`rounded-xl border px-3 py-2 text-left text-xs font-semibold transition cursor-pointer ${
                          selected
                            ? 'border-[#F5C563]/60 bg-[#E6A93C]/15 text-[#F5C563]'
                            : 'border-white/[0.08] bg-white/[0.03] text-white/70 hover:border-white/20 hover:text-white'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Comment */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label
                    htmlFor="rate-app-comment"
                    className="text-xs font-semibold uppercase tracking-[0.14em] text-white/50"
                  >
                    Share a note <span className="normal-case font-normal text-white/35">(optional)</span>
                  </label>
                  <span className="font-mono text-[11px] tabular-nums text-white/40">
                    {comment.length} / {MAX_APP_RATING_COMMENT_LENGTH}
                  </span>
                </div>
                <textarea
                  id="rate-app-comment"
                  value={comment}
                  onChange={(e) =>
                    setComment(e.target.value.slice(0, MAX_APP_RATING_COMMENT_LENGTH))
                  }
                  rows={3}
                  placeholder="Tell us what you love or what should be upgraded next..."
                  className="w-full resize-none rounded-2xl border border-white/10 bg-[#050507] px-4 py-3 text-sm text-white placeholder:text-white/30 outline-none transition focus:border-[#E6A93C]/60"
                />
              </div>

              {errorMsg && (
                <p
                  role="alert"
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-200"
                >
                  {errorMsg}
                </p>
              )}

              {/* Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                {existingRating ? (
                  confirmDelete ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-rose-200">Remove rating?</span>
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={handleDelete}
                        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-60 cursor-pointer"
                      >
                        {deleting ? 'Removing...' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="rounded-lg border border-white/15 px-2.5 py-1.5 text-xs text-white/70 hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium text-white/45 transition hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  )
                ) : (
                  <span className="text-[11px] text-white/40">
                    Visible privately to the admin team
                  </span>
                )}

                <button
                  type="submit"
                  disabled={saving || stars < 1}
                  className="ml-auto inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#F5C563] to-[#CC8C24] px-6 py-2.5 text-sm font-bold text-[#050507] shadow-[0_8px_30px_rgba(230,169,60,0.28)] transition hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : existingRating ? (
                    'Update rating'
                  ) : (
                    'Submit rating'
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
