/** 轻量 WebAudio 合成音效，不依赖外部音频素材。 */
class SoundManager {
  constructor() {
    this.enabled = localStorage.getItem('cm_sound_v1') !== '0';
    this.ctx = null;
    this.master = null;
    this.unlocked = false;
  }

  unlock() {
    if (this.unlocked) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.55 : 0;
      this.master.connect(this.ctx.destination);
      this.unlocked = true;
    } catch {
      this.ctx = null;
    }
  }

  setEnabled(v) {
    this.enabled = !!v;
    try {
      localStorage.setItem('cm_sound_v1', this.enabled ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? 0.55 : 0, this.ctx.currentTime, 0.03);
    }
    if (this.enabled) {
      this.unlock();
      if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {});
    }
  }

  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  _tone({ freq = 440, endFreq = null, dur = 0.12, type = 'sine', gain = 0.08, delay = 0 }) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq != null) osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  _noise({ dur = 0.15, gain = 0.1, freq = 900, q = 0.8, delay = 0, type = 'bandpass' }) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t0);
  }

  play(name) {
    if (!this.enabled) return;
    switch (name) {
      case 'click':
        this._tone({ freq: 660, endFreq: 880, dur: 0.06, type: 'triangle', gain: 0.045 });
        break;
      case 'ready':
        this._tone({ freq: 523, dur: 0.09, type: 'triangle', gain: 0.07 });
        this._tone({ freq: 784, dur: 0.14, type: 'triangle', gain: 0.07, delay: 0.08 });
        break;
      case 'countdown':
        this._tone({ freq: 420, dur: 0.1, type: 'square', gain: 0.045 });
        break;
      case 'go':
        this._tone({ freq: 523, dur: 0.12, type: 'triangle', gain: 0.08 });
        this._tone({ freq: 659, dur: 0.14, type: 'triangle', gain: 0.08, delay: 0.1 });
        this._tone({ freq: 784, dur: 0.26, type: 'triangle', gain: 0.09, delay: 0.2 });
        break;
      case 'throw':
        this._noise({ dur: 0.18, gain: 0.08, freq: 1400, q: 0.6 });
        break;
      case 'hit':
        this._tone({ freq: 140, endFreq: 62, dur: 0.16, type: 'sine', gain: 0.17 });
        this._noise({ dur: 0.09, gain: 0.13, freq: 420, q: 0.8 });
        break;
      case 'pickup':
        this._tone({ freq: 740, endFreq: 1180, dur: 0.09, type: 'triangle', gain: 0.06 });
        break;
      case 'dice':
        this._noise({ dur: 0.06, gain: 0.09, freq: 1800, q: 1.2 });
        this._noise({ dur: 0.06, gain: 0.07, freq: 1200, q: 1.2, delay: 0.07 });
        this._noise({ dur: 0.08, gain: 0.06, freq: 900, q: 1.2, delay: 0.14 });
        break;
      case 'jump':
        this._tone({ freq: 330, endFreq: 660, dur: 0.11, type: 'sine', gain: 0.05 });
        break;
      case 'coin':
        this._tone({ freq: 880, dur: 0.08, type: 'triangle', gain: 0.07 });
        this._tone({ freq: 1320, dur: 0.16, type: 'triangle', gain: 0.07, delay: 0.07 });
        break;
      case 'expense':
        this._tone({ freq: 440, endFreq: 220, dur: 0.16, type: 'triangle', gain: 0.06 });
        break;
      case 'alarm':
        this._tone({ freq: 680, endFreq: 300, dur: 0.4, type: 'sawtooth', gain: 0.05 });
        this._tone({ freq: 680, endFreq: 300, dur: 0.4, type: 'sawtooth', gain: 0.05, delay: 0.43 });
        break;
      case 'bell':
        this._tone({ freq: 880, dur: 0.9, type: 'sine', gain: 0.09 });
        this._tone({ freq: 1760, dur: 0.6, type: 'sine', gain: 0.04, delay: 0.02 });
        this._tone({ freq: 1320, dur: 0.8, type: 'sine', gain: 0.04, delay: 0.08 });
        break;
      case 'boom':
        this._tone({ freq: 100, endFreq: 36, dur: 0.55, type: 'sine', gain: 0.2 });
        this._noise({ dur: 0.5, gain: 0.14, freq: 240, q: 0.6 });
        break;
      case 'card':
        this._tone({ freq: 620, endFreq: 1040, dur: 0.13, type: 'triangle', gain: 0.06 });
        break;
      case 'leak':
        this._tone({ freq: 392, dur: 0.18, type: 'sine', gain: 0.07 });
        this._tone({ freq: 587, dur: 0.18, type: 'sine', gain: 0.06, delay: 0.16 });
        this._noise({ dur: 0.25, gain: 0.03, freq: 2600, q: 0.7, delay: 0.1 });
        break;
      case 'chat':
        this._tone({ freq: 880, dur: 0.05, type: 'triangle', gain: 0.035 });
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((f, i) => this._tone({ freq: f, dur: 0.3, type: 'triangle', gain: 0.08, delay: i * 0.13 }));
        break;
      case 'error':
        this._tone({ freq: 240, endFreq: 170, dur: 0.16, type: 'square', gain: 0.045 });
        break;
      default:
        break;
    }
  }
}

export const sound = new SoundManager();