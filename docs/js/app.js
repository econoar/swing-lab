// Swing lab: the page. Picks up a video, runs tracking and analysis, and shows the report.
import { unpack } from './example.js';
import { analyze, locate } from './analysis.js';
import { prioritise, summarise, CANT_SEE } from './coach.js';
import { drawStage, drawTracking, golferBox, fitView, valueAt } from './render.js';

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
const PREF = 'swinglab.prefs.v2', HIST = 'swinglab.history.v2';

const S = {
  mode: 'home',          // which screen: 'home' | 'work' | 'report'
  kind: null,            // what the report shows: 'example' | 'video'
  takes: [], current: 0, // swings found in the picked video
  raw: null, near: undefined,
  P: null, sw: null, plan: null, focus: null, lines: true, caption: '',
  f: 0, lastF: -1, dirty: true, jumped: false,
  playing: false, rate: 0.5, lastNow: 0, dragging: false,
  range: [0, 0], vp: null, stageW: 0, stageH: 0, dpr: 1, lastW: 0, lastH: 0,
  busy: null, running: null, url: null, source: null, pose: null, fps: 30, fine: null,
  exampleRaw: null, demo: null, histId: null, miss: null, heightCm: 0,
};

// ---------- options ----------

const radio = (name) => (document.querySelector(`input[name="${name}"]:checked`) || {}).value || 'auto';
const pick = (name, v) => { const r = document.querySelector(`input[name="${name}"][value="${v}"]`); if (r) r.checked = true; };

function readOpts() {
  return {
    view: radio('view'), hand: radio('hand'),
    heightCm: S.heightCm, units: $('optUnits').value,
    slowFactor: Number($('optSlow').value) || 1,
  };
}

function fillHeights() {
  const sel = $('optHeight'), metric = $('optUnits').value === 'cm';
  sel.textContent = '';
  const add = (label, cm) => { const o = el('option', null, label); o.value = String(cm); sel.append(o); };
  add(metric ? 'Not set (assumes 175 cm)' : 'Not set (assumes 5 ft 9 in)', 0);
  if (metric) for (let cm = 146; cm <= 206; cm += 2) add(`${cm} cm`, cm);
  else for (let i = 57; i <= 81; i++) add(`${Math.floor(i / 12)} ft ${i % 12} in`, Math.round(i * 25.4) / 10);
  let best = 0, gap = Infinity;
  if (S.heightCm > 0) for (const o of sel.options) { const d = Math.abs(Number(o.value) - S.heightCm); if (d < gap) { gap = d; best = o.index; } }
  sel.selectedIndex = best;
}

function savePrefs() {
  store.set(PREF, { hand: radio('hand'), units: $('optUnits').value, heightCm: S.heightCm, miss: S.miss });
}

function loadPrefs() {
  const p = store.get(PREF, {});
  if (p.hand) pick('hand', p.hand);
  $('optUnits').value = p.units === 'cm' || p.units === 'in' ? p.units : (/^en\b/i.test(navigator.language || 'en') ? 'in' : 'cm');
  S.heightCm = p.heightCm > 0 ? p.heightCm : 0;
  S.miss = p.miss || null;
  fillHeights();
}

// ---------- screens ----------

function setMode(mode) {
  const moved = mode !== S.mode;
  S.mode = mode;
  document.body.dataset.mode = mode;
  $('home').hidden = mode !== 'home';
  $('work').hidden = mode !== 'work';
  $('result').hidden = mode !== 'report';
  $('newBtn').hidden = mode !== 'report';
  if (mode !== 'report') pause();
  if (moved) window.scrollTo(0, 0);
}

function releaseVideo() {
  if (!S.url) return;
  const video = $('video');
  video.removeAttribute('src');
  video.load();
  URL.revokeObjectURL(S.url);
  S.url = S.source = S.raw = S.P = S.sw = S.plan = S.focus = null;
  S.takes = [];
  $('workCanvas').width = 0;
  $('overlay').width = 0;
}

function goHome() {
  if (S.busy) return;
  $('problem').hidden = true;
  setMode('home');
  releaseVideo();
}

