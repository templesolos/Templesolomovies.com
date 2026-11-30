import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import {
  ArrowLeft,
  Bell,
  CheckCircle2,
  Clock,
  Eye,
  Film,
  History,
  Loader2,
  Music2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  approveSubmissionRecord,
  deleteSubmissionRecord,
  fetchAdminQueuePage,
  fetchPendingSubmissionsCountFromServer,
  rejectSubmissionRecord,
  type AdminQueueTab,
} from '../services/submissionsService';
import type { Movie, SubmissionRecord } from '../types/cinema';
import { formatFileSize, formatTime } from '../utils/format';
import { UserAvatar } from './UserAvatar';

interface AdminApprovalsViewProps {
  isOpen: boolean;
  isAdmin: boolean;
  livePendingSubmissions: SubmissionRecord[];
  focusedSubmissionId?: string | null;
  pushPermission?: NotificationPermission | 'unsupported';
  onEnablePushAlerts?: () => Promise<boolean> | void;
  onClose: () => void;
  onPublishMusicMovie: (movie: Movie) => void;
  onOpenCatalogAdmin: () => void;
  onOpenUploadMovieForRequest?: (submission: SubmissionRecord) => void;
  onPendingCountSynced?: (count: number) => void;
  onNotify: (message: string) => void;
}

