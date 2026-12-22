import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Ban,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Copy,
  Film,
  Flag,
  Heart,
  Loader2,
  Megaphone,
  MessageCircle,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Share2,
  Sparkles,
  ThumbsUp,
  Trash2,
  User as UserIcon,
  Volume2,
  VolumeX,
  X,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  addReelComment,
  blockUser,
  deleteOwnReel,
  deleteReelComment,
  fetchFollowingUids,
  fetchLikedReelIds,
  fetchReelById,
  fetchSavedReelIds,
  incrementReelShareCount,
  incrementReelViewCount,
  subscribeReelComments,
  subscribeReelsFeed,
  toggleFollowUser,
  toggleReelLike,
  toggleSaveReel,
} from '../services/socialService';
import type { Movie, ReelComment, ReelPost } from '../types/cinema';
import { buildPublicShareUrl } from '../utils/appUpdater';
import { formatTime } from '../utils/format';
import { useLowDataMode } from '../utils/lowDataMode';
import {
  cleanReelCaption,
  describeVideoPlaybackError,
  getReelPosterUrl,
  getReelVideoFallbackUrl,
  getReelVideoUrlForQuality,
  resolveEffectiveReelQuality,
  type ReelVideoQuality,
} from '../utils/reelMedia';
import { ReelUploadModal } from './ReelUploadModal';
import { SafetyReportModal } from './SafetyReportModal';
import { MentionInput } from './social/MentionInput';
import { MentionText } from './social/MentionText';
import { UserAvatar } from './UserAvatar';

interface ReelsViewProps {
  movies: Movie[];
  blockedUids: Set<string>;
  focusReelId?: string | null;
  onClearFocusReel?: () => void;
  onBack: () => void;
  onOpenSearch: () => void;
  onOpenMyProfile: () => void;
  onOpenProfile: (uid: string) => void;
  onOpenMovieById: (movieId: string) => void;
  onShareReelToChat: (reel: ReelPost) => void;
  onRequireAuth: () => void;
  onNotify: (msg: string) => void;
}

interface HeartBurst {
  id: number;
  xPct: number;
  yPct: number;
}

