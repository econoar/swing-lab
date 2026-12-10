// Swing Lab: the page. Picks up a video, runs tracking and analysis, and drives the replay.
import { analyze, locate, summarize, phaseAt, PHASES } from './analysis.js';
import { drawStage, drawTracking, frameGolfer, lineChart, gauge, valueAt } from './render.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode: carry on without it */ } },
};
const PREF = 'swinglab.prefs.v1', HIST = 'swinglab.swings.v1';

const S = {
  mode: null,            // 'example' | 'video'
  takes: [], current: 0, // swings found in the picked video
  raw: null, near: undefined, opts: {},
  P: null, sw: null,
  f: 0, lastF: -1, dirty: true, lastPhase: -1,
  playing: false, rate: 0.5, lastNow: 0, dragging: false,
  range: [0, 0],
  vp: null, stageW: 0, stageH: 0, dpr: 1,
  show: { skeleton: true, path: true, refs: true },
  plots: [], fills: [], angleEls: [], thumbs: [],
  busy: null, running: null, url: null, source: null, pose: null,
  sample: null, coachCtl: null,
  exampleRaw: null, histId: null,
};

// ---------- options ----------

const radio = (name) => (document.querySelector(`input[name="${name}"]:checked`) || {}).value || 'auto';

function readOpts() {
  const h = parseFloat($('optHeight').value);
  const units = $('optUnits').value;
  return {
    view: radio('view'), hand: radio('hand'),
    heightCm: h > 0 ? (units === 'cm' ? h : h * 2.54) : 0, units,
    slowFactor: Number($('optSlow').value) || 1,
  };
}

function savePrefs() {
  store.set(PREF, {
    view: radio('view'), hand: radio('hand'), club: $('optClub').value, height: $('optHeight').value,
    units: $('optUnits').value, detail: $('optDetail').value,
  });
}

function loadPrefs() {
  const p = store.get(PREF, null);
  if (!p) return;
  const pick = (name, v) => { const r = document.querySelector(`input[name="${name}"][value="${v}"]`); if (r) r.checked = true; };
  if (p.view) pick('view', p.view);
  if (p.hand) pick('hand', p.hand);
  if (p.club != null) $('optClub').value = p.club;
  if (p.height) $('optHeight').value = p.height;
  if (p.units) $('optUnits').value = p.units;
  if (p.detail) $('optDetail').value = p.detail;
}

// ---------- time <-> frame ----------

function frameOfTime(t) {
  const T = S.P.t, n = S.P.n;
  if (t <= T[0]) return 0;
  if (t >= T[n - 1]) return n - 1;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
  return lo + (t - T[lo]) / (T[hi] - T[lo] || 1);
}
const timeOfFrame = (f) => valueAt(S.P.t, f);

// ---------- example ----------

function unpack(d) {
  const frames = d.lm.map((a, i) => {
    const lm = new Float32Array(132), wl = new Float32Array(132), w = d.wl[i];
    for (let k = 0; k < 33; k++) {
      lm[k * 4] = a[k * 4] / 1e4; lm[k * 4 + 1] = a[k * 4 + 1] / 1e4; lm[k * 4 + 2] = a[k * 4 + 2] / 1e3; lm[k * 4 + 3] = a[k * 4 + 3] / 100;
      wl[k * 4] = w[k * 3] / 1e3; wl[k * 4 + 1] = w[k * 3 + 1] / 1e3; wl[k * 4 + 2] = w[k * 3 + 2] / 1e3;
    }
    return { t: d.t0 + i / d.rate, lm, wl };
  });
  return { frames, width: d.width, height: d.height };
}

async function loadExample() {
  try {
    const inline = document.getElementById('exampleData'); // the single-file build carries it in the page
    let data;
    if (inline) data = JSON.parse(inline.textContent);
    else {
      const res = await fetch(new URL('../example.json', import.meta.url));
      if (!res.ok) return;
      data = await res.json();
    }
    S.exampleRaw = unpack(data);
    if (!S.mode && !S.busy) showExample();
  } catch (_) { /* no example available: the page still works */ }
}

function showExample() {
  if (!S.exampleRaw) { $('result').hidden = true; return; }
  pause();
  S.mode = 'example'; S.takes = []; S.current = 0; S.histId = null;
  S.raw = S.exampleRaw; S.near = undefined;
  const r = analyze(S.raw, { view: 'auto', hand: 'auto' });
  if (!r.ok) return;
  S.opts = { slowFactor: 1 };
  present(r);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) play();
  else setFrame(S.sw.idx.impact);
}

// ---------- the pipeline for a picked video ----------

function fail(code) { const e = new Error(code); e.code = code; return e; }

const PROBLEMS = {
  format: ['This browser could not open that video', 'Try another clip. On an iPhone, clips filmed in High Efficiency format can fail in some browsers: set Camera → Formats → Most Compatible, or send the clip to yourself first so it converts.'],
  nobody: ['Could not find a golfer in the picture', 'The tracker needs your whole body in view, feet included, in decent light. Move the phone back a little and try again.'],
  noswing: ['Could not find a full swing', 'It looks for both hands going up to shoulder height or higher, coming down through the ball and finishing high. Chips and pitches do not register, and neither does a clip that starts halfway through the backswing.'],
  engine: ['The tracker could not start', 'The pose model downloads the first time you analyse a video, and it did not arrive. Check your connection and try again; if it keeps happening, try an up-to-date Chrome or Safari.'],
  nogl: ['This browser has graphics acceleration turned off', 'The tracker needs WebGL to read video frames. Turn on hardware acceleration in the browser settings, or open this page in Chrome or Safari on your phone.'],
};

