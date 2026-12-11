// Sub-pixel position of the first left-to-right crossing of 0.5 in each
// sampled row. NaN when a row has no crossing.
export function edgePositions(mask, w, rows) {
  const out = new Float32Array(rows.length).fill(NaN);
  rows.forEach((row, k) => {
    const base = row * w;
    for (let x = 1; x < w; x++) {
      const p = mask[base + x - 1];
      const q = mask[base + x];
      if (p < 0.5 && q >= 0.5) {
        out[k] = x - 1 + (0.5 - p) / (q - p);
        break;
      }
    }
  });
  return out;
}

// RMS frame-to-frame change of tracked edge positions, in pixels.
export class EdgeJitter {
  constructor(window = 60) {
    this.window = window;
    this.prev = null;
    this.sq = [];
  }

  push(positions) {
    if (this.prev) {
      let sum = 0;
      let n = 0;
      for (let k = 0; k < positions.length; k++) {
        const dlt = positions[k] - this.prev[k];
        if (Number.isFinite(dlt)) {
          sum += dlt * dlt;
          n++;
        }
      }
      if (n > 0) {
        this.sq.push(sum / n);
        if (this.sq.length > this.window) this.sq.shift();
      }
    }
    this.prev = Float32Array.from(positions);
  }

  rms() {
    if (!this.sq.length) return 0;
    return Math.sqrt(this.sq.reduce((s, v) => s + v, 0) / this.sq.length);
  }
}

export function iou(a, b, thr = 0.5) {
  let inter = 0;
  let uni = 0;
  for (let i = 0; i < a.length; i++) {
    const A = a[i] >= thr;
    const B = b[i] >= thr;
    if (A && B) inter++;
    if (A || B) uni++;
  }
  return uni === 0 ? 1 : inter / uni;
}

// Per-pixel lag meter for step events (an object put down or lifted). An event is a
// raw-label flip from rest that then holds:
//   before: the raw label held its old value for at least minRun frames and the
//           smoothed value had settled within SETTLED of the old state;
//   after:  the raw label keeps the new value for at least minRun frames.
// The lag is the number of frames from the flip (frame 0) to the first frame the
// smoothed mask is on the new side of 0.5. An event is discarded if the raw label
// flips back before both the crossing and the minRun hold have happened.
// These rules leave out pixels that flicker from camera noise. Without them, noise
// flips cross 0.5 almost at once and pull the average toward 0 frames, which is not
// the lag a viewer sees when an object appears or leaves.
const SETTLED = 0.1;

export class LagMeter {
  constructor(n, minRun = 5) {
    this.minRun = minRun;
    this.lastRaw = new Uint8Array(n);
    this.lastVal = new Float32Array(n);
    this.runLen = new Uint16Array(n);
    this.pendFrame = new Int32Array(n).fill(-1);
    this.pendDir = new Uint8Array(n);
    this.crossLag = new Int32Array(n).fill(-1);
    this.showSum = 0; this.showN = 0;
    this.hideSum = 0; this.hideN = 0;
    this.frame = 0;
    this.started = false;
  }

  update(raw, smooth) {
    const n = raw.length;
    const f = this.frame++;
    if (!this.started) {
      for (let i = 0; i < n; i++) {
        this.lastRaw[i] = raw[i] ? 1 : 0;
        this.runLen[i] = 1;
        this.lastVal[i] = smooth[i];
      }
      this.started = true;
      return;
    }
    for (let i = 0; i < n; i++) {
      const r = raw[i] ? 1 : 0;
      const sNow = smooth[i] >= 0.5 ? 1 : 0;
      if (r !== this.lastRaw[i]) {
        const v = this.lastVal[i];
        const settled = this.lastRaw[i] ? v > 1 - SETTLED : v < SETTLED;
        const atRest = this.runLen[i] >= this.minRun && settled;
        this.lastRaw[i] = r;
        this.runLen[i] = 1;
        this.pendFrame[i] = atRest ? f : -1;
        this.pendDir[i] = r;
        this.crossLag[i] = -1;
      } else if (this.runLen[i] < 65535) {
        this.runLen[i]++;
      }
      const p = this.pendFrame[i];
      if (p >= 0) {
        if (this.crossLag[i] < 0 && sNow === r) this.crossLag[i] = f - p;
        if (this.crossLag[i] >= 0 && f - p + 1 >= this.minRun) {
          const lag = this.crossLag[i];
          if (r) { this.showSum += lag; this.showN++; } else { this.hideSum += lag; this.hideN++; }
          this.pendFrame[i] = -1;
        }
      }
      this.lastVal[i] = smooth[i];
    }
  }

  get showLag() { return this.showN ? this.showSum / this.showN : NaN; }
  get hideLag() { return this.hideN ? this.hideSum / this.hideN : NaN; }
}

export function flipFraction(a, b) {
  let c = 0;
  for (let i = 0; i < a.length; i++) if ((a[i] ? 1 : 0) !== (b[i] ? 1 : 0)) c++;
  return c / a.length;
}

// Per-frame CSV log. Column names follow the CVI action plan section 3, plus the
// columns tools/summarize_sable_csv.py reads (smoothing_on, frame_ms, darkened_pct,
// flip_frac, iou_prev). flip_frac and iou_prev are the smoothed-mask values, the
// same numbers as smooth_flip_frac and iou_prev_smooth.
export const LOG_COLUMNS = [
  'scene', 'camera', 'smoothing_on', 'phase',
  'frame', 't_ms', 'camera_frame_interval_ms', 'process_ms', 'frame_ms', 'exposure_gain',
  'obj_frac_raw', 'obj_frac_smooth', 'darkened_pct',
  'raw_flip_frac', 'smooth_flip_frac', 'flip_frac', 'iou_prev_smooth', 'iou_prev',
  'gain_up', 'gain_down', 'margin',
  'show_lag_frames', 'show_lag_n', 'hide_lag_frames', 'hide_lag_n',
  'loop_restarts',
];

const fmtCell = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : '';
  if (typeof v === 'boolean') return v ? '1' : '0';
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function rowsToCSV(rows) {
  return [LOG_COLUMNS.join(',')]
    .concat(rows.map((r) => LOG_COLUMNS.map((c) => fmtCell(r[c])).join(',')))
    .join('\n') + '\n';
}

// Keeps at most maxRows rows (the oldest are dropped) so a long session cannot
// exhaust memory. 54,000 rows is 30 minutes at 30 fps.
export class StatsLog {
  constructor(maxRows = 54000) {
    this.rows = [];
    this.maxRows = maxRows;
  }
  push(row) {
    this.rows.push(row);
    if (this.rows.length > this.maxRows) this.rows.splice(0, this.rows.length - this.maxRows);
  }
  toCSV() {
    return rowsToCSV(this.rows);
  }
}
