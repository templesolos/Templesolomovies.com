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
          className="relative h-9 w-9 shrink-0 rounded-full bg-red-500/20 text-red-200 flex items-center justify-center hover:bg-red-500/35 cursor-pointer"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      ) : isUploading ? (
        <div
          aria-label={`Uploading voice note ${ringPct}%`}
          className="relative h-9 w-9 shrink-0 flex items-center justify-center"
        >
          <svg className="h-9 w-9 -rotate-90" viewBox="0 0 36 36">
            <circle
              cx="18"
              cy="18"
              r={ringRadius}
              fill="none"
              stroke={isMine ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.15)'}
              strokeWidth="3"
            />
            <circle
              cx="18"
              cy="18"
              r={ringRadius}
              fill="none"
              stroke={isMine ? '#FFFFFF' : '#0084FF'}
              strokeWidth="3"
              strokeDasharray={ringCirc}
              strokeDashoffset={ringOffset}
              strokeLinecap="round"
            />
          </svg>
          <span className="absolute text-[9px] font-mono font-bold">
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
          className={`h-9 w-9 shrink-0 rounded-full flex items-center justify-center transition cursor-pointer ${
            isMine
              ? 'bg-white text-[#0084FF] hover:bg-white/90'
              : 'bg-[#0084FF] text-white hover:bg-[#0073E6]'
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
                      ? 'bg-white'
                      : 'bg-[#0084FF]'
                    : isMine
                      ? 'bg-white/40'
                      : 'bg-zinc-400'
                }`}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px]">
          <span className={`font-mono tabular-nums ${isMine ? 'text-white/85' : 'text-zinc-600'}`}>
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
                className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold cursor-pointer ${
                  isMine
                    ? 'bg-black/20 text-white hover:bg-black/30'
                    : 'bg-black/10 text-zinc-800 hover:bg-black/15'
                }`}
              >
                {snap.playbackRate}x
              </button>
            )}

            {isMine && !optimistic && !uploadFailed && (
              seen ? (
                <CheckCheck className="h-3.5 w-3.5 text-white" aria-label="Seen" />
              ) : (
                <Check className="h-3.5 w-3.5 text-white/75" aria-label="Sent" />
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
