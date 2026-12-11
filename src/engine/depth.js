// Browser-only wrapper around Transformers.js depth estimation. NOT TESTED:
// it needs a real browser with WebGPU and network access to the model hub.
// Verify two things on first run: the model id below loads, and larger output
// values mean closer. If the output is inverted, set invert: true.

const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers';

export async function createDepthEstimator({
  model = 'onnx-community/depth-anything-v2-small',
  device = 'webgpu',
  invert = false,
} = {}) {
  const { pipeline, RawImage } = await import(TRANSFORMERS_URL);
  const estimator = await pipeline('depth-estimation', model, { device });

  // source: HTMLVideoElement, HTMLCanvasElement or ImageBitmap.
  return async function depthFn(source, w, h) {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(source, 0, 0, w, h);
    const blob = await canvas.convertToBlob();
    const image = await RawImage.fromBlob(blob);
    const out = await estimator(image);
    const t = out.predicted_depth;
    return normalise(t.data, t.dims[t.dims.length - 1], t.dims[t.dims.length - 2], w, h, invert);
  };
}

function percentile(sorted, q) {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];
}

// Robust 2nd to 98th percentile normalisation, then bilinear resize to w by h.
export function normalise(data, srcW, srcH, w, h, invert = false) {
  const sorted = Float32Array.from(data).sort();
  const lo = percentile(sorted, 0.02);
  const hi = percentile(sorted, 0.98);
  const span = Math.max(hi - lo, 1e-6);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = (y / (h - 1)) * (srcH - 1);
    const y0 = Math.floor(fy), y1 = Math.min(srcH - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = (x / (w - 1)) * (srcW - 1);
      const x0 = Math.floor(fx), x1 = Math.min(srcW - 1, x0 + 1), tx = fx - x0;
      const v =
        data[y0 * srcW + x0] * (1 - tx) * (1 - ty) + data[y0 * srcW + x1] * tx * (1 - ty) +
        data[y1 * srcW + x0] * (1 - tx) * ty + data[y1 * srcW + x1] * tx * ty;
      let n = (v - lo) / span;
      n = Math.min(1, Math.max(0, n));
      out[y * w + x] = invert ? 1 - n : n;
    }
  }
  return out;
}