function enterReport() {
  setMode('report');
  if (!(history.state && history.state.report)) { try { history.pushState({ report: true }, ''); } catch (_) { /* file: pages may refuse */ } }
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
    const r = analyze(S.exampleRaw, { units: $('optUnits').value });
    if (!r.ok) return;
    // a small moving preview on the home screen, showing the example's main finding
    const sw = r.swings[0], plan = prioritise(sw.findings);
    const f = plan.first || sw.findings[0];
    S.demo = {
      P: r.P, sw, t: 0, focus: { id: f.show, status: f.status },
      vp: fitView({ ...golferBox(r.P, sw), h: golferBox(r.P, sw).h * 1.32 }, 1), // room underneath for the caption
      from: sw.idx.takeaway - Math.round(0.4 * r.P.rate), to: sw.idx.hold + Math.round(0.3 * r.P.rate),
    };
    $('demoName').textContent = f.name;
    $('demo').hidden = false;
    $('exampleBtn').hidden = false;
  } catch (_) { /* no example available: the page still works */ }
}

function showExample() {
  if (!S.exampleRaw || S.busy) return;
  const r = analyze(S.exampleRaw, { units: $('optUnits').value });
  if (!r.ok) return;
  S.kind = 'example'; S.takes = []; S.current = 0; S.histId = null;
  S.raw = S.exampleRaw; S.near = undefined;
  $('problem').hidden = true;
  present(r);
}

// ---------- the pipeline for a picked video ----------

function fail(code) { const e = new Error(code); e.code = code; return e; }

const PROBLEMS = {
  format: ['This browser could not read the video', 'Try a shorter clip or export a regular H.264 MP4 on this device. For a new iPhone recording, try Settings → Camera → Formats → Most Compatible.'],
  tracking: ['Tracking stopped during the swing', 'Try a short clip with one full swing. If it still stops, reload the page and close any other videos.'],
  seek: ['The video stopped decoding', 'Try a shorter clip saved on this device. If it happens again, export a regular H.264 MP4 at normal speed.'],
  late: ['I missed your setup', 'Start recording before you move. Stand still over the ball for a moment, then make one full swing.'],
  incomplete: ['I missed the follow-through', 'Keep recording until your hands finish high and stop moving. Leave room above your head.'],
  gap: ['I lost track during the swing', 'Film one golfer in good light. Keep the hands, hips and feet in view from setup through the finish.'],
  nobody: ['Could not find a golfer in the picture', 'The tracker needs your whole body in view, feet included, in decent light. Move the phone back a little and try again.'],
  noswing: ['Could not find a full swing', 'Trim to one normal-speed swing, including a still setup and a high finish. Keep both hands in view above shoulder height. Short chips and pitches may not register.'],
  engine: ['The tracker could not start', 'Check your connection so the browser can download the tracker. If that fails, reload the page in a current version of Chrome or Safari.'],
  nogl: ['Graphics support is unavailable', 'Try opening this page directly in Chrome or Safari. If you use a computer, check that hardware acceleration is enabled.'],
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
  if (title != null) $('workTitle').textContent = title;
  if (note != null) $('workNote').textContent = note;
  if (frac != null) $('workBar').style.width = `${Math.round(clamp(frac, 0, 1) * 100)}%`;
}

