import { BackgroundModel } from './background.js';
import { AsymmetricMask } from './ema.js';
import { LagMeter, StatsLog, flipFraction, iou } from './metrics.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// Fixed-camera engine. Same mask convention as SableEngine: 1 = object (keep bright),
// 0 = table (dim). Render rule: brightness = 1 - dim * (1 - mask).
//
//   const eng = new QuietEngine({ width: 160, height: 120 });
//   eng.learn(emptyTableFrames);               // 20+ RGBA frames of the empty table
//   const { mask, stats } = eng.processRGBA(imageData.data, performance.now());
//   eng.setParams({ gainUp: 0.48, gainDown: 0.17, margin: 2, smoothing: true });
//   eng.log.toCSV();                           // download for the pilot analysis
//
// smoothing: false returns the raw per-frame mask (no temporal filter), for the
// bench test's "smoothing on versus off" comparison. The filter state keeps
// updating underneath, so turning smoothing back on does not cause a jump.
export class QuietEngine {
  constructor({ width = 160, height = 120, params = {} } = {}) {
    this.w = width;
    this.h = height;
    const { gainUp = 0.48, gainDown = 0.17, smoothing = true, ...bg } = params;
    this.model = new BackgroundModel(width, height, bg);
    this.temporal = new AsymmetricMask(width * height, gainUp, gainDown);
    this.smoothing = smoothing;
    this.rawOut = new Float32Array(width * height);
    this.lag = new LagMeter(width * height);
    this.log = new StatsLog();
    this.prevRaw = null;
    this.prevSmoothBin = null;
    this.prevT = null;
    this.frame = 0;
  }

  learn(frames) {
    this.model.learn(frames);
    this.reset();
  }

  reset() {
    this.temporal = new AsymmetricMask(this.w * this.h, this.temporal.up, this.temporal.down);
    this.lag = new LagMeter(this.w * this.h);
    this.prevRaw = this.prevSmoothBin = this.prevT = null;
    this.frame = 0;
  }

  // Start lag statistics afresh (at the start of a recording, or when smoothing
  // is switched), so one CSV never mixes two settings.
  resetLag() {
    this.lag = new LagMeter(this.w * this.h);
  }

  // Call after a pause in processing (unfreeze, a stalled camera). The next frame is
  // then not compared with the frame before the pause, so it logs no flicker, IoU or
  // frame interval instead of a misleading jump. The lag meter restarts too.
  markGap() {
    this.prevRaw = this.prevSmoothBin = this.prevT = null;
    this.resetLag();
  }

  setParams({ gainUp, gainDown, smoothing, ...bg } = {}) {
    if (gainUp !== undefined || gainDown !== undefined) {
      this.temporal.setGains(gainUp ?? this.temporal.up, gainDown ?? this.temporal.down);
    }
    if (smoothing !== undefined && !!smoothing !== this.smoothing) {
      this.smoothing = !!smoothing;
      this.resetLag();
    }
    Object.assign(this.model.p, bg);
  }

  processRGBA(rgba, tMs = 0) {
    const t0 = now();
    const { raw, exposure } = this.model.classify(rgba);
    const filtered = this.temporal.update(raw);
    let out = filtered;
    if (!this.smoothing) {
      for (let i = 0; i < raw.length; i++) this.rawOut[i] = raw[i];
      out = this.rawOut;
    }
    this.lag.update(raw, out);

    const n = raw.length;
    const bin = new Uint8Array(n);
    let nr = 0, ns = 0;
    for (let i = 0; i < n; i++) {
      bin[i] = out[i] >= 0.5 ? 1 : 0;
      nr += raw[i];
      ns += bin[i];
    }
    const smoothFlip = this.prevSmoothBin ? flipFraction(bin, this.prevSmoothBin) : NaN;
    const iouPrev = this.prevSmoothBin ? iou(bin, this.prevSmoothBin) : NaN;
    const processMs = now() - t0;
    const row = {
      scene: '',
      camera: '',
      smoothing_on: this.smoothing ? 1 : 0,
      phase: '',
      frame: this.frame,
      t_ms: tMs,
      camera_frame_interval_ms: this.prevT === null ? NaN : tMs - this.prevT,
      process_ms: processMs,
      frame_ms: processMs, // the app overwrites this with grab + process + render time
      exposure_gain: exposure,
      obj_frac_raw: nr / n,
      obj_frac_smooth: ns / n,
      darkened_pct: 100 * (1 - ns / n),
      raw_flip_frac: this.prevRaw ? flipFraction(raw, this.prevRaw) : NaN,
      smooth_flip_frac: smoothFlip,
      flip_frac: smoothFlip,
      iou_prev_smooth: iouPrev,
      iou_prev: iouPrev,
      gain_up: this.temporal.up,
      gain_down: this.temporal.down,
      margin: this.model.p.margin,
      show_lag_frames: this.lag.showLag,
      show_lag_n: this.lag.showN,
      hide_lag_frames: this.lag.hideLag,
      hide_lag_n: this.lag.hideN,
    };
    this.log.push(row);
    this.prevRaw = raw;
    this.prevSmoothBin = bin;
    this.prevT = tMs;
    this.frame++;
    return { mask: out, raw, stats: row };
  }
}
