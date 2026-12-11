import { smoothstep } from './util.js';
import { planeAt } from './planefit.js';

// Convention used everywhere: mask value 1 = keep bright (object),
// 0 = dim (surface). The frontend renders:
//   brightness = 1 - dim * (1 - mask)

// A pixel is an object when it sits clearly in front of every fitted plane
// (positive disparity residual above tol). A pixel on or behind any plane is
// treated as surface. With no planes found nothing is dimmed (all ones).
export function objectScore(d, w, h, planes, { tol = 0.03 } = {}) {
  const out = new Float32Array(w * h);
  if (!planes || planes.length === 0) return out.fill(1);
  for (let i = 0; i < w * h; i++) {
    const x = (i % w) / (w - 1);
    const y = Math.floor(i / w) / (h - 1);
    let minRes = Infinity;
    for (let k = 0; k < planes.length; k++) {
      const r = d[i] - planeAt(planes[k], x, y);
      const rp = r > 0 ? r : 0;
      if (rp < minRes) minRes = rp;
    }
    out[i] = smoothstep(tol, 2 * tol, minRes);
  }
  return out;
}
