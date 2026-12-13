import { useEffect, useState } from 'react';
import { Bell, Eye, Loader2, Phone, Shield, UserPlus, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  enableCallNotifications,
  getPushDiagnosticsSnapshot,
  subscribePushDiagnostics,
  type PushDiagnosticsSnapshot,
} from '../../services/pushNotificationsService';
import {
  updateShowActiveSetting,
  updateWhoCanCallMe,
} from '../../services/messengerService';
import { unblockUser } from '../../services/socialService';
import type { CallPrivacySetting } from '../../types/cinema';

interface MessagesSettingsModalProps {
  isOpen: boolean;
  uid: string;
  showActive: boolean;
  whoCanCallMe?: CallPrivacySetting;
  notificationsEnabled: boolean;
  pendingRequestsCount: number;
  blockedUids: string[];
  onToggleNotifications: (enabled: boolean) => void;
  onOpenFriends: () => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function MessagesSettingsModal({
  isOpen,
  uid,
  showActive,
  whoCanCallMe = 'friends',
  notificationsEnabled,
  pendingRequestsCount,
  blockedUids,
  onToggleNotifications,
  onOpenFriends,
  onClose,
  onNotify,
}: MessagesSettingsModalProps) {
  const { isAdmin, getIdToken } = useAuth();
  const [updatingActive, setUpdatingActive] = useState(false);
  const [updatingCallPrivacy, setUpdatingCallPrivacy] = useState(false);
  const [enablingCallNotifs, setEnablingCallNotifs] = useState(false);
  const [pushDiag, setPushDiag] = useState<PushDiagnosticsSnapshot>(() =>
    getPushDiagnosticsSnapshot()
  );
  const [unblockingUid, setUnblockingUid] = useState<string | null>(null);

  useEffect(() => subscribePushDiagnostics(setPushDiag), []);

  if (!isOpen) return null;

  const handleToggleShowActive = async () => {
    if (updatingActive) return;
    setUpdatingActive(true);
    try {
      const next = !showActive;
      await updateShowActiveSetting(uid, next);
      onNotify(next ? 'Active status turned on.' : 'Active status hidden.');
    } catch {
      onNotify('Could not update active status setting.');
    } finally {
      setUpdatingActive(false);
    }
  };

  const handleUnblock = async (targetUid: string) => {
    setUnblockingUid(targetUid);
    try {
      await unblockUser(uid, targetUid);
      onNotify('Account unblocked.');
    } catch {
      onNotify('Could not unblock account.');
    } finally {
      setUnblockingUid(null);
    }
  };

  const handleChangeCallPrivacy = async (next: CallPrivacySetting) => {
    if (updatingCallPrivacy || next === whoCanCallMe) return;
    setUpdatingCallPrivacy(true);
    try {
      await updateWhoCanCallMe(uid, next);
      onNotify(
        next === 'everyone'
          ? 'Everyone can call you.'
          : next === 'friends'
            ? 'Only friends can call you.'
            : 'Incoming calls turned off.'
      );
    } catch {
      onNotify('Could not update call privacy setting.');
    } finally {
      setUpdatingCallPrivacy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Messages Settings"
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md studio-glass rounded-t-3xl sm:rounded-2xl border border-white/[0.12] bg-[#0B0B10] p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between border-b border-[#27272A] pb-3">
          <h2 className="font-display text-base font-bold text-[#FAFAFA]">
            Messaging Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Show when I'm active toggle */}
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#27272A] bg-[#09090B] px-4 py-3">
          <div className="flex items-start gap-3">
            <Eye className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-[#FAFAFA]">Show when I&apos;m active</p>
              <p className="text-[11px] text-[#71717A]">
                Accepted friends see your green dot and last active time
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={showActive}
            disabled={updatingActive}
            onClick={() => void handleToggleShowActive()}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              showActive ? 'bg-[#E6A93C]' : 'bg-[#27272A]'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                showActive ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Chat Notifications Toggle */}
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#27272A] bg-[#09090B] px-4 py-3">
          <div className="flex items-start gap-3">
            <Bell className="h-5 w-5 text-[#F5C563] shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-[#FAFAFA]">Chat notifications</p>
              <p className="text-[11px] text-[#71717A]">
                Get alerted when friends send new messages
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={notificationsEnabled}
            onClick={() => onToggleNotifications(!notificationsEnabled)}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              notificationsEnabled ? 'bg-[#E6A93C]' : 'bg-[#27272A]'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                notificationsEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Friend Requests Shortcut */}
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenFriends();
          }}
          className="min-h-[48px] w-full flex items-center justify-between rounded-2xl border border-[#27272A] bg-[#09090B] px-4 py-3 text-left hover:border-[#E6A93C]/60 cursor-pointer"
        >
          <span className="inline-flex items-center gap-3">
            <UserPlus className="h-5 w-5 text-[#F5C563]" />
            <span className="text-xs font-bold text-[#FAFAFA]">
              Friend Requests &amp; Friends
            </span>
          </span>
          {pendingRequestsCount > 0 && (
            <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold text-white">
              {pendingRequestsCount}
            </span>
          )}
        </button>

        {/* Who Can Call Me Privacy */}
        <div className="rounded-2xl border border-[#27272A] bg-[#09090B] px-4 py-3 space-y-2.5">
          <div className="flex items-start gap-3">
            <Phone className="h-5 w-5 text-[#F5C563] shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-[#FAFAFA]">Who can call me</p>
              <p className="text-[11px] text-[#71717A]">
                Control who can start voice and video calls with you
              </p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { value: 'everyone', label: 'Everyone' },
                { value: 'friends', label: 'Friends' },
                { value: 'nobody', label: 'Nobody' },
              ] as const
            ).map((opt) => {
              const selected = whoCanCallMe === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={updatingCallPrivacy}
                  onClick={() => void handleChangeCallPrivacy(opt.value)}
                  className={`min-h-[40px] rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#E6A93C]/70 bg-[#E6A93C]/15 text-[#F5C563]'
                      : 'border-[#27272A] bg-[#111114] text-[#A1A1AA] hover:text-[#FAFAFA]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <p className="text-[11px] text-[#71717A]">
              Status: {pushDiag.permission === 'granted' && pushDiag.fcmTokenSaved ? 'Call alerts active' : 'Tap to allow call alerts'}
            </p>
            <button
              type="button"
              disabled={enablingCallNotifs}
              onClick={async () => {
                setEnablingCallNotifs(true);
                try {
                  onToggleNotifications(true);
                  const res = await enableCallNotifications({
                    uid,
                    role: isAdmin ? 'admin' : 'user',
                    getIdToken,
                  });
                  onNotify(
                    res.ok
                      ? 'Call notifications & ringtone audio enabled!'
                      : res.error || 'Could not enable call notifications.'
                  );
                } finally {
                  setEnablingCallNotifs(false);
                }
              }}
              className="rounded-lg bg-[#E5A93B] px-3 py-1.5 text-[11px] font-bold text-[#09090B] hover:bg-[#F5C563] cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {enablingCallNotifs ? 'Enabling...' : 'Enable call notifications'}
            </button>
          </div>
        </div>

        {/* Blocked Accounts */}
        <div className="rounded-2xl border border-[#27272A] bg-[#09090B] p-4 space-y-2">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#A1A1AA]" />
            <p className="text-xs font-bold text-[#FAFAFA]">
              Blocked Users ({blockedUids.length})
            </p>
          </div>
          {blockedUids.length === 0 ? (
            <p className="text-[11px] text-[#71717A]">No blocked accounts.</p>
          ) : (
            <div className="space-y-1.5 max-h-32 overflow-y-auto">
              {blockedUids.map((bUid) => (
                <div
                  key={bUid}
                  className="flex items-center justify-between rounded-xl bg-[#111114] px-3 py-1.5 text-xs"
                >
                  <span className="font-mono text-[11px] text-[#A1A1AA] truncate max-w-[200px]">
                    {bUid}
                  </span>
                  <button
                    type="button"
                    disabled={unblockingUid === bUid}
                    onClick={() => void handleUnblock(bUid)}
                    className="text-xs font-semibold text-[#F5C563] hover:underline cursor-pointer"
                  >
                    {unblockingUid === bUid ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      'Unblock'
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
