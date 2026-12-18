// Synthesized sound effects: no audio files needed.

export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('tf_muted') === '1';
    this.last = {};
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.6;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  setMuted(m) {
    this.muted = m;
    localStorage.setItem('tf_muted', m ? '1' : '0');
    if (this.master) this.master.gain.value = m ? 0 : 0.6;
  }

  // Avoid stacking dozens of identical sounds in one instant.
  gate(name, ms) {
    const now = performance.now();
    if (this.last[name] && now - this.last[name] < ms) return false;
    this.last[name] = now;
    return true;
  }

  noiseSrc(dur) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const off = Math.random() * 0.5;
    src.start(this.ctx.currentTime, off, dur + 0.1);
    return src;
  }

  env(gain, t0, peak, dur) {
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }

  play(name, vol = 1) {
    if (!this.ctx || this.muted || vol <= 0.02) return;
    const fn = this['s_' + name];
    if (fn) fn.call(this, Math.min(1, vol));
  }

  s_shoot(v) {
    if (!this.gate('shoot', 30)) return;
    const c = this.ctx, t = c.currentTime;
    const n = this.noiseSrc(0.25);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(3000, t); f.frequency.exponentialRampToValueAtTime(300, t + 0.2);
    const g = c.createGain(); this.env(g, t, 0.5 * v, 0.22);
    n.connect(f); f.connect(g); g.connect(this.master);
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
    const g2 = c.createGain(); this.env(g2, t, 0.7 * v, 0.16);
    o.connect(g2); g2.connect(this.master); o.start(t); o.stop(t + 0.2);
  }

  s_missile(v) {
    const c = this.ctx, t = c.currentTime;
    const n = this.noiseSrc(0.6);
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(2500, t + 0.5);
    const g = c.createGain(); this.env(g, t, 0.5 * v, 0.6);
    n.connect(f); f.connect(g); g.connect(this.master);
  }

  s_boom(v) {
    if (!this.gate('boom', 60)) return;
    const c = this.ctx, t = c.currentTime;
    const n = this.noiseSrc(1.4);
    const f = c.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(1800, t); f.frequency.exponentialRampToValueAtTime(80, t + 1.2);
    const g = c.createGain(); this.env(g, t, 1.0 * v, 1.3);
    n.connect(f); f.connect(g); g.connect(this.master);
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(25, t + 0.6);
    const g2 = c.createGain(); this.env(g2, t, 1.0 * v, 0.7);
    o.connect(g2); g2.connect(this.master); o.start(t); o.stop(t + 0.8);
  }

  s_hit(v) {
    if (!this.gate('hit', 40)) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'square';
    o.frequency.setValueAtTime(1100, t); o.frequency.exponentialRampToValueAtTime(250, t + 0.08);
    const g = c.createGain(); this.env(g, t, 0.25 * v, 0.1);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.12);
    const n = this.noiseSrc(0.1);
    const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 2000;
    const g2 = c.createGain(); this.env(g2, t, 0.3 * v, 0.08);
    n.connect(f); f.connect(g2); g2.connect(this.master);
  }

  s_thud(v) {
    if (!this.gate('thud', 40)) return;
    const c = this.ctx, t = c.currentTime;
    const n = this.noiseSrc(0.15);
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 600; f.Q.value = 1;
    const g = c.createGain(); this.env(g, t, 0.35 * v, 0.12);
    n.connect(f); f.connect(g); g.connect(this.master);
  }

  s_crate(v) {
    const c = this.ctx, t = c.currentTime;
    const n = this.noiseSrc(0.4);
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 350; f.Q.value = 0.8;
    const g = c.createGain(); this.env(g, t, 0.8 * v, 0.35);
    n.connect(f); f.connect(g); g.connect(this.master);
  }

  s_pickup(v) {
    const c = this.ctx, t = c.currentTime;
    [523, 784, 1046, 1568].forEach((fr, i) => {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = fr;
      const g = c.createGain(); this.env(g, t + i * 0.06, 0.25 * v, 0.18);
      o.connect(g); g.connect(this.master); o.start(t + i * 0.06); o.stop(t + i * 0.06 + 0.2);
    });
  }

  s_spawn(v) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.35);
    const g = c.createGain(); this.env(g, t, 0.25 * v, 0.4);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.45);
  }

  s_shield(v) {
    if (!this.gate('shield', 60)) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(1400, t); o.frequency.exponentialRampToValueAtTime(700, t + 0.15);
    const g = c.createGain(); this.env(g, t, 0.2 * v, 0.18);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.2);
  }

  s_fanfare(v) {
    const c = this.ctx, t = c.currentTime;
    [392, 523, 659, 784].forEach((fr, i) => {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2000;
      const g = c.createGain(); this.env(g, t + i * 0.09, 0.18 * v, i === 3 ? 0.5 : 0.15);
      o.connect(f); f.connect(g); g.connect(this.master); o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.6);
    });
  }

  s_hurt(v) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(70, t + 0.25);
    const g = c.createGain(); this.env(g, t, 0.3 * v, 0.28);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    o.connect(f); f.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.3);
  }
}
