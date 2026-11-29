import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Send, Square, Trash2 } from 'lucide-react';
import {
  formatVoiceDuration,
  getVoiceNoteTargetBitrate,
  MAX_VOICE_NOTE_SECONDS,
  MIN_VOICE_NOTE_SECONDS,
  normalizeWaveformBars,
  selectVoiceNoteMimeType,
  voiceNotePlayer,
} from '../../utils/voiceNoteAudio';

export interface RecordedVoiceNote {
  blob: Blob;
  ext: string;
  mimeType: string;
  durationSec: number;
  waveform: number[];
}

interface VoiceNoteRecorderBarProps {
  disabled?: boolean;
  onRecordingStateChange?: (active: boolean) => void;
  onSendVoiceNote: (note: RecordedVoiceNote) => void;
  onPermissionDenied?: () => void;
  onNotify?: (msg: string) => void;
}

export function VoiceNoteRecorderBar({
  disabled = false,
  onRecordingStateChange,
  onSendVoiceNote,
  onPermissionDenied,
  onNotify,
}: VoiceNoteRecorderBarProps) {
  const [phase, setPhase] = useState<'idle' | 'holding' | 'locked' | 'paused_locked'>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [dragOffsetX, setDragOffsetX] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const samplesRef = useRef<number[]>([]);
  const startedAtMsRef = useRef<number>(0);
  const tickerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const pointerOriginRef = useRef<{ x: number; y: number } | null>(null);
  const phaseRef = useRef<'idle' | 'holding' | 'locked' | 'paused_locked'>('idle');
  const sendOnStopRef = useRef<boolean>(false);
  const chosenMimeRef = useRef<{ mimeType: string; ext: string }>({ mimeType: 'audio/webm', ext: 'webm' });

  const updatePhase = useCallback(
    (next: 'idle' | 'holding' | 'locked' | 'paused_locked') => {
      phaseRef.current = next;
      setPhase(next);
      onRecordingStateChange?.(next !== 'idle');
    },
    [onRecordingStateChange]
  );

  const cleanupStreams = useCallback(() => {
    if (tickerRef.current !== null) {
      window.clearInterval(tickerRef.current);
      tickerRef.current = null;
    }
    if (analyserRafRef.current !== null) {
      window.cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      sendOnStopRef.current = false;
      cleanupStreams();
    };
  }, [cleanupStreams]);

  const finishRecording = useCallback(
    (shouldSend: boolean) => {
      sendOnStopRef.current = shouldSend;
      const rec = recorderRef.current;
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          cleanupStreams();
          updatePhase('idle');
          setElapsedSec(0);
          setDragOffsetX(0);
        }
      } else {
        cleanupStreams();
        updatePhase('idle');
        setElapsedSec(0);
        setDragOffsetX(0);
      }
    },
    [cleanupStreams, updatePhase]
  );

  const startCapture = useCallback(
    async (clientX: number, clientY: number) => {
      if (disabled || phaseRef.current !== 'idle') return;
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        onNotify?.('Voice recording is not supported on this browser.');
        return;
      }

      voiceNotePlayer.stopAll();
      window.dispatchEvent(new CustomEvent('temple:pause-all-media'));

      pointerOriginRef.current = { x: clientX, y: clientY };
      setDragOffsetX(0);
      setElapsedSec(0);
      chunksRef.current = [];
      samplesRef.current = [];

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          onPermissionDenied?.();
        } else {
          onNotify?.('Could not access microphone.');
        }
        return;
      }

      // If pointer already released before permission resolved, abort cleanly
      if (!pointerOriginRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      const picked = selectVoiceNoteMimeType();
      chosenMimeRef.current = picked;
      const targetBps = getVoiceNoteTargetBitrate();

      let rec: MediaRecorder;
      try {
        rec = new MediaRecorder(stream, {
          ...(picked.mimeType ? { mimeType: picked.mimeType } : {}),
          audioBitsPerSecond: targetBps,
        });
      } catch {
        rec = new MediaRecorder(stream);
      }
      recorderRef.current = rec;
      startedAtMsRef.current = Date.now();
      updatePhase('holding');

      // Live amplitude sampler for genuine waveform bars
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        audioCtxRef.current = ctx;
        const tickSample = () => {
          if (!streamRef.current) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          const avg = data.length > 0 ? sum / data.length / 255 : 0.15;
          samplesRef.current.push(Math.min(1, Math.max(0.08, avg * 1.9)));
          analyserRafRef.current = window.requestAnimationFrame(tickSample);
        };
        analyserRafRef.current = window.requestAnimationFrame(tickSample);
      } catch {
        // Fallback waveform generated on stop
      }

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      rec.onstop = () => {
        const durationSec = (Date.now() - startedAtMsRef.current) / 1000;
        const shouldSend = sendOnStopRef.current;
        const chunks = [...chunksRef.current];
        const mime = rec.mimeType || chosenMimeRef.current.mimeType || 'audio/webm';
        const ext = mime.includes('mp4') || mime.includes('aac')
          ? 'm4a'
          : mime.includes('ogg')
            ? 'ogg'
            : chosenMimeRef.current.ext;
        const waveform = normalizeWaveformBars(samplesRef.current);

        cleanupStreams();
        updatePhase('idle');
        setElapsedSec(0);
        setDragOffsetX(0);

        if (!shouldSend || chunks.length === 0) {
          return;
        }
        if (durationSec < MIN_VOICE_NOTE_SECONDS) {
          onNotify?.('Hold mic longer than 1 second to send a voice note.');
          return;
        }
        const blob = new Blob(chunks, { type: mime });
        if (blob.size <= 0) return;
        onSendVoiceNote({
          blob,
          ext,
          mimeType: mime,
          durationSec: Math.min(MAX_VOICE_NOTE_SECONDS, Math.round(durationSec)),
          waveform,
        });
      };

      rec.start(250);

      tickerRef.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - startedAtMsRef.current) / 1000);
        setElapsedSec(sec);
        if (sec >= MAX_VOICE_NOTE_SECONDS) {
          finishRecording(true);
        }
      }, 250);
    },
    [cleanupStreams, disabled, finishRecording, onNotify, onPermissionDenied, onSendVoiceNote, updatePhase]
  );

  // Track global pointer movement & release while holding
  useEffect(() => {
    if (phase !== 'holding') return;

    const handleMove = (ev: PointerEvent) => {
      const origin = pointerOriginRef.current;
      if (!origin) return;
      const dx = ev.clientX - origin.x;
      const dy = ev.clientY - origin.y;
      setDragOffsetX(Math.min(0, Math.max(-130, dx)));

      if (dx <= -80) {
        pointerOriginRef.current = null;
        finishRecording(false);
        onNotify?.('Voice note cancelled');
        return;
      }
      if (dy <= -60) {
        pointerOriginRef.current = null;
        setDragOffsetX(0);
        updatePhase('locked');
      }
    };

    const handleUp = () => {
      pointerOriginRef.current = null;
      if (phaseRef.current === 'holding') {
        finishRecording(true);
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [finishRecording, onNotify, phase, updatePhase]);

  if (phase === 'locked' || phase === 'paused_locked') {
    return (
      <div className="flex flex-1 items-center justify-between gap-2 rounded-full border border-[#27272A] bg-[#18181B] px-3 py-1.5 min-h-[44px]">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`h-2.5 w-2.5 rounded-full bg-red-500 shrink-0 ${
              phase === 'locked' ? 'animate-pulse' : 'opacity-60'
            }`}
          />
          <span className="font-mono text-xs font-bold text-[#FAFAFA] tabular-nums">
            {formatVoiceDuration(elapsedSec)}
          </span>
          <span className="text-[11px] text-[#A1A1AA] truncate">
            {phase === 'paused_locked' ? 'Paused' : 'Hands-free'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => finishRecording(false)}
            aria-label="Delete voice note"
            title="Delete"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full bg-red-500/15 text-red-400 hover:bg-red-500/25 cursor-pointer"
          >
            <Trash2 className="h-4 w-4" />
          </button>

          {phase === 'locked' && (
            <button
              type="button"
              onClick={() => {
                const rec = recorderRef.current;
                if (rec && rec.state === 'recording') {
                  try {
                    rec.pause();
                  } catch {
                    // Ignore unsupported pause
                  }
                }
                if (tickerRef.current !== null) {
                  window.clearInterval(tickerRef.current);
                  tickerRef.current = null;
                }
                updatePhase('paused_locked');
              }}
              aria-label="Stop recording"
              title="Stop"
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full bg-[#27272A] text-[#FAFAFA] hover:bg-[#3F3F46] cursor-pointer"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          )}

          <button
            type="button"
            onClick={() => finishRecording(true)}
            aria-label="Send voice note"
            title="Send"
            className="min-h-[38px] px-3 inline-flex items-center justify-center gap-1 rounded-full bg-[#0084FF] text-xs font-bold text-white hover:bg-[#0073E6] cursor-pointer"
          >
            <Send className="h-3.5 w-3.5 fill-current" />
            <span>Send</span>
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'holding') {
    return (
      <div className="flex flex-1 items-center justify-between gap-2 rounded-full border border-red-500/40 bg-[#18181B] px-3.5 py-1.5 min-h-[44px] select-none touch-none">
        <div className="flex items-center gap-2 shrink-0">
          <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />
          <span className="font-mono text-xs font-bold text-[#FAFAFA] tabular-nums">
            {formatVoiceDuration(elapsedSec)}
          </span>
        </div>

        <span
          style={{ transform: `translateX(${dragOffsetX}px)` }}
          className="text-[11px] font-medium text-[#A1A1AA] truncate transition-transform"
        >
          &larr; Slide left to cancel · &uarr; Lock
        </span>

        <span className="h-9 w-9 inline-flex items-center justify-center rounded-full bg-red-500 text-white shrink-0 shadow-lg scale-110">
          <Mic className="h-4.5 w-4.5" />
        </span>
      </div>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={(e) => {
        e.preventDefault();
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          // Ignore pointer capture errors
        }
        void startCapture(e.clientX, e.clientY);
      }}
      onPointerUp={() => {
        pointerOriginRef.current = null;
        if (phaseRef.current === 'holding') {
          finishRecording(true);
        }
      }}
      aria-label="Hold to record voice note"
      title="Hold to record voice note"
      className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-full text-[#0084FF] hover:bg-[#18181B] cursor-pointer shrink-0 touch-none select-none"
    >
      <Mic className="h-5 w-5" />
    </button>
  );
}
