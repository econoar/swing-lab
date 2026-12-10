# Swing lab

Pick a phone video of a golf swing and find the one thing to fix. Swing lab tracks your body, finds
setup, the top of the backswing, impact and the finish, and checks what a coach checks from that
camera angle (posture, head, hips, weight shift, balance, tempo). It names one fault to start with,
shows it on your own video, says what it costs you and why it happens, and gives you a drill for
home, a drill for the range and the number to hit when you film again. Everything runs in the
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
the models from Google's model storage the first time a video is analysed, so that first run needs a
connection.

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

The pass marks in `coach.js` are set from published tour averages (Sportsbox AI, GOLFTEC), TPI's
swing characteristics, Tour Tempo and swing-timing studies, widened for what one phone camera can
resolve. Drills are ones taught by TPI, HackMotion and GOLF Top 100 teachers. The app tracks the
body, not the club or ball, so grip, club face and swing path are outside what it can judge.
