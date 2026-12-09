// High-DPI scrolling sheet music renderer (Treble, Bass, and Grand Staff)
// Supports key signatures, mid-song modulations, variable time signatures (e.g. 4/4 -> 3/8), and tempo labels
import {
  midiToDiatonicStep,
  isMidiSharp,
  midiToShortName,
  getKeySignatureCount,
  isFlatKey,
  formatKeyDisplay
} from './music.js';

const TREBLE_BOTTOM_STEP = midiToDiatonicStep(64); // E4
const BASS_BOTTOM_STEP = midiToDiatonicStep(43);   // G2

// Standard diatonic staff positions (MIDI values) for key signature sharps & flats
const TREBLE_SHARP_MIDIS = [77, 72, 79, 74, 69, 76, 71]; // F5 C5 G5 D5 A4 E5 B4
const TREBLE_FLAT_MIDIS  = [71, 76, 69, 74, 67, 72, 65]; // B4 E5 A4 D5 G4 C5 F4
const BASS_SHARP_MIDIS   = [53, 48, 55, 50, 45, 52, 47]; // F3 C3 G3 D3 A2 E3 B2
const BASS_FLAT_MIDIS    = [47, 52, 45, 50, 43, 48, 41]; // B2 E3 A2 D3 G2 C3 F2

