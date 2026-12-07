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
      <div className="mx-auto max-w-2xl pointer-events-auto rounded-2xl border border-emerald-500/40 bg-[#121216]/95 backdrop-blur-xl shadow-[0_14px_40px_rgba(0,0,0,0.72)] px-3.5 py-2.5 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer group"
        >
          <div className="relative shrink-0">
            <span className="absolute -inset-1 rounded-full bg-emerald-500/30 animate-ping" />
            <UserAvatar
              name={titleLabel}
              avatarUrl={callState.callerAvatar}
              size="md"
              className="relative ring-2 ring-emerald-400/70"
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 truncate">
                {modeLabel}
              </span>
            </div>
            <p className="font-display text-sm sm:text-base font-extrabold text-[#FAFAFA] truncate">
              {titleLabel}
            </p>
            {callState.isGroup && (
              <p className="text-[11px] text-[#A1A1AA] truncate">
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
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[#27272A] bg-[#1C1C22] text-[#FAFAFA] hover:bg-[#27272A] transition cursor-pointer"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => void declineIncomingCall('declined')}
            aria-label="Decline incoming call"
            className="min-h-[44px] px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-500 active:scale-95 transition shadow-lg cursor-pointer"
          >
            <PhoneOff className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">Decline</span>
          </button>

          <button
            type="button"
            onClick={() => void acceptIncomingCall()}
            aria-label="Accept incoming call"
            className="min-h-[44px] px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 text-white text-xs font-bold hover:bg-emerald-400 active:scale-95 transition shadow-lg shadow-emerald-500/25 cursor-pointer"
          >
            {callState.mode === 'video' ? (
              <Video className="h-4 w-4 shrink-0" />
            ) : (
              <Phone className="h-4 w-4 shrink-0" />
            )}
            <span>Accept</span>
          </button>
        </div>
      </div>
    </div>
  );
}
