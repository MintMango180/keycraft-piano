import {
  parseSongJson,
  AI_SONG_PROMPT,
  midiToDisplayName,
  midiToShortName,
  isMidiSharp
} from './music.js';
import { PianoSynth, MicListener } from './audio.js';
import { StaffRenderer } from './staff.js';

const PROGRESS_KEY = 'keycraft_progress_v1';
const CUSTOM_SONGS_KEY = 'keycraft_custom_songs_v1';

const KEY_TO_MIDI = {
  z: 48, x: 50, c: 52, v: 53, b: 55, n: 57, m: 59,
  a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66, g: 67, y: 68, h: 69, u: 70, j: 71, k: 72
};

class KeyCraftApp {
  constructor() {
    this.synth = new PianoSynth();
    this.mic = new MicListener();
    this.staff = new StaffRenderer(document.getElementById('staff-canvas'));

    this.units = [];
    this.builtInSongs = [];
    this.customSongs = this._loadCustomSongs();
    this.progress = this._loadProgress();
    this.currentLesson = null;

    // Modes & settings
    this.freePlayMode = false;
    this.practiceMode = 'wait';
    this.bpm = 80;
    this.showNoteNames = true;
    this.showFingers = true;
    this.metronomeOn = false;

    // Runtime state
    this.statuses = [];
    this.activeIndex = 0;
    this.currentBeat = 0;
    this.wrongAttempts = 0;
    this.hitsCount = 0;
    this.completed = false;

    this.isPlayingDemo = false;
    this.rhythmRunning = false;
    this.countInBeatsLeft = 0;
    this.lastFrameTime = performance.now();
    this.lastMetroBeat = -1;
    this.demoPlayedSet = new Set();

    this.liveMidi = null;
    this.liveWrongFlash = 0;
    this.pressedKeys = new Set();
    this.recentChordHits = new Map();
    this.keyFlashTimers = new Map();
    this.lastChordMicTrigger = 0;

    this.el = {
      sidebar: document.getElementById('sidebar'),
      btnSidebar: document.getElementById('btn-sidebar'),
      btnAddSong: document.getElementById('btn-add-song'),
      btnFreeplay: document.getElementById('btn-freeplay'),
      btnMic: document.getElementById('btn-mic'),
      micLabel: document.getElementById('mic-label'),
      micMeterFill: document.getElementById('mic-meter-fill'),
      lessonList: document.getElementById('lesson-list'),
      overallProgress: document.getElementById('overall-progress'),
      lessonTitle: document.getElementById('lesson-title'),
      lessonSubtitle: document.getElementById('lesson-subtitle'),
      lessonControls: document.getElementById('lesson-controls'),
      modeWait: document.getElementById('mode-wait'),
      modeRhythm: document.getElementById('mode-rhythm'),
      btnDemo: document.getElementById('btn-demo'),
      btnRestart: document.getElementById('btn-restart'),
      bpmSlider: document.getElementById('bpm-slider'),
      bpmVal: document.getElementById('bpm-val'),
      btnNames: document.getElementById('btn-names'),
      btnFingers: document.getElementById('btn-fingers'),
      btnMetro: document.getElementById('btn-metro'),
      tunerPanel: document.getElementById('tuner-panel'),
      tunerNoteName: document.getElementById('tuner-note-name'),
      tunerFreq: document.getElementById('tuner-freq'),
      tunerNeedle: document.getElementById('tuner-needle'),
      sensSlider: document.getElementById('sens-slider'),
      feedbackStrip: document.getElementById('feedback-strip'),
      feedbackMsg: document.getElementById('feedback-msg'),
      statProgress: document.getElementById('stat-progress'),
      statAccuracy: document.getElementById('stat-accuracy'),
      countinOverlay: document.getElementById('countin-overlay'),
      completeOverlay: document.getElementById('complete-overlay'),
      completeStars: document.getElementById('complete-stars'),
      completeTitle: document.getElementById('complete-title'),
      completeSummary: document.getElementById('complete-summary'),
      btnReplay: document.getElementById('btn-replay'),
      btnNextLesson: document.getElementById('btn-next-lesson'),
      lessonTip: document.getElementById('lesson-tip'),
      pianoKeys: document.getElementById('piano-keys'),
      // Modal elements
      songModal: document.getElementById('song-modal'),
      btnCloseModal: document.getElementById('btn-close-modal'),
      btnCopyPrompt: document.getElementById('btn-copy-prompt'),
      copyStatus: document.getElementById('copy-status'),
      jsonPaste: document.getElementById('json-paste'),
      fileUpload: document.getElementById('file-upload'),
      modalError: document.getElementById('modal-error'),
      btnSaveSong: document.getElementById('btn-save-song')
    };

    this._buildKeyboard(48, 72);
    this._bindEvents();
    if (window.innerWidth <= 860) {
      this.el.sidebar.classList.add('collapsed');
    }

    this._initLibrary();
    this._loop(performance.now());
  }

