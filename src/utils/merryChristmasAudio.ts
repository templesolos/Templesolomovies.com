// Synthesizes a warm, polyphonic orchestral celesta + string pad rendition of
// "We Wish You a Merry Christmas and a Happy New Year" (3/4 waltz in G Major)
// with zero external audio dependencies and automatic browser-autoplay resume.

interface MelodyStep {
  freq: number | null; // null = rest
  beats: number;
  chord?: number[]; // optional harmonic chord played on beat
  bass?: number;
}

const NOTE = {
  G2: 98.0,
  A2: 110.0,
  B2: 123.47,
  C3: 130.81,
  D3: 146.83,
  E3: 164.81,
  Fs3: 185.0,
  G3: 196.0,
  A3: 220.0,
  B3: 246.94,
  C4: 261.63,
  Cs4: 277.18,
  D4: 293.66,
  Ds4: 311.13,
  E4: 329.63,
  Fs4: 369.99,
  G4: 392.0,
  A4: 440.0,
  B4: 493.88,
  C5: 523.25,
  D5: 587.33,
} as const;

const CHORD_G = [NOTE.G3, NOTE.B3, NOTE.D4];
const CHORD_C = [NOTE.C4, NOTE.E4, NOTE.G4];
const CHORD_A7 = [NOTE.A3, NOTE.Cs4, NOTE.E4];
const CHORD_D = [NOTE.A3, NOTE.D4, NOTE.Fs4];
const CHORD_D7 = [NOTE.A3, NOTE.C4, NOTE.Fs4];
const CHORD_B7 = [NOTE.B3, NOTE.Ds4, NOTE.Fs4];
const CHORD_EM = [NOTE.E3, NOTE.B3, NOTE.E4];