function hasWebGL() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (_) { return false; }
}

function showProblem(code) {
  const [title, text] = PROBLEMS[code] || PROBLEMS.engine;
  $('problemTitle').textContent = title;
  $('problemText').textContent = text;
  $('problem').hidden = false;
}

function setWork(title, note, frac) {
  $('work').hidden = false;
  if (title != null) $('workTitle').textContent = title;
  if (note != null) $('workNote').textContent = note;
  if (frac != null) $('workBar').style.width = `${Math.round(clamp(frac, 0, 1) * 100)}%`;
}

function waitMeta(video) {
  return new Promise((resolve, reject) => {
    if (video.readyState >= 1 && video.videoWidth) return resolve();
    const done = (ok) => {
      clearTimeout(timer);
      video.removeEventListener('loadedmetadata', onOk);
      video.removeEventListener('error', onErr);
      ok ? resolve() : reject(fail('format'));
    };
    const onOk = () => done(true), onErr = () => done(false);
    const timer = setTimeout(() => done(video.readyState >= 1 && !!video.videoWidth), 15000);
    video.addEventListener('loadedmetadata', onOk);
    video.addEventListener('error', onErr);
  });
}

function previewer(label, t0) {
  const cv = $('workCanvas'), ctx = cv.getContext('2d');
  return (i, n, frame, f) => {
    if (cv.width !== frame.width || cv.height !== frame.height) { cv.width = frame.width; cv.height = frame.height; cv.style.aspectRatio = `${frame.width} / ${frame.height}`; }
    ctx.drawImage(frame, 0, 0);
    drawTracking(ctx, cv.width, cv.height, f.lm);
    const done = i + 1, per = (performance.now() - t0) / done;
    const left = Math.round(((n - done) * per) / 1000);
    setWork(null, `${label}: frame ${done} of ${n}${done > 6 && left > 2 ? `, about ${left} s left` : ''}`, done / n);
  };
}

async function trackTimes(kind, forceCpu, times, label, signal) {
  const pose = S.pose;
  setWork(null, `Loading the pose model (${pose.MODELS[kind].mb} MB, first time only)…`, 0);
  let entry;
  try {
    entry = await pose.loadLandmarker(kind, (p) => setWork(null, null, p), forceCpu);
  } catch (e) {
    // the large model is a big download; if it does not arrive, the medium one still does the job
    if (kind !== 'heavy') throw fail('engine');
    kind = 'full';
    if (S.fine) S.fine.kind = 'full';
    setWork(null, `Loading the pose model (${pose.MODELS.full.mb} MB, first time only)…`, 0);
    try { entry = await pose.loadLandmarker('full', (p) => setWork(null, null, p), forceCpu); } catch (e2) { throw fail('engine'); }
  }
  let frames = await pose.track({ source: S.source, entry, times, signal, onFrame: previewer(label, performance.now()) });
  const got = frames.filter((f) => f.lm).length / Math.max(1, frames.length);
  if (got < 0.25 && entry.delegate === 'GPU') {
    // some graphics drivers return nothing: run the same frames on the processor instead
    try { entry = await pose.loadLandmarker(kind, null, true); } catch (e) { throw fail('engine'); }
    frames = await pose.track({ source: S.source, entry, times, signal, onFrame: previewer(label, performance.now()) });
  }
  return { frames, delegate: entry.delegate };
}

const grid = (from, to, rate) => {
  const out = [];
  for (let i = 0; from + (i + 0.5) / rate < to; i++) out.push(from + (i + 0.5) / rate);
  return out;
};

async function trackTake(tk, signal) {
  const video = $('video');
  let rate = Math.min(S.fps, 60);
  const len = tk.to - tk.from;
  if (len * rate > 380) rate = Math.max(12, 380 / len);
  const { frames } = await trackTimes(S.fine.kind, S.fine.cpu, grid(tk.from, tk.to, rate), 'Tracking 33 points on your body', signal);
  return { frames, width: video.videoWidth, height: video.videoHeight };
}

