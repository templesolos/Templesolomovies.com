import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  Clapperboard,
  Film,
  Loader2,
  MessageCircle,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Smile,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  blockUser,
  buildPrivateChatId,
  fetchReelsPage,
  markChatAsRead,
  searchMembersExactFirst,
  sendPrivateMessage,
  softDeletePrivateChatMessage,
  subscribeChatMessages,
  togglePrivateMessageReaction,
  unblockUser,
} from '../services/socialService';
import type {
  MemberProfile,
  Movie,
  PrivateChatMessage,
  PrivateChatThread,
  ReelPost,
} from '../types/cinema';
import { formatTime } from '../utils/format';
import { SafetyReportModal } from './SafetyReportModal';
import { MentionInput } from './social/MentionInput';
import { MentionText } from './social/MentionText';
import { UserAvatar } from './UserAvatar';

export interface ActivePrivateChatPartner {
  chatId: string;
  partner: {
    uid: string;
    displayName: string;
    avatarUrl?: string;
  };
}

interface PrivateChatViewProps {
  movies: Movie[];
  chats: PrivateChatThread[];
  blockedUids: Set<string>;
  selectedChat: ActivePrivateChatPartner | null;
  onSelectChat: (chat: ActivePrivateChatPartner | null) => void;
  onOpenProfile: (uid: string) => void;
  onOpenReelId: (reelId: string) => void;
  onOpenMovieById: (movieId: string) => void;
  onOpenLounge: () => void;
  onRequireAuth: () => void;
  onNotify: (msg: string) => void;
}

const REACTION_EMOJIS = ['❤️', '🔥', '😂', '👍', '😮', '🎬'];
const COMPOSER_EMOJIS = [
  '😀', '😂', '😍', '🔥', '👏', '🙌',
  '🎬', '🍿', '❤️', '💯', '😮', '😢',
  '😎', '🤝', '✨', '🎶', '🥳', '👍',
];

function formatShortRelativeTime(ms: number): string {
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(ms).toLocaleDateString();
}

