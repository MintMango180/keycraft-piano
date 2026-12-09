import {
  parseSongJson,
  AI_SONG_PROMPT,
  midiToDisplayName,
  midiToShortName,
  isMidiSharp,
  isFlatKey,
  formatKeyDisplay,
  getBeatUnitQuarters,
  getSectionAtBeat
} from './music.js';
import { PianoSynth, MicListener } from './audio.js';
import { StaffRenderer } from './staff.js';

const PROGRESS_KEY = 'keycraft_progress_v1';
const CUSTOM_SONGS_KEY = 'keycraft_custom_songs_v1';
const GROUPS_KEY = 'keycraft_groups_v1';
const SONG_GROUP_MAP_KEY = 'keycraft_song_groups_v1';
const MIC_SENS_KEY = 'keycraft_mic_sens_v1';
const METRO_SOUND_KEY = 'keycraft_metro_sound_v1';
const HOLD_CHECK_KEY = 'keycraft_hold_check_v1';

const KEY_TO_MIDI = {
  z: 48, x: 50, c: 52, v: 53, b: 55, n: 57, m: 59,
  a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66, g: 67, y: 68, h: 69, u: 70, j: 71, k: 72
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugifyId(name) {
  const base = String(name || 'group')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'group';
  return `grp-${base}-${Date.now().toString(36).slice(-4)}`;
}

class KeyCraftApp {
  constructor() {
    this.synth = new PianoSynth();
    this.mic = new MicListener();
    this.staff = new StaffRenderer(document.getElementById('staff-canvas'));

    this.builtInSongs = [];
    this.groups = this._loadGroups();
    this.songGroupMap = this._loadSongGroupMap();
    this.customSongs = this._loadCustomSongs();
    this.progress = this._loadProgress();
    this.currentLesson = null;

    // Modal state
    this.groupModalMode = 'create'; // 'create' | 'rename'
    this.renamingGroupId = null;
    this.movingSongId = null;
    this.addSongGroupTouched = false;

    // Modes & settings
    this.freePlayMode = false;
    this.practiceMode = 'wait';
    this.bpm = 76;
    this.showNoteNames = true;
    this.showFingers = true;
    this.holdCheckOn = this._loadHoldCheck();
    this.metronomeOn = false;
    this.metroSound = this._loadMetroSound();

    // Runtime state
    this.statuses = [];
    this.activeIndex = 0;
    this.currentBeat = 0;
    this.wrongAttempts = 0;
    this.hitsCount = 0;
    this.completed = false;

    // Timing & Note Duration (Hold) evaluation state
    this.activeHold = null;
    this.holdResults = {};
    this.timingStats = { perfect: 0, good: 0, early: 0, late: 0, totalAbsMs: 0, count: 0 };
    this.lengthStats = { good: 0, short: 0, long: 0, count: 0 };
    this.judgement = null;

    this.isPlayingDemo = false;
    this.rhythmRunning = false;
    this.countInBeatsLeft = 0;
    this.lastFrameTime = performance.now();
    this.lastMetroTickKey = null;
    this.freeMetroBeatPos = 0;
    this.lastFreeMetroIdx = -1;
    this.renderedMetroDotCount = 0;
    this.metroFlashTimer = null;
    this.lastSectionBadgeKey = '';
    this.demoPlayedSet = new Set();

    this.liveMidi = null;
    this.liveWrongFlash = 0;
    this.pressedKeys = new Set();
    this.recentChordHits = new Map();
    this.keyFlashTimers = new Map();
    this.lastChordMicTrigger = 0;
    this.lastHitTime = 0;
    this.lastHitMidis = [];
    this.lastWrongMicKey = null;

    this.el = {
      sidebar: document.getElementById('sidebar'),
      btnSidebar: document.getElementById('btn-sidebar'),
      btnNewGroup: document.getElementById('btn-new-group'),
      btnAddSong: document.getElementById('btn-add-song'),
      btnFreeplay: document.getElementById('btn-freeplay'),
      btnMic: document.getElementById('btn-mic'),
      micLabel: document.getElementById('mic-label'),
      micMeterFill: document.getElementById('mic-meter-fill'),
      micBar: document.getElementById('mic-bar'),
      micHeardNote: document.getElementById('mic-heard-note'),
      micLevelFill: document.getElementById('mic-level-fill'),
      micThresholdMark: document.getElementById('mic-threshold-mark'),
      micSensSlider: document.getElementById('mic-sens-slider'),
      btnCalibrate: document.getElementById('btn-calibrate'),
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
      btnHold: document.getElementById('btn-hold'),
      btnMetro: document.getElementById('btn-metro'),
      metroSoundSelect: document.getElementById('metro-sound-select'),
      staffCard: document.getElementById('staff-card'),
      activeMeterBadge: document.getElementById('active-meter-badge'),
      activeKeyBadge: document.getElementById('active-key-badge'),
      activeSectionBadge: document.getElementById('active-section-badge'),
      metroVisual: document.getElementById('metro-visual'),
      metroBeatDots: document.getElementById('metro-beat-dots'),
      metroPendulumDot: document.getElementById('metro-pendulum-dot'),
      tunerPanel: document.getElementById('tuner-panel'),
      tunerNoteName: document.getElementById('tuner-note-name'),
      tunerFreq: document.getElementById('tuner-freq'),
      tunerNeedle: document.getElementById('tuner-needle'),
      sensSlider: document.getElementById('sens-slider'),
      feedbackStrip: document.getElementById('feedback-strip'),
      feedbackMsg: document.getElementById('feedback-msg'),
      statTiming: document.getElementById('stat-timing'),
      statLength: document.getElementById('stat-length'),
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
      // Add Song modal
      songModal: document.getElementById('song-modal'),
      btnCloseModal: document.getElementById('btn-close-modal'),
      btnCopyPrompt: document.getElementById('btn-copy-prompt'),
      copyStatus: document.getElementById('copy-status'),
      songGroupSelect: document.getElementById('song-group-select'),
      songNewGroupInput: document.getElementById('song-new-group-input'),
      jsonPaste: document.getElementById('json-paste'),
      fileUpload: document.getElementById('file-upload'),
      modalError: document.getElementById('modal-error'),
      btnSaveSong: document.getElementById('btn-save-song'),
      // Create/Rename Group modal
      groupModal: document.getElementById('group-modal'),
      groupModalTitle: document.getElementById('group-modal-title'),
      btnCloseGroupModal: document.getElementById('btn-close-group-modal'),
      groupNameInput: document.getElementById('group-name-input'),
      groupModalError: document.getElementById('group-modal-error'),
      btnCancelGroup: document.getElementById('btn-cancel-group'),
      btnConfirmGroup: document.getElementById('btn-confirm-group'),
      // Move Song modal
      moveModal: document.getElementById('move-modal'),
      btnCloseMoveModal: document.getElementById('btn-close-move-modal'),
      moveSongLabel: document.getElementById('move-song-label'),
      moveGroupOptions: document.getElementById('move-group-options'),
      moveNewGroupInput: document.getElementById('move-new-group-input'),
      btnMoveNewGroup: document.getElementById('btn-move-new-group')
    };

    this.el.metroSoundSelect.value = this.metroSound;
    this.el.btnHold.classList.toggle('active', this.holdCheckOn);

    this._buildKeyboard(48, 72);
    this._bindEvents();
    this._initMicSensitivity();
    if (window.innerWidth <= 860) {
      this.el.sidebar.classList.add('collapsed');
    }

    this._initLibrary();
    this._loop(performance.now());
  }

  _initMicSensitivity() {
    let saved = 68;
    try {
      const raw = localStorage.getItem(MIC_SENS_KEY);
      if (raw !== null) {
        const parsed = parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) saved = parsed;
      }
    } catch {}
    this._setMicSensitivityUI(saved, false);
  }

  _setMicSensitivityUI(val0to100, persist = true) {
    const clamped = Math.max(0, Math.min(100, Math.round(val0to100)));
    this.el.micSensSlider.value = String(clamped);
    this.el.sensSlider.value = String(clamped);
    this.mic.setSensitivity(clamped / 100, persist);
    this._updateThresholdMarker();
    if (persist) {
      try { localStorage.setItem(MIC_SENS_KEY, String(clamped)); } catch {}
    }
  }

  _rmsToMeterPct(rms) {
    // Square-root scale makes both soft piano notes (0.005) and loud chords (0.12) clearly visible
    return Math.min(100, Math.max(0, Math.round(Math.sqrt(Math.max(0, rms) / 0.12) * 100)));
  }

  _updateThresholdMarker() {
    const pct = this._rmsToMeterPct(this.mic.getEffectiveThreshold());
    this.el.micThresholdMark.style.left = `${Math.min(96, Math.max(2, pct))}%`;
  }

  async _initLibrary() {
    try {
      const res = await fetch('./songs/index.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const manifest = await res.json();

      // Support both new "groups" schema and legacy "units" schema
      const rawGroups = Array.isArray(manifest.groups)
        ? manifest.groups
        : (manifest.units || []).map(u => ({ id: u.id, title: u.title, songs: u.lessons || [] }));

      for (const grp of rawGroups) {
        const grpName = (grp.title || grp.name || 'Starter').trim();
        const grpObj = this._ensureGroupByIdOrName(grp.id, grpName);
        for (const item of grp.songs || []) {
          try {
            const sRes = await fetch(`./${item.file}`);
            if (!sRes.ok) continue;
            const raw = await sRes.json();
            const parsed = parseSongJson(raw, {
              id: item.id,
              code: item.code,
              group: raw.group || grpName,
              isCustom: false
            });
            this.builtInSongs.push(parsed);
            if (!this.songGroupMap[parsed.id]) {
              this.songGroupMap[parsed.id] = grpObj.id;
            }
          } catch (err) {
            console.warn(`Failed to load ${item.file}:`, err);
          }
        }
      }
    } catch (err) {
      console.error('Could not load songs/index.json:', err);
      this._setFeedback('Could not load built-in songs (open via HTTPS/local server, or use "+ Add Song").', 'warn');
    }

    // Ensure at least one group exists and every song belongs to a valid group
    if (this.groups.length === 0) {
      this.groups.push({ id: 'starter', name: 'Starter', collapsed: false });
    }
    this._reconcileSongGroups();
    this._saveGroups();
    this._saveSongGroupMap();

    this._buildSidebar();
    const first = this.getAllSongs()[0];
    if (first) {
      this.loadLesson(first.id);
    }
  }

  _loadProgress() {
    try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}'); } catch { return {}; }
  }
  _saveProgress() {
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(this.progress)); } catch {}
  }

  _loadGroups() {
    try {
      const arr = JSON.parse(localStorage.getItem(GROUPS_KEY) || '[]');
      if (!Array.isArray(arr)) return [];
      return arr
        .filter(g => g && g.id && g.name)
        .map(g => ({ id: String(g.id), name: String(g.name), collapsed: Boolean(g.collapsed) }));
    } catch {
      return [];
    }
  }
  _saveGroups() {
    try { localStorage.setItem(GROUPS_KEY, JSON.stringify(this.groups)); } catch {}
  }

  _loadSongGroupMap() {
    try {
      const obj = JSON.parse(localStorage.getItem(SONG_GROUP_MAP_KEY) || '{}');
      return obj && typeof obj === 'object' ? obj : {};
    } catch {
      return {};
    }
  }
  _saveSongGroupMap() {
    try { localStorage.setItem(SONG_GROUP_MAP_KEY, JSON.stringify(this.songGroupMap)); } catch {}
  }

  _loadCustomSongs() {
    try {
      const arr = JSON.parse(localStorage.getItem(CUSTOM_SONGS_KEY) || '[]');
      return arr.map(entry => {
        const parsed = parseSongJson(entry.rawJson, { id: entry.id, code: '★', isCustom: true });
        if (entry.groupId && !this.songGroupMap[parsed.id]) {
          this.songGroupMap[parsed.id] = entry.groupId;
        }
        return parsed;
      });
    } catch {
      return [];
    }
  }

  _saveCustomSongs() {
    try {
      const serialized = this.customSongs.map(s => ({
        id: s.id,
        groupId: this.songGroupMap[s.id] || null,
        rawJson: s.rawJson
      }));
      localStorage.setItem(CUSTOM_SONGS_KEY, JSON.stringify(serialized));
    } catch {}
  }

  _findGroupByName(name) {
    const norm = String(name || '').trim().toLowerCase();
    if (!norm) return null;
    return this.groups.find(g => g.name.trim().toLowerCase() === norm) || null;
  }

  _ensureGroupByIdOrName(id, name) {
    let found = id ? this.groups.find(g => g.id === id) : null;
    if (!found && name) found = this._findGroupByName(name);
    if (!found) {
      found = { id: id || slugifyId(name), name: name.trim(), collapsed: false };
      this.groups.push(found);
    }
    return found;
  }

  _reconcileSongGroups() {
    const validIds = new Set(this.groups.map(g => g.id));
    const fallbackId = this.groups[0].id;
    for (const song of this.getAllSongs()) {
      const mapped = this.songGroupMap[song.id];
      if (!mapped || !validIds.has(mapped)) {
        if (song.group) {
          const grp = this._ensureGroupByIdOrName(null, song.group);
          validIds.add(grp.id);
          this.songGroupMap[song.id] = grp.id;
        } else {
          this.songGroupMap[song.id] = fallbackId;
        }
      }
    }
  }

  getAllSongs() {
    // Return songs in the visual group order so Next Song follows the user's groups
    const all = [...this.builtInSongs, ...this.customSongs];
    const byGroup = new Map();
    for (const g of this.groups) byGroup.set(g.id, []);
    const overflow = [];
    for (const song of all) {
      const gid = this.songGroupMap[song.id];
      if (byGroup.has(gid)) byGroup.get(gid).push(song);
      else overflow.push(song);
    }
    const ordered = [];
    for (const g of this.groups) ordered.push(...byGroup.get(g.id));
    ordered.push(...overflow);
    return ordered;
  }

  _buildSidebar() {
    this.el.lessonList.innerHTML = '';
    const allRaw = [...this.builtInSongs, ...this.customSongs];
    const songsByGroup = new Map();
    for (const g of this.groups) songsByGroup.set(g.id, []);

    const fallbackId = this.groups[0]?.id;
    for (const song of allRaw) {
      const gid = this.songGroupMap[song.id];
      if (songsByGroup.has(gid)) songsByGroup.get(gid).push(song);
      else if (fallbackId) songsByGroup.get(fallbackId).push(song);
    }

    let doneCount = 0;

    for (const group of this.groups) {
      const songs = songsByGroup.get(group.id) || [];
      const block = document.createElement('div');
      block.className = 'unit-block' + (group.collapsed ? ' collapsed' : '');

      const header = document.createElement('div');
      header.className = 'unit-header';

      const toggleBtn = document.createElement('button');
      toggleBtn.className = 'unit-toggle';
      toggleBtn.title = group.collapsed ? 'Expand group' : 'Collapse group';
      toggleBtn.innerHTML = `
        <span class="unit-chevron">${group.collapsed ? '▸' : '▾'}</span>
        <span class="unit-title">${escapeHtml(group.name)}</span>
        <span class="unit-count">${songs.length}</span>
      `;
      toggleBtn.addEventListener('click', () => {
        group.collapsed = !group.collapsed;
        this._saveGroups();
        this._buildSidebar();
      });

      const actions = document.createElement('div');
      actions.className = 'unit-actions';

      const addBtn = document.createElement('button');
      addBtn.className = 'mini-action';
      addBtn.title = `Add song to "${group.name}"`;
      addBtn.textContent = '+';
      addBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openAddSongModal(group.id);
      });
      actions.appendChild(addBtn);

      const renameBtn = document.createElement('button');
      renameBtn.className = 'mini-action';
      renameBtn.title = `Rename "${group.name}"`;
      renameBtn.textContent = '✎';
      renameBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openRenameGroupModal(group.id);
      });
      actions.appendChild(renameBtn);

      if (this.groups.length > 1) {
        const delGrpBtn = document.createElement('button');
        delGrpBtn.className = 'mini-action del';
        delGrpBtn.title = `Delete group "${group.name}" (songs move to another group)`;
        delGrpBtn.textContent = '✕';
        delGrpBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this._deleteGroup(group.id);
        });
        actions.appendChild(delGrpBtn);
      }

      header.appendChild(toggleBtn);
      header.appendChild(actions);
      block.appendChild(header);

      const songsWrap = document.createElement('div');
      songsWrap.className = 'unit-songs';
      if (songs.length === 0) {
        const emptyNote = document.createElement('div');
        emptyNote.className = 'group-empty';
        emptyNote.textContent = 'No songs yet — tap + to add or move songs here.';
        songsWrap.appendChild(emptyNote);
      } else {
        for (const song of songs) {
          const stars = this.progress[song.id]?.stars || 0;
          if (stars > 0) doneCount++;
          songsWrap.appendChild(this._renderLessonRow(song, stars));
        }
      }

      block.appendChild(songsWrap);
      this.el.lessonList.appendChild(block);
    }

    this.el.overallProgress.textContent = `${doneCount} / ${allRaw.length}`;
  }

  _renderLessonRow(lesson, stars) {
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
        <div class="lesson-badge">${stars > 0 ? '✓' : escapeHtml(lesson.code)}</div>
        <div class="lesson-meta">
          <div class="lesson-name">${escapeHtml(lesson.title)}</div>
          <div class="lesson-sub">${escapeHtml(handLabel)}${lesson.artist ? ` · ${escapeHtml(lesson.artist)}` : ''}</div>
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

    const moveBtn = document.createElement('button');
    moveBtn.className = 'mini-action';
    moveBtn.title = 'Move song to another group';
    moveBtn.textContent = '⇄';
    moveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openMoveSongModal(lesson.id);
    });
    row.appendChild(moveBtn);

    if (lesson.isCustom) {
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
    const grp = this.groups.find(g => g.id === this.songGroupMap[song.id]);
    const payload = { ...song.rawJson, ...(grp ? { group: grp.name } : {}) };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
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
    delete this.songGroupMap[id];
    this._saveCustomSongs();
    this._saveSongGroupMap();
    if (this.currentLesson && this.currentLesson.id === id) {
      const fallback = this.getAllSongs()[0];
      if (fallback) this.loadLesson(fallback.id);
    }
    this._buildSidebar();
  }

  _deleteGroup(groupId) {
    if (this.groups.length <= 1) return;
    const remaining = this.groups.filter(g => g.id !== groupId);
    const fallbackGroup = remaining[0];
    for (const [songId, gid] of Object.entries(this.songGroupMap)) {
      if (gid === groupId) {
        this.songGroupMap[songId] = fallbackGroup.id;
      }
    }
    this.groups = remaining;
    this._saveGroups();
    this._saveSongGroupMap();
    this._saveCustomSongs();
    this._buildSidebar();
    this._setFeedback(`Group removed. Any songs inside were moved to "${fallbackGroup.name}".`, '');
  }

  // ---- Create / Rename Group Modal ----
  openCreateGroupModal() {
    this.groupModalMode = 'create';
    this.renamingGroupId = null;
    this.el.groupModalTitle.textContent = 'Create Song Group';
    this.el.btnConfirmGroup.textContent = 'Create Group';
    this.el.groupNameInput.value = '';
    this.el.groupModalError.classList.remove('show');
    this.el.groupModal.classList.add('show');
    setTimeout(() => this.el.groupNameInput.focus(), 40);
  }

  openRenameGroupModal(groupId) {
    const grp = this.groups.find(g => g.id === groupId);
    if (!grp) return;
    this.groupModalMode = 'rename';
    this.renamingGroupId = groupId;
    this.el.groupModalTitle.textContent = 'Rename Group';
    this.el.btnConfirmGroup.textContent = 'Save Name';
    this.el.groupNameInput.value = grp.name;
    this.el.groupModalError.classList.remove('show');
    this.el.groupModal.classList.add('show');
    setTimeout(() => this.el.groupNameInput.focus(), 40);
  }

  closeGroupModal() {
    this.el.groupModal.classList.remove('show');
  }

  _handleConfirmGroup() {
    const name = this.el.groupNameInput.value.trim();
    this.el.groupModalError.classList.remove('show');
    if (!name) {
      this.el.groupModalError.textContent = 'Please enter a group name.';
      this.el.groupModalError.classList.add('show');
      return;
    }
    const existing = this._findGroupByName(name);
    if (this.groupModalMode === 'create') {
      if (existing) {
        this.el.groupModalError.textContent = `A group named "${existing.name}" already exists.`;
        this.el.groupModalError.classList.add('show');
        return;
      }
      this.groups.push({ id: slugifyId(name), name, collapsed: false });
      this._saveGroups();
      this._buildSidebar();
      this.closeGroupModal();
      this._setFeedback(`Created group "${name}".`, 'good');
    } else {
      const target = this.groups.find(g => g.id === this.renamingGroupId);
      if (!target) return;
      if (existing && existing.id !== target.id) {
        this.el.groupModalError.textContent = `Another group named "${existing.name}" already exists.`;
        this.el.groupModalError.classList.add('show');
        return;
      }
      target.name = name;
      this._saveGroups();
      this._buildSidebar();
      this.closeGroupModal();
    }
  }

  // ---- Move Song Modal ----
  openMoveSongModal(songId) {
    const song = this.getAllSongs().find(s => s.id === songId);
    if (!song) return;
    this.movingSongId = songId;
    const currentGid = this.songGroupMap[songId];
    this.el.moveSongLabel.textContent = `Choose a group for "${song.title}":`;
    this.el.moveNewGroupInput.value = '';
    this.el.moveGroupOptions.innerHTML = '';

    for (const grp of this.groups) {
      const btn = document.createElement('button');
      btn.className = 'move-group-btn' + (grp.id === currentGid ? ' current' : '');
      btn.innerHTML = `<span>${escapeHtml(grp.name)}</span><span>${grp.id === currentGid ? 'Current ✓' : 'Move →'}</span>`;
      btn.addEventListener('click', () => {
        this._moveSongToGroup(songId, grp.id);
        this.closeMoveModal();
      });
      this.el.moveGroupOptions.appendChild(btn);
    }

    this.el.moveModal.classList.add('show');
  }

  closeMoveModal() {
    this.el.moveModal.classList.remove('show');
    this.movingSongId = null;
  }

  _moveSongToGroup(songId, groupId) {
    const grp = this.groups.find(g => g.id === groupId);
    const song = this.getAllSongs().find(s => s.id === songId);
    if (!grp || !song) return;
    this.songGroupMap[songId] = grp.id;
    song.group = grp.name;
    if (song.rawJson) song.rawJson.group = grp.name;
    grp.collapsed = false;
    this._saveGroups();
    this._saveSongGroupMap();
    this._saveCustomSongs();
    this._buildSidebar();
    this._setFeedback(`Moved "${song.title}" to "${grp.name}".`, 'good');
  }

  // ---- Add Song Modal ----
  _populateAddSongGroupSelect(preselectGroupId = null) {
    const sel = this.el.songGroupSelect;
    sel.innerHTML = '';
    for (const grp of this.groups) {
      const opt = document.createElement('option');
      opt.value = grp.id;
      opt.textContent = grp.name;
      sel.appendChild(opt);
    }
    const newOpt = document.createElement('option');
    newOpt.value = '__new__';
    newOpt.textContent = '+ Create new group...';
    sel.appendChild(newOpt);

    if (preselectGroupId && this.groups.some(g => g.id === preselectGroupId)) {
      sel.value = preselectGroupId;
    } else if (this.currentLesson && this.songGroupMap[this.currentLesson.id]) {
      sel.value = this.songGroupMap[this.currentLesson.id];
    } else if (this.groups.length > 0) {
      sel.value = this.groups[0].id;
    }
    this.el.songNewGroupInput.value = '';
    this.el.songNewGroupInput.style.display = 'none';
  }

  openAddSongModal(preselectGroupId = null) {
    this.el.modalError.classList.remove('show');
    this.el.copyStatus.textContent = '';
    this.addSongGroupTouched = Boolean(preselectGroupId);
    this._populateAddSongGroupSelect(preselectGroupId);
    this.el.songModal.classList.add('show');
  }

  closeAddSongModal() {
    this.el.songModal.classList.remove('show');
  }

  _handleSaveSongFromText(text) {
    this.el.modalError.classList.remove('show');
    try {
      const parsed = parseSongJson(text, { id: `custom-${Date.now()}`, code: '★', isCustom: true });
      let targetGroup = null;

      if (this.el.songGroupSelect.value === '__new__') {
        const newName = this.el.songNewGroupInput.value.trim();
        if (!newName) {
          throw new Error('Please enter a name for the new group (or choose an existing group).');
        }
        targetGroup = this._ensureGroupByIdOrName(null, newName);
      } else if (!this.addSongGroupTouched && parsed.group) {
        // Respect JSON's "group" field automatically if the user didn't pick a specific group
        targetGroup = this._ensureGroupByIdOrName(null, parsed.group);
      } else {
        targetGroup = this.groups.find(g => g.id === this.el.songGroupSelect.value) || this.groups[0];
      }

      targetGroup.collapsed = false;
      parsed.group = targetGroup.name;
      if (parsed.rawJson) parsed.rawJson.group = targetGroup.name;

      this.customSongs.unshift(parsed);
      this.songGroupMap[parsed.id] = targetGroup.id;
      this._saveGroups();
      this._saveSongGroupMap();
      this._saveCustomSongs();

      this.el.jsonPaste.value = '';
      this.closeAddSongModal();
      this.setFreePlayMode(false);
      this.loadLesson(parsed.id);
      this._setFeedback(`Added "${parsed.title}" to "${targetGroup.name}"! Ready to play.`, 'good');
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
      if (this.mic.active) this.mic.suppressFor(260);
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
    this.el.btnNewGroup.addEventListener('click', () => this.openCreateGroupModal());
    this.el.btnAddSong.addEventListener('click', () => this.openAddSongModal());
    this.el.btnCloseModal.addEventListener('click', () => this.closeAddSongModal());
    this.el.songModal.addEventListener('click', (e) => {
      if (e.target === this.el.songModal) this.closeAddSongModal();
    });

    this.el.songGroupSelect.addEventListener('change', () => {
      this.addSongGroupTouched = true;
      const isNew = this.el.songGroupSelect.value === '__new__';
      this.el.songNewGroupInput.style.display = isNew ? 'block' : 'none';
      if (isNew) this.el.songNewGroupInput.focus();
    });

    // Group Create/Rename modal bindings
    this.el.btnCloseGroupModal.addEventListener('click', () => this.closeGroupModal());
    this.el.btnCancelGroup.addEventListener('click', () => this.closeGroupModal());
    this.el.btnConfirmGroup.addEventListener('click', () => this._handleConfirmGroup());
    this.el.groupModal.addEventListener('click', (e) => {
      if (e.target === this.el.groupModal) this.closeGroupModal();
    });
    this.el.groupNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this._handleConfirmGroup();
    });

    // Move Song modal bindings
    this.el.btnCloseMoveModal.addEventListener('click', () => this.closeMoveModal());
    this.el.moveModal.addEventListener('click', (e) => {
      if (e.target === this.el.moveModal) this.closeMoveModal();
    });
    this.el.btnMoveNewGroup.addEventListener('click', () => {
      const name = this.el.moveNewGroupInput.value.trim();
      if (!name || !this.movingSongId) return;
      const grp = this._ensureGroupByIdOrName(null, name);
      this._moveSongToGroup(this.movingSongId, grp.id);
      this.closeMoveModal();
    });
    this.el.moveNewGroupInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.el.btnMoveNewGroup.click();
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

    this.el.btnCalibrate.addEventListener('click', () => {
      if (!this.mic.active || this.mic.calibrating) return;
      this.el.btnCalibrate.disabled = true;
      this.el.btnCalibrate.textContent = 'Quiet...';
      this._setFeedback('Calibrating room noise — stay quiet for 1 second...', '');
      this.mic.startCalibration(850, () => {
        this.el.btnCalibrate.disabled = false;
        this.el.btnCalibrate.textContent = 'Calibrate';
        this._updateThresholdMarker();
        this._setFeedback('Room calibrated! Play a key on your piano.', 'good');
      });
    });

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

    const onSensChange = (e) => this._setMicSensitivityUI(parseInt(e.target.value, 10), true);
    this.el.sensSlider.addEventListener('input', onSensChange);
    this.el.micSensSlider.addEventListener('input', onSensChange);

    this.el.btnNames.addEventListener('click', () => {
      this.showNoteNames = !this.showNoteNames;
      this.el.btnNames.classList.toggle('active', this.showNoteNames);
    });

    this.el.btnFingers.addEventListener('click', () => {
      this.showFingers = !this.showFingers;
      this.el.btnFingers.classList.toggle('active', this.showFingers);
      this._updatePromptAndStats();
    });

    this.el.btnHold.addEventListener('click', () => {
      this.holdCheckOn = !this.holdCheckOn;
      this.el.btnHold.classList.toggle('active', this.holdCheckOn);
      try { localStorage.setItem(HOLD_CHECK_KEY, this.holdCheckOn ? '1' : '0'); } catch {}
      if (!this.holdCheckOn && this.activeHold && !this.activeHold.ended) {
        const wasAdvancing = this.activeHold.advancesWait;
        this.activeHold = null;
        if (wasAdvancing) this._advanceFromEvent();
      }
      if (!this.holdCheckOn) {
        this.el.statLength.style.display = 'none';
      }
    });

    this.el.btnMetro.addEventListener('click', () => {
      this.metronomeOn = !this.metronomeOn;
      this.el.btnMetro.classList.toggle('active', this.metronomeOn);
      this.freeMetroBeatPos = 0;
      this.lastFreeMetroIdx = -1;
      if (this.metronomeOn) {
        const sec = this._getActiveSection();
        this._triggerMetronomeBeat(true, 0, sec.timeSig[0]);
      } else {
        this._clearMetroVisualLit();
      }
    });

    this.el.metroSoundSelect.addEventListener('change', (e) => {
      this.metroSound = e.target.value;
      try { localStorage.setItem(METRO_SOUND_KEY, this.metroSound); } catch {}
      if (this.metroSound !== 'silent') {
        if (this.mic.active) this.mic.suppressFor(110);
        this.synth.playClick(true, this.metroSound);
      }
    });

    this.el.btnReplay.addEventListener('click', () => this.resetLessonState(this.practiceMode === 'rhythm'));

    this.el.btnNextLesson.addEventListener('click', () => {
      const all = this.getAllSongs();
      if (!all.length) return;
      const idx = all.findIndex(l => l.id === this.currentLesson?.id);
      this.loadLesson(all[(idx + 1) % all.length].id);
    });

    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const midi = KEY_TO_MIDI[e.key.toLowerCase()];
      if (midi !== undefined) {
        if (this.mic.active) this.mic.suppressFor(260);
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

  _loadHoldCheck() {
    try {
      const v = localStorage.getItem(HOLD_CHECK_KEY);
      if (v === '0') return false;
    } catch {}
    return true;
  }

  _loadMetroSound() {
    try {
      const v = localStorage.getItem(METRO_SOUND_KEY);
      if (['woodblock', 'classic', 'beep', 'rim', 'silent'].includes(v)) return v;
    } catch {}
    return 'woodblock';
  }

  _getActiveSection() {
    if (!this.currentLesson || this.freePlayMode) {
      return { beat: 0, timeSig: [4, 4], key: 'C', bpm: this.bpm, label: '' };
    }
    const refBeat = (this.practiceMode === 'wait' && !this.isPlayingDemo)
      ? (this.currentLesson.events[this.activeIndex]?.beat ?? 0)
      : Math.max(0, this.currentBeat);
    return getSectionAtBeat(this.currentLesson, refBeat);
  }

  _getEffectiveBpm(section) {
    if (!this.currentLesson || !section) return this.bpm;
    const base = this.currentLesson.defaultBpm || 84;
    const ratio = this.bpm / base;
    return Math.max(35, Math.min(200, Math.round((section.bpm || base) * ratio)));
  }

  _updateSectionBadges(section, effectiveBpm) {
    const tsText = `${section.timeSig[0]}/${section.timeSig[1]}`;
    const keyText = this.freePlayMode ? 'Grand Staff' : formatKeyDisplay(section.key);
    const showTempo = !this.freePlayMode && this.currentLesson && section.bpm && section.bpm !== this.currentLesson.defaultBpm;
    const secLabel = section.label || (showTempo ? `♩=${effectiveBpm}` : '');
    const cacheKey = `${tsText}|${keyText}|${secLabel}`;
    if (cacheKey === this.lastSectionBadgeKey) return;
    this.lastSectionBadgeKey = cacheKey;

    this.el.activeMeterBadge.textContent = tsText;
    this.el.activeKeyBadge.textContent = keyText;
    if (secLabel) {
      this.el.activeSectionBadge.textContent = secLabel;
      this.el.activeSectionBadge.style.display = 'inline-block';
    } else {
      this.el.activeSectionBadge.style.display = 'none';
    }
    this._ensureMetroDots(section.timeSig[0]);
  }

  _ensureMetroDots(count) {
    const clamped = Math.max(1, Math.min(12, count || 4));
    if (this.renderedMetroDotCount === clamped) return;
    this.renderedMetroDotCount = clamped;
    this.el.metroBeatDots.innerHTML = '';
    for (let i = 0; i < clamped; i++) {
      const dot = document.createElement('span');
      dot.className = 'metro-dot' + (i === 0 ? ' downbeat' : '');
      dot.textContent = String(i + 1);
      this.el.metroBeatDots.appendChild(dot);
    }
  }

  _clearMetroVisualLit() {
    this.el.metroVisual.classList.remove('active');
    for (const dot of this.el.metroBeatDots.children) {
      dot.classList.remove('lit');
    }
    this.el.metroPendulumDot.style.left = '50%';
    this.el.staffCard.classList.remove('beat-flash', 'beat-flash-accent');
  }

  _updateMetroVisual(beatsPerBar, activeBeatIdx, beatPhase01, isRunning) {
    this._ensureMetroDots(beatsPerBar);
    this.el.metroVisual.classList.toggle('active', isRunning);
    if (!isRunning) {
      this._clearMetroVisualLit();
      return;
    }
    const dots = this.el.metroBeatDots.children;
    for (let i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('lit', i === activeBeatIdx);
    }
    // Smooth pendulum sweep left-to-right on alternating beats
    const swing = Math.sin((beatPhase01 * Math.PI) + (activeBeatIdx % 2 === 1 ? Math.PI : 0));
    const pct = 50 + swing * 38;
    this.el.metroPendulumDot.style.left = `${pct.toFixed(1)}%`;
  }

  _triggerMetronomeBeat(accent, beatIdx, beatsPerBar, playAudio = true) {
    this._ensureMetroDots(beatsPerBar);
    this.el.metroVisual.classList.add('active');
    const dots = this.el.metroBeatDots.children;
    for (let i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('lit', i === beatIdx);
    }

    this.el.staffCard.classList.remove('beat-flash', 'beat-flash-accent');
    this.el.staffCard.classList.add(accent ? 'beat-flash-accent' : 'beat-flash');
    if (this.metroFlashTimer) clearTimeout(this.metroFlashTimer);
    this.metroFlashTimer = setTimeout(() => {
      this.el.staffCard.classList.remove('beat-flash', 'beat-flash-accent');
    }, 110);

    if (playAudio && this.metroSound !== 'silent') {
      if (this.mic.active) this.mic.suppressFor(110);
      this.synth.playClick(accent, this.metroSound);
    }
  }

  async toggleMic() {
    if (this.mic.active) {
      this.mic.stop();
      this.el.btnMic.classList.remove('mic-on');
      this.el.btnMic.classList.add('primary');
      this.el.micLabel.textContent = 'Enable Mic';
      this.el.micMeterFill.style.width = '0%';
      this.el.micLevelFill.style.width = '0%';
      this.el.micHeardNote.textContent = '—';
      this.el.micBar.classList.remove('show');
      this._setFeedback('Microphone paused — tap on-screen keys or re-enable mic.', '');
      return;
    }

    try {
      this.el.micLabel.textContent = 'Connecting...';
      // Share a single AudioContext with PianoSynth so iPad Safari never fights over dual contexts
      const sharedCtx = this.synth.ensureContext();
      await this.mic.start(sharedCtx);
      this.el.btnMic.classList.remove('primary');
      this.el.btnMic.classList.add('mic-on');
      this.el.micLabel.textContent = 'Listening';
      this.el.micBar.classList.add('show');
      this._updateThresholdMarker();
      this._setFeedback('Microphone active! Play your piano (or tap Calibrate if your room is noisy).', 'good');
    } catch (err) {
      this.el.micLabel.textContent = 'Enable Mic';
      this.el.micBar.classList.remove('show');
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
      this.el.lessonTip.textContent = 'Tip: Place your tablet on the music stand, tap Calibrate, and watch the green meter cross the amber line when you play.';
      this._setFeedback(
        this.mic.active ? 'Listening to your piano — play any note!' : 'Tap "Enable Mic" above to test your acoustic piano, or tap the keys below.',
        ''
      );
      this.el.statProgress.textContent = 'Free Play';
      this.el.statAccuracy.textContent = 'A1 – C7 range';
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
    const firstSec = getSectionAtBeat(this.currentLesson, 0);
    const countInBeats = firstSec.timeSig[0];
    const countInQ = countInBeats * getBeatUnitQuarters(firstSec.timeSig);
    this.currentBeat = startRhythm ? -countInQ : 0;
    this.wrongAttempts = 0;
    this.hitsCount = 0;
    this.completed = false;
    this.recentChordHits.clear();
    this.lastMetroTickKey = null;
    this.rhythmRunning = startRhythm;
    this.countInBeatsLeft = startRhythm ? countInBeats : 0;
    this.lastHitTime = 0;
    this.lastHitMidis = [];
    this.lastWrongMicKey = null;
    this.lastSectionBadgeKey = '';
    this.activeHold = null;
    this.holdResults = {};
    this.timingStats = { perfect: 0, good: 0, early: 0, late: 0, totalAbsMs: 0, count: 0 };
    this.lengthStats = { good: 0, short: 0, long: 0, count: 0 };
    this.judgement = null;
    this.el.statTiming.style.display = 'none';
    this.el.statLength.style.display = 'none';

    this.el.completeOverlay.classList.remove('show');
    this.el.countinOverlay.classList.toggle('show', startRhythm);
    if (startRhythm) this.el.countinOverlay.textContent = String(countInBeats);
    this._updateSectionBadges(firstSec, this._getEffectiveBpm(firstSec));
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

    const preferFlat = isFlatKey(ev.key || this.currentLesson.key);
    const noteText = ev.notes.map(m => midiToDisplayName(m, preferFlat)).join(' + ');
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

  _getNextPlayableIndex(fromIdx) {
    let nextIdx = fromIdx + 1;
    while (nextIdx < this.currentLesson.events.length && this.currentLesson.events[nextIdx].isRest) nextIdx++;
    return nextIdx;
  }

  _setJudgement(text, subtext = '', tone = 'perfect') {
    this.judgement = { text, subtext, tone, alpha: 1.45 };
  }

  _evaluateTiming(ev) {
    const sec = getSectionAtBeat(this.currentLesson, ev.beat);
    const effBpm = this._getEffectiveBpm(sec);
    const qPerSec = effBpm / 60;
    const diffBeats = this.currentBeat - ev.beat;
    const diffMs = Math.round((diffBeats / qPerSec) * 1000);
    const absMs = Math.abs(diffMs);
    const signStr = `${diffMs >= 0 ? '+' : ''}${diffMs}ms`;

    this.timingStats.count++;
    this.timingStats.totalAbsMs += absMs;

    let label;
    let tone;
    if (absMs <= 95) {
      this.timingStats.perfect++;
      label = 'Perfect!';
      tone = 'perfect';
    } else if (absMs <= 195) {
      this.timingStats.good++;
      label = diffMs < 0 ? 'Good (Early)' : 'Good (Late)';
      tone = 'good';
    } else {
      if (diffMs < 0) this.timingStats.early++;
      else this.timingStats.late++;
      label = diffMs < 0 ? 'Early' : 'Late';
      tone = 'warn';
    }

    this.el.statTiming.textContent = `Timing: ${label} (${signStr})`;
    this.el.statTiming.className = `judge-pill ${tone}`;
    this.el.statTiming.style.display = 'inline-block';
    this._setJudgement(label, signStr, tone);
  }

  _startHold(ev, eventIndex, source, advancesWait) {
    const sec = getSectionAtBeat(this.currentLesson, ev.beat);
    const effBpm = this._getEffectiveBpm(sec);
    const targetSec = Math.max(0.18, ev.duration / (effBpm / 60));
    const m = (source === 'mic' && this.mic.active) ? this.mic.measureNotes(ev.notes) : null;

    this.activeHold = {
      eventIndex,
      durationBeats: ev.duration,
      notes: ev.notes.slice(),
      source,
      startTime: performance.now(),
      targetSec,
      heldSec: 0,
      peakDb: m ? m.avgDb : -50,
      prevDb: m ? m.avgDb : -50,
      dropStreak: 0,
      advancesWait,
      ended: false
    };

    if (advancesWait) {
      const preferFlat = isFlatKey(ev.key || this.currentLesson.key);
      const noteText = ev.notes.map(n => midiToDisplayName(n, preferFlat)).join(' + ');
      this._setFeedback(`Hold ${noteText}... (${targetSec.toFixed(1)}s)`, 'good');
    }
  }

  _updateActiveHold(now, dt, micRes) {
    const hold = this.activeHold;
    if (!hold || hold.ended) return;

    hold.heldSec += dt;
    const ratio = hold.heldSec / Math.max(0.08, hold.targetSec);

    // Check whether the note is still being held / sustained
    let stillHolding = true;
    if (hold.source === 'keyboard') {
      stillHolding = hold.notes.every(m => this.pressedKeys.has(m));
    } else if (hold.source === 'mic' && this.mic.active) {
      const m = this.mic.measureNotes(hold.notes);
      if (!m || !micRes) {
        stillHolding = false;
      } else {
        // Track initial peak during first 140ms of attack
        if (hold.heldSec < 0.14 && m.avgDb > hold.peakDb) {
          hold.peakDb = m.avgDb;
        }
        const sharpDamperDrop = hold.heldSec > 0.08 && (m.avgDb < hold.prevDb - 8.0);
        const softDrop = hold.heldSec > 0.08 && (
          m.minSnr < 4.8 ||
          m.avgDb < hold.peakDb - 18.5 ||
          micRes.rms < micRes.threshold * 0.62
        );

        if (sharpDamperDrop) {
          hold.dropStreak = 2;
        } else if (softDrop) {
          hold.dropStreak++;
        } else {
          hold.dropStreak = 0;
        }
        hold.prevDb = hold.prevDb * 0.45 + m.avgDb * 0.55;
        stillHolding = hold.dropStreak < 2;
      }
    }

    if (hold.advancesWait) {
      const pct = Math.min(100, Math.round(ratio * 100));
      const preferFlat = isFlatKey(this.currentLesson?.events[hold.eventIndex]?.key || this.currentLesson?.key);
      const noteText = hold.notes.map(n => midiToDisplayName(n, preferFlat)).join(' + ');
      this._setFeedback(`Holding ${noteText}: ${pct}% (${hold.heldSec.toFixed(1)}s / ${hold.targetSec.toFixed(1)}s)`, 'good');

      // Wait Mode completes smoothly as soon as >= 84% of target length is held
      if (ratio >= 0.84) {
        this._finalizeActiveHold('completed-wait');
        return;
      }
      if (!stillHolding && hold.heldSec >= 0.05) {
        this._finalizeActiveHold('released');
        return;
      }
    } else {
      // Play-Along mode: check release or over-hold
      const isLastNote = this._getNextPlayableIndex(hold.eventIndex) >= this.currentLesson.events.length;
      const maxRatio = hold.durationBeats <= 0.5 ? 1.85 : 1.48;
      if (!stillHolding && hold.heldSec >= 0.05) {
        this._finalizeActiveHold('released');
      } else if (!isLastNote && ratio >= maxRatio) {
        this._finalizeActiveHold('overheld');
      } else if (isLastNote && ratio >= 1.0) {
        this._finalizeActiveHold('completed-last');
      }
    }
  }

  _finalizeActiveHold(reason) {
    const hold = this.activeHold;
    if (!hold || hold.ended) return;
    hold.ended = true;

    const rawRatio = hold.heldSec / Math.max(0.08, hold.targetSec);
    const displayRatio = reason === 'completed-wait' ? Math.max(1.0, rawRatio) : rawRatio;
    const isShortNote = hold.durationBeats <= 0.5;
    const minGood = hold.advancesWait ? 0.62 : (isShortNote ? 0.45 : 0.65);
    const maxGood = isShortNote ? 1.75 : 1.38;

    let grade;
    let label;
    let tone;
    if (reason === 'completed-wait' || reason === 'completed-last' || (displayRatio >= minGood && displayRatio <= maxGood)) {
      grade = 'good';
      label = 'Good Hold';
      tone = 'perfect';
      this.lengthStats.good++;
    } else if (displayRatio < minGood) {
      grade = 'short';
      label = 'Short';
      tone = 'warn';
      this.lengthStats.short++;
    } else {
      grade = 'long';
      label = 'Long';
      tone = 'good';
      this.lengthStats.long++;
    }
    this.lengthStats.count++;

    const pct = Math.round(displayRatio * 100);
    this.holdResults[hold.eventIndex] = {
      ratio: displayRatio,
      grade,
      heldSec: hold.heldSec,
      targetSec: hold.targetSec
    };

    this.el.statLength.textContent = `Hold: ${label} (${pct}%)`;
    this.el.statLength.className = `judge-pill ${tone}`;
    this.el.statLength.style.display = 'inline-block';

    // Show floating callout in Wait Mode (or in Play-Along when short/long or clean hold)
    if (hold.advancesWait || grade !== 'good') {
      this._setJudgement(grade === 'good' ? 'Good Hold!' : grade === 'short' ? 'Too Short' : 'Held Long', `${pct}%`, tone);
    }

    const shouldAdvanceWait = hold.advancesWait;
    const heldNotes = hold.notes;
    this.activeHold = null;

    if (shouldAdvanceWait) {
      // Re-sync mic trigger lock right at advance time so the tail of this note can't trigger a repeated next note
      if (this.mic.active) {
        this.mic.notifyNoteTriggered(heldNotes);
      }
      this.lastHitTime = performance.now();
      this._advanceFromEvent();
    }
  }

  _findRestAtBeat(beat) {
    if (!this.currentLesson) return null;
    const events = this.currentLesson.events;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev.isRest && beat >= ev.beat && beat < ev.beat + ev.duration) {
        return { index: i, ev };
      }
    }
    return null;
  }

  _updateRestsProgress(checkOverhold = false) {
    if (!this.currentLesson) return;
    const events = this.currentLesson.events;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev.isRest) continue;
      if (this.currentBeat >= ev.beat && this.currentBeat < ev.beat + ev.duration) {
        if (this.statuses[i] !== 'missed') {
          this.statuses[i] = 'active';
        }
        // If a previous note is still being held well into this rest, finalize it as too long
        if (checkOverhold && this.activeHold && !this.activeHold.ended && !this.activeHold.advancesWait) {
          const restGrace = Math.min(0.42, ev.duration * 0.6);
          if (this.currentBeat >= ev.beat + restGrace) {
            this._finalizeActiveHold('overheld');
          }
        }
      } else if (this.currentBeat >= ev.beat + ev.duration) {
        if (this.statuses[i] === 'pending' || this.statuses[i] === 'active') {
          this.statuses[i] = 'hit';
        }
      }
    }
  }

  _flagRestViolation(restEntry, midi) {
    if (!restEntry) return;
    const { index } = restEntry;
    if (this.statuses[index] === 'missed') return;
    this.statuses[index] = 'missed';
    this.liveWrongFlash = 0.85;
    if (midi != null) this._flashKey(midi, 'wrong', 260);
    this._setJudgement('Rest!', 'Keep quiet', 'warn');
  }

  _advanceFromEvent() {
    if (!this.currentLesson || this.completed) return;
    const prevIdx = this.activeIndex;
    const nextIdx = this._getNextPlayableIndex(prevIdx);
    const crossedRest = this.currentLesson.events.slice(prevIdx + 1, nextIdx).some(e => e.isRest);
    if (this.practiceMode === 'wait') {
      for (let i = prevIdx + 1; i < nextIdx; i++) {
        if (this.currentLesson.events[i]?.isRest && this.statuses[i] === 'pending') {
          this.statuses[i] = 'hit';
        }
      }
    }
    if (nextIdx >= this.currentLesson.events.length) {
      this._finishLesson();
    } else {
      this.activeIndex = nextIdx;
      this._updatePromptAndStats();
      if (this.practiceMode === 'wait' && crossedRest && !this.isPlayingDemo) {
        const curText = this.el.feedbackMsg.textContent;
        this._setFeedback(`Rest (lift hands), then ${curText}`, '');
      }
    }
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

    // In Wait Mode while holding the current note: if user already presses the NEXT different note, finish hold & continue!
    if (this.activeHold && this.activeHold.advancesWait && !this.activeHold.ended) {
      const nextIdx = this._getNextPlayableIndex(this.activeIndex);
      const nextEv = nextIdx < this.currentLesson.events.length ? this.currentLesson.events[nextIdx] : null;
      if (nextEv && !nextEv.isRest && nextEv.notes.includes(midi) && !this.activeHold.notes.includes(midi)) {
        this._finalizeActiveHold('next-note');
      } else {
        return;
      }
    }

    const ev = this.currentLesson.events[this.activeIndex];
    if (!ev || ev.isRest) return;
    if (this.practiceMode === 'rhythm' && !this._isInPlayAlongWindow(ev)) {
      // Check if user played during the middle of a rest interval
      const restEntry = this._findRestAtBeat(this.currentBeat);
      if (restEntry) {
        const { ev: rEv } = restEntry;
        const margin = Math.min(0.16, rEv.duration * 0.25);
        if (this.currentBeat >= rEv.beat + margin && this.currentBeat <= rEv.beat + rEv.duration - margin) {
          this._flagRestViolation(restEntry, midi);
        }
      }
      return;
    }

    const now = performance.now();
    if (ev.notes.length === 1) {
      if (midi === ev.notes[0]) {
        this._registerHit(ev, source);
      } else if (source === 'keyboard') {
        this._registerWrong(midi, ev.notes[0]);
      }
    } else {
      if (ev.notes.includes(midi)) {
        this.recentChordHits.set(midi, now);
        this._flashKey(midi, 'hit', 320);
        const chordWindowMs = source === 'mic' ? 620 : 480;
        const allSatisfied = ev.notes.every(
          n => this.pressedKeys.has(n) || (this.recentChordHits.has(n) && (now - this.recentChordHits.get(n)) < chordWindowMs)
        );
        if (allSatisfied) {
          this.recentChordHits.clear();
          this._registerHit(ev, source);
        } else {
          const preferFlat = isFlatKey(ev.key || this.currentLesson.key);
          const remaining = ev.notes.filter(n => !this.recentChordHits.has(n) || (now - this.recentChordHits.get(n)) >= chordWindowMs);
          this._setFeedback(`Good! Now also press ${remaining.map(m => midiToDisplayName(m, preferFlat)).join(' + ')}`, '');
        }
      } else if (source === 'keyboard') {
        this._registerWrong(midi, ev.notes[0]);
      }
    }
  }

  _isInPlayAlongWindow(ev) {
    const earlyBound = ev.beat - 0.58;
    const nextIdx = this._getNextPlayableIndex(this.activeIndex);
    const nextEv = nextIdx < this.currentLesson.events.length ? this.currentLesson.events[nextIdx] : null;
    const lateBound = nextEv
      ? Math.min(ev.beat + Math.max(0.58, ev.duration * 0.85), (ev.beat + nextEv.beat) * 0.5 + 0.28)
      : ev.beat + 0.85;
    return this.currentBeat >= earlyBound && this.currentBeat <= lateBound;
  }

  _registerHit(ev, source = 'mic') {
    // Finalize any still-running background hold from the previous note
    if (this.activeHold && !this.activeHold.ended) {
      this._finalizeActiveHold('next-note');
    }

    const hitIndex = this.activeIndex;
    this.statuses[hitIndex] = 'hit';
    this.hitsCount++;
    this.lastHitTime = performance.now();
    this.lastHitMidis = ev.notes.slice();
    this.lastWrongMicKey = null;
    this.recentChordHits.clear();

    if (this.mic.active) {
      this.mic.notifyNoteTriggered(ev.notes);
    }

    if (this.practiceMode === 'rhythm') {
      this._evaluateTiming(ev);
    }

    ev.notes.forEach(m => this._flashKey(m, 'hit', 300));

    if (this.holdCheckOn) {
      if (this.practiceMode === 'wait') {
        // Wait Mode + Hold Check: hold this note before advancing
        this._startHold(ev, hitIndex, source, true);
      } else {
        // Play-Along + Hold Check: advance playhead immediately and measure hold in background
        this._startHold(ev, hitIndex, source, false);
        this._advanceFromEvent();
      }
    } else {
      this._advanceFromEvent();
    }
  }

  _registerWrong(playedMidi, targetMidi) {
    this.wrongAttempts++;
    this.liveWrongFlash = 1.0;
    this._flashKey(playedMidi, 'wrong', 320);
    const sec = this._getActiveSection();
    const preferFlat = isFlatKey(sec.key);
    const dir = playedMidi > targetMidi ? 'lower (move left)' : 'higher (move right)';
    this._setFeedback(`Heard ${midiToDisplayName(playedMidi, preferFlat)} — try ${dir} to ${midiToDisplayName(targetMidi, preferFlat)}`, 'warn');
    const attempts = this.hitsCount + this.wrongAttempts;
    this.el.statAccuracy.textContent = `Accuracy: ${Math.round((this.hitsCount / Math.max(1, attempts)) * 100)}%`;
  }

  _finishLesson() {
    if (this.activeHold && !this.activeHold.ended) {
      this._finalizeActiveHold('completed-last');
    }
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

    const parts = [`Pitch: ${this.hitsCount}/${total} (${accuracy}%)`];
    if (this.timingStats.count > 0) {
      const avgMs = Math.round(this.timingStats.totalAbsMs / this.timingStats.count);
      parts.push(`Timing: ${this.timingStats.perfect} Perfect · avg ±${avgMs}ms`);
    }
    if (this.lengthStats.count > 0) {
      const lenPct = Math.round((this.lengthStats.good / this.lengthStats.count) * 100);
      parts.push(`Length: ${lenPct}% good (${this.lengthStats.short} short, ${this.lengthStats.long} long)`);
    }

    this.el.completeStars.textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
    this.el.completeTitle.textContent = stars === 3 ? 'Bravo! Mastered!' : 'Song Complete!';
    this.el.completeSummary.textContent = parts.join('  |  ');
    this.el.completeOverlay.classList.add('show');
    this._setFeedback('Song complete! Ready for the next one.', 'good');
    this._updateKeyboardTargets([]);
  }

  _loop(now) {
    const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;
    if (this.liveWrongFlash > 0) this.liveWrongFlash = Math.max(0, this.liveWrongFlash - dt * 3.5);
    if (this.judgement) {
      this.judgement.alpha -= dt * 1.35;
      if (this.judgement.alpha <= 0) this.judgement = null;
    }

    const activeSection = this._getActiveSection();
    const effectiveBpm = this._getEffectiveBpm(activeSection);
    this._updateSectionBadges(activeSection, effectiveBpm);

    let micRes = null;
    if (this.mic.active) {
      const res = this.mic.analyze();
      micRes = res;
      const meterPct = this._rmsToMeterPct(res.rms);
      this.el.micMeterFill.style.width = `${meterPct}%`;
      this.el.micLevelFill.style.width = `${meterPct}%`;
      this.el.micLevelFill.classList.toggle('above', res.rms >= res.threshold);
      this._updateThresholdMarker();

      const preferFlat = !this.freePlayMode && isFlatKey(activeSection.key);
      if (res.midi !== null) {
        this.liveMidi = res.midi;
        this.el.micHeardNote.textContent = midiToDisplayName(res.midi, preferFlat);
        if (this.freePlayMode) {
          this.el.tunerNoteName.textContent = midiToDisplayName(res.midi, false);
          this.el.tunerFreq.textContent = `${res.freq.toFixed(1)} Hz (${res.cents >= 0 ? '+' : ''}${res.cents}¢)`;
          this.el.tunerNeedle.style.left = `${50 + Math.max(-50, Math.min(50, res.cents))}%`;
          this.el.tunerNeedle.style.background = Math.abs(res.cents) <= 10 ? '#16A34A' : '#D97706';
        }
      } else {
        this.el.micHeardNote.textContent = '—';
        if (this.pressedKeys.size === 0) {
          this.liveMidi = null;
        }
        if (res.rms < res.threshold) {
          this.lastWrongMicKey = null;
        }
      }

      if (this.freePlayMode) {
        if (res.isNewOnset && res.midi !== null) {
          this.handleNoteInput(res.midi, 'mic');
        }
      } else if (this.currentLesson && !this.completed && !this.isPlayingDemo && !(this.practiceMode === 'rhythm' && this.countInBeatsLeft > 0)) {
        const holdingInWait = this.activeHold && this.activeHold.advancesWait && !this.activeHold.ended;

        if (holdingInWait) {
          // If the player moves smoothly (legato) to the next DIFFERENT note before hold completes, finish hold & catch it
          if (res.isNewOnset && res.midi !== null && this.activeHold.heldSec >= 0.14 && !this.activeHold.notes.includes(res.midi)) {
            const nextIdx = this._getNextPlayableIndex(this.activeIndex);
            const nextEv = nextIdx < this.currentLesson.events.length ? this.currentLesson.events[nextIdx] : null;
            if (nextEv && !nextEv.isRest && nextEv.notes.includes(res.midi)) {
              this.handleNoteInput(res.midi, 'mic');
            }
          }
        } else {
          const ev = this.currentLesson.events[this.activeIndex];
          const inBeatWindow = this.practiceMode !== 'rhythm' || (ev && this._isInPlayAlongWindow(ev));

          if (ev && !ev.isRest && inBeatWindow) {
            let hitRegistered = false;
            const sameAsLast = ev.notes.length === this.lastHitMidis.length
              && ev.notes.every((m, idx) => m === this.lastHitMidis[idx]);
            const repeatGapMs = Math.max(200, Math.min(300, (60000 / Math.max(50, effectiveBpm)) * 0.30));

            // 1. Primary YIN onset match (single notes & arpeggiated chords)
            if (res.isNewOnset && res.midi !== null) {
              if (ev.notes.includes(res.midi) && !(sameAsLast && (now - this.lastHitTime) < repeatGapMs)) {
                this.handleNoteInput(res.midi, 'mic');
                hitRegistered = true;
              }
            }

            // 2. Hybrid spectral target match (handles legato overlap, sustain bleed, repeated strikes & chords)
            if (!hitRegistered && (res.rms >= res.threshold || res.rmsFast >= res.threshold)) {
              const minGapMs = ev.notes.length >= 2 ? 250 : (sameAsLast ? repeatGapMs : 100);

              if ((now - this.lastHitTime) > minGapMs) {
                if (ev.notes.length >= 2) {
                  if ((now - this.lastChordMicTrigger > 300) && this.mic.checkTargetMatch(ev.notes, { requireFreshAttack: true, isRepeat: sameAsLast })) {
                    this.lastChordMicTrigger = now;
                    this._registerHit(ev, 'mic');
                    hitRegistered = true;
                  }
                } else {
                  if (this.mic.checkTargetMatch(ev.notes, { requireFreshAttack: true, isRepeat: sameAsLast })) {
                    this._registerHit(ev, 'mic');
                    hitRegistered = true;
                  }
                }
              }
            }

            // 3. Debounced wrong-note feedback (only after steady pitch + post-hit cooldown + target not ringing)
            if (!hitRegistered && res.midi !== null && res.stableCount >= 4 && res.confidence >= 0.76) {
              const isTarget = ev.notes.includes(res.midi);
              const isPreviousNote = this.lastHitMidis.includes(res.midi) && (now - this.lastHitTime < 550);
              const pastCooldown = (now - this.lastHitTime) > 280;
              const targetAbsent = !ev.notes.some(n => this.mic.isNotePresentSpectrally(n));
              const wrongKey = `${this.activeIndex}:${res.midi}`;

              if (!isTarget && !isPreviousNote && pastCooldown && targetAbsent && this.lastWrongMicKey !== wrongKey) {
                this.lastWrongMicKey = wrongKey;
                this._registerWrong(res.midi, ev.notes[0]);
              }
            }
          } else if (this.practiceMode === 'rhythm' && res.isNewOnset && res.midi !== null && (now - this.lastHitTime) > 260) {
            // Fresh mic strike during a rest interval outside the next note's window
            const restEntry = this._findRestAtBeat(this.currentBeat);
            if (restEntry) {
              const { ev: rEv } = restEntry;
              const margin = Math.min(0.18, rEv.duration * 0.25);
              if (this.currentBeat >= rEv.beat + margin && this.currentBeat <= rEv.beat + rEv.duration - margin) {
                this._flagRestViolation(restEntry, res.midi);
              }
            }
          }
        }
      }
    } else if (this.pressedKeys.size === 0 && !this.freePlayMode) {
      this.liveMidi = null;
    }

    // Update active note duration (Hold) tracker every frame (works for both mic & keyboard)
    if (this.activeHold && !this.activeHold.ended && !this.completed && !this.freePlayMode && !this.isPlayingDemo) {
      this._updateActiveHold(now, dt, micRes);
    }

    const quartersPerSec = effectiveBpm / 60;
    const beatUnitQ = getBeatUnitQuarters(activeSection.timeSig);
    const beatsPerBar = activeSection.timeSig[0];
    let metroDrivenByRhythm = false;

    if (this.currentLesson) {
      if (this.isPlayingDemo) {
        this.currentBeat += dt * quartersPerSec;
        this._updateRestsProgress(false);
        const events = this.currentLesson.events;
        for (let i = 0; i < events.length; i++) {
          const ev = events[i];
          if (!ev.isRest && !this.demoPlayedSet.has(i) && this.currentBeat >= ev.beat) {
            this.demoPlayedSet.add(i);
            this.activeIndex = i;
            this.statuses[i] = 'hit';
            this.synth.playChord(ev.notes, (ev.duration / quartersPerSec) * 0.9, 0.72);
            ev.notes.forEach(m => this._flashKey(m, 'hit', Math.max(200, (ev.duration / quartersPerSec) * 700)));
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
          metroDrivenByRhythm = true;
          this.currentBeat += dt * quartersPerSec;
          this._updateRestsProgress(true);

          if (this.currentBeat < 0) {
            const ciBeatUnit = getBeatUnitQuarters(this.currentLesson.timeSig);
            const ciCount = this.currentLesson.timeSig[0];
            const ciPos = (this.currentBeat + ciCount * ciBeatUnit) / ciBeatUnit;
            const ciIdx = Math.max(0, Math.min(ciCount - 1, Math.floor(ciPos)));
            const left = ciCount - ciIdx;
            const tickKey = `ci:${ciIdx}`;
            if (tickKey !== this.lastMetroTickKey) {
              this.lastMetroTickKey = tickKey;
              this.countInBeatsLeft = left;
              this.el.countinOverlay.textContent = String(left);
              this._triggerMetronomeBeat(ciIdx === 0, ciIdx, ciCount, true);
            }
            this._updateMetroVisual(ciCount, ciIdx, ciPos - Math.floor(ciPos), true);
          } else {
            this.countInBeatsLeft = 0;
            this.el.countinOverlay.classList.remove('show');
            const sec = getSectionAtBeat(this.currentLesson, this.currentBeat);
            const secBeatUnit = getBeatUnitQuarters(sec.timeSig);
            const secBarBeats = sec.timeSig[0];
            const beatsInSec = (this.currentBeat - sec.beat) / secBeatUnit;
            const secBeatInt = Math.floor(beatsInSec);
            const beatInBar = ((secBeatInt % secBarBeats) + secBarBeats) % secBarBeats;
            const phase = beatsInSec - secBeatInt;
            const tickKey = `s:${sec.beat}:${secBeatInt}`;
            if (tickKey !== this.lastMetroTickKey) {
              this.lastMetroTickKey = tickKey;
              this._triggerMetronomeBeat(beatInBar === 0, beatInBar, secBarBeats, this.metronomeOn);
            }
            this._updateMetroVisual(secBarBeats, beatInBar, phase, true);
          }

          const ev = this.currentLesson.events[this.activeIndex];
          if (ev && !ev.isRest) {
            const nextIdx = this._getNextPlayableIndex(this.activeIndex);
            const nextEv = nextIdx < this.currentLesson.events.length ? this.currentLesson.events[nextIdx] : null;
            const missAfter = nextEv
              ? Math.min(ev.beat + Math.max(0.58, ev.duration * 0.85), (ev.beat + nextEv.beat) * 0.5 + 0.28)
              : ev.beat + 0.85;
            if (this.currentBeat > missAfter) {
              this.statuses[this.activeIndex] = 'missed';
              this.wrongAttempts++;
              this._setJudgement('Miss', '', 'miss');
              this._advanceFromEvent();
            }
          }
        }
      }
    }

    // Standalone audio + visual metronome in Wait Mode, Demo, or Free Play when toggled ON
    if (!metroDrivenByRhythm) {
      if (this.metronomeOn) {
        const ticksPerSec = quartersPerSec / beatUnitQ;
        this.freeMetroBeatPos += dt * ticksPerSec;
        const idx = Math.floor(this.freeMetroBeatPos);
        const beatInBar = idx % beatsPerBar;
        const phase = this.freeMetroBeatPos - idx;
        if (idx !== this.lastFreeMetroIdx) {
          this.lastFreeMetroIdx = idx;
          this._triggerMetronomeBeat(beatInBar === 0, beatInBar, beatsPerBar, true);
        }
        this._updateMetroVisual(beatsPerBar, beatInBar, phase, true);
      } else {
        this._updateMetroVisual(beatsPerBar, -1, 0, false);
      }
    }

    this.staff.render({
      clef: this.currentLesson?.clef || 'treble',
      key: this.currentLesson?.key || 'C',
      timeSig: this.currentLesson?.timeSig || [4, 4],
      barlines: this.currentLesson?.barlines || [],
      events: this.currentLesson?.events || [],
      statuses: this.statuses,
      currentBeat: this.currentBeat,
      activeIndex: this.activeIndex,
      showNoteNames: this.showNoteNames,
      showFingers: this.showFingers,
      liveMidi: this.liveMidi,
      liveWrongFlash: this.liveWrongFlash,
      freePlayMode: this.freePlayMode,
      holdCheckOn: this.holdCheckOn,
      activeHold: this.activeHold,
      holdResults: this.holdResults,
      judgement: this.judgement
    });

    requestAnimationFrame((t) => this._loop(t));
  }
}

window.addEventListener('DOMContentLoaded', () => new KeyCraftApp());
