import { useEffect, useState } from 'react';
import { Check, CheckCheck, Pause, Play, RotateCcw } from 'lucide-react';
import {
  formatVoiceDuration,
  normalizeWaveformBars,
  voiceNotePlayer,
  type VoiceNotePlaybackSnapshot,
} from '../../utils/voiceNoteAudio';

interface VoiceNoteBubbleProps {
  messageId: string;
  mediaUrl?: string;
  durationSec?: number;
  waveform?: number[];
  isMine: boolean;
  seen?: boolean;
  optimistic?: boolean;
  uploadProgressPct?: number;
  uploadFailed?: boolean;
  onRetryUpload?: () => void;
}

export function VoiceNoteBubble({
  messageId,
  mediaUrl,
  durationSec = 0,
  waveform,
  isMine,
  seen = false,
  optimistic = false,
  uploadProgressPct,
  uploadFailed = false,
  onRetryUpload,
}: VoiceNoteBubbleProps) {
  const [snap, setSnap] = useState<VoiceNotePlaybackSnapshot>(() => voiceNotePlayer.getSnapshot());

  useEffect(() => {
    return voiceNotePlayer.subscribe(setSnap);
  }, []);

  const isThisActive = snap.activeMessageId === messageId;
  const isThisPlaying = isThisActive && snap.isPlaying;
  const effectiveDuration =
    isThisActive && snap.durationSec > 0 ? snap.durationSec : Math.max(1, durationSec);
  const progressRatio = isThisActive && effectiveDuration > 0
    ? Math.min(1, Math.max(0, snap.currentTimeSec / effectiveDuration))
    : 0;
  const bars = normalizeWaveformBars(waveform || []);
  const isUploading = !uploadFailed && typeof uploadProgressPct === 'number' && uploadProgressPct < 100;

  // Circular SVG upload progress ring geometry
  const ringRadius = 15;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringPct = Math.max(0, Math.min(100, uploadProgressPct ?? 0));
  const ringOffset = ringCirc - (ringPct / 100) * ringCirc;

  return (
    <div className="flex items-center gap-2.5 min-w-[215px] max-w-[280px] py-0.5">
      {/* Play / Pause / Upload Progress Ring / Retry Button */}
      {uploadFailed ? (
        <button
          type="button"
          onClick={onRetryUpload}
          aria-label="Retry voice note upload"
          title="Tap to retry upload"
          className="relative h-10 w-10 shrink-0 rounded-full bg-rose-500/20 text-rose-200 flex items-center justify-center hover:bg-rose-500/35 cursor-pointer"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      ) : isUploading ? (
        <div
          aria-label={`Uploading voice note ${ringPct}%`}
          className="relative h-10 w-10 shrink-0 flex items-center justify-center"
        >
          <svg className="h-9 w-9 -rotate-90" viewBox="0 0 36 36">
            <circle
              cx="18"
              cy="18"
              r={ringRadius}
              fill="none"
              stroke="rgba(255,255,255,0.18)"
              strokeWidth="3"
            />
            <circle
              cx="18"
              cy="18"
              r={ringRadius}
              fill="none"
              stroke="#E6A93C"
              strokeWidth="3"
              strokeDasharray={ringCirc}
              strokeDashoffset={ringOffset}
              strokeLinecap="round"
            />
          </svg>
          <span className="absolute text-[9px] font-mono font-bold text-[#F5C563]">
            {ringPct}%
          </span>
        </div>
      ) : (
        <button
          type="button"
          disabled={!mediaUrl}
          onClick={() => {
            if (!mediaUrl) return;
            void voiceNotePlayer.togglePlay(messageId, mediaUrl, durationSec);
          }}
          aria-label={isThisPlaying ? 'Pause voice note' : 'Play voice note'}
          className={`h-10 w-10 shrink-0 rounded-full flex items-center justify-center transition cursor-pointer ${
            isMine
              ? 'bg-[#E6A93C] text-[#050507] hover:bg-[#F5C563]'
              : 'border border-white/[0.15] bg-white/[0.08] text-[#F5C563] hover:border-[#E6A93C]/60'
          }`}
        >
          {isThisPlaying ? (
            <Pause className="h-4 w-4 fill-current" />
          ) : (
            <Play className="h-4 w-4 fill-current ml-0.5" />
          )}
        </button>
      )}

      {/* Waveform & Metadata */}
      <div className="flex-1 min-w-0 space-y-1">
        <div
          role="slider"
          aria-label="Voice note waveform"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progressRatio * 100)}
          tabIndex={0}
          onClick={(e) => {
            if (!mediaUrl) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
            if (!isThisActive) {
              void voiceNotePlayer.togglePlay(messageId, mediaUrl, durationSec).then(() => {
                voiceNotePlayer.seek(messageId, ratio);
              });
            } else {
              voiceNotePlayer.seek(messageId, ratio);
            }
          }}
          className="flex h-6 items-center gap-[2px] cursor-pointer"
        >
          {bars.map((amp, idx) => {
            const barPct = idx / bars.length;
            const active = barPct <= progressRatio && progressRatio > 0;
            return (
              <span
                key={`${messageId}_bar_${idx}`}
                style={{ height: `${Math.max(20, Math.round(amp * 100))}%` }}
                className={`flex-1 rounded-full transition-colors ${
                  active
                    ? isMine
                      ? 'bg-[#F5C563]'
                      : 'bg-[#E6A93C]'
                    : 'bg-white/25'
                }`}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px]">
          <span className="font-mono tabular-nums text-[#D4D4D8]">
            {uploadFailed
              ? 'Upload failed — tap retry'
              : isThisActive && (isThisPlaying || snap.currentTimeSec > 0)
                ? formatVoiceDuration(snap.currentTimeSec)
                : formatVoiceDuration(durationSec)}
          </span>

          <div className="flex items-center gap-1.5">
            {!uploadFailed && !isUploading && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  voiceNotePlayer.cycleSpeed();
                }}
                aria-label="Change playback speed"
                className="rounded-md border border-white/[0.12] bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#F5C563] hover:bg-white/[0.12] cursor-pointer"
              >
                {snap.playbackRate}x
              </button>
            )}

            {isMine && !optimistic && !uploadFailed && (
              seen ? (
                <CheckCheck className="h-3.5 w-3.5 text-[#F5C563]" aria-label="Seen" />
              ) : (
                <Check className="h-3.5 w-3.5 text-[#A1A1AA]" aria-label="Sent" />
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
