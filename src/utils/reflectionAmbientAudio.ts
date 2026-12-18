// Synthesizes a soft, calm, emotional felt-piano and warm ambient pad loop
// (Dm9 -> Bbmaj7 -> Fmaj7 -> Csus4 -> C at ~60 BPM) using only the Web Audio API.
// Starts strictly on user interaction, keeps volume low, and supports smooth fade-out stop.

interface AmbientChordStep {
  melody: number | null;
  harmony?: number[];
  bass?: number;
  beats: number;
}

const NOTE = {
  D2: 73.42,
  F2: 87.31,
  Bb2: 116.54,
  C3: 130.81,
  D3: 146.83,
  E3: 164.81,
  F3: 174.61,
  G3: 196.0,
  A3: 220.0,
  Bb3: 233.08,
  C4: 261.63,
  D4: 293.66,
  E4: 329.63,
  F4: 349.23,
  G4: 392.0,
  A4: 440.0,
  Bb4: 466.16,
  C5: 523.25,
} as const;

const SCORE: AmbientChordStep[] = [
  // Bar 1: Dm9 (reflective, gentle)
  { melody: NOTE.A4, harmony: [NOTE.D3, NOTE.A3, NOTE.E4], bass: NOTE.D2, beats: 1.5 },
  { melody: NOTE.F4, beats: 0.5 },
  { melody: NOTE.E4, beats: 1 },
  { melody: NOTE.D4, beats: 1 },

  // Bar 2: Bbmaj7 (warm breath)
  { melody: NOTE.F4, harmony: [NOTE.Bb2, NOTE.F3, NOTE.A3, NOTE.D4], bass: NOTE.Bb2, beats: 1.5 },
  { melody: NOTE.G4, beats: 0.5 },
  { melody: NOTE.A4, beats: 1.5 },
  { melody: NOTE.F4, beats: 0.5 },

  // Bar 3: Fmaj7 (open horizon)
  { melody: NOTE.E4, harmony: [NOTE.F3, NOTE.A3, NOTE.C4, NOTE.E4], bass: NOTE.F2, beats: 1.5 },
  { melody: NOTE.C4, beats: 0.5 },
  { melody: NOTE.D4, beats: 1 },
  { melody: NOTE.E4, beats: 1 },

  // Bar 4: Csus4 -> C (quiet resolve)
  { melody: NOTE.F4, harmony: [NOTE.C3, NOTE.G3, NOTE.C4], bass: NOTE.C3, beats: 1.5 },
  { melody: NOTE.E4, beats: 1.5 },
  { melody: NOTE.D4, beats: 1 },

  // Bar 5: Dm9 gentle answer
  { melody: NOTE.A4, harmony: [NOTE.D3, NOTE.A3, NOTE.E4], bass: NOTE.D2, beats: 1.5 },
  { melody: NOTE.C5, beats: 0.5 },
  { melody: NOTE.A4, beats: 1 },
  { melody: NOTE.G4, beats: 1 },

  // Bar 6: Bbmaj7
  { melody: NOTE.F4, harmony: [NOTE.Bb2, NOTE.F3, NOTE.A3, NOTE.D4], bass: NOTE.Bb2, beats: 2 },
  { melody: NOTE.D4, beats: 1 },
  { melody: NOTE.E4, beats: 1 },

  // Bar 7: Fmaj7
  { melody: NOTE.C4, harmony: [NOTE.F3, NOTE.A3, NOTE.C4, NOTE.E4], bass: NOTE.F2, beats: 2 },
  { melody: NOTE.A3, beats: 1 },
  { melody: NOTE.C4, beats: 1 },

  // Bar 8: C -> breath pause
  { melody: NOTE.E4, harmony: [NOTE.C3, NOTE.G3, NOTE.E4], bass: NOTE.C3, beats: 2.5 },
  { melody: null, beats: 1.5 },
];

