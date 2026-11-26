import { useEffect, useMemo, useState } from 'react';
import { Loader2, Search, Send, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  listMemberProfiles,
  sendPrivateMessage,
} from '../services/socialService';
import type {
  MemberProfile,
  Movie,
  PrivateChatThread,
  ReelPost,
} from '../types/cinema';
import { UserAvatar } from './UserAvatar';

interface ShareToPrivateChatModalProps {
  isOpen: boolean;
  reelToShare?: ReelPost | null;
  movieToShare?: Movie | null;
  chats: PrivateChatThread[];
  blockedUids: Set<string>;
  onClose: () => void;
  onSent: (chatId: string, recipientName: string) => void;
  onNotify: (msg: string) => void;
}

export function ShareToPrivateChatModal({
  isOpen,
  reelToShare = null,
  movieToShare = null,
  chats,
  blockedUids,
  onClose,
  onSent,
  onNotify,
}: ShareToPrivateChatModalProps) {
  const { user, profile } = useAuth();
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [sendingUid, setSendingUid] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !user) return;
    setLoading(true);
    void listMemberProfiles(50)
      .then((list) => setMembers(list))
      .catch(() => setMembers([]))
      .finally(() => setLoading(false));
  }, [isOpen, user]);

  const candidates = useMemo(() => {
    if (!user) return [];
    const seen = new Set<string>();
    const combined: Array<{ uid: string; displayName: string; username: string; avatarUrl: string }> = [];

    for (const c of chats) {
      const partnerUid = c.participants.find((id) => id !== user.uid);
      if (!partnerUid || blockedUids.has(partnerUid) || seen.has(partnerUid)) continue;
      seen.add(partnerUid);
      combined.push({
        uid: partnerUid,
        displayName: c.participantNames[partnerUid] || 'Member',
        username: '',
        avatarUrl: c.participantAvatars[partnerUid] || '',
      });
    }

    for (const m of members) {
      if (m.uid === user.uid || blockedUids.has(m.uid) || seen.has(m.uid)) continue;
      seen.add(m.uid);
      combined.push({
        uid: m.uid,
        displayName: m.displayName,
        username: m.username,
        avatarUrl: m.avatarUrl,
      });
    }

    const q = queryText.trim().toLowerCase();
    if (!q) return combined;
    return combined.filter(
      (item) =>
        item.displayName.toLowerCase().includes(q) ||
        item.username.toLowerCase().includes(q)
    );
  }, [user, chats, members, blockedUids, queryText]);

  if (!isOpen || !user) return null;

  const handleSendToRecipient = async (recipient: {
    uid: string;
    displayName: string;
    avatarUrl: string;
  }) => {
    if (sendingUid) return;
    setSendingUid(recipient.uid);
    try {
      const chatId = await sendPrivateMessage({
        sender: {
          uid: user.uid,
          displayName: profile?.displayName || user.displayName || 'Member',
          avatarUrl: profile?.avatarUrl || user.photoURL || '',
        },
        recipient,
        text: reelToShare
          ? `Check out this reel by ${reelToShare.authorName}`
          : movieToShare
            ? `Check out "${movieToShare.title}" on Temple Cinema`
            : '',
        messageType: reelToShare ? 'reel' : 'movie',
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
      onSent(chatId, recipient.displayName);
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
      aria-label="Send to Private Chat"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#27272A] bg-[#111114] p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b border-[#27272A] pb-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#FAFAFA]">Send to Private Chat</h2>
            <p className="text-[11px] text-[#A1A1AA] truncate max-w-[260px]">
              {reelToShare
                ? `Reel by ${reelToShare.authorName}`
                : movieToShare
                  ? movieToShare.title
                  : 'Select a member'}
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
            placeholder="Search members..."
            className="w-full rounded-xl border border-[#27272A] bg-[#09090B] py-2 pl-9 pr-3 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
          />
        </div>

        <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
          {loading && candidates.length === 0 ? (
            <div className="py-8 flex justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-[#E5A93B]" />
            </div>
          ) : candidates.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#71717A]">
              No members available to message yet.
            </p>
          ) : (
            candidates.map((c) => (
              <div
                key={c.uid}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <UserAvatar name={c.displayName} avatarUrl={c.avatarUrl} size="sm" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                      {c.displayName}
                    </p>
                    {c.username && (
                      <p className="text-[11px] font-mono text-[#71717A] truncate">
                        @{c.username}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={sendingUid === c.uid}
                  onClick={() => void handleSendToRecipient(c)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#E5A93B] px-3 py-1.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-50 cursor-pointer shrink-0"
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