export function formatCompactCount(count: number): string {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n < 1000) return String(n);
  if (n < 1_000_000) {
    return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

export function ReelsView({
  movies,
  blockedUids,
  focusReelId = null,
  onClearFocusReel,
  onBack,
  onOpenSearch,
  onOpenMyProfile,
  onOpenProfile,
  onOpenMovieById,
  onShareReelToChat,
  onRequireAuth,
  onNotify,
}: ReelsViewProps) {
  const { user, profile, isAdmin, authReady } = useAuth();
  const { isLowDataActive } = useLowDataMode();
  const [reels, setReels] = useState<ReelPost[]>([]);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [feedRetryTick, setFeedRetryTick] = useState(0);

  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [reelQuality, setReelQuality] = useState<ReelVideoQuality>('360p');
  const [pausedReelIds, setPausedReelIds] = useState<Set<string>>(() => new Set());
  const [readyVideoIds, setReadyVideoIds] = useState<Set<string>>(() => new Set());
  const [slowBufferingIds, setSlowBufferingIds] = useState<Set<string>>(() => new Set());
  const [failedVideoIds, setFailedVideoIds] = useState<Set<string>>(() => new Set());
  const [failedVideoErrorMap, setFailedVideoErrorMap] = useState<Record<string, string>>({});
  const [fallbackSrcMap, setFallbackSrcMap] = useState<Record<string, string>>({});
  const [retryVersionMap, setRetryVersionMap] = useState<Record<string, number>>({});

  const [likedReelIds, setLikedReelIds] = useState<Set<string>>(() => new Set());
  const [savedReelIds, setSavedReelIds] = useState<Set<string>>(() => new Set());
  const [followedUids, setFollowedUids] = useState<Set<string>>(() => new Set());
  const [expandedCaptions, setExpandedCaptions] = useState<Set<string>>(() => new Set());
  const [heartBursts, setHeartBursts] = useState<Record<string, HeartBurst[]>>({});
  const [playFeedbackId, setPlayFeedbackId] = useState<string | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [commentReel, setCommentReel] = useState<ReelPost | null>(null);
  const [comments, setComments] = useState<ReelComment[]>([]);
  const [optimisticComments, setOptimisticComments] = useState<ReelComment[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const [commentsRetryTick, setCommentsRetryTick] = useState(0);
  const [replyToComment, setReplyToComment] = useState<ReelComment | null>(null);

  const [promoLikeDeltas, setPromoLikeDeltas] = useState<Record<string, number>>({});
  const [promoShareDeltas, setPromoShareDeltas] = useState<Record<string, number>>({});
  const [commentText, setCommentText] = useState('');
  const [bottomCommentText, setBottomCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);

  const [shareReel, setShareReel] = useState<ReelPost | null>(null);
  const [copiedReelId, setCopiedReelId] = useState<string | null>(null);
  const [menuOpenReelId, setMenuOpenReelId] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<ReelPost | null>(null);
  const [reportedReelIds, setReportedReelIds] = useState<Set<string>>(() => new Set());

  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const articleRefs = useRef<Map<string, HTMLElement>>(new Map());
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const viewedSessionRef = useRef<Set<string>>(new Set());
  const lastTapRef = useRef<{ reelId: string; time: number; xPct: number; yPct: number } | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const bufferingTimersRef = useRef<Map<string, number>>(new Map());

  // Show only real creator-uploaded reels (never mix catalog movies into Reels)
  const visibleReels = useMemo(() => {
    return reels
      .filter((r) => !r.isCatalogReel && !blockedUids.has(r.authorUid))
      .map((r) => ({
        ...r,
        isVerified: r.isVerified ?? true,
      }));
  }, [reels, blockedUids]);

  const safeActiveIndex =
    visibleReels.length === 0
      ? 0
      : Math.max(0, Math.min(activeIndex, visibleReels.length - 1));
  const activeReel = visibleReels[safeActiveIndex] ?? null;
  const activeReelId = activeReel?.reelId ?? null;

  const isOverlayOpen = Boolean(
    commentReel || shareReel || uploadOpen || reportTarget || menuOpenReelId
  );

  // Clean up tap & buffering timers
  useEffect(() => {
    const timersMap = bufferingTimersRef.current;
    return () => {
      if (singleTapTimerRef.current !== null) window.clearTimeout(singleTapTimerRef.current);
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
      timersMap.forEach((t) => window.clearTimeout(t));
      timersMap.clear();
    };
  }, []);

  // Keep activeIndex in bounds when reels change
  useEffect(() => {
    if (visibleReels.length === 0) {
      if (activeIndex !== 0) setActiveIndex(0);
    } else if (activeIndex >= visibleReels.length) {
      setActiveIndex(visibleReels.length - 1);
    }
  }, [visibleReels.length, activeIndex]);

  const initialFocusReelIdRef = useRef<string | null>(focusReelId);
  const initialLoadDoneRef = useRef(false);

  // Subscribe to real-time Firestore reels feed (limit 20, ordered by createdAt desc)
  useEffect(() => {
    let active = true;
    const requestedId = initialFocusReelIdRef.current;
    setLoadingInitial(true);
    setFeedError(null);

    const unsubscribe = subscribeReelsFeed(
      (snapshotReels) => {
        if (!active) return;
        setFeedError(null);
        setLoadingInitial(false);
        initialLoadDoneRef.current = true;

        if (
          requestedId &&
          !requestedId.startsWith('promo_') &&
          !snapshotReels.some((r) => r.reelId === requestedId)
        ) {
          void fetchReelById(requestedId)
            .then((focused) => {
              if (!active) return;
              if (focused) {
                setReels([focused, ...snapshotReels]);
              } else {
                setReels(snapshotReels);
              }
            })
            .catch((err) => {
              const code = (err as { code?: string })?.code || 'unknown';
              const message = err instanceof Error ? err.message : String(err);
              console.error(code, message);
              if (active) {
                setReels(snapshotReels);
                setFeedError(code !== 'unknown' ? `[${code}] ${message}` : message);
              }
            });
          return;
        }

        setReels(snapshotReels);
      },
      (err) => {
        if (!active) return;
        console.error(err.code, err.message);
        const isBrowserOffline =
          typeof navigator !== 'undefined' && navigator.onLine === false;
        setFeedError(
          isBrowserOffline
            ? 'No internet connection. Reels will reload automatically when you reconnect.'
            : err.code !== 'unknown'
              ? `[${err.code}] ${err.message}`
              : err.message
        );
        setLoadingInitial(false);
        initialLoadDoneRef.current = true;
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [feedRetryTick]);

  // Automatically retry feed load when the device regains network connectivity
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      if (feedError) {
        setFeedRetryTick((n) => n + 1);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [feedError]);

  // Snap to focused reel when focusReelId changes after mount
  const scrollToReelIndex = useCallback((idx: number, smooth = true) => {
    const container = feedContainerRef.current;
    if (!container) return;
    const targetReel = visibleReels[idx];
    const targetEl = targetReel ? articleRefs.current.get(targetReel.reelId) : null;
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
    } else {
      container.scrollTo({
        top: idx * container.clientHeight,
        behavior: smooth ? 'smooth' : 'auto',
      });
    }
  }, [visibleReels]);

  useEffect(() => {
    if (!focusReelId || !initialLoadDoneRef.current) return;
    let active = true;
    const existingIdx = visibleReels.findIndex((r) => r.reelId === focusReelId);
    if (existingIdx >= 0) {
      setActiveIndex(existingIdx);
      window.requestAnimationFrame(() => {
        scrollToReelIndex(existingIdx, false);
      });
      onClearFocusReel?.();
      return;
    }

    if (focusReelId.startsWith('promo_')) {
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
          window.requestAnimationFrame(() => {
            scrollToReelIndex(0, false);
          });
        } else {
          onNotify('This reel is no longer available.');
        }
        onClearFocusReel?.();
      })
      .catch((err) => {
        const code = (err as { code?: string })?.code || 'unknown';
        const message = err instanceof Error ? err.message : String(err);
        console.error(code, message);
        if (active) {
          setFeedError(code !== 'unknown' ? `[${code}] ${message}` : message);
          onClearFocusReel?.();
        }
      });

    return () => {
      active = false;
    };
  }, [focusReelId, visibleReels, onClearFocusReel, scrollToReelIndex, onNotify]);

  // Keep active reel ID synced in URL
  useEffect(() => {
    if (typeof window === 'undefined' || !activeReelId || focusReelId) return;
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
  }, [activeReelId, focusReelId]);

  // Load current user's likes, saved reels, and followed creators
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setLikedReelIds(new Set());
      setSavedReelIds(new Set());
      setFollowedUids(new Set());
      return;
    }
    let active = true;
    void Promise.all([
      fetchLikedReelIds(user.uid).catch(() => new Set<string>()),
      fetchSavedReelIds(user.uid).catch(() => new Set<string>()),
      fetchFollowingUids(user.uid).catch(() => new Set<string>()),
    ]).then(([likedSet, savedSet, followingSet]) => {
      if (!active) return;
      setLikedReelIds(likedSet);
      setSavedReelIds(savedSet);
      setFollowedUids(followingSet);
    });
    return () => {
      active = false;
    };
  }, [authReady, user]);



  // IntersectionObserver: autoplay the visible reel & pause all others
  useEffect(() => {
    const root = feedContainerRef.current;
    if (!root || visibleReels.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const idxStr = (entry.target as HTMLElement).dataset.reelIndex;
            const parsedIdx = idxStr !== undefined ? Number(idxStr) : -1;
            if (Number.isInteger(parsedIdx) && parsedIdx >= 0) {
              setActiveIndex(parsedIdx);
              setMenuOpenReelId(null);
            }
          }
        }
      },
      {
        root,
        threshold: [0.6, 0.85],
      }
    );

    articleRefs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [visibleReels]);

  // Keyboard navigation (ArrowUp/ArrowDown/Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isOverlayOpen) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        const nextIdx = Math.min(visibleReels.length - 1, safeActiveIndex + 1);
        scrollToReelIndex(nextIdx, true);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        const prevIdx = Math.max(0, safeActiveIndex - 1);
        scrollToReelIndex(prevIdx, true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOverlayOpen, visibleReels.length, safeActiveIndex, scrollToReelIndex]);

  // Sync HTML5 video play/pause based on activeReelId & prefetch next page
  useEffect(() => {
    videoRefs.current.forEach((video, id) => {
      video.muted = muted;
      const shouldPlay =
        id === activeReelId &&
        !pausedReelIds.has(id) &&
        !commentReel &&
        !uploadOpen &&
        !shareReel &&
        !reportTarget;

      if (shouldPlay) {
        void video.play().catch(() => {});
      } else {
        video.pause();
        if (id !== activeReelId && video.currentTime > 0) {
          video.currentTime = 0;
        }
      }
    });
  }, [
    activeReelId,
    muted,
    pausedReelIds,
    commentReel,
    uploadOpen,
    shareReel,
    reportTarget,
  ]);

  // Pause active reel video whenever voice notes or audio/video calls take audio focus
  useEffect(() => {
    const onPauseAll = () => {
      videoRefs.current.forEach((v) => v.pause());
      if (activeReelId) {
        setPausedReelIds((prev) => {
          if (prev.has(activeReelId)) return prev;
          const next = new Set(prev);
          next.add(activeReelId);
          return next;
        });
      }
    };
    window.addEventListener('temple:pause-all-media', onPauseAll);
    return () => window.removeEventListener('temple:pause-all-media', onPauseAll);
  }, [activeReelId]);

  // Count 1 view per session after watching 1.5s
  useEffect(() => {
    if (!activeReelId || !activeReel || activeReel.isCatalogReel || !user) return;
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
  }, [activeReelId, activeReel, user]);

  // Preload next reel's poster image (always) and show >1s spinner only on slow buffering
  useEffect(() => {
    const nextReel = visibleReels[safeActiveIndex + 1];
    if (nextReel) {
      const nextPoster = getReelPosterUrl(nextReel);
      if (nextPoster && typeof Image !== 'undefined') {
        const img = new Image();
        img.src = nextPoster;
      }
    }
  }, [visibleReels, safeActiveIndex]);

  const markVideoBufferingStart = useCallback((reelId: string) => {
    if (bufferingTimersRef.current.has(reelId)) return;
    const timer = window.setTimeout(() => {
      bufferingTimersRef.current.delete(reelId);
      setSlowBufferingIds((prev) => {
        if (prev.has(reelId)) return prev;
        const next = new Set(prev);
        next.add(reelId);
        return next;
      });
    }, 1000);
    bufferingTimersRef.current.set(reelId, timer);
  }, []);

  const markVideoBufferingEnd = useCallback((reelId: string) => {
    const existing = bufferingTimersRef.current.get(reelId);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      bufferingTimersRef.current.delete(reelId);
    }
    setSlowBufferingIds((prev) => {
      if (!prev.has(reelId)) return prev;
      const next = new Set(prev);
      next.delete(reelId);
      return next;
    });
  }, []);

  // Subscribe to shared Firestore comments for ALL reels (including catalog promos)
  useEffect(() => {
    const targetReelId = commentReel?.reelId;
    if (!targetReelId) {
      setComments([]);
      setOptimisticComments([]);
      setLoadingComments(false);
      setCommentsError(null);
      setReplyToComment(null);
      return;
    }
    setLoadingComments(true);
    setCommentsError(null);
    const unsub = subscribeReelComments(
      targetReelId,
      (list) => {
        setComments(list);
        setLoadingComments(false);
        setCommentsError(null);
        setOptimisticComments((prev) =>
          prev.filter(
            (opt) =>
              !list.some(
                (real) =>
                  real.authorUid === opt.authorUid &&
                  real.text === opt.text &&
                  Math.abs(real.createdAtMs - opt.createdAtMs) < 15_000
              )
          )
        );
      },
      () => {
        setLoadingComments(false);
        setCommentsError('Connection lost, retrying');
      }
    );
    return () => unsub();
  }, [commentReel?.reelId, commentsRetryTick]);

  const renderedComments = useMemo(
    () =>
      [...comments, ...optimisticComments]
        .filter((c) => !blockedUids.has(c.authorUid))
        .sort((a, b) => a.createdAtMs - b.createdAtMs),
    [comments, optimisticComments, blockedUids]
  );

  const commentThreads = useMemo(() => {
    const byId = new Set(renderedComments.map((c) => c.commentId));
    const topLevel: ReelComment[] = [];
    const repliesByParent: Record<string, ReelComment[]> = {};
    for (const c of renderedComments) {
      if (c.parentId && byId.has(c.parentId)) {
        if (!repliesByParent[c.parentId]) repliesByParent[c.parentId] = [];
        repliesByParent[c.parentId].push(c);
      } else {
        topLevel.push(c);
      }
    }
    return { topLevel, repliesByParent };
  }, [renderedComments]);

  const togglePlayPause = useCallback((reelId: string) => {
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
    setPlayFeedbackId(reelId);
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => {
      setPlayFeedbackId((curr) => (curr === reelId ? null : curr));
    }, 520);
  }, []);

  const triggerHeartBurst = useCallback((reelId: string, xPct = 50, yPct = 50) => {
    const burstId = Date.now() + Math.floor(Math.random() * 1000);
    setHeartBursts((prev) => ({
      ...prev,
      [reelId]: [...(prev[reelId] || []), { id: burstId, xPct, yPct }],
    }));
    window.setTimeout(() => {
      setHeartBursts((prev) => ({
        ...prev,
        [reelId]: (prev[reelId] || []).filter((b) => b.id !== burstId),
      }));
    }, 820);
  }, []);

  const handleLike = useCallback(
    async (reel: ReelPost, forceLikeOnly = false) => {
      const wasLiked = likedReelIds.has(reel.reelId);
      if (forceLikeOnly && wasLiked) return;

      if (reel.isCatalogReel) {
        setLikedReelIds((prev) => {
          const next = new Set(prev);
          if (wasLiked) next.delete(reel.reelId);
          else next.add(reel.reelId);
          return next;
        });
        setPromoLikeDeltas((prev) => ({
          ...prev,
          [reel.reelId]: (prev[reel.reelId] || 0) + (wasLiked ? -1 : 1),
        }));
        return;
      }

      if (!user || !profile) {
        onRequireAuth();
        return;
      }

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
    },
    [likedReelIds, user, profile, onRequireAuth, onNotify]
  );

  const handleStageTap = (e: React.MouseEvent<HTMLDivElement>, reel: ReelPost) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const xPct = Math.max(15, Math.min(85, ((e.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.max(15, Math.min(82, ((e.clientY - rect.top) / rect.height) * 100));
    const now = performance.now();

    const prevTap = lastTapRef.current;
    if (prevTap && prevTap.reelId === reel.reelId && now - prevTap.time <= 260) {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapRef.current = null;
      triggerHeartBurst(reel.reelId, xPct, yPct);
      void handleLike(reel, true);
      return;
    }

    lastTapRef.current = { reelId: reel.reelId, time: now, xPct, yPct };
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
    }
    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      togglePlayPause(reel.reelId);
    }, 235);
  };

  const handleFollowToggle = async (reel: ReelPost) => {
    const targetUid = reel.authorUid;
    const wasFollowing = followedUids.has(targetUid);

    if (reel.isCatalogReel) {
      setFollowedUids((prev) => {
        const next = new Set(prev);
        if (wasFollowing) next.delete(targetUid);
        else next.add(targetUid);
        return next;
      });
      onNotify(wasFollowing ? `Unfollowed ${reel.authorName}` : `Following ${reel.authorName}`);
      return;
    }

    if (!user || !profile) {
      onRequireAuth();
      return;
    }
    if (user.uid === targetUid) return;

    setFollowedUids((prev) => {
      const next = new Set(prev);
      if (wasFollowing) next.delete(targetUid);
      else next.add(targetUid);
      return next;
    });
    try {
      const nowFollowing = await toggleFollowUser({
        actorUid: user.uid,
        actorName: profile.displayName || user.displayName || 'Member',
        actorAvatarUrl: profile.avatarUrl || user.photoURL || '',
        targetUid,
        currentlyFollowing: wasFollowing,
      });
      setFollowedUids((prev) => {
        const next = new Set(prev);
        if (nowFollowing) next.add(targetUid);
        else next.delete(targetUid);
        return next;
      });
      onNotify(nowFollowing ? `Following ${reel.authorName}` : `Unfollowed ${reel.authorName}`);
    } catch (err) {
      setFollowedUids((prev) => {
        const next = new Set(prev);
        if (wasFollowing) next.add(targetUid);
        else next.delete(targetUid);
        return next;
      });
      onNotify(err instanceof Error ? err.message : 'Could not update follow status.');
    }
  };

  const handleToggleSave = async (reel: ReelPost) => {
    setMenuOpenReelId(null);
    if (!user) {
      onRequireAuth();
      return;
    }
    if (reel.isCatalogReel) {
      setSavedReelIds((prev) => {
        const next = new Set(prev);
        if (next.has(reel.reelId)) next.delete(reel.reelId);
        else next.add(reel.reelId);
        return next;
      });
      onNotify(savedReelIds.has(reel.reelId) ? 'Removed from Saved Reels.' : 'Saved to your profile!');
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

  const postCommentToReel = async (
    targetReel: ReelPost,
    rawText: string,
    parentId?: string
  ) => {
    const clean = rawText.trim();
    if (!clean || sendingComment) return false;

    if (!user || !profile) {
      onRequireAuth();
      return false;
    }

    const clientId = `copt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const optimistic: ReelComment = {
      commentId: clientId,
      clientId,
      reelId: targetReel.reelId,
      authorUid: user.uid,
      authorName: profile.displayName || user.displayName || 'Member',
      authorUsername: profile.username || undefined,
      authorAvatarUrl: profile.avatarUrl || user.photoURL || '',
      parentId,
      text: clean,
      createdAtMs: Date.now(),
      optimistic: true,
      failed: false,
    };

    if (commentReel?.reelId === targetReel.reelId) {
      setOptimisticComments((prev) => [...prev, optimistic]);
    }
    setSendingComment(true);
    try {
      await addReelComment({
        reel: targetReel,
        actorUid: user.uid,
        actorName: profile.displayName || user.displayName || 'Member',
        actorUsername: profile.username,
        actorAvatarUrl: profile.avatarUrl || user.photoURL || '',
        text: clean,
        parentId,
      });
      if (!targetReel.isCatalogReel) {
        setReels((prev) =>
          prev.map((r) =>
            r.reelId === targetReel.reelId ? { ...r, commentsCount: r.commentsCount + 1 } : r
          )
        );
      }
      setCommentReel((prev) =>
        prev && prev.reelId === targetReel.reelId
          ? { ...prev, commentsCount: prev.commentsCount + 1 }
          : prev
      );
      onNotify('Comment posted!');
      return true;
    } catch (err) {
      if (commentReel?.reelId === targetReel.reelId) {
        setOptimisticComments((prev) =>
          prev.map((c) => (c.clientId === clientId ? { ...c, optimistic: false, failed: true } : c))
        );
      }
      onNotify(err instanceof Error ? err.message : 'Could not post comment.');
      return false;
    } finally {
      setSendingComment(false);
    }
  };

  const handleSubmitDrawerComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentReel) return;
    const parentId = replyToComment?.commentId;
    const ok = await postCommentToReel(commentReel, commentText, parentId);
    if (ok) {
      setCommentText('');
      setReplyToComment(null);
    }
  };

  const handleSubmitBottomComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReel) return;
    const ok = await postCommentToReel(activeReel, bottomCommentText);
    if (ok) {
      setBottomCommentText('');
      setCommentReel(activeReel);
    }
  };

  const handleDeleteComment = async (comment: ReelComment) => {
    if (!commentReel || !user) return;
    try {
      await deleteReelComment(commentReel.reelId, comment.commentId);
    } catch {
      onNotify('Could not delete comment.');
    }
  };

  const handleRetryFailedComment = async (failedComment: ReelComment) => {
    if (!commentReel || !user || !profile) return;
    setOptimisticComments((prev) =>
      prev.map((c) =>
        c.commentId === failedComment.commentId ? { ...c, optimistic: true, failed: false } : c
      )
    );
    try {
      await addReelComment({
        reel: commentReel,
        actorUid: user.uid,
        actorName: profile.displayName || user.displayName || 'Member',
        actorUsername: profile.username,
        actorAvatarUrl: profile.avatarUrl || user.photoURL || '',
        text: failedComment.text,
        parentId: failedComment.parentId,
      });
    } catch {
      setOptimisticComments((prev) =>
        prev.map((c) =>
          c.commentId === failedComment.commentId ? { ...c, optimistic: false, failed: true } : c
        )
      );
      onNotify('Still unable to post comment.');
    }
  };

  const getReelShareUrl = useCallback(
    (reel: ReelPost) => buildPublicShareUrl({ view: 'reels', reel: reel.reelId }, '/'),
    []
  );

  const recordShareBump = (reel: ReelPost) => {
    if (reel.isCatalogReel) {
      setPromoShareDeltas((prev) => ({
        ...prev,
        [reel.reelId]: (prev[reel.reelId] || 0) + 1,
      }));
      return;
    }
    if (user) {
      setReels((prev) =>
        prev.map((r) =>
          r.reelId === reel.reelId ? { ...r, sharesCount: r.sharesCount + 1 } : r
        )
      );
      void incrementReelShareCount(reel.reelId).catch(() => {});
    } else {
      setReels((prev) =>
        prev.map((r) =>
          r.reelId === reel.reelId ? { ...r, sharesCount: r.sharesCount + 1 } : r
        )
      );
    }
  };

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
      onNotify('Direct reel link copied!');
      recordShareBump(reel);
    } else {
      onNotify(`Direct reel link: ${shareUrl}`);
    }
  };

  const handleShareReelAction = async (reel: ReelPost) => {
    const shareUrl = getReelShareUrl(reel);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: reel.movieTitle
            ? `${reel.movieTitle} Reel — Temple Cinema`
            : `Reel by ${reel.authorName} — Temple Cinema`,
          text: reel.caption || `Watch ${reel.authorName}'s reel on Temple Cinema`,
          url: shareUrl,
        });
        recordShareBump(reel);
        setShareReel(null);
        onNotify('Reel shared!');
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    setShareReel(reel);
  };

  const handleNativeShareReel = async (reel: ReelPost) => {
    const shareUrl = getReelShareUrl(reel);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: reel.movieTitle
            ? `${reel.movieTitle} Reel — Temple Cinema`
            : `Reel by ${reel.authorName} — Temple Cinema`,
          text: reel.caption || `Watch ${reel.authorName}'s reel on Temple Cinema`,
          url: shareUrl,
        });
        recordShareBump(reel);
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
    if (reel.isCatalogReel) return;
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
    if (reel.isCatalogReel) {
      onNotify(`Hidden promos by ${reel.authorName}.`);
      return;
    }
    try {
      await blockUser(user.uid, reel.authorUid);
      onNotify(`Blocked ${reel.authorName}.`);
    } catch {
      onNotify('Could not block user.');
    }
  };

  const openUploadFlow = () => {
    setMenuOpenReelId(null);
    if (!user) {
      onRequireAuth();
      return;
    }
    setUploadOpen(true);
  };

  return (
    <section
      aria-label="Reels vertical feed"
      className="fixed inset-0 z-40 flex flex-col bg-black text-white select-none"
    >
      {/* Sticky Top Bar: Back Arrow + Reels on Left, Upload / Search / Profile Icons on Right */}
      <header className="sticky top-0 left-0 right-0 z-20 flex h-14 shrink-0 items-center justify-between px-3 sm:px-5 bg-black/90 backdrop-blur-md border-b border-zinc-900/80">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to previous page"
            className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full text-white hover:bg-white/10 active:scale-95 transition cursor-pointer"
          >
            <ArrowLeft className="h-6 w-6" aria-hidden="true" />
          </button>
          <h1 className="font-display text-lg font-bold tracking-tight text-white drop-shadow whitespace-nowrap">
            Reels
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openUploadFlow}
            aria-label="Upload a reel"
            title="Upload Reel"
            className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full text-white hover:bg-white/10 active:scale-95 transition cursor-pointer"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Search movies and reels"
            title="Search"
            className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full text-white hover:bg-white/10 active:scale-95 transition cursor-pointer"
          >
            <Search className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onOpenMyProfile}
            aria-label="Open profile"
            title="Profile"
            className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full text-white hover:bg-white/10 active:scale-95 transition cursor-pointer"
          >
            {user && (profile?.avatarUrl || user.photoURL) ? (
              <img
                src={profile?.avatarUrl || user.photoURL || ''}
                alt={profile?.displayName || user.displayName || 'Profile'}
                referrerPolicy="no-referrer"
                className="h-7 w-7 rounded-full object-cover border border-white/40"
              />
            ) : (
              <UserIcon className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {feedError && (
        <div
          role="alert"
          className="mx-3 sm:mx-5 mt-2 flex items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200 shrink-0"
        >
          <span className="break-words">{feedError}</span>
          <button
            type="button"
            onClick={() => setFeedRetryTick((n) => n + 1)}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-red-400/40 bg-red-500/20 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-red-500/30 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Main Full-Screen Up-Scroll Snap Feed (TikTok / Instagram Reels style) */}
      {loadingInitial && visibleReels.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-xs text-zinc-400">
          <Loader2 className="h-7 w-7 animate-spin text-[#E5A93B]" />
          <span>Loading Reels...</span>
        </div>
      ) : visibleReels.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center space-y-4">
          <div className="h-16 w-16 rounded-2xl border border-zinc-800 bg-zinc-950 flex items-center justify-center">
            <Clapperboard className="h-8 w-8 text-[#E5A93B]" />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-white">No Reels Yet</h2>
            <p className="text-xs text-zinc-400 max-w-xs">
              Share your first 30.5-second cinema clip, reaction, or trailer edit (MP4, MOV, or WEBM, max 25 MB).
            </p>
          </div>
          <button
            type="button"
            onClick={openUploadFlow}
            className="min-h-[48px] inline-flex items-center gap-2 rounded-xl bg-[#E5A93B] px-5 py-2.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Upload First Reel</span>
          </button>
        </div>
      ) : (
        <div
          ref={feedContainerRef}
          className="flex-1 w-full overflow-y-scroll snap-y snap-mandatory overscroll-y-contain no-scrollbar bg-black"
        >
          {visibleReels.map((reel, idx) => {
            const isLiked = likedReelIds.has(reel.reelId);
            const isSaved = savedReelIds.has(reel.reelId);
            const isPaused = pausedReelIds.has(reel.reelId);
            const isFollowing = followedUids.has(reel.authorUid);
            const isOwnReel = Boolean(user && user.uid === reel.authorUid);
            const canDelete = Boolean(
              !reel.isCatalogReel && user && (user.uid === reel.authorUid || isAdmin)
            );
            const isExpanded = expandedCaptions.has(reel.reelId);
            const isNearActive = Math.abs(idx - safeActiveIndex) <= 2;
            const isNextReel = idx === safeActiveIndex + 1;
            const bursts = heartBursts[reel.reelId] || [];
            const linkedMovie =
              reel.movieId ? movies.find((m) => m.id === reel.movieId) : undefined;
            const posterUrl = getReelPosterUrl(reel);
            const retryVer = retryVersionMap[reel.reelId] || 0;
            const preferredVideoSrc = getReelVideoUrlForQuality(
              reel.videoUrl,
              reelQuality,
              isLowDataActive
            );
            const videoSrc = fallbackSrcMap[reel.reelId] || preferredVideoSrc;
            const effectiveQuality = resolveEffectiveReelQuality(reelQuality, isLowDataActive);
            const activeQualityLabel =
              fallbackSrcMap[reel.reelId] && effectiveQuality === '720p'
                ? '360p'
                : effectiveQuality;
            const isVideoReady = readyVideoIds.has(reel.reelId);
            const isSlowBuffering = slowBufferingIds.has(reel.reelId);
            const isVideoFailed = failedVideoIds.has(reel.reelId);
            const videoFailureMessage =
              failedVideoErrorMap[reel.reelId] || "Couldn't load video. Tap to retry.";
            const displayCaption = cleanReelCaption(reel.caption);

            return (
              <article
                key={reel.reelId}
                ref={(el) => {
                  if (el) articleRefs.current.set(reel.reelId, el);
                  else articleRefs.current.delete(reel.reelId);
                }}
                data-reel-id={reel.reelId}
                data-reel-index={idx}
                className="relative mx-auto h-full w-full sm:max-w-[460px] snap-start snap-always shrink-0 flex items-center justify-center bg-black overflow-hidden sm:border-x sm:border-zinc-900"
              >
                {/* 9:16 Portrait Video Stage */}
                <div className="relative h-full w-full bg-zinc-950 overflow-hidden">
                  {/* Immediate Poster + Subtle Shimmer while buffering */}
                  {posterUrl && (
                    <img
                      src={posterUrl}
                      alt={displayCaption || `${reel.authorName} reel`}
                      referrerPolicy="no-referrer"
                      className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
                        isVideoReady ? 'opacity-0' : 'opacity-100'
                      }`}
                    />
                  )}
                  {!isVideoReady && !isVideoFailed && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-zinc-950/60 via-zinc-800/25 to-zinc-950/60 animate-pulse"
                    />
                  )}

                  {isNearActive ? (
                    <video
                      key={`${reel.reelId}_v${retryVer}_${effectiveQuality}_${fallbackSrcMap[reel.reelId] ? 'fb' : 'p'}`}
                      ref={(el) => {
                        if (el) videoRefs.current.set(reel.reelId, el);
                        else videoRefs.current.delete(reel.reelId);
                      }}
                      src={videoSrc}
                      poster={posterUrl}
                      playsInline
                      loop
                      muted={muted}
                      preload={
                        idx === safeActiveIndex
                          ? 'auto'
                          : isNextReel
                            ? isLowDataActive
                              ? 'none'
                              : 'metadata'
                            : 'none'
                      }
                      onLoadStart={() => {
                        if (idx === safeActiveIndex) {
                          markVideoBufferingStart(reel.reelId);
                        }
                      }}
                      onWaiting={() => {
                        if (idx === safeActiveIndex) {
                          markVideoBufferingStart(reel.reelId);
                        }
                      }}
                      onLoadedData={() => {
                        markVideoBufferingEnd(reel.reelId);
                        setReadyVideoIds((prev) => new Set(prev).add(reel.reelId));
                        setFailedVideoIds((prev) => {
                          if (!prev.has(reel.reelId)) return prev;
                          const next = new Set(prev);
                          next.delete(reel.reelId);
                          return next;
                        });
                      }}
                      onCanPlay={() => {
                        markVideoBufferingEnd(reel.reelId);
                        setReadyVideoIds((prev) => new Set(prev).add(reel.reelId));
                      }}
                      onPlaying={() => {
                        markVideoBufferingEnd(reel.reelId);
                        setReadyVideoIds((prev) =>
                          prev.has(reel.reelId) ? prev : new Set(prev).add(reel.reelId)
                        );
                        setFailedVideoIds((prev) => {
                          if (!prev.has(reel.reelId)) return prev;
                          const next = new Set(prev);
                          next.delete(reel.reelId);
                          return next;
                        });
                      }}
                      onTimeUpdate={() => {
                        if (!readyVideoIds.has(reel.reelId)) {
                          markVideoBufferingEnd(reel.reelId);
                          setReadyVideoIds((prev) =>
                            prev.has(reel.reelId) ? prev : new Set(prev).add(reel.reelId)
                          );
                        }
                      }}
                      onError={(e) => {
                        const mediaErr = e.currentTarget.error;
                        console.error(
                          '[Reels] video playback error',
                          reel.reelId,
                          mediaErr?.code,
                          mediaErr?.message || 'unknown',
                          videoSrc
                        );
                        if (!fallbackSrcMap[reel.reelId]) {
                          const altSrc = getReelVideoFallbackUrl(reel.videoUrl, videoSrc);
                          if (altSrc && altSrc !== videoSrc) {
                            setReadyVideoIds((prev) => {
                              if (!prev.has(reel.reelId)) return prev;
                              const next = new Set(prev);
                              next.delete(reel.reelId);
                              return next;
                            });
                            setFallbackSrcMap((prev) => ({
                              ...prev,
                              [reel.reelId]: altSrc,
                            }));
                            if (effectiveQuality === '720p') {
                              onNotify('Switched to 360p for smoother playback.');
                            }
                            return;
                          }
                        }
                        markVideoBufferingEnd(reel.reelId);
                        setFailedVideoErrorMap((prev) => ({
                          ...prev,
                          [reel.reelId]: describeVideoPlaybackError(mediaErr),
                        }));
                        setFailedVideoIds((prev) => new Set(prev).add(reel.reelId));
                      }}
                      className={`h-full w-full object-cover transition-opacity duration-300 ${
                        isVideoReady && !isVideoFailed ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  ) : null}

                  {/* Spinner ONLY if buffering > 1 second */}
                  {isSlowBuffering && !isVideoReady && !isVideoFailed && (
                    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                      <span className="h-12 w-12 rounded-full bg-black/60 border border-white/15 backdrop-blur-sm flex items-center justify-center">
                        <Loader2 className="h-6 w-6 animate-spin text-[#E5A93B]" aria-hidden="true" />
                      </span>
                    </div>
                  )}

                  {/* Video Failure Retry State (52px button) */}
                  {isVideoFailed && (
                    <div className="absolute inset-0 z-15 flex flex-col items-center justify-center gap-3 bg-black/75 px-6 text-center">
                      <p className="text-xs font-medium text-zinc-200 max-w-xs">
                        {videoFailureMessage}
                      </p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFailedVideoIds((prev) => {
                            const next = new Set(prev);
                            next.delete(reel.reelId);
                            return next;
                          });
                          setFailedVideoErrorMap((prev) => {
                            if (!(reel.reelId in prev)) return prev;
                            const next = { ...prev };
                            delete next[reel.reelId];
                            return next;
                          });
                          setFallbackSrcMap((prev) => {
                            if (!(reel.reelId in prev)) return prev;
                            const next = { ...prev };
                            delete next[reel.reelId];
                            return next;
                          });
                          setReadyVideoIds((prev) => {
                            const next = new Set(prev);
                            next.delete(reel.reelId);
                            return next;
                          });
                          setRetryVersionMap((prev) => ({
                            ...prev,
                            [reel.reelId]: (prev[reel.reelId] || 0) + 1,
                          }));
                        }}
                        className="min-h-[52px] inline-flex items-center gap-2 rounded-xl bg-[#E5A93B] px-5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer shadow-lg"
                      >
                        <RefreshCw className="h-4 w-4" aria-hidden="true" />
                        <span>Tap to retry</span>
                      </button>
                    </div>
                  )}

                  {/* Tap-to-Play/Pause & Double-Tap-to-Like Interactive Video Hit Layer */}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={isPaused ? 'Play reel' : 'Pause reel or double tap to like'}
                    onClick={(e) => handleStageTap(e, reel)}
                    onKeyDown={(e) => {
                      if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault();
                        togglePlayPause(reel.reelId);
                      }
                    }}
                    className="absolute inset-0 z-[5] cursor-pointer focus:outline-none"
                  />

                  {/* Top-Right Quality Toggle (Auto 360p unless user picks 720p) */}
                  <div className="absolute top-3 right-3 z-10 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const nextQuality: ReelVideoQuality =
                          effectiveQuality === '360p' ? '720p' : '360p';
                        setReelQuality(nextQuality);
                        setFallbackSrcMap({});
                        setFailedVideoIds(new Set());
                        setFailedVideoErrorMap({});
                        setReadyVideoIds(new Set());
                        setRetryVersionMap((prev) => ({
                          ...prev,
                          [reel.reelId]: (prev[reel.reelId] || 0) + 1,
                        }));
                        onNotify(
                          nextQuality === '720p'
                            ? 'Switched Reels to 720p HD.'
                            : 'Switched Reels to 360p (fast load).'
                        );
                      }}
                      aria-label={`Reel quality: ${activeQualityLabel}. Tap to switch to ${activeQualityLabel === '360p' ? '720p' : '360p'}.`}
                      className="min-h-[48px] px-3 inline-flex items-center rounded-xl border border-white/20 bg-black/55 text-[11px] font-mono font-semibold text-white backdrop-blur-sm hover:border-[#E5A93B] cursor-pointer"
                    >
                      {activeQualityLabel === '720p' ? '720p HD' : '360p'}
                    </button>
                  </div>

                  {/* Double-tap floating heart animations */}
                  {bursts.map((b) => (
                    <div
                      key={b.id}
                      style={{ left: `${b.xPct}%`, top: `${b.yPct}%` }}
                      className="pointer-events-none absolute z-20 animate-reel-heart"
                    >
                      <Heart
                        className="h-20 w-20 text-rose-500 fill-rose-500 drop-shadow-[0_6px_18px_rgba(0,0,0,0.6)]"
                        aria-hidden="true"
                      />
                    </div>
                  ))}

                  {/* Center Pause / Play Glyph */}
                  {(isPaused || playFeedbackId === reel.reelId) && !isVideoFailed && (
                    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                      <span className="h-16 w-16 rounded-full bg-black/55 border border-white/20 backdrop-blur-sm flex items-center justify-center text-white shadow-xl">
                        {isPaused ? (
                          <Pause className="h-7 w-7 fill-current" aria-hidden="true" />
                        ) : (
                          <Play className="h-7 w-7 fill-current ml-0.5" aria-hidden="true" />
                        )}
                      </span>
                    </div>
                  )}

                  {/* Bottom Contrast Scrim for Overlays */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-black/95 via-black/55 to-transparent z-[6]" />

                  {/* Right-Side Action Column (52px buttons, 28px icons, above fixed comment bar) */}
                  <div className="absolute right-2.5 bottom-[max(4.75rem,calc(env(safe-area-inset-bottom)+4.25rem))] z-10 flex flex-col items-center gap-3">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMuted((m) => !m);
                      }}
                      aria-label={muted ? 'Unmute reel' : 'Mute reel'}
                      className="min-h-[52px] min-w-[52px] flex flex-col items-center justify-center gap-0.5 text-white cursor-pointer"
                    >
                      <span className="h-[52px] w-[52px] rounded-full bg-black/50 border border-white/15 backdrop-blur-sm flex items-center justify-center hover:border-[#E5A93B] transition-colors">
                        {muted ? (
                          <VolumeX className="h-7 w-7" aria-hidden="true" />
                        ) : (
                          <Volume2 className="h-7 w-7 text-[#E5A93B]" aria-hidden="true" />
                        )}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleLike(reel);
                      }}
                      aria-label={isLiked ? 'Unlike reel' : 'Like reel'}
                      aria-pressed={isLiked}
                      className="min-h-[52px] min-w-[52px] flex flex-col items-center gap-1 text-white cursor-pointer"
                    >
                      <span
                        className={`h-[52px] w-[52px] rounded-full border backdrop-blur-sm flex items-center justify-center transition-colors ${
                          isLiked
                            ? 'bg-blue-500/25 border-blue-400 text-blue-400'
                            : 'bg-black/50 border-white/15 text-white hover:border-white/40'
                        }`}
                      >
                        <ThumbsUp
                          className={`h-7 w-7 ${isLiked ? 'fill-current' : ''}`}
                          aria-hidden="true"
                        />
                      </span>
                      <span className="text-xs font-semibold tabular-nums drop-shadow">
                        {formatCompactCount(reel.likesCount)}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCommentReel(reel);
                      }}
                      aria-label="Open comments"
                      className="min-h-[52px] min-w-[52px] flex flex-col items-center gap-1 text-white cursor-pointer"
                    >
                      <span className="h-[52px] w-[52px] rounded-full bg-black/50 border border-white/15 backdrop-blur-sm flex items-center justify-center hover:border-white/40 transition-colors">
                        <MessageCircle className="h-7 w-7" aria-hidden="true" />
                      </span>
                      <span className="text-xs font-semibold tabular-nums drop-shadow">
                        {formatCompactCount(
                          commentReel?.reelId === reel.reelId
                            ? Math.max(reel.commentsCount, renderedComments.length)
                            : reel.commentsCount
                        )}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleShareReelAction(reel);
                      }}
                      aria-label="Share reel"
                      className="min-h-[52px] min-w-[52px] flex flex-col items-center gap-1 text-white cursor-pointer"
                    >
                      <span className="h-[52px] w-[52px] rounded-full bg-black/50 border border-white/15 backdrop-blur-sm flex items-center justify-center hover:border-white/40 transition-colors">
                        <Share2 className="h-7 w-7" aria-hidden="true" />
                      </span>
                      <span className="text-xs font-semibold tabular-nums drop-shadow">
                        {formatCompactCount(reel.sharesCount)}
                      </span>
                    </button>

                    <div className="relative">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuOpenReelId((prev) =>
                            prev === reel.reelId ? null : reel.reelId
                          );
                        }}
                        aria-label="More reel options"
                        className="min-h-[52px] min-w-[52px] flex items-center justify-center text-white cursor-pointer"
                      >
                        <span className="h-[52px] w-[52px] rounded-full bg-black/50 border border-white/15 backdrop-blur-sm flex items-center justify-center hover:border-white/40 transition-colors">
                          <MoreHorizontal className="h-7 w-7" aria-hidden="true" />
                        </span>
                      </button>

                      {menuOpenReelId === reel.reelId && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-12 bottom-0 w-48 rounded-2xl border border-zinc-800 bg-zinc-950/95 p-1.5 shadow-2xl backdrop-blur-md z-30"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpenReelId(null);
                              void handleCopyReelLink(reel);
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium text-white hover:bg-zinc-900 cursor-pointer"
                          >
                            <Copy className="h-4 w-4 text-zinc-400" />
                            <span>Copy Reel Link</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpenReelId(null);
                              if (!user) {
                                onRequireAuth();
                                return;
                              }
                              recordShareBump(reel);
                              onShareReelToChat(reel);
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium text-white hover:bg-zinc-900 cursor-pointer"
                          >
                            <Send className="h-4 w-4 text-[#E5A93B]" />
                            <span>Send in 1:1 Chat</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleToggleSave(reel)}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium text-white hover:bg-zinc-900 cursor-pointer"
                          >
                            <Bookmark
                              className={`h-4 w-4 ${isSaved ? 'fill-[#E5A93B] text-[#E5A93B]' : 'text-zinc-400'}`}
                            />
                            <span>{isSaved ? 'Remove from Saved' : 'Save Reel'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={openUploadFlow}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium text-white hover:bg-zinc-900 cursor-pointer"
                          >
                            <Plus className="h-4 w-4 text-[#E5A93B]" />
                            <span>Upload Your Reel</span>
                          </button>

                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteReel(reel)}
                              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-red-400 hover:bg-zinc-900 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                              <span>Delete Reel</span>
                            </button>
                          )}

                          {!isOwnReel && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpenReelId(null);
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
                                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium text-amber-300 hover:bg-zinc-900 cursor-pointer"
                              >
                                <Flag className="h-4 w-4" />
                                <span>
                                  {reportedReelIds.has(reel.reelId) ? 'Reported' : 'Report Reel'}
                                </span>
                              </button>
                              {!reel.isCatalogReel && (
                                <button
                                  type="button"
                                  onClick={() => void handleBlockAuthor(reel)}
                                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium text-red-300 hover:bg-zinc-900 cursor-pointer"
                                >
                                  <Ban className="h-4 w-4" />
                                  <span className="truncate">
                                    Block @{reel.authorUsername || reel.authorName}
                                  </span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Bottom-Left Metadata Overlay (above fixed comment input) */}
                  <div className="absolute left-3.5 right-20 bottom-[max(4.75rem,calc(env(safe-area-inset-bottom)+4.25rem))] z-10 space-y-2">
                    {/* Avatar + Creator Name + @username + Verified Badge + Follow Button */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (reel.isCatalogReel && linkedMovie) {
                            onOpenMovieById(linkedMovie.id);
                          } else {
                            onOpenProfile(reel.authorUid);
                          }
                        }}
                        className="inline-flex items-center gap-2 text-left group cursor-pointer min-w-0 min-h-[48px]"
                      >
                        <UserAvatar
                          name={reel.authorName}
                          avatarUrl={reel.authorAvatarUrl}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            <span className="text-sm font-bold text-white group-hover:text-[#E5A93B] truncate max-w-[140px] drop-shadow">
                              {reel.authorName}
                            </span>
                            {reel.isVerified && (
                              <BadgeCheck
                                className="h-4 w-4 text-sky-400 shrink-0 fill-sky-500/20"
                                aria-label="Verified creator"
                              />
                            )}
                          </div>
                          {reel.authorUsername && (
                            <p className="text-[11px] font-mono text-zinc-300 truncate max-w-[145px]">
                              @{reel.authorUsername}
                            </p>
                          )}
                        </div>
                      </button>

                      {!isOwnReel && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleFollowToggle(reel);
                          }}
                          className={`min-h-[48px] rounded-lg border px-3.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            isFollowing
                              ? 'border-white/30 bg-white/15 text-white'
                              : 'border-white/75 bg-transparent text-white hover:bg-white/15'
                          }`}
                        >
                          {isFollowing ? 'Following' : 'Follow'}
                        </button>
                      )}
                    </div>

                    {/* Clean Caption in 14-15px with "more" Expand Link (raw filenames hidden) */}
                    {displayCaption && (
                      <div className="text-[14.5px] text-white/95 leading-snug">
                        {isExpanded ? (
                          <p className="break-words">
                            <MentionText text={displayCaption} />{' '}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedCaptions((prev) => {
                                  const next = new Set(prev);
                                  next.delete(reel.reelId);
                                  return next;
                                });
                              }}
                              className="font-semibold text-zinc-300 hover:text-white cursor-pointer"
                            >
                              less
                            </button>
                          </p>
                        ) : (
                          <div className="flex items-baseline gap-1.5">
                            <p className="truncate flex-1 min-w-0">
                              <MentionText text={displayCaption} />
                            </p>
                            {displayCaption.length > 36 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedCaptions((prev) => new Set(prev).add(reel.reelId));
                                }}
                                className="font-semibold text-zinc-300 hover:text-white shrink-0 cursor-pointer"
                              >
                                more
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Strictly show Ad tag ONLY when reel.isAd === true */}
                    {reel.isAd === true && (
                      <div className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200/95">
                        <Megaphone className="h-3.5 w-3.5 text-zinc-100 shrink-0" aria-hidden="true" />
                        <span>Ad</span>
                        <span aria-hidden="true" className="text-zinc-400">·</span>
                        <span className="text-zinc-300">Sponsored</span>
                      </div>
                    )}

                    {/* Show AI Generated badge when creator disclosed AI generation */}
                    {reel.isAiGenerated === true && (
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/45 bg-cyan-950/65 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 backdrop-blur-sm">
                        <Sparkles className="h-3 w-3 text-cyan-300 shrink-0" aria-hidden="true" />
                        <span>AI Generated</span>
                      </div>
                    )}

                    {/* "Watch full movie" Link to Movie Page */}
                    {reel.movieId && (
                      <div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenMovieById(reel.movieId!);
                          }}
                          className="min-h-[48px] inline-flex items-center gap-1.5 rounded-lg bg-[#E5A93B] px-3.5 py-1.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] shadow-md transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Film className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Watch full movie</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Desktop Previous / Next Helpers (hidden on touch mobile where vertical scroll-snap handles gestures) */}
      {visibleReels.length > 1 && !isOverlayOpen && (
        <div className="hidden md:flex flex-col gap-2 fixed right-5 top-1/2 -translate-y-1/2 z-20">
          <button
            type="button"
            disabled={safeActiveIndex === 0}
            onClick={() => scrollToReelIndex(Math.max(0, safeActiveIndex - 1), true)}
            aria-label="Previous reel"
            className="h-11 w-11 rounded-full border border-white/20 bg-zinc-900/80 text-white flex items-center justify-center hover:border-[#E5A93B] disabled:opacity-25 cursor-pointer backdrop-blur-sm"
          >
            <ChevronUp className="h-5 w-5" />
          </button>
          <button
            type="button"
            disabled={safeActiveIndex >= visibleReels.length - 1}
            onClick={() =>
              scrollToReelIndex(Math.min(visibleReels.length - 1, safeActiveIndex + 1), true)
            }
            aria-label="Next reel"
            className="h-11 w-11 rounded-full border border-white/20 bg-zinc-900/80 text-white flex items-center justify-center hover:border-[#E5A93B] disabled:opacity-25 cursor-pointer backdrop-blur-sm"
          >
            <ChevronDown className="h-5 w-5" />
          </button>
        </div>
      )}

      {/* Fixed Bottom Bar: Rounded Dark-Gray "Add a comment…" Input */}
      {visibleReels.length > 0 && activeReel && (
        <div className="fixed bottom-0 left-0 right-0 z-20 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-black via-black/90 to-transparent">
          <form
            onSubmit={handleSubmitBottomComment}
            className="mx-auto flex w-full max-w-[440px] items-center gap-2 rounded-full bg-zinc-800/95 border border-zinc-700/70 px-4 py-1 shadow-lg backdrop-blur-md"
          >
            <MentionInput
              maxLength={400}
              value={bottomCommentText}
              onChange={setBottomCommentText}
              placeholder="Add a comment…"
              ariaLabel="Add a comment"
              placement="top"
              className="w-full min-h-[48px] bg-transparent py-1 text-sm text-white placeholder:text-zinc-400 focus:outline-none"
            />
            {bottomCommentText.trim() ? (
              <button
                type="submit"
                disabled={sendingComment}
                aria-label="Post comment"
                className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full bg-[#E5A93B] text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCommentReel(activeReel)}
                aria-label="View all comments"
                className="min-h-[48px] text-xs font-medium text-zinc-400 hover:text-white px-2 py-1.5 whitespace-nowrap cursor-pointer shrink-0"
              >
                {formatCompactCount(activeReel.commentsCount)}
              </button>
            )}
          </form>
        </div>
      )}

      {/* Comments Bottom Sheet (Shared Firestore listener for ALL reels, threaded replies, soft-delete) */}
      {commentReel && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reel Comments"
          onClick={() => setCommentReel(null)}
          className="fixed inset-0 z-50 flex flex-col justify-end bg-black/75 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="mx-auto w-full max-w-lg max-h-[80dvh] flex flex-col rounded-t-3xl border-t border-zinc-800 bg-[#111114]"
          >
            <div className="w-10 h-1 bg-zinc-700 rounded-full mx-auto mt-2.5 mb-1 shrink-0" />
            <div className="flex items-center justify-between px-4 py-2 border-b border-zinc-800">
              <span className="font-display text-sm font-bold text-white">
                Comments ({formatCompactCount(Math.max(commentReel.commentsCount, renderedComments.length))})
              </span>
              <button
                type="button"
                onClick={() => setCommentReel(null)}
                aria-label="Close comments"
                className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {commentsError && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-xs text-amber-200">
                  <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                    <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                    <span className="truncate">{commentsError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setCommentsRetryTick((t) => t + 1)}
                    className="min-h-[48px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-[#09090B] text-xs font-semibold text-amber-300 hover:bg-amber-950/60 cursor-pointer shrink-0"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Retry</span>
                  </button>
                </div>
              )}

              {loadingComments ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin text-[#E5A93B]" />
                  <span>Loading comments...</span>
                </div>
              ) : commentThreads.topLevel.length === 0 ? (
                <p className="py-10 text-center text-xs text-zinc-500">
                  No comments yet. Start the conversation!
                </p>
              ) : (
                commentThreads.topLevel.map((c) => {
                  const replies = commentThreads.repliesByParent[c.commentId] || [];
                  const renderRow = (item: ReelComment, isReply = false) => {
                    const canDeleteComment = Boolean(
                      !item.deleted &&
                        !item.optimistic &&
                        !item.failed &&
                        user &&
                        (user.uid === item.authorUid ||
                          user.uid === commentReel.authorUid ||
                          isAdmin)
                    );
                    return (
                      <div
                        key={item.commentId}
                        className={`flex items-start gap-2.5 ${
                          isReply ? 'ml-9 pl-3 border-l border-zinc-800' : ''
                        } ${item.optimistic ? 'opacity-70' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (!item.authorUid || item.authorUid === 'guest') return;
                            setCommentReel(null);
                            onOpenProfile(item.authorUid);
                          }}
                          className="cursor-pointer shrink-0"
                        >
                          <UserAvatar
                            name={item.authorName}
                            avatarUrl={item.authorAvatarUrl}
                            size="sm"
                          />
                        </button>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => {
                                if (!item.authorUid || item.authorUid === 'guest') return;
                                setCommentReel(null);
                                onOpenProfile(item.authorUid);
                              }}
                              className="text-xs font-bold text-white hover:text-[#E5A93B] truncate cursor-pointer"
                            >
                              {item.authorName}
                            </button>
                            {item.authorUsername && (
                              <span className="text-[11px] font-mono text-zinc-400">
                                @{item.authorUsername}
                              </span>
                            )}
                            <span className="text-[11px] text-zinc-500">
                              {item.optimistic
                                ? 'Sending...'
                                : item.failed
                                  ? 'Failed'
                                  : formatTime(new Date(item.createdAtMs).toISOString())}
                            </span>
                          </div>
                          {item.deleted ? (
                            <p className="text-xs italic text-zinc-500 mt-0.5">[Comment deleted]</p>
                          ) : (
                            <p className="text-xs text-zinc-300 mt-0.5 break-words">
                              <MentionText text={item.text} />
                            </p>
                          )}

                          <div className="mt-1 flex items-center gap-3">
                            {!item.deleted && !item.optimistic && !item.failed && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyToComment(c);
                                  if (item.authorUsername && !commentText.includes(`@${item.authorUsername}`)) {
                                    setCommentText(`@${item.authorUsername} `);
                                  }
                                }}
                                className="min-h-[32px] text-[11px] font-semibold text-zinc-400 hover:text-[#E5A93B] cursor-pointer"
                              >
                                Reply
                              </button>
                            )}
                            {item.failed && (
                              <button
                                type="button"
                                onClick={() => void handleRetryFailedComment(item)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-400 hover:underline cursor-pointer"
                              >
                                <RefreshCw className="h-3 w-3" />
                                <span>Retry</span>
                              </button>
                            )}
                          </div>
                        </div>
                        {canDeleteComment && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteComment(item)}
                            aria-label="Delete comment"
                            className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center text-zinc-500 hover:text-red-400 cursor-pointer shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  };

                  return (
                    <div key={c.commentId} className="space-y-2.5">
                      {renderRow(c, false)}
                      {replies.map((r) => renderRow(r, true))}
                    </div>
                  );
                })
              )}
            </div>

            {replyToComment && (
              <div className="flex items-center justify-between gap-2 border-t border-zinc-800 bg-zinc-950 px-4 py-1.5 text-[11px] text-zinc-300">
                <span className="truncate">
                  Replying to{' '}
                  <strong className="text-[#E5A93B]">
                    {replyToComment.authorUsername
                      ? `@${replyToComment.authorUsername}`
                      : replyToComment.authorName}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => setReplyToComment(null)}
                  aria-label="Cancel reply"
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <form
              onSubmit={handleSubmitDrawerComment}
              className="flex items-center gap-2 border-t border-zinc-800 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-black"
            >
              <MentionInput
                maxLength={400}
                value={commentText}
                onChange={setCommentText}
                placeholder={user ? 'Add a comment (type @ to mention)…' : 'Log in to comment…'}
                ariaLabel="Comment text"
                placement="top"
                className="w-full min-h-[48px] rounded-full border border-zinc-800 bg-zinc-900 px-4 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-[#E5A93B] focus:outline-none"
              />
              <button
                type="submit"
                disabled={sendingComment || !commentText.trim()}
                aria-label="Send comment"
                className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full bg-[#E5A93B] px-3.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-40 cursor-pointer shrink-0"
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
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-t-3xl border-t border-zinc-800 bg-[#111114] p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-2.5"
          >
            <div className="w-10 h-1 bg-zinc-700 rounded-full mx-auto mb-2" />
            <div className="flex items-center justify-between pb-1">
              <span className="font-display text-sm font-bold text-white">Share Reel</span>
              <button
                type="button"
                onClick={() => setShareReel(null)}
                aria-label="Close share sheet"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-[11px] font-mono text-zinc-400 truncate select-all">
              {getReelShareUrl(shareReel)}
            </div>
            <button
              type="button"
              onClick={() => void handleCopyReelLink(shareReel)}
              className="flex w-full min-h-[44px] items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-xs font-semibold text-white hover:border-[#E5A93B] cursor-pointer"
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
              className="flex w-full min-h-[44px] items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-xs font-semibold text-white hover:border-[#E5A93B] cursor-pointer"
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
                recordShareBump(target);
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
        onUploaded={(savedReel) => {
          setReels((prev) => {
            const exists = prev.some((r) => r.reelId === savedReel.reelId);
            return exists ? prev : [savedReel, ...prev];
          });
          setActiveIndex(0);
          window.setTimeout(() => scrollToReelIndex(0, false), 50);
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
