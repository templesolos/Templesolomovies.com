import { useEffect, useMemo, useState } from 'react';
import { CornerDownRight, Loader2, Send, Trash2, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  addPostComment,
  deletePostComment,
  subscribePostComments,
} from '../../services/profileService';
import type { ProfilePost, ProfilePostComment } from '../../types/cinema';
import { UserAvatar } from '../UserAvatar';

interface PostCommentsSheetProps {
  post: ProfilePost | null;
  localSampleComments: ProfilePostComment[];
  onAddSampleComment: (postId: string, comment: ProfilePostComment) => void;
  onClose: () => void;
  onRequireAuth: () => void;
  onOpenAuthor: (uid: string) => void;
  onNotify: (msg: string) => void;
}

function formatCommentAge(ms: number): string {
  const diffMin = Math.max(1, Math.floor((Date.now() - ms) / 60_000));
  if (diffMin < 60) return `${diffMin}m`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h`;
  return new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export function PostCommentsSheet({
  post,
  localSampleComments,
  onAddSampleComment,
  onClose,
  onRequireAuth,
  onOpenAuthor,
  onNotify,
}: PostCommentsSheetProps) {
  const { user, profile } = useAuth();
  const [firestoreComments, setFirestoreComments] = useState<ProfilePostComment[]>([]);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<ProfilePostComment | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!post || post.isSample) {
      setFirestoreComments([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsub = subscribePostComments(post.id, (items) => {
      setFirestoreComments(items);
      setLoading(false);
    });
    return () => unsub();
  }, [post]);

  useEffect(() => {
    if (!post) {
      setText('');
      setReplyTo(null);
    }
  }, [post]);

  const allComments = useMemo(() => {
    if (!post) return [];
    if (post.isSample) {
      return [...(post.sampleComments || []), ...localSampleComments];
    }
    return firestoreComments;
  }, [post, localSampleComments, firestoreComments]);

  const { topLevel, repliesByParent } = useMemo(() => {
    const top: ProfilePostComment[] = [];
    const map = new Map<string, ProfilePostComment[]>();
    for (const c of allComments) {
      if (c.parentCommentId) {
        const list = map.get(c.parentCommentId) || [];
        list.push(c);
        map.set(c.parentCommentId, list);
      } else {
        top.push(c);
      }
    }
    return { topLevel: top, repliesByParent: map };
  }, [allComments]);

  if (!post) return null;

  const handleSubmit = async () => {
    const clean = text.trim();
    if (!clean || sending) return;
    if (!user) {
      onRequireAuth();
      return;
    }
    setSending(true);
    try {
      const author = {
        uid: user.uid,
        name: profile?.displayName || user.displayName || 'Member',
        avatar: profile?.avatarUrl || user.photoURL || '',
      };
      if (post.isSample) {
        onAddSampleComment(post.id, {
          id: `sc_${Date.now()}`,
          postId: post.id,
          authorId: author.uid,
          authorName: author.name,
          authorAvatar: author.avatar,
          text: clean,
          parentCommentId: replyTo?.id,
          createdAtMs: Date.now(),
          isSample: true,
        });
      } else {
        await addPostComment({
          postId: post.id,
          author,
          text: clean,
          parentCommentId: replyTo?.id,
        });
      }
      setText('');
      setReplyTo(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not post comment.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Post comments"
      onClick={onClose}
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[440px] max-h-[82dvh] rounded-t-3xl sm:rounded-2xl bg-white text-[#050505] shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-black/10 shrink-0">
          <h2 className="font-display text-base font-extrabold">
            Comments ({allComments.length})
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comments"
            className="h-9 w-9 inline-flex items-center justify-center rounded-full bg-[#F0F2F5] hover:bg-[#E4E6EB] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loading ? (
            <div className="py-10 flex justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-[#1877F2]" />
            </div>
          ) : topLevel.length === 0 ? (
            <div className="py-10 text-center space-y-1">
              <p className="text-sm font-bold text-[#050505]">No comments yet</p>
              <p className="text-xs text-[#65676B]">Be the first to share your thoughts.</p>
            </div>
          ) : (
            topLevel.map((c) => {
              const replies = repliesByParent.get(c.id) || [];
              return (
                <div key={c.id} className="space-y-2">
                  <div className="flex items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (!c.isSample) onOpenAuthor(c.authorId);
                      }}
                      className="shrink-0 cursor-pointer"
                    >
                      <UserAvatar name={c.authorName} avatarUrl={c.authorAvatar} size="sm" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="inline-block max-w-full rounded-2xl bg-[#F0F2F5] px-3 py-2">
                        <p className="text-xs font-bold text-[#050505]">{c.authorName}</p>
                        <p className="text-[13px] leading-snug text-[#1C1E21] whitespace-pre-wrap break-words">
                          {c.text}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 px-2 pt-1 text-[11px] font-semibold text-[#65676B]">
                        <span>{formatCommentAge(c.createdAtMs)}</span>
                        <button
                          type="button"
                          onClick={() => setReplyTo(c)}
                          className="hover:underline text-[#050505] cursor-pointer"
                        >
                          Reply
                        </button>
                        {!c.isSample && user?.uid === c.authorId && (
                          <button
                            type="button"
                            onClick={() => void deletePostComment(post.id, c.id)}
                            className="inline-flex items-center gap-0.5 text-rose-600 hover:underline cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Nested Replies */}
                  {replies.length > 0 && (
                    <div className="pl-9 space-y-2">
                      {replies.map((r) => (
                        <div key={r.id} className="flex items-start gap-2">
                          <CornerDownRight className="h-3.5 w-3.5 text-[#8A8D91] mt-2 shrink-0" />
                          <UserAvatar name={r.authorName} avatarUrl={r.authorAvatar} size="xs" />
                          <div className="min-w-0 flex-1">
                            <div className="inline-block max-w-full rounded-2xl bg-[#F0F2F5] px-3 py-1.5">
                              <p className="text-[11.5px] font-bold text-[#050505]">
                                {r.authorName}
                              </p>
                              <p className="text-xs leading-snug text-[#1C1E21] whitespace-pre-wrap break-words">
                                {r.text}
                              </p>
                            </div>
                            <div className="flex items-center gap-3 px-2 pt-0.5 text-[10.5px] font-semibold text-[#65676B]">
                              <span>{formatCommentAge(r.createdAtMs)}</span>
                              {!r.isSample && user?.uid === r.authorId && (
                                <button
                                  type="button"
                                  onClick={() => void deletePostComment(post.id, r.id)}
                                  className="text-rose-600 hover:underline cursor-pointer"
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Bottom Composer */}
        <div className="border-t border-black/10 bg-white px-3 py-2.5 pb-[calc(0.65rem+env(safe-area-inset-bottom))] space-y-1.5">
          {replyTo && (
            <div className="flex items-center justify-between rounded-lg bg-[#E7F3FF] px-2.5 py-1 text-[11px] font-semibold text-[#1877F2]">
              <span>Replying to {replyTo.authorName}</span>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                className="font-bold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSubmit();
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              maxLength={600}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={replyTo ? `Reply to ${replyTo.authorName}...` : 'Write a comment...'}
              className="flex-1 min-h-[40px] rounded-full bg-[#F0F2F5] px-4 py-2 text-sm text-[#050505] placeholder:text-[#65676B] focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
            />
            <button
              type="submit"
              disabled={!text.trim() || sending}
              aria-label="Send comment"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full bg-[#1877F2] text-white disabled:opacity-40 cursor-pointer"
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
