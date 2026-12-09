// Musical constants, MIDI utilities, key signatures, song JSON parser/validator, and AI prompt generator

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const DISPLAY_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const DISPLAY_NAMES_FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

const PC_TO_DIATONIC_SHARP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const PC_TO_DIATONIC_FLAT  = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
const PC_IS_ACCIDENTAL = [false, true, false, true, false, false, true, false, true, false, true, false];

// Key signatures: positive = # of sharps, negative = # of flats
export const KEY_SIGNATURES = {
  'C': 0,  'Am': 0,
  'G': 1,  'Em': 1,
  'D': 2,  'Bm': 2,
  'A': 3,  'F#m': 3,
  'E': 4,  'C#m': 4,
  'B': 5,  'G#m': 5,
  'F#': 6, 'D#m': 6,
  'F': -1,  'Dm': -1,
  'Bb': -2, 'Gm': -2,
  'Eb': -3, 'Cm': -3,
  'Ab': -4, 'Fm': -4,
  'Db': -5, 'Bbm': -5,
  'Gb': -6, 'Ebm': -6
};

export function normalizeKeyName(rawKey) {
  if (!rawKey || typeof rawKey !== 'string') return 'C';
  let s = rawKey.trim()
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .replace(/\s*major$/i, '')
    .replace(/\s*minor$/i, 'm')
    .replace(/\s*min$/i, 'm')
    .replace(/\s*maj$/i, '')
    .trim();
  if (!s) return 'C';
  s = s[0].toUpperCase() + s.slice(1);
  return Object.prototype.hasOwnProperty.call(KEY_SIGNATURES, s) ? s : 'C';
}

export function getKeySignatureCount(keyName) {
  const norm = normalizeKeyName(keyName);
  return KEY_SIGNATURES[norm] ?? 0;
}

export function isFlatKey(keyName) {
  return getKeySignatureCount(keyName) < 0;
}

export function formatKeyDisplay(keyName) {
  const norm = normalizeKeyName(keyName);
  const isMinor = norm.endsWith('m');
  const root = (isMinor ? norm.slice(0, -1) : norm)
    .replace(/#/g, '♯')
    .replace(/b/g, '♭');
  return isMinor ? `${root} minor` : `${root} Major`;
}

export function midiToName(midi) {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[midi % 12]}${octave}`;
}

export function midiToDisplayName(midi, preferFlat = false) {
  const octave = Math.floor(midi / 12) - 1;
  const arr = preferFlat ? DISPLAY_NAMES_FLAT : DISPLAY_NAMES;
  return `${arr[midi % 12]}${octave}`;
}

export function midiToShortName(midi, preferFlat = false) {
  const arr = preferFlat ? DISPLAY_NAMES_FLAT : DISPLAY_NAMES;
  return arr[midi % 12];
}

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidiFloat(freq) {
  return 69 + 12 * Math.log2(freq / 440);
}

export function midiToDiatonicStep(midi, preferFlat = false) {
  const octave = Math.floor(midi / 12) - 1;
  const map = preferFlat ? PC_TO_DIATONIC_FLAT : PC_TO_DIATONIC_SHARP;
  return octave * 7 + map[midi % 12];
}

export function isMidiSharp(midi) {
  return PC_IS_ACCIDENTAL[midi % 12];
}

export function nameToMidi(name) {
  if (typeof name === 'number' && Number.isFinite(name)) {
    return Math.round(name);
  }
  const match = /^([A-Ga-g])(#|♯|b|♭)?(-?\d)$/.exec(String(name).trim());
  if (!match) {
    throw new Error(`Invalid note "${name}". Expected format like C4, F#4, or Bb3.`);
  }
  const letter = match[1].toUpperCase();
  const accidental = match[2] || '';
  const octave = parseInt(match[3], 10);
  const baseMap = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let pc = baseMap[letter];
  if (accidental === '#' || accidental === '♯') pc += 1;
  if (accidental === 'b' || accidental === '♭') pc -= 1;
  return (octave + 1) * 12 + pc;
}

