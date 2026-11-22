export type VideoCompressionPreset = 'fit-100mb' | '360p' | '480p' | '720p';

export interface VideoCompressionResult {
  file: File;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  mimeType: string;
}

interface PresetSpec {
  maxHeight: number;
  videoBitsPerSec: number;
  audioBitsPerSec: number;
  label: string;
}

const PRESET_SPECS: Record<Exclude<VideoCompressionPreset, 'fit-100mb'>, PresetSpec> = {
  '360p': {
    maxHeight: 360,
    videoBitsPerSec: 420_000,
    audioBitsPerSec: 64_000,
    label: '360p Data Saver',
  },
  '480p': {
    maxHeight: 480,
    videoBitsPerSec: 750_000,
    audioBitsPerSec: 96_000,
    label: '480p Balanced',
  },
  '720p': {
    maxHeight: 720,
    videoBitsPerSec: 1_350_000,
    audioBitsPerSec: 128_000,
    label: '720p Crisp HD',
  },
};

export function isBrowserVideoCompressionSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function'
  );
}

export function estimateCompressedSizeBytes(
  durationSec: number,
  preset: VideoCompressionPreset,
  originalSizeBytes: number
): number | null {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return null;

  if (preset === 'fit-100mb') {
    const targetBytes = 86 * 1024 * 1024;
    const est480 = Math.round(((PRESET_SPECS['480p'].videoBitsPerSec + 96_000) / 8) * durationSec);
    return Math.min(originalSizeBytes, Math.min(targetBytes, est480));
  }

  const spec = PRESET_SPECS[preset];
  const estimated = Math.round(((spec.videoBitsPerSec + spec.audioBitsPerSec) / 8) * durationSec);
  return Math.min(originalSizeBytes, estimated);
}

function pickSupportedRecorderMime(): { mimeType: string; ext: string } {
  const candidates: Array<{ mimeType: string; ext: string }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];

  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: 'video/webm', ext: 'webm' };
}

