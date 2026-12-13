import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bookmark,
  Camera,
  Check,
  CheckCircle2,
  Edit3,
  Film,
  Loader2,
  Lock,
  Maximize2,
  MessageCircle,
  Play,
  QrCode,
  ShieldCheck,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  acceptFriendRequest,
  buildPairId,
  declineOrRemoveFriend,
  sendFriendRequest,
} from '../services/messengerService';
import {
  blockUser,
  checkUsernameAvailability,
  fetchMemberProfile,
  fetchSavedReels,
  isFollowingUser,
  savedReelToReelPost,
  subscribeUserReels,
  toggleFollowUser,
  toggleSaveReel,
  unblockUser,
  uploadAvatarToStorage,
} from '../services/socialService';
import type { Friendship, MemberProfile, ReelPost, SavedReelItem } from '../types/cinema';
import { getUsernameChangeStatus, normalizeUsername, validateUsername } from '../utils/username';
import { ProfilePhotoLightbox } from './ProfilePhotoLightbox';
import { QrCodeModal } from './social/QrCodeModal';
import { SafetyReportModal } from './SafetyReportModal';
import { UserAvatar } from './UserAvatar';

interface ProfileViewModalProps {
  targetUid: string | null;
  blockedUids: Set<string>;
  onClose: () => void;
  onRequireAuth: () => void;
  onStartChat: (target: MemberProfile) => void;
  onOpenReel: (reel: ReelPost) => void;
  onNotify: (msg: string) => void;
  onOpenWatchStats?: () => void;
}

