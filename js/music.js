// Musical constants, MIDI utilities, song JSON parser/validator, and AI prompt generator

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const DISPLAY_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

const PC_TO_DIATONIC = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const PC_IS_SHARP = [false, true, false, true, false, false, true, false, true, false, true, false];

export function midiToName(midi) {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[midi % 12]}${octave}`;
}

export function midiToDisplayName(midi) {
  const octave = Math.floor(midi / 12) - 1;
  return `${DISPLAY_NAMES[midi % 12]}${octave}`;
}

export function midiToShortName(midi) {
  return DISPLAY_NAMES[midi % 12];
}

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidiFloat(freq) {
  return 69 + 12 * Math.log2(freq / 440);
}

export function midiToDiatonicStep(midi) {
  const octave = Math.floor(midi / 12) - 1;
  return octave * 7 + PC_TO_DIATONIC[midi % 12];
}

export function isMidiSharp(midi) {
  return PC_IS_SHARP[midi % 12];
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

  // Replace smart/curly quotes from iPad/iOS copy-paste
  cleaned = cleaned
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");

  // Extract outermost JSON object if extra commentary surrounds it
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  // Strip // line comments outside strings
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

  // Repair empty property values or array holes (e.g. Google AI Mode stripping [4, 4] -> "timeSig":,)
  // Run replacements safely outside strings by tokenizing string literals first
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

function parseTimeSig(rawTimeSig) {
  if (Array.isArray(rawTimeSig) && rawTimeSig.length === 2) {
    return [Number(rawTimeSig[0]) || 4, Number(rawTimeSig[1]) || 4];
  }
  if (typeof rawTimeSig === 'string') {
    const m = /^(\d+)\s*[/,:]\s*(\d+)$/.exec(rawTimeSig.trim());
    if (m) return [Number(m[1]) || 4, Number(m[2]) || 4];
  }
  return [4, 4];
}

/**
 * Parses and validates a KeyCraft song JSON string (even if wrapped in ```json fences
 * or lightly mangled by AI Mode citation stripping) or plain JS object.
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

  let beat = 0;
  let minMidi = 127;
  let maxMidi = 0;

  const events = raw.notes.map((item, idx) => {
    if (!Array.isArray(item) || item.length < 2) {
      throw new Error(`Note #${idx + 1} must be an array like ["C4", 1, 1].`);
    }
    const [rawNotes, rawDur, rawFingers = null, rawHand = null] = item;
    const duration = Number(rawDur);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error(`Note #${idx + 1} has invalid duration "${rawDur}".`);
    }

    if (rawNotes === 'REST' || rawNotes === null || (Array.isArray(rawNotes) && rawNotes.length === 0)) {
      const ev = { id: idx, beat, duration, notes: [], fingers: [], hand: 'rh', isRest: true };
      beat += duration;
      return ev;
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

    const ev = { id: idx, beat, duration, notes: midiNotes, fingers: fingerArr, hand, isRest: false };
    beat += duration;
    return ev;
  });

  // Auto-detect clef if omitted
  let clef = raw.clef;
  if (!['treble', 'bass', 'grand'].includes(clef)) {
    if (minMidi < 60 && maxMidi >= 60) clef = 'grand';
    else if (maxMidi < 60) clef = 'bass';
    else clef = 'treble';
  }

  const timeSig = parseTimeSig(raw.timeSig);
  const defaultBpm = Math.max(40, Math.min(160, Number(raw.bpm || raw.defaultBpm) || 84));

  // Keep a clean normalized copy in rawJson so exported files are always valid JSON
  const normalizedRaw = {
    ...raw,
    timeSig: `${timeSig[0]}/${timeSig[1]}`,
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
    timeSig,
    defaultBpm,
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
  "timeSig": "4/4",
  "bpm": 84,
  "tip": "Short 1-sentence playing tip for a beginner.",
  "notes": [
    ["C4", 1, 1],
    ["E4", 1, 3],
    ["G4", 2, 5],
    [["C3", "C4"], 2, "5+1"],
    ["REST", 1]
  ]
}

Rules:
- Use string format for "timeSig" like "4/4" or "3/4".
- Each item in "notes" is [noteOrChord, beats, fingerOrFingers].
- Use standard pitch names with octave: C3–C5 is best for beginners (Middle C = C4). Sharps (#) and flats (b) are supported (e.g. "F#4", "Bb3").
- "beats": 4 = whole, 2 = half, 1.5 = dotted quarter, 1 = quarter, 0.5 = eighth.
- For chords or two-hand simultaneous notes, pass a note array and a "+" finger string: [["C4", "E4", "G4"], 2, "1+3+5"] or [["C3", "E4"], 1, "5+3"].
- For rests, use ["REST", beats].
- Set "clef" to "treble" (right hand only, notes >= C4), "bass" (left hand only, notes < C4), or "grand" (both hands).
- Keep the arrangement musical, accurate to the melody, and comfortable for the requested difficulty (16–40 notes).`;