/**
 * Cleans up common AI-output and mobile copy-paste glitches before JSON.parse:
 * - Strips ```json fences and surrounding prose
 * - Converts curly quotes to straight quotes
 * - Strips // line comments outside string literals
 * - Repairs missing values stripped by AI citation linkers (e.g. "timeSig":, -> "timeSig": null,)
 * - Removes trailing commas before ] or }
 */
function sanitizeAiJson(text) {
  let cleaned = String(text || '').trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) cleaned = fenceMatch[1].trim();

  cleaned = cleaned
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  let out = '';
  let inStr = false;
  let escaped = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inStr) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') {
        inStr = true;
        out += ch;
      } else if (ch === '/' && cleaned[i + 1] === '/') {
        while (i < cleaned.length && cleaned[i] !== '\n') i++;
        if (i < cleaned.length) out += '\n';
      } else {
        out += ch;
      }
    }
  }

  const strings = [];
  const tokenized = out.replace(/"(?:\\.|[^"\\])*"/g, (m) => {
    const idx = strings.push(m) - 1;
    return `__KC_STR_${idx}__`;
  });

  const repaired = tokenized
    .replace(/:\s*(?=[,}])/g, ': null')
    .replace(/,\s*(?=,)/g, ', null')
    .replace(/,\s*([}\]])/g, '$1');

  return repaired.replace(/__KC_STR_(\d+)__/g, (_, i) => strings[Number(i)]);
}

function parseFingers(rawFingers) {
  if (rawFingers == null) return [];
  if (Array.isArray(rawFingers)) {
    return rawFingers.map(f => {
      const n = Number(f);
      return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
    });
  }
  if (typeof rawFingers === 'string') {
    const parts = rawFingers.trim().split(/[+,\s/-]+/).filter(Boolean);
    return parts.map(p => {
      const n = Number(p);
      return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
    });
  }
  const n = Number(rawFingers);
  return Number.isFinite(n) && n >= 1 && n <= 5 ? [n] : [];
}

export function parseTimeSig(rawTimeSig) {
  if (Array.isArray(rawTimeSig) && rawTimeSig.length === 2) {
    return [Math.max(1, Number(rawTimeSig[0]) || 4), Math.max(1, Number(rawTimeSig[1]) || 4)];
  }
  if (typeof rawTimeSig === 'string') {
    const m = /^(\d+)\s*[/,: \\]\s*(\d+)$/.exec(rawTimeSig.trim());
    if (m) return [Math.max(1, Number(m[1]) || 4), Math.max(1, Number(m[2]) || 4)];
  }
  return [4, 4];
}

export function getBeatUnitQuarters(timeSig) {
  const den = (Array.isArray(timeSig) && timeSig[1]) ? timeSig[1] : 4;
  return 4 / den; // 4/4 -> 1.0, 3/8 -> 0.5, 6/8 -> 0.5, 2/2 -> 2.0
}

export function getMeasureLengthQuarters(timeSig) {
  const num = (Array.isArray(timeSig) && timeSig[0]) ? timeSig[0] : 4;
  return num * getBeatUnitQuarters(timeSig);
}

/**
 * Returns the active section (timeSig, key, bpm, startBeat) for a given beat position.
 */
export function getSectionAtBeat(song, beat) {
  if (!song || !Array.isArray(song.sections) || song.sections.length === 0) {
    const ts = song?.timeSig || [4, 4];
    return {
      beat: 0,
      timeSig: ts,
      key: song?.key || 'C',
      bpm: song?.defaultBpm || 84,
      label: ''
    };
  }
  let active = song.sections[0];
  for (let i = 1; i < song.sections.length; i++) {
    if (beat >= song.sections[i].beat - 1e-6) {
      active = song.sections[i];
    } else {
      break;
    }
  }
  return active;
}

/**
 * Parses and validates a KeyCraft song JSON string (even if wrapped in ```json fences
 * or lightly mangled by AI Mode citation stripping) or plain JS object.
 * Supports mid-song modulation / time-signature / tempo change objects inside `notes`:
 *   { "timeSig": "3/8", "key": "G", "bpm": 96, "label": "Modulation to G (3/8)" }
 */
