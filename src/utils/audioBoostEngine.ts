import { getApiBaseUrl } from '../services/cloudinary';

export type BeatMode = 'off' | 'cool' | 'club';

export interface AudioBoostSettings {
  volumePct: number; // 0 .. 200 (100 = normal phone max, 200 = +6dB boosted)
  beatMode: BeatMode;
}

const STORAGE_KEY = 'tsm_audio_boost_v1';
const SETTINGS_EVENT = 'tsm-audio-boost-change';

export function loadAudioBoostSettings(): AudioBoostSettings {
  if (typeof window === 'undefined') {
    return { volumePct: 120, beatMode: 'cool' };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { volumePct: 120, beatMode: 'cool' };
    const parsed = JSON.parse(raw) as Partial<AudioBoostSettings>;
    const volumePct =
      typeof parsed.volumePct === 'number' && Number.isFinite(parsed.volumePct)
        ? Math.min(200, Math.max(0, Math.round(parsed.volumePct)))
        : 120;
    const beatMode: BeatMode =
      parsed.beatMode === 'off' || parsed.beatMode === 'cool' || parsed.beatMode === 'club'
        ? parsed.beatMode
        : 'cool';
    return { volumePct, beatMode };
  } catch {
    return { volumePct: 120, beatMode: 'cool' };
  }
}

export function saveAudioBoostSettings(next: AudioBoostSettings): void {
  if (typeof window === 'undefined') return;
  const clamped: AudioBoostSettings = {
    volumePct: Math.min(200, Math.max(0, Math.round(next.volumePct))),
    beatMode: next.beatMode,
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(clamped));
  } catch {
    // Ignore storage quota errors
  }
  window.dispatchEvent(new CustomEvent<AudioBoostSettings>(SETTINGS_EVENT, { detail: clamped }));
}

export function subscribeAudioBoostSettings(
  cb: (settings: AudioBoostSettings) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const custom = e as CustomEvent<AudioBoostSettings>;
    if (custom.detail) cb(custom.detail);
  };
  const storageHandler = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      cb(loadAudioBoostSettings());
    }
  };
  window.addEventListener(SETTINGS_EVENT, handler);
  window.addEventListener('storage', storageHandler);
  return () => {
    window.removeEventListener(SETTINGS_EVENT, handler);
    window.removeEventListener('storage', storageHandler);
  };
}

/**
 * Checks whether a media URL can safely pass through Web Audio `createMediaElementSource`
 * without triggering silent cross-origin tainting or CORS load failures.
 */
export function isCorsSafeMediaUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('blob:') || trimmed.startsWith('data:')) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;

  try {
    const parsed = new URL(trimmed, typeof window !== 'undefined' ? window.location.origin : 'https://localhost');
    if (typeof window !== 'undefined' && parsed.origin === window.location.origin) {
      return true;
    }
    const apiBase = getApiBaseUrl();
    if (apiBase) {
      try {
        if (new URL(apiBase).origin === parsed.origin) return true;
      } catch {
        // Ignore invalid API base
      }
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'res.cloudinary.com' ||
      host.endsWith('.cloudinary.com') ||
      host.endsWith('.run.app') ||
      host.endsWith('.onrender.com') ||
      host.endsWith('.railway.app') ||
      host === 'localhost' ||
      host === '127.0.0.1'
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Remote cross-origin CORS-safe URLs need `crossOrigin = "anonymous"` before loading,
 * whereas same-origin, `blob:`, and `data:` do not need it.
 */
export function needsAnonymousCorsAttribute(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('blob:') || trimmed.startsWith('data:')) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return false;
  if (!isCorsSafeMediaUrl(trimmed)) return false;
  try {
    if (typeof window !== 'undefined') {
      const parsed = new URL(trimmed, window.location.origin);
      return parsed.origin !== window.location.origin;
    }
  } catch {
    return false;
  }
  return false;
}

interface AttachedMediaGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  bassFilter: BiquadFilterNode;
  trebleFilter: BiquadFilterNode;
  gainNode: GainNode;
  compressor: DynamicsCompressorNode;
  analyser: AnalyserNode;
  freqBuffer: Uint8Array<ArrayBuffer>;
}

const elementGraphMap = new WeakMap<HTMLMediaElement, AttachedMediaGraph>();
let sharedAudioContext: AudioContext | null = null;

function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAudioContext && sharedAudioContext.state !== 'closed') {
    return sharedAudioContext;
  }
  const Ctx =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    sharedAudioContext = new Ctx();
    return sharedAudioContext;
  } catch {
    return null;
  }
}

