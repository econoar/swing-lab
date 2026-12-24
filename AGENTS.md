# Swing lab: guide for coding agents

Read `README.md` first for what the app does and how to run it. This file holds what the code does
not say: the product decisions, how to test, and what is known to be weak.

## What it is

A static web app. The golfer picks a phone video of one swing; MediaPipe Pose tracks the body in
the browser; the app finds setup, top, impact and finish, measures the swing, and reports one fault
to fix first with a drill. No backend, no accounts, no build step for the site.

Live at https://econoar.github.io/swing-lab/, served by GitHub Pages from `main`, folder `/docs`.
**A push to `main` is a deploy.** Do larger work on a branch.

## Product decisions (made with the owner; change them only on purpose)

- **One thing to fix first.** The report leads with a single finding: the earliest flagged fault in
  the swing (setup, then top, then impact, then finish, then tempo), because later faults are often
  caused by earlier ones. The golfer's usual bad shot (slice, hook, fat, thin) can re-rank it.
- **Every flagged finding is actionable.** It says what was seen, what it costs, why it happens, a
  drill for home, a drill for the range, and the number to hit next time. A finding with no next
  step does not ship.
- **Plain words.** Name the body part and the moment ("Your hips push in toward the ball"). The
  coaching term is given once as an aside, never as the headline.
- **Shown on the golfer's own video.** Each finding draws its evidence on the video at the moment
  it happens.
- **Honest limits.** The app tracks the body, not the club or ball. When the camera is off-square
  or shaky, or the timing is impossible (unmarked slow motion, mostly), nothing gets a verdict, good
  or bad. When the picture pans or cuts, positions show as
  "not measured". A clip where the swing or the hands cannot be followed is refused. It never guesses.
- **Thresholds come from published sources** (see README, "Where the numbers come from"). Do not
  invent a benchmark. A measurement with no solid benchmark is shown ungraded. Four checks have one:
  hips at the top, lean at the top, hips near impact, and hip depth near impact.
- **Say what is going well too.** A check clearly inside its published mark is listed under "What you
  do well". Praise has to pass the same doubts as a fault.
- **Simple page.** No overall score, no charts, no settings on the main screen. An earlier version
  had all three and the owner found it confusing.
- **The video never leaves the device.** The home page promises this. No uploads, no analytics on
  the video, and no API keys in client code (the repo is public).

## How the code is organised

Measurement, coaching, drawing and interface are separate on purpose:

- `docs/js/pose.js` loads MediaPipe (JS and WASM from jsDelivr, models from Google storage) and
  walks the video frame by frame. GPU first, CPU fallback. The Full model is the default: on six
  test swings Heavy's hip positions were within about 0.6 inches and five had the same verdicts. On the
  sixth Heavy also flagged the hips at the top, where Full gave no verdict. Heavy took 3.5 times as
  long on a computer and is a 31 MB download instead of 9. Not compared on a phone.
- `docs/js/analysis.js` finds the swing and its key frames, detects camera view (face on or down
  the line) and handedness, and produces the metrics object `m`. Distances are a percentage of
  body height, turned into inches or centimetres by `units`.
- `docs/js/coach.js` turns `m` into findings (`diagnose`), picks the one to fix first
  (`prioritise`) and builds the share text (`summarise`). All thresholds, wording and drills live
  here. A finding has a `status`: `watch` (outside its published mark), `good` (clearly inside it),
  `reference` (measured, no verdict) or `info` (not measured). `work` is supported by the interface
  but nothing uses it: one 2D camera is not enough to call a fault for certain.
- `docs/js/render.js` draws the skeleton, the head rings and the evidence for the selected finding.
- `docs/js/app.js` is the interface. Preferences and past swings are kept in `localStorage`
  (`swinglab.prefs.v2`, `swinglab.history.v2`).
- `swing-lab.html` is a single-file build of `docs/`. Rebuild it after any change under `docs/`:
  `node dev/build-single.mjs <path to an esbuild binary>`.

## Testing

```bash
node --test dev/*.test.mjs                          # the regression tests: analysis, coaching, tracking, drawing
```

They run in Node and do not cover the page itself, so also run the scripts in `dev/` and read them:

```bash
python3 -m http.server 8765 --directory .          # the dev scripts expect this port, from the repo root
node dev/run.mjs docs/example.json                  # analysis only, no browser: prints findings
node dev/shot.cjs out.png 390 844 example           # screenshot of the example report (phone size)
CLIPS=<folder> MODEL=full node dev/keys.cjs clip.webm out 390 844   # run a real clip, shoot each key frame
CLIPS=<folder> MODEL=full node dev/tour.cjs clip.webm out 390 844   # tap every finding, shoot its evidence
```

The browser scripts need `playwright` resolvable from Node, with Chromium installed. `?model=lite|full|heavy`
on the URL forces a tracking model. Headless Chromium tracks on CPU: `full` takes roughly 20 to 50
seconds a clip, `heavy` several minutes. Look at the screenshots; a clean console is not enough.

Test clips are not in the repo. Earlier testing used short clips cut from three Internet Archive
videos, for local testing only:

- https://archive.org/download/youtube-69mbAKW40tA/69mbAKW40tA.mp4
- https://archive.org/download/My_golf_swing/Saskatoongolfswings.ogv
- https://archive.org/download/Golftipsmag-SeanOHairSwingAnalysis978/Golftipsmag-SeanOHairSwingAnalysis978.mov

Never commit videos, frames from them, or screenshots that show them.

## Known gaps

- Never run on a real phone. iOS Safari, phone GPUs and the native share sheet are untested.
- Tested on 15 short clips cut from three source videos. Swing detection and view detection have not
  seen much variety (indoor, poor light, loose clothing, other people in frame).
- The club and ball are not tracked, so grip, club face and swing path are out of reach.
- Posture, knees, stance, head, finish and timing are measured but not graded, for want of a
  benchmark that fits one 2D camera. README says what was looked for.
- A camera that is off-line changes the numbers. The app detects and softens this; it does not
  correct for it.