export function parseSongJson(input, metaOverrides = {}) {
  let raw = input;
  if (typeof input === 'string') {
    const cleaned = sanitizeAiJson(input);
    try {
      raw = JSON.parse(cleaned);
    } catch (err) {
      throw new Error(`Could not parse JSON: ${err.message}`);
    }
  }

  if (!raw || typeof raw !== 'object') {
    throw new Error('Song file must be a JSON object.');
  }
  if (!raw.title || typeof raw.title !== 'string') {
    throw new Error('Song JSON is missing a "title" string.');
  }
  if (!Array.isArray(raw.notes) || raw.notes.length === 0) {
    throw new Error('Song JSON must have a non-empty "notes" array.');
  }

  const initialTimeSig = parseTimeSig(raw.timeSig);
  const initialKey = normalizeKeyName(raw.key || 'C');
  const defaultBpm = Math.max(40, Math.min(180, Number(raw.bpm || raw.defaultBpm) || 84));

  const sections = [{
    beat: 0,
    timeSig: initialTimeSig,
    key: initialKey,
    bpm: defaultBpm,
    label: '',
    hasTimeSigChange: false,
    hasKeyChange: false,
    hasBpmChange: false
  }];

  let curTimeSig = initialTimeSig;
  let curKey = initialKey;
  let curBpm = defaultBpm;

  let beat = 0;
  let minMidi = 127;
  let maxMidi = 0;
  const events = [];

  for (let idx = 0; idx < raw.notes.length; idx++) {
    const item = raw.notes[idx];

    // Inline musical change marker (timeSig / key / bpm / label)
    if (item && !Array.isArray(item) && typeof item === 'object') {
      const hasTimeSigChange = item.timeSig != null;
      const hasKeyChange = item.key != null;
      const hasBpmChange = item.bpm != null;
      const nextTimeSig = hasTimeSigChange ? parseTimeSig(item.timeSig) : curTimeSig;
      const nextKey = hasKeyChange ? normalizeKeyName(item.key) : curKey;
      const nextBpm = hasBpmChange ? Math.max(40, Math.min(180, Number(item.bpm) || curBpm)) : curBpm;

      curTimeSig = nextTimeSig;
      curKey = nextKey;
      curBpm = nextBpm;

      const marker = {
        beat,
        timeSig: curTimeSig,
        key: curKey,
        bpm: curBpm,
        label: typeof item.label === 'string' ? item.label.trim() : '',
        hasTimeSigChange,
        hasKeyChange,
        hasBpmChange
      };

      if (beat === 0 && sections.length === 1) {
        sections[0] = marker;
      } else {
        sections.push(marker);
      }
      continue;
    }

    if (!Array.isArray(item) || item.length < 2) {
      throw new Error(`Note #${idx + 1} must be an array like ["C4", 1, 1] or a change object like {"timeSig":"3/8"}.`);
    }

    const [rawNotes, rawDur, rawFingers = null, rawHand = null] = item;
    const duration = Number(rawDur);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error(`Note #${idx + 1} has invalid duration "${rawDur}".`);
    }

    if (rawNotes === 'REST' || rawNotes === null || (Array.isArray(rawNotes) && rawNotes.length === 0)) {
      events.push({
        id: events.length,
        beat,
        duration,
        notes: [],
        fingers: [],
        hand: 'rh',
        key: curKey,
        timeSig: curTimeSig,
        bpm: curBpm,
        isRest: true
      });
      beat += duration;
      continue;
    }

    const noteArr = Array.isArray(rawNotes) ? rawNotes : [rawNotes];
    const midiNotes = noteArr.map(n => {
      const m = nameToMidi(n);
      if (m < minMidi) minMidi = m;
      if (m > maxMidi) maxMidi = m;
      return m;
    });

    const fingerArr = parseFingers(rawFingers);

    let hand = rawHand;
    if (!hand) {
      const hasBass = midiNotes.some(m => m < 60);
      const hasTreble = midiNotes.some(m => m >= 60);
      hand = hasBass && hasTreble ? 'both' : hasBass ? 'lh' : 'rh';
    }

    events.push({
      id: events.length,
      beat,
      duration,
      notes: midiNotes,
      fingers: fingerArr,
      hand,
      key: curKey,
      timeSig: curTimeSig,
      bpm: curBpm,
      isRest: false
    });
    beat += duration;
  }

  if (events.length === 0) {
    throw new Error('Song JSON must contain at least one playable note.');
  }

  // Build exact barline positions across variable time signatures
  const totalBeats = beat;
  const barlines = [];
  for (let si = 0; si < sections.length; si++) {
    const sec = sections[si];
    const nextSecBeat = si + 1 < sections.length ? sections[si + 1].beat : totalBeats;
    const measureLen = getMeasureLengthQuarters(sec.timeSig);
    if (si > 0) {
      barlines.push({ beat: sec.beat, double: true, section: sec });
    }
    if (measureLen > 0) {
      for (let b = sec.beat + measureLen; b < nextSecBeat - 1e-4; b += measureLen) {
        barlines.push({ beat: b, double: false, section: null });
      }
    }
  }

  // Auto-detect clef if omitted
  let clef = raw.clef;
  if (!['treble', 'bass', 'grand'].includes(clef)) {
    if (minMidi < 60 && maxMidi >= 60) clef = 'grand';
    else if (maxMidi < 60) clef = 'bass';
    else clef = 'treble';
  }

  const normalizedRaw = {
    ...raw,
    key: initialKey,
    timeSig: `${initialTimeSig[0]}/${initialTimeSig[1]}`,
    bpm: defaultBpm
  };

  return {
    id: metaOverrides.id || raw.id || `custom-${Date.now()}`,
    code: metaOverrides.code || raw.code || '♪',
    title: raw.title.trim(),
    artist: (raw.artist || '').trim(),
    group: (metaOverrides.group || raw.group || '').trim(),
    subtitle: raw.subtitle || (raw.artist ? `${raw.artist} · ${raw.difficulty || 'custom'}` : (raw.difficulty || 'Custom song')),
    difficulty: raw.difficulty || 'beginner',
    tip: raw.tip || 'Start in Wait Mode to learn the notes at your own pace, then try Play-Along!',
    clef,
    key: initialKey,
    timeSig: initialTimeSig,
    defaultBpm,
    sections,
    barlines,
    events,
    rawJson: normalizedRaw,
    isCustom: Boolean(metaOverrides.isCustom)
  };
}