function waitMeta(video, signal) {
  return new Promise((resolve, reject) => {
    if (video.readyState >= 1 && video.videoWidth) return resolve();
    const done = (ok) => {
      clearTimeout(timer);
      video.removeEventListener('loadedmetadata', onOk);
      video.removeEventListener('error', onErr);
      signal.removeEventListener('abort', onErr);
      if (signal.aborted) reject(new DOMException('Stopped', 'AbortError'));
      else if (ok) resolve();
      else reject(fail('format'));
    };
    const onOk = () => done(true), onErr = () => done(false);
    const timer = setTimeout(() => done(video.readyState >= 1 && !!video.videoWidth), 15000);
    signal.addEventListener('abort', onErr, { once: true });
    video.addEventListener('loadedmetadata', onOk);
    if (signal.aborted) return onErr();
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
    setWork(null, `${label}${done > 6 && left > 2 ? `: about ${left} s left` : ''}`, done / n);
  };
}

async function tracker(kind, signal) {
  const progress = p => { if (!signal.aborted) setWork(null, null, p); };
  setWork(null, `Getting the body tracker (about ${S.pose.MODELS[kind].mb} MB)…`, 0);
  try {
    return await S.pose.loadLandmarker(kind, progress, false, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    if (kind !== 'heavy') throw fail('engine');
    S.fine = 'full';
    return tracker('full', signal);
  }
}

async function trackTimes(kind, times, label, signal) {
  const pose = S.pose;
  const entry = await tracker(kind, signal);
  if (entry.delegate === 'GPU' && !entry.tested && times.length) {
    const first = await S.source.grab(Math.min(0.2, S.source.video.duration / 2), signal);
    let ms = Infinity;
    try { ms = pose.bench(entry, first); } catch { /* use the processor */ }
    if (ms > 120) await pose.toCpu(entry);
    entry.tested = true;
  }
  const pass = () => pose.track({ source: S.source, entry, times, signal, onFrame: previewer(label, performance.now()) });
  try {
    let frames = await pass();
    const got = frames.filter(f => f.lm).length / Math.max(1, frames.length);
    if (got < 0.25 && entry.delegate === 'GPU') {
      setWork(null, 'Trying the processor instead…', 0);
      await pose.toCpu(entry);
      frames = await pass();
    }
    return frames;
  } catch (error) {
    if (signal.aborted || error.code === 'seek') throw error;
    throw fail('tracking');
  }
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
  const frames = await trackTimes(S.fine, grid(tk.from, tk.to, rate), 'Tracking your body', signal);
  return { frames, width: video.videoWidth, height: video.videoHeight };
}

async function run(file) {
  if (S.busy) {
    S.busy.abort();
    await S.running;
    if (S.busy) return;
  }
  const ctl = new AbortController();
  S.busy = ctl;
  S.running = (async () => {
    $('problem').hidden = true;
    setMode('work');
    setWork('Opening your video', '', 0);
    const video = $('video');
    try {
      releaseVideo();
      S.url = URL.createObjectURL(file);
      video.src = S.url;
      video.load();
      await waitMeta(video, ctl.signal);
      const dur = video.duration, W = video.videoWidth, H = video.videoHeight;
      if (!W || !H || !Number.isFinite(dur) || dur <= 0) throw fail('format');
      if (!hasWebGL()) throw fail('nogl');
      S.pose ??= await import('./pose.js');
      const pose = S.pose;
      S.source = new pose.FrameSource(video, 720);
      pick('view', 'auto'); $('optSlow').value = '1'; $('slowProblem').hidden = true;

      // Short clips need only one model. Reserve Lite for a long clip's initial scan.
      const forced = new URLSearchParams(location.search).get('model');
      S.fine = Object.hasOwn(pose.MODELS, forced) ? forced : 'full';
      const scan = dur > 8.5;
      setWork('Getting ready', '', 0);
      const [fps] = await Promise.all([
        pose.probeFps(video, ctl.signal),
        tracker(scan ? 'lite' : S.fine, ctl.signal),
      ]);
      S.fps = fps || 30;
      let takes;
      if (scan) {
        setWork('Finding your swing', '', 0);
        const coarse = Math.max(4, Math.min(8, 1400 / dur));
        const frames = await trackTimes('lite', grid(0, dur, coarse), 'Scanning the whole video', ctl.signal);
        const found = locate({ frames, width: W, height: H });
        if (!found.swings.length) throw fail(found.tracked < 0.3 ? 'nobody' : 'noswing');
        const withAddress = found.swings.filter((s) => s.addressSeen);
        takes = (withAddress.length ? withAddress : found.swings).slice(0, 12).map((s) => ({ from: s.from, to: s.to, near: s.impact, raw: null }));
      } else {
        takes = [{ from: 0, to: dur, near: undefined, raw: null }];
      }

      // A gesture or a tracking gap in the first coarse window should not
      // hide a valid swing later in the clip. Stop after the first usable one.
      let r, first = 0;
      for (; first < takes.length; first++) {
        setWork(first ? 'Checking the next swing' : 'Measuring your swing', '', 0);
        const tk = takes[first];
        tk.raw = await trackTake(tk, ctl.signal);
        r = analyze(tk.raw, { ...readOpts(), near: tk.near });
        if (r.ok) break;
        tk.raw = null;
      }
      if (!r.ok) throw fail(r.reason === 'lost' ? 'nobody' : r.reason);
      takes = takes.slice(first);
      if (!scan && r.swings.length > 1) {
        // Share the single track, including the already measured first result.
        const [tk] = takes;
        takes = r.swings.slice(0, 12).map(s => ({ ...tk, near: s.time.impact }));
      }
      $('workCanvas').width = 0;
      S.kind = 'video'; S.takes = takes; S.current = 0;
      openResult(r, takes[0]);
    } catch (e) {
      if (!ctl.signal.aborted && e?.name !== 'AbortError') {
        showProblem(e && e.code ? e.code : 'engine');
        if (!(e && e.code)) console.error(e);
      }
      ctl.abort(); // also end a concurrent video probe or download
      setMode('home');
      releaseVideo();
    } finally {
      if (S.busy === ctl) S.busy = null;
    }
  })();
  return S.running;
}

function openResult(r, tk) {
  $('problem').hidden = true;
  S.raw = tk.raw; S.near = tk.near;
  tk.histId ??= `${Date.now()}-${S.current}`;
  S.histId = tk.histId;
  present(r);
  remember();
}

async function switchTake(j) {
  if (S.busy || j === S.current || !S.takes[j]) return;
  const tk = S.takes[j];
  const ctl = new AbortController();
  S.busy = ctl;
  pause();
  try {
    if (!tk.raw) {
      setMode('work');
      setWork(`Measuring swing ${j + 1}`, '', 0);
      tk.raw = await trackTake(tk, ctl.signal);
    }
    const r = analyze(tk.raw, { ...readOpts(), near: tk.near });
    if (!r.ok) throw fail(r.reason === 'lost' ? 'nobody' : r.reason);
    S.current = j;
    openResult(r, tk);
  } catch (e) {
    setMode('report');
    setFrame(S.f); // restore the frame under the previous report's evidence
    if (!ctl.signal.aborted && e?.name !== 'AbortError') showProblem(e && e.code ? e.code : 'engine');
  } finally {
    $('workCanvas').width = 0;
    if (S.busy === ctl) S.busy = null;
  }
}

// options changed: measure the same track again, no need to track again
function remeasure() {
  S.heightCm = Number($('optHeight').value) || 0;
  savePrefs();
  if (!S.raw || S.busy || S.mode !== 'report') return;
  const opts = S.kind === 'video' ? { ...readOpts(), near: S.near } : { units: $('optUnits').value };
  const r = analyze(S.raw, opts);
  $('slowProblem').hidden = r.ok;
  if (!r.ok) {
    $('optSlow').value = String(S.P.slow);
    return;
  }
  const changedSpeed = S.P.slow !== r.P.slow;
  present(r, changedSpeed ? null : { frame: S.f, focus: S.focus?.id });
  remember();
}

// ---------- showing a report ----------

const MARK = { good: '✓', reference: '·', watch: '!', work: '✕', info: '–' };
const WORD = { good: 'Going well', reference: 'For comparison', watch: 'Worth checking', work: 'Needs work', info: 'Not measured' };
const STAGE_TONE = { good: '#63e09b', reference: '#f4f6f0', watch: '#ffd24a', work: '#ff7a59', info: '#f4f6f0' };

function present(r, keep) {
  S.P = r.P; S.sw = r.swings[0];
  const sw = S.sw, rate = S.P.rate * S.P.slow;
  S.range = [
    Math.max(sw.idx.start, sw.idx.takeaway - Math.round(0.7 * rate)),
    Math.min(sw.idx.end, Math.max(sw.idx.finish, sw.idx.hold) + Math.round(0.5 * rate)),
  ];
  S.plan = prioritise(sw.findings, S.miss);
  $('video').style.display = S.kind === 'video' ? '' : 'none';
  $('linesBtn').hidden = S.kind !== 'video';
  enterReport();
  buildReport();
  S.lastW = 0; layoutStage();
  const again = keep && (!S.plan.first || S.plan.first.id === keep.focus) && sw.findings.find((f) => f.id === keep.focus && f.status !== 'info');
  if (again) { select(again, false); setFrame(keep.frame); }
  else if (S.plan.first) select(S.plan.first, true);
  else if (sw.m.graded) select(sw.findings.find(f => f.id === (sw.view === 'fo' ? 'sway' : 'earlyExt')), true);
  else { S.focus = null; pause(); setFrame(frameFor('address')); S.jumped = true; }
}

function buildReport() {
  const sw = S.sw, plan = S.plan, example = S.kind === 'example';
  $('context').textContent = `${example ? 'Example swing' : 'Your swing'} · ${sw.labels.view} · ${sw.labels.hand}`;
  $('adjustBtn').hidden = example;
  $('jumps').querySelector('[data-at="finish"]').hidden = sw.time.finish === null;
  $('exampleLink').hidden = !example;

  const takes = $('takes');
  takes.textContent = '';
  takes.hidden = !(S.kind === 'video' && S.takes.length > 1);
  S.takes.forEach((_, j) => {
    const b = el('button', null, `Swing ${j + 1}`);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(j === S.current));
    b.addEventListener('click', () => { if (!S.busy) S.running = switchTake(j); });
    takes.append(b);
  });

  const notes = $('notes');
  notes.textContent = '';
  for (const n of sw.notes) notes.append(el('li', null, n));
  notes.hidden = !sw.notes.length;

  const assumption = $('optUnits').value === 'cm' ? '175 cm' : '5 ft 9 in';
  $('tally').hidden = !sw.m.graded;
  $('tally').textContent = sw.units.assumed
    ? `Distances assume ${assumption}.${example ? '' : ' Tap Change to set your height.'} Impact is estimated from your hands.`
    : 'Distances use your height. Impact is estimated from your hands.';
  $('miss').hidden = !sw.m.graded;
  for (const b of $('miss').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.miss === S.miss));
  $('missNote').textContent = plan.missNote || '';
  $('missNote').hidden = !sw.m.graded || !plan.missNote;

  let box = $('first');
  box.textContent = ''; $('findings').textContent = '';
  const group = (title) => box.append(el('h2', 'eyebrow group', title));
  if (plan.first) {
    group(plan.first.status === 'work' ? 'Fix this first' : 'Check this first');
    box.append(card(plan.first, true));
  } else {
    const unsure = !sw.m.graded || sw.shaky || sw.m.offSquare > 28;
    const timing = !unsure && sw.m.tempo.unreal;
    const clean = el('article', 'finding first open');
    const h = el('h2', 'fhead');
    const name = el('span', 'name', timing ? 'Check the playback speed'
      : unsure ? 'Film again before changing your swing' : 'Nothing clear to fix from this angle');
    name.id = 'headline';
    h.append(el('span', 'chip info', MARK.info), el('span', 'when', 'This swing'), name);
    const body = el('div', 'fbody');
    body.append(el('p', 'saw', timing
      ? 'The timing looks unusual. Tap Change and check the slow-motion setting. If playback changes speed, use a normal-speed clip.'
      : unsure
      ? 'Keep the phone still and level at hand height. Include your setup, hands and feet all the way through the finish.'
      : sw.view === 'fo'
      ? 'Next, film one from behind, looking toward the target. Whether your hips crowd the ball only shows from there.'
      : 'Next, film one face on. Swaying, leaning and hanging back only show from there.'));
    clean.append(h, body);
    box.append(clean);
  }
  box = $('findings');
  if (plan.rest.length) { group('Then, one at a time'); for (const f of plan.rest) box.append(card(f, false)); }
  if (plan.good.length) { group('What you do well'); for (const f of plan.good) box.append(card(f, false)); }
  if (plan.reference.length) { group('For comparison · ungraded'); for (const f of plan.reference) box.append(card(f, false)); }
  if (plan.info.length) { group('Not measured'); for (const f of plan.info) box.append(card(f, false)); }

  const cs = $('cantSee');
  cs.textContent = '';
  cs.append(el('b', null, CANT_SEE[sw.view][0]), CANT_SEE[sw.view][1]);
  $('copyBox').hidden = true;
}

