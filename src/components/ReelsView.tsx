import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  Ban,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Copy,
  Eye,
  Film,
  Flag,
  Heart,
  Loader2,
  MessageCircle,
  MoreVertical,
  Pause,
  Play,
  Plus,
  Send,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  addReelComment,
  blockUser,
  deleteOwnReel,
  deleteReelComment,
  fetchLikedReelIds,
  fetchReelById,
  fetchReelsPage,
  fetchSavedReelIds,
  incrementReelShareCount,
  incrementReelViewCount,
  REELS_PAGE_SIZE,
  subscribeReelComments,
  toggleReelLike,
  toggleSaveReel,
} from '../services/socialService';
import type { Movie, ReelComment, ReelPost } from '../types/cinema';
import { buildPublicShareUrl } from '../utils/appUpdater';
import { formatTime } from '../utils/format';
import { ReelUploadModal } from './ReelUploadModal';
import { SafetyReportModal } from './SafetyReportModal';
import { UserAvatar } from './UserAvatar';

interface ReelsViewProps {
  movies: Movie[];
  blockedUids: Set<string>;
  focusReelId?: string | null;
  onClearFocusReel?: () => void;
  onOpenProfile: (uid: string) => void;
  onOpenMovieById: (movieId: string) => void;
  onShareReelToChat: (reel: ReelPost) => void;
  onRequireAuth: () => void;
  onNotify: (msg: string) => void;
}

