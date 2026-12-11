import { clamp } from './util.js';

// Per-pixel exponential moving average of the mask: s_t = s_{t-1} + a (x_t - s_{t-1}).
// a = 1 means no smoothing (jittery). Small a is stable but lags moving objects.
export class TemporalMask {
  constructor(n, gain = 0.15) {
    this.s = new Float32Array(n);
    this.gain = gain;
    this.ready = false;
  }

  setGain(a) {
    this.gain = clamp(a, 0.01, 1);
  }

  // Returns an internal buffer that is overwritten on the next call.
  update(raw) {
    const s = this.s;
    if (!this.ready) {
      s.set(raw);
      this.ready = true;
      return s;
    }
    const a = this.gain;
    for (let i = 0; i < s.length; i++) s[i] += a * (raw[i] - s[i]);
    return s;
  }
}

// Asymmetric EMA: fast to show an object (gain up), slow to hide it (gain down).
// Clipping an object is worse than leaving a little background lit.
export class AsymmetricMask {
  constructor(n, up = 0.48, down = 0.17) {
    this.s = new Float32Array(n);
    this.up = up;
    this.down = down;
    this.ready = false;
  }

  setGains(up, down) {
    this.up = clamp(up, 0.01, 1);
    this.down = clamp(down, 0.01, 1);
  }

  // raw: Uint8Array or Float32Array of 0/1. Returns an internal buffer.
  update(raw) {
    const s = this.s;
    if (!this.ready) {
      for (let i = 0; i < s.length; i++) s[i] = raw[i];
      this.ready = true;
      return s;
    }
    for (let i = 0; i < s.length; i++) {
      const x = raw[i];
      s[i] += (x > s[i] ? this.up : this.down) * (x - s[i]);
    }
    return s;
  }
}

// Closed forms for white observation noise of variance sigma2 on a static scene.
export const theory = {
  staticVariance: (a, sigma2) => (a * sigma2) / (2 - a),
  frameJitterVariance: (a, sigma2) => (2 * a * a * sigma2) / (2 - a),
  // Mean delay of the filtered signal for a ramp input, in frames.
  meanLagFrames: (a) => (1 - a) / a,
  // Delay of the 0.5 crossing for a hard step input, in frames.
  halfCrossingLagFrames: (a) => (a >= 1 ? 0 : Math.LN2 / -Math.log(1 - a)),
  // Whole frames between a raw flip (counted as frame 0) and the first frame the
  // smoothed value is on the new side of 0.5, for a step input. This is the figure
  // a per-frame lag meter measures. a=0.48 gives 1, a=0.17 gives 3.
  discreteCrossingLagFrames: (a) => {
    if (a >= 0.5) return 0;
    return Math.ceil(Math.LN2 / -Math.log(1 - a) - 1e-9) - 1;
  },
  // Steady-state Kalman gain for a random-walk state, lambda = q / sigma2.
  optimalGain: (lambda) => (-lambda + Math.sqrt(lambda * lambda + 4 * lambda)) / 2,
};
