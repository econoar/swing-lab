# Swing lab

Pick a video of a golf swing and get it broken down frame by frame: tempo, head, hip, spine and knee
measurements at address, the top and impact, a slow-motion replay with the skeleton drawn on, and a
drill for whatever is off. Everything runs in the browser; the video never leaves the device.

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
- `docs/js/analysis.js` – finds the swing, its key moments, and the measurements and checks
- `docs/js/render.js` – skeleton overlay, charts and gauges
- `docs/js/app.js` – the interface
- `docs/example.json` – pose track for the sample swing shown before a video is chosen
- `swing-lab.html` – single-file build of the above (`node dev/build-single.mjs <esbuild>`)