async function run(file) {
  if (S.busy) { S.busy.abort(); try { await S.running; } catch (_) { /* it was stopped */ } }
  const ctl = new AbortController();
  S.busy = ctl;
  S.running = (async () => {
    pause();
    $('problem').hidden = true;
    $('result').hidden = true;
    setWork('Opening your video', '', 0);
    const video = $('video');
    try {
      if (!S.pose) {
        try { S.pose = await import('./pose.js'); } catch (e) { throw fail('engine'); }
      }
      const pose = S.pose;
      if (!hasWebGL()) throw fail('nogl');
      if (S.url) URL.revokeObjectURL(S.url);
      S.url = URL.createObjectURL(file);
      video.src = S.url;
      video.load();
      await waitMeta(video);
      if (!video.videoWidth || !Number.isFinite(video.duration)) throw fail('format');
      S.fps = (await pose.probeFps(video)) || 30;
      S.source = new pose.FrameSource(video, 720);
      const dur = video.duration;
      const W = video.videoWidth, H = video.videoHeight;

      // The small model doubles as a check on whether this device's graphics path works.
      setWork('Getting ready', 'Loading the pose model…', 0);
      let lite;
      try { lite = await pose.loadLandmarker('lite', (p) => setWork(null, null, p)); } catch (e) { throw fail('engine'); }
      const want = $('optDetail').value;
      let cpu = lite.delegate === 'CPU';
      if (!cpu) {
        // "GPU" without real graphics hardware is far slower than the processor: time it and choose
        let ms = Infinity;
        try { ms = pose.bench(lite, await S.source.grab(Math.min(0.2, dur / 2))); } catch (_) { /* treat as unusable */ }
        if (ms > 120) cpu = true;
      }
      S.fine = { kind: want === 'heavy' || (want === 'auto' && !cpu) ? 'heavy' : 'full', cpu };

      let takes;
      if (dur > 8.5) {
        setWork('Finding your swing', '', 0);
        const coarse = Math.max(4, Math.min(8, 1400 / dur));
        const { frames } = await trackTimes('lite', cpu, grid(0, dur, coarse), 'Scanning the whole video', ctl.signal);
        const found = locate({ frames, width: W, height: H });
        if (!found.swings.length) throw fail(found.tracked < 0.3 ? 'nobody' : 'noswing');
        const withAddress = found.swings.filter((s) => s.addressSeen);
        takes = (withAddress.length ? withAddress : found.swings).slice(0, 12).map((s) => ({ from: s.from, to: s.to, near: s.impact, raw: null }));
      } else {
        takes = [{ from: 0, to: dur, near: undefined, raw: null }];
      }

      setWork('Tracking your swing', '', 0);
      takes[0].raw = await trackTake(takes[0], ctl.signal);
      let r = analyze(takes[0].raw, { ...readOpts(), near: takes[0].near });
      if (!r.ok) throw fail(r.reason === 'lost' ? 'nobody' : 'noswing');
      if (takes.length === 1 && takes[0].near === undefined && r.swings.length > 1) {
        // a short clip with several swings in it: they all share one track
        const all = r.swings.filter((s) => s.addressSeen);
        const list = all.length ? all : r.swings;
        takes = list.slice(0, 12).map((s) => ({ from: takes[0].from, to: takes[0].to, near: s.time.impact, raw: takes[0].raw }));
        r = analyze(takes[0].raw, { ...readOpts(), near: takes[0].near });
      }
      S.mode = 'video'; S.takes = takes; S.current = 0;
      await openResult(r, takes[0], true);
    } catch (e) {
      $('work').hidden = true;
      if (e && e.name === 'AbortError') {
        if (S.mode === 'video' && S.sw) $('result').hidden = false; else showExample();
      } else {
        showProblem(e && e.code ? e.code : 'engine');
        if (!(e && e.code)) console.error(e);
        if (S.mode !== 'video') showExample();
      }
    } finally {
      if (S.busy === ctl) S.busy = null;
    }
  })();
  return S.running;
}

async function openResult(r, tk, fresh) {
  S.raw = tk.raw; S.near = tk.near; S.opts = readOpts();
  if (fresh) S.histId = `${Date.now()}-${S.current}`;
  present(r);
  await captureThumbs();
  $('work').hidden = true;
  remember();
  buildBaseline();
  setFrame(S.range[0]);
  play();
}

async function switchTake(j) {
  if (S.busy || j === S.current || !S.takes[j]) return;
  const tk = S.takes[j];
  const ctl = new AbortController();
  S.busy = ctl;
  pause();
  try {
    if (!tk.raw) {
      $('result').hidden = true;
      setWork(`Tracking swing ${j + 1}`, '', 0);
      tk.raw = await trackTake(tk, ctl.signal);
    }
    const r = analyze(tk.raw, { ...readOpts(), near: tk.near });
    if (!r.ok) throw fail('noswing');
    S.current = j;
    await openResult(r, tk, true);
  } catch (e) {
    $('work').hidden = true;
    $('result').hidden = false;
    if (!(e && e.name === 'AbortError')) showProblem(e && e.code ? e.code : 'engine');
  } finally {
    if (S.busy === ctl) S.busy = null;
  }
}

// options changed: re-measure the same track, no need to track again
function remeasure() {
  savePrefs();
  if (S.mode !== 'video' || !S.raw || S.busy) return;
  const r = analyze(S.raw, { ...readOpts(), near: S.near });
  if (!r.ok) return;
  const keep = S.f;
  S.opts = readOpts();
  present(r);
  captureThumbs().then(() => { remember(); buildBaseline(); setFrame(keep); });
}

// ---------- showing a result ----------

function present(r) {
  S.P = r.P; S.sw = r.swings[0];
  const sw = S.sw, rate = S.P.rate;
  S.range = [
    Math.max(sw.idx.start, sw.idx.takeaway - Math.round(0.7 * rate)),
    Math.min(sw.idx.end, sw.idx.finish + Math.round(0.5 * rate)),
  ];
  S.f = S.range[0]; S.lastPhase = -1;
  $('result').hidden = false;
  $('video').style.display = S.mode === 'video' ? '' : 'none';
  layoutStage();
  buildHead(); buildBands(); buildLive(); buildKeys(); buildChecks(); buildCoach();
  if (S.mode !== 'video') $('baseline').hidden = true;
  S.dirty = true;
}

