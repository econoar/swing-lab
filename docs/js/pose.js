// Pose tracking: loads MediaPipe Pose Landmarker (Google, Apache 2.0) from its official hosts
// and walks a <video> frame by frame. Nothing here knows about golf, and no frame leaves the device.
const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3';
const STORE = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker';
const stopped = () => new DOMException('Stopped', 'AbortError');
function checkStopped(signal) { if (signal?.aborted) throw stopped(); }
const unreadable = () => Object.assign(new Error('Video frame unavailable'), { code: 'seek' });

const model = (kind) => `${STORE}/pose_landmarker_${kind}/float16/latest/pose_landmarker_${kind}.task`;
export const MODELS = {
  lite: { url: model('lite'), mb: 6 },
  full: { url: model('full'), mb: 9 },
  heavy: { url: model('heavy'), mb: 31 },
};

let filesetPromise = null;
const loaded = new Map(); // kind -> Promise<entry>

async function fetchBytes(url, onProgress, signal) {
  const res = await fetch(url, { signal });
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

async function build(kind, onProgress, forceCpu, signal) {
  const { FilesetResolver, PoseLandmarker } = await import(`${MP}/vision_bundle.mjs`);
  checkStopped(signal);
  if (!filesetPromise) {
    filesetPromise = FilesetResolver.forVisionTasks(`${MP}/wasm`).catch(e => {
      filesetPromise = null;
      throw e;
    });
  }
  const [fileset, bytes] = await Promise.all([filesetPromise, fetchBytes(MODELS[kind].url, onProgress, signal)]);
  checkStopped(signal);
  const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer: bytes, delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  const entry = { kind, lm: null, delegate: 'GPU', base: 0, make };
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
    checkStopped(signal);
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

export function loadLandmarker(kind, onProgress, forceCpu = false, signal) {
  checkStopped(signal);
  const key = kind + (forceCpu ? ':cpu' : '');
  if (!loaded.has(key)) {
    // Imports and delegate construction are not abortable. Release a late result
    // without allowing it to replace a tracker created by a subsequent retry.
    const pending = build(kind, onProgress, forceCpu, signal);
    if (!signal) loaded.set(key, pending);
    else {
      const cancellable = new Promise((resolve, reject) => {
        const abort = () => reject(stopped());
        signal.addEventListener('abort', abort, { once: true });
        pending.then(entry => {
          signal.removeEventListener('abort', abort);
          if (signal.aborted) { try { entry.lm.close(); } catch { /* already closed */ } }
          else resolve(entry);
        }, error => {
          signal.removeEventListener('abort', abort);
          reject(error);
        });
      });
      loaded.set(key, cancellable);
    }
    loaded.get(key).catch(() => loaded.delete(key));
  }
  return loaded.get(key);
}

export async function toCpu(entry) {
  if (entry.delegate === 'CPU') return;
  // Reuse the already downloaded weights. Keep just one live delegate per model.
  try { entry.lm.close(); } catch (_) { /* already gone */ }
  try {
    entry.lm = await entry.make('CPU');
    entry.delegate = 'CPU';
  } catch (error) {
    loaded.delete(entry.kind);
    throw error;
  }
}

// Seeks a video and hands back the frame on a canvas, scaled down for speed.
export class FrameSource {
  constructor(video, maxSide = 720) {
    this.video = video;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.useRvfc = typeof video.requestVideoFrameCallback === 'function';
    this.misses = 0;
    const w = video.videoWidth, h = video.videoHeight;
    const s = Math.min(1, maxSide / Math.max(w, h));
    this.canvas.width = Math.max(2, Math.round(w * s));
    this.canvas.height = Math.max(2, Math.round(h * s));
  }

  seek(t, signal) {
    checkStopped(signal);
    const v = this.video;
    const end = Number.isFinite(v.duration) ? v.duration - 0.002 : t;
    t = Math.max(0, Math.min(t, end));
    return new Promise((resolve, reject) => {
      let callback;
      let finished = false, seeked = false, framed = !this.useRvfc;
      let timer = 0, grace = 0;
      const done = (error) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer); clearTimeout(grace);
        v.removeEventListener('seeked', onSeeked);
        v.removeEventListener('error', onError);
        signal?.removeEventListener('abort', onAbort);
        if (callback != null) v.cancelVideoFrameCallback?.(callback);
        if (error) reject(error);
        else if (v.seeking || v.readyState < 2 || v.error) reject(unreadable());
        else resolve();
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
      const onAbort = () => done(stopped());
      const onError = () => done(unreadable());
      signal?.addEventListener('abort', onAbort, { once: true });
      v.addEventListener('error', onError);
      v.addEventListener('seeked', onSeeked);
      timer = setTimeout(onError, 3000);
      try {
        if (this.useRvfc) callback = v.requestVideoFrameCallback(() => {
          if (finished) return;
          framed = true; this.misses = 0; check();
        });
        v.currentTime = t;
      } catch { onError(); }
    });
  }

  async grab(t, signal) {
    await this.seek(t, signal);
    checkStopped(signal);
    try { this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height); }
    catch { throw unreadable(); }
    return this.canvas;
  }
}

const COMMON_FPS = [24, 25, 30, 48, 50, 60, 90, 100, 120, 240];

// Plays the first moments muted and reads frame timestamps to learn the frame rate.
export function probeFps(video, signal) {
  checkStopped(signal);
  if (typeof video.requestVideoFrameCallback !== 'function') return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    let callback;
    const times = [];
    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      if (callback != null) video.cancelVideoFrameCallback?.(callback);
      try { video.pause(); } catch (_) { /* fine */ }
      if (signal?.aborted) return reject(stopped());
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
      if (times.length >= 20) finish(); else callback = video.requestVideoFrameCallback(onFrame);
    };
    const timer = setTimeout(finish, 1800);
    video.muted = true;
    video.playbackRate = 1;
    signal?.addEventListener('abort', finish, { once: true });
    try {
      callback = video.requestVideoFrameCallback(onFrame);
      video.play()?.catch(finish);
    } catch { finish(); }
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
  const start = entry.base;
  for (let i = 0; i < times.length; i++) {
    checkStopped(signal);
    const canvas = await source.grab(times[i], signal);
    checkStopped(signal);
    // A cancelled or failed pass must never reuse a timestamp on the cached tracker.
    const ts = Math.max(entry.base + 1, start + 1 + Math.round((times[i] - times[0]) * 1000));
    entry.base = ts;
    let res;
    try {
      res = entry.lm.detectForVideo(canvas, ts);
    } catch (e) {
      if (entry.delegate === 'CPU') throw e;
      await toCpu(entry);
      checkStopped(signal);
      res = entry.lm.detectForVideo(canvas, ts);
    }
    const lm = res.landmarks && res.landmarks[0];
    const wl = res.worldLandmarks && res.worldLandmarks[0];
    const f = { t: times[i], lm: lm ? pack(lm) : null, wl: wl ? pack(wl) : null };
    frames.push(f);
    onFrame?.(i, times.length, canvas, f);
  }
  checkStopped(signal);
  entry.base += 1000;
  return frames;
}
