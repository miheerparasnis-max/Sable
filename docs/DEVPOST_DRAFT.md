# Devpost text draft (Build4All, due Sat Dec 12, 8:00 PM PST = 10:00 PM Houston)

Updated Dec 11 from guide 07 section 4 to match the code in this repository. Fill every
**[FILL]** from the real-webcam bench test (docs/BENCH_TEST_RUNBOOK.md). Wording rules from the
plan still apply: do not say Sable helps people with CVI, improves vision, or is a therapy.

---

**Inspiration.** Cerebral visual impairment (CVI) is vision loss caused by the brain, not the
eyes. For many people with CVI, a busy background makes objects much harder to find. Teachers
handle this with a black board behind the objects and black cloth under them, but a board only
works at one desk. We wanted the board's effect anywhere there is a camera.

**What it does.** Point a phone or laptop camera at an empty table and press Learn. When you put
things down, Sable darkens the table in the live view and leaves every object, toy and hand at
full brightness. It does not need to know what you are looking for, so it works with any object,
not a list of object types. A compare slider shows the original next to Sable. You can choose
the background colour (black, dark blue, grey or white), add an outline around objects, and use
it in English or Spanish, by keyboard, or full screen. Nothing is uploaded.

**How we built it.** A small set of JavaScript modules running in the browser, with no libraries.
Sable learns each pixel's colour and spread on the empty table, then labels every new frame
pixel by pixel as table or object using the brightness and colour split of Horprasert et al.
(1999): a shadow keeps the table's colour and only gets darker. A 5×5 texture comparison tells
a dark object from a shadow, because a shadow keeps the table's texture and an object covers it.
It divides out the camera's automatic exposure changes, removes specks, fills holes, and adds a
safety margin around each object. A smoothing filter shows new objects within 1 frame and hides
removed ones over about 3, because darkening a real object is the worse mistake. Every frame is
logged to a CSV (frame time, % darkened, flicker before and after smoothing, frame-to-frame
mask overlap, show and hide lag), and a Save frame + mask button exports matching images so we
could score object preservation against frames we labeled by hand.

**Measured (real webcam, [FILL: date], [FILL: scenes, cameras, number of scored frames]).**
- Objects darkened: median [FILL]%, worst object [FILL]% (flat objects reported separately: [FILL]).
- Background darkened: median [FILL]%.
- Mask stability (frame-to-frame IoU, still scene): [FILL] with smoothing, [FILL] without.
- Frame time: [FILL] ms on [FILL: device]. Show and hide lag: [FILL] and [FILL] frames.

**Challenges.**
- Dark objects that look like shadows. Our first texture check compared 3×3 patches, which
  cannot see texture over smooth parts of a patterned cloth, and it darkened a quarter of a dark
  block in our synthetic test. Comparing 5×5 patches brought that to about 3%. [FILL: what the
  real camera showed in scene S3.]
- Measuring lag honestly. Our first lag meter counted every pixel that flickered from camera
  noise and reported almost zero lag. We changed it to count only real step events (an object
  put down or lifted), which matches the filter's arithmetic: 1 frame to show, 3 to hide.
- [FILL: what broke on the real camera and how you fixed it.]

**Limits.** The camera has to stay still; if it moves, press Reset and learn again. An object the
same colour and brightness as the table, like white paper on a white table, cannot be separated
by colour. Camouflaged objects that share the cloth's colours are partly darkened. Not tested
with anyone who has CVI; not a medical device.

**What's next.** Feedback from teachers of students with visual impairments, a headset version
that works while you move your head, and a controlled comparison with a real black board.

**Built with and credits.** JavaScript, HTML canvas, Web Audio. Claude (Anthropic) drafted the
prototype code and its tests. The team [FILL: tested it on real cameras and tables, labeled the
frames, tuned the settings, measured the results, made the video]. Colour model: Horprasert,
Harwood and Davis (1999). Clutter research: Manley, Bennett and Merabet (2022). Our research
notes on CVI from before the hackathon informed the design; the app code was written during the
hackathon (Dec 7 to 12).
