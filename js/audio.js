// Web Audio piano synthesizer, metronome, and acoustic microphone pitch/chord detector
// Tuned for acoustic piano & iPad/Android tablet browsers (Safari / Chrome)
import { midiToFreq, freqToMidiFloat } from './music.js';

export class PianoSynth {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.muted = false;
    this.lastOutputTime = 0;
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
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playNote(midi, durationSec = 0.9, velocity = 0.7) {
    if (this.muted) return;
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    this.lastOutputTime = performance.now();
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
    this.lastOutputTime = performance.now();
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
    this.ownsContext = false;
    this.stream = null;
    this.source = null;
    this.hpFilter = null;
    this.lpFilter = null;
    this.timeAnalyser = null;
    this.freqAnalyser = null;
    this.silentGain = null;

    this.timeBuf = null;
    this.byteTimeBuf = null;
    this.freqBuf = null;
    this.prevFreqBuf = null;
    this.deltaFreqBuf = null;
    this.recentDeltaBuf = null;
    this.yinWindowBuf = null;
    this.yinDiffBuf = null;
    this.yinCmndfBuf = null;

    this.active = false;
    this.sensitivityLevel = 0.68;
    this.baseThreshold = 0.0055;
    this.calibratedFloor = 0;
    this.ambientFloor = 0;

    // Room calibration state
    this.calibrating = false;
    this.calibrationSamples = [];
    this.calibrationEndTime = 0;
    this.onCalibrationDone = null;

    // Pitch & onset tracking state
    this.lastMidi = null;
    this.stableCount = 0;
    this.prevRms = 0;
    this.lastTriggerTime = 0;
    this.lastAttackTime = 0;
    this.currentHeldMidi = null;
    this.suppressUntil = 0;
    this.hasPrevSpectrum = false;
  }

  get sensitivity() {
    return this.getEffectiveThreshold();
  }

  getEffectiveThreshold() {
    const floorGate = this.calibratedFloor * 1.8;
    return Math.max(this.baseThreshold, Math.min(0.06, floorGate));
  }

  setSensitivity(level01, clearCalibration = false) {
    const clamped = Math.max(0, Math.min(1, level01));
    this.sensitivityLevel = clamped;
    // level 0 => 0.045 (strict), level 0.68 => ~0.0055, level 1 => 0.0020 (very sensitive)
    this.baseThreshold = 0.045 * Math.pow(0.0445, clamped);
    if (clearCalibration) {
      this.calibratedFloor = 0;
    }
  }

  suppressFor(ms) {
    this.suppressUntil = Math.max(this.suppressUntil, performance.now() + ms);
  }

  consumeAttack() {
    this.lastAttackTime = 0;
    if (this.recentDeltaBuf) {
      this.recentDeltaBuf.fill(0);
    }
  }

  startCalibration(durationMs = 850, onDone = null) {
    if (!this.active) return;
    this.calibrating = true;
    this.calibrationSamples = [];
    this.calibrationEndTime = performance.now() + durationMs;
    this.onCalibrationDone = onDone;
  }

