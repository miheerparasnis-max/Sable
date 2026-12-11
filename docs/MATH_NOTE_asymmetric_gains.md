# Add to MATH_NOTE.md: asymmetric gains

The mask uses separate gains: a_s to show an object (raw 0 to 1) and a_h to hide one (raw 1 to 0),
with a_s > a_h. Clipping an object is worse than leaving a little background lit, which is the
same asymmetry as the safety margin M.

For a step in the raw label at frame 0, the smoothed value after k updates is
s_k = 1 - (1 - a_s)^(k+1) when showing and s_k = (1 - a_h)^(k+1) when hiding, counting the
update on the flip frame itself. The visible state changes at the first k with s_k >= 0.5
(showing) or s_k < 0.5 (hiding), so

    L(a) = ceil( ln 2 / -ln(1 - a) ) - 1   frames.

At the defaults a_s = 0.48 and a_h = 0.17 this gives L = 1 frame to show and 3 frames to hide.
This matches the synthetic-video measurement in the QuietView app (1.0 and 2.9).

Do not use (1 - a) / a for this. That expression is the mean delay of the filtered signal for
a ramp input (1.1 and 4.9 frames here). The visible edge of a hard-edged mask is where the
smoothed value crosses 0.5, which happens sooner. The Sable test suite checks the crossing
formula against a moving edge (measured 3.6 frames at a = 0.15, against 4.3 continuous and
5.7 mean).

Static-scene flicker needs care. For a pixel with false-positive probability p per frame, the
unthresholded jitter is set by both gains, not only the smaller one. In a synthetic noisy-table
test the thresholded mask flipped 6.5% of pixels per frame raw, 2.6% at (0.48, 0.17) and 3.7%
at (0.48, 0.08). Lowering a_h further did not reduce flicker. Choose the gains from real webcam
CSVs, not from the closed form alone.

## How the app measures lag (updated Dec 11)

The lag meter (`LagMeter` in `src/engine/metrics.js`) counts only step events: a pixel's raw
label flips after holding its old value for at least 5 frames, with the smoothed value settled
within 0.1 of the old state, and the raw label then keeps the new value for at least 5 frames.
The lag is the number of frames from the flip (frame 0) to the first frame the smoothed mask is
on the new side of 0.5, which is the quantity L(a) above.

The first version counted every raw flip. On a noisy table, pixels that flicker from camera
noise cross 0.5 almost at once because their smoothed value is already part-way, and they
outnumber the object pixels. In a synthetic noisy-table test that version reported a show lag
of 0.13 to 0.25 frames instead of 1. With the step rule the same test gives 1.0 and 3.0, and the
headless-browser run on a synthetic video gave 1.0 and 3.0 over 1,044 and 3,634 pixel events.
