import test from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32, gaussian } from '../src/engine/util.js';
import { QuietEngine } from '../src/engine/quiet.js';
import { BackgroundModel } from '../src/engine/background.js';
import { theory } from '../src/engine/ema.js';

const W = 96, H = 72;

// Static textured table (fixed per-pixel texture) plus per-frame sensor noise.
function makeTable(seed) {
  const r = mulberry32(seed);
  const tex = new Float32Array(W * H);
  for (let i = 0; i < tex.length; i++) tex[i] = gaussian(r) * 6;
  return tex;
}

function frame(tex, rng, { objects = [], shadows = [], gain = 1, noise = 2 } = {}) {
  const f = new Uint8ClampedArray(W * H * 4);
  const truth = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let c = [150 + tex[i], 130 + tex[i], 110 + tex[i]];
      for (const s of shadows) {
        if (x >= s.x0 && x < s.x1 && y >= s.y0 && y < s.y1) c = c.map((v) => v * s.k);
      }
      for (const o of objects) {
        if (x >= o.x0 && x < o.x1 && y >= o.y0 && y < o.y1) {
          c = o.color.slice();
          truth[i] = 1;
        }
      }
      for (let k = 0; k < 3; k++) f[i * 4 + k] = c[k] * gain + noise * gaussian(rng);
      f[i * 4 + 3] = 255;
    }
  }
  return { rgba: f, truth };
}

function learned(seed = 1, params = {}) {
  const tex = makeTable(seed);
  const rng = mulberry32(seed + 100);
  const eng = new QuietEngine({ width: W, height: H, params });
  eng.learn(Array.from({ length: 25 }, () => frame(tex, rng).rgba));
  return { eng, tex, rng };
}

function score(raw, truth, ignoreBand = 0) {
  let tp = 0, fn = 0, fp = 0, tn = 0;
  for (let i = 0; i < truth.length; i++) {
    if (raw[i] && truth[i]) tp++;
    else if (truth[i]) fn++;
    else if (raw[i]) fp++;
    else tn++;
  }
  return { recall: tp / (tp + fn), fpr: fp / (fp + tn) };
}

const blue = { x0: 30, x1: 50, y0: 25, y1: 45, color: [40, 90, 160] };

test('coloured object is found and the empty table stays dark', () => {
  const { eng, tex, rng } = learned();
  const { rgba, truth } = frame(tex, rng, { objects: [blue] });
  const { raw } = eng.model.classify(rgba);
  const s = score(raw, truth);
  assert.ok(s.recall > 0.98, `recall ${s.recall}`);
  assert.ok(s.fpr < 0.08, `fpr ${s.fpr} (margin dilation adds a few pixels)`);
});

test('a very dark object counts as an object', () => {
  const { eng, tex, rng } = learned();
  const dark = { ...blue, color: [25, 25, 25] };
  const { rgba, truth } = frame(tex, rng, { objects: [dark] });
  const { raw } = eng.model.classify(rgba);
  assert.ok(score(raw, truth).recall > 0.98);
});

test('a dark object the colour of a shadow is kept over smooth spots in the table', () => {
  // A busy cloth (texture sd 10, stronger than the plain table used elsewhere) with
  // small smooth (flat) 3x3 islands, like the inside of a printed dot.
  const r = mulberry32(12);
  const tex = new Float32Array(W * H);
  for (let i = 0; i < tex.length; i++) tex[i] = gaussian(r) * 10;
  for (let y = 1; y < H - 1; y += 5) for (let x = 1; x < W - 1; x += 5) {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) tex[(y + dy) * W + x + dx] = 0;
  }
  const run = (params) => {
    const rng = mulberry32(112);
    const eng = new QuietEngine({ width: W, height: H, params: { margin: 0, openRadius: 0, ...params } });
    eng.learn(Array.from({ length: 25 }, () => frame(tex, rng).rgba));
    // Same hue as the table, 60% as bright: inside the shadow band, so only the texture test can save it.
    const block = { x0: 30, x1: 60, y0: 20, y1: 50, color: [90, 78, 66] };
    const { rgba, truth } = frame(tex, rng, { objects: [block] });
    return score(eng.model.classify(rgba).raw, truth).recall;
  };
  const recall5 = run({});
  const recall3 = run({ nccRadius: 1 });
  assert.ok(recall5 > 0.97, `5x5 recall ${recall5}`);
  assert.ok(recall3 < recall5, `3x3 recall ${recall3} should be lower than 5x5 ${recall5} (shows the test is meaningful)`);
});