const CAROLS_SCORE: MelodyStep[] = [
  // Pickup: "We"
  { freq: NOTE.D4, beats: 1 },

  // Bar 1: "wish you a Mer-ry"
  { freq: NOTE.G4, beats: 1, bass: NOTE.G2, chord: CHORD_G },
  { freq: NOTE.G4, beats: 0.5 },
  { freq: NOTE.A4, beats: 0.5 },
  { freq: NOTE.G4, beats: 0.5 },
  { freq: NOTE.Fs4, beats: 0.5 },

  // Bar 2: "Christ-mas, we"
  { freq: NOTE.E4, beats: 1, bass: NOTE.C3, chord: CHORD_C },
  { freq: NOTE.E4, beats: 1 },
  { freq: NOTE.E4, beats: 1 },

  // Bar 3: "wish you a Mer-ry"
  { freq: NOTE.A4, beats: 1, bass: NOTE.A2, chord: CHORD_A7 },
  { freq: NOTE.A4, beats: 0.5 },
  { freq: NOTE.B4, beats: 0.5 },
  { freq: NOTE.A4, beats: 0.5 },
  { freq: NOTE.G4, beats: 0.5 },

  // Bar 4: "Christ-mas, we"
  { freq: NOTE.Fs4, beats: 1, bass: NOTE.D3, chord: CHORD_D },
  { freq: NOTE.D4, beats: 1 },
  { freq: NOTE.D4, beats: 1 },

  // Bar 5: "wish you a Mer-ry"
  { freq: NOTE.B4, beats: 1, bass: NOTE.B2, chord: CHORD_B7 },
  { freq: NOTE.B4, beats: 0.5 },
  { freq: NOTE.C5, beats: 0.5 },
  { freq: NOTE.B4, beats: 0.5 },
  { freq: NOTE.A4, beats: 0.5 },

  // Bar 6: "Christ-mas and a"
  { freq: NOTE.G4, beats: 1, bass: NOTE.E3, chord: CHORD_EM },
  { freq: NOTE.E4, beats: 1 },
  { freq: NOTE.D4, beats: 0.5 },
  { freq: NOTE.D4, beats: 0.5 },

  // Bar 7: "Hap-py New"
  { freq: NOTE.E4, beats: 1, bass: NOTE.C3, chord: CHORD_C },
  { freq: NOTE.A4, beats: 1, chord: CHORD_A7 },
  { freq: NOTE.Fs4, beats: 1, bass: NOTE.D3, chord: CHORD_D7 },

  // Bar 8: "Year! Good"
  { freq: NOTE.G4, beats: 2, bass: NOTE.G2, chord: CHORD_G },
  { freq: NOTE.D4, beats: 1 },

  // Bar 9: "tid-ings we"
  { freq: NOTE.G4, beats: 1, bass: NOTE.G2, chord: CHORD_G },
  { freq: NOTE.G4, beats: 1 },
  { freq: NOTE.G4, beats: 1 },

  // Bar 10: "bring, to"
  { freq: NOTE.Fs4, beats: 2, bass: NOTE.D3, chord: CHORD_D },
  { freq: NOTE.Fs4, beats: 1 },

  // Bar 11: "you and your"
  { freq: NOTE.G4, beats: 1, bass: NOTE.E3, chord: CHORD_EM },
  { freq: NOTE.Fs4, beats: 1 },
  { freq: NOTE.E4, beats: 1 },

  // Bar 12: "kin; Good"
  { freq: NOTE.D4, beats: 2, bass: NOTE.D3, chord: CHORD_D },
  { freq: NOTE.A4, beats: 1, chord: CHORD_D7 },

  // Bar 13: "tid-ings for"
  { freq: NOTE.B4, beats: 1, bass: NOTE.G2, chord: CHORD_G },
  { freq: NOTE.A4, beats: 0.5 },
  { freq: NOTE.A4, beats: 0.5 },
  { freq: NOTE.G4, beats: 1, chord: CHORD_D7 },

  // Bar 14: "Christ-mas and a"
  { freq: NOTE.D5, beats: 1, bass: NOTE.E3, chord: CHORD_EM },
  { freq: NOTE.D4, beats: 1 },
  { freq: NOTE.D4, beats: 0.5 },
  { freq: NOTE.D4, beats: 0.5 },

  // Bar 15: "Hap-py New"
  { freq: NOTE.E4, beats: 1, bass: NOTE.C3, chord: CHORD_C },
  { freq: NOTE.A4, beats: 1, chord: CHORD_A7 },
  { freq: NOTE.Fs4, beats: 1, bass: NOTE.D3, chord: CHORD_D7 },

  // Bar 16: "Year!" + breath pause before loop
  { freq: NOTE.G4, beats: 2.4, bass: NOTE.G2, chord: CHORD_G },
  { freq: null, beats: 1.1 },
];

const BEAT_SECONDS = 0.43;

export interface MerryChristmasPlayerHandle {
  stop: () => void;
  unlockAndResume: () => Promise<boolean>;
  isAudioRunning: () => boolean;
}

