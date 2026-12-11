import { gaussian } from '../src/engine/util.js';

// Synthetic disparity scene: a wall plane on top, a table plane below, and
// discs standing on the table (closer to the camera, so higher disparity).
export const W = 96;
export const H = 72;
const TABLE_Y = 0.55;

export function makeScene({ objects = [{ cx: 0.4, cy: 0.8, r: 0.1, height: 0.18 }], noise = 0.005, rng }) {
  const d = new Float32Array(W * H);
  const truth = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const nx = x / (W - 1);
      const ny = y / (H - 1);
      let v = ny < TABLE_Y ? 0.1 + 0.02 * nx : 0.25 + 0.35 * (ny - TABLE_Y);
      for (const o of objects) {
        const dx = (nx - o.cx) * (W / H);
        const dy = ny - o.cy;
        if (dx * dx + dy * dy < o.r * o.r) {
          v += o.height;
          truth[y * W + x] = 1;
        }
      }
      d[y * W + x] = v + (noise ? noise * gaussian(rng) : 0);
    }
  }
  return { d, truth };
}

export function scoreMask(mask, truth) {
  let tp = 0, fn = 0, fp = 0, tn = 0;
  for (let i = 0; i < truth.length; i++) {
    const m = mask[i] >= 0.5;
    if (truth[i] && m) tp++;
    else if (truth[i]) fn++;
    else if (m) fp++;
    else tn++;
  }
  return { recall: tp / (tp + fn), falsePositiveRate: fp / (fp + tn) };
}