const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);

function card(f, first) {
  const flagged = f.status === 'work' || f.status === 'watch';
  const art = el('article', `finding${first ? ' first open' : ''}`);
  art.dataset.id = f.id; art.dataset.status = f.status;

  const h = el(first ? 'h2' : 'h3');
  const head = el('button', 'fhead');
  head.type = 'button';
  head.setAttribute('aria-expanded', String(first));
  const chip = el('span', `chip ${f.status}`, MARK[f.status]);
  chip.setAttribute('aria-hidden', 'true');
  const name = el('span', 'name', f.name);
  if (first) name.id = 'headline';
  head.append(chip, el('span', 'when', f.when), name, el('span', 'chev'), el('span', 'sr', `. ${WORD[f.status]}.`));
  h.append(head);

  const body = el('div', 'fbody');
  body.append(el('p', 'saw', f.saw));
  if (first && S.plan.reason) body.append(el('p', 'tie', S.plan.reason));
  if (f.status === 'reference' || f.status === 'good') {
    const rows = el('ul', 'rows');
    for (const r of f.rows) {
      const li = el('li');
      li.append(el('span', null, r.label), el('b', null, r.value));
      rows.append(li);
    }
    body.append(rows);
  }

  if (flagged && f.cost) {
    const dl = el('dl', 'explain');
    const d1 = el('div'), d2 = el('div');
    d1.append(el('dt', null, 'What it can cost'), el('dd', null, f.cost));
    d2.append(el('dt', null, 'One possible cause'), el('dd', null, f.aka ? `${f.why} Coaches call this pattern ${f.aka}.` : f.why));
    dl.append(d1, d2);
    const fix = el('div', 'fix'), ol = el('ol');
    const step = (title, text) => { const li = el('li'); li.append(el('b', null, title), text); ol.append(li); };
    step(`At home · ${lowerFirst(f.home.name)}`, f.home.how);
    step(`At the range · ${lowerFirst(f.range.name)}`, f.range.how);
    step('Film again from the same spot', f.done);
    fix.append(el('h4', null, 'Try this'), ol);
    body.append(fix, dl);
  }

  const before = f.status === 'info' ? [] : past(f.id);
  if (before.length) {
    const p = el('p', 'past');
    p.append(`Your last ${before.length === 1 ? 'swing' : `${before.length} swings`} from this angle:`);
    for (const e of before) { const i = el('i', e.s); i.title = WORD[e.s] || ''; p.append(i); }
    p.append(`Last time: ${before[before.length - 1].t}.`);
    body.append(p);
  }

  head.addEventListener('click', () => {
    const open = !art.classList.contains('open') || S.focus !== f;
    art.classList.toggle('open', open);
    head.setAttribute('aria-expanded', String(open));
    if (open && f.status !== 'info') select(f, true);
  });
  art.append(h, body);
  return art;
}

