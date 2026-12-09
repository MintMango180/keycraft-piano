# KeyCraft — Free Acoustic Piano Tutor

A lightweight, zero-dependency web app for learning acoustic piano on **iPad Safari**, **Android Chrome**, or desktop — no subscriptions or paywalls.

## Features
- **Real-time Acoustic Microphone Listening**: Uses Web Audio API with YIN fundamental pitch detection (for single notes & repeated keys) and FFT spectral matching (for chords & two-hand harmony).
- **Scrolling Sheet Music**: High-DPI Treble, Bass, and Grand Staff with live note highlighting, directional coaching, optional note names (`A B C`), and finger numbers (`1–5`).
- **Wait Mode & Play-Along Mode**: Pause-until-correct practice mode or steady-tempo play-along with 4-beat count-in, BPM slider, and metronome.
- **Separate JSON Song Files + AI Song Import**: Built-in 4-unit beginner curriculum in `songs/*.json`, plus **+ Add Song** to copy an AI prompt for Gemini Pro / Google AI Mode and paste or upload new `.json` songs right from your tablet.
- **Free Play & Piano Tuner**: Live note display on the Grand Staff, frequency readout, cents-off tuning needle, and Mic Sensitivity slider.

## Deploying to GitHub Pages (for Tablet Microphone Access)
1. Push this repository to GitHub.
2. Go to **Settings → Pages → Build and deployment**.
3. Set **Source** to **Deploy from a branch**, select **`main`** and **`/ (root)`**, and click **Save**.
4. Open the generated `https://<your-username>.github.io/<repo>/` URL on your iPad or Android tablet, tap **Enable Mic**, and optionally **Add to Home Screen**.

## Adding Songs
See [SONG_FORMAT.md](./SONG_FORMAT.md) for the JSON format and ready-to-copy Gemini prompt.