test('a soft shadow on the textured table is not an object', () => {
  const { eng, tex, rng } = learned();
  const shadow = { x0: 55, x1: 80, y0: 30, y1: 55, k: 0.7 };
  const { rgba } = frame(tex, rng, { shadows: [shadow] });
  const { raw } = eng.model.classify(rgba);
  let flagged = 0, total = 0;
  for (let y = shadow.y0; y < shadow.y1; y++) {
    for (let x = shadow.x0; x < shadow.x1; x++) { total++; flagged += raw[y * W + x]; }
  }
  assert.ok(flagged / total < 0.05, `shadow flagged ${flagged / total}`);
});

test('exposure compensation prevents a global brightness jump from lighting the table', () => {
  const { eng, tex, rng } = learned();
  const { rgba } = frame(tex, rng, { gain: 1.4 });
  const on = eng.model.classify(rgba);
  const off = new BackgroundModel(W, H, { exposureComp: false });
  off.mean = eng.model.mean; off.std = eng.model.std; off.lumaMean = eng.model.lumaMean;
  const offRaw = off.classify(rgba).raw;
  const frac = (m) => m.reduce((s, v) => s + v, 0) / m.length;
  assert.ok(frac(on.raw) < 0.02, `with compensation ${frac(on.raw)}`);
  assert.ok(frac(offRaw) > 0.5, `without compensation ${frac(offRaw)} (shows the check matters)`);
  assert.ok(Math.abs(on.exposure - 1.4) < 0.05, `estimated gain ${on.exposure}`);
});

test('a hole inside an object is filled', () => {
  const { eng, tex, rng } = learned();
  const ring = [
    { x0: 30, x1: 60, y0: 20, y1: 26, color: [40, 90, 160] },
    { x0: 30, x1: 60, y0: 44, y1: 50, color: [40, 90, 160] },
    { x0: 30, x1: 36, y0: 20, y1: 50, color: [40, 90, 160] },
    { x0: 54, x1: 60, y0: 20, y1: 50, color: [40, 90, 160] },
  ];
  const { rgba } = frame(tex, rng, { objects: ring });
  const { raw } = eng.model.classify(rgba);
  assert.equal(raw[35 * W + 45], 1, 'centre of the ring should be filled');
});

test('measured show and hide lag match the discrete step-response arithmetic', () => {
  const { eng, tex, rng } = learned(7);
  const cond = (f) => (f >= 10 && f < 50 ? [blue] : []);
  for (let f = 0; f < 90; f++) {
    const { rgba } = frame(tex, rng, { objects: cond(f) });
    eng.processRGBA(rgba, f * 33);
  }
  const last = eng.log.rows.at(-1);
  const showTheory = theory.discreteCrossingLagFrames(0.48);
  const hideTheory = theory.discreteCrossingLagFrames(0.17);
  assert.ok(last.show_lag_n > 300 && last.hide_lag_n > 300, `n ${last.show_lag_n}, ${last.hide_lag_n}`);
  assert.ok(Math.abs(last.show_lag_frames - showTheory) < 0.5, `show ${last.show_lag_frames} vs ${showTheory}`);
  assert.ok(Math.abs(last.hide_lag_frames - hideTheory) < 0.5, `hide ${last.hide_lag_frames} vs ${hideTheory}`);
});

test('step lag stays near the arithmetic on a noisy table (edge flicker is not counted)', () => {
  const { eng, tex, rng } = learned(8, { margin: 0, openRadius: 0 });
  const cond = (f) => (f >= 10 && f < 50 ? [blue] : []);
  for (let f = 0; f < 90; f++) eng.processRGBA(frame(tex, rng, { objects: cond(f), noise: 6 }).rgba, f * 33);
  const last = eng.log.rows.at(-1);
  const rawFlip = eng.log.rows.slice(1).reduce((a, r) => a + r.raw_flip_frac, 0) / (eng.log.rows.length - 1);
  assert.ok(rawFlip > 0.003, `test needs camera-like flicker, mean raw flip ${rawFlip}`);
  assert.ok(Math.abs(last.show_lag_frames - theory.discreteCrossingLagFrames(0.48)) < 0.5, `show ${last.show_lag_frames}`);
  assert.ok(Math.abs(last.hide_lag_frames - theory.discreteCrossingLagFrames(0.17)) < 0.5, `hide ${last.hide_lag_frames}`);
});

