import { Maximize2, Phone, PhoneOff, Video } from 'lucide-react';
import { useCall } from '../../contexts/CallContext';
import { UserAvatar } from '../UserAvatar';

export function IncomingCallAlertBar() {
  const {
    callState,
    isMinimized,
    setIsMinimized,
    acceptIncomingCall,
    declineIncomingCall,
  } = useCall();

  if (!callState || callState.status !== 'ringing_incoming') {
    return null;
  }

  const titleLabel = callState.isGroup
    ? callState.groupName || 'Group Call'
    : callState.callerName || 'Incoming Caller';
  const modeLabel = callState.mode === 'video' ? 'Incoming video call' : 'Incoming voice call';

  return (
    <div
      role="alert"
      aria-live="assertive"
      aria-label={`${modeLabel} from ${titleLabel}`}
      className="fixed inset-x-0 top-0 z-[98] px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pointer-events-none"
    >
      <div className="studio-dock relative mx-auto max-w-2xl pointer-events-auto overflow-hidden rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-3">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#F5C563]/70 to-transparent"
        />

        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer group"
        >
          <div className="relative shrink-0">
            <span
              aria-hidden="true"
              className="studio-speaker-ring absolute -inset-1.5 rounded-full border border-[#F5C563]/60"
            />
            <UserAvatar
              name={titleLabel}
              avatarUrl={callState.callerAvatar}
              size="md"
              className="relative ring-2 ring-[#E6A93C]"
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-[#F5C563]">
              {callState.mode === 'video' ? (
                <Video className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{modeLabel}</span>
            </div>
            <p className="font-display text-sm sm:text-base font-extrabold text-[#FAFAFA] truncate">
              {titleLabel}
            </p>
            {callState.isGroup && (
              <p className="text-[11px] text-[#A1A1AA] truncate font-mono tabular-nums">
                {callState.callerName} · {callState.participantUids.length} members
              </p>
            )}
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {isMinimized && (
            <button
              type="button"
              onClick={() => setIsMinimized(false)}
              aria-label="Open full incoming call view"
              title="Open full screen"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#14141D] text-[#FAFAFA] hover:border-[#E6A93C]/50 transition cursor-pointer"
            >
              <Maximize2 className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={() => void declineIncomingCall('declined')}
            aria-label="Decline incoming call"
            className="min-h-[44px] px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-500 active:scale-95 transition shadow-lg cursor-pointer"
          >
            <PhoneOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Decline</span>
          </button>

          <button
            type="button"
            onClick={() => void acceptIncomingCall()}
            aria-label="Accept incoming call"
            className="min-h-[44px] px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 text-[#050507] text-xs font-bold hover:bg-emerald-400 active:scale-95 transition shadow-lg shadow-emerald-500/25 cursor-pointer"
          >
            {callState.mode === 'video' ? (
              <Video className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>Accept</span>
          </button>
        </div>
      </div>
    </div>
  );
}