function layoutStage() {
  if (!S.sw) return;
  const stage = $('stage'), overlay = $('overlay');
  const availW = stage.parentElement.clientWidth || 320;
  const ar = S.mode === 'video' ? S.P.W / S.P.H : (availW < 520 ? 1 : 4 / 3);
  const maxH = clamp((window.innerHeight || 700) * 0.74, 280, 720);
  let w = availW, h = w / ar;
  if (h > maxH) { h = maxH; w = h * ar; }
  stage.style.width = `${Math.round(w)}px`; stage.style.height = `${Math.round(h)}px`;
  S.dpr = Math.min(2, window.devicePixelRatio || 1);
  overlay.width = Math.round(w * S.dpr); overlay.height = Math.round(h * S.dpr);
  S.stageW = w; S.stageH = h;
  S.vp = S.mode === 'video' ? { x: 0, y: 0, w: S.P.W, h: S.P.H } : frameGolfer(S.P, S.sw, ar);
  S.dirty = true;
}

function buildHead() {
  const sw = S.sw, k = $('kicker');
  k.textContent = '';
  if (S.mode === 'example') k.append(el('span', 'pill example', 'Example swing'));
  else if (S.takes.length > 1) {
    S.takes.forEach((_, j) => {
      const b = el('button', 'pill take', `Swing ${j + 1}`);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(j === S.current));
      b.addEventListener('click', () => switchTake(j));
      k.append(b);
    });
  } else k.append(el('span', 'pill', 'Your swing'));
  k.append(el('span', 'pill', sw.labels.view), el('span', 'pill', sw.labels.hand));
  const club = S.mode === 'video' ? $('optClub').value : '';
  if (club) k.append(el('span', 'pill', club));

  const count = (s) => sw.checks.filter((c) => c.status === s).length;
  const work = count('work'), watch = count('watch'), good = count('good');
  const first = sw.checks.find((c) => c.id === sw.startHere);
  const parts = [];
  if (work) parts.push(`${work} to work on`);
  if (watch) parts.push(`${watch} worth a look`);
  if (good) parts.push(`${good} on target`);
  $('verdict').textContent = first ? `Start with ${first.focus}.` : `Nothing flagged across ${sw.checks.length} checks.`;
  k.append(el('span', 'pill', parts.join(' · ')));

  const notes = $('notes');
  notes.textContent = '';
  if (S.mode === 'example') notes.append(el('li', null, 'This is a sample so you can see what you get. Choose your own video above to replace it.'));
  for (const n of sw.notes) notes.append(el('li', null, n));
  notes.hidden = !notes.children.length;
}

function buildBands() {
  const sw = S.sw, [a, b] = S.range, box = $('bands');
  const pos = (i) => clamp(((i - a) / (b - a || 1)) * 100, 0, 100);
  box.textContent = '';
  const seg = (cls, i0, i1) => {
    const i = el('i', cls);
    i.style.left = `${pos(i0)}%`; i.style.width = `${Math.max(0.6, pos(i1) - pos(i0))}%`;
    box.append(i);
  };
  seg('p1', sw.idx.takeaway, sw.idx.top);
  seg('p2', sw.idx.top, sw.idx.impact);
  seg('p3', sw.idx.impact, sw.idx.finish);
}

const signed = (v, d = 1) => `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${Math.abs(v).toFixed(d)}`;

function buildLive() {
  const sw = S.sw, [i0, i1] = S.range;
  $('tempoRatio').textContent = `${sw.tempo.ratio.toFixed(1)} : 1`;
  $('tempoSplit').textContent = `tempo · ${sw.tempo.back.toFixed(2)} s back · ${sw.tempo.down.toFixed(2)} s down`;
  const marks = [{ i: sw.idx.takeaway, label: 'start' }, { i: sw.idx.top, label: 'top' }, { i: sw.idx.impact, label: 'impact' }]
    .filter((m) => m.i >= i0 && m.i <= i1);
  const defs = sw.view === 'dtl'
    ? [{ title: 'Hips toward the ball', y: sw.series.pelvis, band: [-99, 2] }, { title: 'Head height vs address', y: sw.series.headUp, band: [-3.5, 2] }]
    : [{ title: 'Hips toward the target', y: sw.series.pelvis, band: null }, { title: 'Head height vs address', y: sw.series.headUp, band: [-3.5, 2] }];
  S.plots = defs.map((d, j) => {
    const id = j ? 'B' : 'A';
    const c = lineChart({ t: S.P.t, y: d.y, i0, i1, marks, band: d.band });
    $(`plot${id}Title`).textContent = d.title;
    const box = $(`plot${id}`);
    box.textContent = ''; box.append(c.el);
    return { set: c.set, val: $(`plot${id}Val`) };
  });

  const angles = $('angles');
  angles.textContent = '';
  const A = sw.view === 'dtl'
    ? [['Spine bend', sw.series.spine, '°'], ['Trail knee', sw.series.kneeTrail, '°'],
      sw.leadLegSeen === false ? ['Hips to ball', sw.series.pelvis, '%'] : ['Lead knee', sw.series.kneeLead, '°']]
    : [['Lean from target', sw.series.spine, '°'], ['Hips to target', sw.series.pelvis, '%'], ['Head to target', sw.series.headSide, '%']];
  S.angleEls = A.map(([label, arr, unit]) => {
    const d = el('div'), b = el('b');
    d.append(el('span', 'label', label), b);
    angles.append(d);
    return { b, arr, unit };
  });

  const fill = $('fill');
  fill.textContent = '';
  const when = { address: sw.idx.takeaway, top: sw.idx.top, impact: sw.idx.impact };
  S.fills = sw.checks.map((c) => {
    const li = el('li');
    li.append(el('i'), el('span', null, c.title));
    fill.append(li);
    return { li, at: when[c.at], status: c.status, on: null };
  });
}

