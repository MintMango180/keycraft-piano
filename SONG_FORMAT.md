# KeyCraft Song File Format (`*.json`)

KeyCraft stores every lesson and song as a standalone `.json` file inside [`songs/`](./songs/) — and you can also paste or upload any `.json` song directly in the app via **+ Add Song**.

---

## Copy-Paste Prompt for Gemini Pro / Google AI Mode

Copy this prompt into Gemini Pro or Google AI Mode and replace `[SONG NAME / LEVEL]`:

```text
Create a piano song file in KeyCraft JSON format for: [SONG NAME / LEVEL, e.g. "Merry-Go-Round of Life, easy beginner"].

Return ONLY valid JSON (no extra commentary) using this exact schema:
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
- Keep the arrangement musical, accurate to the melody, and comfortable for the requested difficulty (16–40 notes).
```

---

## Schema Reference

| Field | Required | Description |
| --- | --- | --- |
| `title` | Yes | Display title of the song |
| `notes` | Yes | Ordered array of `[noteOrChord, beats, fingerOrFingers?, hand?]` and optional mid-song change objects `{ timeSig?, key?, bpm?, label? }` |
| `artist` | No | Composer or artist name |
| `group` | No | Optional folder/group name (auto-matched or created on import) |
| `difficulty` | No | `"beginner"`, `"intermediate"`, etc. |
| `clef` | No | `"treble"`, `"bass"`, or `"grand"` (auto-detected if omitted) |
| `key` | No | Initial key signature (`"C"`, `"G"`, `"D"`, `"F"`, `"Bb"`, `"Am"`, `"Dm"`, etc.), default `"C"` |
| `timeSig` | No | `"4/4"`, `"3/4"`, `"3/8"`, `"6/8"` string (or `[num, den]` array), default `"4/4"` |
| `bpm` | No | Default tempo in quarter-note beats per minute (40–180), default `84` |
| `tip` | No | Short practice hint shown above the keyboard |

### Adding a Song Permanently to Your GitHub Repo
1. Save your `.json` file into `songs/` (for example `songs/my-song.json`).
2. Add an entry to `songs/index.json` under any group.
3. Push to GitHub — your tablet gets it automatically on refresh!
