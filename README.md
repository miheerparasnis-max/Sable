# Sable

Sable darkens a cluttered table in a live camera view and keeps every object at full
brightness. It is a portable version of the black board that teachers of students with
visual impairments (TVIs) put behind objects for students with cerebral visual
impairment (CVI). It does not need to know what the user is looking for: it learns
what the empty table looks like and darkens only the table.

Research prototype. Not a medical device. Not yet tested with people who have CVI.
The video never leaves the device.

## Run it

Browsers allow camera access only on `https://` or `localhost`, so serve the folder:

    python3 -m http.server 8000

and open http://localhost:8000 in Chrome, Edge, Safari or Firefox. Opening
`index.html` straight from the file system does not work.

1. Point the camera down at the table and fix it in place (an overhead phone mount or a stack of books).
2. **Start camera.** On a laptop with two cameras, pick one in the Camera menu.
3. Clear the table and press **Learn empty table**. There is a 2-second countdown so you can take your hands away.
4. Put objects down. Sable darkens the table and leaves each object, with a small safety margin around it.

If the camera moves, press **Reset** and learn again. The page warns you when most of
the view has changed.

### Controls

| Control | What it does | Key |
|---|---|---|
| Sable: ON / OFF | Fades the dark layer in or out (300 ms; nothing switches instantly) | S |
| Freeze | Holds the current frame and its mask | F |
| Save frame + mask | Freezes and downloads `<scene>_f<k>_original.png`, `_sable.png`, `_mask.png` from one frame | P |
| Full screen | Shows only the camera view, for demos and video recording | V |
| Compare slider | Original on the left of the line, Sable on the right | |
| Background colour | Black, dark blue, grey or white | |
| Darkness | How strongly the table is darkened | |
| Outline around objects | Off, yellow, red or white | |
| Safety margin | Extra pixels kept around each object | |
| Numbers on video | Draws frame time, IoU and % darkened onto the view (for the demo video) | |
| Record measurements | 30 s with nothing moving, then 30 s while you move objects, then downloads a CSV | R |
| Turn off smoothing | Shows the raw per-frame mask, for the smoothing on/off comparison. Edges may flicker. | M |
| Show speed / Hide speed | Gains of the smoothing filter (default 0.48 and 0.17) | |
| Language | English or Spanish | |

## Bench test

Step-by-step instructions, matched to these buttons: [docs/BENCH_TEST_RUNBOOK.md](docs/BENCH_TEST_RUNBOOK.md).
Analysis tools are in [tools/](tools/), blank logs in [templates/](templates/).

    python3 -m pip install numpy pandas pillow scipy
    python3 tools/summarize_sable_csv.py sable_measurements_*.csv
    python3 tools/score_foreground.py S1_f1_original.png S1_f1_sable.png S1_f1_labels.png

## How it works

Desk mode, `QuietEngine` in [src/engine/quiet.js](src/engine/quiet.js):

1. **Learn the empty table:** 25 frames give a mean and spread for every pixel of a 160-pixel-wide grid.
2. **Table or object, per pixel:** the brightness and colour split of Horprasert et al. (1999). A shadow keeps the table's colour and only gets darker.
3. **Shadow or dark object:** a dark object can have a shadow's colour. A 5×5 texture comparison with the learned table tells them apart: a shadow keeps the table's texture, an object covers it.
4. **Camera exposure:** the camera's automatic brightness change is estimated from the whole view and divided out.
5. **Clean-up:** remove specks, fill holes inside objects, and add a safety margin (dilation).
6. **Smoothing, fast to show and slow to hide:** a new object is visible within 1 frame; a removed one fades over about 3 frames. Darkening a real object is the worse error, so the filter leans toward showing.
7. **Draw:** the dark layer is drawn at grid size and scaled up, which feathers its edges.

Every frame is logged (frame time, % darkened, flicker before and after smoothing,
frame-to-frame IoU, exposure, step-event show and hide lag). See
[src/engine/metrics.js](src/engine/metrics.js) for the column definitions.

`SableEngine` ([src/engine/pipeline.js](src/engine/pipeline.js)) is an earlier handheld
design: monocular depth plus a plane fit. It is not used by the page and has not been
run on a real camera.

## Tests

    npm test

Node 20 or newer, no dependencies. All tests use synthetic frames, not real camera data.

The page itself was checked in headless Chrome with a synthetic tabletop video as the
camera (Dec 11), scored with `tools/score_foreground.py` against the known object
outlines. On that synthetic video: 5 ordinary toys and a flat card 0% darkened, a
shadow-coloured dark block 2.8% darkened, a camouflaged toy (cloth colours, different
pattern) 32% darkened, 93.7% of the cloth darkened, frame-to-frame IoU 0.998 on the
still scene, show and hide lag 1.0 and 3.0 frames, about 4 ms per frame on a MacBook.
**These are not real-camera results.** The real-webcam bench test
is what goes in the Devpost text and the THINK proposal.

## Hosting

    npm run build

copies only the page (`index.html`, `src/` and `assets/`) into `dist/`. Drag `dist/` onto
https://app.netlify.com/drop for a free https link. Do not drag the whole repository
folder: it includes tools, tests and large 3D files.

GitHub Pages also works but needs a public repository.

## Credits

Prototype code drafted with Claude (Anthropic). Colour model: Horprasert, Harwood and
Davis (1999). Clutter research: Manley, Bennett and Merabet (2022). Fonts: Montserrat and
Montserrat Alternates, SIL Open Font License (licences in `assets/fonts/`).