function frameFor(at) {
  const x = S.sw.idx;
  const i = at === 'address' ? Math.round(0.5 * (x.a0 + x.a1)) : at === 'top' ? x.top : at === 'impact' ? x.impact : x.hold;
  return clamp(i, S.range[0], S.range[1]);
}

// show one finding on the video: jump to its moment and draw its evidence
function select(f, jump) {
  S.focus = f;
  for (const a of document.querySelectorAll('.finding')) a.classList.toggle('sel', a.dataset.id === f.id);
  $('caption').style.setProperty('--tone', STAGE_TONE[f.status]);
  if (jump) { pause(); setFrame(frameFor(f.at)); S.jumped = true; }
  S.dirty = true;
}

function layoutStage() {
  if (!S.sw || S.mode !== 'report') return;
  const viewer = $('viewer'), stage = $('stage'), overlay = $('overlay'), video = $('video');
  const availW = viewer.clientWidth || 320, vh = window.innerHeight || 700;
  S.lastW = window.innerWidth; S.lastH = vh;
  const wide = matchMedia('(min-width: 900px)').matches;
  const maxH = wide ? clamp(vh - 150, 300, 760) : clamp(vh * 0.36, 190, 420);
  const frame = S.kind === 'video' ? { W: S.P.W, H: S.P.H } : null;
  const box = golferBox(S.P, S.sw, frame);
  // as wide as the space allows, but never wider than the video can fill at this zoom
  const ar = frame ? clamp(availW / maxH, box.w / frame.H, frame.W / box.h) : clamp(availW / maxH, 0.8, 1.5);
  const w = Math.min(availW, maxH * ar), h = w / ar;
  stage.style.width = `${Math.round(w)}px`; stage.style.height = `${Math.round(h)}px`;
  S.dpr = Math.min(2, window.devicePixelRatio || 1);
  overlay.width = Math.round(w * S.dpr); overlay.height = Math.round(h * S.dpr);
  S.stageW = w; S.stageH = h;
  S.vp = fitView(box, ar, frame);
  if (frame) {
    const k = w / S.vp.w; // zoom the video in on the golfer
    video.style.width = `${frame.W * k}px`; video.style.height = `${frame.H * k}px`;
    video.style.left = `${-S.vp.x * k}px`; video.style.top = `${-S.vp.y * k}px`;
  }
  S.dirty = true;
}

