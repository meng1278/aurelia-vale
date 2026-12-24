// Procedural WebAudio: a slow pentatonic pad that follows the time of day,
// plus small synthesized effects. No audio files, no network.
export class SoundBank {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.padTimer = 0;
    this.chordIdx = 0;
  }

  /** Must be called from a user gesture. Safe to call repeatedly. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  tone(freq, dur, { type = 'sine', gain = 0.12, slide = 0, delay = 0 } = {}) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }

  noise(dur, { gain = 0.08, freq = 900, delay = 0 } = {}) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const filter = this.ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = freq;
    const g = this.ctx.createGain(); g.gain.value = gain;
    src.connect(filter).connect(g).connect(this.master);
    src.start(t0);
  }

  pickup() { this.tone(880, 0.16, { gain: 0.1 }); this.tone(1318, 0.24, { gain: 0.09, delay: 0.07 }); }
  coin() { this.tone(1568, 0.1, { type: 'triangle', gain: 0.08 }); this.tone(2093, 0.18, { type: 'triangle', gain: 0.07, delay: 0.05 }); }
  shard() { [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.55, { gain: 0.11, delay: i * 0.09 })); }
  swing() { this.noise(0.16, { gain: 0.07, freq: 1600 }); }
  hit() { this.tone(180, 0.14, { type: 'square', gain: 0.06, slide: -90 }); this.noise(0.1, { gain: 0.06, freq: 500 }); }
  hurt() { this.tone(320, 0.22, { type: 'sawtooth', gain: 0.05, slide: -160 }); }
  talk() { this.tone(660, 0.09, { type: 'triangle', gain: 0.06 }); }
  mount() { this.tone(392, 0.14, { type: 'triangle', gain: 0.09 }); this.tone(587, 0.2, { type: 'triangle', gain: 0.09, delay: 0.1 }); }
  gallop() { this.noise(0.07, { gain: 0.045, freq: 260 }); }
  splash() { this.noise(0.28, { gain: 0.06, freq: 700 }); }
  ignite() { this.noise(0.4, { gain: 0.09, freq: 420 }); this.tone(196, 0.5, { gain: 0.07, slide: 60 }); }
  fanfare() { [392, 523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.8, { type: 'triangle', gain: 0.12, delay: i * 0.14 })); }
  uiClick() { this.tone(740, 0.07, { type: 'triangle', gain: 0.06 }); }

  /** Ambient pad + occasional birdsong by day, crickets by night. Called each frame. */
  ambience(dt, dayT, raining) {
    if (!this.ctx || this.muted) return;
    this.padTimer -= dt;
    if (this.padTimer <= 0) {
      this.padTimer = 4.2;
      // C major pentatonic wanderings; lower and slower at night.
      const night = dayT < 0.24 || dayT > 0.8;
      const roots = night ? [130.8, 110, 98, 146.8] : [261.6, 220, 196, 293.7];
      const root = roots[this.chordIdx++ % roots.length];
      for (const mult of [1, 1.5, 2]) {
        this.tone(root * mult, 4.6, { type: 'sine', gain: mult === 1 ? 0.045 : 0.022 });
      }
      if (!night && !raining && Math.random() < 0.75) {
        const base = 2200 + Math.random() * 900;
        this.tone(base, 0.09, { gain: 0.018, slide: 500 });
        this.tone(base * 1.18, 0.12, { gain: 0.015, slide: -350, delay: 0.14 });
      }
      if (night) for (let i = 0; i < 3; i++) this.tone(4200, 0.05, { gain: 0.008, delay: i * 0.11 });
      if (raining) this.noise(3.8, { gain: 0.02, freq: 1100 });
    }
  }
}