export function PrivateChatView({
  movies,
  chats,
  blockedUids,
  selectedChat,
  onSelectChat,
  onOpenProfile,
  onOpenReelId,
  onOpenMovieById,
  onOpenLounge,
  onRequireAuth,
  onNotify,
}: PrivateChatViewProps) {
  const { user, profile, isAdmin, authReady } = useAuth();
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [searchText, setSearchText] = useState('');

  const [messages, setMessages] = useState<PrivateChatMessage[]>([]);
  const [optimisticMessages, setOptimisticMessages] = useState<PrivateChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);

  const [reactionTargetId, setReactionTargetId] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachTab, setAttachTab] = useState<'movie' | 'reel'>('movie');
  const [attachSearch, setAttachSearch] = useState('');
  const [reelsForShare, setReelsForShare] = useState<ReelPost[]>([]);
  const [loadingReels, setLoadingReels] = useState(false);

  const [reportTarget, setReportTarget] = useState<boolean>(false);
  const [blockBusy, setBlockBusy] = useState(false);

  const longPressTimerRef = useRef<number | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!authReady || !user) return;
    let active = true;
    const trimmed = searchText.trim();
    const delayMs = trimmed ? 300 : 0;
    setLoadingMembers(true);
    const timerId = window.setTimeout(() => {
      void searchMembersExactFirst(trimmed, 50)
        .then((list) => {
          if (active) setMembers(list);
        })
        .catch(() => {
          if (active) setMembers([]);
        })
        .finally(() => {
          if (active) setLoadingMembers(false);
        });
    }, delayMs);
    return () => {
      active = false;
      window.clearTimeout(timerId);
    };
  }, [authReady, user, searchText]);

  const activeChatId = selectedChat?.chatId || null;
  const activePartner = selectedChat?.partner || null;
  const isPartnerBlocked = Boolean(activePartner && blockedUids.has(activePartner.uid));

  const memberUsernameByUid = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of members) {
      if (m.username) map[m.uid] = m.username;
    }
    return map;
  }, [members]);

  useEffect(() => {
    if (!user || !activeChatId) {
      setMessages([]);
      setOptimisticMessages([]);
      setLoadingMessages(false);
      setMessagesError(null);
      return;
    }
    setLoadingMessages(true);
    setMessagesError(null);
    setReactionTargetId(null);
    const unsub = subscribeChatMessages(
      activeChatId,
      user.uid,
      (list) => {
        setMessages(list);
        setLoadingMessages(false);
        setMessagesError(null);
        setOptimisticMessages((prev) =>
          prev.filter(
            (opt) =>
              !list.some(
                (real) =>
                  real.senderUid === opt.senderUid &&
                  real.text === opt.text &&
                  Math.abs(real.createdAtMs - opt.createdAtMs) < 15_000
              )
          )
        );
        void markChatAsRead(activeChatId, user.uid).catch(() => {});
      },
      () => {
        setLoadingMessages(false);
        setMessagesError('Connection lost, retrying');
      }
    );
    return () => unsub();
  }, [user, activeChatId, retryTick]);

  const renderedMessages = useMemo(
    () => [...messages, ...optimisticMessages].sort((a, b) => a.createdAtMs - b.createdAtMs),
    [messages, optimisticMessages]
  );

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [renderedMessages.length, activeChatId]);

  useEffect(() => {
    if (!attachOpen || attachTab !== 'reel' || reelsForShare.length > 0) return;
    setLoadingReels(true);
    void fetchReelsPage({ pageSize: 10 })
      .then((res) => setReelsForShare(res.reels))
      .catch(() => setReelsForShare([]))
      .finally(() => setLoadingReels(false));
  }, [attachOpen, attachTab, reelsForShare.length]);

  useEffect(() => {
    const closeReaction = () => setReactionTargetId(null);
    if (!reactionTargetId) return;
    const id = window.setTimeout(() => {
      window.addEventListener('click', closeReaction, { once: true });
    }, 50);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('click', closeReaction);
    };
  }, [reactionTargetId]);

  const visibleThreads = useMemo(() => {
    if (!user) return [];
    const q = searchText.trim().toLowerCase();
    return chats
      .map((thread) => {
        const partnerUid = thread.participants.find((id) => id !== user.uid) || '';
        const partnerName = thread.participantNames[partnerUid] || 'Member';
        const partnerAvatar = thread.participantAvatars[partnerUid] || '';
        const unread = thread.unreadCounts[user.uid] || 0;
        return { thread, partnerUid, partnerName, partnerAvatar, unread };
      })
      .filter((item) => item.partnerUid && !blockedUids.has(item.partnerUid))
      .filter((item) => !q || item.partnerName.toLowerCase().includes(q));
  }, [user, chats, blockedUids, searchText]);

  const directoryMembers = useMemo(() => {
    if (!user) return [];
    const existingPartnerUids = new Set(visibleThreads.map((t) => t.partnerUid));
    const q = searchText.trim().toLowerCase();
    return members
      .filter((m) => m.uid !== user.uid && !blockedUids.has(m.uid))
      .filter((m) => !existingPartnerUids.has(m.uid) || Boolean(q))
      .filter(
        (m) =>
          !q ||
          m.displayName.toLowerCase().includes(q) ||
          m.username.toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [user, members, visibleThreads, blockedUids, searchText]);

  const filteredMovies = useMemo(() => {
    const q = attachSearch.trim().toLowerCase();
    return movies
      .filter(
        (m) =>
          !q ||
          m.title.toLowerCase().includes(q) ||
          m.genre.toLowerCase().includes(q)
      )
      .slice(0, 24);
  }, [movies, attachSearch]);

  const filteredReels = useMemo(() => {
    const q = attachSearch.trim().toLowerCase();
    return reelsForShare
      .filter((r) => !blockedUids.has(r.authorUid))
      .filter(
        (r) =>
          !q ||
          r.caption.toLowerCase().includes(q) ||
          r.authorName.toLowerCase().includes(q) ||
          (r.movieTitle || '').toLowerCase().includes(q)
      );
  }, [reelsForShare, blockedUids, attachSearch]);

  if (!user) {
    return (
      <section className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <div className="rounded-2xl border border-[#27272A] bg-[#111114] p-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E5A93B]/30 bg-[#E5A93B]/10">
            <MessageCircle className="h-7 w-7 text-[#E5A93B]" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#FAFAFA]">
            Private Member Chat
          </h1>
          <p className="mt-2 text-sm text-[#A1A1AA] max-w-md mx-auto">
            Log in or sign up to send real-time 1:1 messages, share movies &amp; reels with friends, and react to messages.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onRequireAuth}
              className="min-h-[44px] rounded-xl bg-[#E5A93B] px-5 py-2.5 text-sm font-semibold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
            >
              Log In / Sign Up
            </button>
            <button
              type="button"
              onClick={onOpenLounge}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#27272A] bg-[#18181B] px-5 py-2.5 text-sm font-medium text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
            >
              <Users className="h-4 w-4 text-[#E5A93B]" />
              <span>Open Community Lounge</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  const openThreadWithMember = (partner: {
    uid: string;
    displayName: string;
    avatarUrl?: string;
  }) => {
    const { chatId } = buildPrivateChatId(user.uid, partner.uid);
    onSelectChat({ chatId, partner });
  };

  const handleSendText = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activePartner || isPartnerBlocked || sending || !activeChatId) return;
    const clean = draftText.trim();
    if (!clean) return;

    const clientId = `pcli_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const optimisticMsg: PrivateChatMessage = {
      messageId: clientId,
      clientId,
      chatId: activeChatId,
      participantA: [user.uid, activePartner.uid].sort()[0],
      participantB: [user.uid, activePartner.uid].sort()[1],
      participants: [user.uid, activePartner.uid].sort(),
      senderUid: user.uid,
      senderName: profile?.displayName || user.displayName || 'Member',
      senderUsername: profile?.username || undefined,
      text: clean,
      messageType: 'text',
      reactions: {},
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
      optimistic: true,
      failed: false,
    };

    setOptimisticMessages((prev) => [...prev, optimisticMsg]);
    setSending(true);
    setDraftText('');
    setEmojiPickerOpen(false);
    try {
      await sendPrivateMessage({
        sender: {
          uid: user.uid,
          displayName: profile?.displayName || user.displayName || 'Member',
          username: profile?.username,
          avatarUrl: profile?.avatarUrl || '',
        },
        recipient: activePartner,
        text: clean,
        messageType: 'text',
      });
    } catch {
      setOptimisticMessages((prev) =>
        prev.map((m) => (m.clientId === clientId ? { ...m, optimistic: false, failed: true } : m))
      );
      onNotify('Unable to send message right now.');
    } finally {
      setSending(false);
    }
  };

  const handleRetryFailedMessage = async (msg: PrivateChatMessage) => {
    if (!activePartner || isPartnerBlocked) return;
    setOptimisticMessages((prev) =>
      prev.map((m) => (m.messageId === msg.messageId ? { ...m, optimistic: true, failed: false } : m))
    );
    try {
      await sendPrivateMessage({
        sender: {
          uid: user.uid,
          displayName: profile?.displayName || user.displayName || 'Member',
          username: profile?.username,
          avatarUrl: profile?.avatarUrl || '',
        },
        recipient: activePartner,
        text: msg.text,
        messageType: 'text',
      });
    } catch {
      setOptimisticMessages((prev) =>
        prev.map((m) => (m.messageId === msg.messageId ? { ...m, optimistic: false, failed: true } : m))
      );
      onNotify('Still unable to send message.');
    }
  };

  const handleDeletePrivateMessage = async (msg: PrivateChatMessage) => {
    if (!activeChatId) return;
    try {
      await softDeletePrivateChatMessage(activeChatId, msg.messageId);
    } catch {
      onNotify('Could not delete message.');
    }
  };

  const handleShareMovieIntoChat = async (movie: Movie) => {
    if (!activePartner || isPartnerBlocked || sending) return;
    setSending(true);
    setAttachOpen(false);
    try {
      await sendPrivateMessage({
        sender: {
          uid: user.uid,
          displayName: profile?.displayName || user.displayName || 'Member',
          username: profile?.username,
          avatarUrl: profile?.avatarUrl || '',
        },
        recipient: activePartner,
        text: `Check out ${movie.title}`,
        messageType: 'movie',
        sharedMovie: {
          movieId: movie.id,
          title: movie.title,
          posterUrl: movie.posterUrl || '/app-icon.jpg',
          genre: movie.genre,
          year: movie.year,
          quality: movie.quality,
        },
      });
    } catch {
      onNotify('Could not share movie into chat.');
    } finally {
      setSending(false);
    }
  };

  const handleShareReelIntoChat = async (reel: ReelPost) => {
    if (!activePartner || isPartnerBlocked || sending) return;
    setSending(true);
    setAttachOpen(false);
    try {
      await sendPrivateMessage({
        sender: {
          uid: user.uid,
          displayName: profile?.displayName || user.displayName || 'Member',
          avatarUrl: profile?.avatarUrl || '',
        },
        recipient: activePartner,
        text: reel.caption ? reel.caption.slice(0, 140) : 'Watch this reel',
        messageType: 'reel',
        sharedReel: {
          reelId: reel.reelId,
          authorUid: reel.authorUid,
          authorName: reel.authorName,
          caption: reel.caption,
          videoUrl: reel.videoUrl,
        },
      });
    } catch {
      onNotify('Could not share reel into chat.');
    } finally {
      setSending(false);
    }
  };

  const handleToggleReaction = async (msg: PrivateChatMessage, emoji: string) => {
    if (!activeChatId) return;
    setReactionTargetId(null);
    await togglePrivateMessageReaction({
      chatId: activeChatId,
      message: msg,
      myUid: user.uid,
      emoji,
    }).catch(() => {});
  };

  const handleToggleBlockPartner = async () => {
    if (!activePartner || blockBusy) return;
    setBlockBusy(true);
    try {
      if (isPartnerBlocked) {
        await unblockUser(user.uid, activePartner.uid);
        onNotify(`Unblocked ${activePartner.displayName}.`);
      } else {
        await blockUser(user.uid, activePartner.uid);
        onNotify(`Blocked ${activePartner.displayName}.`);
      }
    } finally {
      setBlockBusy(false);
    }
  };

  const startLongPress = (messageId: string) => {
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      setReactionTargetId(messageId);
    }, 450);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  return (
    <section
      id="private-chat-view"
      className="mx-auto max-w-[1440px] px-2 sm:px-6 lg:px-8 py-3 sm:py-6"
    >
      <div className="flex h-[calc(100dvh-148px)] lg:h-[calc(100dvh-120px)] min-h-[480px] overflow-hidden rounded-2xl border border-[#27272A] bg-[#111114] shadow-2xl">
        {/* LEFT PANE: INBOX & MEMBER DIRECTORY */}
        <aside
          className={`${
            selectedChat ? 'hidden lg:flex' : 'flex'
          } w-full lg:w-[360px] shrink-0 flex-col border-r border-[#27272A] bg-[#09090B]`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#27272A] px-4 py-3.5">
            <div>
              <h1 className="font-display text-lg font-bold text-[#FAFAFA]">Messages</h1>
              <p className="text-[11px] text-[#71717A]">1:1 private encrypted Firestore chat</p>
            </div>
            <button
              type="button"
              onClick={onOpenLounge}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-1.5 text-[11px] font-medium text-[#E5A93B] hover:border-[#E5A93B] cursor-pointer"
            >
              <Users className="h-3.5 w-3.5" />
              <span>Lounge</span>
            </button>
          </div>

          <div className="p-3 border-b border-[#27272A]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#71717A]" />
              <input
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search chats or find members..."
                className="w-full rounded-xl border border-[#27272A] bg-[#111114] py-2 pl-9 pr-3 text-xs sm:text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#27272A]/50">
            {visibleThreads.length > 0 && (
              <div>
                <p className="px-4 py-2 text-[10px] font-mono uppercase tracking-wider text-[#71717A]">
                  Recent Chats
                </p>
                {visibleThreads.map((item) => {
                  const isActive = activeChatId === item.thread.chatId;
                  return (
                    <button
                      key={item.thread.chatId}
                      type="button"
                      onClick={() =>
                        onSelectChat({
                          chatId: item.thread.chatId,
                          partner: {
                            uid: item.partnerUid,
                            displayName: item.partnerName,
                            avatarUrl: item.partnerAvatar,
                          },
                        })
                      }
                      className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                        isActive ? 'bg-[#E5A93B]/10 border-l-2 border-[#E5A93B]' : 'hover:bg-[#18181B]'
                      }`}
                    >
                      <UserAvatar
                        name={item.partnerName}
                        avatarUrl={item.partnerAvatar}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-[#FAFAFA]">
                            {item.partnerName}
                          </span>
                          <span className="text-[10px] text-[#71717A] shrink-0">
                            {formatShortRelativeTime(item.thread.lastMessageAtMs)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span
                            className={`truncate text-xs ${
                              item.unread > 0 ? 'font-semibold text-[#FAFAFA]' : 'text-[#A1A1AA]'
                            }`}
                          >
                            {item.thread.lastSenderUid === user.uid ? 'You: ' : ''}
                            {item.thread.lastMessageText || 'Say hello'}
                          </span>
                          {item.unread > 0 && (
                            <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#E5A93B] px-1.5 font-mono text-[10px] font-bold text-[#09090B] shrink-0">
                              {item.unread > 99 ? '99+' : item.unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            <div>
              <p className="px-4 py-2 text-[10px] font-mono uppercase tracking-wider text-[#71717A]">
                Start New Chat
              </p>
              {loadingMembers ? (
                <div className="flex items-center justify-center py-6 text-xs text-[#71717A]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#E5A93B] mr-2" />
                  Loading members...
                </div>
              ) : directoryMembers.length === 0 ? (
                <p className="px-4 py-4 text-xs text-[#71717A]">
                  No other members matched your search.
                </p>
              ) : (
                directoryMembers.map((member) => (
                  <button
                    key={member.uid}
                    type="button"
                    onClick={() =>
                      openThreadWithMember({
                        uid: member.uid,
                        displayName: member.displayName,
                        avatarUrl: member.avatarUrl,
                      })
                    }
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[#18181B] transition-colors cursor-pointer"
                  >
                    <UserAvatar
                      name={member.displayName}
                      avatarUrl={member.avatarUrl}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs sm:text-sm font-medium text-[#FAFAFA]">
                        {member.displayName}
                      </p>
                      <p className="truncate text-[11px] font-mono text-[#71717A]">
                        @{member.username}
                      </p>
                    </div>
                    <span className="rounded-lg border border-[#27272A] px-2.5 py-1 text-[11px] text-[#E5A93B] shrink-0">
                      Message
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </aside>

        {/* RIGHT PANE: ACTIVE 1:1 CONVERSATION */}
        <div
          className={`${
            selectedChat ? 'flex' : 'hidden lg:flex'
          } flex-1 flex-col bg-[#111114] min-w-0`}
        >
          {!activePartner ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#27272A] bg-[#09090B]">
                <MessageSquare className="h-6 w-6 text-[#E5A93B]" />
              </div>
              <h2 className="font-display text-lg font-bold text-[#FAFAFA]">
                Select a conversation
              </h2>
              <p className="mt-1.5 max-w-sm text-xs sm:text-sm text-[#A1A1AA]">
                Choose a chat from your inbox or pick any Temple Cinema member on the left to start messaging.
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="flex items-center justify-between gap-3 border-b border-[#27272A] bg-[#09090B] px-3 sm:px-5 py-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelectChat(null)}
                    aria-label="Back to inbox"
                    className="lg:hidden flex h-9 w-9 items-center justify-center rounded-lg border border-[#27272A] text-[#FAFAFA] hover:bg-[#18181B] cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenProfile(activePartner.uid)}
                    className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
                  >
                    <UserAvatar
                      name={activePartner.displayName}
                      avatarUrl={activePartner.avatarUrl}
                      size="md"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#FAFAFA] group-hover:text-[#E5A93B] transition-colors">
                        {activePartner.displayName}
                      </p>
                      <p className="text-[11px] text-[#71717A] truncate">
                        {memberUsernameByUid[activePartner.uid]
                          ? `@${memberUsernameByUid[activePartner.uid]} · Tap to view profile`
                          : 'Tap to view profile'}
                      </p>
                    </div>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setReportTarget(true)}
                    title="Report conversation"
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#27272A] bg-[#18181B] px-2.5 py-1.5 text-xs text-[#D4D4D8] hover:border-amber-500/40 hover:text-amber-300 cursor-pointer"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Report</span>
                  </button>
                  <button
                    type="button"
                    disabled={blockBusy}
                    onClick={() => void handleToggleBlockPartner()}
                    title={isPartnerBlocked ? 'Unblock user' : 'Block user'}
                    className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer ${
                      isPartnerBlocked
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-[#27272A] bg-[#18181B] text-red-300 hover:border-red-500/40'
                    }`}
                  >
                    {isPartnerBlocked ? (
                      <>
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Unblock</span>
                      </>
                    ) : (
                      <>
                        <Ban className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Block</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Message Feed */}
              <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 space-y-3 select-none sm:select-text">
                {messagesError && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-xs text-amber-200">
                    <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                      <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                      <span className="truncate">{messagesError}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setRetryTick((t) => t + 1)}
                      className="min-h-[48px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-[#09090B] text-xs font-semibold text-amber-300 hover:bg-amber-950/60 cursor-pointer shrink-0"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Retry</span>
                    </button>
                  </div>
                )}

                {loadingMessages ? (
                  <div className="flex items-center justify-center py-12 text-xs text-[#71717A]">
                    <Loader2 className="h-4 w-4 animate-spin text-[#E5A93B] mr-2" />
                    Loading messages...
                  </div>
                ) : renderedMessages.length === 0 && !messagesError ? (
                  <div className="py-12 text-center text-xs text-[#71717A]">
                    No messages yet. Say hi or share a movie or reel!
                  </div>
                ) : (
                  renderedMessages.map((msg) => {
                    const isMine = msg.senderUid === user.uid;
                    const canDelete = Boolean(
                      (isMine || isAdmin) && !msg.deleted && !msg.optimistic && !msg.failed
                    );
                    const reactionEntries = Object.entries(msg.reactions || {}).filter(
                      ([, uids]) => uids.length > 0
                    );
                    const showReactionBar = reactionTargetId === msg.messageId;

                    return (
                      <div
                        key={msg.messageId}
                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        <div className="group relative max-w-[85%] sm:max-w-[70%]">
                          {showReactionBar && !msg.optimistic && !msg.deleted && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className={`mb-1.5 flex items-center gap-1 rounded-full border border-[#27272A] bg-[#09090B] px-2 py-1 shadow-xl ${
                                isMine ? 'justify-end' : 'justify-start'
                              }`}
                            >
                              {REACTION_EMOJIS.map((emoji) => {
                                const reacted = msg.reactions[emoji]?.includes(user.uid);
                                return (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => void handleToggleReaction(msg, emoji)}
                                    className={`flex h-8 w-8 items-center justify-center rounded-full text-base transition-transform hover:scale-110 cursor-pointer ${
                                      reacted ? 'bg-[#E5A93B]/25' : 'hover:bg-[#18181B]'
                                    }`}
                                  >
                                    {emoji}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          <div
                            onTouchStart={() => !msg.optimistic && startLongPress(msg.messageId)}
                            onTouchEnd={cancelLongPress}
                            onTouchMove={cancelLongPress}
                            onContextMenu={(e) => {
                              if (msg.optimistic) return;
                              e.preventDefault();
                              setReactionTargetId(msg.messageId);
                            }}
                            className={`rounded-2xl px-3.5 py-2.5 text-sm shadow-sm ${
                              msg.optimistic ? 'opacity-75' : ''
                            } ${
                              isMine
                                ? 'bg-[#E5A93B] text-[#09090B] rounded-br-sm'
                                : 'border border-[#27272A] bg-[#18181B] text-[#FAFAFA] rounded-bl-sm'
                            }`}
                          >
                            {!isMine && msg.senderUsername && (
                              <p className="mb-0.5 text-[10px] font-mono text-[#E5A93B]">
                                @{msg.senderUsername}
                              </p>
                            )}

                            {msg.messageType === 'movie' && msg.sharedMovie && !msg.deleted && (
                              <button
                                type="button"
                                onClick={() => onOpenMovieById(msg.sharedMovie!.movieId)}
                                className={`mb-2 flex w-full items-center gap-2.5 rounded-xl border p-2 text-left cursor-pointer ${
                                  isMine
                                    ? 'border-[#09090B]/20 bg-[#09090B]/10 hover:bg-[#09090B]/15'
                                    : 'border-[#27272A] bg-[#09090B] hover:border-[#E5A93B]'
                                }`}
                              >
                                <img
                                  src={msg.sharedMovie.posterUrl || '/app-icon.jpg'}
                                  alt={msg.sharedMovie.title}
                                  className="h-12 w-9 rounded object-cover shrink-0 bg-[#18181B]"
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="text-[10px] font-mono uppercase tracking-wider opacity-80 flex items-center gap-1">
                                    <Film className="h-3 w-3 shrink-0" />
                                    Shared Movie
                                  </p>
                                  <p className="truncate text-xs font-bold">
                                    {msg.sharedMovie.title}
                                  </p>
                                  <p className="text-[11px] opacity-80">
                                    {msg.sharedMovie.genre} · {msg.sharedMovie.year}
                                  </p>
                                </div>
                              </button>
                            )}

                            {msg.messageType === 'reel' && msg.sharedReel && !msg.deleted && (
                              <button
                                type="button"
                                onClick={() => onOpenReelId(msg.sharedReel!.reelId)}
                                className={`mb-2 flex w-full items-center gap-2.5 rounded-xl border p-2 text-left cursor-pointer ${
                                  isMine
                                    ? 'border-[#09090B]/20 bg-[#09090B]/10 hover:bg-[#09090B]/15'
                                    : 'border-[#27272A] bg-[#09090B] hover:border-[#E5A93B]'
                                }`}
                              >
                                <div className="flex h-12 w-9 items-center justify-center rounded bg-[#18181B] text-[#E5A93B] shrink-0 border border-[#27272A]">
                                  <Clapperboard className="h-4 w-4" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="text-[10px] font-mono uppercase tracking-wider opacity-80">
                                    Shared Reel · @{msg.sharedReel.authorName}
                                  </p>
                                  <p className="truncate text-xs font-semibold">
                                    {msg.sharedReel.caption || 'Tap to watch reel'}
                                  </p>
                                </div>
                              </button>
                            )}

                            {msg.deleted ? (
                              <p
                                className={`italic text-xs ${
                                  isMine ? 'text-[#09090B]/70' : 'text-[#71717A]'
                                }`}
                              >
                                [Message deleted]
                              </p>
                            ) : msg.text ? (
                              <p className="whitespace-pre-wrap break-words leading-relaxed">
                                <MentionText text={msg.text} />
                              </p>
                            ) : null}

                            <div className="mt-1 flex items-center justify-end gap-2">
                              <span
                                className={`text-[10px] ${
                                  isMine ? 'text-[#09090B]/70' : 'text-[#71717A]'
                                }`}
                              >
                                {msg.optimistic
                                  ? 'Sending...'
                                  : msg.failed
                                    ? 'Failed'
                                    : formatTime(new Date(msg.createdAtMs).toISOString())}
                              </span>
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeletePrivateMessage(msg)}
                                  aria-label="Delete message"
                                  className={`opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer ${
                                    isMine ? 'text-[#09090B]/80 hover:text-red-800' : 'text-[#A1A1AA] hover:text-red-400'
                                  }`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {!msg.optimistic && !msg.deleted && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setReactionTargetId((prev) =>
                                      prev === msg.messageId ? null : msg.messageId
                                    );
                                  }}
                                  aria-label="React to message"
                                  className={`opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer ${
                                    isMine ? 'text-[#09090B]' : 'text-[#A1A1AA]'
                                  }`}
                                >
                                  <Smile className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {msg.failed && (
                            <button
                              type="button"
                              onClick={() => void handleRetryFailedMessage(msg)}
                              className="mt-1 inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-950/40 px-2.5 py-1 text-[11px] font-semibold text-red-300 hover:bg-red-950/70 cursor-pointer"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Failed · Tap to retry</span>
                            </button>
                          )}

                          {reactionEntries.length > 0 && (
                            <div
                              className={`mt-1 flex flex-wrap gap-1 ${
                                isMine ? 'justify-end' : 'justify-start'
                              }`}
                            >
                              {reactionEntries.map(([emoji, uids]) => {
                                const mine = uids.includes(user.uid);
                                return (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => void handleToggleReaction(msg, emoji)}
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs cursor-pointer ${
                                      mine
                                        ? 'border-[#E5A93B] bg-[#E5A93B]/15 text-[#E5A93B]'
                                        : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8]'
                                    }`}
                                  >
                                    <span>{emoji}</span>
                                    <span className="font-mono text-[10px]">{uids.length}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              {isPartnerBlocked ? (
                <div className="border-t border-[#27272A] bg-[#09090B] px-4 py-3 text-center text-xs text-[#A1A1AA]">
                  You blocked {activePartner.displayName}. Unblock them above to send messages.
                </div>
              ) : (
                <div className="relative border-t border-[#27272A] bg-[#09090B] px-3 sm:px-4 py-2.5">
                  {emojiPickerOpen && (
                    <div className="absolute bottom-full left-3 mb-2 z-30 w-64 rounded-xl border border-[#27272A] bg-[#111114] p-2.5 shadow-2xl">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[11px] font-medium text-[#A1A1AA]">Emojis</span>
                        <button
                          type="button"
                          onClick={() => setEmojiPickerOpen(false)}
                          className="text-[#71717A] hover:text-[#FAFAFA] cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-6 gap-1">
                        {COMPOSER_EMOJIS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => setDraftText((prev) => prev + emoji)}
                            className="flex h-9 items-center justify-center rounded-lg text-lg hover:bg-[#18181B] cursor-pointer"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <form onSubmit={handleSendText} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAttachOpen(true);
                        setAttachSearch('');
                      }}
                      title="Share movie or reel into chat"
                      aria-label="Share movie or reel"
                      className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] text-[#E5A93B] hover:border-[#E5A93B] cursor-pointer shrink-0"
                    >
                      <Plus className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setEmojiPickerOpen((prev) => !prev)}
                      title="Insert emoji"
                      aria-label="Insert emoji"
                      className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#E5A93B] cursor-pointer shrink-0"
                    >
                      <Smile className="h-4 w-4" />
                    </button>

                    <MentionInput
                      value={draftText}
                      onChange={setDraftText}
                      maxLength={1000}
                      placeholder="Message (type @ to mention)..."
                      ariaLabel="Message"
                      placement="top"
                      className="w-full min-h-[48px] rounded-xl border border-[#27272A] bg-[#111114] px-3.5 py-2.5 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                    />

                    <button
                      type="submit"
                      disabled={sending || !draftText.trim()}
                      className="flex h-12 items-center justify-center gap-1.5 rounded-xl bg-[#E5A93B] px-4 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      {sending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                      <span className="hidden sm:inline">Send</span>
                    </button>
                  </form>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Share Movie or Reel Attachment Modal */}
      {attachOpen && activePartner && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm"
          onClick={() => setAttachOpen(false)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#27272A] bg-[#111114] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#27272A] px-4 py-3">
              <h3 className="font-display text-sm font-bold text-[#FAFAFA]">
                Share to {activePartner.displayName}
              </h3>
              <button
                type="button"
                onClick={() => setAttachOpen(false)}
                className="rounded-lg p-1.5 text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex border-b border-[#27272A] p-1.5 gap-1.5 bg-[#09090B]">
              <button
                type="button"
                onClick={() => setAttachTab('movie')}
                className={`flex-1 rounded-lg py-2 text-xs font-semibold cursor-pointer ${
                  attachTab === 'movie'
                    ? 'bg-[#E5A93B] text-[#09090B]'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                }`}
              >
                Movies ({movies.length})
              </button>
              <button
                type="button"
                onClick={() => setAttachTab('reel')}
                className={`flex-1 rounded-lg py-2 text-xs font-semibold cursor-pointer ${
                  attachTab === 'reel'
                    ? 'bg-[#E5A93B] text-[#09090B]'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                }`}
              >
                Reels
              </button>
            </div>

            <div className="p-3 border-b border-[#27272A]">
              <input
                type="search"
                value={attachSearch}
                onChange={(e) => setAttachSearch(e.target.value)}
                placeholder={attachTab === 'movie' ? 'Search movies...' : 'Search reels...'}
                className="w-full rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#27272A]/60">
              {attachTab === 'movie' ? (
                filteredMovies.map((movie) => (
                  <button
                    key={movie.id}
                    type="button"
                    onClick={() => void handleShareMovieIntoChat(movie)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[#18181B] cursor-pointer"
                  >
                    <img
                      src={movie.posterUrl || '/app-icon.jpg'}
                      alt={movie.title}
                      className="h-12 w-9 rounded object-cover bg-[#18181B] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-[#FAFAFA]">{movie.title}</p>
                      <p className="text-[11px] text-[#71717A]">
                        {movie.genre} · {movie.year} · {movie.quality}
                      </p>
                    </div>
                    <Check className="h-4 w-4 text-[#E5A93B] shrink-0" />
                  </button>
                ))
              ) : loadingReels ? (
                <div className="py-10 text-center text-xs text-[#71717A]">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-[#E5A93B] mb-2" />
                  Loading reels...
                </div>
              ) : filteredReels.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#71717A]">No reels found.</p>
              ) : (
                filteredReels.map((reel) => (
                  <button
                    key={reel.reelId}
                    type="button"
                    onClick={() => void handleShareReelIntoChat(reel)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[#18181B] cursor-pointer"
                  >
                    <div className="flex h-12 w-9 items-center justify-center rounded border border-[#27272A] bg-[#09090B] text-[#E5A93B] shrink-0">
                      <Clapperboard className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-[#FAFAFA]">
                        {reel.caption || 'Cinema Reel'}
                      </p>
                      <p className="truncate text-[11px] text-[#71717A]">
                        by {reel.authorName}
                        {reel.movieTitle ? ` · ${reel.movieTitle}` : ''}
                      </p>
                    </div>
                    <Send className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Report Modal */}
      {activePartner && activeChatId && (
        <SafetyReportModal
          isOpen={reportTarget}
          reporterUid={user.uid}
          targetType="user"
          targetId={activeChatId}
          targetAuthorUid={activePartner.uid}
          targetLabel={activePartner.displayName}
          onClose={() => setReportTarget(false)}
          onSubmitted={() => onNotify('Report submitted for safety review.')}
        />
      )}
    </section>
  );
}
