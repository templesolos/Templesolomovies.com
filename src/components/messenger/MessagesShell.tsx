import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clapperboard,
  Film,
  ImagePlus,
  Loader2,
  MessageCircle,
  Phone,
  PhoneMissed,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Smile,
  Sparkles,
  Trash2,
  Users,
  Video,
  X,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useCall } from '../../contexts/CallContext';
import {
  enableCallNotifications,
  getPushDiagnosticsSnapshot,
  subscribePushDiagnostics,
  type PushDiagnosticsSnapshot,
} from '../../services/pushNotificationsService';
import {
  buildPairId,
  CHAT_REACTION_EMOJIS,
  createGroupConversation,
  formatActiveAgo,
  markConversationSeen,
  markGroupConversationRead,
  sendConversationMessage,
  sendGroupMessage,
  setConversationTyping,
  softDeleteConversationMessage,
  softDeleteGroupMessage,
  subscribeConversationMessages,
  subscribeGroupMessages,
  subscribeMyGroupConversations,
  toggleConversationReaction,
  toggleGroupMessageReaction,
  updateMyNote,
  uploadMessengerMedia,
} from '../../services/messengerService';
import type {
  CallMode,
  Conversation,
  ConversationMessage,
  Friendship,
  GroupConversation,
  GroupMessage,
  MessengerUser,
  Movie,
  UserStatus,
} from '../../types/cinema';
import { formatTime } from '../../utils/format';
import { uploadVoiceNoteBlob } from '../../utils/voiceNoteAudio';
import { MediaPermissionModal } from '../calls/MediaPermissionModal';
import { MentionInput } from '../social/MentionInput';
import { MentionText } from '../social/MentionText';
import { UserAvatar } from '../UserAvatar';
import { FriendsPanel } from './FriendsPanel';
import { MessagesSettingsModal } from './MessagesSettingsModal';
import { StatusCreatorModal } from './StatusCreatorModal';
import { StatusViewerModal, type StatusGroup } from './StatusViewerModal';
import { VoiceNoteBubble } from './VoiceNoteBubble';
import { VoiceNoteRecorderBar, type RecordedVoiceNote } from './VoiceNoteRecorderBar';

export interface ActiveMessengerPartner {
  uid: string;
  displayName: string;
  avatarUrl?: string;
}

interface MessagesShellProps {
  movies: Movie[];
  friendships: Friendship[];
  conversations: Conversation[];
  groupConversations?: GroupConversation[];
  statuses: UserStatus[];
  myMessengerUser: MessengerUser | null;
  friendPresenceMap: Record<string, MessengerUser>;
  blockedUids: Set<string>;
  notificationsEnabled: boolean;
  selectedPartner: ActiveMessengerPartner | null;
  initialTab?: 'inbox' | 'friends';
  onSelectPartner: (partner: ActiveMessengerPartner | null) => void;
  onToggleNotifications: (enabled: boolean) => void;
  onBack: () => void;
  onOpenReels: () => void;
  onOpenMovieById: (movieId: string) => void;
  onOpenReelId: (reelId: string) => void;
  onOpenProfile: (uid: string) => void;
  onStartWatchParty: () => void;
  onRequireAuth: () => void;
  onNotify: (msg: string) => void;
}

const COMPOSER_EMOJIS = ['😂', '❤️', '🔥', '😍', '👏', '🎬', '🍿', '🙌', '😭', '👍', '✨', '😎'];

function isEmojiOnly(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 12) return false;
  return /^[\p{Emoji}\u200d\ufe0f\s]+$/u.test(trimmed) && !/[0-9a-zA-Z]/.test(trimmed);
}