export function attachMediaBoostGraph(
  el: HTMLMediaElement | null,
  settings: AudioBoostSettings
): AttachedMediaGraph | null {
  if (!el) return null;

  let existing = elementGraphMap.get(el);
  if (!existing) {
    const ctx = getSharedAudioContext();
    if (!ctx) return null;
    try {
      const source = ctx.createMediaElementSource(el);
      const bassFilter = ctx.createBiquadFilter();
      bassFilter.type = 'lowshelf';
      bassFilter.frequency.value = 95;

      const trebleFilter = ctx.createBiquadFilter();
      trebleFilter.type = 'highshelf';
      trebleFilter.frequency.value = 8200;

      const gainNode = ctx.createGain();

      // Soft-knee limiter protects mobile speakers from harsh clipping at 200% boost
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -5;
      compressor.knee.value = 14;
      compressor.ratio.value = 10;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.14;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;

      source.connect(bassFilter);
      bassFilter.connect(trebleFilter);
      trebleFilter.connect(gainNode);
      gainNode.connect(compressor);
      compressor.connect(analyser);
      analyser.connect(ctx.destination);

      const freqBuffer = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      existing = {
        ctx,
        source,
        bassFilter,
        trebleFilter,
        gainNode,
        compressor,
        analyser,
        freqBuffer,
      };
      elementGraphMap.set(el, existing);
    } catch {
      return null;
    }
  }

  applyAudioBoostToElement(el, settings, existing);
  return existing;
}

export function resumeAudioBoostContext(el?: HTMLMediaElement | null): void {
  const existing = el ? elementGraphMap.get(el) : undefined;
  const ctx = existing?.ctx || sharedAudioContext;
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function applyAudioBoostToElement(
  el: HTMLMediaElement | null,
  settings: AudioBoostSettings,
  graphOverride?: AttachedMediaGraph | null
): void {
  if (!el) return;
  const clampedPct = Math.min(200, Math.max(0, settings.volumePct));
  const graph = graphOverride || elementGraphMap.get(el);

  if (!graph) {
    // Fallback without Web Audio graph (e.g., third-party non-CORS stream)
    try {
      el.volume = Math.min(1, Math.max(0, clampedPct / 100));
    } catch {
      // Ignore read-only volume errors on iOS
    }
    return;
  }

  try {
    el.volume = 1;
  } catch {
    // Ignore read-only volume errors
  }

  const now = graph.ctx.currentTime;
  const targetGain = clampedPct / 100; // 0.0 .. 2.0 (200%)
  graph.gainNode.gain.setTargetAtTime(targetGain, now, 0.025);

  const bassGainDb =
    settings.beatMode === 'club' ? 8.0 : settings.beatMode === 'cool' ? 4.8 : 0;
  const trebleGainDb =
    settings.beatMode === 'club' ? 3.2 : settings.beatMode === 'cool' ? 2.0 : 0;

  graph.bassFilter.gain.setTargetAtTime(bassGainDb, now, 0.04);
  graph.trebleFilter.gain.setTargetAtTime(trebleGainDb, now, 0.04);
}

/**
 * Reads normalized frequency bar levels (0..1) + bass punch energy (0..1)
 * from the active Web Audio AnalyserNode, or generates a smooth rhythmic beat
 * pulse when playing audio without Web Audio CORS access (like Spotify SDK).
 */
export function sampleBeatVisualizer(
  el: HTMLMediaElement | null,
  isPlaying: boolean,
  beatMode: BeatMode,
  barCount = 12,
  timestampMs = performance.now()
): { bars: number[]; bassEnergy: number } {
  const idleBars = new Array<number>(barCount).fill(0.08);
  if (!isPlaying) {
    return { bars: idleBars, bassEnergy: 0 };
  }

  const graph = el ? elementGraphMap.get(el) : undefined;
  if (graph && graph.ctx.state === 'running') {
    graph.analyser.getByteFrequencyData(graph.freqBuffer);
    const len = graph.freqBuffer.length;
    let total = 0;
    const bars: number[] = [];
    for (let i = 0; i < barCount; i += 1) {
      const binIdx = Math.min(len - 1, Math.floor((i / barCount) * Math.min(len, 22)));
      const raw = graph.freqBuffer[binIdx] / 255;
      total += raw;
      const boostFactor = beatMode === 'club' ? 1.25 : beatMode === 'cool' ? 1.12 : 1.0;
      bars.push(Math.min(1, Math.max(0.1, raw * boostFactor)));
    }
    const avg = total / Math.max(1, barCount);
    const lowEnd =
      ((graph.freqBuffer[0] || 0) + (graph.freqBuffer[1] || 0) + (graph.freqBuffer[2] || 0)) /
      (3 * 255);
    if (avg > 0.015) {
      return {
        bars,
        bassEnergy: Math.min(1, lowEnd * (beatMode === 'club' ? 1.3 : 1.1)),
      };
    }
  }

  // Smooth rhythmic fallback pulse when playing non-CORS previews or Spotify Web Playback SDK
  const speed = beatMode === 'club' ? 0.0085 : 0.006;
  const amp = beatMode === 'off' ? 0.45 : beatMode === 'club' ? 0.92 : 0.78;
  const t = timestampMs * speed;
  const bassPulse = (Math.sin(t * 1.4) + 1) * 0.5;
  const bars: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    const wave = (Math.sin(t + i * 0.65) + 1) * 0.5;
    const sub = (Math.cos(t * 1.8 - i * 0.42) + 1) * 0.5;
    const level = Math.min(1, 0.16 + (wave * 0.55 + sub * 0.45) * amp);
    bars.push(level);
  }
  return {
    bars,
    bassEnergy: beatMode === 'off' ? bassPulse * 0.25 : bassPulse * amp,
  };
}
