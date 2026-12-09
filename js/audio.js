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

  playClick(accent = false, soundType = 'woodblock') {
    if (this.muted || soundType === 'silent') return;
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    this.lastOutputTime = performance.now();

    if (soundType === 'woodblock') {
      // Warm resonant woodblock knock — pleasant alongside acoustic piano
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      const f = accent ? 1120 : 790;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.88, now + 0.045);
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(f * 2.18, now);
      filter.type = 'bandpass';
      filter.frequency.value = f * 1.15;
      filter.Q.value = 3.2;

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(accent ? 0.42 : 0.26, now + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);

      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc2.start(now);
      osc.stop(now + 0.06);
      osc2.stop(now + 0.06);
      return;
    }

    if (soundType === 'classic') {
      // Crisp mechanical metronome tick-tock
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(accent ? 2200 : 1550, now);
      osc.frequency.exponentialRampToValueAtTime(accent ? 900 : 620, now + 0.014);

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = accent ? 2400 : 1650;
      filter.Q.value = 2.0;

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(accent ? 0.34 : 0.22, now + 0.0015);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.022);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.028);
      return;
    }

    if (soundType === 'rim') {
      // Soft dry percussive rim click (filtered noise burst + subtle body)
      const bufLen = Math.floor(ctx.sampleRate * 0.03);
      const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufLen; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufLen * 0.22));
      }
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = accent ? 1900 : 1250;
      bp.Q.value = 2.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(accent ? 0.45 : 0.28, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
      noise.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      noise.start(now);

      const body = ctx.createOscillator();
      const bg = ctx.createGain();
      body.type = 'sine';
      body.frequency.setValueAtTime(accent ? 420 : 310, now);
      body.frequency.exponentialRampToValueAtTime(160, now + 0.025);
      bg.gain.setValueAtTime(accent ? 0.2 : 0.12, now);
      bg.gain.exponentialRampToValueAtTime(0.0008, now + 0.028);
      body.connect(bg);
      bg.connect(this.masterGain);
      body.start(now);
      body.stop(now + 0.032);
      return;
    }

    // Default 'beep': clean electronic sine blip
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
    this.lastRms = 0;
    this.prevRms = 0;
    this.lastTriggerTime = 0;
    this.lastAttackTime = 0;
    this.lastStrongAttackTime = 0;
    this.peakRmsSinceTrigger = 0;
    this.minRmsSinceTrigger = Infinity;
    this.sawValleySinceTrigger = false;
    this.triggeredMidis = [];
    this.triggeredPeakDb = -100;
    this.sawNoteDip = false;
    this.lastFastJumpRatio = 1.0;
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
    this.lastStrongAttackTime = 0;
    if (this.recentDeltaBuf) {
      this.recentDeltaBuf.fill(0);
    }
  }

  /**
   * Called whenever a song note/chord is registered as a hit so YIN & spectral match
   * stay synchronized and a single piano strike can never double-trigger a repeated note.
   */
  notifyNoteTriggered(midis = []) {
    const now = performance.now();
    this.lastTriggerTime = now;
    this.lastAttackTime = 0;
    this.lastStrongAttackTime = 0;
    this.triggeredMidis = midis.slice();
    if (midis.length === 1) {
      this.currentHeldMidi = midis[0];
    }
    this.peakRmsSinceTrigger = Math.max(this.lastRms, this.prevRms);
    this.minRmsSinceTrigger = this.lastRms;
    this.sawValleySinceTrigger = false;
    this.sawNoteDip = false;
    const m = this.measureNotes(midis);
    this.triggeredPeakDb = m ? m.avgDb : -100;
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
    this.lpFilter.frequency.value = 5500;
    this.lpFilter.Q.value = 0.707;

    // Fast time-domain analyser for low-latency YIN pitch detection & dual-window onset
    this.timeAnalyser = this.ctx.createAnalyser();
    this.timeAnalyser.fftSize = 4096;
    this.timeAnalyser.smoothingTimeConstant = 0.0;

    // High-resolution raw frequency analyser (~5.86 Hz/bin at 48 kHz, zero smoothing lag)
    this.freqAnalyser = this.ctx.createAnalyser();
    this.freqAnalyser.fftSize = 8192;
    this.freqAnalyser.smoothingTimeConstant = 0.0;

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

    // Dual-window RMS: fast 512-sample (~10.6ms) attack window vs preceding 1024-sample (~21.3ms) window
    const len = this.timeBuf.length;
    const fastLen = 512;
    const prevWinLen = 1024;
    let fastSq = 0;
    for (let i = len - fastLen; i < len; i++) {
      const v = this.timeBuf[i];
      fastSq += v * v;
    }
    let beforeSq = 0;
    for (let i = len - fastLen - prevWinLen; i < len - fastLen; i++) {
      const v = this.timeBuf[i];
      beforeSq += v * v;
    }
    const rmsFast = Math.sqrt(fastSq / fastLen);
    const rmsBefore = Math.sqrt(beforeSq / prevWinLen);
    const rms = Math.sqrt((fastSq + beforeSq) / (fastLen + prevWinLen));
    const fastJumpRatio = rmsFast / Math.max(0.0004, rmsBefore);
    this.lastRms = rms;
    this.lastFastJumpRatio = fastJumpRatio;

    // Update spectral delta & rolling recent attack buffer across piano bins
    const binHz = this.ctx.sampleRate / this.freqAnalyser.fftSize;
    const fluxLo = Math.max(1, Math.floor(60 / binHz));
    const fluxHi = Math.min(this.freqBuf.length - 1, Math.ceil(3600 / binHz));

    let posFluxSum = 0;
    let fluxActiveBins = 0;
    if (this.hasPrevSpectrum) {
      for (let i = 0; i < this.freqBuf.length; i++) {
        const cur = Number.isFinite(this.freqBuf[i]) ? this.freqBuf[i] : -120;
        const prev = Number.isFinite(this.prevFreqBuf[i]) ? this.prevFreqBuf[i] : -120;
        const d = cur - prev;
        this.deltaFreqBuf[i] = d;
        this.recentDeltaBuf[i] = Math.max(this.recentDeltaBuf[i] * 0.80, d > 0 ? d : 0);
        if (i >= fluxLo && i <= fluxHi && cur > -74 && d > 1.8) {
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
      return { rms, rmsFast, fastJumpRatio, threshold: this.getEffectiveThreshold(), freq: null, midi: null, cents: 0, confidence: 0, stableCount: 0, isNewOnset: false, attackDetected: false };
    }

    const threshold = this.getEffectiveThreshold();

    // Gently adapt ambient floor only during quiet periods
    if (rms < threshold * 0.95) {
      this.ambientFloor = this.ambientFloor === 0 ? rms : (this.ambientFloor * 0.985 + rms * 0.015);
    }

    // Track post-trigger decay valley & per-note damper release dip
    if (rms > this.peakRmsSinceTrigger && (now - this.lastTriggerTime) < 120) {
      this.peakRmsSinceTrigger = rms;
    }
    if (rms < this.minRmsSinceTrigger) {
      this.minRmsSinceTrigger = rms;
    }
    if (rms < this.peakRmsSinceTrigger * 0.68 || rms < threshold * 1.15) {
      this.sawValleySinceTrigger = true;
    }
    if (this.triggeredMidis.length > 0) {
      const m = this.measureNotes(this.triggeredMidis);
      if (m) {
        if ((now - this.lastTriggerTime) < 110 && m.avgDb > this.triggeredPeakDb) {
          this.triggeredPeakDb = m.avgDb;
        } else if (m.avgDb < this.triggeredPeakDb - 7.5 || m.minSnr < 5.5) {
          this.sawNoteDip = true;
        }
      }
    }

    // Detect acoustic piano hammer attack via 10ms dual-window jump, RMS jump, OR spectral flux
    const fastHammerStrike = fastJumpRatio >= 1.48 && rmsFast > threshold * 1.05;
    const rmsJump = rms > this.prevRms * 1.24 && rms > threshold * 1.05;
    const fluxAvg = fluxActiveBins > 0 ? posFluxSum / Math.max(12, fluxActiveBins) : 0;
    const fluxJump = fluxActiveBins >= 5 && fluxAvg > 2.8 && rms > threshold;
    const attackDetected = fastHammerStrike || rmsJump || fluxJump;

    // Sharp re-strike check for repeating the exact same key:
    // - 10ms dual-window jump catches even light re-strikes while ignoring slow 3-string sustain beating!
    // - OR rebound after damper release / energy valley
    const sharpHammer = fastJumpRatio >= 1.54 && rmsFast > threshold * 1.15;
    const strongRmsJump = rms > this.prevRms * 1.48 && rms > threshold * 1.25;
    const dipRebound = (this.sawNoteDip || this.sawValleySinceTrigger)
      && (fastJumpRatio >= 1.32 || rms > this.minRmsSinceTrigger * 1.38)
      && rmsFast > threshold * 1.1;
    const strongFluxStrike = fluxActiveBins >= 7 && fluxAvg > 4.4 && fastJumpRatio >= 1.25 && rms > threshold * 1.15;
    const strongAttackDetected = sharpHammer || strongRmsJump || dipRebound || strongFluxStrike;

    this.prevRms = this.prevRms * 0.68 + rms * 0.32;

    if (now < this.suppressUntil) {
      return { rms, rmsFast, fastJumpRatio, threshold, freq: null, midi: null, cents: 0, confidence: 0, stableCount: 0, isNewOnset: false, attackDetected: false };
    }

    if (attackDetected) {
      this.lastAttackTime = now;
    }
    if (strongAttackDetected) {
      this.lastStrongAttackTime = now;
    }

    if (rms < threshold && rmsFast < threshold) {
      this.stableCount = 0;
      this.lastMidi = null;
      this.currentHeldMidi = null;
      this.sawValleySinceTrigger = true;
      this.sawNoteDip = true;
      return { rms, rmsFast, fastJumpRatio, threshold, freq: null, midi: null, cents: 0, confidence: 0, stableCount: 0, isNewOnset: false, attackDetected: false };
    }

    const yin = this._detectPitchYIN(this.timeBuf, this.ctx.sampleRate);
    if (!yin || yin.freq < 55 || yin.freq > 2100) {
      return { rms, rmsFast, fastJumpRatio, threshold, freq: null, midi: null, cents: 0, confidence: 0, stableCount: 0, isNewOnset: false, attackDetected };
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
    const recentAttack = (now - this.lastAttackTime) < 230;
    const recentStrongAttack = (now - this.lastStrongAttackTime) < 210;
    if (this.stableCount >= 2) {
      const differentNote = midi !== this.currentHeldMidi;
      const reStrike = !differentNote && recentStrongAttack && (now - this.lastTriggerTime > 200);
      if ((differentNote && (now - this.lastTriggerTime > 55)) || reStrike) {
        isNewOnset = true;
        this.currentHeldMidi = midi;
        this.lastTriggerTime = now;
        this.lastAttackTime = 0;
        this.lastStrongAttackTime = 0;
        this.peakRmsSinceTrigger = rms;
        this.minRmsSinceTrigger = rms;
        this.sawValleySinceTrigger = false;
        this.sawNoteDip = false;
      }
    }

    return {
      rms,
      rmsFast,
      fastJumpRatio,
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
   * Measures the current live spectral level & SNR of specific MIDI notes.
   * Used both to track acoustic note sustain/hold duration and detect piano damper release.
   */
  measureNotes(midis) {
    if (!this.active || !this.freqAnalyser || !this.ctx || !midis || midis.length === 0) return null;
    const binHz = this.ctx.sampleRate / this.freqAnalyser.fftSize;
    let sumDb = 0;
    let minDb = Infinity;
    let minSnr = Infinity;
    let maxRise = 0;
    let minDelta = Infinity;

    for (const midi of midis) {
      const ev = this._noteSpectralEvidence(midi, binHz);
      const isBass = midi < 55;
      const f1 = midiToFreq(midi);
      const peak2 = this._peakAroundBuf(this.freqBuf, f1 * 2, binHz);
      const effDb = isBass ? Math.max(ev.peak1, peak2) : ev.peak1;
      const effSnr = isBass ? Math.max(ev.snr1, ev.snr2) : ev.snr1;
      const d1 = this._peakAroundBuf(this.deltaFreqBuf, f1, binHz);

      sumDb += effDb;
      if (effDb < minDb) minDb = effDb;
      if (effSnr < minSnr) minSnr = effSnr;
      if (ev.rise1 > maxRise) maxRise = ev.rise1;
      if (ev.rise2 > maxRise) maxRise = ev.rise2;
      if (d1 < minDelta) minDelta = d1;
    }

    return {
      avgDb: sumDb / midis.length,
      minDb,
      minSnr,
      maxRise,
      minDelta
    };
  }

  /**
   * Hybrid spectral verification for single target notes (great during piano sustain/legato)
   * and multi-note chords/two-hand harmony.
   */
  checkTargetMatch(targetMidis, { requireFreshAttack = true, isRepeat = false } = {}) {
    if (!this.active || !this.freqAnalyser || !this.ctx || !targetMidis || targetMidis.length === 0) {
      return false;
    }
    const now = performance.now();
    if (now < this.suppressUntil) return false;

    const binHz = this.ctx.sampleRate / this.freqAnalyser.fftSize;
    const hasGlobalAttack = (now - this.lastAttackTime) < 260;
    const hasStrongAttack = (now - this.lastStrongAttackTime) < 210;

    if (targetMidis.length === 1) {
      const midi = targetMidis[0];
      const ev = this._noteSpectralEvidence(midi, binHz);
      const isBass = midi < 55;
      const strongPresence = isBass
        ? (ev.snr1 >= 6.0 && ev.snr2 >= 9.0 && ev.snr3 >= 6.0)
        : (ev.snr1 >= 10.0 && (ev.snr2 >= 6.0 || ev.snr1 >= 15));

      if (!strongPresence) return false;

      if (isRepeat) {
        // Repeating the exact same key:
        // Accept after damper dip + fresh spectral rise, OR sharp 10ms hammer attack + rise
        if ((now - this.lastTriggerTime) < 200) return false;
        const postDipReStrike = (this.sawNoteDip || this.sawValleySinceTrigger) && (ev.rise1 >= 6.5 || ev.rise2 >= 7.0);
        const sharpStrikeWithRise = hasStrongAttack && (ev.rise1 >= 6.5 || ev.rise2 >= 6.5);
        if (!postDipReStrike && !sharpStrikeWithRise) return false;
      } else {
        const freshRise = ev.rise1 >= 5.5 || ev.rise2 >= 6.0 || (hasGlobalAttack && (ev.rise1 >= 3.2 || ev.rise2 >= 3.8));
        if (requireFreshAttack && !freshRise) return false;
      }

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
        present = ev.snr1 >= 10 && ev.peak1 > -68;
      } else if (isBass) {
        present = (ev.snr1 >= 6 && ev.snr2 >= 8.5) || (ev.snr1 >= 10);
      } else {
        present = (ev.snr1 >= 9.5 && ev.peak1 > -70) || (ev.snr1 >= 7 && ev.snr2 >= 10 && ev.peak1 > -72);
      }

      if (!present) return false;
      if (ev.rise1 >= 4.5 || ev.rise2 >= 5.0) anyFreshRise = true;
    }

    if (isRepeat && !hasStrongAttack && !this.sawNoteDip) return false;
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
