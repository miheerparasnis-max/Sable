import { dilate, erode, fillHoles } from './morph.js';

// Target-free object segmentation for a fixed camera. Learn the empty table
// (per-pixel mean and std of RGB), then label each pixel with the Horprasert
// brightness/chromaticity split:
//   alpha = brightness distortion (1 = same brightness as the background)
//   CD    = chromaticity distortion, in per-channel sigma units
// Rules, in order:
//   CD > cdThresh           -> object (colour differs)
//   alpha < alphaDark       -> object (too dark to be a soft shadow)
//   alpha < alphaShadow     -> shadow unless local texture differs (texture check)
//   alpha > alphaBright     -> object (bright object on a darker table)
//   otherwise               -> table
// Global auto-exposure is estimated as the median luma ratio and divided out first.

export const BG_DEFAULTS = {
  sigmaFloor: 3,        // minimum per-channel std, in 0..255 units
  cdThresh: 3.0,
  alphaDark: 0.45,
  alphaShadow: 0.82,
  alphaBright: 1.3,
  nccShadow: 0.6,       // texture correlation needed to call a dark pixel a shadow
  nccRadius: 2,         // texture patch half-width: 2 = 5x5 (synthetic test: 3x3 missed 25% of a dark block)
  exposureComp: true,
  openRadius: 1,
  margin: 2,            // dilation safety margin in pixels
};

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

export class BackgroundModel {
  constructor(w, h, params = {}) {
    this.w = w;
    this.h = h;
    this.p = { ...BG_DEFAULTS, ...params };
    this.mean = null;
    this.std = null;
    this.lumaMean = null;
  }

  // frames: array of RGBA Uint8ClampedArray (w*h*4) of the EMPTY table.
  learn(frames) {
    const n = this.w * this.h;
    if (frames.length < 5) throw new Error('learn() needs at least 5 frames of the empty table');
    const mean = new Float64Array(n * 3);
    const m2 = new Float64Array(n * 3);
    frames.forEach((f, t) => {
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < 3; c++) {
          const x = f[i * 4 + c];
          const k = i * 3 + c;
          const d = x - mean[k];
          mean[k] += d / (t + 1);
          m2[k] += d * (x - mean[k]);
        }
      }
    });
    this.mean = new Float32Array(n * 3);
    this.std = new Float32Array(n * 3);
    this.lumaMean = new Float32Array(n);
    for (let k = 0; k < n * 3; k++) {
      this.mean[k] = mean[k];
      this.std[k] = Math.max(Math.sqrt(m2[k] / (frames.length - 1)), this.p.sigmaFloor);
    }
    for (let i = 0; i < n; i++) {
      this.lumaMean[i] = luma(this.mean[i * 3], this.mean[i * 3 + 1], this.mean[i * 3 + 2]);
    }
  }

  get learned() {
    return this.mean !== null;
  }

  estimateExposure(rgba) {
    const n = this.w * this.h;
    const stride = Math.max(1, Math.floor(n / 2000));
    const ratios = [];
    for (let i = 0; i < n; i += stride) {
      const lb = this.lumaMean[i];
      if (lb < 30) continue;
      ratios.push(luma(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) / lb);
    }
    if (ratios.length < 20) return 1;
    ratios.sort((a, b) => a - b);
    return Math.min(2, Math.max(0.5, ratios[ratios.length >> 1]));
  }

  // Returns { raw: Uint8Array (1 = object), exposure }.
  classify(rgba) {
    if (!this.learned) throw new Error('BackgroundModel.classify() called before learn()');
    const { w, h, p } = this;
    const n = w * h;
    const g = p.exposureComp ? this.estimateExposure(rgba) : 1;
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) lum[i] = luma(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) / g;

    const label = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let num = 0, den = 0;
      const I = [rgba[i * 4] / g, rgba[i * 4 + 1] / g, rgba[i * 4 + 2] / g];
      for (let c = 0; c < 3; c++) {
        const E = this.mean[i * 3 + c];
        const s2 = this.std[i * 3 + c] ** 2;
        num += (I[c] * E) / s2;
        den += (E * E) / s2;
      }
      const alpha = num / den;
      let cd2 = 0;
      for (let c = 0; c < 3; c++) {
        const E = this.mean[i * 3 + c];
        const s = this.std[i * 3 + c];
        cd2 += ((I[c] - alpha * E) / s) ** 2;
      }
      const cd = Math.sqrt(cd2 / 3);
      if (cd > p.cdThresh) label[i] = 1;
      else if (alpha < p.alphaDark) label[i] = 1;
      else if (alpha < p.alphaShadow) label[i] = this._textureDiffers(lum, i) ? 1 : 0;
      else if (alpha > p.alphaBright) label[i] = 1;
    }

    let raw = label;
    if (p.openRadius > 0) raw = dilate(erode(raw, w, h, p.openRadius), w, h, p.openRadius);
    raw = fillHoles(raw, w, h);
    raw = dilate(raw, w, h, p.margin);
    return { raw, exposure: g };
  }

  // Normalised cross-correlation of luma against the background luma over a
  // (2r+1)x(2r+1) patch, r = nccRadius. Flat background patches carry no texture
  // to compare, so they count as shadow.
  _textureDiffers(lum, i) {
    const { w, h } = this;
    const r = this.p.nccRadius;
    const x = i % w, y = (i / w) | 0;
    if (x < r || y < r || x > w - 1 - r || y > h - 1 - r) return false;
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const j = i + dy * w + dx;
        const a = lum[j], b = this.lumaMean[j];
        sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n++;
      }
    }
    const va = saa - (sa * sa) / n;
    const vb = sbb - (sb * sb) / n;
    const cov = sab - (sa * sb) / n;
    const floor = n * (this.p.sigmaFloor * 1.5) ** 2;
    if (vb < floor) return false;
    if (va < 1e-6) return true;
    return cov / Math.sqrt(va * vb) < this.p.nccShadow;
  }
}