export function AdminApprovalsView({
  isOpen,
  isAdmin,
  livePendingSubmissions,
  focusedSubmissionId = null,
  pushPermission = 'unsupported',
  onEnablePushAlerts,
  onClose,
  onPublishMusicMovie,
  onOpenCatalogAdmin,
  onOpenUploadMovieForRequest,
  onPendingCountSynced,
  onNotify,
}: AdminApprovalsViewProps) {
  const { user, profile, getIdToken } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminQueueTab>('music');
  const [serverItems, setServerItems] = useState<SubmissionRecord[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingPage, setLoadingPage] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const [rejectDraftOpenId, setRejectDraftOpenId] = useState<string | null>(null);
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [previewSubmission, setPreviewSubmission] = useState<SubmissionRecord | null>(null);
  const [enablingPush, setEnablingPush] = useState(false);

  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const handledFocusRef = useRef<string | null>(null);

  const loadTabFromServer = useCallback(
    async (tab: AdminQueueTab, append = false, currentCursor: QueryDocumentSnapshot | null = null) => {
      if (!isAdmin) return;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoadingPage(true);
      }
      try {
        const res = await fetchAdminQueuePage({
          tab,
          pageSize: 20,
          cursor: append ? currentCursor : null,
        });
        console.log('[AdminApprovalsView] Tab query complete:', {
          tab,
          append,
          rows: res.items.length,
          hasMore: res.hasMore,
        });
        setServerItems((prev) => {
          if (!append) return res.items;
          const byId = new Map<string, SubmissionRecord>();
          for (const item of prev) byId.set(item.id, item);
          for (const item of res.items) byId.set(item.id, item);
          return Array.from(byId.values()).sort((a, b) => b.created_at_ms - a.created_at_ms);
        });
        setCursor(res.nextCursor);
        setHasMore(res.hasMore);
      } finally {
        setLoadingPage(false);
        setLoadingMore(false);
      }
    },
    [isAdmin]
  );

  useEffect(() => {
    if (!isOpen || !isAdmin) return;
    void loadTabFromServer(activeTab, false, null);
  }, [isOpen, isAdmin, activeTab, loadTabFromServer]);

  useEffect(() => {
    if (!isOpen || !isAdmin) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewSubmission) {
          setPreviewSubmission(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isAdmin, previewSubmission, onClose]);

  const pendingMusicCount = useMemo(
    () => livePendingSubmissions.filter((s) => s.type === 'music').length,
    [livePendingSubmissions]
  );

  const pendingRequestCount = useMemo(
    () =>
      livePendingSubmissions.filter(
        (s) => s.type === 'movie_request' || s.type === 'movie'
      ).length,
    [livePendingSubmissions]
  );

  const totalPendingCount = pendingMusicCount + pendingRequestCount;

  // Combine realtime pending submissions with paginated server items so new items appear instantly
  const displayedItems = useMemo(() => {
    if (activeTab === 'history') {
      return [...serverItems].sort((a, b) => b.created_at_ms - a.created_at_ms);
    }

    const matchesActiveTab = (item: SubmissionRecord) =>
      activeTab === 'music'
        ? item.type === 'music'
        : item.type === 'movie_request' || item.type === 'movie';

    const liveForTab = livePendingSubmissions.filter(matchesActiveTab);
    const byId = new Map<string, SubmissionRecord>();
    for (const item of liveForTab) {
      byId.set(item.id, item);
    }
    for (const item of serverItems) {
      if (matchesActiveTab(item) && item.status === 'pending' && !byId.has(item.id)) {
        // Keep server-fetched older pending items beyond the realtime limit(100)
        // Only keep if it wasn't just moderated out of livePendingSubmissions when total live < 100
        if (livePendingSubmissions.length >= 100) {
          byId.set(item.id, item);
        }
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.created_at_ms - a.created_at_ms);
  }, [activeTab, livePendingSubmissions, serverItems]);

  // Switch to the matching tab & scroll to focused submission when opened via notification
  useEffect(() => {
    if (!isOpen || !isAdmin || !focusedSubmissionId) return;
    if (handledFocusRef.current === focusedSubmissionId) return;

    const liveMatch = livePendingSubmissions.find((s) => s.id === focusedSubmissionId);
    if (liveMatch) {
      handledFocusRef.current = focusedSubmissionId;
      setActiveTab(liveMatch.type === 'music' ? 'music' : 'movie_request');
      setPreviewSubmission(liveMatch);
      window.setTimeout(() => {
        cardRefs.current[focusedSubmissionId]?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 150);
      return;
    }

    const serverMatch = serverItems.find((s) => s.id === focusedSubmissionId);
    if (serverMatch) {
      handledFocusRef.current = focusedSubmissionId;
      if (serverMatch.status !== 'pending') {
        setActiveTab('history');
      } else {
        setActiveTab(serverMatch.type === 'music' ? 'music' : 'movie_request');
      }
      setPreviewSubmission(serverMatch);
      window.setTimeout(() => {
        cardRefs.current[focusedSubmissionId]?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 150);
      return;
    }

    // If not in current tab or live pending, auto-switch once to movie_request or history if pending is empty
    if (pendingMusicCount === 0 && pendingRequestCount > 0) {
      setActiveTab('movie_request');
    } else if (pendingMusicCount === 0 && pendingRequestCount === 0) {
      setActiveTab('history');
    }
  }, [
    isOpen,
    isAdmin,
    focusedSubmissionId,
    livePendingSubmissions,
    serverItems,
    pendingMusicCount,
    pendingRequestCount,
  ]);

  if (!isOpen) return null;
  if (!isAdmin) return null;

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const [count] = await Promise.all([
        fetchPendingSubmissionsCountFromServer(),
        loadTabFromServer(activeTab, false, null),
      ]);
      onPendingCountSynced?.(count);
      onNotify('Synced latest pending approvals from server.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleApprove = async (submission: SubmissionRecord) => {
    if (!user || actingId) return;
    setActingId(submission.id);
    try {
      const adminName = profile?.displayName || user.displayName || 'Admin';
      const adminAvatarUrl = profile?.avatarUrl || user.photoURL || '';
      const res = await approveSubmissionRecord({
        submission,
        adminUid: user.uid,
        adminName,
        adminAvatarUrl,
        getIdToken,
        onPublishMusicMovie,
      });

      setServerItems((prev) =>
        activeTab === 'history'
          ? prev.map((item) =>
              item.id === submission.id
                ? {
                    ...item,
                    status: 'approved',
                    reviewed_by: user.uid,
                    approved_movie_id: res.approvedMovieId,
                  }
                : item
            )
          : prev.filter((item) => item.id !== submission.id)
      );
      if (previewSubmission?.id === submission.id) {
        setPreviewSubmission(null);
      }
      onNotify(
        submission.type === 'music'
          ? `Approved & published "${submission.title}" to Temple Music!`
          : submission.type === 'movie'
            ? `Approved & published "${submission.title}" to Temple Cinema!`
            : `Approved movie request "${submission.title}" and notified the requester.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to approve submission.');
    } finally {
      setActingId(null);
    }
  };

  const handleReject = async (submission: SubmissionRecord) => {
    if (!user || actingId) return;
    setActingId(submission.id);
    try {
      const adminName = profile?.displayName || user.displayName || 'Admin';
      const adminAvatarUrl = profile?.avatarUrl || user.photoURL || '';
      const reason = rejectReasons[submission.id] || '';
      await rejectSubmissionRecord({
        submission,
        adminUid: user.uid,
        adminName,
        adminAvatarUrl,
        rejectReason: reason,
        getIdToken,
      });

      setRejectDraftOpenId(null);
      setServerItems((prev) =>
        activeTab === 'history'
          ? prev.map((item) =>
              item.id === submission.id
                ? {
                    ...item,
                    status: 'rejected',
                    reviewed_by: user.uid,
                    reject_reason: reason.trim() || 'Declined by administrator.',
                  }
                : item
            )
          : prev.filter((item) => item.id !== submission.id)
      );
      if (previewSubmission?.id === submission.id) {
        setPreviewSubmission(null);
      }
      onNotify(`Declined "${submission.title}" and notified uploader.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reject submission.');
    } finally {
      setActingId(null);
    }
  };

  const handleDelete = async (submission: SubmissionRecord) => {
    if (actingId) return;
    setActingId(submission.id);
    try {
      await deleteSubmissionRecord(submission.id);
      setServerItems((prev) => prev.filter((item) => item.id !== submission.id));
      if (previewSubmission?.id === submission.id) {
        setPreviewSubmission(null);
      }
      onNotify(`Removed "${submission.title}" from submissions.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete submission.');
    } finally {
      setActingId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pending approvals"
      className="fixed inset-0 z-50 flex flex-col bg-[#09090B] text-[#FAFAFA]"
    >
      {/* Sticky Top Bar */}
      <header className="sticky top-0 z-20 border-b border-[#27272A] bg-[#09090B]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-3 sm:px-6 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer shrink-0"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4.5 w-4.5 text-[#E5A93B] shrink-0" />
                <h1 className="font-display text-base sm:text-xl font-bold truncate">
                  Pending approvals
                </h1>
                {totalPendingCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#E41E3F] px-1.5 font-mono text-[11px] font-bold text-white shrink-0">
                    {totalPendingCount > 99 ? '99+' : totalPendingCount}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#A1A1AA] truncate">
                Realtime moderation queue for music uploads &amp; movie requests
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {pushPermission === 'default' && onEnablePushAlerts && (
              <button
                type="button"
                disabled={enablingPush}
                onClick={() => {
                  setEnablingPush(true);
                  void Promise.resolve(onEnablePushAlerts()).finally(() => setEnablingPush(false));
                }}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[#E5A93B]/50 bg-[#E5A93B]/15 px-3 py-1.5 text-xs font-bold text-[#E5A93B] hover:bg-[#E5A93B]/25 disabled:opacity-50 cursor-pointer"
              >
                <Bell className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {enablingPush ? 'Enabling...' : 'Enable Push Alerts'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              aria-label="Refresh pending approvals"
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#111114] px-3 py-1.5 text-xs font-semibold text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCatalogAdmin();
              }}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#E5A93B] px-3 py-1.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Catalog / Upload</span>
              <span className="sm:hidden">Catalog</span>
            </button>
          </div>
        </div>

        {/* 3 Queue Tabs */}
        <div className="mx-auto flex max-w-4xl items-center gap-2 px-3 sm:px-6 pb-3 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('music')}
            className={`min-h-[40px] inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'music'
                ? 'bg-[#E5A93B] text-[#09090B]'
                : 'border border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#E5A93B]/60'
            }`}
          >
            <Music2 className="h-3.5 w-3.5" />
            <span>Music</span>
            {pendingMusicCount > 0 && (
              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E41E3F] px-1.5 font-mono text-[10px] font-bold text-white">
                {pendingMusicCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('movie_request')}
            className={`min-h-[40px] inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'movie_request'
                ? 'bg-[#E5A93B] text-[#09090B]'
                : 'border border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#E5A93B]/60'
            }`}
          >
            <Film className="h-3.5 w-3.5" />
            <span>Movie requests</span>
            {pendingRequestCount > 0 && (
              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E41E3F] px-1.5 font-mono text-[10px] font-bold text-white">
                {pendingRequestCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`min-h-[40px] inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'history'
                ? 'bg-[#E5A93B] text-[#09090B]'
                : 'border border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#E5A93B]/60'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>History</span>
          </button>
        </div>
      </header>

      {/* Queue Body */}
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl px-3 sm:px-6 py-5 space-y-3.5">
          {loadingPage && displayedItems.length === 0 ? (
            <div className="rounded-2xl border border-[#27272A] bg-[#111114] p-10 text-center space-y-2">
              <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#E5A93B]" />
              <p className="text-xs text-[#A1A1AA]">Loading {activeTab.replace('_', ' ')} queue...</p>
            </div>
          ) : displayedItems.length === 0 ? (
            <div className="rounded-2xl border border-[#27272A] bg-[#111114] p-10 text-center space-y-2">
              <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
              <p className="text-sm font-bold text-[#FAFAFA]">
                {activeTab === 'music'
                  ? 'No pending music uploads'
                  : activeTab === 'movie_request'
                    ? 'No pending movie requests'
                    : 'No moderation history yet'}
              </p>
              <p className="text-xs text-[#A1A1AA]">
                {activeTab === 'history'
                  ? 'Approved and rejected submissions will appear here.'
                  : 'New submissions appear here automatically in real time.'}
              </p>
            </div>
          ) : (
            displayedItems.map((sub) => {
              const isMusic = sub.type === 'music';
              const isMovieUpload = sub.type === 'movie';
              const isFocused = focusedSubmissionId === sub.id;
              const isBusy = actingId === sub.id;
              const isRejectOpen = rejectDraftOpenId === sub.id;

              return (
                <article
                  key={sub.id}
                  ref={(el) => {
                    cardRefs.current[sub.id] = el as HTMLDivElement | null;
                  }}
                  className={`rounded-2xl border p-4 transition-all space-y-3 ${
                    isFocused
                      ? 'border-[#E5A93B] bg-[#18150D] ring-2 ring-[#E5A93B]/50'
                      : 'border-[#27272A] bg-[#111114]'
                  }`}
                >
                  {/* Top Row: Uploader + Type + Time */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      {isMusic || (isMovieUpload && sub.cover_url) ? (
                        <img
                          src={sub.cover_url || '/app-icon.jpg'}
                          alt={sub.title}
                          className="h-14 w-14 rounded-xl border border-[#27272A] object-cover shrink-0 bg-[#18181B]"
                        />
                      ) : (
                        <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] shrink-0">
                          <Film className="h-6 w-6 text-[#E5A93B]" />
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#27272A] bg-[#18181B] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#E5A93B]">
                            {isMusic ? (
                              <Music2 className="h-3 w-3" />
                            ) : (
                              <Film className="h-3 w-3" />
                            )}
                            <span>
                              {isMusic ? 'Music' : isMovieUpload ? 'Movie upload' : 'Movie request'}
                            </span>
                          </span>
                          <span className="text-[11px] text-[#71717A]">
                            {formatTime(new Date(sub.created_at_ms).toISOString())}
                          </span>
                        </div>

                        <h2 className="font-display text-base font-bold text-[#FAFAFA] break-words">
                          {sub.title}
                        </h2>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#A1A1AA]">
                          <span className="inline-flex items-center gap-1.5 text-[#D4D4D8]">
                            <UserAvatar
                              name={sub.user_name}
                              avatarUrl={sub.user_avatar}
                              size="sm"
                            />
                            <span className="font-medium">{sub.user_name}</span>
                          </span>
                          {sub.artist_or_year && (
                            <span>· {isMusic ? `Artist: ${sub.artist_or_year}` : `Year: ${sub.artist_or_year}`}</span>
                          )}
                          {sub.music_genre && <span>· {sub.music_genre}</span>}
                          {sub.country && <span>· {sub.country}</span>}
                          {sub.duration && <span>· {sub.duration}</span>}
                          {typeof sub.file_size_bytes === 'number' && sub.file_size_bytes > 0 && (
                            <span className="font-mono text-[11px] text-[#71717A]">
                              · {formatFileSize(sub.file_size_bytes)}
                            </span>
                          )}
                        </div>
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

                  {sub.description && (
                    <p className="text-xs text-[#D4D4D8] leading-relaxed bg-[#0A0A0C] border border-[#27272A]/70 rounded-xl px-3 py-2">
                      {sub.description}
                    </p>
                  )}

                  {sub.status === 'rejected' && sub.reject_reason && (
                    <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                      Reject reason: {sub.reject_reason}
                    </p>
                  )}

                  {/* Inline Music / Video Play Preview */}
                  {isMusic && sub.file_url && (
                    <div className="rounded-xl border border-[#27272A] bg-[#0A0A0C] p-2.5">
                      <audio
                        controls
                        preload="none"
                        src={sub.file_url}
                        className="w-full h-10"
                      />
                    </div>
                  )}

                  {isMovieUpload && sub.file_url && (
                    <div className="rounded-xl border border-[#27272A] bg-[#0A0A0C] p-2.5">
                      <video
                        controls
                        preload="metadata"
                        poster={sub.cover_url || undefined}
                        src={sub.file_url}
                        className="w-full max-h-56 rounded-lg bg-black object-contain"
                      />
                    </div>
                  )}

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewSubmission(sub)}
                        className="min-h-[48px] inline-flex items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#0A0A0C] px-3.5 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                      >
                        <Eye className="h-3.5 w-3.5 text-[#E5A93B]" />
                        <span>Preview</span>
                      </button>

                      {!isMusic && !isMovieUpload && onOpenUploadMovieForRequest && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenUploadMovieForRequest(sub);
                          }}
                          className="min-h-[48px] inline-flex items-center gap-1.5 rounded-xl border border-[#E5A93B]/40 bg-[#E5A93B]/10 px-3.5 py-2 text-xs font-semibold text-[#E5A93B] hover:bg-[#E5A93B]/20 cursor-pointer"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          <span>Upload Movie</span>
                        </button>
                      )}
                    </div>

                    {sub.status === 'pending' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApprove(sub)}
                          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                          <span>Approve</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            setRejectDraftOpenId((prev) => (prev === sub.id ? null : sub.id))
                          }
                          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-red-500/45 bg-red-500/15 px-4 py-2 text-xs font-bold text-red-300 hover:bg-red-500/25 disabled:opacity-50 cursor-pointer"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(sub)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#0A0A0C] px-3 py-1.5 text-xs font-semibold text-[#A1A1AA] hover:border-red-500/50 hover:text-red-300 disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete record</span>
                      </button>
                    )}
                  </div>

                  {/* Optional Reject Reason Drawer */}
                  {isRejectOpen && sub.status === 'pending' && (
                    <div className="rounded-xl border border-red-500/30 bg-[#0A0A0C] p-3 space-y-2.5">
                      <label className="block text-xs font-medium text-[#D4D4D8]">
                        Rejection reason (optional)
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={rejectReasons[sub.id] || ''}
                        onChange={(e) =>
                          setRejectReasons((prev) => ({ ...prev, [sub.id]: e.target.value }))
                        }
                        placeholder="e.g. Audio quality too low, duplicate title, copyright..."
                        className="w-full rounded-xl border border-[#27272A] bg-[#111114] px-3 py-2 text-xs text-[#FAFAFA] focus:border-red-400 focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setRejectDraftOpenId(null)}
                          className="min-h-[38px] rounded-lg border border-[#27272A] px-3 py-1.5 text-xs font-semibold text-[#D4D4D8] hover:bg-[#18181B] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReject(sub)}
                          className="min-h-[38px] rounded-lg bg-red-500 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-red-400 disabled:opacity-50 cursor-pointer"
                        >
                          {isBusy ? 'Rejecting...' : 'Confirm Reject'}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}

          {hasMore && (
            <div className="pt-2 text-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadTabFromServer(activeTab, true, cursor)}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#27272A] bg-[#111114] px-5 py-2 text-xs font-semibold text-[#E5A93B] hover:border-[#E5A93B] disabled:opacity-50 cursor-pointer"
              >
                {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{loadingMore ? 'Loading more...' : 'Load more'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Preview Modal / Drawer */}
      {previewSubmission && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Submission Preview"
          onClick={() => setPreviewSubmission(null)}
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-[#27272A] bg-[#111114] p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#27272A] pb-3">
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1 text-[11px] font-mono uppercase tracking-wider text-[#E5A93B]">
                  {previewSubmission.type === 'music'
                    ? 'Music Submission'
                    : previewSubmission.type === 'movie'
                      ? 'Movie Upload'
                      : 'Movie Request'}
                </span>
                <h3 className="font-display text-lg font-bold text-[#FAFAFA] break-words mt-0.5">
                  {previewSubmission.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewSubmission(null)}
                aria-label="Close preview"
                className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-xl text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex items-center gap-3">
              {(previewSubmission.type === 'music' ||
                (previewSubmission.type === 'movie' && previewSubmission.cover_url)) && (
                <img
                  src={previewSubmission.cover_url || '/app-icon.jpg'}
                  alt={previewSubmission.title}
                  className="h-20 w-20 rounded-xl border border-[#27272A] object-cover shrink-0 bg-[#18181B]"
                />
              )}
              <div className="min-w-0 space-y-1 text-xs">
                <div className="flex items-center gap-2">
                  <UserAvatar
                    name={previewSubmission.user_name}
                    avatarUrl={previewSubmission.user_avatar}
                    size="sm"
                  />
                  <span className="font-semibold text-[#FAFAFA]">
                    {previewSubmission.user_name}
                  </span>
                </div>
                {previewSubmission.artist_or_year && (
                  <p className="text-[#A1A1AA]">
                    {previewSubmission.type === 'music' ? 'Artist' : 'Year'}:{' '}
                    <span className="text-[#FAFAFA]">{previewSubmission.artist_or_year}</span>
                  </p>
                )}
                {previewSubmission.music_genre && (
                  <p className="text-[#A1A1AA]">
                    Genre: <span className="text-[#FAFAFA]">{previewSubmission.music_genre}</span>
                  </p>
                )}
                {previewSubmission.country && (
                  <p className="text-[#A1A1AA]">
                    Country: <span className="text-[#FAFAFA]">{previewSubmission.country}</span>
                  </p>
                )}
                <p className="text-[#71717A]">
                  Submitted {formatTime(new Date(previewSubmission.created_at_ms).toISOString())}
                </p>
              </div>
            </div>

            {previewSubmission.description && (
              <div className="rounded-xl border border-[#27272A] bg-[#0A0A0C] p-3 text-xs text-[#D4D4D8] leading-relaxed">
                {previewSubmission.description}
              </div>
            )}

            {previewSubmission.type === 'music' && previewSubmission.file_url && (
              <div className="rounded-xl border border-[#27272A] bg-[#0A0A0C] p-3 space-y-1.5">
                <p className="text-[11px] font-semibold text-[#A1A1AA]">Audio Preview</p>
                <audio
                  controls
                  preload="none"
                  src={previewSubmission.file_url}
                  className="w-full"
                />
              </div>
            )}

            {previewSubmission.type === 'movie' && previewSubmission.file_url && (
              <div className="rounded-xl border border-[#27272A] bg-[#0A0A0C] p-3 space-y-1.5">
                <p className="text-[11px] font-semibold text-[#A1A1AA]">Video Preview</p>
                <video
                  controls
                  preload="metadata"
                  poster={previewSubmission.cover_url || undefined}
                  src={previewSubmission.file_url}
                  className="w-full max-h-64 rounded-lg bg-black object-contain"
                />
              </div>
            )}

            {previewSubmission.status === 'pending' && (
              <div className="space-y-3 border-t border-[#27272A] pt-3">
                <input
                  type="text"
                  maxLength={300}
                  value={rejectReasons[previewSubmission.id] || ''}
                  onChange={(e) =>
                    setRejectReasons((prev) => ({
                      ...prev,
                      [previewSubmission.id]: e.target.value,
                    }))
                  }
                  placeholder="Optional rejection reason..."
                  className="w-full rounded-xl border border-[#27272A] bg-[#0A0A0C] px-3 py-2 text-xs text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={actingId === previewSubmission.id}
                    onClick={() => void handleApprove(previewSubmission)}
                    className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Approve</span>
                  </button>
                  <button
                    type="button"
                    disabled={actingId === previewSubmission.id}
                    onClick={() => void handleReject(previewSubmission)}
                    className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-500/45 bg-red-500/15 px-4 py-2 text-xs font-bold text-red-300 hover:bg-red-500/25 disabled:opacity-50 cursor-pointer"
                  >
                    <XCircle className="h-4 w-4" />
                    <span>Reject</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