function updateLive() {
  const sw = S.sw, f = S.f;
  const ph = phaseAt(sw, Math.floor(f + 1e-6));
  if (ph !== S.lastPhase) { $('phase').textContent = PHASES[ph]; S.lastPhase = ph; }
  const d = (timeOfFrame(f) - sw.time.impact) / (S.opts.slowFactor || 1);
  $('clock').textContent = d < 0 ? `${(-d).toFixed(2)} s before impact` : `${d.toFixed(2)} s after impact`;
  for (const p of S.plots) p.val.textContent = `${signed(p.set(f))}%`;
  for (const a of S.angleEls) {
    const v = valueAt(a.arr, f);
    a.b.textContent = a.unit === '%' ? `${signed(v)}%` : `${Math.round(v)}°`;
  }
  for (const x of S.fills) {
    const on = f >= x.at;
    if (on !== x.on) { x.li.className = on ? `on ${x.status}` : ''; x.on = on; }
  }
  if (!S.dragging) $('scrub').value = String(Math.round(((f - S.range[0]) / (S.range[1] - S.range[0] || 1)) * 1000));
}

function stageOpts(w, h, vp) {
  return {
    w, h, vp, backdrop: S.mode === 'example', ghosts: S.mode === 'example',
    skeleton: S.show.skeleton, path: S.show.path, refs: S.show.refs, tags: S.show.skeleton,
  };
}

function draw() {
  const ctx = $('overlay').getContext('2d');
  ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  drawStage(ctx, S.P, S.sw, S.f, stageOpts(S.stageW, S.stageH, S.vp));
}

// ---------- key positions ----------

const KEYROWS = {
  dtl: {
    address: (k, sw) => [['Spine bend', `${Math.round(k.spine)}°`], ['Trail knee', `${Math.round(k.kneeTrail)}°`],
      sw.leadLegSeen === false ? ['Head height', '0%'] : ['Lead knee', `${Math.round(k.kneeLead)}°`]],
    top: (k) => [['Spine bend', `${Math.round(k.spine)}°`], ['Trail knee', `${Math.round(k.kneeTrail)}°`], ['Head height', `${signed(k.headUp)}%`]],
    impact: (k) => [['Spine bend', `${Math.round(k.spine)}°`], ['Hips to ball', `${signed(k.pelvis)}%`], ['Head height', `${signed(k.headUp)}%`]],
  },
  fo: {
    address: (k) => [['Lean from target', `${Math.round(k.spine)}°`], ['Hips to target', '0%'], ['Head to target', '0%']],
    top: (k) => [['Lean from target', `${Math.round(k.spine)}°`], ['Hips to target', `${signed(k.pelvis)}%`], ['Head to target', `${signed(k.headSide)}%`]],
    impact: (k) => [['Lean from target', `${Math.round(k.spine)}°`], ['Hips to target', `${signed(k.pelvis)}%`], ['Head to target', `${signed(k.headSide)}%`]],
  },
};