  async _initLibrary() {
    try {
      const res = await fetch('./songs/index.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const manifest = await res.json();

      const loadedUnits = [];
      for (const unit of manifest.units || []) {
        const lessons = [];
        for (const item of unit.lessons || []) {
          try {
            const sRes = await fetch(`./${item.file}`);
            if (!sRes.ok) continue;
            const raw = await sRes.json();
            const parsed = parseSongJson(raw, { id: item.id, code: item.code, isCustom: false });
            lessons.push(parsed);
            this.builtInSongs.push(parsed);
          } catch (err) {
            console.warn(`Failed to load ${item.file}:`, err);
          }
        }
        loadedUnits.push({ ...unit, lessons });
      }
      this.units = loadedUnits;
    } catch (err) {
      console.error('Could not load songs/index.json:', err);
      this._setFeedback('Could not load built-in songs (open via HTTPS/local server, or use "+ Add Song").', 'warn');
    }

    this._buildSidebar();
    const first = this.getAllSongs()[0];
    if (first) {
      this.loadLesson(first.id);
    }
  }

  getAllSongs() {
    return [...this.builtInSongs, ...this.customSongs];
  }

  _loadProgress() {
    try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}'); } catch { return {}; }
  }
  _saveProgress() {
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(this.progress)); } catch {}
  }

  _loadCustomSongs() {
    try {
      const arr = JSON.parse(localStorage.getItem(CUSTOM_SONGS_KEY) || '[]');
      return arr.map(entry => parseSongJson(entry.rawJson, { id: entry.id, code: '★', isCustom: true }));
    } catch {
      return [];
    }
  }

  _saveCustomSongs() {
    try {
      const serialized = this.customSongs.map(s => ({ id: s.id, rawJson: s.rawJson }));
      localStorage.setItem(CUSTOM_SONGS_KEY, JSON.stringify(serialized));
    } catch {}
  }

  _buildSidebar() {
    this.el.lessonList.innerHTML = '';
    const allSongs = this.getAllSongs();
    let doneCount = 0;

    // 1. Custom "My Songs" section (if any, or quick-add hint)
    const myBlock = document.createElement('div');
    myBlock.className = 'unit-block';
    myBlock.innerHTML = `
      <div class="unit-header">
        <div>
          <div class="unit-kicker">Custom Library</div>
          <div class="unit-title">My Songs (${this.customSongs.length})</div>
        </div>
        <button class="mini-action" id="sidebar-add-btn" title="Add JSON song" style="width:auto; padding:0 8px; font-weight:700; color:var(--accent-hover);">+ Add</button>
      </div>
    `;
    myBlock.querySelector('#sidebar-add-btn').addEventListener('click', () => this.openAddSongModal());

    if (this.customSongs.length === 0) {
      const emptyNote = document.createElement('div');
      emptyNote.style.cssText = 'font-size:12px; color:var(--ink-faint); padding:4px 8px;';
      emptyNote.textContent = 'Paste or upload AI-generated JSON songs here.';
      myBlock.appendChild(emptyNote);
    } else {
      for (const song of this.customSongs) {
        const stars = this.progress[song.id]?.stars || 0;
        if (stars > 0) doneCount++;
        myBlock.appendChild(this._renderLessonRow(song, stars, true));
      }
    }
    this.el.lessonList.appendChild(myBlock);

    // 2. Built-in Units from songs/index.json
    for (const unit of this.units) {
      const unitEl = document.createElement('div');
      unitEl.className = 'unit-block';
      unitEl.innerHTML = `
        <div class="unit-header">
          <div>
            <div class="unit-kicker">Unit ${unit.number}</div>
            <div class="unit-title">${unit.title}</div>
          </div>
        </div>
      `;
      for (const lesson of unit.lessons) {
        const stars = this.progress[lesson.id]?.stars || 0;
        if (stars > 0) doneCount++;
        unitEl.appendChild(this._renderLessonRow(lesson, stars, false));
      }
      this.el.lessonList.appendChild(unitEl);
    }

    this.el.overallProgress.textContent = `${doneCount} / ${allSongs.length}`;
  }

  _renderLessonRow(lesson, stars, isCustom) {
    const row = document.createElement('div');
    row.className = 'lesson-row';

    const btn = document.createElement('button');
    btn.className = 'lesson-item';
    if (!this.freePlayMode && this.currentLesson && this.currentLesson.id === lesson.id) btn.classList.add('active');
    if (stars > 0) btn.classList.add('done');

    const starsHtml = [1, 2, 3].map(i => `<span class="${i <= stars ? '' : 'empty'}">★</span>`).join('');
    const handLabel = lesson.clef === 'grand' ? 'Both hands' : lesson.clef === 'bass' ? 'Left hand' : 'Right hand';

    btn.innerHTML = `
      <div class="lesson-item-left">
        <div class="lesson-badge">${stars > 0 ? '✓' : lesson.code}</div>
        <div class="lesson-meta">
          <div class="lesson-name">${lesson.title}</div>
          <div class="lesson-sub">${handLabel}${lesson.artist ? ` · ${lesson.artist}` : ''}</div>
        </div>
      </div>
      <div class="lesson-stars">${starsHtml}</div>
    `;
    btn.addEventListener('click', () => {
      this.setFreePlayMode(false);
      this.loadLesson(lesson.id);
      if (window.innerWidth <= 860) this.el.sidebar.classList.add('collapsed');
    });
    row.appendChild(btn);

    if (isCustom) {
      const expBtn = document.createElement('button');
      expBtn.className = 'mini-action';
      expBtn.title = 'Download .json file';
      expBtn.textContent = '↓';
      expBtn.addEventListener('click', (e) => { e.stopPropagation(); this._exportSongJson(lesson); });

      const delBtn = document.createElement('button');
      delBtn.className = 'mini-action del';
      delBtn.title = 'Delete custom song';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', (e) => { e.stopPropagation(); this._deleteCustomSong(lesson.id); });

      row.appendChild(expBtn);
      row.appendChild(delBtn);
    }

    return row;
  }

  _exportSongJson(song) {
    const blob = new Blob([JSON.stringify(song.rawJson, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = song.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'song';
    a.download = `${slug}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  _deleteCustomSong(id) {
    this.customSongs = this.customSongs.filter(s => s.id !== id);
    this._saveCustomSongs();
    if (this.currentLesson && this.currentLesson.id === id) {
      const fallback = this.getAllSongs()[0];
      if (fallback) this.loadLesson(fallback.id);
    }
    this._buildSidebar();
  }

  openAddSongModal() {
    this.el.modalError.classList.remove('show');
    this.el.copyStatus.textContent = '';
    this.el.songModal.classList.add('show');
  }

  closeAddSongModal() {
    this.el.songModal.classList.remove('show');
  }

  _handleSaveSongFromText(text) {
    this.el.modalError.classList.remove('show');
    try {
      const parsed = parseSongJson(text, { id: `custom-${Date.now()}`, code: '★', isCustom: true });
      this.customSongs.unshift(parsed);
      this._saveCustomSongs();
      this.el.jsonPaste.value = '';
      this.closeAddSongModal();
      this.setFreePlayMode(false);
      this.loadLesson(parsed.id);
      this._setFeedback(`Added "${parsed.title}" to My Songs! Ready to play.`, 'good');
    } catch (err) {
      this.el.modalError.textContent = err.message;
      this.el.modalError.classList.add('show');
    }
  }

  _buildKeyboard(startMidi, endMidi) {
    const container = this.el.pianoKeys;
    container.innerHTML = '';
    this.keyElements = new Map();

    const whites = [];
    for (let m = startMidi; m <= endMidi; m++) if (!isMidiSharp(m)) whites.push(m);
    const whiteWidthPct = 100 / whites.length;

    whites.forEach((midi) => {
      const key = document.createElement('div');
      key.className = 'key-white' + (midi === 60 ? ' middle-c' : '');
      key.dataset.midi = midi;
      key.innerHTML = `<span class="key-label">${midi === 60 ? 'C4' : midiToShortName(midi)}</span>`;
      this._attachKeyPointer(key, midi);
      container.appendChild(key);
      this.keyElements.set(midi, key);
    });

    let whiteIdx = 0;
    for (let m = startMidi; m <= endMidi; m++) {
      if (!isMidiSharp(m)) {
        whiteIdx++;
      } else {
        const key = document.createElement('div');
        key.className = 'key-black';
        key.dataset.midi = m;
        const bw = whiteWidthPct * 0.62;
        key.style.left = `${whiteIdx * whiteWidthPct - bw / 2}%`;
        key.style.width = `${bw}%`;
        key.innerHTML = `<span class="key-label">${midiToShortName(m)}</span>`;
        this._attachKeyPointer(key, m);
        container.appendChild(key);
        this.keyElements.set(m, key);
      }
    }
  }

  _attachKeyPointer(el, midi) {
    const down = (e) => {
      e.preventDefault();
      this.synth.playNote(midi, 0.9, 0.72);
      this.pressedKeys.add(midi);
      el.classList.add('pressed');
      this.handleNoteInput(midi, 'keyboard');
    };
    const up = () => {
      this.pressedKeys.delete(midi);
      el.classList.remove('pressed');
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointerleave', up);
    el.addEventListener('pointercancel', up);
  }

  _bindEvents() {
    this.el.btnSidebar.addEventListener('click', () => this.el.sidebar.classList.toggle('collapsed'));
    this.el.btnAddSong.addEventListener('click', () => this.openAddSongModal());
    this.el.btnCloseModal.addEventListener('click', () => this.closeAddSongModal());
    this.el.songModal.addEventListener('click', (e) => {
      if (e.target === this.el.songModal) this.closeAddSongModal();
    });

    this.el.btnCopyPrompt.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(AI_SONG_PROMPT);
        this.el.copyStatus.textContent = '✓ Copied! Paste into Gemini & set your song name.';
      } catch {
        this.el.jsonPaste.value = AI_SONG_PROMPT;
        this.el.copyStatus.textContent = 'Prompt placed in box below — copy it from there.';
      }
    });

    this.el.btnSaveSong.addEventListener('click', () => {
      this._handleSaveSongFromText(this.el.jsonPaste.value);
    });

    this.el.fileUpload.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      this.el.jsonPaste.value = text;
      this._handleSaveSongFromText(text);
      e.target.value = '';
    });

    this.el.btnFreeplay.addEventListener('click', () => this.setFreePlayMode(!this.freePlayMode));
    this.el.btnMic.addEventListener('click', () => this.toggleMic());

    this.el.modeWait.addEventListener('click', () => {
      this.practiceMode = 'wait';
      this.el.modeWait.classList.add('active');
      this.el.modeRhythm.classList.remove('active');
      this.resetLessonState();
    });

    this.el.modeRhythm.addEventListener('click', () => {
      this.practiceMode = 'rhythm';
      this.el.modeRhythm.classList.add('active');
      this.el.modeWait.classList.remove('active');
      this.resetLessonState(true);
    });

    this.el.btnDemo.addEventListener('click', () => this.isPlayingDemo ? this.stopDemo() : this.startDemo());
    this.el.btnRestart.addEventListener('click', () => {
      this.stopDemo();
      this.resetLessonState(this.practiceMode === 'rhythm');
    });

    this.el.bpmSlider.addEventListener('input', (e) => {
      this.bpm = parseInt(e.target.value, 10);
      this.el.bpmVal.textContent = String(this.bpm);
    });

    this.el.sensSlider.addEventListener('input', (e) => {
      this.mic.setSensitivity(parseInt(e.target.value, 10) / 100);
    });
    this.mic.setSensitivity(0.62);

    this.el.btnNames.addEventListener('click', () => {
      this.showNoteNames = !this.showNoteNames;
      this.el.btnNames.classList.toggle('active', this.showNoteNames);
    });

    this.el.btnFingers.addEventListener('click', () => {
      this.showFingers = !this.showFingers;
      this.el.btnFingers.classList.toggle('active', this.showFingers);
      this._updatePromptAndStats();
    });

    this.el.btnMetro.addEventListener('click', () => {
      this.metronomeOn = !this.metronomeOn;
      this.el.btnMetro.classList.toggle('active', this.metronomeOn);
    });

    this.el.btnReplay.addEventListener('click', () => this.resetLessonState(this.practiceMode === 'rhythm'));

    this.el.btnNextLesson.addEventListener('click', () => {
      const all = this.getAllSongs();
      if (!all.length) return;
      const idx = all.findIndex(l => l.id === this.currentLesson?.id);
      this.loadLesson(all[(idx + 1) % all.length].id);
    });

    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const midi = KEY_TO_MIDI[e.key.toLowerCase()];
      if (midi !== undefined) {
        this.synth.playNote(midi, 0.9, 0.72);
        this.pressedKeys.add(midi);
        this.keyElements.get(midi)?.classList.add('pressed');
        this.handleNoteInput(midi, 'keyboard');
      }
    });

    window.addEventListener('keyup', (e) => {
      const midi = KEY_TO_MIDI[e.key.toLowerCase()];
      if (midi !== undefined) {
        this.pressedKeys.delete(midi);
        this.keyElements.get(midi)?.classList.remove('pressed');
      }
    });
  }

  async toggleMic() {
    if (this.mic.active) {
      this.mic.stop();
      this.el.btnMic.classList.remove('mic-on');
      this.el.btnMic.classList.add('primary');
      this.el.micLabel.textContent = 'Enable Mic';
      this.el.micMeterFill.style.width = '0%';
      this._setFeedback('Microphone paused — tap on-screen keys or re-enable mic.', '');
      return;
    }

    try {
      this.el.micLabel.textContent = 'Connecting...';
      await this.mic.start();
      this.el.btnMic.classList.remove('primary');
      this.el.btnMic.classList.add('mic-on');
      this.el.micLabel.textContent = 'Listening';
      this._setFeedback('Microphone active! Play your acoustic piano — KeyCraft is listening.', 'good');
    } catch (err) {
      this.el.micLabel.textContent = 'Enable Mic';
      this._setFeedback(`Mic error: ${err.message || 'Permission denied'}. You can still tap the on-screen keyboard!`, 'warn');
    }
  }

  setFreePlayMode(enabled) {
    this.freePlayMode = enabled;
    this.stopDemo();
    this.el.btnFreeplay.classList.toggle('active', enabled);
    this.el.tunerPanel.classList.toggle('show', enabled);
    this.el.lessonControls.style.display = enabled ? 'none' : 'flex';
    this.el.completeOverlay.classList.remove('show');
    this.el.countinOverlay.classList.remove('show');

    if (enabled) {
      this.el.lessonTitle.textContent = 'Free Play & Acoustic Piano Tuner';
      this.el.lessonSubtitle.textContent = 'Play any key on your piano to see it live on the Grand Staff and check tuning';
      this.el.lessonTip.textContent = 'Tip: Place your tablet on the music stand and adjust Mic Sens if background noise triggers notes.';
      this._setFeedback(
        this.mic.active ? 'Listening to your piano — play any note!' : 'Click "Enable Mic" above to test your acoustic piano, or tap the keys below.',
        ''
      );
      this.el.statProgress.textContent = 'Free Play';
      this.el.statAccuracy.textContent = 'C2 – C6 range';
      this._updateKeyboardTargets([]);
    } else if (this.currentLesson) {
      this.loadLesson(this.currentLesson.id);
    }
    this._buildSidebar();
  }

  loadLesson(lessonId) {
    const found = this.getAllSongs().find(l => l.id === lessonId);
    if (!found) return;
    this.currentLesson = found;
    this.bpm = this.currentLesson.defaultBpm;
    this.el.bpmSlider.value = String(this.bpm);
    this.el.bpmVal.textContent = String(this.bpm);
    const prefix = this.currentLesson.isCustom ? '' : `${this.currentLesson.code} `;
    this.el.lessonTitle.textContent = `${prefix}${this.currentLesson.title}`;
    this.el.lessonSubtitle.textContent = this.currentLesson.subtitle;
    this.el.lessonTip.textContent = `Tip: ${this.currentLesson.tip}`;

    this.stopDemo();
    this.resetLessonState(this.practiceMode === 'rhythm');
    this._buildSidebar();
  }

  resetLessonState(startRhythm = false) {
    if (!this.currentLesson) return;
    const events = this.currentLesson.events;
    this.statuses = events.map(() => 'pending');
    this.activeIndex = Math.max(0, events.findIndex(e => !e.isRest));
    this.currentBeat = startRhythm ? -4 : 0;
    this.wrongAttempts = 0;
    this.hitsCount = 0;
    this.completed = false;
    this.recentChordHits.clear();
    this.lastMetroBeat = -99;
    this.rhythmRunning = startRhythm;
    this.countInBeatsLeft = startRhythm ? 4 : 0;

    this.el.completeOverlay.classList.remove('show');
    this.el.countinOverlay.classList.toggle('show', startRhythm);
    if (startRhythm) this.el.countinOverlay.textContent = '4';
    this._updatePromptAndStats();
  }

  startDemo() {
    if (!this.currentLesson) return;
    this.resetLessonState(false);
    this.isPlayingDemo = true;
    this.currentBeat = -0.3;
    this.demoPlayedSet.clear();
    this.el.btnDemo.textContent = '■ Stop';
    this.el.btnDemo.classList.add('active');
    this._setFeedback('Listening to demo — watch the sheet music and keys!', '');
  }

  stopDemo() {
    if (!this.isPlayingDemo) return;
    this.isPlayingDemo = false;
    this.el.btnDemo.textContent = '▶ Listen';
    this.el.btnDemo.classList.remove('active');
    this._updatePromptAndStats();
  }

  _setFeedback(msg, tone = '') {
    this.el.feedbackMsg.textContent = msg;
    this.el.feedbackStrip.className = 'feedback-strip' + (tone ? ` ${tone}` : '');
  }

  _updatePromptAndStats() {
    if (!this.currentLesson) return;
    const total = this.currentLesson.events.filter(e => !e.isRest).length;
    this.el.statProgress.textContent = `${this.hitsCount} / ${total} notes`;
    const attempts = this.hitsCount + this.wrongAttempts;
    const acc = attempts === 0 ? 100 : Math.round((this.hitsCount / attempts) * 100);
    this.el.statAccuracy.textContent = `Accuracy: ${acc}%`;

    if (this.completed) {
      this._updateKeyboardTargets([]);
      return;
    }

    const ev = this.currentLesson.events[this.activeIndex];
    if (!ev || ev.isRest) return;

    const noteText = ev.notes.map(midiToDisplayName).join(' + ');
    const fingerText = ev.fingers.length
      ? (ev.fingers.length === 1 ? ` — Finger ${ev.fingers[0]}` : ` — Fingers ${ev.fingers.join('+')}`)
      : '';
    const prompt = ev.notes.length > 1
      ? `Play chord: ${noteText}${fingerText}`
      : `Play ${noteText}${ev.notes[0] === 60 ? ' (Middle C)' : ''}${fingerText}`;

    if (!this.isPlayingDemo) this._setFeedback(prompt, '');
    this._updateKeyboardTargets(ev.notes, ev.fingers);
  }

  _updateKeyboardTargets(targetMidis, fingers = []) {
    for (const el of this.keyElements.values()) {
      el.classList.remove('target');
      el.querySelector('.key-finger')?.remove();
    }
    targetMidis.forEach((midi, idx) => {
      const el = this.keyElements.get(midi);
      if (!el) return;
      el.classList.add('target');
      if (this.showFingers && fingers[idx]) {
        const badge = document.createElement('span');
        badge.className = 'key-finger';
        badge.textContent = String(fingers[idx]);
        el.insertBefore(badge, el.firstChild);
      }
    });
  }

  _flashKey(midi, cls, durationMs = 260) {
    const el = this.keyElements.get(midi);
    if (!el) return;
    el.classList.remove('hit', 'wrong');
    el.classList.add(cls);
    if (this.keyFlashTimers.has(midi)) clearTimeout(this.keyFlashTimers.get(midi));
    this.keyFlashTimers.set(midi, setTimeout(() => el.classList.remove(cls), durationMs));
  }

  handleNoteInput(midi, source) {
    this.liveMidi = midi;
    if (this.freePlayMode) {
      this.el.tunerNoteName.textContent = midiToDisplayName(midi);
      if (source === 'keyboard') {
        this.el.tunerFreq.textContent = 'On-screen keyboard';
        this.el.tunerNeedle.style.left = '50%';
      }
      this._flashKey(midi, 'hit', 240);
      return;
    }

    if (!this.currentLesson || this.completed || this.isPlayingDemo) return;
    if (this.practiceMode === 'rhythm' && this.countInBeatsLeft > 0) return;

    const ev = this.currentLesson.events[this.activeIndex];
    if (!ev || ev.isRest) return;
    if (this.practiceMode === 'rhythm' && Math.abs(this.currentBeat - ev.beat) > 0.85) return;

    const now = performance.now();
    if (ev.notes.length === 1) {
      if (midi === ev.notes[0]) this._registerHit(ev);
      else this._registerWrong(midi, ev.notes[0]);
    } else {
      if (ev.notes.includes(midi)) {
        this.recentChordHits.set(midi, now);
        this._flashKey(midi, 'hit', 320);
        const allSatisfied = ev.notes.every(n => this.pressedKeys.has(n) || (this.recentChordHits.has(n) && (now - this.recentChordHits.get(n)) < 480));
        if (allSatisfied) {
          this.recentChordHits.clear();
          this._registerHit(ev);
        } else {
          const remaining = ev.notes.filter(n => !this.recentChordHits.has(n) || (now - this.recentChordHits.get(n)) >= 480);
          this._setFeedback(`Good! Now also press ${remaining.map(midiToDisplayName).join(' + ')}`, '');
        }
      } else {
        this._registerWrong(midi, ev.notes[0]);
      }
    }
  }

  _registerHit(ev) {
    this.statuses[this.activeIndex] = 'hit';
    this.hitsCount++;
    ev.notes.forEach(m => this._flashKey(m, 'hit', 300));
    let nextIdx = this.activeIndex + 1;
    while (nextIdx < this.currentLesson.events.length && this.currentLesson.events[nextIdx].isRest) nextIdx++;
    if (nextIdx >= this.currentLesson.events.length) this._finishLesson();
    else {
      this.activeIndex = nextIdx;
      this._updatePromptAndStats();
    }
  }

  _registerWrong(playedMidi, targetMidi) {
    this.wrongAttempts++;
    this.liveWrongFlash = 1.0;
    this._flashKey(playedMidi, 'wrong', 320);
    const dir = playedMidi > targetMidi ? 'lower (move left)' : 'higher (move right)';
    this._setFeedback(`Heard ${midiToDisplayName(playedMidi)} — try ${dir} to ${midiToDisplayName(targetMidi)}`, 'warn');
    const attempts = this.hitsCount + this.wrongAttempts;
    this.el.statAccuracy.textContent = `Accuracy: ${Math.round((this.hitsCount / Math.max(1, attempts)) * 100)}%`;
  }

  _finishLesson() {
    this.completed = true;
    this.rhythmRunning = false;
    const total = this.currentLesson.events.filter(e => !e.isRest).length;
    const accuracy = Math.round((this.hitsCount / Math.max(total, this.hitsCount + this.wrongAttempts)) * 100);
    const stars = accuracy >= 92 ? 3 : accuracy >= 75 ? 2 : 1;

    const prev = this.progress[this.currentLesson.id];
    if (!prev || stars > prev.stars || accuracy > prev.bestAccuracy) {
      this.progress[this.currentLesson.id] = {
        stars: Math.max(stars, prev?.stars || 0),
        bestAccuracy: Math.max(accuracy, prev?.bestAccuracy || 0)
      };
      this._saveProgress();
      this._buildSidebar();
    }

    this.el.completeStars.textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
    this.el.completeTitle.textContent = stars === 3 ? 'Bravo! Mastered!' : 'Song Complete!';
    this.el.completeSummary.textContent = `${this.hitsCount}/${total} notes hit · ${accuracy}% accuracy`;
    this.el.completeOverlay.classList.add('show');
    this._setFeedback('Song complete! Ready for the next one.', 'good');
    this._updateKeyboardTargets([]);
  }

  _loop(now) {
    const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;
    if (this.liveWrongFlash > 0) this.liveWrongFlash = Math.max(0, this.liveWrongFlash - dt * 3.5);

    if (this.mic.active) {
      const res = this.mic.analyze();
      this.el.micMeterFill.style.width = `${Math.min(100, Math.round((res.rms / 0.14) * 100))}%`;
      if (res.midi !== null) {
        this.liveMidi = res.midi;
        if (this.freePlayMode) {
          this.el.tunerNoteName.textContent = midiToDisplayName(res.midi);
          this.el.tunerFreq.textContent = `${res.freq.toFixed(1)} Hz (${res.cents >= 0 ? '+' : ''}${res.cents}¢)`;
          this.el.tunerNeedle.style.left = `${50 + Math.max(-50, Math.min(50, res.cents))}%`;
          this.el.tunerNeedle.style.background = Math.abs(res.cents) <= 10 ? '#16A34A' : '#D97706';
        }
      } else if (this.pressedKeys.size === 0) {
        this.liveMidi = null;
      }

      if (res.isNewOnset && res.midi !== null) {
        this.handleNoteInput(res.midi, 'mic');
      }

      if (!this.freePlayMode && this.currentLesson && !this.completed && !this.isPlayingDemo && res.rms > this.mic.sensitivity) {
        const ev = this.currentLesson.events[this.activeIndex];
        if (ev && !ev.isRest && ev.notes.length >= 2 && (now - this.lastChordMicTrigger > 420) && this.mic.checkChordMatch(ev.notes)) {
          this.lastChordMicTrigger = now;
          this._registerHit(ev);
        }
      }
    } else if (this.pressedKeys.size === 0 && !this.freePlayMode) {
      this.liveMidi = null;
    }

    const beatsPerSec = this.bpm / 60;
    if (this.currentLesson) {
      if (this.isPlayingDemo) {
        this.currentBeat += dt * beatsPerSec;
        const events = this.currentLesson.events;
        for (let i = 0; i < events.length; i++) {
          const ev = events[i];
          if (!ev.isRest && !this.demoPlayedSet.has(i) && this.currentBeat >= ev.beat) {
            this.demoPlayedSet.add(i);
            this.activeIndex = i;
            this.statuses[i] = 'hit';
            this.synth.playChord(ev.notes, (ev.duration / beatsPerSec) * 0.9, 0.72);
            ev.notes.forEach(m => this._flashKey(m, 'hit', Math.max(200, (ev.duration / beatsPerSec) * 700)));
          }
        }
        const last = events[events.length - 1];
        if (this.currentBeat > last.beat + last.duration + 0.6) {
          this.stopDemo();
          this.resetLessonState(false);
        }
      } else if (!this.freePlayMode && !this.completed) {
        if (this.practiceMode === 'wait') {
          const targetBeat = this.currentLesson.events[this.activeIndex]?.beat ?? 0;
          this.currentBeat += (targetBeat - this.currentBeat) * Math.min(1, dt * 11);
        } else if (this.rhythmRunning) {
          this.currentBeat += dt * beatsPerSec;
          const intBeat = Math.floor(this.currentBeat);
          if (intBeat !== this.lastMetroBeat) {
            this.lastMetroBeat = intBeat;
            if (this.currentBeat < 0) {
              const left = Math.ceil(-this.currentBeat);
              this.countInBeatsLeft = left;
              this.el.countinOverlay.textContent = String(left);
              this.synth.playClick(left === 4);
            } else {
              this.countInBeatsLeft = 0;
              this.el.countinOverlay.classList.remove('show');
              if (this.metronomeOn) this.synth.playClick(intBeat % this.currentLesson.timeSig[0] === 0);
            }
          }
          const ev = this.currentLesson.events[this.activeIndex];
          if (ev && !ev.isRest && this.currentBeat > ev.beat + 0.75) {
            this.statuses[this.activeIndex] = 'missed';
            this.wrongAttempts++;
            let nextIdx = this.activeIndex + 1;
            while (nextIdx < this.currentLesson.events.length && this.currentLesson.events[nextIdx].isRest) nextIdx++;
            if (nextIdx >= this.currentLesson.events.length) this._finishLesson();
            else {
              this.activeIndex = nextIdx;
              this._updatePromptAndStats();
            }
          }
        }
      }
    }

    this.staff.render({
      clef: this.currentLesson?.clef || 'treble',
      timeSig: this.currentLesson?.timeSig || [4, 4],
      events: this.currentLesson?.events || [],
      statuses: this.statuses,
      currentBeat: this.currentBeat,
      activeIndex: this.activeIndex,
      showNoteNames: this.showNoteNames,
      showFingers: this.showFingers,
      liveMidi: this.liveMidi,
      liveWrongFlash: this.liveWrongFlash,
      freePlayMode: this.freePlayMode
    });

    requestAnimationFrame((t) => this._loop(t));
  }
}

window.addEventListener('DOMContentLoaded', () => new KeyCraftApp());
