// Pose tracking: loads MediaPipe Pose Landmarker (Google, Apache 2.0) from its official hosts
// and walks a <video> frame by frame. Nothing here knows about golf, and no frame leaves the device.
const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3';
const STORE = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker';
const { FilesetResolver, PoseLandmarker } = await import(`${MP}/vision_bundle.mjs`);

const model = (kind) => `${STORE}/pose_landmarker_${kind}/float16/latest/pose_landmarker_${kind}.task`;
export const MODELS = {
  lite: { url: model('lite'), mb: 6 },
  full: { url: model('full'), mb: 9 },
  heavy: { url: model('heavy'), mb: 31 },
};

let filesetPromise = null;
const loaded = new Map(); // kind -> Promise<entry>

async function fetchBytes(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load the pose model (${res.status}).`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress?.(1);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) onProgress?.(Math.min(0.99, got / total));
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  onProgress?.(1);
  return out;
}

async function build(kind, onProgress, forceCpu) {
  if (!filesetPromise) filesetPromise = FilesetResolver.forVisionTasks(`${MP}/wasm`);
  const [fileset, bytes] = await Promise.all([filesetPromise, fetchBytes(MODELS[kind].url, onProgress)]);
  const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer: bytes, delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  const entry = { kind, lm: null, delegate: 'GPU', base: 0, bytes, make };
  if (!forceCpu) {
    try {
      entry.lm = await make('GPU');
      // A GPU delegate can build and still fail on its first frame: try one.
      const probe = document.createElement('canvas');
      probe.width = probe.height = 64;
      probe.getContext('2d').fillRect(0, 0, 64, 64);
      entry.lm.detectForVideo(probe, ++entry.base);
    } catch (e) {
      try { entry.lm?.close(); } catch (_) { /* already gone */ }
      entry.lm = null;
    }
  }
  if (!entry.lm) {
    entry.delegate = 'CPU';
    entry.lm = await make('CPU');
  }
  return entry;
}

// Average time for one detection on the given frame, in milliseconds.
export function bench(entry, canvas, runs = 3) {
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) entry.lm.detectForVideo(canvas, ++entry.base);
  entry.base += 1000;
  return (performance.now() - t0) / runs;
}

export function loadLandmarker(kind, onProgress, forceCpu = false) {
  const key = kind + (forceCpu ? ':cpu' : '');
  if (!loaded.has(key)) {
    const p = build(kind, onProgress, forceCpu);
    p.catch(() => loaded.delete(key));
    loaded.set(key, p);
  }
  return loaded.get(key);
}

async function toCpu(entry) {
  try { entry.lm.close(); } catch (_) { /* already gone */ }
  entry.delegate = 'CPU';
  entry.lm = await entry.make('CPU');
}

// Seeks a video and hands back the frame on a canvas, scaled down for speed.
export class FrameSource {
  constructor(video, maxSide = 720) {
    this.video = video;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.useRvfc = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
    this.misses = 0;
    const w = video.videoWidth, h = video.videoHeight;
    const s = Math.min(1, maxSide / Math.max(w, h));
    this.canvas.width = Math.max(2, Math.round(w * s));
    this.canvas.height = Math.max(2, Math.round(h * s));
  }

  seek(t) {
    const v = this.video;
    const end = Number.isFinite(v.duration) ? v.duration - 0.002 : t;
    t = Math.max(0, Math.min(t, end));
    return new Promise((resolve) => {
      let finished = false, seeked = false, framed = !this.useRvfc;
      let timer = 0, grace = 0;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer); clearTimeout(grace);
        v.removeEventListener('seeked', onSeeked);
        resolve();
      };
      const check = () => { if (seeked && framed) done(); };
      const onSeeked = () => {
        seeked = true;
        if (!framed) {
          grace = setTimeout(() => {
            if (framed) return;
            if (++this.misses >= 3) this.useRvfc = false;
            framed = true; check();
          }, 70);
        }
        check();
      };
      if (this.useRvfc) v.requestVideoFrameCallback(() => { framed = true; this.misses = 0; check(); });
      v.addEventListener('seeked', onSeeked);
      timer = setTimeout(done, 3000);
      v.currentTime = t;
    });
  }

  async grab(t) {
    await this.seek(t);
    this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
    return this.canvas;
  }
}

const COMMON_FPS = [24, 25, 30, 48, 50, 60, 90, 100, 120, 240];

// Plays the first moments muted and reads frame timestamps to learn the frame rate.
export function probeFps(video) {
  if (!('requestVideoFrameCallback' in HTMLVideoElement.prototype)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const times = [];
    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      try { video.pause(); } catch (_) { /* fine */ }
      const d = [];
      for (let i = 1; i < times.length; i++) {
        const dt = times[i] - times[i - 1];
        if (dt > 0.0005) d.push(dt);
      }
      if (d.length < 4) return resolve(null);
      d.sort((a, b) => a - b);
      let fps = 1 / d[Math.floor(d.length / 2)];
      for (const c of COMMON_FPS) if (Math.abs(fps - c) / c < 0.05) fps = c;
      resolve(fps);
    };
    const onFrame = (_now, meta) => {
      if (over) return;
      times.push(meta.mediaTime);
      if (times.length >= 20) finish(); else video.requestVideoFrameCallback(onFrame);
    };
    const timer = setTimeout(finish, 1800);
    video.muted = true;
    video.playbackRate = 1;
    video.requestVideoFrameCallback(onFrame);
    const p = video.play();
    if (p && p.catch) p.catch(finish);
  });
}

function pack(list) {
  const a = new Float32Array(33 * 4);
  for (let i = 0; i < 33; i++) {
    const p = list[i];
    a[i * 4] = p.x; a[i * 4 + 1] = p.y; a[i * 4 + 2] = p.z; a[i * 4 + 3] = p.visibility ?? 0;
  }
  return a;
}

// Runs the landmarker over the given media times. Returns [{t, lm, wl}] where
// lm is image-normalised x,y,z,visibility and wl is metres about the hips.
export async function track({ source, entry, times, onFrame, signal }) {
  const frames = [];
  let last = entry.base;
  for (let i = 0; i < times.length; i++) {
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    const canvas = await source.grab(times[i]);
    let ts = entry.base + 1 + Math.round((times[i] - times[0]) * 1000);
    if (ts <= last) ts = last + 1;
    last = ts;
    let res;
    try {
      res = entry.lm.detectForVideo(canvas, ts);
    } catch (e) {
      if (entry.delegate === 'CPU') throw e;
      await toCpu(entry);
      last = entry.base = 0;
      ts = last = 1;
      res = entry.lm.detectForVideo(canvas, ts);
    }
    const lm = res.landmarks && res.landmarks[0];
    const wl = res.worldLandmarks && res.worldLandmarks[0];
    const f = { t: times[i], lm: lm ? pack(lm) : null, wl: wl ? pack(wl) : null };
    frames.push(f);
    onFrame?.(i, times.length, canvas, f);
  }
  entry.base = last + 1000;
  return frames;
}