export function startMerryChristmasLoop(
  onStateChange?: (state: 'playing' | 'awaiting-gesture' | 'stopped') => void
): MerryChristmasPlayerHandle {
  if (typeof window === 'undefined') {
    return {
      stop: () => {},
      unlockAndResume: async () => false,
      isAudioRunning: () => false,
    };
  }

  const AudioCtx =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) {
    onStateChange?.('stopped');
    return {
      stop: () => {},
      unlockAndResume: async () => false,
      isAudioRunning: () => false,
    };
  }

  let disposed = false;
  const ctx = new AudioCtx();
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
  masterGain.gain.linearRampToValueAtTime(0.24, ctx.currentTime + 0.14);

  // Subtle lowpass warmth filter so harmonics sound like a velvet celesta/chime
  const warmthFilter = ctx.createBiquadFilter();
  warmthFilter.type = 'lowpass';
  warmthFilter.frequency.setValueAtTime(3400, ctx.currentTime);
  warmthFilter.Q.setValueAtTime(0.7, ctx.currentTime);

  masterGain.connect(warmthFilter);
  warmthFilter.connect(ctx.destination);

  let stepIndex = 0;
  let nextNoteTime = ctx.currentTime + 0.06;
  let timerId: number | null = null;

  const scheduleCelestaVoice = (freq: number, startTime: number, durationSec: number) => {
    // Primary chime body
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const noteGain = ctx.createGain();

    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, startTime);

    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, startTime);

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.setValueAtTime(0.22, startTime);

    noteGain.gain.setValueAtTime(0.0001, startTime);
    noteGain.gain.linearRampToValueAtTime(0.42, startTime + 0.018);
    noteGain.gain.exponentialRampToValueAtTime(0.14, startTime + Math.min(0.18, durationSec * 0.45));
    noteGain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec + 0.14);

    osc1.connect(noteGain);
    osc2.connect(harmonicGain);
    harmonicGain.connect(noteGain);
    noteGain.connect(masterGain);

    osc1.start(startTime);
    osc2.start(startTime);
    const end = startTime + durationSec + 0.18;
    osc1.stop(end);
    osc2.stop(end);
  };

  const scheduleChordPad = (notes: number[], startTime: number, durationSec: number) => {
    for (const f of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, startTime);
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(0.085, startTime + 0.045);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec + 0.25);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(startTime);
      osc.stop(startTime + durationSec + 0.3);
    }
  };

  const scheduleBassNote = (freq: number, startTime: number, durationSec: number) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.16, startTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec + 0.25);
    osc.connect(gain);
    gain.connect(masterGain);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.3);
  };

  const pumpScheduler = () => {
    if (disposed || ctx.state !== 'running') return;
    if (nextNoteTime < ctx.currentTime) {
      nextNoteTime = ctx.currentTime + 0.02;
    }

    const horizon = ctx.currentTime + 0.45;
    while (nextNoteTime < horizon) {
      const step = CAROLS_SCORE[stepIndex];
      const dur = step.beats * BEAT_SECONDS;

      if (step.freq) {
        scheduleCelestaVoice(step.freq, nextNoteTime, dur);
      }
      if (step.chord) {
        scheduleChordPad(step.chord, nextNoteTime, BEAT_SECONDS * 2.5);
      }
      if (step.bass) {
        scheduleBassNote(step.bass, nextNoteTime, BEAT_SECONDS * 2.2);
      }

      nextNoteTime += dur;
      stepIndex = (stepIndex + 1) % CAROLS_SCORE.length;
    }
  };

  const startPolling = () => {
    if (disposed) return;
    if (timerId === null) {
      timerId = window.setInterval(pumpScheduler, 120);
    }
    pumpScheduler();
  };

  const removeGestureListeners = () => {
    window.removeEventListener('pointerdown', onFirstGesture, true);
    window.removeEventListener('touchstart', onFirstGesture, true);
    window.removeEventListener('keydown', onFirstGesture, true);
  };

  const unlockAndResume = async (): Promise<boolean> => {
    if (disposed) return false;
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if ((ctx.state as string) === 'running' && !disposed) {
        removeGestureListeners();
        nextNoteTime = ctx.currentTime + 0.04;
        onStateChange?.('playing');
        startPolling();
        return true;
      }
    } catch {
      // Browser still waiting for gesture
    }
    return false;
  };

  function onFirstGesture() {
    void unlockAndResume();
  }

  // Attempt immediate autoplay when the modal/app opens
  void (async () => {
    const started = await unlockAndResume();
    if (!started && !disposed) {
      onStateChange?.('awaiting-gesture');
      window.addEventListener('pointerdown', onFirstGesture, true);
      window.addEventListener('touchstart', onFirstGesture, true);
      window.addEventListener('keydown', onFirstGesture, true);
    }
  })();

  const stop = () => {
    if (disposed) return;
    disposed = true;
    removeGestureListeners();
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
    onStateChange?.('stopped');
    try {
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
      masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 110);
    } catch {
      void ctx.close().catch(() => {});
    }
  };

  return {
    stop,
    unlockAndResume,
    isAudioRunning: () => !disposed && ctx.state === 'running',
  };
}