function draw() {
  const ctx = $('overlay').getContext('2d');
  ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  const show = S.lines || S.kind !== 'video';
  const head = show && S.sw.m.graded && S.sw.m.head.seen && S.focus?.status !== 'info';
  const text = drawStage(ctx, S.P, S.sw, S.f, {
    w: S.stageW, h: S.stageH, vp: S.vp, backdrop: S.kind !== 'video', skeleton: show, head,
    focus: show && S.focus && S.focus.status !== 'info' ? { id: S.focus.show, status: S.focus.status } : null,
  });
  if (text !== S.caption) {
    S.caption = text;
    $('caption').textContent = text;
    $('caption').hidden = !text;
  }
}

function updateControls() {
  if (!S.dragging) $('scrub').value = String(Math.round(((S.f - S.range[0]) / (S.range[1] - S.range[0] || 1)) * 1000));
  let near = null, gap = Infinity;
  for (const b of $('jumps').children) {
    if (b.hidden) continue;
    const d = Math.abs(frameFor(b.dataset.at) - S.f);
    if (d < gap) { gap = d; near = b; }
  }
  for (const b of $('jumps').children) b.classList.toggle('on', b === near);
}

// ---------- history: the same check across your swings ----------

function remember() {
  if (S.kind !== 'video' || !S.sw || !S.histId) return;
  const sw = S.sw;
  const all = store.get(HIST, []).filter((e) => e.id !== S.histId);
  if (sw.m.graded) all.push({ version: 3, id: S.histId, ts: Date.now(), view: sw.view, hand: sw.hand, f: sw.findings.filter((f) => f.status !== 'info').map((f) => ({ id: f.id, s: f.status, t: f.rows[0].value })) });
  store.set(HIST, all.slice(-60));
}

