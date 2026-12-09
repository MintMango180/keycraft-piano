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
 * Parses and validates a KeyCraft song JSON string (even if wrapped in ```json fences)
 * or plain JS object, returning a normalized lesson/song object ready for playback.
 */
export function parseSongJson(input, metaOverrides = {}) {
  let raw = input;
  if (typeof input === 'string') {
    let cleaned = input.trim();
    // Strip markdown code fences if pasted straight from Gemini / ChatGPT / AI Mode
    const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch) cleaned = fenceMatch[1].trim();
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

    const fingerArr = rawFingers == null
      ? []
      : (Array.isArray(rawFingers) ? rawFingers : [rawFingers]).map(f => (f == null ? null : Number(f)));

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

  const timeSig = Array.isArray(raw.timeSig) && raw.timeSig.length === 2
    ? [Number(raw.timeSig[0]) || 4, Number(raw.timeSig[1]) || 4]
    : [4, 4];

  const defaultBpm = Math.max(40, Math.min(160, Number(raw.bpm || raw.defaultBpm) || 84));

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
    rawJson: raw,
    isCustom: Boolean(metaOverrides.isCustom)
  };
}

export const AI_SONG_PROMPT = `Create a piano song file in KeyCraft JSON format for: [SONG NAME / LEVEL, e.g. "Merry-Go-Round of Life, easy beginner"].

Return ONLY valid JSON (no extra commentary) using this exact schema:
{
  "title": "Song Title",
  "artist": "Composer or Artist",
  "group": "Optional Group Name (e.g. Classical, Anime, Practice)",
  "difficulty": "beginner",
  "clef": "treble",
  "timeSig": [4, 4],
  "bpm": 84,
  "tip": "Short 1-sentence playing tip for a beginner.",
  "notes": [
    ["C4", 1, 1],
    ["E4", 1, 3],
    ["G4", 2, 5],
    [["C3", "C4"], 2, [5, 1]],
    ["REST", 1]
  ]
}

Rules:
- Each item in "notes" is [noteOrChord, beats, fingerOrFingers].
- Use standard pitch names with octave: C3–C5 is best for beginners (Middle C = C4). Sharps (#) and flats (b) are supported (e.g. "F#4", "Bb3").
- "beats": 4 = whole, 2 = half, 1.5 = dotted quarter, 1 = quarter, 0.5 = eighth.
- For chords or two-hand simultaneous notes, pass arrays: [["C4", "E4", "G4"], 2, [1, 3, 5]] or [["C3", "E4"], 1, [5, 3]].
- For rests, use ["REST", beats].
- Set "clef" to "treble" (right hand only, notes >= C4), "bass" (left hand only, notes < C4), or "grand" (both hands).
- Keep the arrangement musical, accurate to the melody, and comfortable for the requested difficulty (16–40 notes).`;
