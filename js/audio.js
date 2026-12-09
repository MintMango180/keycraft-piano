// Web Audio piano synthesizer, metronome, and acoustic microphone pitch/chord detector
import { midiToFreq, freqToMidiFloat } from './music.js';

export class PianoSynth {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.muted = false;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.65;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    return this.ctx;
  }

  playNote(midi, durationSec = 0.9, velocity = 0.7) {
    if (this.muted) return;
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const freq = midiToFreq(midi);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(velocity * 0.45, now + 0.008);
    env.gain.exponentialRampToValueAtTime(velocity * 0.22, now + 0.18);
    env.gain.exponentialRampToValueAtTime(0.0008, now + Math.max(0.35, durationSec + 0.45));

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(7000, freq * 7), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 2.1), now + 0.45);
    filter.Q.value = 0.7;

    filter.connect(env);
    env.connect(this.masterGain);

    const partials = [
      { mult: 1, type: 'triangle', gain: 0.72 },
      { mult: 2, type: 'sine', gain: 0.24 },
      { mult: 3, type: 'sine', gain: 0.08 }
    ];

    const stopAt = now + Math.max(0.45, durationSec + 0.55);
    for (const p of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(freq * p.mult, now);
      g.gain.value = p.gain;
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      osc.stop(stopAt);
    }
  }

  playChord(midis, durationSec = 1.0, velocity = 0.65) {
    const scaled = velocity / Math.sqrt(Math.max(1, midis.length));
    for (const m of midis) {
      this.playNote(m, durationSec, scaled);
    }
  }

  playClick(accent = false) {
    if (this.muted) return;
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1200 : 880, now);
    osc.frequency.exponentialRampToValueAtTime(accent ? 600 : 440, now + 0.03);
    gain.gain.setValueAtTime(accent ? 0.24 : 0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.045);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }
}

export class MicListener {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.timeBuf = null;
    this.freqBuf = null;
    this.active = false;
    this.sensitivity = 0.015;

