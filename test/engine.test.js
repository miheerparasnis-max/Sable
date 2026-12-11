import test from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32, gaussian } from '../src/engine/util.js';
import { findPlanes } from '../src/engine/planefit.js';
import { TemporalMask, theory } from '../src/engine/ema.js';
import { SableEngine } from '../src/engine/pipeline.js';
import { makeScene, scoreMask, W, H } from './synth.js';

test('plane fit recovers both planes and segments the object', () => {
  const rng = mulberry32(11);
  const { d, truth } = makeScene({ rng });
  const engine = new SableEngine({ width: W, height: H });
  const out = engine.processDisparity(d);
  assert.ok(out.planes.length >= 2, 'expected wall and table planes');
  const { recall, falsePositiveRate } = scoreMask(out.mask, truth);
  assert.ok(recall > 0.85, `recall ${recall}`);
  assert.ok(falsePositiveRate < 0.03, `false positive rate ${falsePositiveRate}`);
});

test('no planes found means nothing is dimmed', () => {
  const rng = mulberry32(3);
  const d = new Float32Array(W * H);
  for (let i = 0; i < d.length; i++) d[i] = rng();
  const engine = new SableEngine({ width: W, height: H, params: { maxPlanes: 1 } });
  const out = engine.processDisparity(d);
  const bright = out.mask.reduce((s, v) => s + (v > 0.5 ? 1 : 0), 0);
  assert.ok(bright / d.length > 0.8);
});

test('EMA matches the closed-form variance and jitter', () => {
  const sigma = 1;
  for (const a of [0.1, 0.3, 0.7]) {
    const rng = mulberry32(5);
    const ema = new TemporalMask(1, a);
    let prev = 0;
    const xs = [];
    const dl = [];
    for (let t = 0; t < 200000; t++) {
      const s = ema.update(Float32Array.of(sigma * gaussian(rng)))[0];
      if (t > 100) {
        xs.push(s);
        dl.push(s - prev);
      }
      prev = s;
    }
    const varOf = (v) => v.reduce((s, x) => s + x * x, 0) / v.length;
    const rel = (m, e) => Math.abs(m - e) / e;
    assert.ok(rel(varOf(xs), theory.staticVariance(a, sigma * sigma)) < 0.05, `static a=${a}`);
    assert.ok(rel(varOf(dl), theory.frameJitterVariance(a, sigma * sigma)) < 0.05, `jitter a=${a}`);
  }
});

test('smoothing lowers measured edge jitter versus no smoothing', () => {
  const run = (gain) => {
    const rng = mulberry32(21);
    const engine = new SableEngine({ width: W, height: H, params: { gain } });
    let out;
    for (let f = 0; f < 120; f++) out = engine.processDisparity(makeScene({ rng, noise: 0.012 }).d);
    return out.stats.edgeJitterPx;
  };
  const raw = run(1);
  const smooth = run(0.15);
  assert.ok(smooth < 0.6 * raw, `smooth ${smooth} vs raw ${raw}`);
});

test('hard-edge lag follows the half-crossing formula, not the mean lag', () => {
  const v = 1; // object moves 1 normalised-width fraction per... pixel step below
  const a = 0.15;
  const rng = mulberry32(33);
  const engine = new SableEngine({ width: W, height: H, params: { gain: a } });
  const rows = engine.rows;
  const row = 57; void rows;
  const edgeAt = (f) => {
    const cx = (20 + v * f) / (W - 1);
    const { d } = makeScene({ rng, noise: 0.002, objects: [{ cx, cy: 0.8, r: 0.15, height: 0.18 }] });
    const out = engine.processDisparity(d);
    const base = row * W;
    for (let x = 1; x < W; x++) {
      if (out.mask[base + x - 1] < 0.5 && out.mask[base + x] >= 0.5) {
        return x - 1 + (0.5 - out.mask[base + x - 1]) / (out.mask[base + x] - out.mask[base + x - 1]);
      }
    }
    return NaN;
  };
  // Reference: the unsmoothed edge position for the same motion.
  const ref = new SableEngine({ width: W, height: H, params: { gain: 1 } });
  const refEdge = (f) => {
    const cx = (20 + v * f) / (W - 1);
    const { d } = makeScene({ rng: mulberry32(f + 100), noise: 0, objects: [{ cx, cy: 0.8, r: 0.15, height: 0.18 }] });
    const out = ref.processDisparity(d);
    const base = row * W;
    for (let x = 1; x < W; x++) {
      if (out.mask[base + x - 1] < 0.5 && out.mask[base + x] >= 0.5) {
        return x - 1 + (0.5 - out.mask[base + x - 1]) / (out.mask[base + x] - out.mask[base + x - 1]);
      }
    }
    return NaN;
  };
  let lagSum = 0;
  let n = 0;
  for (let f = 0; f < 40; f++) {
    const e = edgeAt(f);
    const r = refEdge(f);
    if (f >= 25 && Number.isFinite(e) && Number.isFinite(r)) {
      lagSum += (e - r) / v; // edge moves right, so a lagging edge sits to the left of ref
      n++;
    }
  }
  const measured = -lagSum / n; // positive = frames of lag... edge on a left boundary lags by this
  const half = theory.halfCrossingLagFrames(a);
  const mean = theory.meanLagFrames(a);
  assert.ok(Math.abs(measured - half) < 1.0, `measured ${measured}, half ${half}`);
  assert.ok(Math.abs(measured - half) < Math.abs(measured - mean), `measured ${measured}, half ${half}, mean ${mean}`);
});