function buildKeys() {
  const sw = S.sw, box = $('keys');
  box.textContent = '';
  S.thumbs = [];
  const ar = S.mode === 'video' ? S.P.W / S.P.H : 1;
  const w = 420, h = Math.round(w / ar);
  const vp = S.mode === 'video' ? { x: 0, y: 0, w: S.P.W, h: S.P.H } : frameGolfer(S.P, sw, ar);
  for (const [name, title] of [['address', 'Address'], ['top', 'Top'], ['impact', 'Impact']]) {
    const k = sw.key[name];
    const card = el('button', 'keycard');
    card.type = 'button';
    const cv = el('canvas');
    cv.width = w; cv.height = h;
    const body = el('div', 'body'), h3 = el('h3', null, title), dl = el('dl');
    const dt = (timeOfFrame(k.i) - sw.time.impact) / (S.opts.slowFactor || 1);
    h3.append(el('small', null, name === 'impact' ? '0.00 s' : `${dt.toFixed(2)} s`));
    for (const [a, b] of KEYROWS[sw.view][name](k, sw)) dl.append(el('dt', null, a), el('dd', null, b));
    body.append(h3, dl);
    card.append(cv, body);
    card.addEventListener('click', () => { pause(); setFrame(k.i); $('stage').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    box.append(card);
    S.thumbs.push({ cv, i: k.i, vp });
    drawThumb(S.thumbs[S.thumbs.length - 1], false);
  }
}

function drawThumb(th, withVideo) {
  const ctx = th.cv.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (withVideo) {
    const hold = el('canvas');
    hold.width = th.cv.width; hold.height = th.cv.height;
    hold.getContext('2d').drawImage($('video'), 0, 0, hold.width, hold.height);
    const o = el('canvas');
    o.width = th.cv.width; o.height = th.cv.height;
    drawStage(o.getContext('2d'), S.P, S.sw, th.i, { ...stageOpts(o.width, o.height, th.vp), backdrop: false, ghosts: false, path: false });
    ctx.drawImage(hold, 0, 0); ctx.drawImage(o, 0, 0);
  } else {
    drawStage(ctx, S.P, S.sw, th.i, { ...stageOpts(th.cv.width, th.cv.height, th.vp), ghosts: false, path: false, backdrop: true });
  }
}

async function captureThumbs() {
  if (S.mode !== 'video' || !S.source) return;
  for (const th of S.thumbs) {
    await S.source.seek(S.P.t[th.i]);
    drawThumb(th, true);
  }
}

// ---------- scorecard ----------

const WORD = { good: 'On target', watch: 'Worth a look', work: 'Work on this', info: 'Not graded' };
const ORDER = { work: 0, watch: 1, good: 2, info: 3 };

function buildChecks() {
  const sw = S.sw, box = $('checks');
  box.textContent = '';
  const list = sw.checks.map((c, i) => ({ c, n: i + 1 }))
    .sort((p, q) => (q.c.id === sw.startHere) - (p.c.id === sw.startHere) || ORDER[p.c.status] - ORDER[q.c.status] || p.n - q.n);
  for (const { c, n } of list) {
    const row = el('article', `check ${c.status}${c.id === sw.startHere ? ' first' : ''}`);
    const mark = el('span', `mark ${c.status}`, String(n));
    mark.setAttribute('aria-hidden', 'true');
    const h3 = el('h3', null, c.title);
    if (c.id === sw.startHere) h3.append(el('em', null, 'START HERE'));
    const value = el('div', 'value', c.value);
    value.append(el('small', null, WORD[c.status]));
    row.append(mark, h3, value, el('p', 'detail', c.detail));
    const g = gauge(c.gauge);
    row.append(g, el('p', 'say', c.say));
    if (c.fix) {
      const d = el('p', 'drill');
      d.append(el('b', null, `Drill · ${c.fix.name}`), document.createTextNode(c.fix.how));
      row.append(d);
    }
    box.append(row);
  }
  $('extra').textContent = sw.turn
    ? `Rough turn at the top: shoulders about ${Math.round(sw.turn.shoulders / 5) * 5}°, hips about ${Math.round(sw.turn.hips / 5) * 5}°. A single camera can only estimate rotation, so this one is not graded.`
    : '';
}

// ---------- Claude and copy ----------

function buildCoach() {
  $('coachOut').hidden = true; $('coachOut').textContent = '';
  $('copyBox').hidden = true;
  $('coachBtn').hidden = !S.sample;
  $('coachFine').hidden = !S.sample;
  $('coachFine').textContent = S.mode === 'video' && S.canSendImages
    ? 'Asking Claude sends these numbers and the three still frames above to Claude. Nothing else leaves this device.'
    : 'Asking Claude sends these numbers to Claude. Nothing else leaves this device.';
}

function summaryText() {
  return summarize(S.sw, { club: S.mode === 'video' ? $('optClub').value : '' });
}

function renderCoach(text) {
  const out = $('coachOut');
  out.textContent = '';
  let para = [];
  const flush = () => { if (para.length) { out.append(el('p', null, para.join('\n'))); para = []; } };
  for (const line of String(text).split('\n')) {
    const s = line.trim();
    if (!s) { flush(); continue; }
    if (s.length < 40 && s === s.toUpperCase() && /[A-Z]/.test(s)) { flush(); out.append(el('h4', null, s)); } else para.push(s);
  }
  flush();
}

const COACH_ERR = {
  rate_limited: 'Claude is busy or you have reached a usage limit. Try again in a little while.',
  session_expired: 'You need to sign in to Claude again, then try once more.',
  refused: 'Claude declined to answer this one.',
  upstream_error: 'The connection dropped. Try again.',
};

async function askCoach() {
  if (!S.sample || !S.sw) return;
  const out = $('coachOut'), btn = $('coachBtn'), stop = $('coachStop');
  const ctl = new AbortController();
  S.coachCtl = ctl;
  btn.disabled = true; stop.hidden = false;
  out.hidden = false; out.textContent = 'Thinking…';
  const withImages = S.mode === 'video' && S.canSendImages;
  const prompt = [
    'You are an experienced golf coach. Below are measurements of one golf swing taken from a single phone video with 2D pose tracking.',
    'They are approximate (about ±1% of height on distances, ±3° on angles). Use only these numbers; do not invent measurements, and do not comment on the club, ball flight or grip unless you can see it.',
    withImages ? 'Three still frames are attached: address, top of the backswing and impact, with the tracked skeleton drawn on top. Use them to check and add to the numbers.' : '',
    '',
    summaryText(),
    '',
    'Drills the golfer has already been shown: ' + (S.sw.checks.filter((c) => c.fix).map((c) => c.fix.name).join(', ') || 'none') + '.',
    '',
    'Write for the golfer in plain text with no markdown symbols. Use exactly these four headings, each on its own line in capitals, each followed by one or two short paragraphs or numbered lines:',
    'THE ONE THING',
    'WHY IT MATTERS',
    '15 MINUTES AT THE RANGE',
    'ASK YOUR COACH',
    'Keep the whole answer under 230 words. Be specific to these numbers, explain how the flagged items are likely connected, and say plainly if the swing looks sound.',
  ].filter((l) => l !== '').join('\n');
  try {
    const options = { signal: ctl.signal, onText: ({ text }) => renderCoach(text) };
    if (withImages) {
      const blobs = await Promise.all(S.thumbs.map((t) => new Promise((res) => t.cv.toBlob(res, 'image/jpeg', 0.85))));
      options.images = blobs.filter(Boolean);
    }
    const { text, truncated } = await S.sample(prompt, options);
    renderCoach(text);
    if (truncated) out.append(el('p', 'fine', 'The answer was cut short.'));
  } catch (e) {
    const code = e && e.code;
    if (code === 'cancelled') { if (e.text) renderCoach(e.text); else out.hidden = true; }
    else if (['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'].includes(code)) {
      out.hidden = true; btn.hidden = true; $('coachFine').hidden = true; S.sample = null;
    } else if (code === 'images_unavailable') {
      S.canSendImages = false; out.textContent = 'Could not send the still frames. Ask again to send the numbers only.';
      buildCoachFine();
    } else {
      if (e && e.text && code !== 'refused') renderCoach(e.text); else out.textContent = '';
      out.append(el('p', 'fine', COACH_ERR[code] || COACH_ERR.upstream_error));
    }
  } finally {
    btn.disabled = false; stop.hidden = true;
    if (S.coachCtl === ctl) S.coachCtl = null;
  }
}

function buildCoachFine() {
  $('coachFine').textContent = 'Asking Claude sends these numbers to Claude. Nothing else leaves this device.';
}

async function initCoach() {
  try {
    if (!window.claude || typeof window.claude.use !== 'function') return;
    const sample = await window.claude.use('sample');
    if (!sample) return;
    S.sample = sample;
    const lim = await sample.limits().catch(() => null);
    S.canSendImages = !!(lim && lim.images && lim.images.maxCount >= 3);
    $('coachLede').textContent = 'Copy the numbers for your coach, or ask Claude to turn them into a short practice plan.';
    if (S.sw) buildCoach();
  } catch (_) { /* no Claude here: the button stays hidden */ }
}

async function copyNumbers() {
  const text = summaryText(), btn = $('copyBtn');
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = 'Copy the numbers'; }, 1600);
  } catch (_) {
    const box = $('copyBox');
    box.hidden = false; box.value = text; box.focus(); box.select();
  }
}

