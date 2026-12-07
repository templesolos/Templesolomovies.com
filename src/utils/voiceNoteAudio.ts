import {
  hydrateCloudinaryConfigFromServer,
  resolveApiUrl,
  uploadToCloudinaryUnsigned,
} from '../services/cloudinary';
import { isLowDataModeActive } from './lowDataMode';

export const MAX_VOICE_NOTE_SECONDS = 300; // 5 minutes
export const MIN_VOICE_NOTE_SECONDS = 1; // Ignore < 1 second
export const VOICE_NOTE_WAVEFORM_BARS = 32;

export function selectVoiceNoteMimeType(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return { mimeType: 'audio/webm', ext: 'webm' };
  }
  const candidates: Array<{ mimeType: string; ext: string }> = [
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
    { mimeType: 'audio/mp4;codecs=mp4a.40.2', ext: 'm4a' },
    { mimeType: 'audio/mp4', ext: 'm4a' },
    { mimeType: 'audio/aac', ext: 'aac' },
  ];
  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
        return candidate;
      }
    } catch {
      // Ignore probe error
    }
  }
  return { mimeType: '', ext: 'webm' };
}

export function getVoiceNoteTargetBitrate(): number {
  return isLowDataModeActive() ? 18_000 : 32_000;
}

export function normalizeWaveformBars(samples: number[], targetCount = VOICE_NOTE_WAVEFORM_BARS): number[] {
  if (samples.length === 0) {
    return Array.from({ length: targetCount }, (_, i) => {
      const wave = 0.25 + 0.45 * Math.abs(Math.sin(i * 0.55));
      return Math.round(wave * 100) / 100;
    });
  }
  const result: number[] = [];
  for (let i = 0; i < targetCount; i += 1) {
    const start = Math.floor((i / targetCount) * samples.length);
    const end = Math.max(start + 1, Math.floor(((i + 1) / targetCount) * samples.length));
    let peak = 0;
    for (let j = start; j < end && j < samples.length; j += 1) {
      if (samples[j] > peak) peak = samples[j];
    }
    result.push(Math.round(Math.max(0.1, Math.min(1, peak)) * 100) / 100);
  }
  return result;
}

export function formatVoiceDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export async function uploadVoiceNoteBlob(params: {
  blob: Blob;
  ext: string;
  idToken: string | null;
  ownerUid: string;
  onProgress?: (pct: number) => void;
}): Promise<string> {
  const { blob, ext, idToken, ownerUid, onProgress } = params;
  if (!blob || blob.size <= 0) {
    throw new Error('Voice recording is empty.');
  }
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'webm';
  const cleanMime = (blob.type || '').split(';')[0].trim() || `audio/${safeExt === 'm4a' ? 'mp4' : safeExt}`;
  const fileName = `voice-${Date.now()}.${safeExt}`;
  const file = new File([blob], fileName, { type: cleanMime });

  let serverErrorMsg = '';
  // Try backend /api/voice-notes/upload with real XHR progress first when authenticated
  if (idToken) {
    try {
      const serverUrl = await new Promise<string>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', resolveApiUrl('/api/voice-notes/upload'), true);
        xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            onProgress?.(Math.min(98, Math.round((ev.loaded / ev.total) * 100)));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const parsed = JSON.parse(xhr.responseText || '{}') as { url?: string };
              if (parsed.url) {
                onProgress?.(100);
                resolve(resolveApiUrl(parsed.url));
                return;
              }
            } catch {
              // Fall through to reject
            }
          }
          reject(new Error(`Server upload failed (${xhr.status})`));
        };
        xhr.onerror = () => reject(new Error('Network error uploading voice note'));
        xhr.ontimeout = () => reject(new Error('Voice note upload timed out'));
        xhr.timeout = 45_000;

        const formData = new FormData();
        formData.append('audio', file, fileName);
        xhr.send(formData);
      });
      return serverUrl;
    } catch (err) {
      serverErrorMsg = err instanceof Error ? err.message : 'Server upload unavailable';
    }
  }

  try {
    await hydrateCloudinaryConfigFromServer().catch(() => null);
    const cld = await uploadToCloudinaryUnsigned(file, {
      folder: `temple-cinema/voiceNotes/${ownerUid}`,
      onProgress,
    });
    return cld.secure_url;
  } catch (cldErr) {
    const cldMsg = cldErr instanceof Error ? cldErr.message : 'Cloudinary upload failed';
    throw new Error(serverErrorMsg ? `${cldMsg} (${serverErrorMsg})` : cldMsg);
  }
}