function past(id) {
  if (S.kind !== 'video' || !S.sw) return [];
  return store.get(HIST, [])
    .filter((e) => e.version === 3 && e.id !== S.histId && e.view === S.sw.view && e.hand === S.sw.hand)
    .map((e) => (e.f || []).find((x) => x.id === id))
    .filter((x) => x && x.s !== 'info')
    .slice(-5);
}

// ---------- sharing ----------

async function share() {
  if (!S.sw) return;
  const text = summarise(S.sw, S.plan), btn = $('shareBtn');
  if (navigator.share) {
    try { await navigator.share({ title: 'My golf swing', text }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied. Paste it in a message';
    setTimeout(() => { btn.textContent = 'Send to my coach'; }, 2400);
  } catch (_) {
    const box = $('copyBox');
    box.hidden = false; box.value = text; box.focus(); box.select();
  }
}

// ---------- playback ----------

const ICON = { play: 'M3 1.5v13l11-6.5z', pause: 'M3 1.5h3.6v13H3zM9.4 1.5H13v13H9.4z' };
const SPEEDS = [[0.25, '¼×'], [0.5, '½×'], [1, '1×']];

function setFrame(f) {
  if (!S.sw) return;
  S.f = clamp(f, S.range[0], S.range[1]);
  S.jumped = false;
  if (S.kind === 'video') { try { $('video').currentTime = timeOfFrame(S.f); } catch (_) { /* not seekable yet */ } }
  S.dirty = true;
}

function play() {
  if (!S.sw) return;
  // after jumping to a position, Play shows the whole swing from the start
  if (S.jumped || S.f >= S.range[1] - 0.5) setFrame(S.range[0]);
  S.playing = true;
  $('playIcon').setAttribute('d', ICON.pause);
  $('play').setAttribute('aria-label', 'Pause');
  if (S.kind === 'video') {
    const v = $('video');
    v.playbackRate = S.rate;
    const p = v.play();
    if (p && p.catch) p.catch(() => pause());
  }
}

function pause() {
  S.playing = false;
  $('playIcon').setAttribute('d', ICON.play);
  $('play').setAttribute('aria-label', 'Play');
  const v = $('video');
  if (v && !v.paused) v.pause();
}

function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, (now - S.lastNow) / 1000);
  S.lastNow = now;
  if (S.mode === 'home' && S.demo && !document.hidden) {
    // the example loops on the home screen, with a short hold at the finish
    const d = S.demo;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still && d.still) return;
    d.still = still;
    const span = d.to - d.from, holdFor = 0.9 * d.P.rate;
    d.t = still ? d.sw.idx.top - d.from : (d.t + dt * 0.5 * d.P.rate) % (span + holdFor);
    const cv = $('demoCanvas'), ctx = cv.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    const text = drawStage(ctx, d.P, d.sw, d.from + Math.min(d.t, span), { w: cv.width / 2, h: cv.height / 2, vp: d.vp, backdrop: true, focus: d.focus });
    if (text !== d.text) { d.text = text; $('demoCap').textContent = text; }
    return;
  }
  if (!S.sw || S.mode !== 'report') return;
  if (S.playing && S.kind === 'video') {
    const v = $('video');
    S.f = clamp(frameOfTime(v.currentTime), S.range[0], S.range[1]);
    if (S.f >= S.range[1] - 0.01 || v.ended) pause();
  } else if (S.playing) {
    S.f += dt * S.rate * S.P.rate;
    if (S.f >= S.range[1]) { S.f = S.range[1]; pause(); }
  }
  if (S.f !== S.lastF || S.dirty) {
    draw(); updateControls();
    S.lastF = S.f; S.dirty = false;
  }
}