// ---------- baseline across swings ----------

function remember() {
  if (S.mode !== 'video' || !S.sw || !S.histId) return;
  const sw = S.sw;
  const all = store.get(HIST, []).filter((e) => e.id !== S.histId);
  all.push({
    id: S.histId, ts: Date.now(), view: sw.view, hand: sw.hand, club: $('optClub').value,
    checks: sw.checks.map((c) => ({ id: c.id, title: c.title, v: c.gauge.v, unit: c.gauge.unit, s: c.status })),
  });
  store.set(HIST, all.slice(-200));
}

function fmtUnit(v, unit) {
  if (unit === ':1') return `${v.toFixed(1)} : 1`;
  if (unit === '%') return `${signed(v)}%`;
  if (unit === '×') return `${v.toFixed(2)}×`;
  return `${Math.round(v)}°`;
}

function buildBaseline() {
  const panel = $('baseline');
  if (S.mode !== 'video' || !S.sw) { panel.hidden = true; return; }
  const sw = S.sw;
  const same = store.get(HIST, []).filter((e) => e.view === sw.view && e.hand === sw.hand);
  panel.hidden = false;
  const table = $('baselineTable');
  table.textContent = '';
  const n = same.length;
  $('baselineCount').textContent = n > 1 ? `${n} ${sw.labels.view.toLowerCase()} swings` : '';
  if (n < 2) {
    const tr = el('tr'), td = el('td', null, 'This swing is saved. Analyze another from the same view and this becomes a running average, with a count of how often each check gets flagged.');
    td.style.whiteSpace = 'normal'; td.style.textAlign = 'left';
    tr.append(td); table.append(tr);
    return;
  }
  const head = el('tr');
  for (const h of ['Check', 'This swing', `Average of ${n}`, 'Flagged']) head.append(el('th', null, h));
  table.append(head);
  for (const c of sw.checks) {
    const vals = [], flags = [];
    for (const e of same) {
      const m = e.checks.find((x) => x.id === c.id);
      if (m && Number.isFinite(m.v)) { vals.push(m.v); flags.push(m.s === 'work' || m.s === 'watch'); }
    }
    if (!vals.length) continue;
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    const tr = el('tr');
    tr.append(el('td', null, c.title), el('td', null, fmtUnit(c.gauge.v, c.gauge.unit)), el('td', null, fmtUnit(avg, c.gauge.unit)), el('td', null, `${flags.filter(Boolean).length} of ${vals.length}`));
    table.append(tr);
  }
}

// ---------- playback ----------