function makeEven(n: number): number {
  const rounded = Math.max(2, Math.round(n));
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

export async function compressVideoInBrowser(params: {
  file: File;
  preset: VideoCompressionPreset;
  signal?: AbortSignal;
  onProgress?: (percent: number, writtenBytes: number) => void;
  onStatus?: (message: string) => void;
}): Promise<VideoCompressionResult> {
  const { file, preset, signal, onProgress, onStatus } = params;

  if (!isBrowserVideoCompressionSupported()) {
    throw new Error('This browser does not support in-browser video compression.');
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.src = objectUrl;

  let audioCtx: AudioContext | null = null;
  let recorder: MediaRecorder | null = null;
  let rafId = 0;

  const cleanupResources = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // Ignore cleanup errors
    }
    URL.revokeObjectURL(objectUrl);
    if (audioCtx && audioCtx.state !== 'closed') {
      void audioCtx.close().catch(() => {});
    }
  };

  try {
    onStatus?.('Reading video metadata...');
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(new Error('Compression cancelled.'));
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      video.onloadedmetadata = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      video.onerror = () => {
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('Could not decode that video format in this browser. Try Temple Vault Server upload.'));
      };
    });

    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 60;
    const srcW = video.videoWidth || 640;
    const srcH = video.videoHeight || 360;

    let maxHeight: number;
    let videoBitsPerSec: number;
    let audioBitsPerSec: number;

    if (preset === 'fit-100mb') {
      const maxTotalBps = Math.floor((86 * 1024 * 1024 * 8) / Math.max(1, durationSec));
      audioBitsPerSec = maxTotalBps < 450_000 ? 64_000 : 96_000;
      videoBitsPerSec = Math.max(180_000, Math.min(820_000, maxTotalBps - audioBitsPerSec));
      maxHeight = videoBitsPerSec < 520_000 ? 360 : 480;
    } else {
      const spec = PRESET_SPECS[preset];
      maxHeight = spec.maxHeight;
      videoBitsPerSec = spec.videoBitsPerSec;
      audioBitsPerSec = spec.audioBitsPerSec;
    }

    const scale = srcH > maxHeight ? maxHeight / srcH : 1;
    const targetW = makeEven(srcW * scale);
    const targetH = makeEven(srcH * scale);

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Could not initialize video compression canvas.');
    }

    const canvasStream = canvas.captureStream(24);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    // Route video audio into MediaRecorder stream quietly without speaker playback
    try {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxCtor) {
        audioCtx = new AudioCtxCtor();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => {});
        }
        const sourceNode = audioCtx.createMediaElementSource(video);
        const destNode = audioCtx.createMediaStreamDestination();
        sourceNode.connect(destNode);
        destNode.stream.getAudioTracks().forEach((t) => tracks.push(t));
      } else {
        video.muted = true;
      }
    } catch {
      video.muted = true;
    }

    const combinedStream = new MediaStream(tracks);
    const { mimeType, ext } = pickSupportedRecorderMime();
    const chunks: Blob[] = [];
    let writtenBytes = 0;

    recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: videoBitsPerSec,
      audioBitsPerSecond: audioBitsPerSec,
    });

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
        writtenBytes += ev.data.size;
      }
    };

    onStatus?.(`Compressing to ${targetW}×${targetH}...`);

    const compressedBlob = await new Promise<Blob>((resolve, reject) => {
      if (!recorder) {
        reject(new Error('Recorder unavailable.'));
        return;
      }

      let finished = false;
      const fail = (err: Error) => {
        if (finished) return;
        finished = true;
        signal?.removeEventListener('abort', handleAbort);
        try {
          if (recorder && recorder.state !== 'inactive') {
            recorder.stop();
          }
        } catch {
          // Ignore stop error
        }
        reject(err);
      };

      const handleAbort = () => {
        fail(new Error('Compression cancelled.'));
      };

      if (signal?.aborted) {
        handleAbort();
        return;
      }
      signal?.addEventListener('abort', handleAbort, { once: true });

      recorder.onerror = () => {
        fail(new Error('Video encoder failed on this clip. Try Temple Vault Server upload.'));
      };

      recorder.onstop = () => {
        if (finished) return;
        finished = true;
        signal?.removeEventListener('abort', handleAbort);
        resolve(new Blob(chunks, { type: mimeType.split(';')[0] || `video/${ext}` }));
      };

      const renderFrame = () => {
        if (finished) return;
        if (video.ended || video.paused) return;
        ctx.drawImage(video, 0, 0, targetW, targetH);
        const pct = Math.min(99, Math.max(0, Math.round((video.currentTime / durationSec) * 100)));
        onProgress?.(pct, writtenBytes);
        rafId = requestAnimationFrame(renderFrame);
      };

      video.onended = () => {
        ctx.drawImage(video, 0, 0, targetW, targetH);
        onProgress?.(100, writtenBytes);
        if (recorder && recorder.state !== 'inactive') {
          recorder.stop();
        }
      };

      video.onerror = () => {
        fail(new Error('Playback interrupted during compression.'));
      };

      recorder.start(800);
      video.currentTime = 0;
      void video
        .play()
        .then(() => {
          rafId = requestAnimationFrame(renderFrame);
        })
        .catch(() => {
          fail(new Error('Could not start compression playback. Tap Compress again.'));
        });
    });

    const cleanBase = (file.name || 'movie').replace(/\.[^/.]+$/, '');
    const baseMime = mimeType.split(';')[0] || `video/${ext}`;
    const compressedFile = new File([compressedBlob], `${cleanBase}-${targetH}p.${ext}`, {
      type: baseMime,
    });

    return {
      file: compressedFile,
      originalSizeBytes: file.size,
      compressedSizeBytes: compressedFile.size,
      durationSec,
      width: targetW,
      height: targetH,
      mimeType: baseMime,
    };
  } finally {
    cleanupResources();
  }
}
