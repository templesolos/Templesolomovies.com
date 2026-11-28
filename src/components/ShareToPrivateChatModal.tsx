import { useEffect, useMemo, useState } from 'react';
import { Loader2, Search, Send, Users, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { sendConversationMessage } from '../services/messengerService';
import type {
  Conversation,
  Friendship,
  MessengerUser,
  Movie,
  ReelPost,
} from '../types/cinema';
import { UserAvatar } from './UserAvatar';

interface ShareToPrivateChatModalProps {
  isOpen: boolean;
  reelToShare?: ReelPost | null;
  movieToShare?: Movie | null;
  friendships: Friendship[];
  conversations: Conversation[];
  friendPresenceMap: Record<string, MessengerUser>;
  blockedUids: Set<string>;
  onClose: () => void;
  onSent: (conversationId: string, partner: { uid: string; displayName: string; avatarUrl: string }) => void;
  onOpenFriends?: () => void;
  onNotify: (msg: string) => void;
}

export function ShareToPrivateChatModal({
  isOpen,
  reelToShare = null,
  movieToShare = null,
  friendships,
  conversations,
  friendPresenceMap,
  blockedUids,
  onClose,
  onSent,
  onOpenFriends,
  onNotify,
}: ShareToPrivateChatModalProps) {
  const { user, profile } = useAuth();
  const [queryText, setQueryText] = useState('');
  const [sendingUid, setSendingUid] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) setQueryText('');
  }, [isOpen]);

  const candidates = useMemo(() => {
    if (!user) return [];
    const seen = new Set<string>();
    const combined: Array<{ uid: string; displayName: string; avatarUrl: string; isOnline: boolean }> = [];

    const acceptedSet = new Set<string>();
    for (const f of friendships) {
      if (f.status !== 'accepted') continue;
      const partnerUid = f.participants.find((id) => id !== user.uid);
      if (partnerUid && !blockedUids.has(partnerUid)) {
        acceptedSet.add(partnerUid);
      }
    }

    // Recent conversations first
    for (const c of conversations) {
      const partnerUid = c.participants.find((id) => id !== user.uid);
      if (!partnerUid || !acceptedSet.has(partnerUid) || seen.has(partnerUid)) continue;
      seen.add(partnerUid);
      const presence = friendPresenceMap[partnerUid];
      combined.push({
        uid: partnerUid,
        displayName: presence?.name || c.participantNames[partnerUid] || 'Friend',
        avatarUrl: presence?.avatar || c.participantAvatars[partnerUid] || '',
        isOnline: Boolean(presence?.showActive && presence?.isOnline),
      });
    }

    // Remaining accepted friends
    for (const f of friendships) {
      if (f.status !== 'accepted') continue;
      const partnerUid = f.participants.find((id) => id !== user.uid);
      if (!partnerUid || !acceptedSet.has(partnerUid) || seen.has(partnerUid)) continue;
      seen.add(partnerUid);
      const presence = friendPresenceMap[partnerUid];
      combined.push({
        uid: partnerUid,
        displayName: presence?.name || f.userNames[partnerUid] || 'Friend',
        avatarUrl: presence?.avatar || f.userAvatars[partnerUid] || '',
        isOnline: Boolean(presence?.showActive && presence?.isOnline),
      });
    }

    const q = queryText.trim().toLowerCase();
    if (!q) return combined;
    return combined.filter((item) => item.displayName.toLowerCase().includes(q));
  }, [user, friendships, conversations, friendPresenceMap, blockedUids, queryText]);

  if (!isOpen || !user) return null;

  const handleSendToRecipient = async (recipient: {
    uid: string;
    displayName: string;
    avatarUrl: string;
  }) => {
    if (sendingUid) return;
    setSendingUid(recipient.uid);
    try {
      const conversationId = await sendConversationMessage({
        sender: {
          uid: user.uid,
          displayName: profile?.displayName || user.displayName || 'Member',
          avatarUrl: profile?.avatarUrl || user.photoURL || '',
        },
        recipient,
        content: reelToShare
          ? `Check out this reel by ${reelToShare.authorName}`
          : movieToShare
            ? `Check out "${movieToShare.title}" on Temple Cinema`
            : '',
        type: reelToShare ? 'reel' : 'movie',
        sharedReel: reelToShare
          ? {
              reelId: reelToShare.reelId,
              caption: reelToShare.caption,
              videoUrl: reelToShare.videoUrl,
              authorName: reelToShare.authorName,
              authorUid: reelToShare.authorUid,
            }
          : undefined,
        sharedMovie: movieToShare
          ? {
              movieId: movieToShare.id,
              title: movieToShare.title,
              genre: movieToShare.genre,
              year: movieToShare.year,
              quality: movieToShare.quality,
              posterUrl: movieToShare.posterUrl,
            }
          : undefined,
      });
      onSent(conversationId, recipient);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSendingUid(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Send to Friend"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#27272A] bg-[#111114] p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b border-[#27272A] pb-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#FAFAFA]">Send to Friend</h2>
            <p className="text-[11px] text-[#A1A1AA] truncate max-w-[260px]">
              {reelToShare
                ? `Reel by ${reelToShare.authorName}`
                : movieToShare
                  ? movieToShare.title
                  : 'Select an accepted friend'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#71717A]" />
          <input
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search friends..."
            className="w-full rounded-xl border border-[#27272A] bg-[#09090B] py-2 pl-9 pr-3 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#0084FF] focus:outline-none"
          />
        </div>

        <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
          {candidates.length === 0 ? (
            <div className="py-8 text-center space-y-3">
              <Users className="mx-auto h-6 w-6 text-[#0084FF]" />
              <p className="text-xs text-[#A1A1AA]">
                No accepted friends to send this to yet.
              </p>
              {onOpenFriends && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFriends();
                  }}
                  className="min-h-[38px] rounded-xl bg-[#0084FF] px-4 py-1.5 text-xs font-bold text-white cursor-pointer"
                >
                  Find Friends
                </button>
              )}
            </div>
          ) : (
            candidates.map((c) => (
              <div
                key={c.uid}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative shrink-0">
                    <UserAvatar name={c.displayName} avatarUrl={c.avatarUrl} size="sm" />
                    {c.isOnline && (
                      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-[#09090B] bg-emerald-500" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                      {c.displayName}
                    </p>
                    <p className="text-[10px] text-[#71717A]">
                      {c.isOnline ? 'Active now' : 'Friend'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={sendingUid === c.uid}
                  onClick={() => void handleSendToRecipient(c)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#0084FF] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#0073E6] disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {sendingUid === c.uid ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>Send</span>
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