  async start(sharedCtx = null) {
    if (this.active) return true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone API unavailable. Open this app over HTTPS (e.g. GitHub Pages).');
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });
    } catch {
      // Fallback for older/stricter Safari constraint handling
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }

    if (sharedCtx) {
      this.ctx = sharedCtx;
      this.ownsContext = false;
    } else {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.ownsContext = true;
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this.stream = stream;
    this.source = this.ctx.createMediaStreamSource(stream);

    // Band-limit to acoustic piano range: strip room rumble (<55 Hz) and sharp hiss (>4200 Hz)
    this.hpFilter = this.ctx.createBiquadFilter();
    this.hpFilter.type = 'highpass';
    this.hpFilter.frequency.value = 55;
    this.hpFilter.Q.value = 0.707;

    this.lpFilter = this.ctx.createBiquadFilter();
    this.lpFilter.type = 'lowpass';
    this.lpFilter.frequency.value = 4200;
    this.lpFilter.Q.value = 0.707;

    // Fast time-domain analyser for low-latency YIN pitch detection
    this.timeAnalyser = this.ctx.createAnalyser();
    this.timeAnalyser.fftSize = 4096;
    this.timeAnalyser.smoothingTimeConstant = 0.0;

    // High-resolution frequency analyser (~5.86 Hz/bin at 48 kHz) for bass & chord separation
    this.freqAnalyser = this.ctx.createAnalyser();
    this.freqAnalyser.fftSize = 8192;
    this.freqAnalyser.smoothingTimeConstant = 0.22;

    // Zero-gain sink keeps WebKit/Safari actively pulling MediaStream frames without feedback
    this.silentGain = this.ctx.createGain();
    this.silentGain.gain.value = 0;

    this.source.connect(this.hpFilter);
    this.hpFilter.connect(this.lpFilter);
    this.lpFilter.connect(this.timeAnalyser);
    this.lpFilter.connect(this.freqAnalyser);
    this.lpFilter.connect(this.silentGain);
    this.silentGain.connect(this.ctx.destination);

    this.timeBuf = new Float32Array(this.timeAnalyser.fftSize);
    this.byteTimeBuf = new Uint8Array(this.timeAnalyser.fftSize);
    const freqLen = this.freqAnalyser.frequencyBinCount;
    this.freqBuf = new Float32Array(freqLen);
    this.prevFreqBuf = new Float32Array(freqLen);
    this.deltaFreqBuf = new Float32Array(freqLen);
    this.recentDeltaBuf = new Float32Array(freqLen);

    this.yinWindowBuf = new Float32Array(2560);
    this.yinDiffBuf = new Float32Array(1100);
    this.yinCmndfBuf = new Float32Array(1100);

    this.hasPrevSpectrum = false;
    this.ambientFloor = 0;
    this.lastMidi = null;
    this.stableCount = 0;
    this.prevRms = 0;
    this.lastTriggerTime = 0;
    this.lastAttackTime = 0;
    this.currentHeldMidi = null;
    this.active = true;
    return true;
  }

  stop() {
    this.active = false;
    this.calibrating = false;
    try { this.source?.disconnect(); } catch {}
    try { this.hpFilter?.disconnect(); } catch {}
    try { this.lpFilter?.disconnect(); } catch {}
    try { this.timeAnalyser?.disconnect(); } catch {}
    try { this.freqAnalyser?.disconnect(); } catch {}
    try { this.silentGain?.disconnect(); } catch {}
    this.source = null;
    this.hpFilter = null;
    this.lpFilter = null;
    this.timeAnalyser = null;
    this.freqAnalyser = null;
    this.silentGain = null;

    if (this.stream) {
      this.stream.getTracks().forEach(t => t.stop());
      this.stream = null;
    }
    if (this.ctx && this.ownsContext) {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.ownsContext = false;
    this.lastMidi = null;
    this.currentHeldMidi = null;
    this.stableCount = 0;
  }

  _readTimeDomain() {
    if (typeof this.timeAnalyser.getFloatTimeDomainData === 'function') {
      this.timeAnalyser.getFloatTimeDomainData(this.timeBuf);
    } else {
      this.timeAnalyser.getByteTimeDomainData(this.byteTimeBuf);
      for (let i = 0; i < this.byteTimeBuf.length; i++) {
        this.timeBuf[i] = (this.byteTimeBuf[i] - 128) / 128;
      }
    }
  }

  analyze() {
    if (!this.active || !this.timeAnalyser || !this.freqAnalyser || !this.ctx) {
      return { rms: 0, threshold: this.baseThreshold, freq: null, midi: null, cents: 0, confidence: 0, stableCount: 0, isNewOnset: false, attackDetected: false };
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    const now = performance.now();
    this._readTimeDomain();
    this.freqAnalyser.getFloatFrequencyData(this.freqBuf);

    // Compute RMS over the NEWEST 2048 samples (~42 ms at 48 kHz) for crisp response
    const rmsLen = 2048;
    const rmsStart = this.timeBuf.length - rmsLen;
    let sumSq = 0;
    for (let i = rmsStart; i < this.timeBuf.length; i++) {
      const v = this.timeBuf[i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / rmsLen);

    // Update spectral delta & rolling recent attack buffer across piano bins
    const binHz = this.ctx.sampleRate / this.freqAnalyser.fftSize;
    const fluxLo = Math.max(1, Math.floor(60 / binHz));
    const fluxHi = Math.min(this.freqBuf.length - 1, Math.ceil(2600 / binHz));

    let posFluxSum = 0;
    let fluxActiveBins = 0;
    if (this.hasPrevSpectrum) {
      for (let i = 0; i < this.freqBuf.length; i++) {
        const cur = Number.isFinite(this.freqBuf[i]) ? this.freqBuf[i] : -120;
        const prev = Number.isFinite(this.prevFreqBuf[i]) ? this.prevFreqBuf[i] : -120;
        const d = cur - prev;
        this.deltaFreqBuf[i] = d;
        this.recentDeltaBuf[i] = Math.max(this.recentDeltaBuf[i] * 0.84, d > 0 ? d : 0);
        if (i >= fluxLo && i <= fluxHi && cur > -74 && d > 1.5) {
          posFluxSum += d;
          fluxActiveBins++;
        }
      }
    } else {
      this.deltaFreqBuf.fill(0);
      this.recentDeltaBuf.fill(0);
      this.hasPrevSpectrum = true;
    }
    this.prevFreqBuf.set(this.freqBuf);

    // Handle room noise calibration if active
    if (this.calibrating) {
      this.calibrationSamples.push(rms);
      if (now >= this.calibrationEndTime) {
        this.calibrating = false;
        const sorted = this.calibrationSamples.slice().sort((a, b) => a - b);
        const p90 = sorted[Math.floor(sorted.length * 0.9)] || 0;
        this.calibratedFloor = p90;
        this.ambientFloor = p90;
        if (typeof this.onCalibrationDone === 'function') {
          this.onCalibrationDone(p90, this.getEffectiveThreshold());
        }
      }
      return { rms, threshold: this.getEffectiveThreshold(), freq: null, midi: null, cents: 0, confidence: 0, stableCount: 0, isNewOnset: false, attackDetected: false };
    }

    const threshold = this.getEffectiveThreshold();

    // Gently adapt ambient floor only during quiet periods
    if (rms < threshold * 0.95) {
      this.ambientFloor = this.ambientFloor === 0 ? rms : (this.ambientFloor * 0.985 + rms * 0.015);
    }

    // Detect acoustic piano hammer attack via RMS jump OR positive spectral flux
    const rmsJump = rms > this.prevRms * 1.26 && rms > threshold * 1.1;
    const fluxAvg = fluxActiveBins > 0 ? posFluxSum / Math.max(12, fluxActiveBins) : 0;
    const fluxJump = fluxActiveBins >= 5 && fluxAvg > 2.8 && rms > threshold;
    const attackDetected = rmsJump || fluxJump;

    this.prevRms = this.prevRms * 0.68 + rms * 0.32;

    if (now < this.suppressUntil) {
      return { rms, threshold, freq: null, midi: null, cents: 0, confidence: 0, stableCount: 0, isNewOnset: false, attackDetected: false };
    }

    if (attackDetected) {
      this.lastAttackTime = now;
    }

    if (rms < threshold) {
      this.stableCount = 0;
      this.lastMidi = null;
      this.currentHeldMidi = null;
      return { rms, threshold, freq: null, midi: null, cents: 0, confidence: 0, stableCount: 0, isNewOnset: false, attackDetected: false };
    }

    const yin = this._detectPitchYIN(this.timeBuf, this.ctx.sampleRate);
    if (!yin || yin.freq < 55 || yin.freq > 2100) {
      return { rms, threshold, freq: null, midi: null, cents: 0, confidence: 0, stableCount: 0, isNewOnset: false, attackDetected };
    }

    const correctedFreq = this._verifyOctaveFFT(yin.freq, binHz);
    const midiFloat = freqToMidiFloat(correctedFreq);
    const midi = Math.round(midiFloat);
    const cents = Math.round((midiFloat - midi) * 100);

    if (midi === this.lastMidi) {
      this.stableCount++;
    } else {
      this.lastMidi = midi;
      this.stableCount = 1;
    }

    let isNewOnset = false;
    const recentAttack = (now - this.lastAttackTime) < 250;
    if (this.stableCount >= 2) {
      const differentNote = midi !== this.currentHeldMidi;
      const reStrike = !differentNote && recentAttack && (now - this.lastTriggerTime > 140);
      if ((differentNote && (now - this.lastTriggerTime > 60)) || reStrike) {
        isNewOnset = true;
        this.currentHeldMidi = midi;
        this.lastTriggerTime = now;
        this.lastAttackTime = 0; // consume attack
      }
    }

    return {
      rms,
      threshold,
      freq: correctedFreq,
      midi: this.stableCount >= 2 ? midi : null,
      cents,
      confidence: yin.confidence,
      stableCount: this.stableCount,
      isNewOnset,
      attackDetected: recentAttack
    };
  }

  /**
   * Hybrid spectral verification for single target notes (great during piano sustain/legato)
   * and multi-note chords/two-hand harmony.
   */
  checkTargetMatch(targetMidis, { requireFreshAttack = true } = {}) {
    if (!this.active || !this.freqAnalyser || !this.ctx || !targetMidis || targetMidis.length === 0) {
      return false;
    }
    if (performance.now() < this.suppressUntil) return false;

    const binHz = this.ctx.sampleRate / this.freqAnalyser.fftSize;
    const now = performance.now();
    const hasGlobalAttack = (now - this.lastAttackTime) < 300;

    if (targetMidis.length === 1) {
      const midi = targetMidis[0];
      const ev = this._noteSpectralEvidence(midi, binHz);
      const isBass = midi < 55;
      const strongPresence = isBass
        ? (ev.snr1 >= 6.5 && ev.snr2 >= 9.5 && ev.snr3 >= 6.5)
        : (ev.snr1 >= 10.5 && (ev.snr2 >= 6.5 || ev.snr1 >= 16));
      const freshRise = ev.rise1 >= 6.0 || ev.rise2 >= 6.5 || (hasGlobalAttack && (ev.rise1 >= 3.5 || ev.rise2 >= 4.0));

      if (!strongPresence) return false;
      if (requireFreshAttack && !freshRise) return false;

      // Guard against octave-below false positive: if f/2 is strongly present with odd harmonics, reject f
      if (midi >= 48) {
        const subEv = this._noteSpectralEvidence(midi - 12, binHz);
        if (subEv.snr1 >= 10 && subEv.snr3 >= 9 && subEv.rise1 > ev.rise1 + 3) {
          return false;
        }
      }
      return true;
    }

    // Multi-note chord or two-hand harmony
    let anyFreshRise = false;
    const sorted = targetMidis.slice().sort((a, b) => a - b);
    for (const midi of sorted) {
      const ev = this._noteSpectralEvidence(midi, binHz);
      const isBass = midi < 55;
      const hasOctaveBelow = sorted.includes(midi - 12);

      let present;
      if (hasOctaveBelow) {
        // When both C3 and C4 are in the chord, C3 naturally creates energy at C4 (2nd harmonic).
        // Require a clear C4 peak and either strong C4 fundamental or fresh attack.
        present = ev.snr1 >= 10 && ev.peak1 > -68;
      } else if (isBass) {
        present = (ev.snr1 >= 6 && ev.snr2 >= 8.5) || (ev.snr1 >= 10);
      } else {
        present = (ev.snr1 >= 9.5 && ev.peak1 > -70) || (ev.snr1 >= 7 && ev.snr2 >= 10 && ev.peak1 > -72);
      }

      if (!present) return false;
      if (ev.rise1 >= 4.5 || ev.rise2 >= 5.0) anyFreshRise = true;
    }

    if (requireFreshAttack && !anyFreshRise && !hasGlobalAttack) return false;
    return true;
  }

  checkChordMatch(targetMidis) {
    return this.checkTargetMatch(targetMidis, { requireFreshAttack: true });
  }

  /**
   * Returns true if targetMidi currently has clear spectral presence (used to avoid
   * false "wrong note" flashes when the right note is actually ringing alongside sustain).
   */
  isNotePresentSpectrally(midi) {
    if (!this.active || !this.freqAnalyser || !this.ctx) return false;
    const binHz = this.ctx.sampleRate / this.freqAnalyser.fftSize;
    const ev = this._noteSpectralEvidence(midi, binHz);
    return ev.snr1 >= 9.5 || (midi < 55 && ev.snr1 >= 5.5 && ev.snr2 >= 9);
  }

  _noteSpectralEvidence(midi, binHz) {
    const f1 = midiToFreq(midi);
    const peak1 = this._peakAroundBuf(this.freqBuf, f1, binHz);
    const snr1 = peak1 - this._localFloorDb(f1, binHz);
    const snr2 = this._localSnrDb(f1 * 2, binHz);
    const snr3 = this._localSnrDb(f1 * 3, binHz);
    const rise1 = this._peakAroundBuf(this.recentDeltaBuf, f1, binHz);
    const rise2 = this._peakAroundBuf(this.recentDeltaBuf, f1 * 2, binHz);
    return { peak1, snr1, snr2, snr3, rise1, rise2 };
  }

  _localFloorDb(freq, binHz) {
    const center = Math.round(freq / binHz);
    const outer = Math.max(8, Math.round((freq * 0.14) / binHz));
    const inner = Math.max(2, Math.round((freq * 0.03) / binHz));
    const lo = Math.max(1, center - outer);
    const hi = Math.min(this.freqBuf.length - 1, center + outer);
    let sum = 0;
    let count = 0;
    for (let i = lo; i <= hi; i++) {
      if (Math.abs(i - center) <= inner) continue;
      const v = this.freqBuf[i];
      if (Number.isFinite(v)) {
        sum += v;
        count++;
      }
    }
    return count > 0 ? sum / count : -90;
  }

  _localSnrDb(freq, binHz) {
    if (freq > (this.ctx.sampleRate * 0.45)) return -20;
    return this._peakAroundBuf(this.freqBuf, freq, binHz) - this._localFloorDb(freq, binHz);
  }

  _peakAroundBuf(buf, freq, binHz) {
    const center = Math.round(freq / binHz);
    // ±2.2% (~±38 cents) tolerance for slightly detuned acoustic pianos
    const radius = Math.max(1, Math.round((freq * 0.022) / binHz));
    let best = -Infinity;
    const lo = Math.max(1, center - radius);
    const hi = Math.min(buf.length - 1, center + radius);
    for (let i = lo; i <= hi; i++) {
      if (buf[i] > best) best = buf[i];
    }
    return best;
  }

  _verifyOctaveFFT(freq, binHz) {
    // 1. Check octave-up error (very common on iPad MEMS mics for bass notes like C3 -> C4)
    const half = freq * 0.5;
    if (half >= 55) {
      const snrHalf = this._localSnrDb(half, binHz);
      const snr3 = this._localSnrDb(half * 3, binHz); // 3rd harmonic of half (does NOT exist for freq!)
      const snr5 = this._localSnrDb(half * 5, binHz); // 5th harmonic of half
      const peakHalf = this._peakAroundBuf(this.freqBuf, half, binHz);
      const peakFreq = this._peakAroundBuf(this.freqBuf, freq, binHz);
      if (snrHalf >= 7.5 && (snr3 >= 8.0 || snr5 >= 7.5) && peakHalf > peakFreq - 18) {
        return half;
      }
    }

    // 2. Check octave-down error (rare, e.g. sub-harmonic room resonance)
    const dbl = freq * 2;
    if (dbl <= 2100) {
      const snrFund = this._localSnrDb(freq, binHz);
      const snrOdd3 = this._localSnrDb(freq * 3, binHz);
      const snrDbl = this._localSnrDb(dbl, binHz);
      if (snrFund < 4.5 && snrOdd3 < 4.5 && snrDbl >= 12) {
        return dbl;
      }
    }

    return freq;
  }

  _detectPitchYIN(buf, sampleRate) {
    const minTau = Math.max(4, Math.floor(sampleRate / 2100));
    const maxTau = Math.min(1024, Math.floor(sampleRate / 55));
    const winLen = 1200;
    const needed = winLen + maxTau;
    if (buf.length < needed) return null;

    // Slice the MOST RECENT samples and remove DC offset
    const start = buf.length - needed;
    let mean = 0;
    for (let i = 0; i < needed; i++) {
      mean += buf[start + i];
    }
    mean /= needed;

    const wbuf = this.yinWindowBuf;
    for (let i = 0; i < needed; i++) {
      wbuf[i] = buf[start + i] - mean;
    }

    const diff = this.yinDiffBuf;
    diff[0] = 0;
    for (let tau = 1; tau <= maxTau; tau++) {
      let sum = 0;
      for (let i = 0; i < winLen; i++) {
        const d = wbuf[i] - wbuf[i + tau];
        sum += d * d;
      }
      diff[tau] = sum;
    }

    const cmndf = this.yinCmndfBuf;
    cmndf[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= maxTau; tau++) {
      runningSum += diff[tau];
      cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
    }

    // Acoustic pianos have inharmonicity + reverb, so 0.22 threshold catches real strings reliably
    let tauEstimate = -1;
    for (let tau = minTau; tau < maxTau; tau++) {
      if (cmndf[tau] < 0.22) {
        while (tau + 1 < maxTau && cmndf[tau + 1] < cmndf[tau]) tau++;
        tauEstimate = tau;
        break;
      }
    }

    // Fallback to global minimum if moderately periodic (< 0.29)
    if (tauEstimate === -1) {
      let bestVal = 0.29;
      for (let tau = minTau; tau < maxTau; tau++) {
        if (cmndf[tau] < bestVal) {
          bestVal = cmndf[tau];
          tauEstimate = tau;
        }
      }
    }

    if (tauEstimate === -1) return null;

    // Parabolic interpolation for sub-sample precision
    const x0 = tauEstimate > 1 ? tauEstimate - 1 : tauEstimate;
    const x2 = tauEstimate + 1 < maxTau ? tauEstimate + 1 : tauEstimate;
    let betterTau = tauEstimate;
    if (x0 !== tauEstimate && x2 !== tauEstimate) {
      const denom = 2 * (2 * cmndf[tauEstimate] - cmndf[x2] - cmndf[x0]);
      if (Math.abs(denom) > 1e-9) {
        betterTau = tauEstimate + (cmndf[x2] - cmndf[x0]) / denom;
      }
    }

    const freq = sampleRate / betterTau;
    const confidence = Math.max(0, Math.min(1, 1 - cmndf[tauEstimate]));
    return { freq, confidence };
  }
}