function setFrame(f) {
  if (!S.sw) return;
  S.f = clamp(f, S.range[0], S.range[1]);
  if (S.mode === 'video') { try { $('video').currentTime = timeOfFrame(S.f); } catch (_) { /* not seekable yet */ } }
  S.dirty = true;
}

function play() {
  if (!S.sw) return;
  if (S.f >= S.range[1] - 0.5) setFrame(S.range[0]);
  S.playing = true;
  $('play').textContent = 'Pause';
  if (S.mode === 'video' && S.rate >= 0.25) {
    const v = $('video');
    v.playbackRate = S.rate;
    const p = v.play();
    if (p && p.catch) p.catch(() => pause());
  }
}

function pause() {
  S.playing = false;
  $('play').textContent = 'Play';
  const v = $('video');
  if (v && !v.paused) v.pause();
}

function tick(now) {
  requestAnimationFrame(tick);
  if (!S.sw || $('result').hidden) return;
  const dt = Math.min(0.1, (now - S.lastNow) / 1000);
  S.lastNow = now;
  const native = S.mode === 'video' && S.rate >= 0.25;
  if (S.playing && native) {
    const v = $('video');
    S.f = clamp(frameOfTime(v.currentTime), S.range[0], S.range[1]);
    if (S.f >= S.range[1] - 0.01 || v.ended) pause();
  } else if (S.playing) {
    S.f += dt * S.rate * S.P.rate;
    if (S.mode === 'example') {
      // the example loops, with a short hold at the finish
      if (S.f > S.range[1] + 0.9 * S.rate * S.P.rate) S.f = S.range[0];
    } else {
      if (S.f >= S.range[1]) { S.f = S.range[1]; pause(); }
      const v = $('video');
      if (!v.seeking) v.currentTime = timeOfFrame(S.f);
    }
  }
  const shown = clamp(S.f, S.range[0], S.range[1]);
  if (shown !== S.lastF || S.dirty) {
    const keep = S.f;
    S.f = shown;
    draw(); updateLive();
    S.f = keep; S.lastF = shown; S.dirty = false;
  }
}

// ---------- wiring ----------

function init() {
  loadPrefs();

  $('file').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) run(f);
  });
  const intake = $('intake');
  const isFile = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  document.addEventListener('dragover', (e) => { if (isFile(e)) { e.preventDefault(); intake.classList.add('over'); } });
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) intake.classList.remove('over'); });
  document.addEventListener('drop', (e) => {
    if (!isFile(e)) return;
    e.preventDefault(); intake.classList.remove('over');
    const f = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(x.name));
    if (f) run(f);
  });

  $('setup').addEventListener('submit', (e) => e.preventDefault());
  for (const id of ['viewAuto', 'viewDtl', 'viewFo', 'handAuto', 'handR', 'handL', 'optUnits', 'optSlow']) $(id).addEventListener('change', remeasure);
  $('optHeight').addEventListener('change', remeasure);
  $('optDetail').addEventListener('change', savePrefs);
  $('optClub').addEventListener('change', () => { savePrefs(); if (S.mode === 'video' && S.sw) { buildHead(); remember(); } });

  $('workStop').addEventListener('click', () => { if (S.busy) S.busy.abort(); });

  $('play').addEventListener('click', () => (S.playing ? pause() : play()));
  $('stepBack').addEventListener('click', () => { pause(); setFrame(Math.round(S.f) - 1); });
  $('stepFwd').addEventListener('click', () => { pause(); setFrame(Math.round(S.f) + 1); });
  $('speed').addEventListener('change', (e) => {
    S.rate = Number(e.target.value) || 0.5;
    if (S.playing) { pause(); play(); }
  });
  const scrub = $('scrub');
  scrub.addEventListener('pointerdown', () => { S.dragging = true; });
  const release = () => { S.dragging = false; };
  scrub.addEventListener('pointerup', release); scrub.addEventListener('pointercancel', release); scrub.addEventListener('change', release);
  scrub.addEventListener('input', () => {
    pause();
    setFrame(S.range[0] + (Number(scrub.value) / 1000) * (S.range[1] - S.range[0]));
  });
  for (const [id, key] of [['tSkeleton', 'skeleton'], ['tPath', 'path'], ['tRefs', 'refs']]) {
    $(id).addEventListener('click', (e) => {
      S.show[key] = !S.show[key];
      e.currentTarget.setAttribute('aria-pressed', String(S.show[key]));
      S.dirty = true;
    });
  }
  document.addEventListener('keydown', (e) => {
    if (!S.sw || $('result').hidden || e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'select', 'textarea', 'button', 'a', 'label'].includes(tag)) return;
    if (e.key === ' ') { e.preventDefault(); S.playing ? pause() : play(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); pause(); setFrame(Math.round(S.f) - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); pause(); setFrame(Math.round(S.f) + 1); }
  });

  $('coachBtn').addEventListener('click', askCoach);
  $('coachStop').addEventListener('click', () => { if (S.coachCtl) S.coachCtl.abort(); });
  $('copyBtn').addEventListener('click', copyNumbers);
  $('baselineClear').addEventListener('click', () => { store.set(HIST, []); S.histId = null; buildBaseline(); });

  let resizeTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layoutStage, 120); });

  requestAnimationFrame(tick);
  loadExample();
  initCoach();
}

init();