test('markGap stops the first frame after a pause being compared with the frame before it', () => {
  const { eng, tex, rng } = learned(10);
  for (let f = 0; f < 5; f++) eng.processRGBA(frame(tex, rng, { objects: [blue] }).rgba, f * 33);
  eng.markGap();
  const { stats } = eng.processRGBA(frame(tex, rng, { objects: [blue] }).rgba, 5000);
  assert.ok(Number.isNaN(stats.iou_prev) && Number.isNaN(stats.flip_frac) && Number.isNaN(stats.camera_frame_interval_ms));
  const next = eng.processRGBA(frame(tex, rng, { objects: [blue] }).rgba, 5033);
  assert.ok(next.stats.iou_prev > 0.9, `iou after the gap ${next.stats.iou_prev}`);
});

test('smoothing cuts mask flicker on a noisy table', () => {
  const run = (up, down) => {
    const { eng, tex, rng } = learned(9, { gainUp: up, gainDown: down, margin: 0, openRadius: 0 });
    let sum = 0, n = 0, rawSum = 0;
    for (let f = 0; f < 60; f++) {
      const { rgba } = frame(tex, rng, { objects: [blue], noise: 6 });
      const { stats } = eng.processRGBA(rgba, f * 33);
      if (f > 10) { sum += stats.smooth_flip_frac; rawSum += stats.raw_flip_frac; n++; }
    }
    return { smooth: sum / n, raw: rawSum / n };
  };
  const smoothed = run(0.48, 0.17);
  assert.ok(smoothed.raw > 0.005, `test needs real flicker, raw flip ${smoothed.raw}`);
  assert.ok(smoothed.smooth < 0.7 * smoothed.raw, `smooth ${smoothed.smooth} vs raw ${smoothed.raw}`);
});

test('CSV log has the plan columns and one row per frame', () => {
  const { eng, tex, rng } = learned(3);
  for (let f = 0; f < 5; f++) eng.processRGBA(frame(tex, rng).rgba, f * 33);
  const lines = eng.log.toCSV().trimEnd().split('\n');
  assert.equal(lines.length, 6);
  for (const col of ['raw_flip_frac', 'gain_up', 'gain_down', 'show_lag_frames', 'hide_lag_frames', 'camera_frame_interval_ms']) {
    assert.ok(lines[0].split(',').includes(col), col);
  }
});

test('CSV has every column tools/summarize_sable_csv.py reads', () => {
  const { eng, tex, rng } = learned(4);
  for (let f = 0; f < 3; f++) eng.processRGBA(frame(tex, rng, { objects: [blue] }).rgba, f * 33);
  const header = eng.log.toCSV().split('\n')[0].split(',');
  for (const col of ['t_ms', 'frame_ms', 'darkened_pct', 'flip_frac', 'raw_flip_frac', 'iou_prev',
    'show_lag_frames', 'hide_lag_frames', 'camera_frame_interval_ms', 'smoothing_on']) {
    assert.ok(header.includes(col), col);
  }
  const row = eng.log.rows.at(-1);
  assert.ok(Math.abs(row.darkened_pct - 100 * (1 - row.obj_frac_smooth)) < 1e-9);
  assert.equal(row.flip_frac, row.smooth_flip_frac);
  assert.equal(row.smoothing_on, 1);
});

test('smoothing off returns the raw mask with zero lag, and switching back is continuous', () => {
  const { eng, tex, rng } = learned(5, { smoothing: false });
  const cond = (f) => (f >= 5 && f < 25 ? [blue] : []);
  let last;
  for (let f = 0; f < 40; f++) {
    last = eng.processRGBA(frame(tex, rng, { objects: cond(f) }).rgba, f * 33);
    for (let i = 0; i < last.raw.length; i += 97) assert.equal(last.mask[i], last.raw[i]);
  }
  assert.equal(last.stats.smoothing_on, 0);
  assert.equal(last.stats.show_lag_frames, 0);
  assert.equal(last.stats.hide_lag_frames, 0);
  // Back on: the filter kept running underneath, so the empty table stays dark.
  eng.setParams({ smoothing: true });
  const on = eng.processRGBA(frame(tex, rng).rgba, 40 * 33);
  assert.ok(on.stats.obj_frac_smooth < 0.02, `obj frac after switching ${on.stats.obj_frac_smooth}`);
  assert.ok(Number.isNaN(on.stats.show_lag_frames), 'lag statistics restart when smoothing changes');
});

test('the log keeps a bounded number of rows', () => {
  const { eng, tex, rng } = learned(6);
  eng.log.maxRows = 10;
  for (let f = 0; f < 25; f++) eng.processRGBA(frame(tex, rng).rgba, f * 33);
  assert.equal(eng.log.rows.length, 10);
  assert.equal(eng.log.rows[0].frame, 15);
});