    this.lastMidi = null;
    this.stableCount = 0;
    this.prevRms = 0;
    this.lastTriggerTime = 0;
    this.currentHeldMidi = null;
  }

  async start() {
    if (this.active) return true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone API unavailable. Open this app over HTTPS (e.g. GitHub Pages).');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.stream = stream;
    this.source = this.ctx.createMediaStreamSource(stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.analyser.smoothingTimeConstant = 0.2;
    this.source.connect(this.analyser);

    this.timeBuf = new Float32Array(this.analyser.fftSize);
    this.freqBuf = new Float32Array(this.analyser.frequencyBinCount);
    this.active = true;
    return true;
  }

  stop() {
    this.active = false;
    if (this.stream) {
      this.stream.getTracks().forEach(t => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.analyser = null;
    this.lastMidi = null;
    this.currentHeldMidi = null;
    this.stableCount = 0;
  }

  setSensitivity(level01) {
    const clamped = Math.max(0, Math.min(1, level01));
    this.sensitivity = 0.05 * Math.pow(0.08, clamped);
  }

  analyze() {
    if (!this.active || !this.analyser) {
      return { rms: 0, freq: null, midi: null, cents: 0, isNewOnset: false };
    }

    this.analyser.getFloatTimeDomainData(this.timeBuf);

    let sumSq = 0;
    for (let i = 0; i < this.timeBuf.length; i++) {
      sumSq += this.timeBuf[i] * this.timeBuf[i];
    }
    const rms = Math.sqrt(sumSq / this.timeBuf.length);
    const rmsJump = rms > this.prevRms * 1.42 && rms > this.sensitivity * 1.3;
    this.prevRms = this.prevRms * 0.65 + rms * 0.35;

    if (rms < this.sensitivity) {
      this.stableCount = 0;
      this.lastMidi = null;
      this.currentHeldMidi = null;
      return { rms, freq: null, midi: null, cents: 0, isNewOnset: false };
    }

    const freq = this._detectPitchYIN(this.timeBuf, this.ctx.sampleRate);
    if (!freq || freq < 60 || freq > 1150) {
      return { rms, freq: null, midi: null, cents: 0, isNewOnset: false };
    }

    const midiFloat = freqToMidiFloat(freq);
    const midi = Math.round(midiFloat);
    const cents = Math.round((midiFloat - midi) * 100);

    if (midi === this.lastMidi) {
      this.stableCount++;
    } else {
      this.lastMidi = midi;
      this.stableCount = 1;
    }

    let isNewOnset = false;
    const now = performance.now();
    if (this.stableCount >= 2) {
      const differentNote = midi !== this.currentHeldMidi;
      const reStrike = !differentNote && rmsJump && (now - this.lastTriggerTime > 175);
      if ((differentNote && (now - this.lastTriggerTime > 70)) || reStrike) {
        isNewOnset = true;
        this.currentHeldMidi = midi;
        this.lastTriggerTime = now;
      }
    }

    return {
      rms,
      freq,
      midi: this.stableCount >= 2 ? midi : null,
      cents,
      isNewOnset
    };
  }

  checkChordMatch(targetMidis) {
    if (!this.active || !this.analyser || !targetMidis || targetMidis.length < 2) return false;
    this.analyser.getFloatFrequencyData(this.freqBuf);

    const binHz = this.ctx.sampleRate / this.analyser.fftSize;
    const minBin = Math.max(1, Math.floor(65 / binHz));
    const maxBin = Math.min(this.freqBuf.length - 2, Math.ceil(1400 / binHz));

    let sumDb = 0;
    for (let i = minBin; i <= maxBin; i++) sumDb += this.freqBuf[i];
    const avgFloor = sumDb / (maxBin - minBin + 1);

    const thresholdDb = Math.max(-72, avgFloor + 12.5);
    for (const midi of targetMidis) {
      const f1 = midiToFreq(midi);
      const peak1 = this._peakDbAround(f1, binHz);
      const peak2 = this._peakDbAround(f1 * 2, binHz);
      if (peak1 < thresholdDb && peak2 < thresholdDb + 3) {
        return false;
      }
    }
    return true;
  }

  _peakDbAround(freq, binHz) {
    const center = Math.round(freq / binHz);
    const radius = Math.max(1, Math.round((freq * 0.025) / binHz));
    let best = -Infinity;
    const lo = Math.max(1, center - radius);
    const hi = Math.min(this.freqBuf.length - 1, center + radius);
    for (let i = lo; i <= hi; i++) {
      if (this.freqBuf[i] > best) best = this.freqBuf[i];
    }
    return best;
  }

  _detectPitchYIN(buf, sampleRate) {
    const halfLen = Math.floor(buf.length / 2);
    const minTau = Math.max(2, Math.floor(sampleRate / 1100));
    const maxTau = Math.min(halfLen - 2, Math.floor(sampleRate / 62));

    const diff = new Float32Array(maxTau + 1);
    for (let tau = 1; tau <= maxTau; tau++) {
      let sum = 0;
      for (let i = 0; i < halfLen; i += 2) {
        const d = buf[i] - buf[i + tau];
        sum += d * d;
      }
      diff[tau] = sum;
    }

    const cmndf = new Float32Array(maxTau + 1);
    cmndf[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= maxTau; tau++) {
      runningSum += diff[tau];
      cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
    }

    let tauEstimate = -1;
    for (let tau = minTau; tau < maxTau; tau++) {
      if (cmndf[tau] < 0.14) {
        while (tau + 1 < maxTau && cmndf[tau + 1] < cmndf[tau]) tau++;
        tauEstimate = tau;
        break;
      }
    }

    if (tauEstimate === -1) return null;

    const x0 = tauEstimate > 1 ? tauEstimate - 1 : tauEstimate;
    const x2 = tauEstimate + 1 < maxTau ? tauEstimate + 1 : tauEstimate;
    let betterTau = tauEstimate;
    if (x0 !== tauEstimate && x2 !== tauEstimate) {
      const denom = 2 * (2 * cmndf[tauEstimate] - cmndf[x2] - cmndf[x0]);
      if (Math.abs(denom) > 1e-9) {
        betterTau = tauEstimate + (cmndf[x2] - cmndf[x0]) / denom;
      }
    }

    return sampleRate / betterTau;
  }
}
