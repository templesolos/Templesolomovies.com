import { useState } from 'react';
import {
  AtSign,
  Bell,
  CheckCheck,
  CheckCircle2,
  Heart,
  MessageCircle,
  MessageSquare,
  PhoneMissed,
  ShieldCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/socialService';
import type { UserNotificationItem } from '../types/cinema';
import { formatTime } from '../utils/format';
import { UserAvatar } from './UserAvatar';

interface NotificationsViewProps {
  isOpen: boolean;
  notifications: UserNotificationItem[];
  pushPermission?: NotificationPermission | 'unsupported';
  onEnablePushAlerts?: () => Promise<boolean> | void;
  onClose: () => void;
  onOpenProfile: (uid: string) => void;
  onOpenReelId: (reelId: string) => void;
  onOpenChatFromNotification: (item: UserNotificationItem) => void;
  onOpenSubmission?: (
    submissionId: string,
    type: 'submission_new' | 'submission_approved' | 'submission_rejected'
  ) => void;
}

export function NotificationsView({
  isOpen,
  notifications,
  pushPermission = 'unsupported',
  onEnablePushAlerts,
  onClose,
  onOpenProfile,
  onOpenReelId,
  onOpenChatFromNotification,
  onOpenSubmission,
}: NotificationsViewProps) {
  const { user } = useAuth();
  const [markingAll, setMarkingAll] = useState(false);
  const [enablingPush, setEnablingPush] = useState(false);

  if (!isOpen || !user) return null;

  const unreadCount = notifications.filter((n) => !n.read).length;

  const handleClickItem = (item: UserNotificationItem) => {
    if (!item.read) {
      void markNotificationRead(user.uid, item.notificationId).catch(() => {});
    }
    onClose();
    if (
      item.type === 'submission_new' ||
      item.type === 'submission_approved' ||
      item.type === 'submission_rejected'
    ) {
      if (item.targetId && onOpenSubmission) {
        onOpenSubmission(item.targetId, item.type);
      }
      return;
    }
    if (item.type === 'follow') {
      onOpenProfile(item.actorUid);
    } else if (item.type === 'like' || item.type === 'comment') {
      if (item.targetId) {
        onOpenReelId(item.targetId);
      } else {
        onOpenProfile(item.actorUid);
      }
    } else if (item.type === 'message' || item.type === 'missed_call') {
      onOpenChatFromNotification(item);
    } else if (item.type === 'mention') {
      if (item.targetId && item.previewText.toLowerCase().includes('reel')) {
        onOpenReelId(item.targetId);
      } else if (item.targetId) {
        onOpenChatFromNotification(item);
      } else {
        onOpenProfile(item.actorUid);
      }
    }
  };

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      await markAllNotificationsRead(user.uid, notifications);
    } finally {
      setMarkingAll(false);
    }
  };

  const renderBadgeIcon = (type: UserNotificationItem['type']) => {
    if (type === 'follow') {
      return <UserPlus className="h-3.5 w-3.5 text-emerald-400" />;
    }
    if (type === 'like') {
      return <Heart className="h-3.5 w-3.5 text-rose-400 fill-current" />;
    }
    if (type === 'comment') {
      return <MessageSquare className="h-3.5 w-3.5 text-[#E5A93B]" />;
    }
    if (type === 'submission_new') {
      return <ShieldCheck className="h-3.5 w-3.5 text-[#E5A93B]" />;
    }
    if (type === 'submission_approved') {
      return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />;
    }
    if (type === 'submission_rejected') {
      return <XCircle className="h-3.5 w-3.5 text-red-400" />;
    }
    if (type === 'missed_call') {
      return <PhoneMissed className="h-3.5 w-3.5 text-red-400" />;
    }
    if (type === 'mention') {
      return <AtSign className="h-3.5 w-3.5 text-[#E5A93B]" />;
    }
    return <MessageCircle className="h-3.5 w-3.5 text-sky-400" />;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="In-App Notifications"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[#27272A] bg-[#111114] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#27272A] bg-[#09090B] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#E5A93B]" />
            <h2 className="font-display text-base font-bold text-[#FAFAFA]">
              Notifications
            </h2>
            {unreadCount > 0 && (
              <span className="rounded-full bg-[#E5A93B] px-2 py-0.5 font-mono text-[10px] font-bold text-[#09090B]">
                {unreadCount}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                type="button"
                disabled={markingAll}
                onClick={() => void handleMarkAllRead()}
                className="min-h-[48px] inline-flex items-center gap-1 rounded-lg border border-[#27272A] px-3 py-1.5 text-[11px] font-medium text-[#E5A93B] hover:border-[#E5A93B] disabled:opacity-50 cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>Mark all read</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {pushPermission === 'default' && onEnablePushAlerts && (
          <div className="flex items-center justify-between gap-2 border-b border-[#27272A] bg-[#E5A93B]/10 px-4 py-2.5 text-xs">
            <span className="text-[#F5C563]">
              Turn on push notifications for instant submission alerts.
            </span>
            <button
              type="button"
              disabled={enablingPush}
              onClick={() => {
                setEnablingPush(true);
                void Promise.resolve(onEnablePushAlerts()).finally(() => setEnablingPush(false));
              }}
              className="min-h-[32px] shrink-0 rounded-lg bg-[#E5A93B] px-3 py-1 text-[11px] font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-50 cursor-pointer"
            >
              {enablingPush ? 'Enabling...' : 'Enable'}
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-[#27272A]/60">
          {notifications.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <Bell className="mx-auto h-7 w-7 text-[#71717A] mb-2" />
              <p className="text-sm font-semibold text-[#FAFAFA]">All caught up</p>
              <p className="mt-1 text-xs text-[#71717A]">
                New followers, reel likes, comments, submissions, and private messages will appear here.
              </p>
            </div>
          ) : (
            notifications.map((item) => (
              <button
                key={item.notificationId}
                type="button"
                onClick={() => handleClickItem(item)}
                className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                  item.read ? 'hover:bg-[#18181B]' : 'bg-[#E5A93B]/[0.07] hover:bg-[#E5A93B]/12'
                }`}
              >
                <div className="relative shrink-0">
                  <UserAvatar
                    name={item.actorName}
                    avatarUrl={item.actorAvatarUrl}
                    size="md"
                  />
                  <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border border-[#27272A] bg-[#09090B]">
                    {renderBadgeIcon(item.type)}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <p className="text-xs sm:text-sm text-[#FAFAFA] leading-snug">
                    <span className="font-semibold">{item.actorName}</span>{' '}
                    <span className="text-[#D4D4D8]">{item.previewText}</span>
                  </p>
                  <p className="mt-1 text-[11px] text-[#71717A]">
                    {formatTime(new Date(item.createdAtMs).toISOString())}
                  </p>
                </div>

                {!item.read && (
                  <span className="mt-2 h-2 w-2 rounded-full bg-[#E5A93B] shrink-0" />
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
