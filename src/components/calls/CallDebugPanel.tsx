import { useState } from 'react';
import { Activity, ChevronDown, ChevronUp, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useCall } from '../../contexts/CallContext';

export function CallDebugPanel() {
  const { isAdmin } = useAuth();
  const { callDebugInfo } = useCall();
  const [expanded, setExpanded] = useState(false);

  if (!isAdmin) return null;

  return (
    <div className="fixed bottom-20 left-3 z-[70] max-w-[300px] text-xs select-text">
      <div className="rounded-xl border border-[#E5A93B]/40 bg-[#09090B]/95 shadow-2xl backdrop-blur-md overflow-hidden">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px] font-semibold text-[#E5A93B] hover:bg-[#18181B] cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Call debug</span>
          </span>
          <span className="flex items-center gap-1.5 font-mono text-[10px]">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                callDebugInfo.listenerActive ? 'bg-emerald-400' : 'bg-red-400'
              }`}
            />
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#A1A1AA]" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5 text-[#A1A1AA]" />
            )}
          </span>
        </button>

        {expanded && (
          <div className="border-t border-[#27272A] px-3 py-2.5 space-y-1.5 font-mono text-[11px] text-[#E4E4E7]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#A1A1AA]">Signed in UID:</span>
              <span className="truncate max-w-[140px] text-[#FAFAFA]" title={callDebugInfo.uid || 'none'}>
                {callDebugInfo.uid || 'none'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#A1A1AA]">FCM token saved:</span>
              <span className={callDebugInfo.fcmTokenSaved ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>
                {callDebugInfo.fcmTokenSaved ? 'yes' : 'no'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#A1A1AA]">Listener active:</span>
              <span className={callDebugInfo.listenerActive ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                {callDebugInfo.listenerActive ? 'yes' : 'no'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#A1A1AA]">Last call status:</span>
              <span className="text-[#FAFAFA]">{callDebugInfo.lastCallStatus || 'none'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#A1A1AA]">ICE state:</span>
              <span className="text-[#FAFAFA]">{callDebugInfo.iceConnectionState}</span>
            </div>
            {callDebugInfo.lastCallId && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#A1A1AA]">Call ID:</span>
                <span className="truncate max-w-[140px] text-[#A1A1AA]" title={callDebugInfo.lastCallId}>
                  {callDebugInfo.lastCallId}
                </span>
              </div>
            )}
            {callDebugInfo.lastListenerError && (
              <div className="mt-1 flex items-start gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 p-1.5 text-[10px] text-red-300">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span className="break-all">Err: {callDebugInfo.lastListenerError}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
