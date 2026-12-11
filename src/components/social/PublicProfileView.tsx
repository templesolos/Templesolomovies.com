import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Film,
  Loader2,
  Lock,
  Maximize2,
  Play,
  QrCode,
  Share2,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  isFollowingUser,
  resolveProfileByHandleClient,
  subscribeUserReels,
  toggleFollowUser,
} from '../../services/socialService';
import type { MemberProfile, ReelPost } from '../../types/cinema';
import { ProfilePhotoLightbox } from '../ProfilePhotoLightbox';
import { UserAvatar } from '../UserAvatar';
import { QrCodeModal } from './QrCodeModal';

interface PublicProfileViewProps {
  handle: string;
  onBackToApp: () => void;
  onOpenAuth: (mode?: 'login' | 'signup') => void;
  onOpenReel?: (reelId: string) => void;
}

export function PublicProfileView({
  handle,
  onBackToApp,
  onOpenAuth,
  onOpenReel,
}: PublicProfileViewProps) {
  const { user, profile: myProfile, authReady } = useAuth();
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState<MemberProfile | null>(null);
  const [redirectedFrom, setRedirectedFrom] = useState<string | undefined>();
  const [reels, setReels] = useState<ReelPost[]>([]);
  const [reelsError, setReelsError] = useState<string | null>(null);
  const [reelsRetryTick, setReelsRetryTick] = useState(0);
  const [following, setFollowing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [photoViewer, setPhotoViewer] = useState<{ imageUrl?: string; label: string } | null>(null);

  useEffect(() => {
    if (!authReady) return;
    let active = true;
    setLoading(true);
    void resolveProfileByHandleClient(handle)
      .then(async ({ profile, redirectedFrom: oldHandle }) => {
        if (!active) return;
        setTarget(profile);
        setRedirectedFrom(oldHandle);
        if (profile && oldHandle && typeof window !== 'undefined') {
          window.history.replaceState({}, '', `/@${profile.username}`);
        }
        if (profile) {
          const isF =
            user?.uid && user.uid !== profile.uid
              ? await isFollowingUser(user.uid, profile.uid).catch(() => false)
              : false;
          if (!active) return;
          setFollowing(isF);
        } else {
          setReels([]);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [handle, user?.uid, authReady]);

  useEffect(() => {
    if (!target?.uid) {
      setReels([]);
      setReelsError(null);
      return;
    }
    if (!authReady) return;
    setReels([]);
    setReelsError(null);
    const unsub = subscribeUserReels(
      target.uid,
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
  }, [authReady, target?.uid, reelsRetryTick]);

  const handleToggleFollow = async () => {
    if (!target) return;
    if (!user) {
      onOpenAuth('login');
      return;
    }
    setFollowBusy(true);
    try {
      const next = await toggleFollowUser({
        actorUid: user.uid,
        actorName: myProfile?.displayName || user.displayName || 'Member',
        actorAvatarUrl: myProfile?.avatarUrl || user.photoURL || '',
        targetUid: target.uid,
        currentlyFollowing: following,
      });
      setFollowing(next);
      setTarget((prev) =>
        prev
          ? {
              ...prev,
              followersCount: Math.max(0, prev.followersCount + (next ? 1 : -1)),
            }
          : prev
      );
    } finally {
      setFollowBusy(false);
    }
  };

  if (loading || !authReady) {
    return (
      <div className="min-h-screen bg-[#09090B] text-[#FAFAFA] flex items-center justify-center p-6">
        <div className="flex items-center gap-2.5 text-sm text-[#A1A1AA]">
          <Loader2 className="h-5 w-5 animate-spin text-[#E5A93B]" />
          <span>Loading profile...</span>
        </div>
      </div>
    );
  }

  if (!target) {
    return (
      <div className="min-h-screen bg-[#09090B] text-[#FAFAFA] flex flex-col items-center justify-center p-6 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold">User not found</h1>
        <p className="text-sm text-[#A1A1AA] max-w-sm">
          We couldn&apos;t find an account for <span className="text-[#E5A93B]">@{handle}</span>.
        </p>
        <button
          type="button"
          onClick={onBackToApp}
          className="min-h-[48px] rounded-xl bg-[#E5A93B] px-5 text-sm font-semibold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
        >
          Open in app
        </button>
      </div>
    );
  }

  const isMe = user?.uid === target.uid;
  const canViewContent = !target.isPrivate || isMe || following;
  const resolvedAvatarUrl = target.avatarUrl || (isMe ? myProfile?.avatarUrl || user?.photoURL || '' : '');

  return (
    <div className="min-h-screen bg-[#09090B] text-[#FAFAFA] pb-16">
      <div className="mx-auto max-w-3xl px-4 pt-4">
        <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#27272A]">
          <button
            type="button"
            onClick={onBackToApp}
            className="flex min-h-[48px] items-center gap-2 rounded-xl border border-[#27272A] bg-[#18181B] px-4 text-xs font-semibold text-[#FAFAFA] hover:bg-[#27272A] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Open in app</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              aria-label="Share profile QR code"
              className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] text-[#FAFAFA] hover:bg-[#27272A] cursor-pointer"
            >
              <QrCode className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              aria-label="Share profile link"
              className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] text-[#FAFAFA] hover:bg-[#27272A] cursor-pointer"
            >
              <Share2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        {redirectedFrom && (
          <div className="mt-4 rounded-xl border border-[#27272A] bg-[#111114] px-4 py-2.5 text-xs text-[#A1A1AA]">
            @{redirectedFrom} moved to <span className="text-[#E5A93B]">@{target.username}</span>
          </div>
        )}

        <div className="mt-6 rounded-2xl border border-[#27272A] bg-[#111114] p-6 space-y-5">
          {target.coverPhoto && (
            <button
              type="button"
              onClick={() =>
                setPhotoViewer({ imageUrl: target.coverPhoto, label: 'Cover photo' })
              }
              aria-label={`View ${target.displayName} cover photo`}
              className="group relative block h-36 sm:h-48 w-full overflow-hidden rounded-xl border border-[#27272A] bg-[#09090B] cursor-pointer"
            >
              <img
                src={target.coverPhoto}
                alt={`${target.displayName} cover`}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
              />
              <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/70 px-2.5 py-1 text-xs font-medium text-white opacity-85 group-hover:opacity-100">
                <Maximize2 className="h-3.5 w-3.5 text-[#E5A93B]" />
                <span>View cover</span>
              </span>
            </button>
          )}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <button
              type="button"
              onClick={() =>
                setPhotoViewer({ imageUrl: resolvedAvatarUrl, label: 'Profile photo' })
              }
              aria-label={`View ${target.displayName} profile picture`}
              title="Tap to view profile picture"
              className="group relative self-start sm:self-center min-h-[44px] min-w-[44px] rounded-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93B]"
            >
              <UserAvatar
                name={target.displayName}
                avatarUrl={resolvedAvatarUrl}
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
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="font-display text-xl font-bold text-[#FAFAFA] truncate">
                  {target.displayName}
                </h1>
                {target.isPrivate && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#27272A] bg-[#18181B] px-2 py-0.5 text-[11px] text-[#A1A1AA]">
                    <Lock className="h-3 w-3" />
                    Private
                  </span>
                )}
              </div>
              <p className="text-sm font-medium text-[#E5A93B]">@{target.username}</p>
              {target.bio && (
                <p className="mt-2 text-sm text-[#D4D4D8] whitespace-pre-wrap">{target.bio}</p>
              )}
            </div>

            {!isMe && (
              <div className="shrink-0">
                {user ? (
                  <button
                    type="button"
                    disabled={followBusy}
                    onClick={() => void handleToggleFollow()}
                    className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-5 text-xs font-semibold cursor-pointer ${
                      following
                        ? 'border border-[#27272A] bg-[#18181B] text-[#FAFAFA] hover:bg-[#27272A]'
                        : 'bg-[#E5A93B] text-[#09090B] hover:bg-[#F0B84F]'
                    }`}
                  >
                    {following ? <UserCheck className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
                    <span>{following ? 'Following' : 'Follow'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenAuth('login')}
                    className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#E5A93B] px-5 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>Log in to follow</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-3 border-t border-[#27272A] pt-4 text-center">
            <div>
              <p className="text-lg font-bold text-[#FAFAFA]">{reels.length}</p>
              <p className="text-xs text-[#A1A1AA]">Reels</p>
            </div>
            <div>
              <p className="text-lg font-bold text-[#FAFAFA]">{target.followersCount}</p>
              <p className="text-xs text-[#A1A1AA]">Followers</p>
            </div>
            <div>
              <p className="text-lg font-bold text-[#FAFAFA]">{target.followingCount}</p>
              <p className="text-xs text-[#A1A1AA]">Following</p>
            </div>
          </div>
        </div>

        <div className="mt-6">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
            <Film className="h-4 w-4 text-[#E5A93B]" />
            <span>Published Reels</span>
          </h2>

          {!canViewContent ? (
            <div className="rounded-2xl border border-[#27272A] bg-[#111114] p-8 text-center space-y-2">
              <Lock className="mx-auto h-6 w-6 text-[#A1A1AA]" />
              <p className="text-sm font-medium text-[#FAFAFA]">This account is private</p>
              <p className="text-xs text-[#A1A1AA]">
                Follow @{target.username} to see their reels and updates.
              </p>
            </div>
          ) : reelsError ? (
            <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center space-y-2.5">
              <p className="text-xs text-red-300 break-words">{reelsError}</p>
              <button
                type="button"
                onClick={() => setReelsRetryTick((t) => t + 1)}
                className="rounded-xl border border-red-400/40 bg-red-500/20 px-4 py-2 text-xs font-semibold text-white hover:bg-red-500/30 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : reels.length === 0 ? (
            <div className="rounded-2xl border border-[#27272A] bg-[#111114] p-8 text-center text-sm text-[#A1A1AA]">
              No published reels yet.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {reels.map((r) => (
                <button
                  key={r.reelId}
                  type="button"
                  onClick={() => onOpenReel?.(r.reelId)}
                  className="group relative aspect-[9/14] overflow-hidden rounded-xl border border-[#27272A] bg-[#111114] text-left cursor-pointer"
                >
                  {r.thumbnailUrl ? (
                    <img
                      src={r.thumbnailUrl}
                      alt={r.caption || 'Reel'}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <video
                      src={r.videoUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent flex flex-col justify-end p-2.5">
                    <div className="flex items-center gap-1 text-[11px] font-medium text-[#FAFAFA]">
                      <Play className="h-3.5 w-3.5 text-[#E5A93B]" />
                      <span>{r.viewsCount} views</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <QrCodeModal
        isOpen={qrOpen}
        onClose={() => setQrOpen(false)}
        username={target.username}
        displayName={target.displayName}
      />

      <ProfilePhotoLightbox
        isOpen={Boolean(photoViewer)}
        onClose={() => setPhotoViewer(null)}
        imageUrl={photoViewer?.imageUrl}
        name={target.displayName}
        username={target.username}
        label={photoViewer?.label || 'Profile photo'}
      />
    </div>
  );
}
