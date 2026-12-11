# Sable build plan (BUILD 4 ALL, Dec 5 to Dec 12, 2026)

> **Superseded (Dec 11).** This was the Dec 5 plan for a depth-based handheld build. The
> hackathon build is desk mode (`QuietEngine`, fixed camera); see README.md and
> docs/BENCH_TEST_RUNBOOK.md. The current plan lives in the starter package
> (START_HERE.md, 03 and 07). The project name is Sable: do not use "virtual black
> background". Kept for history and for the depth engine's backend contract.

Deadline: Dec 12, 8:00 PM PST. Submit by the afternoon of Dec 12 (Central), not at the deadline.
Check build4all.devpost.com/rules for the prior-work rule before the first public commit.

> Update Dec 6: the action plan (CVI_ACTION_PLAN.md) makes the fixed-camera `QuietEngine` the
> primary hackathon backend and keeps the depth route as the handheld mode. See README.md.

## What we are building

A browser app that makes a "virtual black background" from a webcam. A depth model estimates
disparity, a plane fit finds surfaces (table, wall), surfaces are dimmed, and objects stay bright.
A temporal filter keeps the mask stable. Live readouts show edge jitter and lag.

It is a proxy for the Quest passthrough design in the MIT THINK proposal. It proves the stability
pipeline and the surface-versus-object logic. It does not prove anything about CVI users.

## Architecture

    webcam -> depthFn -> disparity (w*h floats, 0..1)
           -> findPlanes (RANSAC, every 15 frames, blended)   [src/engine/planefit.js]
           -> objectScore (surface 0, object 1)               [src/engine/mask.js]
           -> TemporalMask (EMA, gain a)                      [src/engine/ema.js]
           -> mask + stats -> frontend shader                 [src/engine/pipeline.js]

Mask convention: 1 = keep bright (object), 0 = dim (surface).
Render rule: brightness = 1 - dim * (1 - mask).

## Backend contract (owner: Miheer)

    import { SableEngine } from './src/engine/pipeline.js';
    import { createDepthEstimator } from './src/engine/depth.js';

    const depthFn = await createDepthEstimator();           // WebGPU, loads model once
    const engine = new SableEngine({ width: 128, height: 96, depthFn });
    engine.setParams({ gain: 0.15, dim: 0.92, tol: 0.03 }); // live from sliders
    const { mask, planes, stats } = await engine.processFrame(videoElement);
    // mask: Float32Array(width*height), values 0..1, buffer reused each frame
    // stats: { frame, edgeJitterPx, lagFramesMean, lagFramesHardEdge }

For frontend work without the model, call `engine.processDisparity(float32Disparity)` with any
array (see `test/synth.js` for a synthetic scene generator).

Parameters: tol (plane tolerance, 0.03), gain (EMA a, 1 = jittery), dim (0..1), maxPlanes (2),
planeEvery (15 frames), planeGain (0.2).

## Frontend contract (owners: teammates)

- Draw video to a canvas, upsample `mask` to video size, apply the render rule in a shader or
  per-pixel loop.
- Sliders: dim, gain a. Readouts: `stats.edgeJitterPx`, lag. Mode label: "Stable" if a < 0.8.
- Seizure safety: gain above 0.8 is the jittery demo. It must sit behind a warning screen and
  must never autoplay.

## Search task and data (owner: teammate)

Port `search_task_v2.html` from the proposal kit. Conditions: raw, physical-board-style
(black cloth behind the objects, shot through the same webcam), virtual background. Save
trial times to a downloadable CSV. Only sighted volunteers aged 13 and up, with consent.

## Schedule

- Dec 5 to 6: engine in repo (done), webcam loop, depth model running, live plane fit.
- Dec 7 to 8: wire mask into the shader, sliders, jitter and lag readouts, tune tol and gain.
- Dec 9 to 10: search task, CSV export, a few pilot runs.
- Dec 11: record the 3-minute demo video (problem, demo, technology, impact).
- Dec 12: Devpost text, public URL (GitHub Pages), submit by afternoon.

## Acceptance tests (the demo must pass these on the demo laptop)

1. Depth model loads and runs at 10 fps or better on WebGPU.
2. A mug and a book on a table stay bright while the table and wall dim.
3. Moving the camera slowly does not make the table flicker between dim and bright.
4. At gain 1.0 the edge jitter readout is clearly higher than at 0.15.
5. The page works from the public URL with no install.

## Known risks

- Depth output polarity (larger = closer) and the model id are unverified. `depth.js` has an
  `invert` flag. Check on first run.
- Single-camera depth is noisy at object edges. If plane fitting is unreliable by Dec 8, fall
  back to a salient-object segmentation model for the mask.
- Objects lying flat (paper) have almost no disparity residual and will be dimmed.
- The EMA lag for a hard-edged mask is ln2 / -ln(1-a) frames at the 0.5 contour, not (1-a)/a.
  The test suite confirms this (3.6 measured vs 4.3 hard-edge formula vs 5.7 mean formula).
  The MATH_NOTE should state which one it means, and the THINK proposal should use the
  hard-edge figure when it discusses visible edge lag.
- Do not claim the tool helps people with CVI. Say it is a prototype tested on sighted users.