// ============================================================================
// SINGLETON VOICE NOTE PLAYBACK CONTROLLER (ONE ACTIVE VOICE NOTE AT A TIME)
// ============================================================================

export type PlaybackRateOption = 1 | 1.5 | 2;

export interface VoiceNotePlaybackSnapshot {
  activeMessageId: string | null;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  playbackRate: PlaybackRateOption;
}

type PlaybackListener = (snapshot: VoiceNotePlaybackSnapshot) => void;

class VoiceNotePlaybackController {
  private audio: HTMLAudioElement | null = null;
  private activeMessageId: string | null = null;
  private currentTimeSec = 0;
  private durationSec = 0;
  private playbackRate: PlaybackRateOption = 1;
  private isPlaying = false;
  private listeners = new Set<PlaybackListener>();
  private externalPauseCb: (() => void) | null = null;

  registerExternalMediaPause(cb: () => void) {
    this.externalPauseCb = cb;
  }

  private emit() {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  getSnapshot(): VoiceNotePlaybackSnapshot {
    return {
      activeMessageId: this.activeMessageId,
      isPlaying: this.isPlaying,
      currentTimeSec: this.currentTimeSec,
      durationSec: this.durationSec,
      playbackRate: this.playbackRate,
    };
  }

  subscribe(listener: PlaybackListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private ensureAudio(): HTMLAudioElement {
    if (this.audio) return this.audio;
    const el = new Audio();
    el.preload = 'metadata';
    el.addEventListener('timeupdate', () => {
      this.currentTimeSec = el.currentTime || 0;
      if (Number.isFinite(el.duration) && el.duration > 0) {
        this.durationSec = el.duration;
      }
      this.emit();
    });
    el.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        this.durationSec = el.duration;
      }
      this.emit();
    });
    el.addEventListener('play', () => {
      this.isPlaying = true;
      this.emit();
    });
    el.addEventListener('pause', () => {
      this.isPlaying = false;
      this.emit();
    });
    el.addEventListener('ended', () => {
      this.isPlaying = false;
      this.currentTimeSec = 0;
      el.currentTime = 0;
      this.emit();
    });
    this.audio = el;
    return el;
  }

  async togglePlay(messageId: string, url: string, fallbackDurationSec = 0): Promise<void> {
    const el = this.ensureAudio();
    if (this.activeMessageId === messageId) {
      if (this.isPlaying) {
        el.pause();
      } else {
        this.externalPauseCb?.();
        window.dispatchEvent(new CustomEvent('temple:pause-all-media'));
        el.playbackRate = this.playbackRate;
        await el.play().catch(() => {});
      }
      return;
    }

    el.pause();
    this.activeMessageId = messageId;
    this.currentTimeSec = 0;
    this.durationSec = fallbackDurationSec;
    el.src = url;
    el.playbackRate = this.playbackRate;
    this.externalPauseCb?.();
    window.dispatchEvent(new CustomEvent('temple:pause-all-media'));
    this.emit();
    await el.play().catch(() => {});
  }

  seek(messageId: string, ratio: number) {
    if (!this.audio || this.activeMessageId !== messageId) return;
    const dur =
      Number.isFinite(this.audio.duration) && this.audio.duration > 0
        ? this.audio.duration
        : this.durationSec;
    if (dur <= 0) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    this.audio.currentTime = clamped * dur;
    this.currentTimeSec = this.audio.currentTime;
    this.emit();
  }

  cycleSpeed(): PlaybackRateOption {
    const next: PlaybackRateOption =
      this.playbackRate === 1 ? 1.5 : this.playbackRate === 1.5 ? 2 : 1;
    this.playbackRate = next;
    if (this.audio) {
      this.audio.playbackRate = next;
    }
    this.emit();
    return next;
  }

  stopAll() {
    if (this.audio) {
      this.audio.pause();
    }
    this.isPlaying = false;
    this.emit();
  }
}

export const voiceNotePlayer = new VoiceNotePlaybackController();
