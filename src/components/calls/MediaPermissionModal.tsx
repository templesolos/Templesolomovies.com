import { Camera, Mic, Settings, ShieldCheck, X } from 'lucide-react';
import type { CallMode } from '../../types/cinema';

interface MediaPermissionModalProps {
  isOpen: boolean;
  mode: CallMode;
  denied: boolean;
  targetLabel: string;
  onContinue: () => void;
  onRetry: () => void;
  onClose: () => void;
}

export function MediaPermissionModal({
  isOpen,
  mode,
  denied,
  targetLabel,
  onContinue,
  onRetry,
  onClose,
}: MediaPermissionModalProps) {
  if (!isOpen) return null;

  const isVideo = mode === 'video';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={denied ? 'Permission blocked' : 'Allow microphone and camera'}
      className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-black/85 p-0 sm:p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-glass w-full max-w-sm rounded-t-3xl sm:rounded-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-2xl border border-[#E6A93C]/35 bg-[#E6A93C]/12 text-[#F5C563] flex items-center justify-center shrink-0">
              {isVideo ? <Camera className="h-6 w-6" aria-hidden="true" /> : <Mic className="h-6 w-6" aria-hidden="true" />}
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[#FAFAFA]">
                {denied
                  ? `${isVideo ? 'Camera & Mic' : 'Microphone'} access blocked`
                  : `Allow ${isVideo ? 'camera & microphone' : 'microphone'}`}
              </h2>
              <p className="text-xs text-[#A1A1AA] truncate max-w-[220px]">
                {denied ? 'Permission required to call' : `Calling ${targetLabel}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close permission prompt"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#A1A1AA] hover:bg-white/[0.06] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {denied ? (
          <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#07070B] p-4 text-xs text-[#D4D4D8] leading-relaxed">
            <div className="flex items-center gap-2 font-bold text-[#F5C563]">
              <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>How to enable permissions in your settings:</span>
            </div>
            <ol className="list-decimal list-inside space-y-1.5 text-[12px] text-[#A1A1AA]">
              <li>Tap the lock or site-settings icon in your browser address bar.</li>
              <li>
                Set <strong className="text-[#FAFAFA]">Microphone</strong>
                {isVideo ? (
                  <>
                    {' '}and <strong className="text-[#FAFAFA]">Camera</strong>
                  </>
                ) : null}{' '}
                to <strong className="text-[#FAFAFA]">Allow</strong>.
              </li>
              <li>
                On mobile, also confirm browser permissions under OS Settings &rarr; Apps.
              </li>
            </ol>
          </div>
        ) : (
          <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-[#07070B] p-4 text-xs text-[#D4D4D8] leading-relaxed">
            <p>
              Temple Cinema uses your <strong className="text-[#FAFAFA]">microphone</strong>
              {isVideo ? (
                <>
                  {' '}and <strong className="text-[#FAFAFA]">camera</strong>
                </>
              ) : null}{' '}
              for live {isVideo ? 'video' : 'voice'} calls and voice notes.
            </p>
            <p className="inline-flex items-center gap-1.5 text-[11px] text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Audio and video only stream during active calls.</span>
            </p>
          </div>
        )}

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] flex-1 rounded-xl border border-white/[0.1] bg-[#09090D] text-xs font-semibold text-[#D4D4D8] hover:text-[#FAFAFA] hover:border-white/25 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={denied ? onRetry : onContinue}
            className="studio-btn-gold min-h-[48px] flex-1 rounded-xl text-xs font-bold cursor-pointer"
          >
            {denied ? 'Open Settings / Retry' : 'Continue'}
          </button>
        </div>
      </div>
    </div>
  );
}
