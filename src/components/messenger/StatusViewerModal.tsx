import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronUp,
  Eye,
  Loader2,
  Pause,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteUserStatus,
  markStatusViewed,
  reactToStatus,
  resolveStatusBgStyle,
  sendConversationMessage,
  STATUS_REACTION_EMOJIS,
} from '../../services/messengerService';
import type { StatusReactionEmoji, UserStatus } from '../../types/cinema';
import { formatTime } from '../../utils/format';
import { UserAvatar } from '../UserAvatar';

export interface StatusGroup {
  userId: string;
  userName: string;
  userAvatar: string;
  statuses: UserStatus[];
}

interface StatusViewerModalProps {
  groups: StatusGroup[];
  initialGroupIndex: number;
  currentUser: { uid: string; displayName: string; avatarUrl?: string };
  onClose: () => void;
  onReplySent: (friendUid: string, friendName: string, friendAvatar: string) => void;
  onNotify: (msg: string) => void;
}

const IMAGE_TEXT_DURATION_MS = 5000;

export function StatusViewerModal({
  groups,
  initialGroupIndex,
  currentUser,
  onClose,
  onReplySent,
  onNotify,
}: StatusViewerModalProps) {
  const [groupIdx, setGroupIdx] = useState(() =>
    Math.max(0, Math.min(initialGroupIndex, Math.max(0, groups.length - 1)))
  );
  const [itemIdx, setItemIdx] = useState(0);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [showViewersSheet, setShowViewersSheet] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [durationMs, setDurationMs] = useState(IMAGE_TEXT_DURATION_MS);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pointerDownTimeRef = useRef(0);

  const activeGroup = groups[groupIdx] || null;
  const activeStatus = activeGroup?.statuses[itemIdx] || activeGroup?.statuses[0] || null;
  const isOwner = Boolean(activeStatus && activeStatus.userId === currentUser.uid);

  const goNext = useMemo(
    () => () => {
      if (!activeGroup) {
        onClose();
        return;
      }
      if (itemIdx + 1 < activeGroup.statuses.length) {
        setItemIdx((i) => i + 1);
        setProgress(0);
        setConfirmDelete(false);
      } else if (groupIdx + 1 < groups.length) {
        setGroupIdx((g) => g + 1);
        setItemIdx(0);
        setProgress(0);
        setConfirmDelete(false);
      } else {
        onClose();
      }
    },
    [activeGroup, itemIdx, groupIdx, groups.length, onClose]
  );

  const goPrev = useMemo(
    () => () => {
      if (itemIdx > 0) {
        setItemIdx((i) => i - 1);
        setProgress(0);
        setConfirmDelete(false);
      } else if (groupIdx > 0) {
        const prevGroup = groups[groupIdx - 1];
        setGroupIdx((g) => g - 1);
        setItemIdx(Math.max(0, (prevGroup?.statuses.length || 1) - 1));
        setProgress(0);
        setConfirmDelete(false);
      } else {
        setProgress(0);
      }
    },
    [itemIdx, groupIdx, groups]
  );

  // Reset duration whenever active status changes
  useEffect(() => {
    setProgress(0);
    setConfirmDelete(false);
    setShowViewersSheet(false);
    if (!activeStatus) return;
    setDurationMs(activeStatus.type === 'video' ? 15000 : IMAGE_TEXT_DURATION_MS);
    if (activeStatus.userId !== currentUser.uid) {
      void markStatusViewed(activeStatus, currentUser);
    }
  }, [activeStatus?.id, activeStatus, currentUser]);

  // Auto-advance timer
  useEffect(() => {
    if (!activeStatus || paused || showViewersSheet || confirmDelete) return;
    const stepMs = 50;
    const id = window.setInterval(() => {
      if (activeStatus.type === 'video' && videoRef.current) {
        const vid = videoRef.current;
        if (Number.isFinite(vid.duration) && vid.duration > 0) {
          const pct = Math.min(100, (vid.currentTime / vid.duration) * 100);
          setProgress(pct);
          if (vid.ended || pct >= 99.5) {
            goNext();
          }
          return;
        }
      }
      setProgress((prev) => {
        const next = prev + (stepMs / durationMs) * 100;
        if (next >= 100) {
          goNext();
          return 0;
        }
        return next;
      });
    }, stepMs);

    return () => window.clearInterval(id);
  }, [activeStatus, paused, showViewersSheet, confirmDelete, durationMs, goNext]);

  // Pause/resume video element cleanly
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeStatus || activeStatus.type !== 'video') return;
    if (paused || showViewersSheet || confirmDelete) {
      vid.pause();
    } else {
      void vid.play().catch(() => {});
    }
  }, [paused, showViewersSheet, confirmDelete, activeStatus]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') goNext();
      if (e.key === 'ArrowLeft') goPrev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, goNext, goPrev]);

  if (!activeGroup || !activeStatus) return null;

  const myReaction = activeStatus.reactions[currentUser.uid];
  const viewerList = Object.values(activeStatus.viewers).sort(
    (a, b) => b.viewedAtMs - a.viewedAtMs
  );

  const handlePointerDown = () => {
    pointerDownTimeRef.current = Date.now();
    setPaused(true);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const heldMs = Date.now() - pointerDownTimeRef.current;
    setPaused(false);
    if (heldMs > 260) return; // Hold-to-pause release should not skip
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (relX < 0.35) {
      goPrev();
    } else {
      goNext();
    }
  };

  const handleReact = async (emoji: StatusReactionEmoji) => {
    try {
      await reactToStatus(activeStatus, currentUser, emoji);
      onNotify(`Reacted ${emoji}`);
    } catch {
      onNotify('Could not send reaction.');
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = replyText.trim();
    if (!clean || sendingReply || isOwner) return;
    setSendingReply(true);
    setPaused(true);
    try {
      await sendConversationMessage({
        sender: currentUser,
        recipient: {
          uid: activeStatus.userId,
          displayName: activeStatus.userName,
          avatarUrl: activeStatus.userAvatar,
        },
        type: 'status_reply',
        content: clean,
        statusReplyRef: {
          statusId: activeStatus.id,
          statusType: activeStatus.type,
          previewText: (activeStatus.text || `${activeStatus.type} status`).slice(0, 200),
        },
      });
      setReplyText('');
      onNotify(`Reply sent to ${activeStatus.userName}`);
      onReplySent(activeStatus.userId, activeStatus.userName, activeStatus.userAvatar);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not reply to status.');
      setPaused(false);
    } finally {
      setSendingReply(false);
    }
  };

  const handleDeleteStatus = async () => {
    if (!isOwner || deletingId) return;
    setDeletingId(activeStatus.id);
    try {
      await deleteUserStatus(activeStatus);
      onNotify('Status deleted.');
      if (activeGroup.statuses.length <= 1) {
        onClose();
      } else {
        setItemIdx(0);
      }
    } catch {
      onNotify('Could not delete status.');
    } finally {
      setDeletingId(null);
      setConfirmDelete(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${activeStatus.userName}'s Status`}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black"
    >
      <div className="relative h-full w-full max-w-[440px] sm:h-[92dvh] sm:rounded-3xl overflow-hidden bg-[#09090B] border border-[#27272A]/80 flex flex-col">
        {/* Progress Bars */}
        <div className="absolute left-0 right-0 top-0 z-30 px-3 pt-3 pb-6 bg-gradient-to-b from-black/80 via-black/40 to-transparent pointer-events-none">
          <div className="flex items-center gap-1.5 mb-3">
            {activeGroup.statuses.map((st, idx) => {
              const fillPct = idx < itemIdx ? 100 : idx === itemIdx ? progress : 0;
              return (
                <div
                  key={st.id}
                  className="h-1 flex-1 overflow-hidden rounded-full bg-white/25"
                >
                  <div
                    className="h-full bg-white transition-all duration-75"
                    style={{ width: `${fillPct}%` }}
                  />
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 pointer-events-auto">
            <div className="flex items-center gap-2.5 min-w-0">
              <UserAvatar
                name={activeStatus.userName}
                avatarUrl={activeStatus.userAvatar}
                size="sm"
              />
              <div className="min-w-0">
                <p className="text-xs font-bold text-white truncate">
                  {isOwner ? 'Your Status' : activeStatus.userName}
                </p>
                <p className="text-[11px] text-white/75 flex items-center gap-1.5">
                  <span>{formatTime(new Date(activeStatus.createdAtMs).toISOString())}</span>
                  {paused && (
                    <span className="inline-flex items-center gap-0.5 text-white/90">
                      <Pause className="h-2.5 w-2.5" /> Paused
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              {isOwner && (
                <button
                  type="button"
                  onClick={() => {
                    setPaused(true);
                    setConfirmDelete(true);
                  }}
                  aria-label="Delete status"
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-white/85 hover:bg-white/15 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4 text-red-400" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close status viewer"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-white/85 hover:bg-white/15 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Main Interactive Stage (Tap left/right to skip, hold to pause) */}
        <div
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => setPaused(false)}
          className="relative flex-1 flex items-center justify-center select-none touch-none cursor-pointer"
          style={
            activeStatus.type === 'text'
              ? { background: resolveStatusBgStyle(activeStatus.bgColor) }
              : { background: '#000' }
          }
        >
          {activeStatus.type === 'text' && (
            <div className="px-8 text-center">
              <p className="font-display text-2xl sm:text-3xl font-bold text-white leading-snug break-words">
                {activeStatus.text}
              </p>
            </div>
          )}

          {activeStatus.type === 'image' && (
            <>
              <img
                src={activeStatus.mediaUrl}
                alt={activeStatus.text || 'Status photo'}
                className="h-full w-full object-contain"
              />
              {activeStatus.text && (
                <div className="absolute bottom-24 left-4 right-4 rounded-xl bg-black/65 px-4 py-2.5 text-center backdrop-blur-sm">
                  <p className="text-sm text-white break-words">{activeStatus.text}</p>
                </div>
              )}
            </>
          )}

          {activeStatus.type === 'video' && (
            <>
              <video
                ref={videoRef}
                key={activeStatus.id}
                src={activeStatus.mediaUrl}
                autoPlay
                playsInline
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) {
                    setDurationMs(Math.min(30_000, d * 1000));
                  }
                }}
                className="h-full w-full object-contain"
              />
              {activeStatus.text && (
                <div className="absolute bottom-24 left-4 right-4 rounded-xl bg-black/65 px-4 py-2.5 text-center backdrop-blur-sm">
                  <p className="text-sm text-white break-words">{activeStatus.text}</p>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer: Owner Viewed-by OR Friend Reactions + Reply */}
        <div className="relative z-30 border-t border-white/10 bg-black/85 px-3 py-3 backdrop-blur-md">
          {isOwner ? (
            <button
              type="button"
              onClick={() => setShowViewersSheet(true)}
              className="min-h-[44px] w-full flex items-center justify-between rounded-xl bg-white/10 px-4 py-2.5 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Eye className="h-4 w-4 text-[#0084FF]" />
                <span>Viewed by {viewerList.length}</span>
              </span>
              <ChevronUp className="h-4 w-4 text-white/70" />
            </button>
          ) : (
            <div className="space-y-2.5">
              {/* Emoji Reaction Bar */}
              <div className="flex items-center justify-between gap-1 px-1">
                {STATUS_REACTION_EMOJIS.map((emoji) => {
                  const selected = myReaction === emoji;
                  return (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => void handleReact(emoji)}
                      className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-xl transition-transform hover:scale-125 cursor-pointer ${
                        selected ? 'bg-[#0084FF]/30 ring-2 ring-[#0084FF] scale-110' : 'hover:bg-white/10'
                      }`}
                    >
                      {emoji}
                    </button>
                  );
                })}
              </div>

              {/* Reply Input */}
              <form onSubmit={(e) => void handleSendReply(e)} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={500}
                  value={replyText}
                  onFocus={() => setPaused(true)}
                  onBlur={() => {
                    if (!replyText.trim()) setPaused(false);
                  }}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={`Reply to ${activeStatus.userName}...`}
                  className="flex-1 min-h-[42px] rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs text-white placeholder:text-white/60 focus:border-[#0084FF] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!replyText.trim() || sendingReply}
                  aria-label="Send reply"
                  className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-full bg-[#0084FF] text-white hover:bg-[#0073E6] disabled:opacity-40 cursor-pointer"
                >
                  {sendingReply ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Owner Viewers Sheet */}
        {isOwner && showViewersSheet && (
          <div
            className="absolute inset-0 z-40 flex flex-col justify-end bg-black/70 backdrop-blur-xs"
            onClick={() => setShowViewersSheet(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="max-h-[65%] w-full rounded-t-2xl border-t border-[#27272A] bg-[#111114] p-4 flex flex-col"
            >
              <div className="flex items-center justify-between border-b border-[#27272A] pb-3 mb-3">
                <div className="flex items-center gap-2">
                  <Eye className="h-4 w-4 text-[#0084FF]" />
                  <h3 className="font-display text-sm font-bold text-[#FAFAFA]">
                    Viewed by ({viewerList.length})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowViewersSheet(false)}
                  aria-label="Close viewers list"
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-full text-[#A1A1AA] hover:bg-[#18181B] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {viewerList.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#71717A]">
                  No friends have viewed this status yet.
                </p>
              ) : (
                <div className="flex-1 overflow-y-auto space-y-2">
                  {viewerList.map((viewer) => {
                    const reaction = activeStatus.reactions[viewer.uid];
                    return (
                      <div
                        key={viewer.uid}
                        className="flex items-center justify-between gap-3 rounded-xl bg-[#09090B] px-3 py-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar
                            name={viewer.name}
                            avatarUrl={viewer.avatar}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                              {viewer.name}
                            </p>
                            <p className="text-[11px] text-[#71717A]">
                              {formatTime(new Date(viewer.viewedAtMs).toISOString())}
                            </p>
                          </div>
                        </div>
                        {reaction && (
                          <span className="text-xl" title="Reaction">
                            {reaction}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Delete Confirmation Overlay */}
        {isOwner && confirmDelete && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/80 p-5">
            <div className="w-full max-w-xs rounded-2xl border border-[#27272A] bg-[#111114] p-5 text-center space-y-4">
              <p className="font-display text-sm font-bold text-[#FAFAFA]">
                Delete this status?
              </p>
              <p className="text-xs text-[#A1A1AA]">
                It will be removed immediately for all friends.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(false);
                    setPaused(false);
                  }}
                  className="min-h-[42px] flex-1 rounded-xl border border-[#27272A] text-xs font-semibold text-[#D4D4D8] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={Boolean(deletingId)}
                  onClick={() => void handleDeleteStatus()}
                  className="min-h-[42px] flex-1 rounded-xl bg-red-600 text-xs font-bold text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
                >
                  {deletingId ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
