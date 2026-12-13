import { useState, type ReactNode } from 'react';
import {
  Bookmark,
  Flag,
  Globe,
  Lock,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Play,
  Share2,
  ThumbsUp,
  Trash2,
  Users,
} from 'lucide-react';
import type { ProfilePost } from '../../types/cinema';
import { UserAvatar } from '../UserAvatar';

interface PostCardProps {
  post: ProfilePost;
  currentUid?: string;
  isOwnProfile: boolean;
  isAuthorActive: boolean;
  isSaved: boolean;
  extraCommentsCount?: number;
  onToggleLike: (post: ProfilePost) => void;
  onOpenComments: (post: ProfilePost) => void;
  onOpenShare: (post: ProfilePost) => void;
  onOpenPhoto: (url: string, title?: string) => void;
  onEditPost: (post: ProfilePost) => void;
  onDeletePost: (post: ProfilePost) => void;
  onToggleSavePost: (post: ProfilePost) => void;
  onReportPost: (post: ProfilePost) => void;
  onOpenAuthor: (uid: string) => void;
  onHashtagClick?: (tag: string) => void;
}

export function formatPostDateLabel(ms: number): string {
  const diffMin = Math.floor((Date.now() - ms) / 60_000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  return new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function renderCaptionWithHashtags(
  text: string,
  onHashtagClick?: (tag: string) => void
): ReactNode[] {
  const parts = text.split(/(#[a-zA-Z0-9_]+)/g);
  return parts.map((part, idx) => {
    if (/^#[a-zA-Z0-9_]+$/.test(part)) {
      return (
        <button
          key={`${part}_${idx}`}
          type="button"
          onClick={() => onHashtagClick?.(part)}
          className="font-semibold text-[#F5C563] hover:underline cursor-pointer"
        >
          {part}
        </button>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function PostCard({
  post,
  currentUid,
  isOwnProfile,
  isAuthorActive,
  isSaved,
  extraCommentsCount = 0,
  onToggleLike,
  onOpenComments,
  onOpenShare,
  onOpenPhoto,
  onEditPost,
  onDeletePost,
  onToggleSavePost,
  onReportPost,
  onOpenAuthor,
  onHashtagClick,
}: PostCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);

  const isLiked = Boolean(currentUid && post.likes.includes(currentUid));
  const likesCount = post.likes.length;
  const totalComments = post.commentsCount + extraCommentsCount;
  const isLongText = post.text.length > 165;
  const visibleText =
    isLongText && !expanded ? `${post.text.slice(0, 160).trimEnd()}` : post.text;

  const AudienceIcon =
    post.audience === 'only_me' ? Lock : post.audience === 'friends' ? Users : Globe;
  const canModify = Boolean(currentUid && post.authorId === currentUid && !post.isSample);

  return (
    <article className="rounded-2xl border border-white/[0.08] bg-[#0B0B10] text-[#FAFAFA] pt-3 pb-2">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 px-3.5 pb-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => onOpenAuthor(post.authorId)}
            className="relative shrink-0 cursor-pointer"
          >
            <UserAvatar name={post.authorName} avatarUrl={post.authorAvatar} size="md" />
            {isAuthorActive && (
              <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-[#0B0B10] bg-emerald-500" />
            )}
          </button>

          <div className="min-w-0">
            <p className="text-[14.5px] leading-snug text-[#FAFAFA]">
              <button
                type="button"
                onClick={() => onOpenAuthor(post.authorId)}
                className="font-bold hover:underline cursor-pointer"
              >
                {post.authorName}
              </button>
              {post.feeling && (
                <span className="font-normal text-[#A1A1AA]"> is feeling {post.feeling}</span>
              )}
              {post.taggedFriends && post.taggedFriends.length > 0 && (
                <span className="font-normal text-[#A1A1AA]">
                  {' '}
                  with{' '}
                  <strong className="font-semibold text-[#FAFAFA]">
                    {post.taggedFriends.join(', ')}
                  </strong>
                </span>
              )}
            </p>
            <div className="flex items-center gap-1.5 text-xs text-[#A1A1AA]">
              <span>{formatPostDateLabel(post.createdAtMs)}</span>
              <span aria-hidden="true">·</span>
              <AudienceIcon className="h-3.5 w-3.5" aria-label={post.audience} />
            </div>
          </div>
        </div>

        {/* More ⋯ Menu */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Post options"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-[#A1A1AA] hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>

          {menuOpen && (
            <div
              onMouseLeave={() => setMenuOpen(false)}
              className="absolute right-0 top-10 z-20 w-44 rounded-xl border border-white/[0.1] bg-[#13131C] py-1.5 shadow-2xl"
            >
              {(canModify || (isOwnProfile && post.isSample)) && (
                <>
                  {canModify && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onEditPost(post);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-[#FAFAFA] hover:bg-white/[0.08] cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5 text-[#E6A93C]" />
                      Edit post
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onDeletePost(post);
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete post
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onToggleSavePost(post);
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-[#FAFAFA] hover:bg-white/[0.08] cursor-pointer"
              >
                <Bookmark className={`h-3.5 w-3.5 ${isSaved ? 'fill-[#E6A93C] text-[#E6A93C]' : ''}`} />
                {isSaved ? 'Unsave post' : 'Save post'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onReportPost(post);
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-[#FAFAFA] hover:bg-white/[0.08] cursor-pointer"
              >
                <Flag className="h-3.5 w-3.5" />
                Report post
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Caption Text */}
      {post.text && (
        <div className="px-3.5 pb-2.5 text-[14.5px] leading-relaxed text-[#E4E4E7] whitespace-pre-wrap break-words">
          {renderCaptionWithHashtags(visibleText, onHashtagClick)}
          {isLongText && !expanded && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="ml-1 font-semibold text-[#F5C563] hover:underline cursor-pointer"
            >
              …see more
            </button>
          )}
        </div>
      )}

      {/* Media */}
      {post.mediaUrl && post.mediaType === 'image' && (
        <button
          type="button"
          onClick={() => onOpenPhoto(post.mediaUrl, post.authorName)}
          className="block w-full bg-black/5 overflow-hidden cursor-pointer"
        >
          <img
            src={post.mediaUrl}
            alt={`${post.authorName} post`}
            loading="lazy"
            className="w-full max-h-[440px] object-cover"
          />
        </button>
      )}

      {post.mediaUrl && post.mediaType === 'video' && (
        <div className="relative w-full bg-black">
          {videoPlaying ? (
            <video
              src={post.mediaUrl}
              controls
              autoPlay
              playsInline
              className="w-full max-h-[440px] object-contain"
            />
          ) : (
            <button
              type="button"
              onClick={() => setVideoPlaying(true)}
              aria-label="Play video"
              className="relative w-full aspect-video bg-black flex items-center justify-center cursor-pointer group"
            >
              <video
                src={post.mediaUrl}
                muted
                playsInline
                preload="metadata"
                className="h-full w-full object-cover opacity-85"
              />
              <span className="absolute flex h-14 w-14 items-center justify-center rounded-full bg-black/65 text-white border-2 border-white/80 shadow-xl group-hover:scale-105 transition-transform">
                <Play className="h-6 w-6 fill-white translate-x-0.5" />
              </span>
            </button>
          )}
        </div>
      )}

      {/* Shared Post Nested Card */}
      {post.sharedSnapshot && (
        <div className="mx-3.5 mb-2 overflow-hidden rounded-2xl border border-white/[0.1] bg-[#14141C]">
          <div className="flex items-center gap-2.5 px-3 py-2.5 bg-[#181822] border-b border-white/[0.06]">
            <UserAvatar
              name={post.sharedSnapshot.authorName}
              avatarUrl={post.sharedSnapshot.authorAvatar}
              size="sm"
            />
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#FAFAFA] truncate">
                {post.sharedSnapshot.authorName}
              </p>
              <p className="text-[11px] text-[#A1A1AA]">
                {formatPostDateLabel(post.sharedSnapshot.createdAtMs)}
              </p>
            </div>
          </div>
          {post.sharedSnapshot.text && (
            <p className="px-3 py-2 text-[13px] leading-snug text-[#E4E4E7]">
              {renderCaptionWithHashtags(post.sharedSnapshot.text, onHashtagClick)}
            </p>
          )}
          {post.sharedSnapshot.mediaUrl && post.sharedSnapshot.mediaType === 'image' && (
            <button
              type="button"
              onClick={() =>
                onOpenPhoto(post.sharedSnapshot!.mediaUrl!, post.sharedSnapshot!.authorName)
              }
              className="block w-full cursor-pointer"
            >
              <img
                src={post.sharedSnapshot.mediaUrl}
                alt="Shared media"
                loading="lazy"
                className="w-full max-h-64 object-cover"
              />
            </button>
          )}
        </div>
      )}

      {/* Reaction & Comment Count Bar */}
      {(likesCount > 0 || totalComments > 0) && (
        <div className="flex items-center justify-between px-3.5 py-2 text-xs text-[#A1A1AA]">
          <div>
            {likesCount > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="flex h-4.5 w-4.5 items-center justify-center rounded-full bg-[#E6A93C] text-[#050507]">
                  <ThumbsUp className="h-2.5 w-2.5 fill-[#050507]" />
                </span>
                <span>{likesCount}</span>
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onOpenComments(post)}
            className="hover:underline cursor-pointer"
          >
            {totalComments > 0
              ? `${totalComments} ${totalComments === 1 ? 'comment' : 'comments'}`
              : ''}
          </button>
        </div>
      )}

      {/* Action Bar: 3 Equal Action Buttons */}
      <div className="mx-3.5 border-t border-white/[0.08] pt-1.5 grid grid-cols-3 gap-1">
        <button
          type="button"
          onClick={() => onToggleLike(post)}
          className={`min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-bold active:scale-95 transition-all cursor-pointer ${
            isLiked
              ? 'text-[#F5C563] bg-[#E6A93C]/15'
              : 'text-[#A1A1AA] hover:bg-white/[0.06] hover:text-white'
          }`}
        >
          <ThumbsUp className={`h-4 w-4 ${isLiked ? 'fill-[#F5C563]' : ''}`} />
          <span>Like</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenComments(post)}
          className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-bold text-[#A1A1AA] hover:bg-white/[0.06] hover:text-white active:scale-95 transition-all cursor-pointer"
        >
          <MessageCircle className="h-4 w-4" />
          <span>Comment</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenShare(post)}
          className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-bold text-[#A1A1AA] hover:bg-white/[0.06] hover:text-white active:scale-95 transition-all cursor-pointer"
        >
          <Share2 className="h-4 w-4" />
          <span>Share</span>
        </button>
      </div>
    </article>
  );
}
