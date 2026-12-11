import { findPlanes } from './planefit.js';
import { objectScore } from './mask.js';
import { TemporalMask } from './ema.js';
import { edgePositions, EdgeJitter } from './metrics.js';
import { theory } from './ema.js';

const DEFAULTS = {
  tol: 0.03,        // plane inlier tolerance in normalised disparity
  gain: 0.15,       // EMA gain on the mask (1 = no smoothing)
  dim: 0.92,        // how dark surfaces become, 0..1
  maxPlanes: 2,
  planeEvery: 15,   // refit planes every N frames
  planeGain: 0.2,   // blend factor for plane parameters across refits
  planeMatchDist: 0.15,
};

function paramDist(p, q) {
  return Math.abs(p.a - q.a) + Math.abs(p.b - q.b) + Math.abs(p.c - q.c);
}

export class SableEngine {
  // depthFn(source, w, h) -> Promise<Float32Array> of normalised disparity in [0, 1], length w*h.
  constructor({ width = 128, height = 96, depthFn = null, params = {} } = {}) {
    this.w = width;
    this.h = height;
    this.depthFn = depthFn;
    this.params = { ...DEFAULTS, ...params };
    this.temporal = new TemporalMask(width * height, this.params.gain);
    this.planes = [];
    this.frame = 0;
    this.jitter = new EdgeJitter(60);
    this.rows = [];
    for (let k = 1; k <= 8; k++) this.rows.push(Math.floor((k * (height - 1)) / 9));
  }

  setParams(p) {
    Object.assign(this.params, p);
    if (p.gain !== undefined) this.temporal.setGain(p.gain);
  }

  async processFrame(source) {
    if (!this.depthFn) throw new Error('SableEngine needs a depthFn to process video frames');
    const d = await this.depthFn(source, this.w, this.h);
    return this.processDisparity(d);
  }

  processDisparity(d) {
    const P = this.params;
    if (this.frame % P.planeEvery === 0 || this.planes.length === 0) this._refit(d);
    this.frame++;
    const raw = objectScore(d, this.w, this.h, this.planes, { tol: P.tol });
    const mask = this.temporal.update(raw);
    this.jitter.push(edgePositions(mask, this.w, this.rows));
    return {
      mask,
      raw,
      planes: this.planes,
      stats: {
        frame: this.frame,
        edgeJitterPx: this.jitter.rms(),
        lagFramesMean: theory.meanLagFrames(this.temporal.gain),
        lagFramesHardEdge: theory.halfCrossingLagFrames(this.temporal.gain),
      },
    };
  }

  _refit(d) {
    const P = this.params;
    const fresh = findPlanes(d, this.w, this.h, { maxPlanes: P.maxPlanes, tol: P.tol });
    if (this.planes.length === 0) {
      this.planes = fresh;
      return;
    }
    // Match each fresh plane to the nearest old one and blend, so surfaces stay world-locked.
    this.planes = fresh.map((f) => {
      let best = null;
      let bestDist = Infinity;
      for (const o of this.planes) {
        const dist = paramDist(f, o);
        if (dist < bestDist) {
          bestDist = dist;
          best = o;
        }
      }
      if (!best || bestDist > P.planeMatchDist) return f;
      const g = P.planeGain;
      return {
        a: best.a + g * (f.a - best.a),
        b: best.b + g * (f.b - best.b),
        c: best.c + g * (f.c - best.c),
        inlierFrac: f.inlierFrac,
      };
    });
  }
}