export class StaffRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.pixelsPerBeat = 96;
    this.playheadRatio = 0.25;
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(320, Math.floor(rect.width));
    const h = Math.max(210, Math.floor(rect.height));
    if (this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w, h };
  }

  render(state) {
    const { w, h } = this.resize();
    const ctx = this.ctx;
    const {
      clef = 'treble',
      key = 'C',
      timeSig = [4, 4],
      barlines = [],
      events = [],
      statuses = [],
      currentBeat = 0,
      activeIndex = 0,
      showNoteNames = true,
      showFingers = true,
      liveMidi = null,
      liveWrongFlash = 0,
      freePlayMode = false,
      holdCheckOn = true,
      activeHold = null,
      holdResults = {},
      judgement = null
    } = state;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    const isGrand = clef === 'grand' || freePlayMode;
    const lineGap = isGrand ? Math.min(13, Math.max(9.5, (h - 74) / 14)) : Math.min(15, Math.max(11, (h - 74) / 8));
    const halfGap = lineGap / 2;
    const staffHeight = lineGap * 4;

    let trebleTopY = 0;
    let bassTopY = 0;
    if (isGrand) {
      const gapBetween = lineGap * 4.4;
      const totalH = staffHeight * 2 + gapBetween;
      trebleTopY = Math.round((h - totalH) / 2) + 4;
      bassTopY = Math.round(trebleTopY + staffHeight + gapBetween);
    } else if (clef === 'treble') {
      trebleTopY = Math.round((h - staffHeight) / 2) + 4;
    } else {
      bassTopY = Math.round((h - staffHeight) / 2) + 4;
    }

    const leftMargin = 22;
    const rightMargin = w - 18;
    const keySigCount = freePlayMode ? 0 : getKeySignatureCount(key);
    const keySigWidth = Math.abs(keySigCount) * (lineGap * 0.72);
    const headerEndX = leftMargin + 48 + (keySigWidth > 0 ? keySigWidth + 6 : 0) + (freePlayMode ? 6 : 26);
    const playheadX = freePlayMode
      ? Math.round(w * 0.52)
      : Math.round(Math.max(headerEndX + 46, w * this.playheadRatio));

    if (!freePlayMode) {
      const bandGrad = ctx.createLinearGradient(playheadX - 24, 0, playheadX + 24, 0);
      bandGrad.addColorStop(0, 'rgba(217, 119, 6, 0)');
      bandGrad.addColorStop(0.5, liveWrongFlash > 0 ? 'rgba(220, 38, 38, 0.14)' : 'rgba(217, 119, 6, 0.11)');
      bandGrad.addColorStop(1, 'rgba(217, 119, 6, 0)');
      ctx.fillStyle = bandGrad;
      ctx.fillRect(playheadX - 24, 10, 48, h - 20);
    }

    ctx.strokeStyle = '#C8C2B8';
    ctx.lineWidth = 1.15;
    if (isGrand || clef === 'treble') this._drawFiveLines(ctx, leftMargin, rightMargin, trebleTopY, lineGap);
    if (isGrand || clef === 'bass') this._drawFiveLines(ctx, leftMargin, rightMargin, bassTopY, lineGap);

    ctx.strokeStyle = '#57534E';
    ctx.lineWidth = 1.8;
    const topY = (isGrand || clef === 'treble') ? trebleTopY : bassTopY;
    const botY = (isGrand || clef === 'bass') ? bassTopY + staffHeight : trebleTopY + staffHeight;
    ctx.beginPath();
    ctx.moveTo(leftMargin, topY);
    ctx.lineTo(leftMargin, botY);
    ctx.stroke();

    if (isGrand) this._drawBrace(ctx, leftMargin - 5, topY, botY);
    if (isGrand || clef === 'treble') this._drawTrebleClef(ctx, leftMargin + 26, trebleTopY, lineGap);
    if (isGrand || clef === 'bass') this._drawBassClef(ctx, leftMargin + 22, bassTopY, lineGap);

    const noteToY = (midi, handHint, preferFlat = false) => {
      const useBass = clef === 'bass' || (isGrand && (handHint === 'lh' || (handHint !== 'rh' && midi < 60)));
      const step = midiToDiatonicStep(midi, preferFlat);
      return useBass
        ? bassTopY + staffHeight - (step - BASS_BOTTOM_STEP) * halfGap
        : trebleTopY + staffHeight - (step - TREBLE_BOTTOM_STEP) * halfGap;
    };

    const noteStaffBounds = (midi, handHint) => {
      const useBass = clef === 'bass' || (isGrand && (handHint === 'lh' || (handHint !== 'rh' && midi < 60)));
      return useBass
        ? { top: bassTopY, bottom: bassTopY + staffHeight, mid: bassTopY + lineGap * 2 }
        : { top: trebleTopY, bottom: trebleTopY + staffHeight, mid: trebleTopY + lineGap * 2 };
    };

    // Draw initial key signature + time signature
    if (!freePlayMode) {
      const ksStartX = leftMargin + 48;
      if (keySigCount !== 0) {
        if (isGrand || clef === 'treble') this._drawKeySig(ctx, ksStartX, keySigCount, 'treble', trebleTopY, staffHeight, halfGap, lineGap);
        if (isGrand || clef === 'bass') this._drawKeySig(ctx, ksStartX, keySigCount, 'bass', bassTopY, staffHeight, halfGap, lineGap);
      }
      const tsX = ksStartX + (keySigWidth > 0 ? keySigWidth + 12 : 8);
      if (isGrand || clef === 'treble') this._drawTimeSig(ctx, tsX, trebleTopY, lineGap, timeSig, '#44403C');
      if (isGrand || clef === 'bass') this._drawTimeSig(ctx, tsX, bassTopY, lineGap, timeSig, '#44403C');
    }

    const clipLeft = headerEndX;
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipLeft, 0, rightMargin - clipLeft, h);
    ctx.clip();

    if (!freePlayMode && events.length > 0) {
      // Draw variable barlines & mid-song modulation / time-signature markers
      const linesToDraw = barlines.length > 0
        ? barlines
        : this._fallbackBarlines(events, timeSig);

      for (const bl of linesToDraw) {
        const bx = playheadX + (bl.beat - currentBeat) * this.pixelsPerBeat - this.pixelsPerBeat * 0.34;
        if (bx < clipLeft - 90 || bx > rightMargin + 60) continue;

        if (bl.double && bl.section) {
          // Double barline for modulation / meter / tempo change
          ctx.strokeStyle = '#B45309';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(bx - 3, topY);
          ctx.lineTo(bx - 3, botY);
          ctx.moveTo(bx + 1, topY);
          ctx.lineTo(bx + 1, botY);
          ctx.stroke();

          const sec = bl.section;
          let cursorX = bx + 11;

          // Inline key signature accidentals if key changed
          if (sec.hasKeyChange) {
            const nextKs = getKeySignatureCount(sec.key);
            if (nextKs !== 0) {
              if (isGrand || clef === 'treble') this._drawKeySig(ctx, cursorX, nextKs, 'treble', trebleTopY, staffHeight, halfGap, lineGap, '#B45309');
              if (isGrand || clef === 'bass') this._drawKeySig(ctx, cursorX, nextKs, 'bass', bassTopY, staffHeight, halfGap, lineGap, '#B45309');
              cursorX += Math.abs(nextKs) * (lineGap * 0.72) + 8;
            }
          }

          // Inline new time signature if meter changed (e.g. 4/4 -> 3/8)
          if (sec.hasTimeSigChange) {
            if (isGrand || clef === 'treble') this._drawTimeSig(ctx, cursorX + 4, trebleTopY, lineGap, sec.timeSig, '#B45309');
            if (isGrand || clef === 'bass') this._drawTimeSig(ctx, cursorX + 4, bassTopY, lineGap, sec.timeSig, '#B45309');
          }

          // Clear pill badge above the staff announcing the modulation / meter / tempo change
          const parts = [];
          if (sec.label) {
            parts.push(sec.label);
          } else {
            if (sec.hasKeyChange) parts.push(formatKeyDisplay(sec.key));
            if (sec.hasTimeSigChange) parts.push(`${sec.timeSig[0]}/${sec.timeSig[1]}`);
            if (sec.hasBpmChange) parts.push(`♩=${sec.bpm}`);
          }
          if (parts.length > 0) {
            this._drawSectionPill(ctx, bx + 4, Math.max(14, topY - lineGap * 2.15), parts.join(' · '));
          }
        } else {
          ctx.strokeStyle = '#D6D0C4';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(bx, topY);
          ctx.lineTo(bx, botY);
          ctx.stroke();
        }
      }

      // Playhead line
      ctx.strokeStyle = liveWrongFlash > 0 ? '#DC2626' : '#D97706';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(playheadX, topY - 16);
      ctx.lineTo(playheadX, botY + 16);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw notes & rests (and duration / hold bars when Hold Check is on)
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        const x = playheadX + (ev.beat - currentBeat) * this.pixelsPerBeat;
        const barW = Math.max(12, ev.duration * this.pixelsPerBeat * 0.84);
        if (x + barW < clipLeft - 45 || x > rightMargin + 45) continue;

        if (ev.isRest) {
          const restStatus = statuses[i] || 'pending';
          const restBounds = clef === 'bass'
            ? { top: bassTopY, bottom: bassTopY + staffHeight, mid: bassTopY + lineGap * 2 }
            : { top: trebleTopY, bottom: trebleTopY + staffHeight, mid: trebleTopY + lineGap * 2 };
          this._drawRest(ctx, x, barW, restBounds, ev.duration, lineGap, restStatus, showNoteNames);
          continue;
        }

        const status = statuses[i] || (i === activeIndex ? 'active' : 'pending');
        const color = status === 'active' ? '#D97706' : status === 'hit' ? '#16A34A' : status === 'missed' ? '#DC2626' : '#1C1917';
        const preferFlat = isFlatKey(ev.key || key);
        const isHoldingThis = activeHold && activeHold.eventIndex === i && !activeHold.ended;
        const holdRes = holdResults ? holdResults[i] : null;

        const groups = new Map();
        ev.notes.forEach((midi, ni) => {
          const handHint = ev.hand === 'both' ? (midi < 60 ? 'lh' : 'rh') : ev.hand;
          const bounds = noteStaffBounds(midi, handHint);
          if (!groups.has(bounds.top)) groups.set(bounds.top, { bounds, items: [] });
          groups.get(bounds.top).items.push({
            midi,
            y: noteToY(midi, handHint, preferFlat),
            finger: ev.fingers[ni] ?? null
          });
        });

        // Target length guide rail & actual hold progress fill behind noteheads
        if (holdCheckOn && barW >= 18) {
          const barH = Math.max(5, lineGap * 0.44);
          const startX = x + lineGap * 0.55;
          const railW = Math.max(8, barW - lineGap * 0.65);

          for (const group of groups.values()) {
            for (const it of group.items) {
              ctx.save();
              ctx.fillStyle = status === 'active' || isHoldingThis
                ? 'rgba(217, 119, 6, 0.14)'
                : 'rgba(120, 113, 108, 0.10)';
              ctx.beginPath();
              if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(startX, it.y - barH / 2, railW, barH, barH / 2);
              } else {
                ctx.rect(startX, it.y - barH / 2, railW, barH);
              }
              ctx.fill();

              let ratio = 0;
              let fillColor = null;
              if (isHoldingThis) {
                ratio = Math.min(1.15, activeHold.heldSec / Math.max(0.08, activeHold.targetSec));
                fillColor = ratio >= 0.72 ? 'rgba(22, 163, 74, 0.72)' : 'rgba(217, 119, 6, 0.68)';
              } else if (holdRes) {
                ratio = Math.min(1.15, holdRes.ratio);
                fillColor = holdRes.grade === 'good'
                  ? 'rgba(22, 163, 74, 0.62)'
                  : holdRes.grade === 'long'
                    ? 'rgba(2, 132, 199, 0.58)'
                    : 'rgba(234, 88, 12, 0.60)';
              }

              if (fillColor && ratio > 0.02) {
                const fw = Math.max(4, railW * Math.min(1.08, ratio));
                ctx.fillStyle = fillColor;
                ctx.beginPath();
                if (typeof ctx.roundRect === 'function') {
                  ctx.roundRect(startX, it.y - barH / 2, fw, barH, barH / 2);
                } else {
                  ctx.rect(startX, it.y - barH / 2, fw, barH);
                }
                ctx.fill();
              }
              ctx.restore();
            }
          }
        }

        for (const group of groups.values()) {
          this._drawNoteGroup(ctx, x, group, ev.duration, lineGap, color, status === 'active' || isHoldingThis, showNoteNames, showFingers, preferFlat);
        }
      }
    }

    if (liveMidi !== null && liveMidi >= 36 && liveMidi <= 88) {
      const preferFlat = !freePlayMode && isFlatKey(key);
      const y = noteToY(liveMidi, null, preferFlat);
      const bounds = noteStaffBounds(liveMidi, null);
      ctx.save();
      this._drawLedgerLines(ctx, playheadX, y, bounds, lineGap, freePlayMode ? '#1C1917' : '#0284C7');
      if (freePlayMode) {
        this._drawNoteHead(ctx, playheadX, y, lineGap, '#D97706', false, true);
        if (isMidiSharp(liveMidi)) this._drawAccidental(ctx, playheadX - lineGap * 1.15, y, lineGap, '#D97706', false);
        ctx.fillStyle = '#1C1917';
        ctx.font = '700 13px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(midiToShortName(liveMidi, false), playheadX, y - lineGap * 1.2);
      } else {
        ctx.strokeStyle = 'rgba(2, 132, 199, 0.85)';
        ctx.fillStyle = 'rgba(2, 132, 199, 0.22)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(playheadX, y, lineGap * 0.68, lineGap * 0.48, -0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.restore();

    // Floating Timing / Length Judgement Callout above playhead
    if (!freePlayMode && judgement && judgement.alpha > 0.02) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, judgement.alpha);
      const jy = Math.max(18, topY - lineGap * 2.2) - (1 - Math.min(1, judgement.alpha)) * 8;
      const palette = {
        perfect: { bg: '#DCFCE7', border: '#22C55E', fg: '#166534' },
        good:    { bg: '#E0F2FE', border: '#38BDF8', fg: '#075985' },
        warn:    { bg: '#FFEDD5', border: '#FB923C', fg: '#9A3412' },
        miss:    { bg: '#FEE2E2', border: '#F87171', fg: '#991B1B' }
      }[judgement.tone] || { bg: '#FEF3C7', border: '#F59E0B', fg: '#92400E' };

      const label = judgement.subtext ? `${judgement.text} · ${judgement.subtext}` : judgement.text;
      ctx.font = '700 12px -apple-system, BlinkMacSystemFont, sans-serif';
      const tw = ctx.measureText(label).width;
      const pw = tw + 16;
      const ph = 22;
      const px = Math.max(12, Math.min(w - pw - 12, playheadX - pw / 2));

      ctx.fillStyle = palette.bg;
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(px, jy - ph / 2, pw, ph, 11);
      } else {
        ctx.rect(px, jy - ph / 2, pw, ph);
      }
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = palette.fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, px + pw / 2, jy + 0.5);
      ctx.restore();
    }
  }

  _fallbackBarlines(events, timeSig) {
    const out = [];
    const last = events[events.length - 1];
    const total = last.beat + last.duration;
    const measureLen = timeSig[0] * (4 / (timeSig[1] || 4));
    for (let b = measureLen; b < total - 1e-4; b += measureLen) {
      out.push({ beat: b, double: false, section: null });
    }
    return out;
  }

  _drawSectionPill(ctx, x, y, text) {
    ctx.save();
    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, sans-serif';
    const padX = 7;
    const tw = ctx.measureText(text).width;
    const pw = tw + padX * 2;
    const ph = 18;
    const ry = y - ph / 2;

    ctx.fillStyle = '#FEF3C7';
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, ry, pw, ph, 9);
    } else {
      ctx.rect(x, ry, pw, ph);
    }
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#92400E';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + padX, y + 0.5);
    ctx.restore();
  }

  _drawKeySig(ctx, startX, count, staffType, topY, staffHeight, halfGap, gap, color = '#44403C') {
    const isFlat = count < 0;
    const n = Math.min(6, Math.abs(count));
    const midis = staffType === 'bass'
      ? (isFlat ? BASS_FLAT_MIDIS : BASS_SHARP_MIDIS)
      : (isFlat ? TREBLE_FLAT_MIDIS : TREBLE_SHARP_MIDIS);
    const bottomStep = staffType === 'bass' ? BASS_BOTTOM_STEP : TREBLE_BOTTOM_STEP;

    for (let i = 0; i < n; i++) {
      const step = midiToDiatonicStep(midis[i], false);
      const y = topY + staffHeight - (step - bottomStep) * halfGap;
      this._drawAccidental(ctx, startX + i * (gap * 0.72), y, gap, color, isFlat);
    }
  }

  _drawFiveLines(ctx, x1, x2, topY, gap) {
    for (let i = 0; i < 5; i++) {
      const y = Math.round(topY + i * gap) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.stroke();
    }
  }

  _drawBrace(ctx, x, topY, botY) {
    const midY = (topY + botY) / 2;
    ctx.save();
    ctx.strokeStyle = '#57534E';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 3, topY);
    ctx.bezierCurveTo(x - 8, topY + 12, x + 2, midY - 12, x - 7, midY);
    ctx.bezierCurveTo(x + 2, midY + 12, x - 8, botY - 12, x + 3, botY);
    ctx.stroke();
    ctx.restore();
  }

  _drawTrebleClef(ctx, cx, topY, gap) {
    ctx.save();
    const gLineY = topY + gap * 3;
    ctx.strokeStyle = '#292524';
    ctx.fillStyle = '#292524';
    ctx.lineWidth = Math.max(1.8, gap * 0.16);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, gLineY, gap * 0.62, -Math.PI * 0.2, Math.PI * 1.15);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - gap * 0.6, gLineY - gap * 0.25);
    ctx.bezierCurveTo(cx - gap * 0.9, topY + gap * 1.4, cx + gap * 0.9, topY + gap * 0.8, cx + gap * 0.35, topY - gap * 0.85);
    ctx.bezierCurveTo(cx + gap * 0.05, topY - gap * 1.25, cx - gap * 0.35, topY - gap * 0.4, cx - gap * 0.05, topY + gap * 0.7);
    ctx.lineTo(cx + gap * 0.12, topY + gap * 4.95);
    ctx.bezierCurveTo(cx + gap * 0.12, topY + gap * 5.45, cx - gap * 0.65, topY + gap * 5.45, cx - gap * 0.55, topY + gap * 4.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx - gap * 0.48, topY + gap * 4.92, gap * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawBassClef(ctx, cx, topY, gap) {
    ctx.save();
    const fLineY = topY + gap;
    ctx.strokeStyle = '#292524';
    ctx.fillStyle = '#292524';
    ctx.lineWidth = Math.max(2.1, gap * 0.2);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx - gap * 0.35, fLineY, gap * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - gap * 0.42, fLineY);
    ctx.bezierCurveTo(cx - gap * 0.3, topY - gap * 0.25, cx + gap * 0.95, topY - gap * 0.1, cx + gap * 0.75, topY + gap * 1.4);
    ctx.bezierCurveTo(cx + gap * 0.6, topY + gap * 2.55, cx - gap * 0.15, topY + gap * 3.25, cx - gap * 0.55, topY + gap * 3.55);
    ctx.stroke();
    const dotX = cx + gap * 1.25;
    ctx.beginPath();
    ctx.arc(dotX, topY + gap * 0.5, gap * 0.16, 0, Math.PI * 2);
    ctx.arc(dotX, topY + gap * 1.5, gap * 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawTimeSig(ctx, x, topY, gap, [num, den], color = '#44403C') {
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = `700 ${Math.round(gap * 1.7)}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(num), x, topY + gap * 1.05);
    ctx.fillText(String(den), x, topY + gap * 3.05);
    ctx.restore();
  }

  _drawLedgerLines(ctx, x, y, bounds, gap, color = '#78716C') {
    const halfW = gap * 0.98;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    if (y > bounds.bottom + gap * 0.45) {
      for (let ly = bounds.bottom + gap; ly <= y + 1; ly += gap) {
        ctx.beginPath();
        ctx.moveTo(x - halfW, Math.round(ly) + 0.5);
        ctx.lineTo(x + halfW, Math.round(ly) + 0.5);
        ctx.stroke();
      }
    } else if (y < bounds.top - gap * 0.45) {
      for (let ly = bounds.top - gap; ly >= y - 1; ly -= gap) {
        ctx.beginPath();
        ctx.moveTo(x - halfW, Math.round(ly) + 0.5);
        ctx.lineTo(x + halfW, Math.round(ly) + 0.5);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawNoteHead(ctx, x, y, gap, color, hollow, glow) {
    ctx.save();
    if (glow) {
      ctx.fillStyle = 'rgba(217, 119, 6, 0.22)';
      ctx.beginPath();
      ctx.arc(x, y, gap * 1.02, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.translate(x, y);
    ctx.rotate(-0.28);
    if (hollow) {
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, gap * 0.17);
      ctx.beginPath();
      ctx.ellipse(0, 0, gap * 0.62, gap * 0.46, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(0, 0, gap * 0.62, gap * 0.46, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawAccidental(ctx, x, y, gap, color, isFlat = false) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = `700 ${Math.round(gap * 1.38)}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isFlat ? '♭' : '♯', x, y + (isFlat ? -1 : 1));
    ctx.restore();
  }

  _drawNoteGroup(ctx, x, group, duration, gap, color, isActive, showNoteNames, showFingers, preferFlat = false) {
    const items = group.items.slice().sort((a, b) => a.y - b.y);
    const isWhole = duration >= 4;
    const isHollow = duration >= 2;
    const isEighth = duration <= 0.6;
    const isDotted = Math.abs(duration - 1.5) < 0.05 || Math.abs(duration - 3) < 0.05;

    for (const it of items) {
      this._drawLedgerLines(ctx, x, it.y, group.bounds, gap, isActive ? '#D97706' : '#78716C');
    }

    const avgY = items.reduce((s, it) => s + it.y, 0) / items.length;
    const stemUp = avgY >= group.bounds.mid;

    if (!isWhole) {
      const stemLen = gap * 3.1;
      const topNoteY = items[0].y;
      const botNoteY = items[items.length - 1].y;
      const stemX = stemUp ? x + gap * 0.56 : x - gap * 0.56;
      const yStart = stemUp ? botNoteY : topNoteY;
      const yEnd = stemUp ? topNoteY - stemLen : botNoteY + stemLen;

      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.65;
      ctx.beginPath();
      ctx.moveTo(stemX, yStart);
      ctx.lineTo(stemX, yEnd);
      ctx.stroke();

      if (isEighth) {
        ctx.beginPath();
        ctx.moveTo(stemX, yEnd);
        if (stemUp) {
          ctx.bezierCurveTo(stemX + gap * 0.85, yEnd + gap * 0.4, stemX + gap * 0.9, yEnd + gap * 1.3, stemX + gap * 0.3, yEnd + gap * 1.75);
        } else {
          ctx.bezierCurveTo(stemX + gap * 0.85, yEnd - gap * 0.4, stemX + gap * 0.9, yEnd - gap * 1.3, stemX + gap * 0.3, yEnd - gap * 1.75);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    for (const it of items) {
      this._drawNoteHead(ctx, x, it.y, gap, color, isHollow, isActive);
      if (isMidiSharp(it.midi)) {
        this._drawAccidental(ctx, x - gap * 1.15, it.y, gap, color, preferFlat);
      }
      if (isDotted) {
        ctx.save();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x + gap * 0.96, it.y - gap * 0.12, gap * 0.17, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    const labelAnchorTop = items[0].y;
    const labelAnchorBot = items[items.length - 1].y;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (showNoteNames) {
      const label = items.map(it => midiToShortName(it.midi, preferFlat)).reverse().join('+');
      const ly = Math.max(group.bounds.bottom + gap * 1.55, labelAnchorBot + gap * 1.35);
      ctx.font = '700 12px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillStyle = isActive ? '#B45309' : '#57534E';
      ctx.fillText(label, x, ly);
    }

    if (showFingers) {
      const fingerLabel = items.map(it => it.finger).filter(Boolean).join('/');
      if (fingerLabel) {
        const fy = Math.min(group.bounds.top - gap * 1.15, labelAnchorTop - gap * 1.35);
        ctx.font = '600 12px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillStyle = isActive ? '#D97706' : '#78716C';
        ctx.fillText(fingerLabel, x, fy);
      }
    }
    ctx.restore();
  }

  _drawRest(ctx, x, barW, bounds, duration, gap, status, showLabel) {
    const color = status === 'active'
      ? '#D97706'
      : status === 'hit'
        ? '#16A34A'
        : status === 'missed'
          ? '#DC2626'
          : '#78716C';

    const bgColor = status === 'active'
      ? 'rgba(217, 119, 6, 0.14)'
      : status === 'hit'
        ? 'rgba(22, 163, 74, 0.10)'
        : status === 'missed'
          ? 'rgba(220, 38, 38, 0.12)'
          : 'rgba(120, 113, 108, 0.07)';

    ctx.save();
    // Soft dashed rest-zone band showing exact duration of silence
    const bandX = x - gap * 0.55;
    const bandW = Math.max(gap * 1.4, barW + gap * 0.2);
    ctx.fillStyle = bgColor;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(bandX, bounds.top - 2, bandW, (bounds.bottom - bounds.top) + 4, 6);
    } else {
      ctx.rect(bandX, bounds.top - 2, bandW, (bounds.bottom - bounds.top) + 4);
    }
    ctx.fill();

    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const midY = bounds.mid;
    const isDotted = Math.abs(duration - 1.5) < 0.05 || Math.abs(duration - 3) < 0.05 || Math.abs(duration - 0.75) < 0.05;

    if (duration >= 3.5) {
      // Whole rest: solid block hanging below the 2nd line from top
      ctx.fillRect(x - gap * 0.55, bounds.top + gap, gap * 1.1, gap * 0.48);
    } else if (duration >= 1.75) {
      // Half rest: solid block sitting on top of the middle line
      ctx.fillRect(x - gap * 0.55, midY - gap * 0.48, gap * 1.1, gap * 0.48);
    } else if (duration >= 0.75) {
      // Quarter rest: crisp musical lightning/zigzag shape
      ctx.lineWidth = Math.max(2.1, gap * 0.20);
      ctx.beginPath();
      ctx.moveTo(x - gap * 0.25, midY - gap * 1.15);
      ctx.lineTo(x + gap * 0.28, midY - gap * 0.42);
      ctx.lineTo(x - gap * 0.25, midY + gap * 0.18);
      ctx.lineTo(x + gap * 0.26, midY + gap * 0.78);
      ctx.quadraticCurveTo(x - gap * 0.18, midY + gap * 0.86, x - gap * 0.08, midY + gap * 1.28);
      ctx.stroke();
    } else {
      // Eighth rest: slanted stem + curved flag + head dot
      ctx.lineWidth = Math.max(1.8, gap * 0.17);
      ctx.beginPath();
      ctx.moveTo(x + gap * 0.28, midY - gap * 0.58);
      ctx.lineTo(x - gap * 0.16, midY + gap * 0.92);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x - gap * 0.16, midY - gap * 0.44, gap * 0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - gap * 0.04, midY - gap * 0.32);
      ctx.quadraticCurveTo(x + gap * 0.18, midY - gap * 0.28, x + gap * 0.28, midY - gap * 0.58);
      ctx.stroke();
    }

    if (isDotted) {
      ctx.beginPath();
      ctx.arc(x + gap * 0.78, midY - gap * 0.35, gap * 0.16, 0, Math.PI * 2);
      ctx.fill();
    }

    if (showLabel) {
      ctx.font = '700 10px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.fillText('Rest', x, bounds.bottom + gap * 1.55);
    }
    ctx.restore();
  }
}
