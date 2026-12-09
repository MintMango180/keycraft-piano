// High-DPI scrolling sheet music renderer (Treble, Bass, and Grand Staff)
import { midiToDiatonicStep, isMidiSharp, midiToShortName } from './music.js';

const TREBLE_BOTTOM_STEP = midiToDiatonicStep(64); // E4
const BASS_BOTTOM_STEP = midiToDiatonicStep(43);   // G2

export class StaffRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.pixelsPerBeat = 92;
    this.playheadRatio = 0.24;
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
      timeSig = [4, 4],
      events = [],
      statuses = [],
      currentBeat = 0,
      activeIndex = 0,
      showNoteNames = true,
      showFingers = true,
      liveMidi = null,
      liveWrongFlash = 0,
      freePlayMode = false
    } = state;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    const isGrand = clef === 'grand' || freePlayMode;
    const lineGap = isGrand ? Math.min(13, Math.max(9.5, (h - 70) / 14)) : Math.min(15, Math.max(11, (h - 70) / 8));
    const halfGap = lineGap / 2;
    const staffHeight = lineGap * 4;

    let trebleTopY = 0;
    let bassTopY = 0;
    if (isGrand) {
      const gapBetween = lineGap * 4.4;
      const totalH = staffHeight * 2 + gapBetween;
      trebleTopY = Math.round((h - totalH) / 2);
      bassTopY = Math.round(trebleTopY + staffHeight + gapBetween);
    } else if (clef === 'treble') {
      trebleTopY = Math.round((h - staffHeight) / 2);
    } else {
      bassTopY = Math.round((h - staffHeight) / 2);
    }

    const leftMargin = 22;
    const rightMargin = w - 18;
    const playheadX = freePlayMode ? Math.round(w * 0.52) : Math.round(Math.max(135, w * this.playheadRatio));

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

    if (!freePlayMode) {
      const tsX = leftMargin + 56;
      if (isGrand || clef === 'treble') this._drawTimeSig(ctx, tsX, trebleTopY, lineGap, timeSig);
      if (isGrand || clef === 'bass') this._drawTimeSig(ctx, tsX, bassTopY, lineGap, timeSig);
    }

    const noteToY = (midi, handHint) => {
      const useBass = clef === 'bass' || (isGrand && (handHint === 'lh' || (handHint !== 'rh' && midi < 60)));
      const step = midiToDiatonicStep(midi);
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

    const clipLeft = leftMargin + (freePlayMode ? 52 : 76);
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipLeft, 0, rightMargin - clipLeft, h);
    ctx.clip();

    if (!freePlayMode && events.length > 0) {
      const beatsPerMeasure = timeSig[0];
      const totalBeats = events[events.length - 1].beat + events[events.length - 1].duration;

      ctx.strokeStyle = '#D6D0C4';
      ctx.lineWidth = 1.2;
      for (let b = beatsPerMeasure; b <= totalBeats; b += beatsPerMeasure) {
        const bx = playheadX + (b - currentBeat) * this.pixelsPerBeat - this.pixelsPerBeat * 0.32;
        if (bx < clipLeft - 10 || bx > rightMargin + 10) continue;
        ctx.beginPath();
        ctx.moveTo(bx, topY);
        ctx.lineTo(bx, botY);
        ctx.stroke();
      }

      ctx.strokeStyle = liveWrongFlash > 0 ? '#DC2626' : '#D97706';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(playheadX, topY - 16);
      ctx.lineTo(playheadX, botY + 16);
      ctx.stroke();
      ctx.setLineDash([]);

      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (ev.isRest) continue;
        const x = playheadX + (ev.beat - currentBeat) * this.pixelsPerBeat;
        if (x < clipLeft - 45 || x > rightMargin + 45) continue;

        const status = statuses[i] || (i === activeIndex ? 'active' : 'pending');
        const color = status === 'active' ? '#D97706' : status === 'hit' ? '#16A34A' : status === 'missed' ? '#DC2626' : '#1C1917';

        const groups = new Map();
        ev.notes.forEach((midi, ni) => {
          const handHint = ev.hand === 'both' ? (midi < 60 ? 'lh' : 'rh') : ev.hand;
          const bounds = noteStaffBounds(midi, handHint);
          if (!groups.has(bounds.top)) groups.set(bounds.top, { bounds, items: [] });
          groups.get(bounds.top).items.push({ midi, y: noteToY(midi, handHint), finger: ev.fingers[ni] ?? null });
        });

        for (const group of groups.values()) {
          this._drawNoteGroup(ctx, x, group, ev.duration, lineGap, color, status === 'active', showNoteNames, showFingers);
        }
      }
    }

    if (liveMidi !== null && liveMidi >= 36 && liveMidi <= 88) {
      const y = noteToY(liveMidi, null);
      const bounds = noteStaffBounds(liveMidi, null);
      ctx.save();
      this._drawLedgerLines(ctx, playheadX, y, bounds, lineGap, freePlayMode ? '#1C1917' : '#0284C7');
      if (freePlayMode) {
        this._drawNoteHead(ctx, playheadX, y, lineGap, '#D97706', false, true);
        if (isMidiSharp(liveMidi)) this._drawSharp(ctx, playheadX - lineGap * 1.15, y, lineGap, '#D97706');
        ctx.fillStyle = '#1C1917';
        ctx.font = '700 13px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(midiToShortName(liveMidi), playheadX, y - lineGap * 1.2);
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

  _drawTimeSig(ctx, x, topY, gap, [num, den]) {
    ctx.save();
    ctx.fillStyle = '#44403C';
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

  _drawSharp(ctx, x, y, gap, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = `700 ${Math.round(gap * 1.35)}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('♯', x, y + 1);
    ctx.restore();
  }

  _drawNoteGroup(ctx, x, group, duration, gap, color, isActive, showNoteNames, showFingers) {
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

      // Eighth-note flag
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
        this._drawSharp(ctx, x - gap * 1.15, it.y, gap, color);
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
      const label = items.map(it => midiToShortName(it.midi)).reverse().join('+');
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
}