// ---------- wiring ----------

function init() {
  loadPrefs();

  for (const id of ['file', 'file2', 'file3']) {
    $(id).addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) run(f);
    });
  }
  const isFile = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  document.addEventListener('dragover', (e) => { if (isFile(e)) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    if (!isFile(e)) return;
    e.preventDefault();
    const f = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(x.name));
    if (f) run(f);
  });

  $('exampleBtn').addEventListener('click', showExample);
  $('demo').addEventListener('click', showExample);
  $('newBtn').addEventListener('click', () => { if (history.state && history.state.report) history.back(); else goHome(); });
  $('brand').addEventListener('click', (e) => { if (S.mode === 'report') { e.preventDefault(); $('newBtn').click(); } });
  window.addEventListener('popstate', () => { if (S.mode === 'report') goHome(); });
  $('workStop').addEventListener('click', () => { if (S.busy) S.busy.abort(); });

  $('adjustBtn').addEventListener('click', () => $('adjust').showModal());
  for (const id of ['viewAuto', 'viewDtl', 'viewFo', 'handAuto', 'handR', 'handL', 'optSlow', 'optHeight']) $(id).addEventListener('change', remeasure);
  $('optUnits').addEventListener('change', () => { fillHeights(); remeasure(); });

  for (const b of $('miss').querySelectorAll('button')) {
    b.addEventListener('click', () => {
      S.miss = S.miss === b.dataset.miss ? null : b.dataset.miss;
      savePrefs();
      if (!S.sw) return;
      S.plan = prioritise(S.sw.findings, S.miss);
      buildReport();
      if (S.plan.first) select(S.plan.first, true);
    });
  }
  $('shareBtn').addEventListener('click', share);

  $('play').addEventListener('click', () => (S.playing ? pause() : play()));
  $('speed').addEventListener('click', () => {
    const i = (SPEEDS.findIndex((s) => s[0] === S.rate) + 1) % SPEEDS.length;
    S.rate = SPEEDS[i][0];
    $('speed').textContent = SPEEDS[i][1];
    if (S.playing && S.kind === 'video') $('video').playbackRate = S.rate;
  });
  $('linesBtn').addEventListener('click', (e) => {
    S.lines = !S.lines;
    e.currentTarget.setAttribute('aria-pressed', String(S.lines));
    S.dirty = true;
  });
  for (const b of $('jumps').children) b.addEventListener('click', () => { pause(); setFrame(frameFor(b.dataset.at)); S.jumped = true; });
  const scrub = $('scrub');
  scrub.addEventListener('pointerdown', () => { S.dragging = true; });
  const release = () => { S.dragging = false; };
  scrub.addEventListener('pointerup', release); scrub.addEventListener('pointercancel', release); scrub.addEventListener('change', release);
  scrub.addEventListener('input', () => {
    pause();
    setFrame(S.range[0] + (Number(scrub.value) / 1000) * (S.range[1] - S.range[0]));
  });
  document.addEventListener('keydown', (e) => {
    if (!S.sw || S.mode !== 'report' || e.metaKey || e.ctrlKey || e.altKey || $('adjust').open) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'select', 'textarea', 'button', 'a', 'label'].includes(tag)) return;
    if (e.key === ' ') { e.preventDefault(); S.playing ? pause() : play(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); pause(); setFrame(Math.round(S.f) - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); pause(); setFrame(Math.round(S.f) + 1); }
  });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    // phone browsers resize the window as their toolbars slide away: only a real change re-lays the video
    if (window.innerWidth === S.lastW && Math.abs(window.innerHeight - S.lastH) < 150) return;
    clearTimeout(resizeTimer); resizeTimer = setTimeout(layoutStage, 120);
  });

  requestAnimationFrame(tick);
  loadExample();
}

init();