const BEAT_SECONDS = 0.96; // ~62 BPM calm pace
const TARGET_MASTER_GAIN = 0.105; // Gentle low background volume

export type ReflectionAudioStatus = 'idle' | 'playing' | 'muted' | 'unavailable';

export interface ReflectionAmbientPlayerHandle {
  startFromGesture: () => Promise<boolean>;
  setMuted: (muted: boolean) => void;
  fadeOutAndStop: (fadeMs?: number) => Promise<void>;
  stopImmediate: () => void;
}

export function createReflectionAmbientPlayer(options: {
  isBlocked: () => boolean;
  onStatusChange?: (status: ReflectionAudioStatus) => void;
}): ReflectionAmbientPlayerHandle {
  if (typeof window === 'undefined') {
    return {
      startFromGesture: async () => false,
      setMuted: () => {},
      fadeOutAndStop: async () => {},
      stopImmediate: () => {},
    };
  }

  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let timerId: number | null = null;
  let disposed = false;
  let muted = false;
  let started = false;
  let stepIndex = 0;
  let nextNoteTime = 0;

  const emitStatus = (status: ReflectionAudioStatus) => {
    try {
      options.onStatusChange?.(status);
    } catch {
      // Ignore callback errors
    }
  };

  const ensureContext = (): boolean => {
    if (disposed) return false;
    if (ctx && masterGain) return true;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        emitStatus('unavailable');
        return false;
      }
      ctx = new AudioCtx();
      masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.setValueAtTime(1750, ctx.currentTime);
      lowpass.Q.setValueAtTime(0.55, ctx.currentTime);

      masterGain.connect(lowpass);
      lowpass.connect(ctx.destination);
      return true;
    } catch {
      emitStatus('unavailable');
      return false;
    }
  };

  const scheduleFeltPianoNote = (freq: number, startTime: number, durationSec: number) => {
    if (!ctx || !masterGain || disposed) return;
    try {
      const oscMain = ctx.createOscillator();
      const oscWarm = ctx.createOscillator();
      const noteGain = ctx.createGain();
      const overtoneGain = ctx.createGain();

      oscMain.type = 'sine';
      oscMain.frequency.setValueAtTime(freq, startTime);

      oscWarm.type = 'triangle';
      oscWarm.frequency.setValueAtTime(freq, startTime);
      overtoneGain.gain.setValueAtTime(0.14, startTime);

      const attack = 0.055;
      const sustainLevel = 0.16;
      const releaseEnd = startTime + durationSec + 0.65;

      noteGain.gain.setValueAtTime(0.0001, startTime);
      noteGain.gain.linearRampToValueAtTime(0.38, startTime + attack);
      noteGain.gain.exponentialRampToValueAtTime(
        sustainLevel,
        startTime + Math.min(0.45, durationSec * 0.5)
      );
      noteGain.gain.exponentialRampToValueAtTime(0.0001, releaseEnd);

      oscMain.connect(noteGain);
      oscWarm.connect(overtoneGain);
      overtoneGain.connect(noteGain);
      noteGain.connect(masterGain);

      oscMain.start(startTime);
      oscWarm.start(startTime);
      oscMain.stop(releaseEnd + 0.05);
      oscWarm.stop(releaseEnd + 0.05);
    } catch {
      // Ignore individual voice errors
    }
  };

  const schedulePadChord = (notes: number[], startTime: number, durationSec: number) => {
    if (!ctx || !masterGain || disposed) return;
    for (const freq of notes) {
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, startTime);
        gain.gain.setValueAtTime(0.0001, startTime);
        gain.gain.linearRampToValueAtTime(0.07, startTime + 0.45);
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec + 0.9);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(startTime);
        osc.stop(startTime + durationSec + 0.95);
      } catch {
        // Ignore voice errors
      }
    }
  };

  const scheduleSoftBass = (freq: number, startTime: number, durationSec: number) => {
    if (!ctx || !masterGain || disposed) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, startTime);
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(0.14, startTime + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec + 0.65);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(startTime);
      osc.stop(startTime + durationSec + 0.7);
    } catch {
      // Ignore bass voice errors
    }
  };

  const pumpScheduler = () => {
    if (disposed || !ctx || ctx.state !== 'running' || muted || options.isBlocked()) {
      return;
    }

    if (nextNoteTime < ctx.currentTime) {
      nextNoteTime = ctx.currentTime + 0.04;
    }

    const horizon = ctx.currentTime + 0.65;
    while (nextNoteTime < horizon) {
      const step = SCORE[stepIndex];
      const dur = step.beats * BEAT_SECONDS;

      if (step.melody) {
        scheduleFeltPianoNote(step.melody, nextNoteTime, dur);
      }
      if (step.harmony) {
        schedulePadChord(step.harmony, nextNoteTime, BEAT_SECONDS * 3.2);
      }
      if (step.bass) {
        scheduleSoftBass(step.bass, nextNoteTime, BEAT_SECONDS * 2.8);
      }

      nextNoteTime += dur;
      stepIndex = (stepIndex + 1) % SCORE.length;
    }
  };

  const startPolling = () => {
    if (disposed) return;
    if (timerId === null) {
      timerId = window.setInterval(pumpScheduler, 180);
    }
    pumpScheduler();
  };

  const startFromGesture = async (): Promise<boolean> => {
    if (disposed || muted || options.isBlocked()) return false;
    if (!ensureContext() || !ctx || !masterGain) return false;

    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (disposed || muted || options.isBlocked()) return false;
      if ((ctx.state as string) !== 'running') return false;

      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
      masterGain.gain.linearRampToValueAtTime(TARGET_MASTER_GAIN, now + 0.45);

      if (!started) {
        started = true;
        nextNoteTime = now + 0.06;
      }
      startPolling();
      emitStatus('playing');
      return true;
    } catch {
      return false;
    }
  };

  const setMuted = (nextMuted: boolean) => {
    muted = nextMuted;
    if (disposed) return;

    if (nextMuted) {
      try {
        if (ctx && masterGain) {
          const now = ctx.currentTime;
          masterGain.gain.cancelScheduledValues(now);
          masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
          masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.14);
        }
      } catch {
        // Ignore gain ramp errors
      }
      emitStatus('muted');
      return;
    }

    if (options.isBlocked()) {
      emitStatus('idle');
      return;
    }

    if (started && ctx && masterGain) {
      void startFromGesture();
    } else {
      emitStatus('idle');
    }
  };

  const cleanupContext = () => {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
    if (ctx) {
      const targetCtx = ctx;
      ctx = null;
      masterGain = null;
      try {
        void targetCtx.close().catch(() => {});
      } catch {
        // Ignore close errors
      }
    }
  };

  const stopImmediate = () => {
    if (disposed) return;
    disposed = true;
    cleanupContext();
    emitStatus('idle');
  };

  const fadeOutAndStop = async (fadeMs = 260): Promise<void> => {
    if (disposed) return;
    disposed = true;
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }

    const activeCtx = ctx;
    const activeGain = masterGain;
    ctx = null;
    masterGain = null;

    if (!activeCtx || !activeGain || activeCtx.state !== 'running') {
      try {
        await activeCtx?.close().catch(() => {});
      } catch {
        // Ignore close errors
      }
      return;
    }

    try {
      const now = activeCtx.currentTime;
      const fadeSec = Math.max(0.08, fadeMs / 1000);
      activeGain.gain.cancelScheduledValues(now);
      activeGain.gain.setValueAtTime(Math.max(0.0001, activeGain.gain.value), now);
      activeGain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
    } catch {
      // Ignore fade errors
    }

    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, fadeMs + 30);
    });

    try {
      await activeCtx.close().catch(() => {});
    } catch {
      // Ignore close errors
    }
  };

  return {
    startFromGesture,
    setMuted,
    fadeOutAndStop,
    stopImmediate,
  };
}
