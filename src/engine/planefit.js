import { mulberry32 } from './util.js';

// Planar surfaces have disparity (inverse depth) that is affine in image
// coordinates: d(x, y) = a*x + b*y + c, with x and y normalised to [0, 1].
// A monocular depth model returns disparity only up to an unknown scale and
// shift, and an affine map of an affine function is still affine, so the plane
// model survives that ambiguity.

function solve3(A, b) {
  const [a0, a1, a2, a3, a4, a5, a6, a7, a8] = A;
  const det =
    a0 * (a4 * a8 - a5 * a7) - a1 * (a3 * a8 - a5 * a6) + a2 * (a3 * a7 - a4 * a6);
  if (Math.abs(det) < 1e-12) return null;
  const x =
    (b[0] * (a4 * a8 - a5 * a7) - a1 * (b[1] * a8 - a5 * b[2]) + a2 * (b[1] * a7 - a4 * b[2])) / det;
  const y =
    (a0 * (b[1] * a8 - a5 * b[2]) - b[0] * (a3 * a8 - a5 * a6) + a2 * (a3 * b[2] - b[1] * a6)) / det;
  const z =
    (a0 * (a4 * b[2] - b[1] * a7) - a1 * (a3 * b[2] - b[1] * a6) + b[0] * (a3 * a7 - a4 * a6)) / det;
  return [x, y, z];
}

export function planeAt(p, x, y) {
  return p.a * x + p.b * y + p.c;
}

function refitLeastSquares(d, w, h, inlierIdx) {
  let sxx = 0, sxy = 0, sx = 0, syy = 0, sy = 0, n = 0, sxd = 0, syd = 0, sd = 0;
  for (let k = 0; k < inlierIdx.length; k++) {
    const i = inlierIdx[k];
    const x = (i % w) / (w - 1);
    const y = Math.floor(i / w) / (h - 1);
    const v = d[i];
    sxx += x * x; sxy += x * y; sx += x; syy += y * y; sy += y; n += 1;
    sxd += x * v; syd += y * v; sd += v;
  }
  const sol = solve3([sxx, sxy, sx, sxy, syy, sy, sx, sy, n], [sxd, syd, sd]);
  return sol ? { a: sol[0], b: sol[1], c: sol[2] } : null;
}

export function fitPlane(
  d, w, h,
  { tol = 0.03, iters = 200, minInlierFrac = 0.08, rng = mulberry32(1), eligible = null } = {}
) {
  const all = [];
  for (let i = 0; i < w * h; i++) if (!eligible || eligible[i]) all.push(i);
  if (all.length < 3) return null;

  const stride = Math.max(1, Math.floor(all.length / 2500));
  const scored = [];
  for (let k = 0; k < all.length; k += stride) scored.push(all[k]);

  let best = null;
  let bestCount = 0;
  for (let it = 0; it < iters; it++) {
    const i0 = all[Math.floor(rng() * all.length)];
    const i1 = all[Math.floor(rng() * all.length)];
    const i2 = all[Math.floor(rng() * all.length)];
    if (i0 === i1 || i1 === i2 || i0 === i2) continue;
    const idx = [i0, i1, i2];
    const A = [];
    const b = [];
    for (const i of idx) {
      A.push((i % w) / (w - 1), Math.floor(i / w) / (h - 1), 1);
      b.push(d[i]);
    }
    const sol = solve3(A, b);
    if (!sol) continue;
    const p = { a: sol[0], b: sol[1], c: sol[2] };
    let count = 0;
    for (let k = 0; k < scored.length; k++) {
      const i = scored[k];
      const x = (i % w) / (w - 1);
      const y = Math.floor(i / w) / (h - 1);
      if (Math.abs(d[i] - planeAt(p, x, y)) < tol) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = p;
    }
  }
  if (!best) return null;

  const inliers = [];
  for (let k = 0; k < all.length; k++) {
    const i = all[k];
    const x = (i % w) / (w - 1);
    const y = Math.floor(i / w) / (h - 1);
    if (Math.abs(d[i] - planeAt(best, x, y)) < tol) inliers.push(i);
  }
  if (inliers.length / all.length < minInlierFrac) return null;
  const refined = refitLeastSquares(d, w, h, inliers) || best;
  return { ...refined, inlierFrac: inliers.length / (w * h) };
}

// Sequential RANSAC: fit the dominant plane, remove its inliers, repeat.
export function findPlanes(d, w, h, { maxPlanes = 2, tol = 0.03, rng = mulberry32(7), ...rest } = {}) {
  const eligible = new Uint8Array(w * h).fill(1);
  const planes = [];
  for (let n = 0; n < maxPlanes; n++) {
    const p = fitPlane(d, w, h, { tol, rng, eligible, ...rest });
    if (!p) break;
    planes.push(p);
    for (let i = 0; i < w * h; i++) {
      if (!eligible[i]) continue;
      const x = (i % w) / (w - 1);
      const y = Math.floor(i / w) / (h - 1);
      if (Math.abs(d[i] - planeAt(p, x, y)) < tol * 1.5) eligible[i] = 0;
    }
  }
  return planes;
}