export function ReelsView({
  movies,
  blockedUids,
  focusReelId = null,
  onClearFocusReel,
  onOpenProfile,
  onOpenMovieById,
  onShareReelToChat,
  onRequireAuth,
  onNotify,
}: ReelsViewProps) {
  const { user, profile, isAdmin } = useAuth();
  const [reels, setReels] = useState<ReelPost[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [activeIndex, setActiveIndex] = useState(0);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [muted, setMuted] = useState(true);
  const [pausedReelIds, setPausedReelIds] = useState<Set<string>>(() => new Set());
  const [likedReelIds, setLikedReelIds] = useState<Set<string>>(() => new Set());
  const [savedReelIds, setSavedReelIds] = useState<Set<string>>(() => new Set());

  const [uploadOpen, setUploadOpen] = useState(false);
  const [commentReel, setCommentReel] = useState<ReelPost | null>(null);
  const [comments, setComments] = useState<ReelComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);

  const [shareReel, setShareReel] = useState<ReelPost | null>(null);
  const [copiedReelId, setCopiedReelId] = useState<string | null>(null);
  const [menuOpenReelId, setMenuOpenReelId] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<ReelPost | null>(null);
  const [reportedReelIds, setReportedReelIds] = useState<Set<string>>(() => new Set());

  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const viewedSessionRef = useRef<Set<string>>(new Set());

  // Touch & wheel single-step gesture refs (prevents accidental multiple skips)
  const touchStartYRef = useRef(0);
  const touchStartXRef = useRef(0);
  const touchStartTimeRef = useRef(0);
  const gestureAxisRef = useRef<'x' | 'y' | null>(null);
  const dragOffsetRef = useRef(0);
  const wheelAccumRef = useRef(0);
  const wheelLockedUntilRef = useRef(0);
  const swipeLockUntilRef = useRef(0);

  const visibleReels = useMemo(
    () => reels.filter((r) => !blockedUids.has(r.authorUid)),
    [reels, blockedUids]
  );

  const safeActiveIndex =
    visibleReels.length === 0
      ? 0
      : Math.max(0, Math.min(activeIndex, visibleReels.length - 1));
  const activeReelId = visibleReels[safeActiveIndex]?.reelId ?? null;

  const isOverlayOpen = Boolean(
    commentReel || shareReel || uploadOpen || reportTarget || menuOpenReelId
  );

  // Keep activeIndex in bounds when reels are filtered or deleted
  useEffect(() => {
    if (visibleReels.length === 0) {
      if (activeIndex !== 0) setActiveIndex(0);
    } else if (activeIndex >= visibleReels.length) {
      setActiveIndex(visibleReels.length - 1);
    }
  }, [visibleReels.length, activeIndex]);

  const initialFocusReelIdRef = useRef<string | null>(focusReelId);
  const initialLoadDoneRef = useRef(false);

  // Load initial 10 reels once on mount (preserving any initial ?reel= deep link)
  useEffect(() => {
    let active = true;
    const requestedId = initialFocusReelIdRef.current;
    setLoadingInitial(true);
    void fetchReelsPage({ pageSize: REELS_PAGE_SIZE })
      .then(async (page) => {
        if (!active) return;
        let combined = page.reels;
        if (requestedId && !combined.some((r) => r.reelId === requestedId)) {
          const focused = await fetchReelById(requestedId).catch(() => null);
          if (focused && active) {
            combined = [focused, ...combined];
          }
        }
        setReels(combined);
        setLastDoc(page.lastDoc);
        setHasMore(page.hasMore);
        if (requestedId) {
          const idx = combined.findIndex((r) => r.reelId === requestedId);
          setActiveIndex(idx >= 0 ? idx : 0);
          onClearFocusReel?.();
        } else {
          setActiveIndex(0);
        }
        initialLoadDoneRef.current = true;
      })
      .catch(() => {
        if (active) setReels([]);
        initialLoadDoneRef.current = true;
      })
      .finally(() => {
        if (active) setLoadingInitial(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Snap to or fetch focused reel when focusReelId changes after initial mount
  useEffect(() => {
    if (!focusReelId || !initialLoadDoneRef.current) return;
    let active = true;
    const existingIdx = visibleReels.findIndex((r) => r.reelId === focusReelId);
    if (existingIdx >= 0) {
      setActiveIndex(existingIdx);
      setDragOffsetPx(0);
      onClearFocusReel?.();
      return;
    }

    void fetchReelById(focusReelId)
      .then((fetched) => {
        if (!active) return;
        if (fetched) {
          setReels((prev) => {
            const without = prev.filter((r) => r.reelId !== fetched.reelId);
            return [fetched, ...without];
          });
          setActiveIndex(0);
          setDragOffsetPx(0);
        } else {
          onNotify('This reel is no longer available.');
        }
        onClearFocusReel?.();
      })
      .catch(() => {
        if (active) onClearFocusReel?.();
      });

    return () => {
      active = false;
    };
  }, [focusReelId, visibleReels, onClearFocusReel]);

  // Keep active reel ID encoded in URL (?view=reels&reel=<id>) for direct linking
  useEffect(() => {
    if (typeof window === 'undefined' || !activeReelId) return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('reel') !== activeReelId) {
        url.searchParams.set('view', 'reels');
        url.searchParams.set('reel', activeReelId);
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // Ignore history API errors
    }
  }, [activeReelId]);

  // Load current user's likes & saved reels
  useEffect(() => {
    if (!user) {
      setLikedReelIds(new Set());
      setSavedReelIds(new Set());
      return;
    }
    let active = true;
    void Promise.all([
      fetchLikedReelIds(user.uid).catch(() => new Set<string>()),
      fetchSavedReelIds(user.uid).catch(() => new Set<string>()),
    ]).then(([likedSet, savedSet]) => {
      if (!active) return;
      setLikedReelIds(likedSet);
      setSavedReelIds(savedSet);
    });
    return () => {
      active = false;
    };
  }, [user]);

  const loadNextPage = useCallback(async () => {
    if (!hasMore || loadingMore || loadingInitial || !lastDoc) return;
    setLoadingMore(true);
    try {
      const page = await fetchReelsPage({ pageSize: REELS_PAGE_SIZE, cursor: lastDoc });
      setReels((prev) => {
        const existingIds = new Set(prev.map((r) => r.reelId));
        const fresh = page.reels.filter((r) => !existingIds.has(r.reelId));
        return [...prev, ...fresh];
      });
      setLastDoc(page.lastDoc);
      setHasMore(page.hasMore);
    } catch {
      // Ignore transient pagination error
    } finally {
      setLoadingMore(false);
    }
  }, [hasMore, loadingMore, loadingInitial, lastDoc]);

  // Strictly step 1 reel at a time (never skip multiple reels per gesture)
  const stepReel = useCallback(
    (delta: -1 | 1) => {
      if (visibleReels.length === 0) return;
      const now = performance.now();
      if (now < swipeLockUntilRef.current) return;

      const target = safeActiveIndex + delta;
      if (target < 0) return;

      if (target >= visibleReels.length) {
        if (hasMore && !loadingMore) {
          void loadNextPage();
        }
        return;
      }

      swipeLockUntilRef.current = now + 260;
      setMenuOpenReelId(null);
      setActiveIndex(target);
      setDragOffsetPx(0);
      dragOffsetRef.current = 0;
    },
    [visibleReels.length, safeActiveIndex, hasMore, loadingMore, loadNextPage]
  );

  // Touch gesture handlers with finger tracking + single-snap guard
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isOverlayOpen || e.touches.length !== 1 || visibleReels.length === 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[data-no-swipe="true"]')) return;

    const touch = e.touches[0];
    touchStartYRef.current = touch.clientY;
    touchStartXRef.current = touch.clientX;
    touchStartTimeRef.current = performance.now();
    gestureAxisRef.current = null;
    dragOffsetRef.current = 0;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isOverlayOpen || e.touches.length !== 1 || visibleReels.length === 0) return;
    if (gestureAxisRef.current === 'x') return;

    const touch = e.touches[0];
    const dy = touch.clientY - touchStartYRef.current;
    const dx = touch.clientX - touchStartXRef.current;

    if (!gestureAxisRef.current) {
      if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        gestureAxisRef.current = 'x';
        return;
      }
      gestureAxisRef.current = 'y';
      setIsDragging(true);
    }

    const viewportH = feedContainerRef.current?.clientHeight || 600;
    const atTopEdge = safeActiveIndex === 0 && dy > 0;
    const atBottomEdge = safeActiveIndex >= visibleReels.length - 1 && dy < 0;
    const damped = atTopEdge || atBottomEdge ? dy * 0.28 : dy;
    const clamped = Math.max(-viewportH * 0.88, Math.min(viewportH * 0.88, damped));

    dragOffsetRef.current = clamped;
    setDragOffsetPx(clamped);
  };

  const handleTouchEnd = () => {
    const wasVertical = gestureAxisRef.current === 'y';
    gestureAxisRef.current = null;

    if (!wasVertical) {
      setIsDragging(false);
      return;
    }

    const rawDelta = dragOffsetRef.current;
    const elapsedMs = Math.max(16, performance.now() - touchStartTimeRef.current);
    const velocityPxPerMs = Math.abs(rawDelta) / elapsedMs;
    const viewportH = feedContainerRef.current?.clientHeight || 600;

    // Trigger at most 1 reel change when dragged >= 16% height OR flicked quickly >= 24px
    const shouldAdvance =
      Math.abs(rawDelta) >= viewportH * 0.16 ||
      (velocityPxPerMs >= 0.35 && Math.abs(rawDelta) >= 24);

    setIsDragging(false);
    setDragOffsetPx(0);
    dragOffsetRef.current = 0;

    if (shouldAdvance) {
      stepReel(rawDelta < 0 ? 1 : -1);
    }
  };

  // Single-step mouse wheel / trackpad lock (blocks multi-reel inertia skips)
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (isOverlayOpen || visibleReels.length === 0) return;
    const now = performance.now();
    if (now < wheelLockedUntilRef.current) {
      wheelAccumRef.current = 0;
      return;
    }

    wheelAccumRef.current += e.deltaY;
    if (Math.abs(wheelAccumRef.current) >= 48) {
      const direction: -1 | 1 = wheelAccumRef.current > 0 ? 1 : -1;
      wheelAccumRef.current = 0;
      wheelLockedUntilRef.current = now + 520;
      stepReel(direction);
    }
  };

  // Keyboard vertical navigation (ArrowUp / ArrowDown / PageUp / PageDown)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isOverlayOpen || visibleReels.length === 0) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        stepReel(1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        stepReel(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOverlayOpen, visibleReels.length, stepReel]);

  // Sync HTML5 video play/pause (only active reel plays) + cursor pagination prefetch
  useEffect(() => {
    videoRefs.current.forEach((video, id) => {
      video.muted = muted;
      if (id === activeReelId && !pausedReelIds.has(id) && !commentReel && !uploadOpen) {
        void video.play().catch(() => {});
      } else {
        video.pause();
        if (id !== activeReelId && video.currentTime > 0) {
          video.currentTime = 0;
        }
      }
    });

    if (activeReelId && safeActiveIndex >= visibleReels.length - 3 && hasMore) {
      void loadNextPage();
    }
  }, [
    activeReelId,
    safeActiveIndex,
    muted,
    pausedReelIds,
    commentReel,
    uploadOpen,
    visibleReels.length,
    hasMore,
    loadNextPage,
  ]);

  // Count 1 view per session after watching visible reel for 1.5s
  useEffect(() => {
    if (!activeReelId || !user) return;
    if (viewedSessionRef.current.has(activeReelId)) return;
    const timer = window.setTimeout(() => {
      if (viewedSessionRef.current.has(activeReelId)) return;
      viewedSessionRef.current.add(activeReelId);
      setReels((prev) =>
        prev.map((r) =>
          r.reelId === activeReelId ? { ...r, viewsCount: r.viewsCount + 1 } : r
        )
      );
      void incrementReelViewCount(activeReelId);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [activeReelId, user]);

  // Subscribe to comments when drawer is open
  useEffect(() => {
    if (!commentReel) {
      setComments([]);
      return;
    }
    const unsub = subscribeReelComments(commentReel.reelId, setComments);
    return () => unsub();
  }, [commentReel]);

  const togglePlayPause = (reelId: string) => {
    const video = videoRefs.current.get(reelId);
    if (!video) return;
    setPausedReelIds((prev) => {
      const next = new Set(prev);
      if (video.paused) {
        next.delete(reelId);
        void video.play().catch(() => {});
      } else {
        next.add(reelId);
        video.pause();
      }
      return next;
    });
  };

  const handleLike = async (reel: ReelPost) => {
    if (!user || !profile) {
      onRequireAuth();
      return;
    }
    const wasLiked = likedReelIds.has(reel.reelId);
    setLikedReelIds((prev) => {
      const next = new Set(prev);
      if (wasLiked) next.delete(reel.reelId);
      else next.add(reel.reelId);
      return next;
    });
    setReels((prev) =>
      prev.map((r) =>
        r.reelId === reel.reelId
          ? { ...r, likesCount: Math.max(0, r.likesCount + (wasLiked ? -1 : 1)) }
          : r
      )
    );
    try {
      await toggleReelLike({
        reel,
        actorUid: user.uid,
        actorName: profile.displayName || user.displayName || 'Member',
        actorAvatarUrl: profile.avatarUrl || user.photoURL || '',
      });
    } catch (err) {
      setLikedReelIds((prev) => {
        const next = new Set(prev);
        if (wasLiked) next.add(reel.reelId);
        else next.delete(reel.reelId);
        return next;
      });
      setReels((prev) =>
        prev.map((r) =>
          r.reelId === reel.reelId ? { ...r, likesCount: reel.likesCount } : r
        )
      );
      onNotify(err instanceof Error ? err.message : 'Could not update like.');
    }
  };

  const handleToggleSave = async (reel: ReelPost) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    const wasSaved = savedReelIds.has(reel.reelId);
    setSavedReelIds((prev) => {
      const next = new Set(prev);
      if (wasSaved) next.delete(reel.reelId);
      else next.add(reel.reelId);
      return next;
    });
    try {
      const nowSaved = await toggleSaveReel({
        userId: user.uid,
        reel,
      });
      setSavedReelIds((prev) => {
        const next = new Set(prev);
        if (nowSaved) next.add(reel.reelId);
        else next.delete(reel.reelId);
        return next;
      });
      onNotify(nowSaved ? 'Saved to your profile!' : 'Removed from Saved Reels.');
    } catch (err) {
      setSavedReelIds((prev) => {
        const next = new Set(prev);
        if (wasSaved) next.add(reel.reelId);
        else next.delete(reel.reelId);
        return next;
      });
      onNotify(err instanceof Error ? err.message : 'Could not update saved reel.');
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) {
      onRequireAuth();
      return;
    }
    if (!commentReel || !commentText.trim() || sendingComment) return;
    setSendingComment(true);
    try {
      await addReelComment({
        reel: commentReel,
        actorUid: user.uid,
        actorName: profile.displayName || user.displayName || 'Member',
        actorAvatarUrl: profile.avatarUrl || user.photoURL || '',
        text: commentText,
      });
      setCommentText('');
      setReels((prev) =>
        prev.map((r) =>
          r.reelId === commentReel.reelId ? { ...r, commentsCount: r.commentsCount + 1 } : r
        )
      );
      setCommentReel((prev) =>
        prev ? { ...prev, commentsCount: prev.commentsCount + 1 } : null
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not post comment.');
    } finally {
      setSendingComment(false);
    }
  };

  const handleDeleteComment = async (comment: ReelComment) => {
    if (!commentReel || !user) return;
    try {
      await deleteReelComment(commentReel.reelId, comment.commentId);
      setReels((prev) =>
        prev.map((r) =>
          r.reelId === commentReel.reelId
            ? { ...r, commentsCount: Math.max(0, r.commentsCount - 1) }
            : r
        )
      );
    } catch {
      onNotify('Could not delete comment.');
    }
  };

  const getReelShareUrl = useCallback(
    (reel: ReelPost) => buildPublicShareUrl({ view: 'reels', reel: reel.reelId }, '/'),
    []
  );

  const handleCopyReelLink = async (reel: ReelPost) => {
    const shareUrl = getReelShareUrl(reel);
    let copied = false;

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = shareUrl;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        textarea.remove();
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedReelId(reel.reelId);
      window.setTimeout(() => setCopiedReelId(null), 2200);
      onNotify('Share link copied to clipboard!');
      if (user) {
        setReels((prev) =>
          prev.map((r) =>
            r.reelId === reel.reelId ? { ...r, sharesCount: r.sharesCount + 1 } : r
          )
        );
        void incrementReelShareCount(reel.reelId).catch(() => {});
      }
    } else {
      onNotify(`Share link: ${shareUrl}`);
    }
  };

  const handleNativeShareReel = async (reel: ReelPost) => {
    const shareUrl = getReelShareUrl(reel);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Reel by ${reel.authorName} — Temple Cinema`,
          text: reel.caption || `Watch ${reel.authorName}'s reel on Temple Cinema`,
          url: shareUrl,
        });
        if (user) {
          setReels((prev) =>
            prev.map((r) =>
              r.reelId === reel.reelId ? { ...r, sharesCount: r.sharesCount + 1 } : r
            )
          );
          void incrementReelShareCount(reel.reelId).catch(() => {});
        }
        setShareReel(null);
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    await handleCopyReelLink(reel);
    setShareReel(null);
  };

  const handleDeleteReel = async (reel: ReelPost) => {
    setMenuOpenReelId(null);
    try {
      await deleteOwnReel(reel);
      setReels((prev) => prev.filter((r) => r.reelId !== reel.reelId));
      onNotify('Reel deleted.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete reel.');
    }
  };

  const handleBlockAuthor = async (reel: ReelPost) => {
    setMenuOpenReelId(null);
    if (!user) {
      onRequireAuth();
      return;
    }
    try {
      await blockUser(user.uid, reel.authorUid);
      onNotify(`Blocked ${reel.authorName}.`);
    } catch {
      onNotify('Could not block user.');
    }
  };

  return (
    <section
      aria-label="Reels vertical feed"
      className="relative mx-auto max-w-xl h-[calc(100dvh-8.25rem)] lg:h-[calc(100dvh-5.25rem)] flex flex-col bg-[#09090B] lg:border-x lg:border-[#27272A]"
    >
      {/* Top Overlay Header */}
      <div className="absolute top-0 left-0 right-0 z-20 flex items-center justify-between px-4 py-3 bg-gradient-to-b from-black/80 via-black/40 to-transparent pointer-events-none">
        <div className="flex items-center gap-2 pointer-events-auto">
          <Clapperboard className="h-5 w-5 text-[#E5A93B]" />
          <h1 className="font-display text-base font-bold text-white drop-shadow">Reels</h1>
          {visibleReels.length > 0 && (
            <span className="rounded-full border border-white/15 bg-black/55 px-2 py-0.5 font-mono text-[10px] font-semibold text-white/85 backdrop-blur-sm">
              {safeActiveIndex + 1}/{visibleReels.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute reels' : 'Mute reels'}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full border border-white/20 bg-black/55 text-white hover:border-[#E5A93B] cursor-pointer backdrop-blur-sm"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4 text-[#E5A93B]" />}
          </button>

          <button
            type="button"
            onClick={() => {
              if (!user) {
                onRequireAuth();
                return;
              }
              setUploadOpen(true);
            }}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-full bg-[#E5A93B] px-3.5 py-1.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] shadow-lg cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Upload Reel</span>
          </button>
        </div>
      </div>

      {/* Feed Body */}
      {loadingInitial ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-xs text-[#A1A1AA]">
          <Loader2 className="h-7 w-7 animate-spin text-[#E5A93B]" />
          <span>Loading Reels...</span>
        </div>
      ) : visibleReels.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center space-y-4">
          <div className="h-16 w-16 rounded-2xl border border-[#27272A] bg-[#111114] flex items-center justify-center">
            <Clapperboard className="h-8 w-8 text-[#E5A93B]" />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-[#FAFAFA]">No Reels Yet</h2>
            <p className="text-xs text-[#A1A1AA] max-w-xs">
              Share your first 30-second cinema clip, reaction, or trailer edit (MP4, max 20 MB).
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!user) {
                onRequireAuth();
                return;
              }
              setUploadOpen(true);
            }}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#E5A93B] px-5 py-2.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Upload First Reel</span>
          </button>
        </div>
      ) : (
        <div
          ref={feedContainerRef}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onWheel={handleWheel}
          className="relative flex-1 overflow-hidden bg-black touch-none select-none overscroll-y-contain"
        >
          <div
            style={{
              transform: `translate3d(0, calc(-${safeActiveIndex * 100}% + ${dragOffsetPx}px), 0)`,
              transition: isDragging
                ? 'none'
                : 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className="h-full w-full will-change-transform"
          >
            {visibleReels.map((reel, idx) => {
              const isLiked = likedReelIds.has(reel.reelId);
              const isSaved = savedReelIds.has(reel.reelId);
              const isPaused = pausedReelIds.has(reel.reelId);
              const canDelete = Boolean(user && (user.uid === reel.authorUid || isAdmin));
              const isNearActive = Math.abs(idx - safeActiveIndex) <= 2;

              return (
                <article
                  key={reel.reelId}
                  data-reel-id={reel.reelId}
                  className="relative h-full w-full flex items-center justify-center bg-black overflow-hidden"
                >
                  {isNearActive ? (
                    <video
                      ref={(el) => {
                        if (el) videoRefs.current.set(reel.reelId, el);
                        else videoRefs.current.delete(reel.reelId);
                      }}
                      src={reel.videoUrl}
                      playsInline
                      loop
                      muted={muted}
                      preload={Math.abs(idx - safeActiveIndex) <= 1 ? 'auto' : 'metadata'}
                      onClick={() => togglePlayPause(reel.reelId)}
                      className="h-full w-full object-contain cursor-pointer"
                    />
                  ) : (
                    <div className="h-full w-full bg-black" />
                  )}

                {isPaused && (
                  <button
                    type="button"
                    onClick={() => togglePlayPause(reel.reelId)}
                    aria-label="Resume video"
                    className="absolute inset-0 m-auto h-14 w-14 rounded-full bg-black/55 border border-white/20 flex items-center justify-center text-white cursor-pointer"
                  >
                    <Play className="h-6 w-6 fill-current ml-0.5" />
                  </button>
                )}

                {/* Bottom Gradient */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-52 bg-gradient-to-t from-black/90 via-black/45 to-transparent" />

                {/* Bottom-Left Metadata */}
                <div className="absolute left-3.5 right-16 bottom-4 z-10 space-y-2.5">
                  <button
                    type="button"
                    onClick={() => onOpenProfile(reel.authorUid)}
                    className="inline-flex items-center gap-2.5 text-left group cursor-pointer"
                  >
                    <UserAvatar
                      name={reel.authorName}
                      avatarUrl={reel.authorAvatarUrl}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white group-hover:text-[#E5A93B] truncate">
                        {reel.authorName}
                      </p>
                      {reel.authorUsername && (
                        <p className="font-mono text-[10px] text-white/75 truncate">
                          @{reel.authorUsername}
                        </p>
                      )}
                    </div>
                  </button>

                  {reel.caption && (
                    <p className="text-xs text-white/95 leading-relaxed line-clamp-3 break-words">
                      {reel.caption}
                    </p>
                  )}

                  {reel.movieId && reel.movieTitle && (
                    <button
                      type="button"
                      onClick={() => onOpenMovieById(reel.movieId!)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5A93B]/50 bg-black/65 px-2.5 py-1 text-[11px] font-medium text-[#E5A93B] hover:bg-[#E5A93B]/20 backdrop-blur-sm cursor-pointer max-w-full"
                    >
                      <Film className="h-3 w-3 shrink-0" />
                      <span className="truncate">{reel.movieTitle}</span>
                    </button>
                  )}
                </div>

                {/* Right Vertical Action Rail */}
                <div
                  data-no-swipe="true"
                  className="absolute right-2.5 bottom-4 z-10 flex flex-col items-center gap-2 sm:gap-2.5"
                >
                  <button
                    type="button"
                    onClick={() => togglePlayPause(reel.reelId)}
                    aria-label={isPaused ? 'Play' : 'Pause'}
                    className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
                  >
                    <span className="h-10 w-10 rounded-full bg-black/50 border border-white/15 flex items-center justify-center">
                      {isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleLike(reel)}
                    aria-label="Like reel"
                    className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
                  >
                    <span
                      className={`h-10 w-10 rounded-full border flex items-center justify-center transition-colors ${
                        isLiked
                          ? 'bg-rose-500/20 border-rose-500 text-rose-400'
                          : 'bg-black/50 border-white/15 text-white hover:border-[#E5A93B]'
                      }`}
                    >
                      <Heart className={`h-5 w-5 ${isLiked ? 'fill-current' : ''}`} />
                    </span>
                    <span className="font-mono text-[10px] font-semibold tabular-nums">
                      {reel.likesCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setCommentReel(reel)}
                    aria-label="Comments"
                    className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
                  >
                    <span className="h-10 w-10 rounded-full bg-black/50 border border-white/15 flex items-center justify-center hover:border-[#E5A93B]">
                      <MessageCircle className="h-5 w-5" />
                    </span>
                    <span className="font-mono text-[10px] font-semibold tabular-nums">
                      {reel.commentsCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleToggleSave(reel)}
                    aria-label={isSaved ? 'Unsave reel' : 'Save reel'}
                    title={isSaved ? 'Remove from Saved Reels' : 'Save reel to profile'}
                    className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
                  >
                    <span
                      className={`h-10 w-10 rounded-full border flex items-center justify-center transition-colors ${
                        isSaved
                          ? 'bg-[#E5A93B]/20 border-[#E5A93B] text-[#E5A93B]'
                          : 'bg-black/50 border-white/15 text-white hover:border-[#E5A93B]'
                      }`}
                    >
                      <Bookmark className={`h-5 w-5 ${isSaved ? 'fill-current' : ''}`} />
                    </span>
                    <span className="font-mono text-[9px] font-medium">
                      {isSaved ? 'Saved' : 'Save'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShareReel(reel)}
                    aria-label="Share reel"
                    className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
                  >
                    <span className="h-10 w-10 rounded-full bg-black/50 border border-white/15 flex items-center justify-center hover:border-[#E5A93B]">
                      <Share2 className="h-5 w-5" />
                    </span>
                    <span className="font-mono text-[10px] font-semibold tabular-nums">
                      {reel.sharesCount}
                    </span>
                  </button>

                  <div className="flex flex-col items-center gap-0.5 text-white/85">
                    <span className="h-9 w-9 rounded-full bg-black/45 border border-white/10 flex items-center justify-center">
                      <Eye className="h-4 w-4" />
                    </span>
                    <span className="font-mono text-[10px] tabular-nums">{reel.viewsCount}</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (!user) {
                        onRequireAuth();
                        return;
                      }
                      if (reportedReelIds.has(reel.reelId)) {
                        onNotify('This reel has already been flagged for moderator review.');
                        return;
                      }
                      setReportTarget(reel);
                    }}
                    aria-label="Report reel"
                    title="Report inappropriate content"
                    className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
                  >
                    <span
                      className={`h-9 w-9 rounded-full border flex items-center justify-center transition-colors ${
                        reportedReelIds.has(reel.reelId)
                          ? 'bg-amber-500/25 border-amber-400 text-amber-300'
                          : 'bg-black/50 border-white/15 text-white hover:border-amber-400 hover:text-amber-300'
                      }`}
                    >
                      <Flag className="h-4 w-4" />
                    </span>
                    <span className="font-mono text-[9px] font-medium">
                      {reportedReelIds.has(reel.reelId) ? 'Reported' : 'Report'}
                    </span>
                  </button>

                  <div className="relative">
                    <button
                      type="button"
                      onClick={() =>
                        setMenuOpenReelId((prev) =>
                          prev === reel.reelId ? null : reel.reelId
                        )
                      }
                      aria-label="More reel options"
                      className="h-9 w-9 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white hover:border-[#E5A93B] cursor-pointer"
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>

                    {menuOpenReelId === reel.reelId && (
                      <div className="absolute right-11 bottom-0 w-44 rounded-xl border border-[#27272A] bg-[#111114] p-1.5 shadow-2xl z-30">
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteReel(reel)}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-red-400 hover:bg-[#18181B] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete Reel</span>
                          </button>
                        )}
                        {(!user || user.uid !== reel.authorUid) && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setMenuOpenReelId(null);
                                if (!user) {
                                  onRequireAuth();
                                  return;
                                }
                                setReportTarget(reel);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-amber-300 hover:bg-[#18181B] cursor-pointer"
                            >
                              <AlertTriangle className="h-3.5 w-3.5" />
                              <span>Report Reel</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleBlockAuthor(reel)}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-red-300 hover:bg-[#18181B] cursor-pointer"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              <span>Block @{reel.authorUsername || reel.authorName}</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
          </div>

          {/* Desktop Single-Step Controls */}
          {visibleReels.length > 1 && (
            <div className="hidden sm:flex flex-col gap-1.5 absolute right-3 top-16 z-20">
              <button
                type="button"
                disabled={safeActiveIndex === 0}
                onClick={() => stepReel(-1)}
                aria-label="Previous reel"
                className="h-9 w-9 rounded-full border border-white/15 bg-black/55 text-white flex items-center justify-center hover:border-[#E5A93B] disabled:opacity-25 cursor-pointer backdrop-blur-sm"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={safeActiveIndex >= visibleReels.length - 1 && !hasMore}
                onClick={() => stepReel(1)}
                aria-label="Next reel"
                className="h-9 w-9 rounded-full border border-white/15 bg-black/55 text-white flex items-center justify-center hover:border-[#E5A93B] disabled:opacity-25 cursor-pointer backdrop-blur-sm"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Subtle Pagination Loading Pill */}
          {loadingMore && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-2 rounded-full border border-[#27272A] bg-black/80 px-3 py-1.5 text-[11px] text-[#FAFAFA] backdrop-blur-sm">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5A93B]" />
              <span>Loading more reels...</span>
            </div>
          )}
        </div>
      )}

      {/* Comments Slide-Up Drawer */}
      {commentReel && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reel Comments"
          className="absolute inset-0 z-30 flex flex-col justify-end bg-black/70 backdrop-blur-[2px]"
        >
          <div className="max-h-[75%] flex flex-col rounded-t-2xl border-t border-[#27272A] bg-[#111114]">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#27272A]">
              <span className="font-display text-sm font-bold text-[#FAFAFA]">
                Comments ({commentReel.commentsCount})
              </span>
              <button
                type="button"
                onClick={() => setCommentReel(null)}
                aria-label="Close comments"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {comments.filter((c) => !blockedUids.has(c.authorUid)).length === 0 ? (
                <p className="py-8 text-center text-xs text-[#71717A]">
                  No comments yet. Start the conversation!
                </p>
              ) : (
                comments
                  .filter((c) => !blockedUids.has(c.authorUid))
                  .map((c) => {
                    const canDeleteComment = Boolean(
                      user &&
                        (user.uid === c.authorUid ||
                          user.uid === commentReel.authorUid ||
                          isAdmin)
                    );
                    return (
                      <div key={c.commentId} className="flex items-start gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setCommentReel(null);
                            onOpenProfile(c.authorUid);
                          }}
                          className="cursor-pointer shrink-0"
                        >
                          <UserAvatar
                            name={c.authorName}
                            avatarUrl={c.authorAvatarUrl}
                            size="sm"
                          />
                        </button>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setCommentReel(null);
                                onOpenProfile(c.authorUid);
                              }}
                              className="text-xs font-bold text-[#FAFAFA] hover:text-[#E5A93B] truncate cursor-pointer"
                            >
                              {c.authorName}
                            </button>
                            <span className="text-[10px] text-[#71717A]">
                              {formatTime(new Date(c.createdAtMs).toISOString())}
                            </span>
                          </div>
                          <p className="text-xs text-[#D4D4D8] mt-0.5 break-words">{c.text}</p>
                        </div>
                        {canDeleteComment && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteComment(c)}
                            aria-label="Delete comment"
                            className="p-1.5 text-[#71717A] hover:text-red-400 cursor-pointer shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })
              )}
            </div>

            <form
              onSubmit={handleSubmitComment}
              className="flex items-center gap-2 border-t border-[#27272A] p-3 bg-[#09090B]"
            >
              <input
                type="text"
                maxLength={400}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder={user ? 'Add a comment...' : 'Log in to comment...'}
                className="flex-1 rounded-xl border border-[#27272A] bg-[#111114] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
              />
              <button
                type="submit"
                disabled={sendingComment || !commentText.trim()}
                className="min-h-[40px] inline-flex items-center justify-center rounded-xl bg-[#E5A93B] px-3.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-40 cursor-pointer"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Share Sheet */}
      {shareReel && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Share reel"
          onClick={() => setShareReel(null)}
          className="absolute inset-0 z-30 flex items-end justify-center bg-black/70 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-2xl border-t border-[#27272A] bg-[#111114] p-4 space-y-2.5"
          >
            <div className="flex items-center justify-between pb-1">
              <span className="font-display text-sm font-bold text-[#FAFAFA]">Share Reel</span>
              <button
                type="button"
                onClick={() => setShareReel(null)}
                aria-label="Close share sheet"
                className="p-1.5 text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2 text-[11px] font-mono text-[#A1A1AA] truncate select-all">
              {getReelShareUrl(shareReel)}
            </div>
            <button
              type="button"
              onClick={() => void handleCopyReelLink(shareReel)}
              className="flex w-full min-h-[44px] items-center gap-3 rounded-xl border border-[#27272A] bg-[#09090B] px-4 py-2.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
            >
              {copiedReelId === shareReel.reelId ? (
                <Check className="h-4 w-4 text-emerald-400" />
              ) : (
                <Copy className="h-4 w-4 text-[#E5A93B]" />
              )}
              <span>
                {copiedReelId === shareReel.reelId ? 'Share Link Copied!' : 'Copy Share Link'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handleNativeShareReel(shareReel)}
              className="flex w-full min-h-[44px] items-center gap-3 rounded-xl border border-[#27272A] bg-[#09090B] px-4 py-2.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
            >
              <Share2 className="h-4 w-4 text-[#E5A93B]" />
              <span>Share via Device Sheet</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = shareReel;
                setShareReel(null);
                if (!user) {
                  onRequireAuth();
                  return;
                }
                if (user) {
                  setReels((prev) =>
                    prev.map((r) =>
                      r.reelId === target.reelId ? { ...r, sharesCount: r.sharesCount + 1 } : r
                    )
                  );
                  void incrementReelShareCount(target.reelId).catch(() => {});
                }
                onShareReelToChat(target);
              }}
              className="flex w-full min-h-[44px] items-center gap-3 rounded-xl bg-[#E5A93B] px-4 py-2.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
            >
              <Send className="h-4 w-4" />
              <span>Send in 1:1 Private Chat</span>
            </button>
          </div>
        </div>
      )}

      <ReelUploadModal
        isOpen={uploadOpen}
        movies={movies}
        onClose={() => setUploadOpen(false)}
        onUploaded={(newReel) => {
          setReels((prev) => [newReel, ...prev]);
          setActiveIndex(0);
          setDragOffsetPx(0);
        }}
        onNotify={onNotify}
      />

      {user && reportTarget && (
        <SafetyReportModal
          isOpen={Boolean(reportTarget)}
          reporterUid={user.uid}
          targetType="reel"
          targetId={reportTarget.reelId}
          targetAuthorUid={reportTarget.authorUid}
          targetLabel="Reel"
          onClose={() => setReportTarget(null)}
          onSubmitted={(msg) => {
            const flaggedId = reportTarget.reelId;
            setReportedReelIds((prev) => new Set(prev).add(flaggedId));
            onNotify(msg);
          }}
        />
      )}
    </section>
  );
}
