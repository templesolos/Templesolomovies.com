import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Loader2,
  MessageCircle,
  Search,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  acceptFriendRequest,
  declineOrRemoveFriend,
  formatActiveAgo,
  sendFriendRequest,
} from '../../services/messengerService';
import { searchMembersExactFirst } from '../../services/socialService';
import type {
  Friendship,
  MemberProfile,
  MessengerUser,
} from '../../types/cinema';
import { UserAvatar } from '../UserAvatar';

interface FriendsPanelProps {
  currentUser: { uid: string; displayName: string; avatarUrl?: string };
  friendships: Friendship[];
  friendPresenceMap: Record<string, MessengerUser>;
  blockedUids: Set<string>;
  onStartChat: (friend: { uid: string; displayName: string; avatarUrl?: string }) => void;
  onOpenProfile: (uid: string) => void;
  onNotify: (msg: string) => void;
}

export function FriendsPanel({
  currentUser,
  friendships,
  friendPresenceMap,
  blockedUids,
  onStartChat,
  onOpenProfile,
  onNotify,
}: FriendsPanelProps) {
  const [searchText, setSearchText] = useState('');
  const [directory, setDirectory] = useState<MemberProfile[]>([]);
  const [loadingDirectory, setLoadingDirectory] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const trimmed = searchText.trim();
    const delayMs = trimmed ? 300 : 0;
    setLoadingDirectory(true);
    const timerId = window.setTimeout(() => {
      void searchMembersExactFirst(trimmed, 50)
        .then((list) => {
          if (active) setDirectory(list);
        })
        .catch(() => {
          if (active) setDirectory([]);
        })
        .finally(() => {
          if (active) setLoadingDirectory(false);
        });
    }, delayMs);
    return () => {
      active = false;
      window.clearTimeout(timerId);
    };
  }, [searchText]);

  const friendshipByPartnerUid = useMemo(() => {
    const map = new Map<string, Friendship>();
    for (const f of friendships) {
      const otherUid = f.participants.find((id) => id !== currentUser.uid);
      if (otherUid) map.set(otherUid, f);
    }
    return map;
  }, [friendships, currentUser.uid]);

  const incomingRequests = useMemo(
    () =>
      friendships.filter(
        (f) =>
          f.status === 'pending' &&
          f.friendId === currentUser.uid &&
          !blockedUids.has(f.userId)
      ),
    [friendships, currentUser.uid, blockedUids]
  );

  const outgoingRequests = useMemo(
    () =>
      friendships.filter(
        (f) =>
          f.status === 'pending' &&
          f.userId === currentUser.uid &&
          !blockedUids.has(f.friendId)
      ),
    [friendships, currentUser.uid, blockedUids]
  );

  const acceptedFriends = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return friendships
      .filter((f) => f.status === 'accepted')
      .map((f) => {
        const partnerUid = f.participants.find((id) => id !== currentUser.uid) || '';
        const presence = friendPresenceMap[partnerUid];
        const dirEntry = directory.find((m) => m.uid === partnerUid);
        const name =
          presence?.name ||
          f.userNames[partnerUid] ||
          dirEntry?.displayName ||
          'Friend';
        const avatar =
          presence?.avatar ||
          f.userAvatars[partnerUid] ||
          dirEntry?.avatarUrl ||
          '';
        const isOnline = Boolean(presence?.showActive && presence?.isOnline);
        const showActive = presence ? presence.showActive : false;
        const lastSeenMs = presence?.lastSeenMs || f.updatedAtMs;
        return {
          friendship: f,
          uid: partnerUid,
          name,
          avatar,
          username: dirEntry?.username || '',
          isOnline,
          showActive,
          lastSeenMs,
        };
      })
      .filter((item) => {
        if (!item.uid || blockedUids.has(item.uid)) return false;
        if (!q) return true;
        return (
          item.name.toLowerCase().includes(q) ||
          item.username.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
        return b.lastSeenMs - a.lastSeenMs;
      });
  }, [friendships, currentUser.uid, friendPresenceMap, directory, blockedUids, searchText]);

  const activeNowFriends = useMemo(
    () => acceptedFriends.filter((f) => f.isOnline),
    [acceptedFriends]
  );

  const discoverPeople = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return directory
      .filter((m) => {
        if (m.uid === currentUser.uid || blockedUids.has(m.uid)) return false;
        const rel = friendshipByPartnerUid.get(m.uid);
        if (rel?.status === 'accepted') return false;
        if (!q) return true;
        return (
          m.displayName.toLowerCase().includes(q) ||
          m.username.toLowerCase().includes(q)
        );
      })
      .slice(0, 25);
  }, [directory, currentUser.uid, blockedUids, friendshipByPartnerUid, searchText]);

  const handleAccept = async (f: Friendship) => {
    if (busyId) return;
    setBusyId(f.friendshipId);
    try {
      await acceptFriendRequest(f, currentUser);
      const senderName = f.userNames[f.userId] || 'Friend';
      onNotify(`You and ${senderName} are now friends!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not accept friend request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeclineOrCancel = async (f: Friendship, label: string) => {
    if (busyId) return;
    setBusyId(f.friendshipId);
    try {
      await declineOrRemoveFriend(f, currentUser.uid);
      onNotify(label);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update friend.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSendRequest = async (member: MemberProfile) => {
    if (busyId) return;
    setBusyId(member.uid);
    try {
      const outcome = await sendFriendRequest({
        actor: currentUser,
        target: {
          uid: member.uid,
          displayName: member.displayName,
          avatarUrl: member.avatarUrl,
        },
      });
      if (outcome === 'accepted') {
        onNotify(`You and ${member.displayName} are now friends!`);
      } else if (outcome === 'already_friends') {
        onNotify(`Already friends with ${member.displayName}.`);
      } else {
        onNotify(`Friend request sent to ${member.displayName}.`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not send friend request.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-5">
      {/* Search Users & Friends */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#71717A]" />
        <input
          type="search"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          placeholder="Search friends or find people to add..."
          className="w-full rounded-full border border-[#27272A] bg-[#141418] py-2.5 pl-10 pr-4 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
        />
      </div>

      {/* Active Now Section */}
      {activeNowFriends.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#A1A1AA]">
              Active now ({activeNowFriends.length})
            </h3>
          </div>
          <div className="flex items-start gap-3 overflow-x-auto pb-1">
            {activeNowFriends.map((friend) => (
              <button
                key={friend.uid}
                type="button"
                onClick={() =>
                  onStartChat({
                    uid: friend.uid,
                    displayName: friend.name,
                    avatarUrl: friend.avatar,
                  })
                }
                className="flex flex-col items-center gap-1.5 w-16 shrink-0 cursor-pointer group"
              >
                <div className="relative">
                  <UserAvatar name={friend.name} avatarUrl={friend.avatar} size="lg" />
                  <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-[#09090B] bg-emerald-500" />
                </div>
                <span className="text-[11px] font-medium text-[#FAFAFA] truncate w-full text-center group-hover:text-[#F5C563]">
                  {friend.name.split(' ')[0]}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Incoming Friend Requests */}
      {incomingRequests.length > 0 && (
        <section className="space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#E6A93C]">
            Friend Requests ({incomingRequests.length})
          </h3>
          <div className="space-y-2">
            {incomingRequests.map((req) => {
              const name = req.userNames[req.userId] || 'Member';
              const avatar = req.userAvatars[req.userId] || '';
              const busy = busyId === req.friendshipId;
              return (
                <div
                  key={req.friendshipId}
                  className="flex items-center justify-between gap-2.5 rounded-2xl border border-[#27272A] bg-[#111114] p-2.5"
                >
                  <button
                    type="button"
                    onClick={() => onOpenProfile(req.userId)}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <UserAvatar name={name} avatarUrl={avatar} size="md" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#FAFAFA] truncate">{name}</p>
                      <p className="text-[11px] text-[#A1A1AA]">Sent you a friend request</p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAccept(req)}
                      className="min-h-[38px] inline-flex items-center gap-1 rounded-xl bg-[#E6A93C] px-3 py-1.5 text-xs font-bold text-[#050507] hover:bg-[#F5C563] disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Accept</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeclineOrCancel(req, 'Friend request declined.')}
                      aria-label="Decline"
                      className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] text-[#A1A1AA] hover:text-red-400 cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Accepted Friends List */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#A1A1AA]">
            Friends ({acceptedFriends.length})
          </h3>
        </div>
        {acceptedFriends.length === 0 ? (
          <div className="rounded-2xl border border-[#27272A] bg-[#111114] p-5 text-center space-y-1.5">
            <Users className="mx-auto h-6 w-6 text-[#E6A93C]" />
            <p className="text-xs font-semibold text-[#FAFAFA]">No accepted friends yet</p>
            <p className="text-[11px] text-[#71717A]">
              Add friends below so you can message, see active status, and share 24h statuses.
            </p>
          </div>
        ) : (
          <div className="space-y-1.5">
            {acceptedFriends.map((friend) => (
              <div
                key={friend.uid}
                className="flex items-center justify-between gap-2.5 rounded-2xl border border-[#27272A]/70 bg-[#111114] px-3 py-2"
              >
                <button
                  type="button"
                  onClick={() =>
                    onStartChat({
                      uid: friend.uid,
                      displayName: friend.name,
                      avatarUrl: friend.avatar,
                    })
                  }
                  className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="relative shrink-0">
                    <UserAvatar name={friend.name} avatarUrl={friend.avatar} size="md" />
                    {friend.isOnline && (
                      <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-[#111114] bg-emerald-500" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#FAFAFA] truncate">{friend.name}</p>
                    <p className={`text-[11px] truncate ${friend.isOnline ? 'text-emerald-400 font-medium' : 'text-[#71717A]'}`}>
                      {friend.isOnline
                        ? 'Active now'
                        : friend.showActive
                          ? formatActiveAgo(friend.lastSeenMs)
                          : 'Friend'}
                    </p>
                  </div>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onStartChat({
                        uid: friend.uid,
                        displayName: friend.name,
                        avatarUrl: friend.avatar,
                      })
                    }
                    aria-label={`Message ${friend.name}`}
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full bg-[#E6A93C]/15 text-[#F5C563] hover:bg-[#E6A93C] hover:text-[#050507] transition-colors cursor-pointer"
                  >
                    <MessageCircle className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={busyId === friend.friendship.friendshipId}
                    onClick={() =>
                      void handleDeclineOrCancel(
                        friend.friendship,
                        `Removed ${friend.name} from friends.`
                      )
                    }
                    title="Unfriend"
                    aria-label={`Unfriend ${friend.name}`}
                    className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full border border-[#27272A] text-[#71717A] hover:border-red-500/40 hover:text-red-400 transition-colors cursor-pointer"
                  >
                    <UserMinus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Sent Friend Requests */}
      {outgoingRequests.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#A1A1AA]">
            Sent Requests ({outgoingRequests.length})
          </h3>
          <div className="space-y-1.5">
            {outgoingRequests.map((req) => {
              const name = req.userNames[req.friendId] || 'Member';
              const avatar = req.userAvatars[req.friendId] || '';
              return (
                <div
                  key={req.friendshipId}
                  className="flex items-center justify-between gap-2.5 rounded-2xl border border-[#27272A]/70 bg-[#111114] px-3 py-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar name={name} avatarUrl={avatar} size="sm" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#FAFAFA] truncate">{name}</p>
                      <p className="text-[11px] text-[#71717A]">Pending acceptance</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === req.friendshipId}
                    onClick={() => void handleDeclineOrCancel(req, 'Friend request cancelled.')}
                    className="min-h-[34px] rounded-lg border border-[#27272A] px-2.5 py-1 text-[11px] font-semibold text-[#A1A1AA] hover:text-red-400 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Discover People to Add */}
      <section className="space-y-2.5 pb-6">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#A1A1AA]">
          Add Friends
        </h3>
        {loadingDirectory && discoverPeople.length === 0 ? (
          <div className="py-6 flex justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-[#E6A93C]" />
          </div>
        ) : discoverPeople.length === 0 ? (
          <p className="text-xs text-[#71717A] py-3">
            No matching people found to add right now.
          </p>
        ) : (
          <div className="space-y-1.5">
            {discoverPeople.map((member) => {
              const rel = friendshipByPartnerUid.get(member.uid);
              const isOutgoing = rel?.status === 'pending' && rel.userId === currentUser.uid;
              const isIncoming = rel?.status === 'pending' && rel.friendId === currentUser.uid;
              return (
                <div
                  key={member.uid}
                  className="flex items-center justify-between gap-2.5 rounded-2xl border border-[#27272A]/70 bg-[#111114] px-3 py-2"
                >
                  <button
                    type="button"
                    onClick={() => onOpenProfile(member.uid)}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <UserAvatar
                      name={member.displayName}
                      avatarUrl={member.avatarUrl}
                      size="md"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                        {member.displayName}
                      </p>
                      <p className="font-mono text-[11px] text-[#71717A] truncate">
                        @{member.username}
                      </p>
                    </div>
                  </button>

                  {isIncoming && rel ? (
                    <button
                      type="button"
                      disabled={busyId === rel.friendshipId}
                      onClick={() => void handleAccept(rel)}
                      className="min-h-[38px] inline-flex items-center gap-1 rounded-xl bg-[#E6A93C] px-3 py-1.5 text-xs font-bold text-[#050507] hover:bg-[#F5C563] cursor-pointer"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>Accept</span>
                    </button>
                  ) : isOutgoing ? (
                    <span className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#A1A1AA]">
                      Pending
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busyId === member.uid}
                      onClick={() => void handleSendRequest(member)}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[#E6A93C]/15 border border-[#E6A93C]/40 px-3 py-1.5 text-xs font-bold text-[#F5C563] hover:bg-[#E6A93C] hover:text-[#050507] transition-colors cursor-pointer"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
