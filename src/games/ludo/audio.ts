class LudoSoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureCtx(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return null;
      this.ctx = new AudioCtor();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType = 'triangle',
    gainVal = 0.08,
    delaySec = 0,
    endFreq?: number
  ) {
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);
    }

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainVal, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);
  }

  diceRoll() {
    this.playTone(260, 0.05, 'triangle', 0.05, 0, 180);
    this.playTone(340, 0.05, 'triangle', 0.05, 0.055, 220);
    this.playTone(420, 0.06, 'sine', 0.06, 0.11, 300);
  }

  rolledSix() {
    this.playTone(523.25, 0.09, 'triangle', 0.09, 0);
    this.playTone(659.25, 0.11, 'triangle', 0.09, 0.07);
    this.playTone(783.99, 0.15, 'sine', 0.1, 0.14);
  }

  hop(stepNum = 0) {
    const base = 360 + Math.min(stepNum, 6) * 28;
    this.playTone(base, 0.045, 'sine', 0.055, 0, base * 1.18);
  }

  capture() {
    this.playTone(480, 0.09, 'sawtooth', 0.07, 0, 150);
    this.playTone(720, 0.14, 'triangle', 0.09, 0.08, 880);
  }

  homeGoal() {
    this.playTone(523.25, 0.1, 'triangle', 0.08, 0);
    this.playTone(659.25, 0.1, 'triangle', 0.08, 0.08);
    this.playTone(783.99, 0.12, 'triangle', 0.09, 0.16);
    this.playTone(1046.5, 0.22, 'sine', 0.1, 0.24);
  }

  victory() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((n, idx) => {
      this.playTone(n, idx === notes.length - 1 ? 0.38 : 0.13, 'triangle', 0.09, idx * 0.09);
    });
  }
}

export const ludoAudio = new LudoSoundEngine();