export function ProfileViewModal({
  targetUid,
  blockedUids,
  onClose,
  onRequireAuth,
  onStartChat,
  onOpenReel,
  onNotify,
  onOpenWatchStats,
}: ProfileViewModalProps) {
  const { user, profile: myProfile, authReady, updateUserProfile } = useAuth();
  const [member, setMember] = useState<MemberProfile | null>(null);
  const [reels, setReels] = useState<ReelPost[]>([]);
  const [reelsError, setReelsError] = useState<string | null>(null);
  const [reelsRetryTick, setReelsRetryTick] = useState(0);
  const [savedReels, setSavedReels] = useState<SavedReelItem[]>([]);
  const [activeTab, setActiveTab] = useState<'reels' | 'saved'>('reels');
  const [removingSavedId, setRemovingSavedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [following, setFollowing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [friendshipDoc, setFriendshipDoc] = useState<Friendship | null>(null);
  const [friendBusy, setFriendBusy] = useState(false);

  const [isEditing, setIsEditing] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editAvatarUrl, setEditAvatarUrl] = useState('');
  const [editIsPrivate, setEditIsPrivate] = useState(false);
  const [usernameChecking, setUsernameChecking] = useState(false);
  const [usernameAvailable, setUsernameAvailable] = useState<boolean | null>(null);
  const [usernameError, setUsernameError] = useState('');
  const [avatarProgress, setAvatarProgress] = useState<number | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [photoViewer, setPhotoViewer] = useState<{ imageUrl?: string; label: string } | null>(null);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const isOwnProfile = Boolean(user && targetUid === user.uid);
  const isBlocked = Boolean(targetUid && blockedUids.has(targetUid));

  useEffect(() => {
    if (!targetUid || !authReady) return;
    let active = true;
    setLoading(true);
    setIsEditing(false);
    setEditError(null);
    setActiveTab('reels');

    void Promise.all([
      fetchMemberProfile(targetUid).catch(() => null),
      isOwnProfile
        ? fetchSavedReels(targetUid).catch(() => [] as SavedReelItem[])
        : Promise.resolve([] as SavedReelItem[]),
      user && user.uid !== targetUid
        ? isFollowingUser(user.uid, targetUid).catch(() => false)
        : Promise.resolve(false),
      user && user.uid !== targetUid
        ? getDoc(doc(db, 'friendships', buildPairId(user.uid, targetUid).pairId))
            .then((snap) => {
              if (!snap.exists()) return null;
              const d = snap.data() as Record<string, unknown>;
              return {
                friendshipId: snap.id,
                userId: String(d.userId || ''),
                friendId: String(d.friendId || ''),
                participantA: String(d.participantA || ''),
                participantB: String(d.participantB || ''),
                participants: Array.isArray(d.participants) ? d.participants.map(String) : [],
                userNames: (d.userNames as Record<string, string>) || {},
                userAvatars: (d.userAvatars as Record<string, string>) || {},
                status: d.status === 'accepted' ? 'accepted' : 'pending',
                createdAtMs: Date.now(),
                updatedAtMs: Date.now(),
              } as Friendship;
            })
            .catch(() => null)
        : Promise.resolve(null),
    ]).then(([loadedProfile, loadedSavedReels, isFoll, loadedFriendship]) => {
      if (!active) return;
      setFriendshipDoc(loadedFriendship);
      if (loadedProfile) {
        const resolvedAvatar =
          loadedProfile.avatarUrl || (isOwnProfile ? myProfile?.avatarUrl || user?.photoURL || '' : '');
        const normalizedProfile =
          resolvedAvatar !== loadedProfile.avatarUrl
            ? { ...loadedProfile, avatarUrl: resolvedAvatar }
            : loadedProfile;
        setMember(normalizedProfile);
        setEditDisplayName(normalizedProfile.displayName);
        setEditUsername(normalizedProfile.username);
        setEditBio(normalizedProfile.bio);
        setEditAvatarUrl(normalizedProfile.avatarUrl);
        setEditIsPrivate(Boolean(normalizedProfile.isPrivate));
      } else if (isOwnProfile && myProfile) {
        const fallbackAvatar = myProfile.avatarUrl || user?.photoURL || '';
        const fallback: MemberProfile = {
          uid: myProfile.uid,
          displayName: myProfile.displayName,
          username: myProfile.username || `temple_${myProfile.uid.slice(0, 5).toLowerCase()}`,
          bio: myProfile.bio || '',
          avatarUrl: fallbackAvatar,
          favoriteGenre: myProfile.favoriteGenre,
          followersCount: myProfile.followersCount || 0,
          followingCount: myProfile.followingCount || 0,
          reelsCount: myProfile.reelsCount || 0,
          usernameConfirmed: myProfile.usernameConfirmed,
          usernameChangedAtMs: myProfile.usernameChangedAtMs,
          isPrivate: myProfile.isPrivate,
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
        };
        setMember(fallback);
        setEditDisplayName(fallback.displayName);
        setEditUsername(fallback.username);
        setEditBio(fallback.bio);
        setEditAvatarUrl(fallback.avatarUrl);
        setEditIsPrivate(Boolean(fallback.isPrivate));
      } else {
        setMember(null);
      }
      setSavedReels(loadedSavedReels);
      setFollowing(Boolean(isFoll));
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [targetUid, user, authReady, isOwnProfile, myProfile]);

  useEffect(() => {
    if (!targetUid) {
      setReels([]);
      setReelsError(null);
      return;
    }
    if (!authReady) return;
    setReels([]);
    setReelsError(null);
    const unsub = subscribeUserReels(
      targetUid,
      (userReels) => {
        setReels(userReels);
        setReelsError(null);
      },
      (err) => {
        console.error(err.code, err.message);
        setReelsError(err.code !== 'unknown' ? `[${err.code}] ${err.message}` : err.message);
      }
    );
    return () => unsub();
  }, [targetUid, authReady, reelsRetryTick]);

  const usernameChangeStatus = getUsernameChangeStatus(
    member?.usernameChangedAtMs ?? myProfile?.usernameChangedAtMs,
    member?.usernameConfirmed ?? myProfile?.usernameConfirmed ?? true
  );

  useEffect(() => {
    if (!isEditing || !isOwnProfile || !member) return;
    const normalizedEdit = normalizeUsername(editUsername);
    const normalizedCurrent = normalizeUsername(member.username);
    if (!normalizedEdit || normalizedEdit === normalizedCurrent) {
      setUsernameChecking(false);
      setUsernameAvailable(null);
      setUsernameError('');
      return;
    }
    const local = validateUsername(normalizedEdit);
    if (!local.valid) {
      setUsernameChecking(false);
      setUsernameAvailable(false);
      setUsernameError(local.error || 'Invalid username.');
      return;
    }
    let active = true;
    setUsernameChecking(true);
    const timer = window.setTimeout(() => {
      void checkUsernameAvailability({
        username: local.normalized,
        displayName: editDisplayName,
        currentUid: user?.uid,
      }).then((res) => {
        if (!active) return;
        setUsernameChecking(false);
        setUsernameAvailable(res.available);
        setUsernameError(res.error || '');
      });
    }, 400);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isEditing, isOwnProfile, member, editUsername, editDisplayName, user?.uid]);

  useEffect(() => {
    if (!targetUid) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [targetUid, onClose]);

  if (!targetUid) return null;

  const handleToggleFollow = async () => {
    if (!user || !myProfile) {
      onRequireAuth();
      return;
    }
    if (!member || followBusy || isOwnProfile) return;
    setFollowBusy(true);
    try {
      const next = await toggleFollowUser({
        actorUid: user.uid,
        actorName: myProfile.displayName || user.displayName || 'Member',
        actorAvatarUrl: myProfile.avatarUrl || '',
        targetUid: member.uid,
        currentlyFollowing: following,
      });
      setFollowing(next);
      setMember((prev) =>
        prev
          ? {
              ...prev,
              followersCount: Math.max(0, prev.followersCount + (next ? 1 : -1)),
            }
          : prev
      );
      onNotify(next ? `Following @${member.username}` : `Unfollowed @${member.username}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update follow status.');
    } finally {
      setFollowBusy(false);
    }
  };

  const handleFriendAction = async () => {
    if (!user || !myProfile) {
      onRequireAuth();
      return;
    }
    if (!member || friendBusy || isOwnProfile) return;
    setFriendBusy(true);
    try {
      const actor = {
        uid: user.uid,
        displayName: myProfile.displayName || user.displayName || 'Member',
        avatarUrl: myProfile.avatarUrl || '',
      };
      if (friendshipDoc?.status === 'accepted') {
        await declineOrRemoveFriend(friendshipDoc, user.uid);
        setFriendshipDoc(null);
        onNotify(`Removed ${member.displayName} from friends.`);
      } else if (friendshipDoc?.status === 'pending' && friendshipDoc.friendId === user.uid) {
        await acceptFriendRequest(friendshipDoc, actor);
        setFriendshipDoc({ ...friendshipDoc, status: 'accepted' });
        onNotify(`You and ${member.displayName} are now friends!`);
      } else if (friendshipDoc?.status === 'pending' && friendshipDoc.userId === user.uid) {
        await declineOrRemoveFriend(friendshipDoc, user.uid);
        setFriendshipDoc(null);
        onNotify('Friend request cancelled.');
      } else {
        const res = await sendFriendRequest({
          actor,
          target: {
            uid: member.uid,
            displayName: member.displayName,
            avatarUrl: member.avatarUrl,
          },
        });
        const pair = buildPairId(user.uid, member.uid);
        setFriendshipDoc({
          friendshipId: pair.pairId,
          userId: user.uid,
          friendId: member.uid,
          participantA: pair.participantA,
          participantB: pair.participantB,
          participants: [pair.participantA, pair.participantB],
          userNames: { [user.uid]: actor.displayName, [member.uid]: member.displayName },
          userAvatars: { [user.uid]: actor.avatarUrl, [member.uid]: member.avatarUrl },
          status: res === 'accepted' || res === 'already_friends' ? 'accepted' : 'pending',
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
        });
        onNotify(
          res === 'accepted'
            ? `You and ${member.displayName} are now friends!`
            : `Friend request sent to ${member.displayName}.`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update friend request.');
    } finally {
      setFriendBusy(false);
    }
  };

  const handleToggleBlock = async () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!member || blockBusy || isOwnProfile) return;
    setBlockBusy(true);
    try {
      if (isBlocked) {
        await unblockUser(user.uid, member.uid);
        onNotify(`Unblocked ${member.displayName}.`);
      } else {
        await blockUser(user.uid, member.uid);
        onNotify(`Blocked ${member.displayName}. Their reels and messages are hidden.`);
      }
    } catch {
      onNotify('Could not update block setting.');
    } finally {
      setBlockBusy(false);
    }
  };

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;
    setEditError(null);
    setAvatarProgress(0);
    try {
      const url = await uploadAvatarToStorage(user.uid, file, setAvatarProgress);
      setEditAvatarUrl(url);
      onNotify('Avatar uploaded! Save profile to apply.');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not upload avatar.');
    } finally {
      setAvatarProgress(null);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingEdit) return;
    const cleanName = editDisplayName.trim();
    if (!cleanName) {
      setEditError('Display name is required.');
      return;
    }
    const normalizedCurrent = normalizeUsername(member?.username || '');
    const normalizedNext = normalizeUsername(editUsername);
    const usernameChanged = Boolean(normalizedNext && normalizedNext !== normalizedCurrent);
    if (usernameChanged) {
      if (!usernameChangeStatus.allowed && usernameChangeStatus.nextChangeDate) {
        setEditError(
          `You can change this again on ${usernameChangeStatus.nextChangeDate.toLocaleDateString()}.`
        );
        return;
      }
      const local = validateUsername(normalizedNext);
      if (!local.valid) {
        setEditError(local.error || 'Please choose a valid username.');
        return;
      }
      if (usernameAvailable === false) {
        setEditError(usernameError || 'This username is already taken.');
        return;
      }
    }

    setSavingEdit(true);
    setEditError(null);
    try {
      await updateUserProfile(cleanName, member?.favoriteGenre, {
        ...(usernameChanged ? { username: normalizedNext } : {}),
        bio: editBio,
        avatarUrl: editAvatarUrl,
        isPrivate: editIsPrivate,
      });
      setMember((prev) =>
        prev
          ? {
              ...prev,
              displayName: cleanName.slice(0, 40),
              username: usernameChanged ? normalizedNext : prev.username,
              bio: editBio.trim().slice(0, 240),
              avatarUrl: editAvatarUrl.trim().slice(0, 1000),
              isPrivate: editIsPrivate,
            }
          : prev
      );
      setIsEditing(false);
      onNotify('Profile updated.');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not save profile.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRemoveSavedReel = async (
    e: React.MouseEvent,
    item: SavedReelItem
  ) => {
    e.stopPropagation();
    if (!user || !isOwnProfile || removingSavedId === item.reelId) return;
    setRemovingSavedId(item.reelId);
    const previous = savedReels;
    setSavedReels((prev) => prev.filter((s) => s.reelId !== item.reelId));
    try {
      await toggleSaveReel({
        userId: user.uid,
        reel: savedReelToReelPost(item),
      });
      onNotify('Removed from Saved Reels.');
    } catch (err) {
      setSavedReels(previous);
      onNotify(err instanceof Error ? err.message : 'Could not remove saved reel.');
    } finally {
      setRemovingSavedId(null);
    }
  };

  const visibleSavedReels = savedReels.filter((s) => !blockedUids.has(s.authorUid));

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Member Profile"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-4 backdrop-blur-sm overflow-y-auto"
      >
        <div className="w-full max-w-xl rounded-2xl border border-[#27272A] bg-[#111114] shadow-2xl my-auto max-h-[92vh] overflow-y-auto">
          <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-[#27272A] bg-[#111114]/95 px-5 py-3 backdrop-blur">
            <span className="font-display text-sm font-bold text-[#FAFAFA] truncate">
              {member ? `@${member.username}` : 'Profile'}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {member && (
                <button
                  type="button"
                  onClick={() => setQrOpen(true)}
                  aria-label="Share profile QR & link"
                  title="Share profile link & QR"
                  className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-lg text-[#E5A93B] hover:bg-[#18181B] cursor-pointer"
                >
                  <QrCode className="h-5 w-5" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close profile"
                className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {loading ? (
            <div className="py-16 flex flex-col items-center gap-3 text-xs text-[#A1A1AA]">
              <Loader2 className="h-6 w-6 animate-spin text-[#E5A93B]" />
              <span>Loading profile...</span>
            </div>
          ) : !member ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-[#FAFAFA]">Profile not found</p>
              <p className="text-xs text-[#A1A1AA]">This member has not set up a public profile yet.</p>
            </div>
          ) : (
            <div className="p-5 space-y-5">
              {member.coverPhoto && (
                <button
                  type="button"
                  onClick={() =>
                    setPhotoViewer({ imageUrl: member.coverPhoto, label: 'Cover photo' })
                  }
                  aria-label={`View ${member.displayName} cover photo`}
                  className="group relative block h-32 sm:h-40 w-full overflow-hidden rounded-xl border border-[#27272A] bg-[#09090B] cursor-pointer"
                >
                  <img
                    src={member.coverPhoto}
                    alt={`${member.displayName} cover`}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/70 px-2 py-1 text-[11px] font-medium text-white opacity-85 group-hover:opacity-100">
                    <Maximize2 className="h-3 w-3 text-[#E5A93B]" />
                    <span>View cover</span>
                  </span>
                </button>
              )}

              {/* Header row */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <button
                  type="button"
                  onClick={() =>
                    setPhotoViewer({ imageUrl: member.avatarUrl, label: 'Profile photo' })
                  }
                  aria-label={`View ${member.displayName} profile picture`}
                  title="Tap to view profile picture"
                  className="group relative self-start sm:self-center min-h-[44px] min-w-[44px] rounded-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93B]"
                >
                  <UserAvatar
                    name={member.displayName}
                    avatarUrl={member.avatarUrl}
                    size="xl"
                    className="ring-2 ring-[#E5A93B]/35 group-hover:ring-[#E5A93B] transition-all"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border border-[#27272A] bg-[#111114] text-[#E5A93B] shadow group-hover:border-[#E5A93B] group-hover:bg-[#18181B]"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </span>
                </button>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-xl font-bold text-[#FAFAFA] truncate">
                      {member.displayName}
                    </h2>
                    {isOwnProfile && (
                      <span className="rounded-md border border-[#E5A93B]/40 bg-[#E5A93B]/10 px-2 py-0.5 font-mono text-[10px] text-[#E5A93B]">
                        You
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-xs text-[#E5A93B]">@{member.username}</p>
                  {member.bio ? (
                    <p className="mt-2 text-xs text-[#D4D4D8] whitespace-pre-line break-words">
                      {member.bio}
                    </p>
                  ) : (
                    <p className="mt-2 text-xs text-[#71717A] italic">No bio yet.</p>
                  )}
                </div>
              </div>

              {/* Counts */}
              <div className="grid grid-cols-3 gap-2 rounded-xl border border-[#27272A] bg-[#09090B] p-3 text-center">
                <div>
                  <p className="font-display text-lg font-bold text-[#FAFAFA] tabular-nums">
                    {reels.length}
                  </p>
                  <p className="text-[11px] text-[#A1A1AA]">Reels</p>
                </div>
                <div>
                  <p className="font-display text-lg font-bold text-[#FAFAFA] tabular-nums">
                    {member.followersCount}
                  </p>
                  <p className="text-[11px] text-[#A1A1AA]">Followers</p>
                </div>
                <div>
                  <p className="font-display text-lg font-bold text-[#FAFAFA] tabular-nums">
                    {member.followingCount}
                  </p>
                  <p className="text-[11px] text-[#A1A1AA]">Following</p>
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center gap-2">
                {isOwnProfile ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setIsEditing((v) => !v)}
                      className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#E5A93B] px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                    >
                      <Edit3 className="h-4 w-4" />
                      <span>{isEditing ? 'Cancel Edit' : 'Edit Profile'}</span>
                    </button>
                    {onOpenWatchStats && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenWatchStats();
                        }}
                        className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#27272A] bg-[#18181B] px-4 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                      >
                        <ShieldCheck className="h-4 w-4 text-[#E5A93B]" />
                        <span>My Watchlist & Stats</span>
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={followBusy || isBlocked}
                      onClick={handleToggleFollow}
                      className={`min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                        following
                          ? 'border border-[#27272A] bg-[#18181B] text-[#FAFAFA] hover:border-red-500/40'
                          : 'bg-[#E5A93B] text-[#09090B] hover:bg-[#F0B84F]'
                      }`}
                    >
                      {following ? <UserCheck className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
                      <span>{following ? 'Following' : 'Follow'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={friendBusy || isBlocked}
                      onClick={() => void handleFriendAction()}
                      className={`min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors cursor-pointer disabled:opacity-40 ${
                        friendshipDoc?.status === 'accepted'
                          ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : friendshipDoc?.status === 'pending' && friendshipDoc.friendId === user?.uid
                            ? 'bg-[#E5A93B] text-[#050507] hover:bg-[#F5C563]'
                            : friendshipDoc?.status === 'pending'
                              ? 'border border-[#27272A] bg-[#18181B] text-[#A1A1AA]'
                              : 'bg-[#E6A93C]/15 border border-[#E6A93C]/45 text-[#F5C563] hover:bg-[#E6A93C] hover:text-[#050507]'
                      }`}
                    >
                      {friendshipDoc?.status === 'accepted' ? (
                        <>
                          <UserCheck className="h-4 w-4" />
                          <span>Friends</span>
                        </>
                      ) : friendshipDoc?.status === 'pending' && friendshipDoc.friendId === user?.uid ? (
                        <>
                          <Check className="h-4 w-4" />
                          <span>Accept Friend</span>
                        </>
                      ) : friendshipDoc?.status === 'pending' ? (
                        <>
                          <UserCheck className="h-4 w-4" />
                          <span>Pending</span>
                        </>
                      ) : (
                        <>
                          <UserPlus className="h-4 w-4" />
                          <span>Add Friend</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isBlocked}
                      onClick={() => {
                        if (!user) {
                          onRequireAuth();
                          return;
                        }
                        onClose();
                        onStartChat(member);
                      }}
                      className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-[#E5A93B]/50 bg-[#E5A93B]/10 px-4 py-2 text-xs font-bold text-[#E5A93B] hover:bg-[#E5A93B]/20 cursor-pointer disabled:opacity-40"
                    >
                      <MessageCircle className="h-4 w-4" />
                      <span>Message</span>
                    </button>

                    <button
                      type="button"
                      disabled={blockBusy}
                      onClick={handleToggleBlock}
                      title={isBlocked ? 'Unblock user' : 'Block user'}
                      className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold cursor-pointer ${
                        isBlocked
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : 'border-[#27272A] bg-[#09090B] text-[#A1A1AA] hover:border-red-500/40 hover:text-red-300'
                      }`}
                    >
                      <Ban className="h-4 w-4" />
                      <span>{isBlocked ? 'Unblock' : 'Block'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (!user) {
                          onRequireAuth();
                          return;
                        }
                        setReportOpen(true);
                      }}
                      title="Report user"
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs font-semibold text-[#A1A1AA] hover:border-amber-500/40 hover:text-amber-300 cursor-pointer"
                    >
                      <AlertTriangle className="h-4 w-4" />
                      <span>Report</span>
                    </button>
                  </>
                )}
              </div>

              {/* Edit Profile Form */}
              {isOwnProfile && isEditing && (
                <form
                  onSubmit={handleSaveProfile}
                  className="rounded-xl border border-[#27272A] bg-[#09090B] p-4 space-y-3"
                >
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setPhotoViewer({ imageUrl: editAvatarUrl, label: 'Profile photo' })
                      }
                      aria-label="Preview profile picture"
                      className="min-h-[44px] min-w-[44px] rounded-full cursor-pointer"
                    >
                      <UserAvatar name={editDisplayName || member.displayName} avatarUrl={editAvatarUrl} size="lg" />
                    </button>
                    <div className="flex-1 space-y-1">
                      <input
                        ref={avatarInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleAvatarSelected}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={avatarProgress !== null}
                        onClick={() => avatarInputRef.current?.click()}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#18181B] px-3 py-1.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
                      >
                        <Camera className="h-3.5 w-3.5 text-[#E5A93B]" />
                        <span>
                          {avatarProgress !== null ? `Uploading ${avatarProgress}%` : 'Change Avatar'}
                        </span>
                      </button>
                      <p className="text-[11px] text-[#71717A]">JPG, PNG or WebP up to 5 MB</p>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">
                      Display Name
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      required
                      value={editDisplayName}
                      onChange={(e) => setEditDisplayName(e.target.value)}
                      className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-xs text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">
                      Username (@handle)
                    </label>
                    <input
                      type="text"
                      maxLength={20}
                      disabled={!usernameChangeStatus.allowed}
                      value={editUsername}
                      onChange={(e) =>
                        setEditUsername(e.target.value.toLowerCase().replace(/\s+/g, ''))
                      }
                      placeholder="letters, numbers, _ or ."
                      className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 font-mono text-xs text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none disabled:opacity-60"
                    />
                    {!usernameChangeStatus.allowed && usernameChangeStatus.nextChangeDate ? (
                      <p className="mt-1 text-[11px] text-[#A1A1AA]">
                        You can change this again on{' '}
                        {usernameChangeStatus.nextChangeDate.toLocaleDateString()}
                      </p>
                    ) : usernameChecking ? (
                      <p className="mt-1 flex items-center gap-1 text-[11px] text-[#A1A1AA]">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>Checking availability...</span>
                      </p>
                    ) : usernameAvailable === true ? (
                      <p className="mt-1 flex items-center gap-1 text-[11px] text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>Available</span>
                      </p>
                    ) : usernameAvailable === false ? (
                      <p className="mt-1 flex items-center gap-1 text-[11px] text-red-400">
                        <XCircle className="h-3 w-3" />
                        <span>{usernameError || 'Taken'}</span>
                      </p>
                    ) : null}
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">
                      Bio ({editBio.length}/240)
                    </label>
                    <textarea
                      rows={3}
                      maxLength={240}
                      value={editBio}
                      onChange={(e) => setEditBio(e.target.value)}
                      placeholder="Favorite genres, cinema quotes, or what you share..."
                      className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-xs text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <Lock className="h-4 w-4 text-[#E5A93B] shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#FAFAFA]">Private profile</p>
                        <p className="text-[11px] text-[#71717A]">
                          Only followers see your published reels
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={editIsPrivate}
                      onClick={() => setEditIsPrivate((v) => !v)}
                      className="min-h-[48px] min-w-[48px] inline-flex items-center justify-end cursor-pointer"
                    >
                      <span
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                          editIsPrivate ? 'bg-[#E5A93B]' : 'bg-[#27272A]'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-[#09090B] transition-transform ${
                            editIsPrivate ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  {editError && (
                    <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
                      {editError}
                    </p>
                  )}

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setIsEditing(false)}
                      className="min-h-[48px] rounded-lg border border-[#27272A] px-4 py-1.5 text-xs text-[#D4D4D8] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingEdit || avatarProgress !== null || usernameAvailable === false}
                      className="min-h-[48px] inline-flex items-center gap-1.5 rounded-lg bg-[#E5A93B] px-4 py-1.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{savingEdit ? 'Saving...' : 'Save Profile'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Reels & Saved Reels Grid */}
              <div>
                {isOwnProfile ? (
                  <div className="flex items-center gap-2 border-b border-[#27272A] pb-2.5 mb-3">
                    <button
                      type="button"
                      onClick={() => setActiveTab('reels')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        activeTab === 'reels'
                          ? 'bg-[#E5A93B] text-[#09090B]'
                          : 'border border-[#27272A] bg-[#09090B] text-[#A1A1AA] hover:text-[#FAFAFA]'
                      }`}
                    >
                      <Film className="h-3.5 w-3.5" />
                      <span>Reels ({reels.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('saved')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        activeTab === 'saved'
                          ? 'bg-[#E5A93B] text-[#09090B]'
                          : 'border border-[#27272A] bg-[#09090B] text-[#A1A1AA] hover:text-[#FAFAFA]'
                      }`}
                    >
                      <Bookmark className={`h-3.5 w-3.5 ${activeTab === 'saved' ? 'fill-current' : ''}`} />
                      <span>Saved Reels ({visibleSavedReels.length})</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#FAFAFA] mb-2.5">
                    <Film className="h-4 w-4 text-[#E5A93B]" />
                    <span>Reels ({reels.length})</span>
                  </div>
                )}

                {isOwnProfile && activeTab === 'saved' ? (
                  visibleSavedReels.length === 0 ? (
                    <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-6 text-center space-y-1.5">
                      <Bookmark className="h-5 w-5 text-[#E5A93B] mx-auto" />
                      <p className="text-xs font-semibold text-[#FAFAFA]">No Saved Reels Yet</p>
                      <p className="text-[11px] text-[#71717A]">
                        Tap the Save bookmark button on any Reel to collect your favorite clips here.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-2">
                      {visibleSavedReels.map((sr) => (
                        <div
                          key={sr.reelId}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            onClose();
                            onOpenReel(savedReelToReelPost(sr));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onClose();
                              onOpenReel(savedReelToReelPost(sr));
                            }
                          }}
                          className="group relative aspect-[9/16] overflow-hidden rounded-xl border border-[#27272A] bg-[#09090B] cursor-pointer text-left"
                        >
                          <video
                            src={sr.videoUrl}
                            muted
                            playsInline
                            preload="metadata"
                            className="h-full w-full object-cover group-hover:scale-105 transition-transform"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/35" />
                          <button
                            type="button"
                            disabled={removingSavedId === sr.reelId}
                            onClick={(e) => void handleRemoveSavedReel(e, sr)}
                            aria-label="Remove from Saved Reels"
                            title="Remove bookmark"
                            className="absolute top-1.5 right-1.5 h-7 w-7 rounded-full bg-black/65 border border-[#E5A93B]/60 text-[#E5A93B] flex items-center justify-center hover:bg-black/90 cursor-pointer"
                          >
                            <Bookmark className="h-3.5 w-3.5 fill-current" />
                          </button>
                          <div className="absolute bottom-1.5 left-1.5 right-1.5 space-y-0.5 text-[10px] text-white">
                            <p className="font-semibold truncate text-[#E5A93B]">
                              @{sr.authorUsername || sr.authorName}
                            </p>
                            <div className="flex items-center justify-between font-mono text-white/90">
                              <span className="inline-flex items-center gap-1">
                                <Play className="h-3 w-3 fill-current" />
                                {sr.viewsCount}
                              </span>
                              <span>{Math.round(sr.durationSec)}s</span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : isBlocked ? (
                  <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-6 text-center text-xs text-[#71717A]">
                    You blocked this account. Unblock to view their reels.
                  </div>
                ) : reelsError ? (
                  <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-center space-y-2.5">
                    <p className="text-xs text-red-300 break-words">{reelsError}</p>
                    <button
                      type="button"
                      onClick={() => setReelsRetryTick((t) => t + 1)}
                      className="rounded-lg border border-red-400/40 bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500/30 cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                ) : reels.length === 0 ? (
                  <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-6 text-center text-xs text-[#71717A]">
                    No reels posted yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    {reels.map((r) => (
                      <button
                        key={r.reelId}
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenReel(r);
                        }}
                        className="group relative aspect-[9/16] overflow-hidden rounded-xl border border-[#27272A] bg-[#09090B] cursor-pointer"
                      >
                        <video
                          src={r.videoUrl}
                          muted
                          playsInline
                          preload="metadata"
                          className="h-full w-full object-cover group-hover:scale-105 transition-transform"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                        <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between text-[10px] font-mono text-white">
                          <span className="inline-flex items-center gap-1">
                            <Play className="h-3 w-3 fill-current" />
                            {r.viewsCount}
                          </span>
                          <span>{Math.round(r.durationSec)}s</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {user && member && (
        <SafetyReportModal
          isOpen={reportOpen}
          reporterUid={user.uid}
          targetType="user"
          targetId={member.uid}
          targetAuthorUid={member.uid}
          targetLabel={member.displayName}
          onClose={() => setReportOpen(false)}
          onSubmitted={onNotify}
        />
      )}

      {member && (
        <QrCodeModal
          isOpen={qrOpen}
          onClose={() => setQrOpen(false)}
          username={member.username}
          displayName={member.displayName}
        />
      )}

      {member && (
        <ProfilePhotoLightbox
          isOpen={Boolean(photoViewer)}
          onClose={() => setPhotoViewer(null)}
          imageUrl={photoViewer?.imageUrl}
          name={member.displayName}
          username={member.username}
          label={photoViewer?.label || 'Profile photo'}
        />
      )}
    </>
  );
}
