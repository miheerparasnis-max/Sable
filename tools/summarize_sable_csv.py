"""
Summarize one or more CSVs from Sable's "Record measurements" button.

One line per file, smoothing setting and phase ("still" = the first 30 s with nothing
moving, "moving" = the next 30 s; target E1 is judged on "still"). Columns:
  rows            frames in the group
  frame_ms        mean time to grab, classify and draw one frame (must stay under cam_interval_ms)
  darkened_pct    mean share of the view darkened
  flip_frac       mean share of mask pixels that changed from the previous frame (shown mask)
  raw_flip_frac   the same before smoothing; flip_frac / raw_flip_frac shows what smoothing removed
  iou_mean, iou_p05   frame-to-frame mask IoU, mean and 5th percentile (the bad moments)
  show_lag, hide_lag  step-event lag in frames, cumulative over the whole recording
                      (the app's last value), with the number of pixel events behind it
  restarts        frame-loop restarts during the recording (should be 0)

Older CSVs without the phase, loop_restarts or lag-count columns still work.
Usage: python3 summarize_sable_csv.py sable_measurements_*.csv
Needs: pip install pandas numpy
"""
import sys
import pandas as pd

frames = []
for p in sys.argv[1:]:
    d = pd.read_csv(p)
    d["file"] = p.split("/")[-1]
    frames.append(d)
if not frames:
    sys.exit(__doc__)
d = pd.concat(frames, ignore_index=True)
for col in ["show_lag_frames", "hide_lag_frames", "show_lag_n", "hide_lag_n", "loop_restarts"]:
    if col not in d:
        d[col] = float("nan")
    d[col] = pd.to_numeric(d[col], errors="coerce")
if "phase" not in d:
    d["phase"] = "all"
d["phase"] = d["phase"].fillna("all")
iou_col = "iou_prev" if "iou_prev" in d else "iou_prev_smooth"

summary = d.groupby(["file", "smoothing_on", "phase"], sort=False).agg(
    rows=("t_ms", "size"),
    frame_ms=("frame_ms", "mean"),
    darkened_pct=("darkened_pct", "mean"),
    flip_frac=("flip_frac", "mean"),
    raw_flip_frac=("raw_flip_frac", "mean"),
    iou_mean=(iou_col, "mean"),
    iou_p05=(iou_col, lambda s: s.quantile(0.05)),
    cam_interval_ms=("camera_frame_interval_ms", "median"),
)
# Lag columns are running averages over the recording, so report each file's last value.
last = d.groupby(["file", "smoothing_on"], sort=False).last()
lag = pd.DataFrame({
    "show_lag": last["show_lag_frames"], "show_n": last["show_lag_n"],
    "hide_lag": last["hide_lag_frames"], "hide_n": last["hide_lag_n"],
    "restarts": d.groupby(["file", "smoothing_on"], sort=False)["loop_restarts"].agg(lambda s: s.max() - s.min()),
})
pd.set_option("display.width", 220)
pd.set_option("display.max_colwidth", 70)
print(summary.round(4).to_string())
print()
print("Step-event lag over each whole recording (frames; n = pixel events):")
print(lag.round(2).to_string())