function formatMessageDivider(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) {
    return timeStr;
  }
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${timeStr}`;
}

export function MessagesShell({
  movies,
  friendships,
  conversations,
  groupConversations: propGroupConversations,
  statuses,
  myMessengerUser,
  friendPresenceMap,
  blockedUids,
  notificationsEnabled,
  selectedPartner,
  initialTab = 'inbox',
  onSelectPartner,
  onToggleNotifications,
  onBack,
  onOpenReels,
  onOpenMovieById,
  onOpenReelId,
  onOpenProfile,
  onStartWatchParty: _onStartWatchParty,
  onRequireAuth,
  onNotify,
}: MessagesShellProps) {
  const { user, profile, isAdmin, getIdToken } = useAuth();
  const { startOneToOneCall, startGroupCall } = useCall();

  const [tab, setTab] = useState<'inbox' | 'friends'>(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [enablingCallPush, setEnablingCallPush] = useState(false);
  const [pushDiag, setPushDiag] = useState<PushDiagnosticsSnapshot>(() =>
    getPushDiagnosticsSnapshot()
  );
  useEffect(() => subscribePushDiagnostics(setPushDiag), []);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Modals / Sheets
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const [statusCreatorOpen, setStatusCreatorOpen] = useState(false);
  const [statusViewerGroupIdx, setStatusViewerGroupIdx] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newChatPickerOpen, setNewChatPickerOpen] = useState(false);
  const [newGroupMode, setNewGroupMode] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupMemberUids, setNewGroupMemberUids] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [micPermissionDeniedOpen, setMicPermissionDeniedOpen] = useState(false);

  // Group conversations state (fallback subscription if not passed by parent)
  const [localGroupConversations, setLocalGroupConversations] = useState<GroupConversation[]>([]);
  const groupConversations = propGroupConversations ?? localGroupConversations;
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [groupMessages, setGroupMessages] = useState<GroupMessage[]>([]);
  const [optimisticGroupMsgs, setOptimisticGroupMsgs] = useState<GroupMessage[]>([]);
  const [loadingGroupMessages, setLoadingGroupMessages] = useState(false);
  const [groupMessagesError, setGroupMessagesError] = useState<string | null>(null);
  const [groupRetryTick, setGroupRetryTick] = useState(0);

  // Active 1:1 conversation messages + optimistic queue
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [optimisticMsgs, setOptimisticMsgs] = useState<ConversationMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [messagesRetryTick, setMessagesRetryTick] = useState(0);
  const [composerText, setComposerText] = useState('');
  const [sending, setSending] = useState(false);
  const [voiceRecordingActive, setVoiceRecordingActive] = useState(false);
  const [uploadingMediaPct, setUploadingMediaPct] = useState<number | null>(null);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [moviePickerOpen, setMoviePickerOpen] = useState(false);
  const [movieQuery, setMovieQuery] = useState('');
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [reactionTargetId, setReactionTargetId] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const pendingVoiceNotesRef = useRef<Map<string, RecordedVoiceNote>>(new Map());

  const currentUserInfo = useMemo(
    () => ({
      uid: user?.uid || '',
      displayName: profile?.displayName || user?.displayName || 'Member',
      username: profile?.username || undefined,
      avatarUrl: profile?.avatarUrl || user?.photoURL || '',
    }),
    [user, profile]
  );

  // Accepted friends derived from friendships
  const acceptedFriends = useMemo(() => {
    if (!user) return [];
    return friendships
      .filter((f) => f.status === 'accepted')
      .map((f) => {
        const uid = f.participants.find((id) => id !== user.uid) || '';
        const presence = friendPresenceMap[uid];
        const name = presence?.name || f.userNames[uid] || 'Friend';
        const avatar = presence?.avatar || f.userAvatars[uid] || '';
        const showActive = presence ? presence.showActive : false;
        const isOnline = Boolean(presence?.showActive && presence?.isOnline);
        const lastSeenMs = presence?.lastSeenMs || f.updatedAtMs;
        const note = presence?.note || '';
        return { uid, name, avatar, showActive, isOnline, lastSeenMs, note, friendship: f };
      })
      .filter((item) => item.uid && !blockedUids.has(item.uid))
      .sort((a, b) => {
        if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
        return b.lastSeenMs - a.lastSeenMs;
      });
  }, [user, friendships, friendPresenceMap, blockedUids]);

  const acceptedFriendUids = useMemo(
    () => acceptedFriends.map((f) => f.uid),
    [acceptedFriends]
  );

  const acceptedFriendSet = useMemo(
    () => new Set(acceptedFriendUids),
    [acceptedFriendUids]
  );

  const pendingRequestsCount = useMemo(() => {
    if (!user) return 0;
    return friendships.filter(
      (f) => f.status === 'pending' && f.friendId === user.uid && !blockedUids.has(f.userId)
    ).length;
  }, [user, friendships, blockedUids]);

  const gearBadgeCount = pendingRequestsCount + (notificationsEnabled ? 0 : 1);

  // Group 24h statuses by owner (only self + accepted friends)
  const statusGroups: StatusGroup[] = useMemo(() => {
    if (!user) return [];
    const byUser = new Map<string, StatusGroup>();
    const now = Date.now();
    for (const st of statuses) {
      if (st.expiresAtMs <= now) continue;
      if (st.userId !== user.uid && (!acceptedFriendSet.has(st.userId) || blockedUids.has(st.userId))) {
        continue;
      }
      const existing = byUser.get(st.userId);
      if (existing) {
        existing.statuses.push(st);
      } else {
        const friend = acceptedFriends.find((f) => f.uid === st.userId);
        byUser.set(st.userId, {
          userId: st.userId,
          userName: friend?.name || st.userName,
          userAvatar: friend?.avatar || st.userAvatar,
          statuses: [st],
        });
      }
    }
    const list = Array.from(byUser.values());
    list.sort((a, b) => {
      if (a.userId === user.uid) return -1;
      if (b.userId === user.uid) return 1;
      const aLatest = a.statuses[a.statuses.length - 1]?.createdAtMs || 0;
      const bLatest = b.statuses[b.statuses.length - 1]?.createdAtMs || 0;
      return bLatest - aLatest;
    });
    return list;
  }, [user, statuses, acceptedFriendSet, acceptedFriends, blockedUids]);

  const statusGroupIndexByUid = useMemo(() => {
    const map = new Map<string, number>();
    statusGroups.forEach((g, idx) => map.set(g.userId, idx));
    return map;
  }, [statusGroups]);

  const activeConversationId = useMemo(() => {
    if (!user || !selectedPartner) return null;
    return buildPairId(user.uid, selectedPartner.uid).pairId;
  }, [user, selectedPartner]);

  const activeConversation = useMemo(() => {
    if (!activeConversationId) return null;
    return conversations.find((c) => c.id === activeConversationId) || null;
  }, [conversations, activeConversationId]);

  const partnerPresence = selectedPartner ? friendPresenceMap[selectedPartner.uid] : undefined;
  const partnerIsAcceptedFriend = Boolean(selectedPartner && acceptedFriendSet.has(selectedPartner.uid));
  const partnerIsOnline = Boolean(
    partnerIsAcceptedFriend && partnerPresence?.showActive && partnerPresence?.isOnline
  );
  const partnerTyping = useMemo(() => {
    if (!activeConversation || !selectedPartner) return false;
    const ts = activeConversation.typingBy[selectedPartner.uid] || 0;
    return Date.now() - ts < 6500;
  }, [activeConversation, selectedPartner]);

  const selectedGroup = useMemo(
    () => (selectedGroupId ? groupConversations.find((g) => g.id === selectedGroupId) || null : null),
    [selectedGroupId, groupConversations]
  );

  // Fallback subscription for groups if parent doesn't supply them
  useEffect(() => {
    if (!user || propGroupConversations !== undefined) return;
    return subscribeMyGroupConversations(user.uid, setLocalGroupConversations);
  }, [user, propGroupConversations]);

  // Clear selectedGroupId when selecting a 1:1 partner
  useEffect(() => {
    if (selectedPartner) {
      setSelectedGroupId(null);
    }
  }, [selectedPartner]);

  // Subscribe to active group messages
  useEffect(() => {
    if (!user || !selectedGroupId) {
      setGroupMessages([]);
      setOptimisticGroupMsgs([]);
      setLoadingGroupMessages(false);
      setGroupMessagesError(null);
      return;
    }
    setLoadingGroupMessages(true);
    setGroupMessagesError(null);
    const unsub = subscribeGroupMessages(
      selectedGroupId,
      user.uid,
      (list) => {
        setGroupMessages(list);
        setLoadingGroupMessages(false);
        setGroupMessagesError(null);
        setOptimisticGroupMsgs((prev) =>
          prev.filter(
            (opt) =>
              !list.some(
                (real) =>
                  real.senderId === opt.senderId &&
                  ((real.mediaUrl && real.mediaUrl === opt.mediaUrl) ||
                    (real.content === opt.content &&
                      Math.abs(real.timestampMs - opt.timestampMs) < 15_000))
              )
          )
        );
      },
      () => {
        setLoadingGroupMessages(false);
        setGroupMessagesError('Connection lost, retrying');
      }
    );
    return () => unsub();
  }, [user, selectedGroupId, groupRetryTick]);

  useEffect(() => {
    if (!user || !selectedGroup) return;
    void markGroupConversationRead(selectedGroup, user.uid);
  }, [user, selectedGroup, groupMessages.length]);

  const renderedGroupMessages = useMemo(
    () => [...groupMessages, ...optimisticGroupMsgs].sort((a, b) => a.timestampMs - b.timestampMs),
    [groupMessages, optimisticGroupMsgs]
  );

  // Subscribe to active 1:1 chat messages
  useEffect(() => {
    if (!user || !activeConversationId || (!partnerIsAcceptedFriend && !activeConversation)) {
      setMessages([]);
      setOptimisticMsgs([]);
      setLoadingMessages(false);
      setMessagesError(null);
      return;
    }
    setLoadingMessages(true);
    setMessagesError(null);
    const unsub = subscribeConversationMessages(
      activeConversationId,
      user.uid,
      (list) => {
        setMessages(list);
        setLoadingMessages(false);
        setMessagesError(null);
        // Remove optimistic messages that match confirmed content or uploaded mediaUrl
        setOptimisticMsgs((prev) =>
          prev.filter(
            (opt) =>
              !list.some(
                (real) =>
                  real.senderId === opt.senderId &&
                  ((real.mediaUrl && real.mediaUrl === opt.mediaUrl) ||
                    (real.content === opt.content &&
                      Math.abs(real.timestampMs - opt.timestampMs) < 15_000))
              )
          )
        );
      },
      () => {
        setLoadingMessages(false);
        setMessagesError('Connection lost, retrying');
      }
    );
    return () => unsub();
  }, [user, activeConversationId, partnerIsAcceptedFriend, activeConversation, messagesRetryTick]);

  // Mark seen whenever active conversation receives unseen messages
  useEffect(() => {
    if (!user || !activeConversation || (!partnerIsAcceptedFriend && !activeConversation)) return;
    void markConversationSeen(activeConversation, user.uid, messages);
  }, [user, activeConversation, messages, partnerIsAcceptedFriend]);

  const renderedMessages = useMemo(
    () => [...messages, ...optimisticMsgs].sort((a, b) => a.timestampMs - b.timestampMs),
    [messages, optimisticMsgs]
  );

  const latestSeenSentId = useMemo(() => {
    if (!user?.uid) return null;
    for (let i = renderedMessages.length - 1; i >= 0; i--) {
      const m = renderedMessages[i];
      if (m.senderId === user.uid && !m.optimistic) {
        return m.seen ? m.id : null;
      }
    }
    return null;
  }, [renderedMessages, user?.uid]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [
    renderedMessages.length,
    renderedGroupMessages.length,
    partnerTyping,
    activeConversationId,
    selectedGroupId,
  ]);

  // Inbox filtered conversations & friends
  const visibleConversations = useMemo(() => {
    if (!user) return [];
    const q = searchQuery.trim().toLowerCase();
    return conversations
      .filter((c) => {
        const partnerUid = c.participants.find((id) => id !== user.uid);
        if (!partnerUid || blockedUids.has(partnerUid)) {
          return false;
        }
        if (!q) return true;
        const name = (
          friendPresenceMap[partnerUid]?.name ||
          c.participantNames[partnerUid] ||
          'Friend'
        ).toLowerCase();
        return name.includes(q);
      })
      .map((c) => {
        const partnerUid = c.participants.find((id) => id !== user.uid) || '';
        const presence = friendPresenceMap[partnerUid];
        const partnerName = presence?.name || c.participantNames[partnerUid] || 'Friend';
        const partnerAvatar = presence?.avatar || c.participantAvatars[partnerUid] || '';
        const isOnline = Boolean(presence?.showActive && presence?.isOnline);
        const unread = c.unreadCount[user.uid] || 0;
        const isMine = c.lastMessage.senderId === user.uid;
        const preview =
          c.lastMessage.type === 'image' || c.lastMessage.type === 'video'
            ? isMine
              ? 'You sent an attachment.'
              : 'Sent an attachment.'
            : isMine
              ? `You: ${c.lastMessage.text}`
              : c.lastMessage.text;
        return {
          conversation: c,
          partnerUid,
          partnerName,
          partnerAvatar,
          isOnline,
          unread,
          isMine,
          seen: c.lastMessage.seen,
          preview,
        };
      });
  }, [user, conversations, searchQuery, blockedUids, acceptedFriendSet, friendPresenceMap]);

  const visibleGroups = useMemo(() => {
    if (!user) return [];
    const q = searchQuery.trim().toLowerCase();
    return groupConversations
      .filter((g) => !q || g.name.toLowerCase().includes(q))
      .map((g) => {
        const unread = g.unreadCount[user.uid] || 0;
        const isMine = g.lastMessage.senderId === user.uid;
        const senderFirst = (g.participantNames[g.lastMessage.senderId] || 'Member').split(' ')[0];
        const preview =
          g.lastMessage.type === 'image' || g.lastMessage.type === 'video'
            ? isMine
              ? 'You sent an attachment.'
              : `${senderFirst} sent an attachment.`
            : isMine
              ? `You: ${g.lastMessage.text}`
              : g.lastMessage.senderId
                ? `${senderFirst}: ${g.lastMessage.text}`
                : g.lastMessage.text;
        return { group: g, unread, isMine, preview };
      });
  }, [user, groupConversations, searchQuery]);

  const matchingFriendsNotInList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const existingPartnerUids = new Set(visibleConversations.map((v) => v.partnerUid));
    return acceptedFriends.filter(
      (f) => !existingPartnerUids.has(f.uid) && f.name.toLowerCase().includes(q)
    );
  }, [searchQuery, acceptedFriends, visibleConversations]);

  const filteredCatalogMovies = useMemo(() => {
    const q = movieQuery.trim().toLowerCase();
    const list = q
      ? movies.filter(
          (m) =>
            m.title.toLowerCase().includes(q) || m.genre.toLowerCase().includes(q)
        )
      : movies;
    return list.slice(0, 12);
  }, [movies, movieQuery]);

  // If guest / not signed in
  if (!user) {
    return (
      <section className="mx-auto w-full max-w-3xl min-h-[calc(100dvh-130px)] sm:my-4 sm:rounded-3xl studio-glass border border-white/[0.1] bg-[#07070A] p-6 flex flex-col items-center justify-center text-center space-y-4">
        <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[#E6A93C]/35 bg-[#E6A93C]/15 text-[#F5C563]">
          <MessageCircle className="h-8 w-8" />
        </div>
        <h1 className="font-display text-xl font-bold text-[#FAFAFA]">Messages &amp; Friends</h1>
        <p className="text-xs text-[#A1A1AA] max-w-xs leading-relaxed">
          Sign in with Google to chat in real time with friends, see who&apos;s active now, and share 24-hour statuses.
        </p>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] rounded-xl border border-white/[0.12] px-4 py-2 text-xs font-semibold text-[#D4D4D8] hover:border-white/25 cursor-pointer"
          >
            Back
          </button>
          <button
            type="button"
            onClick={onRequireAuth}
            className="studio-btn-gold min-h-[44px] rounded-xl px-5 py-2 text-xs font-bold cursor-pointer"
          >
            Sign in with Google
          </button>
        </div>
      </section>
    );
  }

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingNote) return;
    setSavingNote(true);
    try {
      await updateMyNote({
        uid: user.uid,
        name: currentUserInfo.displayName,
        avatar: currentUserInfo.avatarUrl,
        note: noteDraft,
      });
      setNoteModalOpen(false);
      onNotify(noteDraft.trim() ? 'Note updated!' : 'Note cleared.');
    } catch {
      onNotify('Could not update your note.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleTypingChange = (nextVal: string) => {
    setComposerText(nextVal);
    if (!activeConversationId || !partnerIsAcceptedFriend) return;
    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
    }
    if (nextVal.trim().length > 0) {
      void setConversationTyping(activeConversationId, user.uid, true);
      typingTimeoutRef.current = window.setTimeout(() => {
        void setConversationTyping(activeConversationId, user.uid, false);
      }, 3500);
    } else {
      void setConversationTyping(activeConversationId, user.uid, false);
    }
  };

  const sendMessageWithOptimism = async (params: {
    type: ConversationMessage['type'];
    content: string;
    mediaUrl?: string;
    attachmentName?: string;
    sharedMovie?: Movie;
  }) => {
    if (!selectedPartner || !activeConversationId) return;
    if (!partnerIsAcceptedFriend) {
      onNotify('You can only message accepted friends.');
      return;
    }

    const optId = `opt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const [participantA, participantB] = [user.uid, selectedPartner.uid].sort();
    const optimistic: ConversationMessage = {
      id: optId,
      conversationId: activeConversationId,
      participantA,
      participantB,
      participants: [participantA, participantB],
      senderId: user.uid,
      senderName: currentUserInfo.displayName,
      type: params.type,
      content: params.content,
      mediaUrl: params.mediaUrl,
      attachmentName: params.attachmentName,
      sharedMovie: params.sharedMovie
        ? {
            movieId: params.sharedMovie.id,
            title: params.sharedMovie.title,
            genre: params.sharedMovie.genre,
            year: params.sharedMovie.year,
            quality: params.sharedMovie.quality,
            posterUrl: params.sharedMovie.posterUrl,
          }
        : undefined,
      timestampMs: Date.now(),
      seen: false,
      reactions: {},
      updatedAtMs: Date.now(),
      optimistic: true,
    };

    setOptimisticMsgs((prev) => [...prev, optimistic]);
    setSending(true);

    try {
      await sendConversationMessage({
        sender: currentUserInfo,
        recipient: selectedPartner,
        type: params.type,
        content: params.content,
        mediaUrl: params.mediaUrl,
        attachmentName: params.attachmentName,
        sharedMovie: optimistic.sharedMovie,
      });
    } catch (err) {
      setOptimisticMsgs((prev) => prev.filter((m) => m.id !== optId));
      onNotify(err instanceof Error ? err.message : 'Message failed to send.');
    } finally {
      setSending(false);
    }
  };

  const sendGroupMessageWithOptimism = async (params: {
    type: GroupMessage['type'];
    content: string;
    mediaUrl?: string;
    attachmentName?: string;
    sharedMovie?: Movie;
  }) => {
    if (!selectedGroup) return;
    const optId = `gopt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const optimistic: GroupMessage = {
      id: optId,
      groupId: selectedGroup.id,
      participantUids: selectedGroup.participantUids,
      senderId: user.uid,
      senderName: currentUserInfo.displayName,
      senderAvatar: currentUserInfo.avatarUrl,
      type: params.type,
      content: params.content,
      mediaUrl: params.mediaUrl,
      attachmentName: params.attachmentName,
      sharedMovie: params.sharedMovie
        ? {
            movieId: params.sharedMovie.id,
            title: params.sharedMovie.title,
            genre: params.sharedMovie.genre,
            year: params.sharedMovie.year,
            quality: params.sharedMovie.quality,
            posterUrl: params.sharedMovie.posterUrl,
          }
        : undefined,
      timestampMs: Date.now(),
      reactions: {},
      updatedAtMs: Date.now(),
      optimistic: true,
    };

    setOptimisticGroupMsgs((prev) => [...prev, optimistic]);
    setSending(true);
    try {
      await sendGroupMessage({
        group: selectedGroup,
        sender: currentUserInfo,
        type: params.type,
        content: params.content,
        mediaUrl: params.mediaUrl,
        attachmentName: params.attachmentName,
        sharedMovie: optimistic.sharedMovie,
      });
    } catch (err) {
      setOptimisticGroupMsgs((prev) => prev.filter((m) => m.id !== optId));
      onNotify(err instanceof Error ? err.message : 'Message failed to send.');
    } finally {
      setSending(false);
    }
  };

  const handleSubmitChatText = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = composerText.trim();
    if (!clean) return;
    setComposerText('');
    setEmojiPickerOpen(false);
    const msgType = isEmojiOnly(clean) ? 'emoji' : 'text';
    if (selectedGroup) {
      await sendGroupMessageWithOptimism({ type: msgType, content: clean });
      return;
    }
    await sendMessageWithOptimism({ type: msgType, content: clean });
  };

  const uploadAndDeliverVoiceNote = async (
    optId: string,
    note: RecordedVoiceNote,
    target: { kind: 'direct'; partner: ActiveMessengerPartner; convId: string } | { kind: 'group'; group: GroupConversation }
  ) => {
    pendingVoiceNotesRef.current.set(optId, note);
    const updateProgress = (pct: number | undefined, failed: boolean) => {
      if (target.kind === 'direct') {
        setOptimisticMsgs((prev) =>
          prev.map((m) =>
            m.id === optId ? { ...m, uploadProgressPct: pct, uploadFailed: failed } : m
          )
        );
      } else {
        setOptimisticGroupMsgs((prev) =>
          prev.map((m) =>
            m.id === optId ? { ...m, uploadProgressPct: pct, uploadFailed: failed } : m
          )
        );
      }
    };

    try {
      updateProgress(5, false);
      const idToken = await getIdToken().catch(() => null);
      const uploadedUrl = await uploadVoiceNoteBlob({
        blob: note.blob,
        ext: note.ext,
        idToken,
        ownerUid: user.uid,
        onProgress: (pct) => updateProgress(pct, false),
      });

      if (target.kind === 'direct') {
        setOptimisticMsgs((prev) =>
          prev.map((m) =>
            m.id === optId ? { ...m, mediaUrl: uploadedUrl, uploadProgressPct: 100 } : m
          )
        );
        await sendConversationMessage({
          sender: currentUserInfo,
          recipient: target.partner,
          type: 'voice_note',
          content: '',
          mediaUrl: uploadedUrl,
          voiceDurationSec: note.durationSec,
          voiceWaveform: note.waveform,
        });
      } else {
        setOptimisticGroupMsgs((prev) =>
          prev.map((m) =>
            m.id === optId ? { ...m, mediaUrl: uploadedUrl, uploadProgressPct: 100 } : m
          )
        );
        await sendGroupMessage({
          group: target.group,
          sender: currentUserInfo,
          type: 'voice_note',
          content: '',
          mediaUrl: uploadedUrl,
          voiceDurationSec: note.durationSec,
          voiceWaveform: note.waveform,
        });
      }
      pendingVoiceNotesRef.current.delete(optId);
    } catch {
      updateProgress(undefined, true);
      onNotify('Voice note upload failed. Tap retry.');
    }
  };

  const handleSendRecordedVoiceNote = (note: RecordedVoiceNote) => {
    const optId = `vopt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    if (selectedGroup) {
      const optMsg: GroupMessage = {
        id: optId,
        groupId: selectedGroup.id,
        participantUids: selectedGroup.participantUids,
        senderId: user.uid,
        senderName: currentUserInfo.displayName,
        senderAvatar: currentUserInfo.avatarUrl,
        type: 'voice_note',
        content: '',
        voiceDurationSec: note.durationSec,
        voiceWaveform: note.waveform,
        timestampMs: Date.now(),
        reactions: {},
        updatedAtMs: Date.now(),
        optimistic: true,
        uploadProgressPct: 0,
        uploadFailed: false,
      };
      setOptimisticGroupMsgs((prev) => [...prev, optMsg]);
      void uploadAndDeliverVoiceNote(optId, note, { kind: 'group', group: selectedGroup });
      return;
    }

    if (!selectedPartner || !activeConversationId) return;
    if (!partnerIsAcceptedFriend) {
      onNotify('You can only send voice notes to accepted friends.');
      return;
    }
    const [participantA, participantB] = [user.uid, selectedPartner.uid].sort();
    const optMsg: ConversationMessage = {
      id: optId,
      conversationId: activeConversationId,
      participantA,
      participantB,
      participants: [participantA, participantB],
      senderId: user.uid,
      senderName: currentUserInfo.displayName,
      type: 'voice_note',
      content: '',
      voiceDurationSec: note.durationSec,
      voiceWaveform: note.waveform,
      timestampMs: Date.now(),
      seen: false,
      reactions: {},
      updatedAtMs: Date.now(),
      optimistic: true,
      uploadProgressPct: 0,
      uploadFailed: false,
    };
    setOptimisticMsgs((prev) => [...prev, optMsg]);
    void uploadAndDeliverVoiceNote(optId, note, {
      kind: 'direct',
      partner: selectedPartner,
      convId: activeConversationId,
    });
  };

  const handleRetryVoiceNote = (optId: string) => {
    const cached = pendingVoiceNotesRef.current.get(optId);
    if (!cached) {
      onNotify('Recording is no longer available to retry.');
      return;
    }
    if (selectedGroup) {
      void uploadAndDeliverVoiceNote(optId, cached, { kind: 'group', group: selectedGroup });
    } else if (selectedPartner && activeConversationId) {
      void uploadAndDeliverVoiceNote(optId, cached, {
        kind: 'direct',
        partner: selectedPartner,
        convId: activeConversationId,
      });
    }
  };

  const handleCreateGroupSubmit = async () => {
    if (creatingGroup) return;
    if (newGroupMemberUids.length < 1 || newGroupMemberUids.length > 7) {
      onNotify('Select 1 to 7 friends for your group (up to 8 participants total).');
      return;
    }
    setCreatingGroup(true);
    try {
      const members = acceptedFriends
        .filter((f) => newGroupMemberUids.includes(f.uid))
        .map((f) => ({ uid: f.uid, displayName: f.name, avatarUrl: f.avatar }));
      const created = await createGroupConversation({
        name: newGroupName,
        creator: currentUserInfo,
        members,
      });
      setNewChatPickerOpen(false);
      setNewGroupMode(false);
      setNewGroupName('');
      setNewGroupMemberUids([]);
      onSelectPartner(null);
      setSelectedGroupId(created.id);
      onNotify(`Created "${created.name}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create group chat.');
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleMediaFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetConvId = selectedGroup ? selectedGroup.id : activeConversationId;
    if (!file || !targetConvId || (!selectedPartner && !selectedGroup)) return;
    setAttachMenuOpen(false);
    setUploadingMediaPct(0);
    try {
      const uploaded = await uploadMessengerMedia({
        folder: 'chatMedia',
        ownerUid: user.uid,
        conversationId: targetConvId,
        file,
        onProgress: (pct) => setUploadingMediaPct(pct),
      });
      if (selectedGroup) {
        await sendGroupMessageWithOptimism({
          type: uploaded.mediaType,
          content: '',
          mediaUrl: uploaded.url,
          attachmentName: file.name,
        });
      } else {
        await sendMessageWithOptimism({
          type: uploaded.mediaType,
          content: '',
          mediaUrl: uploaded.url,
          attachmentName: file.name,
        });
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not upload attachment.');
    } finally {
      setUploadingMediaPct(null);
    }
  };

  const handleLongPressStart = (messageId: string) => {
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      setReactionTargetId(messageId);
    }, 420);
  };

  const handleLongPressCancel = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  return (
    <section
      aria-label="Messages"
      className="mx-auto w-full max-w-3xl min-h-[calc(100dvh-124px)] sm:my-4 sm:h-[calc(100dvh-110px)] sm:rounded-3xl studio-glass sm:border sm:border-white/[0.1] bg-[#07070A] shadow-2xl overflow-hidden flex flex-col relative"
    >
      {/* ================================================================
          CHAT SCREEN (WHEN A CONVERSATION IS OPEN)
      ================================================================ */}
      {selectedPartner ? (
        <div className="flex h-full flex-col flex-1 min-h-0">
          {/* Chat Header */}
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0B0B10]/90 backdrop-blur-md px-3 py-2.5 shrink-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => {
                  onSelectPartner(null);
                  setReactionTargetId(null);
                }}
                aria-label="Back to messages"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-[#F5C563] hover:bg-white/[0.06] cursor-pointer shrink-0"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={() => onOpenProfile(selectedPartner.uid)}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
              >
                <div className="relative shrink-0">
                  <UserAvatar
                    name={partnerPresence?.name || selectedPartner.displayName}
                    avatarUrl={partnerPresence?.avatar || selectedPartner.avatarUrl}
                    size="md"
                  />
                  {partnerIsOnline && (
                    <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-[#09090B] bg-emerald-500" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-bold text-[#FAFAFA] truncate">
                    {partnerPresence?.name || selectedPartner.displayName}
                  </h2>
                  <p className={`text-[11px] truncate ${partnerIsOnline ? 'text-emerald-400 font-medium' : 'text-[#A1A1AA]'}`}>
                    {!partnerIsAcceptedFriend
                      ? 'Add as friend to message'
                      : partnerIsOnline
                        ? 'Active now'
                        : partnerPresence?.showActive
                          ? formatActiveAgo(partnerPresence.lastSeenMs)
                          : 'Messenger'}
                  </p>
                </div>
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void startOneToOneCall(selectedPartner, 'audio')}
                aria-label="Audio call"
                title="Voice Call"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-[#F5C563] hover:border-[#E6A93C]/50 hover:bg-[#E6A93C]/12 transition-colors cursor-pointer"
              >
                <Phone className="h-4.5 w-4.5" />
              </button>
              <button
                type="button"
                onClick={() => void startOneToOneCall(selectedPartner, 'video')}
                aria-label="Video call"
                title="Video Call"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-[#F5C563] hover:border-[#E6A93C]/50 hover:bg-[#E6A93C]/12 transition-colors cursor-pointer"
              >
                <Video className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>

          {/* Messages List */}
          <div
            onClick={() => setReactionTargetId(null)}
            className="flex-1 overflow-y-auto px-3.5 sm:px-5 py-4 space-y-2.5 bg-[#07070A]"
          >
              {!partnerIsAcceptedFriend ? (
              <div className="py-16 text-center space-y-3 px-4">
                <Users className="mx-auto h-8 w-8 text-[#F5C563]" />
                <p className="text-sm font-bold text-[#FAFAFA]">Friends-Only Messaging</p>
                <p className="text-xs text-[#A1A1AA]">
                  Only accepted friends can message each other on Temple Messenger.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onSelectPartner(null);
                    setTab('friends');
                  }}
                  className="studio-btn-gold min-h-[46px] rounded-xl px-5 py-2 text-xs font-bold cursor-pointer"
                >
                  Open Friends
                </button>
              </div>
            ) : messagesError ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-xs text-amber-200">
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                  <span className="truncate">{messagesError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setMessagesRetryTick((t) => t + 1)}
                  className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-[#09090B] text-xs font-semibold text-amber-300 hover:bg-amber-950/60 cursor-pointer shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Retry</span>
                </button>
              </div>
            ) : loadingMessages ? (
              <div className="space-y-3 py-4 animate-pulse">
                <div className="h-10 w-2/3 rounded-2xl bg-[#13131C]" />
                <div className="ml-auto h-10 w-1/2 rounded-2xl bg-[#282010]/70" />
                <div className="h-14 w-3/4 rounded-2xl bg-[#13131C]" />
              </div>
            ) : renderedMessages.length === 0 ? (
              <div className="py-12 text-center space-y-2.5">
                <UserAvatar
                  name={partnerPresence?.name || selectedPartner.displayName}
                  avatarUrl={partnerPresence?.avatar || selectedPartner.avatarUrl}
                  size="xl"
                  className="mx-auto"
                />
                <p className="font-display text-sm font-bold text-[#FAFAFA]">
                  {partnerPresence?.name || selectedPartner.displayName}
                </p>
                <p className="text-xs text-[#71717A] max-w-[230px] mx-auto">
                  Say hello, send a 👍, or share a movie or photo together.
                </p>
              </div>
            ) : (
              renderedMessages.map((msg, idx) => {
                const isMine = msg.senderId === user.uid;
                const prev = idx > 0 ? renderedMessages[idx - 1] : null;
                const showDivider =
                  !prev || msg.timestampMs - prev.timestampMs > 15 * 60 * 1000;
                const reactionValues = Object.values(msg.reactions);
                const bigEmoji = msg.type === 'emoji' && isEmojiOnly(msg.content);

                return (
                  <div key={msg.id} className="space-y-1.5">
                    {showDivider && (
                      <div className="py-2 text-center">
                        <span className="text-[11px] font-medium text-[#71717A]">
                          {formatMessageDivider(msg.timestampMs)}
                        </span>
                      </div>
                    )}

                    <div
                      className={`group flex items-end gap-1.5 ${
                        isMine ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      {!isMine && (
                        <UserAvatar
                          name={selectedPartner.displayName}
                          avatarUrl={selectedPartner.avatarUrl}
                          size="xs"
                          className="mb-1 shrink-0"
                        />
                      )}

                      <div
                        className={`relative max-w-[78%] ${isMine ? 'items-end' : 'items-start'} flex flex-col`}
                        onTouchStart={() => handleLongPressStart(msg.id)}
                        onTouchEnd={handleLongPressCancel}
                        onTouchMove={handleLongPressCancel}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setReactionTargetId(msg.id);
                        }}
                      >
                        {/* Emoji Reaction Popover */}
                        {reactionTargetId === msg.id && !msg.optimistic && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={`absolute -top-11 z-30 flex items-center gap-1 rounded-full border border-[#27272A] bg-[#18181B] px-2 py-1 shadow-xl ${
                              isMine ? 'right-0' : 'left-0'
                            }`}
                          >
                            {CHAT_REACTION_EMOJIS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => {
                                  setReactionTargetId(null);
                                  if (activeConversationId) {
                                    void toggleConversationReaction({
                                      conversationId: activeConversationId,
                                      message: msg,
                                      myUid: user.uid,
                                      emoji,
                                    });
                                  }
                                }}
                                className="h-7 w-7 flex items-center justify-center rounded-full text-base hover:scale-125 hover:bg-[#27272A] transition-transform cursor-pointer"
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Bubble Content */}
                        <div
                          className={`${
                            bigEmoji
                              ? 'px-1 py-0.5 text-4xl leading-none bg-transparent'
                              : isMine
                                ? 'rounded-2xl rounded-br-md bg-gradient-to-br from-[#282010] to-[#1A140A] border border-[#E6A93C]/45 text-[#FAFAFA] px-3.5 py-2'
                                : 'rounded-2xl rounded-bl-md bg-[#13131C] border border-white/[0.09] text-[#FAFAFA] px-3.5 py-2'
                          } ${msg.optimistic ? 'opacity-75' : ''} space-y-2 shadow-sm`}
                        >
                          {/* Quoted Status Reply */}
                          {msg.statusReplyRef && (
                            <div
                              className={`rounded-xl px-2.5 py-1.5 text-[11px] border-l-2 border-[#E6A93C] ${
                                isMine
                                  ? 'bg-black/30 text-[#FAFAFA]/90'
                                  : 'bg-white/[0.06] text-[#D4D4D8]'
                              }`}
                            >
                              <p className="font-bold text-[#F5C563]">
                                Replied to status
                              </p>
                              <p className="truncate">{msg.statusReplyRef.previewText}</p>
                            </div>
                          )}

                          {/* Image Attachment */}
                          {msg.type === 'image' && msg.mediaUrl && (
                            <button
                              type="button"
                              onClick={() => setLightboxImageUrl(msg.mediaUrl || null)}
                              className="block overflow-hidden rounded-xl cursor-pointer"
                            >
                              <img
                                src={msg.mediaUrl}
                                alt={msg.attachmentName || 'Attachment'}
                                className="max-h-60 w-auto rounded-xl object-cover"
                              />
                            </button>
                          )}

                          {/* Video Attachment */}
                          {msg.type === 'video' && msg.mediaUrl && (
                            <video
                              src={msg.mediaUrl}
                              controls
                              playsInline
                              className="max-h-60 w-full rounded-xl bg-black"
                            />
                          )}

                          {/* Shared Movie Card */}
                          {msg.type === 'movie' && msg.sharedMovie && (
                            <button
                              type="button"
                              onClick={() => onOpenMovieById(msg.sharedMovie!.movieId)}
                              className={`flex w-full items-center gap-2.5 rounded-xl p-2 text-left transition-colors cursor-pointer ${
                                isMine ? 'bg-black/25 hover:bg-black/35' : 'bg-white/[0.06] hover:bg-white/[0.1]'
                              }`}
                            >
                              <img
                                src={msg.sharedMovie.posterUrl}
                                alt={msg.sharedMovie.title}
                                className="h-12 w-9 rounded object-cover shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#FAFAFA] truncate">
                                  {msg.sharedMovie.title}
                                </p>
                                <p className="text-[10px] text-[#A1A1AA]">
                                  {msg.sharedMovie.genre} · {msg.sharedMovie.year}
                                </p>
                              </div>
                            </button>
                          )}

                          {/* Shared Reel Card */}
                          {msg.type === 'reel' && msg.sharedReel && (
                            <button
                              type="button"
                              onClick={() => onOpenReelId(msg.sharedReel!.reelId)}
                              className={`flex w-full items-center gap-2 rounded-xl p-2 text-left transition-colors cursor-pointer ${
                                isMine ? 'bg-black/25 hover:bg-black/35' : 'bg-white/[0.06] hover:bg-white/[0.1]'
                              }`}
                            >
                              <Clapperboard className="h-4 w-4 text-[#F5C563] shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#FAFAFA] truncate">
                                  Reel by {msg.sharedReel.authorName}
                                </p>
                                {msg.sharedReel.caption && (
                                  <p className="text-[10px] text-[#A1A1AA] truncate">
                                    {msg.sharedReel.caption}
                                  </p>
                                )}
                              </div>
                            </button>
                          )}

                          {/* Voice Note Bubble */}
                          {msg.type === 'voice_note' && (
                            <VoiceNoteBubble
                              messageId={msg.id}
                              mediaUrl={msg.mediaUrl}
                              durationSec={msg.voiceDurationSec}
                              waveform={msg.voiceWaveform}
                              isMine={isMine}
                              seen={msg.seen}
                              optimistic={msg.optimistic}
                              uploadProgressPct={msg.uploadProgressPct}
                              uploadFailed={msg.uploadFailed}
                              onRetryUpload={() => handleRetryVoiceNote(msg.id)}
                            />
                          )}

                          {/* Call History Log Bubble */}
                          {msg.type === 'call_log' && (
                            <button
                              type="button"
                              onClick={() => {
                                const callMode: CallMode =
                                  msg.callHistory?.mode === 'video' ? 'video' : 'audio';
                                void startOneToOneCall(selectedPartner, callMode);
                              }}
                              className="flex items-center gap-2 text-left cursor-pointer"
                            >
                              {msg.callHistory?.status === 'missed' ||
                              msg.callHistory?.status === 'declined' ||
                              msg.callHistory?.status === 'busy' ||
                              msg.callHistory?.status === 'cancelled' ? (
                                <PhoneMissed className="h-4 w-4 text-rose-400 shrink-0" />
                              ) : msg.callHistory?.mode === 'video' ? (
                                <Video className="h-4 w-4 text-[#F5C563] shrink-0" />
                              ) : (
                                <Phone className="h-4 w-4 text-[#F5C563] shrink-0" />
                              )}
                              <div className="min-w-0">
                                <p className="text-xs font-bold leading-snug text-[#FAFAFA]">{msg.content}</p>
                                {(msg.callHistory?.status === 'missed' ||
                                  msg.callHistory?.status === 'declined' ||
                                  msg.callHistory?.status === 'busy' ||
                                  msg.callHistory?.status === 'cancelled') && (
                                  <p className="text-[10px] text-[#A1A1AA]">Tap to call back</p>
                                )}
                              </div>
                            </button>
                          )}

                          {/* Text */}
                          {msg.deleted ? (
                            <p className={`italic text-xs ${isMine ? 'text-[#A1A1AA]' : 'text-[#71717A]'}`}>
                              [Message deleted]
                            </p>
                          ) : msg.content && msg.type !== 'call_log' && msg.type !== 'voice_note' ? (
                            <p className={bigEmoji ? 'text-4xl' : 'text-[13.5px] leading-snug break-words whitespace-pre-wrap'}>
                              <MentionText text={msg.content} />
                            </p>
                          ) : null}
                        </div>

                        {/* Reactions Pill */}
                        {reactionValues.length > 0 && !msg.deleted && (
                          <div
                            className={`-mt-2 z-10 inline-flex items-center gap-0.5 rounded-full border border-[#27272A] bg-[#18181B] px-1.5 py-0.5 text-xs shadow ${
                              isMine ? 'self-end mr-1' : 'self-start ml-1'
                            }`}
                          >
                            {reactionValues.map((e, rIdx) => (
                              <span key={`${msg.id}_r_${rIdx}`}>{e}</span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Desktop quick-react & delete hover actions */}
                      {!msg.optimistic && !msg.deleted && (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReactionTargetId((prev) => (prev === msg.id ? null : msg.id));
                            }}
                            aria-label="React to message"
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 h-7 w-7 inline-flex items-center justify-center rounded-full text-[#71717A] hover:bg-[#18181B] hover:text-[#FAFAFA] transition-opacity cursor-pointer"
                          >
                            <Smile className="h-3.5 w-3.5" />
                          </button>
                          {(isMine || isAdmin) && activeConversationId && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void softDeleteConversationMessage(activeConversationId, msg.id).catch(() =>
                                  onNotify('Could not delete message.')
                                );
                              }}
                              aria-label="Delete message"
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 h-7 w-7 inline-flex items-center justify-center rounded-full text-[#71717A] hover:bg-[#18181B] hover:text-red-400 transition-opacity cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {isMine && msg.optimistic ? (
                      <p className="text-right text-[10px] font-medium text-[#A1A1AA] pr-1">
                        Sending...
                      </p>
                    ) : isMine && latestSeenSentId === msg.id ? (
                      <p className="text-right text-[10px] font-medium text-[#A1A1AA] pr-1">
                        Seen
                      </p>
                    ) : null}
                  </div>
                );
              })
            )}

            {/* Typing Indicator */}
            {partnerTyping && (
              <div className="flex items-end gap-1.5">
                <UserAvatar
                  name={selectedPartner.displayName}
                  avatarUrl={selectedPartner.avatarUrl}
                  size="xs"
                />
                <div className="rounded-2xl rounded-bl-md bg-[#13131C] border border-white/[0.09] px-3.5 py-2.5 text-xs font-medium text-[#D4D4D8] flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#E6A93C] animate-bounce" />
                  <span className="h-1.5 w-1.5 rounded-full bg-[#E6A93C] animate-bounce [animation-delay:120ms]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-[#E6A93C] animate-bounce [animation-delay:240ms]" />
                  <span className="ml-1 text-[11px] text-[#A1A1AA]">typing...</span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Attachment upload progress */}
          {uploadingMediaPct !== null && (
            <div className="border-t border-white/[0.08] bg-[#0B0B10] px-3 py-2 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#A1A1AA]">
                <span>Uploading attachment...</span>
                <span className="font-mono">{uploadingMediaPct}%</span>
              </div>
              <div className="h-1 w-full rounded-full bg-[#27272A] overflow-hidden">
                <div
                  className="h-full bg-[#E6A93C] transition-all"
                  style={{ width: `${uploadingMediaPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Emoji Picker Tray */}
          {emojiPickerOpen && (
            <div className="border-t border-white/[0.08] bg-[#0B0B10] px-3 py-2 flex items-center justify-between gap-1 overflow-x-auto">
              {COMPOSER_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => handleTypingChange(`${composerText}${emoji}`)}
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full text-xl hover:bg-white/[0.08] cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          {/* "+" Attachment Drawer */}
          {attachMenuOpen && (
            <div className="border-t border-white/[0.08] bg-[#0B0B10] px-3 py-2.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => mediaInputRef.current?.click()}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#07070A] text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer"
              >
                <ImagePlus className="h-4 w-4 text-[#F5C563]" />
                <span>Photo / Video</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAttachMenuOpen(false);
                  setMoviePickerOpen(true);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#07070A] text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer"
              >
                <Film className="h-4 w-4 text-[#F5C563]" />
                <span>Share Movie</span>
              </button>
            </div>
          )}

          <input
            ref={mediaInputRef}
            type="file"
            accept="image/*,video/*"
            onChange={(e) => void handleMediaFileSelected(e)}
            className="hidden"
          />

          {/* Bottom Composer */}
          {partnerIsAcceptedFriend && (
            <form
              onSubmit={(e) => void handleSubmitChatText(e)}
              className="flex items-center gap-1.5 border-t border-white/[0.08] bg-[#0B0B10]/90 backdrop-blur-md px-2.5 py-2 shrink-0"
            >
              {!voiceRecordingActive && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen((v) => !v);
                      setEmojiPickerOpen(false);
                    }}
                    aria-label="Attachments"
                    className="studio-btn-gold min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full cursor-pointer shrink-0"
                  >
                    <Plus className={`h-5 w-5 transition-transform ${attachMenuOpen ? 'rotate-45' : ''}`} />
                  </button>

                  <div className="relative flex-1 flex items-center">
                    <MentionInput
                      maxLength={2000}
                      value={composerText}
                      onChange={handleTypingChange}
                      placeholder="Message"
                      ariaLabel="Message"
                      placement="top"
                      className="w-full min-h-[48px] rounded-full border border-white/[0.1] bg-[#13131C] pl-4 pr-10 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setEmojiPickerOpen((v) => !v);
                        setAttachMenuOpen(false);
                      }}
                      aria-label="Emoji"
                      className="absolute right-1.5 h-8 w-8 inline-flex items-center justify-center rounded-full text-[#F5C563] hover:bg-white/[0.08] cursor-pointer"
                    >
                      <Smile className="h-5 w-5" />
                    </button>
                  </div>
                </>
              )}

              {composerText.trim().length > 0 && !voiceRecordingActive ? (
                <button
                  type="submit"
                  disabled={sending}
                  aria-label="Send message"
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-[#F5C563] hover:bg-white/[0.08] cursor-pointer shrink-0"
                >
                  {sending ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Send className="h-5 w-5 fill-current" />
                  )}
                </button>
              ) : (
                <VoiceNoteRecorderBar
                  onRecordingStateChange={setVoiceRecordingActive}
                  onSendVoiceNote={handleSendRecordedVoiceNote}
                  onPermissionDenied={() => setMicPermissionDeniedOpen(true)}
                  onNotify={onNotify}
                />
              )}
            </form>
          )}
        </div>
      ) : selectedGroup ? (
        /* ================================================================
           GROUP CHAT SCREEN (2 TO 8 PARTICIPANTS)
        ================================================================ */
        <div className="flex h-full flex-col flex-1 min-h-0">
          {/* Group Header */}
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0B0B10]/90 backdrop-blur-md px-3 py-2.5 shrink-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedGroupId(null);
                  setReactionTargetId(null);
                }}
                aria-label="Back to messages"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-[#F5C563] hover:bg-white/[0.06] cursor-pointer shrink-0"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>

              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="h-10 w-10 rounded-full border border-[#E6A93C]/35 bg-[#E6A93C]/15 text-[#F5C563] flex items-center justify-center shrink-0">
                  <Users className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-bold text-[#FAFAFA] truncate">
                    {selectedGroup.name}
                  </h2>
                  <p className="text-[11px] text-[#A1A1AA] truncate">
                    {selectedGroup.participantUids.length} members
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void startGroupCall(selectedGroup, 'audio')}
                aria-label="Group audio call"
                title="Group Voice Call"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-[#F5C563] hover:border-[#E6A93C]/50 hover:bg-[#E6A93C]/12 transition-colors cursor-pointer"
              >
                <Phone className="h-4.5 w-4.5" />
              </button>
              <button
                type="button"
                onClick={() => void startGroupCall(selectedGroup, 'video')}
                aria-label="Group video call"
                title="Group Video Call"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-[#F5C563] hover:border-[#E6A93C]/50 hover:bg-[#E6A93C]/12 transition-colors cursor-pointer"
              >
                <Video className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>

          {/* Group Messages List */}
          <div
            onClick={() => setReactionTargetId(null)}
            className="flex-1 overflow-y-auto px-3.5 sm:px-5 py-4 space-y-2.5 bg-[#07070A]"
          >
            {groupMessagesError ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-xs text-amber-200">
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                  <span className="truncate">{groupMessagesError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setGroupRetryTick((t) => t + 1)}
                  className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-[#09090B] text-xs font-semibold text-amber-300 hover:bg-amber-950/60 cursor-pointer shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Retry</span>
                </button>
              </div>
            ) : loadingGroupMessages ? (
              <div className="space-y-3 py-4 animate-pulse">
                <div className="h-10 w-2/3 rounded-2xl bg-[#13131C]" />
                <div className="ml-auto h-10 w-1/2 rounded-2xl bg-[#282010]/70" />
              </div>
            ) : renderedGroupMessages.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <Users className="h-10 w-10 mx-auto text-[#F5C563]" />
                <p className="font-display text-sm font-bold text-[#FAFAFA]">{selectedGroup.name}</p>
                <p className="text-xs text-[#71717A] max-w-[240px] mx-auto">
                  Start chatting, send voice notes, or start a group voice or video call (up to 8 participants).
                </p>
              </div>
            ) : (
              renderedGroupMessages.map((msg, idx) => {
                const isMine = msg.senderId === user.uid;
                const prev = idx > 0 ? renderedGroupMessages[idx - 1] : null;
                const showDivider = !prev || msg.timestampMs - prev.timestampMs > 15 * 60 * 1000;
                const reactionValues = Object.values(msg.reactions);
                const bigEmoji = msg.type === 'emoji' && isEmojiOnly(msg.content);

                return (
                  <div key={msg.id} className="space-y-1.5">
                    {showDivider && (
                      <div className="py-2 text-center">
                        <span className="text-[11px] font-medium text-[#71717A]">
                          {formatMessageDivider(msg.timestampMs)}
                        </span>
                      </div>
                    )}

                    <div className={`group flex items-end gap-1.5 ${isMine ? 'justify-end' : 'justify-start'}`}>
                      {!isMine && (
                        <UserAvatar
                          name={msg.senderName}
                          avatarUrl={msg.senderAvatar}
                          size="xs"
                          className="mb-1 shrink-0"
                        />
                      )}

                      <div
                        className={`relative max-w-[78%] ${isMine ? 'items-end' : 'items-start'} flex flex-col`}
                        onTouchStart={() => !msg.optimistic && handleLongPressStart(msg.id)}
                        onTouchEnd={handleLongPressCancel}
                        onTouchMove={handleLongPressCancel}
                        onContextMenu={(e) => {
                          if (msg.optimistic) return;
                          e.preventDefault();
                          setReactionTargetId(msg.id);
                        }}
                      >
                        {!isMine && (
                          <span className="text-[10px] font-semibold text-[#71717A] mb-0.5 ml-1">
                            {msg.senderName}
                            {msg.senderUsername ? (
                              <span className="ml-1 font-mono text-[#E5A93B]">@{msg.senderUsername}</span>
                            ) : null}
                          </span>
                        )}

                        {reactionTargetId === msg.id && !msg.optimistic && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={`absolute -top-11 z-30 flex items-center gap-1 rounded-full border border-[#27272A] bg-[#18181B] px-2 py-1 shadow-xl ${
                              isMine ? 'right-0' : 'left-0'
                            }`}
                          >
                            {CHAT_REACTION_EMOJIS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => {
                                  setReactionTargetId(null);
                                  void toggleGroupMessageReaction({
                                    groupId: selectedGroup.id,
                                    message: msg,
                                    myUid: user.uid,
                                    emoji,
                                  });
                                }}
                                className="h-7 w-7 flex items-center justify-center rounded-full text-base hover:scale-125 hover:bg-[#27272A] transition-transform cursor-pointer"
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        )}

                        <div
                          className={`${
                            bigEmoji
                              ? 'px-1 py-0.5 text-4xl leading-none bg-transparent'
                              : isMine
                                ? 'rounded-2xl rounded-br-md bg-gradient-to-br from-[#282010] to-[#1A140A] border border-[#E6A93C]/45 text-[#FAFAFA] px-3.5 py-2'
                                : 'rounded-2xl rounded-bl-md bg-[#13131C] border border-white/[0.09] text-[#FAFAFA] px-3.5 py-2'
                          } ${msg.optimistic ? 'opacity-75' : ''} space-y-2 shadow-sm`}
                        >
                          {msg.type === 'image' && msg.mediaUrl && (
                            <button
                              type="button"
                              onClick={() => setLightboxImageUrl(msg.mediaUrl || null)}
                              className="block overflow-hidden rounded-xl cursor-pointer"
                            >
                              <img
                                src={msg.mediaUrl}
                                alt={msg.attachmentName || 'Attachment'}
                                className="max-h-60 w-auto rounded-xl object-cover"
                              />
                            </button>
                          )}

                          {msg.type === 'video' && msg.mediaUrl && (
                            <video
                              src={msg.mediaUrl}
                              controls
                              playsInline
                              className="max-h-60 w-full rounded-xl bg-black"
                            />
                          )}

                          {msg.type === 'movie' && msg.sharedMovie && (
                            <button
                              type="button"
                              onClick={() => onOpenMovieById(msg.sharedMovie!.movieId)}
                              className={`flex w-full items-center gap-2.5 rounded-xl p-2 text-left transition-colors cursor-pointer ${
                                isMine ? 'bg-black/25 hover:bg-black/35' : 'bg-white/[0.06] hover:bg-white/[0.1]'
                              }`}
                            >
                              <img
                                src={msg.sharedMovie.posterUrl}
                                alt={msg.sharedMovie.title}
                                className="h-12 w-9 rounded object-cover shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#FAFAFA] truncate">{msg.sharedMovie.title}</p>
                                <p className="text-[10px] text-[#A1A1AA]">
                                  {msg.sharedMovie.genre} · {msg.sharedMovie.year}
                                </p>
                              </div>
                            </button>
                          )}

                          {msg.type === 'voice_note' && (
                            <VoiceNoteBubble
                              messageId={msg.id}
                              mediaUrl={msg.mediaUrl}
                              durationSec={msg.voiceDurationSec}
                              waveform={msg.voiceWaveform}
                              isMine={isMine}
                              optimistic={msg.optimistic}
                              uploadProgressPct={msg.uploadProgressPct}
                              uploadFailed={msg.uploadFailed}
                              onRetryUpload={() => handleRetryVoiceNote(msg.id)}
                            />
                          )}

                          {msg.type === 'call_log' && (
                            <button
                              type="button"
                              onClick={() =>
                                void startGroupCall(
                                  selectedGroup,
                                  msg.callHistory?.mode === 'video' ? 'video' : 'audio'
                                )
                              }
                              className="flex items-center gap-2 text-left cursor-pointer"
                            >
                              {msg.callHistory?.status === 'missed' ||
                              msg.callHistory?.status === 'declined' ||
                              msg.callHistory?.status === 'busy' ||
                              msg.callHistory?.status === 'cancelled' ? (
                                <PhoneMissed className="h-4 w-4 text-rose-400 shrink-0" />
                              ) : msg.callHistory?.mode === 'video' ? (
                                <Video className="h-4 w-4 text-[#F5C563] shrink-0" />
                              ) : (
                                <Phone className="h-4 w-4 text-[#F5C563] shrink-0" />
                              )}
                              <div className="min-w-0">
                                <p className="text-xs font-bold leading-snug text-[#FAFAFA]">{msg.content}</p>
                                {(msg.callHistory?.status === 'missed' ||
                                  msg.callHistory?.status === 'declined') && (
                                  <p className="text-[10px] text-[#A1A1AA]">Tap to start call</p>
                                )}
                              </div>
                            </button>
                          )}

                          {msg.deleted ? (
                            <p className={`italic text-xs ${isMine ? 'text-[#A1A1AA]' : 'text-[#71717A]'}`}>
                              [Message deleted]
                            </p>
                          ) : msg.content && msg.type !== 'call_log' && msg.type !== 'voice_note' ? (
                            <p className={bigEmoji ? 'text-4xl' : 'text-[13.5px] leading-snug break-words whitespace-pre-wrap'}>
                              <MentionText text={msg.content} />
                            </p>
                          ) : null}
                        </div>

                        {reactionValues.length > 0 && !msg.deleted && (
                          <div
                            className={`-mt-2 z-10 inline-flex items-center gap-0.5 rounded-full border border-[#27272A] bg-[#18181B] px-1.5 py-0.5 text-xs shadow ${
                              isMine ? 'self-end mr-1' : 'self-start ml-1'
                            }`}
                          >
                            {reactionValues.map((e, rIdx) => (
                              <span key={`${msg.id}_gr_${rIdx}`}>{e}</span>
                            ))}
                          </div>
                        )}
                      </div>

                      {!msg.optimistic && !msg.deleted && (isMine || isAdmin) && selectedGroup && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void softDeleteGroupMessage(selectedGroup.id, msg.id).catch(() =>
                              onNotify('Could not delete message.')
                            );
                          }}
                          aria-label="Delete group message"
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 h-7 w-7 inline-flex items-center justify-center rounded-full text-[#71717A] hover:bg-[#18181B] hover:text-red-400 transition-opacity cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {isMine && msg.optimistic && (
                      <p className="text-right text-[10px] font-medium text-[#A1A1AA] pr-1">
                        Sending...
                      </p>
                    )}
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          {uploadingMediaPct !== null && (
            <div className="border-t border-white/[0.08] bg-[#0B0B10] px-3 py-2 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#A1A1AA]">
                <span>Uploading attachment...</span>
                <span className="font-mono">{uploadingMediaPct}%</span>
              </div>
              <div className="h-1 w-full rounded-full bg-[#27272A] overflow-hidden">
                <div className="h-full bg-[#E6A93C] transition-all" style={{ width: `${uploadingMediaPct}%` }} />
              </div>
            </div>
          )}

          {emojiPickerOpen && (
            <div className="border-t border-white/[0.08] bg-[#0B0B10] px-3 py-2 flex items-center justify-between gap-1 overflow-x-auto">
              {COMPOSER_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => setComposerText((prev) => `${prev}${emoji}`)}
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full text-xl hover:bg-white/[0.08] cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          {attachMenuOpen && (
            <div className="border-t border-white/[0.08] bg-[#0B0B10] px-3 py-2.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => mediaInputRef.current?.click()}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#07070A] text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer"
              >
                <ImagePlus className="h-4 w-4 text-[#F5C563]" />
                <span>Photo / Video</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAttachMenuOpen(false);
                  setMoviePickerOpen(true);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#07070A] text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer"
              >
                <Film className="h-4 w-4 text-[#F5C563]" />
                <span>Share Movie</span>
              </button>
            </div>
          )}

          <input
            ref={mediaInputRef}
            type="file"
            accept="image/*,video/*"
            onChange={(e) => void handleMediaFileSelected(e)}
            className="hidden"
          />

          {/* Group Composer */}
          <form
            onSubmit={(e) => void handleSubmitChatText(e)}
            className="flex items-center gap-1.5 border-t border-white/[0.08] bg-[#0B0B10]/90 backdrop-blur-md px-2.5 py-2 shrink-0"
          >
            {!voiceRecordingActive && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setAttachMenuOpen((v) => !v);
                    setEmojiPickerOpen(false);
                  }}
                  aria-label="Attachments"
                  className="studio-btn-gold min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full cursor-pointer shrink-0"
                >
                  <Plus className={`h-5 w-5 transition-transform ${attachMenuOpen ? 'rotate-45' : ''}`} />
                </button>

                <div className="relative flex-1 flex items-center">
                  <MentionInput
                    maxLength={2000}
                    value={composerText}
                    onChange={setComposerText}
                    placeholder={`Message ${selectedGroup.name}`}
                    ariaLabel={`Message ${selectedGroup.name}`}
                    placement="top"
                    className="w-full min-h-[48px] rounded-full border border-white/[0.1] bg-[#13131C] pl-4 pr-10 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setEmojiPickerOpen((v) => !v);
                      setAttachMenuOpen(false);
                    }}
                    aria-label="Emoji"
                    className="absolute right-1.5 h-8 w-8 inline-flex items-center justify-center rounded-full text-[#F5C563] hover:bg-white/[0.08] cursor-pointer"
                  >
                    <Smile className="h-5 w-5" />
                  </button>
                </div>
              </>
            )}

            {composerText.trim().length > 0 && !voiceRecordingActive ? (
              <button
                type="submit"
                disabled={sending}
                aria-label="Send message"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-[#F5C563] hover:bg-white/[0.08] cursor-pointer shrink-0"
              >
                {sending ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Send className="h-5 w-5 fill-current" />
                )}
              </button>
            ) : (
              <VoiceNoteRecorderBar
                onRecordingStateChange={setVoiceRecordingActive}
                onSendVoiceNote={handleSendRecordedVoiceNote}
                onPermissionDenied={() => setMicPermissionDeniedOpen(true)}
                onNotify={onNotify}
              />
            )}
          </form>
        </div>
      ) : (
        /* ================================================================
           MESSAGES INBOX SCREEN + FRIENDS TAB
        ================================================================ */
        <div className="flex h-full flex-col flex-1 min-h-0">
          {/* Top Bar */}
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-white/[0.08] bg-[#0B0B10]/90 backdrop-blur-md shrink-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={tab === 'friends' ? () => setTab('inbox') : onBack}
                aria-label="Back"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-[#FAFAFA] hover:bg-white/[0.06] cursor-pointer shrink-0"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <h1 className="font-display text-xl font-extrabold tracking-tight text-[#FAFAFA] truncate">
                {tab === 'friends' ? 'Friends' : 'Messages'}
              </h1>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setTab((t) => (t === 'friends' ? 'inbox' : 'friends'))}
                aria-label="Friends"
                title="Friends & Requests"
                className={`relative min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                  tab === 'friends'
                    ? 'bg-[#E6A93C] text-[#050507]'
                    : 'bg-white/[0.06] text-[#FAFAFA] hover:bg-white/[0.12]'
                }`}
              >
                <Users className="h-4.5 w-4.5" />
                {pendingRequestsCount > 0 && tab !== 'friends' && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                    {pendingRequestsCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="Messages settings"
                className="relative min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full bg-white/[0.06] text-[#FAFAFA] hover:bg-white/[0.12] cursor-pointer"
              >
                <Settings className="h-4.5 w-4.5" />
                {gearBadgeCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                    {gearBadgeCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setSearchOpen((prev) => {
                    const next = !prev;
                    if (next) {
                      window.setTimeout(() => searchInputRef.current?.focus(), 40);
                    } else {
                      setSearchQuery('');
                    }
                    return next;
                  });
                }}
                aria-label="Search messages and friends"
                className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                  searchOpen
                    ? 'bg-[#E6A93C] text-[#050507]'
                    : 'bg-white/[0.06] text-[#FAFAFA] hover:bg-white/[0.12]'
                }`}
              >
                <Search className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>

          {tab === 'friends' ? (
            <FriendsPanel
              currentUser={currentUserInfo}
              friendships={friendships}
              friendPresenceMap={friendPresenceMap}
              blockedUids={blockedUids}
              onStartChat={(friend) => {
                onSelectPartner(friend);
                setTab('inbox');
              }}
              onOpenProfile={onOpenProfile}
              onNotify={onNotify}
            />
          ) : (
            <div className="flex-1 overflow-y-auto flex flex-col">
              {/* Dismissible Call & Chat Notifications Opt-In Banner */}
              {(!notificationsEnabled ||
                pushDiag.permission !== 'granted' ||
                !pushDiag.fcmTokenSaved) &&
                !bannerDismissed && (
                  <div className="mx-3 mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-[#E5A93B]/35 bg-[#141418] px-3 py-2.5 text-xs">
                    <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[#D4D4D8]">
                        {pushDiag.permission === 'denied'
                          ? 'Call notifications are blocked in browser settings.'
                          : 'Enable call notifications to hear incoming rings and receive missed-call alerts.'}
                      </span>
                      {pushDiag.permission !== 'denied' && (
                        <button
                          type="button"
                          disabled={enablingCallPush}
                          onClick={async () => {
                            onToggleNotifications(true);
                            if (!user) {
                              onRequireAuth();
                              return;
                            }
                            setEnablingCallPush(true);
                            try {
                              const res = await enableCallNotifications({
                                uid: user.uid,
                                role: isAdmin ? 'admin' : 'user',
                                getIdToken,
                              });
                              onNotify(
                                res.ok
                                  ? 'Call notifications and ringtones enabled!'
                                  : res.error || 'Allow notifications in browser settings.'
                              );
                            } finally {
                              setEnablingCallPush(false);
                            }
                          }}
                          className="font-bold text-[#E5A93B] hover:underline cursor-pointer disabled:opacity-60"
                        >
                          {enablingCallPush ? 'Enabling...' : 'Enable call notifications'}
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setBannerDismissed(true)}
                      aria-label="Dismiss banner"
                      className="h-7 w-7 inline-flex items-center justify-center rounded-full text-[#A1A1AA] hover:bg-[#27272A] hover:text-white cursor-pointer shrink-0"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

              {/* Search Input (when opened) */}
              {searchOpen && (
                <div className="px-3 pt-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#71717A]" />
                    <input
                      ref={searchInputRef}
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search conversations and friends..."
                      className="w-full rounded-full border border-white/[0.1] bg-[#13131C] py-2 pl-10 pr-4 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Horizontal Scrolling Avatars Row: Your Note + Add Status + Friends & Pages */}
              <div className="flex items-start gap-3 overflow-x-auto px-3.5 pt-5 pb-3 border-b border-white/[0.06] shrink-0">
                {/* Item 1: Your Note */}
                <button
                  type="button"
                  onClick={() => {
                    setNoteDraft(myMessengerUser?.note || '');
                    setNoteModalOpen(true);
                  }}
                  className="relative flex flex-col items-center gap-1.5 w-[68px] shrink-0 cursor-pointer group pt-2"
                >
                  <div className="absolute -top-1 left-1/2 -translate-x-1/2 z-10 max-w-[74px] rounded-2xl border border-[#27272A] bg-[#1C1C21] px-2 py-0.5 text-[10px] font-medium text-[#E4E4E7] shadow-md truncate">
                    {myMessengerUser?.note?.trim() ? myMessengerUser.note : 'Share a note…'}
                  </div>
                  <div
                    className={`rounded-full p-0.5 ${
                      statusGroupIndexByUid.has(user.uid) ? 'ring-2 ring-[#E6A93C]' : ''
                    }`}
                  >
                    <UserAvatar
                      name={currentUserInfo.displayName}
                      avatarUrl={currentUserInfo.avatarUrl}
                      size="lg"
                    />
                  </div>
                  <span className="text-[11px] font-medium text-[#A1A1AA] group-hover:text-[#FAFAFA] truncate w-full text-center">
                    Your note
                  </span>
                </button>

                {/* Item 2: + Add Status */}
                <button
                  type="button"
                  onClick={() => setStatusCreatorOpen(true)}
                  className="flex flex-col items-center gap-1.5 w-[68px] shrink-0 cursor-pointer group pt-2"
                >
                  <div className="h-14 w-14 rounded-full border-2 border-dashed border-[#E6A93C]/70 bg-[#E6A93C]/10 flex items-center justify-center text-[#F5C563] group-hover:bg-[#E6A93C]/20 transition-colors">
                    <Plus className="h-6 w-6" />
                  </div>
                  <span className="text-[11px] font-medium text-[#FAFAFA] truncate w-full text-center">
                    Add status
                  </span>
                </button>

                {/* Own Status Viewer Circle if user has active statuses */}
                {statusGroupIndexByUid.has(user.uid) && (
                  <button
                    type="button"
                    onClick={() => setStatusViewerGroupIdx(statusGroupIndexByUid.get(user.uid) ?? 0)}
                    className="flex flex-col items-center gap-1.5 w-[68px] shrink-0 cursor-pointer pt-2"
                  >
                    <div className="rounded-full p-0.5 ring-2 ring-[#E6A93C]">
                      <UserAvatar
                        name={currentUserInfo.displayName}
                        avatarUrl={currentUserInfo.avatarUrl}
                        size="lg"
                      />
                    </div>
                    <span className="text-[11px] font-semibold text-[#F5C563] truncate w-full text-center">
                      Your status
                    </span>
                  </button>
                )}

                {/* Accepted Friends Avatars (Gold Ring for Status, Green Dot for Online) */}
                {acceptedFriends.map((friend) => {
                  const statusIdx = statusGroupIndexByUid.get(friend.uid);
                  const hasStatus = statusIdx !== undefined;
                  return (
                    <button
                      key={friend.uid}
                      type="button"
                      onClick={() => {
                        if (hasStatus) {
                          setStatusViewerGroupIdx(statusIdx!);
                        } else {
                          onSelectPartner({
                            uid: friend.uid,
                            displayName: friend.name,
                            avatarUrl: friend.avatar,
                          });
                        }
                      }}
                      className="relative flex flex-col items-center gap-1.5 w-[68px] shrink-0 cursor-pointer group pt-2"
                    >
                      {friend.note && (
                        <div className="absolute -top-1 left-1/2 -translate-x-1/2 z-10 max-w-[72px] rounded-2xl border border-[#27272A] bg-[#1C1C21] px-2 py-0.5 text-[10px] text-[#E4E4E7] shadow truncate">
                          {friend.note}
                        </div>
                      )}
                      <div className="relative">
                        <div
                          className={`rounded-full p-0.5 ${
                            hasStatus ? 'ring-2 ring-[#E6A93C]' : ''
                          }`}
                        >
                          <UserAvatar name={friend.name} avatarUrl={friend.avatar} size="lg" />
                        </div>
                        {friend.isOnline && (
                          <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-[#09090B] bg-emerald-500" />
                        )}
                      </div>
                      <span className="text-[11px] font-medium text-[#FAFAFA] truncate w-full text-center">
                        {friend.name.split(' ')[0]}
                      </span>
                    </button>
                  );
                })}

                {/* Official Temple Cinema Page Quick Avatar */}
                <button
                  type="button"
                  onClick={onOpenReels}
                  className="flex flex-col items-center gap-1.5 w-[68px] shrink-0 cursor-pointer pt-2"
                >
                  <div className="relative h-14 w-14 rounded-full border border-[#E5A93B]/60 bg-[#E5A93B]/15 flex items-center justify-center text-[#E5A93B]">
                    <Sparkles className="h-6 w-6" />
                    <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-[#09090B] bg-emerald-500" />
                  </div>
                  <span className="text-[11px] font-medium text-[#A1A1AA] truncate w-full text-center">
                    Temple Reels
                  </span>
                </button>
              </div>

              {/* Conversation Rows */}
              <div className="flex-1 divide-y divide-white/[0.06] pb-20">
                {visibleConversations.length === 0 && visibleGroups.length === 0 && matchingFriendsNotInList.length === 0 ? (
                  <div className="px-6 py-12 text-center space-y-3">
                    <div className="mx-auto h-12 w-12 rounded-full border border-[#E6A93C]/35 bg-[#E6A93C]/15 flex items-center justify-center text-[#F5C563]">
                      <MessageCircle className="h-6 w-6" />
                    </div>
                    <p className="text-sm font-bold text-[#FAFAFA]">
                      {acceptedFriends.length === 0
                        ? 'Add friends to start chatting'
                        : 'No conversations yet'}
                    </p>
                    <p className="text-xs text-[#71717A] max-w-[260px] mx-auto">
                      {acceptedFriends.length === 0
                        ? 'Only accepted friends can message each other and view statuses.'
                        : 'Tap the + button below to message a friend or create a group chat.'}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        acceptedFriends.length === 0
                          ? setTab('friends')
                          : setNewChatPickerOpen(true)
                      }
                      className="studio-btn-gold min-h-[44px] rounded-xl px-5 py-2 text-xs font-bold cursor-pointer"
                    >
                      {acceptedFriends.length === 0 ? 'Find Friends' : 'Start a Chat'}
                    </button>
                  </div>
                ) : (
                  <>
                    {/* Group Chat Rows */}
                    {visibleGroups.map((gRow) => {
                      const isUnread = gRow.unread > 0;
                      return (
                        <button
                          key={gRow.group.id}
                          type="button"
                          onClick={() => {
                            onSelectPartner(null);
                            setSelectedGroupId(gRow.group.id);
                          }}
                          className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
                        >
                          <div className="relative h-12 w-12 rounded-full border border-[#E6A93C]/35 bg-[#E6A93C]/15 text-[#F5C563] flex items-center justify-center shrink-0">
                            <Users className="h-5 w-5" />
                            <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-[#18181B] border border-[#27272A] px-1 text-[9px] font-bold text-[#FAFAFA]">
                              {gRow.group.participantUids.length}
                            </span>
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <p
                                className={`text-sm truncate ${
                                  isUnread
                                    ? 'font-extrabold text-[#FAFAFA]'
                                    : 'font-semibold text-[#E4E4E7]'
                                }`}
                              >
                                {gRow.group.name}
                              </p>
                              <span className="text-[11px] text-[#71717A] shrink-0">
                                {formatTime(new Date(gRow.group.lastMessage.timestampMs).toISOString())}
                              </span>
                            </div>
                            <p
                              className={`mt-0.5 text-xs truncate ${
                                isUnread ? 'font-bold text-[#FAFAFA]' : 'text-[#A1A1AA]'
                              }`}
                            >
                              {gRow.preview}
                            </p>
                          </div>

                          {isUnread && (
                            <div className="shrink-0 flex items-center pl-1">
                              <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold text-white">
                                {gRow.unread > 99 ? '99+' : gRow.unread}
                              </span>
                            </div>
                          )}
                        </button>
                      );
                    })}

                    {/* 1:1 Conversation Rows */}
                    {visibleConversations.map((row) => {
                      const isUnread = row.unread > 0;
                      return (
                        <button
                          key={row.conversation.id}
                          type="button"
                          onClick={() =>
                            onSelectPartner({
                              uid: row.partnerUid,
                              displayName: row.partnerName,
                              avatarUrl: row.partnerAvatar,
                            })
                          }
                          className="flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-[#111114] transition-colors cursor-pointer"
                        >
                          <div className="relative shrink-0">
                            <UserAvatar
                              name={row.partnerName}
                              avatarUrl={row.partnerAvatar}
                              size="lg"
                            />
                            {row.isOnline && (
                              <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-[#09090B] bg-emerald-500" />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <p
                                className={`text-sm truncate ${
                                  isUnread
                                    ? 'font-extrabold text-[#FAFAFA]'
                                    : 'font-semibold text-[#E4E4E7]'
                                }`}
                              >
                                {row.partnerName}
                              </p>
                              <span className="text-[11px] text-[#71717A] shrink-0">
                                {formatTime(new Date(row.conversation.lastMessage.timestampMs).toISOString())}
                              </span>
                            </div>
                            <p
                              className={`mt-0.5 text-xs truncate ${
                                isUnread
                                  ? 'font-bold text-[#FAFAFA]'
                                  : 'text-[#A1A1AA]'
                              }`}
                            >
                              {row.preview}
                            </p>
                          </div>

                          <div className="shrink-0 flex items-center pl-1">
                            {isUnread ? (
                              <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold text-white">
                                {row.unread > 99 ? '99+' : row.unread}
                              </span>
                            ) : row.isMine && row.seen ? (
                              <CheckCircle2
                                className="h-4 w-4 text-[#F5C563]"
                                aria-label="Seen"
                              />
                            ) : null}
                          </div>
                        </button>
                      );
                    })}

                    {/* Matching accepted friends from search that don't have a thread yet */}
                    {matchingFriendsNotInList.map((friend) => (
                      <button
                        key={`search_friend_${friend.uid}`}
                        type="button"
                        onClick={() =>
                          onSelectPartner({
                            uid: friend.uid,
                            displayName: friend.name,
                            avatarUrl: friend.avatar,
                          })
                        }
                        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
                      >
                        <div className="relative shrink-0">
                          <UserAvatar name={friend.name} avatarUrl={friend.avatar} size="lg" />
                          {friend.isOnline && (
                            <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-[#09090B] bg-emerald-500" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[#FAFAFA] truncate">
                            {friend.name}
                          </p>
                          <p className="text-xs text-[#F5C563]">Tap to start chatting</p>
                        </div>
                      </button>
                    ))}
                  </>
                )}
              </div>

              {/* Floating Gold "+" Button to Start New Chat */}
              <button
                type="button"
                onClick={() => setNewChatPickerOpen(true)}
                aria-label="New message"
                title="Start a new chat"
                className="studio-btn-gold fixed bottom-20 lg:bottom-8 right-5 sm:absolute sm:bottom-5 sm:right-5 z-30 h-14 w-14 rounded-full shadow-[0_12px_32px_rgba(230,169,60,0.3)] active:scale-95 transition-all flex items-center justify-center cursor-pointer"
              >
                <Plus className="h-6 w-6" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* ================================================================
          MODALS & OVERLAYS
      ================================================================ */}

      {/* Note Editor Modal */}
      {noteModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Share a note"
          className="fixed inset-0 z-[75] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setNoteModalOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSaveNote(e)}
            className="w-full max-w-xs rounded-2xl border border-[#27272A] bg-[#111114] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-[#FAFAFA]">Your Note</h2>
              <button
                type="button"
                onClick={() => setNoteModalOpen(false)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-full text-[#A1A1AA] hover:bg-[#18181B] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              maxLength={80}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Share a quick thought or movie mood..."
              autoFocus
              className="w-full rounded-xl border border-[#27272A] bg-[#09090B] px-3.5 py-2.5 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
            />
            <div className="flex items-center justify-between text-[11px] text-[#71717A]">
              <span>Visible to friends above your avatar</span>
              <span className="font-mono">{noteDraft.length}/80</span>
            </div>
            <div className="flex gap-2">
              {myMessengerUser?.note && (
                <button
                  type="button"
                  disabled={savingNote}
                  onClick={() => {
                    setNoteDraft('');
                    void updateMyNote({
                      uid: user.uid,
                      name: currentUserInfo.displayName,
                      avatar: currentUserInfo.avatarUrl,
                      note: '',
                    }).then(() => {
                      setNoteModalOpen(false);
                      onNotify('Note cleared.');
                    });
                  }}
                  className="min-h-[44px] rounded-xl border border-[#27272A] px-3 text-xs font-semibold text-[#A1A1AA] hover:text-red-400 cursor-pointer"
                >
                  Clear
                </button>
              )}
              <button
                type="submit"
                disabled={savingNote}
                className="studio-btn-gold min-h-[44px] flex-1 rounded-xl text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {savingNote ? 'Saving...' : 'Share Note'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Chat / Group Chat Picker Modal */}
      {newChatPickerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="New Message"
          className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-sm"
          onClick={() => {
            setNewChatPickerOpen(false);
            setNewGroupMode(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[82dvh] studio-glass rounded-t-3xl sm:rounded-2xl border border-white/[0.12] bg-[#0B0B10] p-4 flex flex-col space-y-3"
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
              <h2 className="font-display text-sm font-bold text-[#FAFAFA]">
                {newGroupMode ? 'New Group Chat (up to 8)' : 'New Message'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setNewChatPickerOpen(false);
                  setNewGroupMode(false);
                }}
                className="h-9 w-9 inline-flex items-center justify-center rounded-full text-[#A1A1AA] hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {acceptedFriends.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewGroupMode(false)}
                  className={`min-h-[40px] rounded-xl text-xs font-bold cursor-pointer ${
                    !newGroupMode
                      ? 'bg-[#E6A93C] text-[#050507]'
                      : 'border border-white/[0.1] bg-[#07070A] text-[#A1A1AA]'
                  }`}
                >
                  Direct Message
                </button>
                <button
                  type="button"
                  onClick={() => setNewGroupMode(true)}
                  className={`min-h-[40px] rounded-xl text-xs font-bold cursor-pointer ${
                    newGroupMode
                      ? 'bg-[#E6A93C] text-[#050507]'
                      : 'border border-white/[0.1] bg-[#07070A] text-[#A1A1AA]'
                  }`}
                >
                  Group Chat (2–8)
                </button>
              </div>
            )}

            {newGroupMode && (
              <input
                type="text"
                maxLength={50}
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="Group name (optional)..."
                className="w-full rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
              />
            )}

            <div className="flex-1 overflow-y-auto space-y-1.5">
              {acceptedFriends.length === 0 ? (
                <div className="py-8 text-center space-y-3">
                  <p className="text-xs text-[#A1A1AA]">
                    Add and accept a friend first to start chatting.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setNewChatPickerOpen(false);
                      setTab('friends');
                    }}
                    className="studio-btn-gold min-h-[44px] rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
                  >
                    Find &amp; Add Friends
                  </button>
                </div>
              ) : (
                acceptedFriends.map((friend) => {
                  const isPicked = newGroupMemberUids.includes(friend.uid);
                  return (
                    <button
                      key={friend.uid}
                      type="button"
                      onClick={() => {
                        if (newGroupMode) {
                          setNewGroupMemberUids((prev) => {
                            if (prev.includes(friend.uid)) {
                              return prev.filter((id) => id !== friend.uid);
                            }
                            if (prev.length >= 7) {
                              onNotify('Maximum 8 participants per group (you + 7 friends).');
                              return prev;
                            }
                            return [...prev, friend.uid];
                          });
                        } else {
                          setNewChatPickerOpen(false);
                          onSelectPartner({
                            uid: friend.uid,
                            displayName: friend.name,
                            avatarUrl: friend.avatar,
                          });
                        }
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                        newGroupMode && isPicked ? 'bg-[#E6A93C]/15 border border-[#E6A93C]/45' : 'hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="relative shrink-0">
                        <UserAvatar name={friend.name} avatarUrl={friend.avatar} size="md" />
                        {friend.isOnline && (
                          <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-[#111114] bg-emerald-500" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-[#FAFAFA] truncate">{friend.name}</p>
                        <p className="text-[11px] text-[#71717A]">
                          {friend.isOnline
                            ? 'Active now'
                            : friend.showActive
                              ? formatActiveAgo(friend.lastSeenMs)
                              : 'Friend'}
                        </p>
                      </div>
                      {newGroupMode && (
                        <span
                          className={`h-5 w-5 rounded-full border flex items-center justify-center text-[10px] font-bold ${
                            isPicked
                              ? 'border-[#E6A93C] bg-[#E6A93C] text-[#050507]'
                              : 'border-[#3F3F46]'
                          }`}
                        >
                          {isPicked ? '✓' : ''}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {newGroupMode && acceptedFriends.length > 0 && (
              <button
                type="button"
                disabled={creatingGroup || newGroupMemberUids.length === 0}
                onClick={() => void handleCreateGroupSubmit()}
                className="studio-btn-gold min-h-[44px] w-full rounded-xl text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {creatingGroup
                  ? 'Creating group...'
                  : `Create Group (${newGroupMemberUids.length + 1}/8)`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Share Movie Attachment Modal */}
      {moviePickerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Share a movie"
          className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-sm"
          onClick={() => setMoviePickerOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[75dvh] studio-glass rounded-t-3xl sm:rounded-2xl border border-white/[0.12] bg-[#0B0B10] p-4 flex flex-col space-y-3"
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
              <h2 className="font-display text-sm font-bold text-[#FAFAFA]">Share a Movie</h2>
              <button
                type="button"
                onClick={() => setMoviePickerOpen(false)}
                className="h-9 w-9 inline-flex items-center justify-center rounded-full text-[#A1A1AA] hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="search"
              value={movieQuery}
              onChange={(e) => setMovieQuery(e.target.value)}
              placeholder="Search movies..."
              className="w-full rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
            />
            <div className="flex-1 overflow-y-auto space-y-1.5">
              {filteredCatalogMovies.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMoviePickerOpen(false);
                    if (selectedGroup) {
                      void sendGroupMessageWithOptimism({
                        type: 'movie',
                        content: `Check out "${m.title}"`,
                        sharedMovie: m,
                      });
                    } else {
                      void sendMessageWithOptimism({
                        type: 'movie',
                        content: `Check out "${m.title}"`,
                        sharedMovie: m,
                      });
                    }
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-[#18181B] cursor-pointer"
                >
                  <img
                    src={m.posterUrl}
                    alt={m.title}
                    className="h-12 w-9 rounded object-cover shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[#FAFAFA] truncate">{m.title}</p>
                    <p className="text-[11px] text-[#71717A]">
                      {m.genre} · {m.year}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Image Attachment Lightbox */}
      {lightboxImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          onClick={() => setLightboxImageUrl(null)}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/95 p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxImageUrl(null)}
            aria-label="Close image preview"
            className="absolute right-4 top-4 h-11 w-11 inline-flex items-center justify-center rounded-full bg-white/10 text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxImageUrl}
            alt="Full attachment"
            className="max-h-[88dvh] max-w-full rounded-2xl object-contain"
          />
        </div>
      )}

      <StatusCreatorModal
        isOpen={statusCreatorOpen}
        user={currentUserInfo}
        acceptedFriendUids={acceptedFriendUids}
        onClose={() => setStatusCreatorOpen(false)}
        onCreated={() => {}}
        onNotify={onNotify}
      />

      {statusViewerGroupIdx !== null && statusGroups.length > 0 && (
        <StatusViewerModal
          groups={statusGroups}
          initialGroupIndex={statusViewerGroupIdx}
          currentUser={currentUserInfo}
          onClose={() => setStatusViewerGroupIdx(null)}
          onReplySent={(uid, displayName, avatarUrl) => {
            setStatusViewerGroupIdx(null);
            onSelectPartner({ uid, displayName, avatarUrl });
          }}
          onNotify={onNotify}
        />
      )}

      <MessagesSettingsModal
        isOpen={settingsOpen}
        uid={user.uid}
        showActive={myMessengerUser?.showActive !== false}
        whoCanCallMe={myMessengerUser?.whoCanCallMe || 'friends'}
        notificationsEnabled={notificationsEnabled}
        pendingRequestsCount={pendingRequestsCount}
        blockedUids={Array.from(blockedUids)}
        onToggleNotifications={onToggleNotifications}
        onOpenFriends={() => setTab('friends')}
        onClose={() => setSettingsOpen(false)}
        onNotify={onNotify}
      />

      <MediaPermissionModal
        isOpen={micPermissionDeniedOpen}
        mode="audio"
        denied
        targetLabel="Voice note"
        onContinue={() => setMicPermissionDeniedOpen(false)}
        onRetry={() => setMicPermissionDeniedOpen(false)}
        onClose={() => setMicPermissionDeniedOpen(false)}
      />
    </section>
  );
}