export const AI_SONG_PROMPT = `Create a piano song file in KeyCraft JSON format for: [SONG NAME / LEVEL, e.g. "Merry-Go-Round of Life, easy beginner"].

Return ONLY valid JSON inside a json code block (no extra commentary) using this exact schema:
{
  "title": "Song Title",
  "artist": "Composer or Artist",
  "group": "Optional Group Name (e.g. Classical, Anime, Practice)",
  "difficulty": "beginner",
  "clef": "treble",
  "key": "C",
  "timeSig": "4/4",
  "bpm": 84,
  "tip": "Short 1-sentence playing tip for a beginner.",
  "notes": [
    ["C4", 1, 1],
    ["E4", 1, 3],
    ["G4", 2, 5],
    [["C3", "C4"], 2, "5+1"],
    ["REST", 1],
    {"timeSig": "3/8", "key": "G", "bpm": 96, "label": "Optional mid-song change"},
    ["G4", 0.5, 1],
    ["F#4", 0.5, 2],
    ["G4", 0.5, 1]
  ]
}

Rules:
- Use string format for "timeSig" like "4/4", "3/4", "3/8", or "6/8".
- Each item in "notes" is [noteOrChord, beats, fingerOrFingers], OR an optional change object {"timeSig": "3/8", "key": "G", "bpm": 96, "label": "..."} for mid-song rhythm/key/tempo changes.
- Use standard pitch names with octave: C3–C5 is best for beginners (Middle C = C4). Sharps (#) and flats (b) are supported (e.g. "F#4", "Bb3").
- "beats" is always in quarter-note units: 4 = whole, 2 = half, 1.5 = dotted quarter, 1 = quarter, 0.5 = eighth.
- For chords or two-hand simultaneous notes, pass a note array and a "+" finger string: [["C4", "E4", "G4"], 2, "1+3+5"] or [["C3", "E4"], 1, "5+3"].
- For rests, use ["REST", beats].
- Set "clef" to "treble" (right hand only, notes >= C4), "bass" (left hand only, notes < C4), or "grand" (both hands).
- Keep the arrangement musical, accurate to the melody, and comfortable for the requested difficulty (16–40 notes).`;
