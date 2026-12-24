# Swing lab

Pick a phone video of a golf swing and find the one thing to fix. Swing lab tracks your body, finds
setup, the top, an estimate of impact from the hands, and the finish when visible. If a movement stands
out it shows one thing to check first on your own video, a possible cause and cost, a drill for
home and the range and a comparison for your next swing. Everything runs in the
browser; the video never leaves the device.

## Run it

On a computer, double-click `swing-lab.html`: it is the whole app in one file.

To use it on a phone, put the `docs/` folder on any static host (GitHub Pages, Netlify,
Cloudflare Pages). It is a plain static site with no build step. To serve it locally instead:

```bash
python3 -m http.server 8000 --directory docs
```

Then open http://localhost:8000.

Body tracking is MediaPipe Pose Landmarker (Google, Apache 2.0). The page loads it from jsDelivr and
the models from Google's model storage. The first run needs a connection. Short videos use
Full by default. Longer videos use Lite for a first pass to locate the swing, then Full for
the selected window. Use `?model=heavy` for comparison when testing.

## Layout

- `docs/index.html` – page and styles
- `docs/js/pose.js` – loads the tracker and walks the video frame by frame
- `docs/js/analysis.js` – finds the swing and its key moments, and measures it
- `docs/js/coach.js` – turns the measurements into findings: thresholds, wording, drills, and which one comes first
- `docs/js/render.js` – skeleton overlay and the evidence drawn on the video for each finding
- `docs/js/app.js` – the interface
- `docs/example.json` – pose track for the example swing
- `swing-lab.html` – single-file build of the above (`node dev/build-single.mjs <esbuild>`)
- `dev/` – scripts for testing against saved pose tracks and for driving the app in a headless browser

## Where the numbers come from

The app compares the projected midpoint of the hips with its position at setup. It converts
pixels using estimated body size and the golfer's height (175 cm if unset). These are rough 2D
comparisons with published 3D checkpoints. They can suggest a drill to try, never a diagnosis
of a particular miss. Check the overlay against the video and judge the drill by contact.

Four checks have a published mark and get a verdict. Outside the mark is "worth checking". Clearly
inside it is "going well". Anything close enough to the mark for foot movement or rounding to
decide it gets no verdict.

- Face on at the top, the furthest trailing edge of four [Sportsbox tour ranges reported by
  MyGolfSpy](https://mygolfspy.com/news-opinion/dont-sway-off-the-ball-myth-or-fact-heres-what-tour-players-do/)
  is 1.8 inches away from the target. These are group means ± one standard deviation.
  [TPI shows why the hip centre alone can mislead](https://www.mytpi.com/articles/swing/why-pelvis-movement-on-3d-doesnt-always-indicate-sway).
  Also look for the trail hip and knee moving away relative to the ankle. GOLFTEC's Nick Clearwater
  [describes tour hips](https://golf.com/instruction/nick-clearwater-calrifies-hip-sway-misunderstanding/)
  finishing the backswing slightly closer to the target than they started.
- Face on at the top, the upper body should not lean toward the target.
  [TPI](https://www.mytpi.com/improve-my-game/swing-characteristics/reverse-spine-angle) and
  [Golf Monthly](https://www.golfmonthly.com/tips/check-golf-swing-for-no-1-cause-lower-back-pain)
  define this by direction and give no angle. The app allows 2.5° either side of upright before it
  says anything. That allowance is ours, for a tilted phone and tracker noise. It is not a benchmark.
- Face on near impact, [Sportsbox](https://help.sportsbox.ai/adam-scotts-smooth-swing-achieving-tempo-power)
  suggests about 3 to 6 inches toward the target from setup, and
  [TPI](https://www.mytpi.com/improve-my-game/swing-characteristics/hanging-back) describes about 4.
  Individual needs vary, and published figures do too: a lower GOLFTEC tour average, about 1.6 inches,
  is quoted second-hand. We could not find the original.
- Down the line, [Onform](https://onform.com/blog/fixing-your-slice-with-3d-video-analysis/)
  uses more than 2 inches toward the ball from setup to impact as a check.
  [Sportsbox](https://www.sportsbox.ai/support/article/what-is-early-extension) uses individual ranges.

Verdicts are also withheld when the camera is shaky, well off square, or the timing is impossible.
Camera movement, speed changes and tracking errors can still go undetected.

Posture, head, knee, stance, finish and hand timing are shown without a verdict, for want of a mark
that fits what a phone can see:

- Timing: [one study](https://arxiv.org/pdf/physics/0611291) found 12 playing professionals between
  about 2.5 and 3.5 to 1, using sensors in the club. The app times the hands, which is not the same.
- Head: [a study of eight golfers](https://ojs.ub.uni-konstanz.de/cpa/article/view/1991/1859) found
  better players moved their heads less. That is too few to set a cut-off.
- Posture, knee, stance and finish: we found definitions and advice, but no range to grade against.

Foot pressure, club path, face and ball are unobserved.

Practice ideas adapt [GOLF's wall rehearsal](https://golf.com/instruction/5-golf-swing-death-moves-killing-game/),
[Alison Curdt's chair drill](https://golf.com/instruction/drill-skills-how-a-chair-can-fix-the-problem-plaguing-70-percent-of-amateur-golfers/),
[Ben Emerson's heavy ball drill](https://www.golfmonthly.com/tips/check-golf-swing-for-no-1-cause-lower-back-pain)
and [HackMotion's step and balance drills](https://hackmotion.com/best-golf-swing-tempo-drills/).
These are experiments. No drill is guaranteed to fix a shot.

Run the local regression checks with `node --test dev/*.test.mjs`. The example is a
repeatability check for the algorithm, not a labelled ground truth for swing mechanics.
