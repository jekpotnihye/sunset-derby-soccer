// Sunset Derby — sound effects, all synthesized with WebAudio.
// No audio files, no network: every sound is built from oscillators
// and a short generated noise buffer when the player first interacts.
export class SoundBank {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.master = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
      return true;
    } catch {
      return false;
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  tone(freq, dur, type, vol, slideTo) {
    if (this.muted || !this.ensure()) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    gain.gain.setValueAtTime(vol || 0.2, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  noise(dur, vol, filterFreq) {
    if (this.muted || !this.ensure()) return;
    const t = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq || 900;
    filter.Q.value = 0.7;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol || 0.25, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(t);
  }

  click() { this.tone(660, 0.07, 'triangle', 0.15); }
  kick(power) {
    this.noise(0.09, 0.18 + 0.25 * power, 320);
    this.tone(120, 0.1, 'sine', 0.3, 55);
  }
  tackle() { this.noise(0.08, 0.2, 500); this.tone(180, 0.08, 'square', 0.08, 90); }
  bounce() { this.tone(210, 0.06, 'sine', 0.12, 120); }
  post() { this.tone(520, 0.28, 'triangle', 0.22, 480); this.noise(0.12, 0.12, 1400); }
  whistle(long) {
    const d = long ? 0.55 : 0.22;
    this.tone(2350, d, 'square', 0.07);
    this.tone(2480, d, 'square', 0.05);
  }
  goal() {
    this.whistle(false);
    this.noise(1.1, 0.3, 1100);
    const notes = [523, 659, 784, 1047];
    notes.forEach((f, i) => {
      setTimeout(() => this.tone(f, 0.32, 'triangle', 0.22), i * 110);
    });
  }
  fullTime() {
    this.whistle(true);
    setTimeout(() => this.whistle(true), 650);
  }
}
