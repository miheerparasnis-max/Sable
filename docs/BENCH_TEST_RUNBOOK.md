# Bench test B1 runbook (desk mode, real webcam)

This is guide `03_BUILD_AND_BENCH_TEST.md` section 5, rewritten step by step for the
current page. Button names below are the ones on the page. No people are tested, so no
approval is needed.

**Time:** the full test (6 scenes × 2 cameras × smoothing on and off) is about 2.5 hours.
If you only have 75 minutes before the demo video, run the **short version** at the end.

## 0. Set up (15 min)

- A laptop with Chrome, and Python 3 with `pip install numpy pandas pillow scipy`.
- In the repository folder: `python3 -m http.server 8000`, then open http://localhost:8000.
- For the phone camera: host the page (README, "Hosting") and open the https link on the phone,
  or use the phone as a webcam for the laptop.
- Camera 40 to 70 cm above the table, pointing straight down, fixed (mount or books). Light from
  above, no window light. On a phone, turn off auto-switching lenses if you can.
- Objects: busy patterned cloth, wood or school desk, 16 small toys, a playing card, a coin, a sheet
  of white paper, a dark grey or black object, a movable lamp.
- Make a folder for today, for example `bench/2026-12-11/`. Set Chrome to ask where to save
  downloads, or move files from Downloads into this folder after each scene.

## 1. One recording (repeat for every scene, camera and smoothing setting)

1. Type the scene code (S1 to S6) in **Scene** and the camera in **Camera name** (for example
   `laptop` or `phone`). These go into every file name and CSV row.
2. Empty surface. Press **Learn empty table**, then take your hands away during the 2-second countdown.
3. Put the scene's objects down. Wait 5 seconds.
4. Press **Record measurements**. It beeps.
   - For 30 s, touch nothing. The badge on the video says "REC · keep still".
   - At the second beep, one person slowly moves one object around, adds two objects and removes
     two, for 30 s.
   - Two beeps: the CSV downloads by itself (`sable_measurements_<scene>_<camera>_smoothing-on_….csv`).
5. Press **Turn off smoothing** (the edges may flicker; that is the point of this run) and repeat
   step 4. Then press **Turn on smoothing** again.

## 2. Frames for object scoring (3 per scene, 10 s apart)

1. With the objects down and Sable on, press **Save frame + mask** (or P). The view freezes and
   three files download: `S1_f1_original.png`, `S1_f1_sable.png`, `S1_f1_mask.png`.
   Chrome may ask to allow multiple downloads the first time: allow it.
2. Press **Unfreeze**, wait 10 s, and save again (`_f2`, then `_f3`).
3. Labeling (can be done later, by anyone): open `S1_f1_original.png` in Paint, Preview,
   Photopea or GIMP. Paint every object and hand solid magenta `#FF00FF`, edges included, nothing
   else. Shadows and table texture are not objects. Save as `S1_f1_labels.png`.
   A second person labels the same three S1 frames separately, to check agreement.
4. Score:

       python3 tools/score_foreground.py S1_f1_original.png S1_f1_sable.png S1_f1_labels.png

   Copy `fg_darkened_pct`, `edge_band_fg_darkened_pct`, `worst_object_fg_darkened_pct` and
   `bg_darkened_pct` into `templates/results_log.csv` (one row per metric). Once, rerun with
   `--ratio 0.5` and `--ratio 0.7`; if a number moves by more than 0.5 points, report all three.

`_sable.png` is drawn with Sable fully on, no compare split, no outline and no numbers, so the
score measures darkening only.

## 3. The six scenes

| Scene | Surface | Objects | What it tests |
|---|---|---|---|
| S1 | Busy patterned cloth | 4 toys | The normal case |
| S2 | Busy patterned cloth | 10 toys, two the same colour as the cloth | Camouflage |
| S3 | Wood or school desk | 4 toys + a black object | Dark object vs shadow |
| S4 | Busy cloth | Playing card, coin, sheet of paper, 1 toy | Flat objects (reported separately) |
| S5 | Busy cloth | 4 toys, lamp moved during the moving phase | Lighting change |
| S6 | Busy cloth | 4 toys, a hand reaching in and out during the moving phase | Hands |

## 4. Summarize

    python3 tools/summarize_sable_csv.py bench/2026-12-11/sable_measurements_*.csv

For each file it prints the still and moving phases separately. Write these into the results log:

- `iou_mean` and `iou_p05` for the **still** phase with smoothing on. Target E1: mean ≥ 0.9.
- `flip_frac` with smoothing on versus off. With smoothing off, `flip_frac` equals `raw_flip_frac`.
- `show_lag` and `hide_lag` (step events, whole recording). At the default speeds expect about 1
  and 3 frames. A small `show_n` or `hide_n` (under about 100) means few objects moved: say so.
- `frame_ms`: must stay below `cam_interval_ms` (about 33 ms at 30 fps), or frames are dropped.
- `restarts` should be 0. If not, the browser paused the camera loop during that recording:
  redo it.

## 5. Pass or fail (draft thresholds from guide 03 §5.3; confirm as a team)

- Median `fg_darkened_pct` across all scored frames ≤ 1%.
- `worst_object_fg_darkened_pct` ≤ 5% in every frame of S1, S2, S3, S5, S6. S4 is reported on its own.
- Median `bg_darkened_pct` ≥ 85%.

If a threshold fails, do not lower it quietly. Write the numbers and the reason in the results
log, then try one fix and rescore:

- Object edges darkened: raise **Safety margin** by 1.
- Camouflaged objects darkened: record it as a known limit (expected; the synthetic test also lost
  about a third of a camouflaged toy).
- The whole table lights up after the lamp moves: press **Reset** and learn again; note it.
- Dark object darkened like a shadow: note how much, and which surface.

## 6. Failures to write down when they happen

1. Camera exposure jumps when a dark object enters (check "Camera exposure change").
2. White paper on a white table (cannot be separated by colour; known limit).
3. Hard lamp shadows read as objects.
4. The camera is bumped (the page warns that most of the view changed).
5. A phone camera refocuses or switches lens.

Send the top 3 to the build thread with a saved frame of each.

## Short version (about 75 min)

One camera (the one you will film the demo with), smoothing on and off:

1. S1, S3, S4 and S6: one smoothing-on recording each, plus one smoothing-off recording of S1.
2. Save 3 frames each of S1, S3 and S4. Label S1 and S3 tonight; S4 can be shown as the honest
   failure case.
3. Run the summary and scoring, then fill the four numbers on the results card: frame time, objects
   darkened %, background darkened %, IoU (still, smoothing on).

Say on Devpost which scenes and how many frames the numbers come from.
