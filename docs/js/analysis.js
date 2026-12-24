// Swing analysis: pure functions from tracked landmarks to swing positions and measurements.
// No DOM here, so the same file runs in the page and in Node tests.
import { diagnose } from './coach.js';

const R2D = 180 / Math.PI;

// MediaPipe pose landmark indices
export const J = {
  nose: 0, lEar: 7, rEar: 8, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16,
  lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnk: 27, rAnk: 28, lHeel: 29, rHeel: 30, lToe: 31, rToe: 32,
};
const SIDE = {
  L: { sh: 11, el: 13, wr: 15, hip: 23, knee: 25, ank: 27, heel: 29, toe: 31 },
  R: { sh: 12, el: 14, wr: 16, hip: 24, knee: 26, ank: 28, heel: 30, toe: 32 },
};

// ---------- small numeric helpers ----------

function smooth(a, sigma) {
  const n = a.length;
  if (sigma < 0.3 || n < 3) return Float64Array.from(a);
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float64Array(2 * r + 1);
  let s = 0;
  for (let j = -r; j <= r; j++) { k[j + r] = Math.exp(-0.5 * j * j / (sigma * sigma)); s += k[j + r]; }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = -r; j <= r; j++) {
      let q = i + j;
      if (q < 0) q = -q;
      if (q >= n) q = 2 * (n - 1) - q;
      if (q < 0) q = 0; else if (q >= n) q = n - 1;
      acc += a[q] * k[j + r];
    }
    out[i] = acc / s;
  }
  return out;
}

function mean(a, i0, i1) {
  let s = 0, c = 0;
  for (let i = i0; i <= i1; i++) { s += a[i]; c++; }
  return c ? s / c : NaN;
}

function median(list) {
  const a = Array.from(list).filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : 0.5 * (a[m - 1] + a[m]);
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function angleAt(ax, ay, bx, by, cx, cy) {
  const ux = ax - bx, uy = ay - by, vx = cx - bx, vy = cy - by;
  const d = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (!d) return NaN;
  return Math.acos(clamp((ux * vx + uy * vy) / d, -1, 1)) * R2D;
}

function angleAt3(a, b, c) {
  const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
  const d = Math.hypot(...u) * Math.hypot(...v);
  if (!d) return NaN;
  return Math.acos(clamp((u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / d, -1, 1)) * R2D;
}

// ---------- 1. tidy the raw track ----------

// raw: { frames: [{t, lm, wl}], width, height }. lm/wl are 33×[x,y,z,vis].
export function prepare(raw, slow = 1) {
  const { frames, width: W, height: H } = raw;
  const n = frames.length;
  const t = new Float64Array(n);
  const ok = new Uint8Array(n);
  let tracked = 0;
  for (let i = 0; i < n; i++) {
    const { lm } = frames[i];
    t[i] = frames[i].t;
    if (lm?.length === 132 && lm.every(Number.isFinite)) { ok[i] = 1; tracked++; }
  }
  const span = n > 1 ? t[n - 1] - t[0] : 0;
  const rate = span > 0 ? (n - 1) / span : 30;

  // nearest tracked neighbours, for filling gaps
  const prev = new Int32Array(n).fill(-1), next = new Int32Array(n).fill(-1);
  for (let i = 0, p = -1; i < n; i++) { if (ok[i]) p = i; prev[i] = p; }
  for (let i = n - 1, q = -1; i >= 0; i--) { if (ok[i]) q = i; next[i] = q; }

  const col = (src, k, c, scale) => {
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const p = prev[i], q = next[i];
      if (ok[i]) a[i] = frames[i][src][k * 4 + c] * scale;
      else if (p >= 0 && q >= 0) {
        const w = (t[i] - t[p]) / (t[q] - t[p]);
        a[i] = (frames[p][src][k * 4 + c] * (1 - w) + frames[q][src][k * 4 + c] * w) * scale;
      } else if (p >= 0) a[i] = frames[p][src][k * 4 + c] * scale;
      else if (q >= 0) a[i] = frames[q][src][k * 4 + c] * scale;
    }
    return a;
  };

  // Filter in swing time. P.t and P.rate stay in media time for frame selection.
  const sBody = 0.04 * rate * slow, sFast = 0.017 * rate * slow;
  const P = { n, t, rate, slow, W, H, ok, trackedFrac: n ? tracked / n : 0, x: [], y: [], fx: [], fy: [], vis: [], wx: [], wy: [], wz: [] };
  if (!tracked) return P;
  const hasWorld = frames.every((f, i) => !ok[i] || (f.wl?.length === 132 && f.wl.every(Number.isFinite)));
  for (let k = 0; k < 33; k++) {
    const rx = col('lm', k, 0, W), ry = col('lm', k, 1, H);
    P.x.push(smooth(rx, sBody)); P.y.push(smooth(ry, sBody));
    P.fx.push(smooth(rx, sFast)); P.fy.push(smooth(ry, sFast));
    P.vis.push(col('lm', k, 3, 1));
    if (hasWorld) {
      P.wx.push(smooth(col('wl', k, 0, 1), sBody));
      P.wy.push(smooth(col('wl', k, 1, 1), sBody));
      P.wz.push(smooth(col('wl', k, 2, 1), sBody));
    }
  }
  P.hasWorld = hasWorld;
  return P;
}

// ---------- 2. hand motion relative to the body ----------

export function _series(P) { return series(P); }
function series(P) {
  const { n, t } = P;
  const mid = (X, a, b) => { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = 0.5 * (X[a][i] + X[b][i]); return o; };
  const hipX = mid(P.x, 23, 24), hipY = mid(P.y, 23, 24);
  const shX = mid(P.x, 11, 12), shY = mid(P.y, 11, 12);
  const headX = mid(P.x, 7, 8), headY = mid(P.y, 7, 8);
  const torso = new Float64Array(n);
  for (let i = 0; i < n; i++) torso[i] = Math.hypot(shX[i] - hipX[i], shY[i] - hipY[i]);
  const T = median(torso) || 1;

  // hands: the two wrists travel together on the grip; if the tracker splits them, trust the clearer one
  const hx = new Float64Array(n), hy = new Float64Array(n), sep = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const lx = P.fx[15][i], ly = P.fy[15][i], rx = P.fx[16][i], ry = P.fy[16][i];
    const apart = Math.hypot(lx - rx, ly - ry) / T;
    sep[i] = apart;
    const vl = P.vis[15][i], vr = P.vis[16][i];
    if (apart > 0.45 && Math.abs(vl - vr) > 0.3) { hx[i] = vl > vr ? lx : rx; hy[i] = vl > vr ? ly : ry; }
    else { hx[i] = 0.5 * (lx + rx); hy[i] = 0.5 * (ly + ry); }
  }
  // relative to the hips, in torso lengths: survives a drifting camera
  const rx = new Float64Array(n), ry = new Float64Array(n), u = new Float64Array(n), speed = new Float64Array(n);
  for (let i = 0; i < n; i++) { rx[i] = (hx[i] - hipX[i]) / T; ry[i] = (hy[i] - hipY[i]) / T; u[i] = -ry[i]; }
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - P.slow), b = Math.min(n - 1, i + P.slow);
    const dt = t[b] - t[a];
    speed[i] = dt > 0 ? Math.hypot(rx[b] - rx[a], ry[b] - ry[a]) / dt : 0;
  }
  return { hipX, hipY, shX, shY, headX, headY, hx, hy, rx, ry, u, speed, sep, T };
}

// ---------- 3. find swings: hands high, a fast pass through the bottom, hands high again ----------

const HI = 0.7, LO = 0.4;
const TOP_MIN = 0.92;   // a backswing takes the hands to about shoulder height; talking with your hands does not
const APART_MAX = 0.55; // both hands stay on the grip, so the wrists travel together

function findSwings(P, S) {
  const { n } = P, { u, speed, sep } = S;
  const runs = [];
  for (let i = 0; i < n;) {
    if (u[i] > HI) {
      let j = i, pk = i;
      while (j < n && u[j] > HI) { if (u[j] > u[pk]) pk = j; j++; }
      runs.push({ a: i, b: j - 1, pk });
      i = j;
    } else i++;
  }
  const out = [];
  for (let r = 0; r < runs.length; r++) {
    const A = runs[r], B = runs[r + 1];
    const stop = B ? B.a : n - 1;
    let lo = A.b;
    for (let k = A.b; k <= stop; k++) if (u[k] < u[lo]) lo = k;
    if (u[lo] > LO) continue;
    if (u[A.pk] < TOP_MIN) continue;
    const grip = [];
    for (let k = A.pk; k <= lo; k++) grip.push(sep[k]);
    if (median(grip) > APART_MAX) continue;
    const last = B ? B.pk : n - 1;
    let vmax = 0;
    for (let k = A.pk; k <= last; k++) vmax = Math.max(vmax, speed[k]);
    // a hit keeps moving all the way through the bottom; lowering the club to address does not
    const low = [];
    for (let k = A.b; k <= stop; k++) if (u[k] < LO) low.push(speed[k]);
    if (median(low) < 0.2 * vmax) continue;
    out.push({ A, B: B || null, lo, vmax });
  }
  return out;
}

// ---------- 4. pin down takeaway, top, impact, finish ----------

function refine(P, S, sw, lowBound, highBound) {
  const { t, rate } = P, { u, speed, rx, ry } = S;
  const { A, B, lo } = sw;

  // top: the hands' turnaround, i.e. the slowest moment while they are near their highest
  let top = A.pk;
  for (let i = A.a; i <= A.b; i++) if (u[i] >= u[A.pk] - 0.18 && speed[i] < speed[top]) top = i;

  // slow-motion clips stretch everything; k is roughly "how many times slower than real time"
  const roughDown = Math.max(t[lo] - t[top], 1 / rate);
  const k = Math.max(P.slow, roughDown / 0.4);

  // takeaway: walk back from the top to the last moment the hands were low and still
  let from = lowBound;
  for (let i = top; i >= lowBound; i--) if (t[top] - t[i] > 3.0 * k) { from = i; break; }
  let vBack = 0;
  for (let i = from; i <= top; i++) vBack = Math.max(vBack, speed[i]);
  const thr = Math.max(0.1 * vBack, 0.12 / k);
  // A stall straight after fast movement is not the address: it is the tracker losing a
  // hidden wrist part-way back. A pause after a slow waggle or forward press still counts.
  const look = Math.max(2, Math.round(0.25 * rate * Math.min(k, 8)));
  let takeaway = -1;
  for (let i = top; i >= from; i--) {
    if (!(speed[i] < thr && u[i] < 0.55)) continue;
    let before = 0;
    for (let j = i - 1; j >= i - look && j >= lowBound; j--) before = Math.max(before, speed[j]);
    if (before < 0.4 * vBack) { takeaway = i; break; }
  }
  const addressSeen = takeaway >= 0;
  if (!addressSeen) takeaway = from;

  // the still stretch just before takeaway is the address reference
  let a1 = Math.max(lowBound, takeaway - Math.round(0.03 * rate * P.slow));
  let a0 = a1;
  const span = Math.round(0.4 * rate * P.slow);
  while (a0 > lowBound && a1 - a0 < span && speed[a0 - 1] < 2.5 * thr) a0--;
  const addrX = mean(rx, a0, a1), addrY = mean(ry, a0, a1);

  // impact: after the top, the moment the hands pass closest to where they started
  const end = B ? B.a : highBound;
  let impact = lo, exact = t[lo];
  if (addressSeen) {
    let best = Infinity;
    const d2 = (i) => (rx[i] - addrX) ** 2 + (ry[i] - addrY) ** 2;
    for (let i = top + 1; i <= end; i++) { const d = d2(i); if (d < best) { best = d; impact = i; } }
    exact = t[impact];
    if (impact > top + 1 && impact < end) {
      const y0 = d2(impact - 1), y1 = d2(impact), y2 = d2(impact + 1);
      const den = y0 - 2 * y1 + y2;
      if (den > 1e-12) {
        const off = clamp(0.5 * (y0 - y2) / den, -0.5, 0.5);
        exact = t[impact] + off * (off >= 0 ? t[impact + 1] - t[impact] : t[impact] - t[impact - 1]);
      }
    }
  }

  // finish: hands have gone back up and slowed right down
  let vDown = 0;
  for (let i = top; i <= Math.min(highBound, impact + Math.round(0.2 * rate * k)); i++) vDown = Math.max(vDown, speed[i]);
  let finish = null;
  for (let i = impact + Math.max(1, Math.round(0.2 * rate * P.slow)); i < highBound; i++) {
    if (speed[i] < 0.12 * vDown && u[i] > 0.5) { finish = i; break; }
  }
  return { a0, a1, takeaway, top, impact, exact, finish, through: B?.a, addressSeen, k };
}

// Interpolation helps locate a candidate, but cannot establish an event.
// Use the original observation (including visibility), never its smoothed substitute.
function visible(lm, k) {
  const i = k * 4;
  return lm && lm[i + 3] > 0.5 && lm[i] >= 0 && lm[i] <= 1 && lm[i + 1] >= 0 && lm[i + 1] <= 1;
}

function incomplete(raw, P, S, sw, ph) {
  const { a0, a1, takeaway, top, impact } = ph;
  if (!ph.addressSeen || a0 === a1 || takeaway >= top) return 'late';
  if (!sw.B || impact <= top || impact >= sw.B.a || S.u[impact] > LO) return 'incomplete';
  for (let i = a0; i <= ph.through; i++) if (!P.ok[i]) return 'gap';
  // The hands blur as they pass the bottom, so one unseen frame there is normal.
  // Ask instead that the follow-through shows a hand at some point.
  let handsAfter = false;
  for (let i = impact + 1; i <= sw.B.pk && !handsAfter; i++) {
    handsAfter = visible(raw.frames[i].lm, 15) || visible(raw.frames[i].lm, 16);
  }
  if (!handsAfter) return 'gap';
  for (const i of [a0, a1, takeaway, top, impact, ph.through]) {
    const seen = (k) => visible(raw.frames[i].lm, k);
    if (!seen(23) || !seen(24) || !(i === ph.through || seen(15) || seen(16)) ||
        !(seen(11) || seen(12)) || !(seen(27) || seen(28))) return 'gap';
  }
  return null;
}

// ---------- 5. measure ----------

const TEXT = {
  views: { dtl: 'Down the line', fo: 'Face on' },
  hands: { R: 'Right-handed', L: 'Left-handed' },
};

function measure(raw, P, S, ph, lowBound, highBound, opts) {
  const { t, rate } = P;
  const { a0, a1, takeaway, top, impact, finish } = ph;
  const at = (arr) => mean(arr, a0, a1); // address value
  const px = (k) => at(P.x[k]), py = (k) => at(P.y[k]);
  const notes = [];
  const seenAt = (i, ...keys) => keys.every(k => visible(raw.frames[i].lm, k));
  const setupSeen = (...keys) => seenAt(a0, ...keys) && seenAt(a1, ...keys);

  // --- how big is the golfer in the picture ---
  const seg2 = (a, b, i) => Math.hypot(P.x[a][i] - P.x[b][i], P.y[a][i] - P.y[b][i]);
  let bodyPx;
  if (P.hasWorld) {
    const len3 = (a, b, i) => Math.hypot(P.wx[a][i] - P.wx[b][i], P.wy[a][i] - P.wy[b][i], P.wz[a][i] - P.wz[b][i]);
    const lenXY = (a, b, i) => Math.hypot(P.wx[a][i] - P.wx[b][i], P.wy[a][i] - P.wy[b][i]);
    const tall = [], scale = [];
    const pairs = [[11, 12], [23, 24], [11, 23], [12, 24], [23, 25], [24, 26], [25, 27], [26, 28]];
    for (let i = a0; i <= Math.min(highBound, impact); i++) {
      if (!P.ok[i]) continue;
      const shank = 0.5 * (len3(25, 27, i) + len3(26, 28, i));
      const thigh = 0.5 * (len3(23, 25, i) + len3(24, 26, i));
      const mx = 0.5 * (P.wx[11][i] + P.wx[12][i]) - 0.5 * (P.wx[23][i] + P.wx[24][i]);
      const my = 0.5 * (P.wy[11][i] + P.wy[12][i]) - 0.5 * (P.wy[23][i] + P.wy[24][i]);
      const mz = 0.5 * (P.wz[11][i] + P.wz[12][i]) - 0.5 * (P.wz[23][i] + P.wz[24][i]);
      // ankle-to-shoulder is about 78% of standing height
      tall.push((shank + thigh + Math.hypot(mx, my, mz)) / 0.779);
      if (i <= a1) {
        let p = 0, w = 0;
        for (const [a, b] of pairs) { p += seg2(a, b, i); w += lenXY(a, b, i); }
        if (w > 0) scale.push(p / w);
      }
    }
    bodyPx = median(tall) * median(scale);
  }
  if (!Number.isFinite(bodyPx) || bodyPx <= 0) {
    // fall back on the picture alone
    const leg = 0.5 * (seg2(23, 25, a1) + seg2(25, 27, a1) + seg2(24, 26, a1) + seg2(26, 28, a1));
    bodyPx = (leg + S.T) / 0.779;
  }
  const pct = (dPx) => (dPx / bodyPx) * 100;

  // --- camera angle and handedness ---
  const wAt = (W, k) => at(W[k]);
  let yaw = NaN;
  if (P.hasWorld) {
    const ys = Math.atan2(Math.abs(wAt(P.wz, 12) - wAt(P.wz, 11)), Math.abs(wAt(P.wx, 12) - wAt(P.wx, 11))) * R2D;
    const yh = Math.atan2(Math.abs(wAt(P.wz, 24) - wAt(P.wz, 23)), Math.abs(wAt(P.wx, 24) - wAt(P.wx, 23))) * R2D;
    yaw = 0.5 * (ys + yh);
  }
  const torso2 = Math.hypot(at(S.shX) - at(S.hipX), at(S.shY) - at(S.hipY)) || 1;
  const widthRatio = (Math.abs(px(12) - px(11)) + Math.abs(px(24) - px(23))) / (2 * torso2);
  const widthView = widthRatio < 0.42 ? 'dtl' : 'fo';
  const viewAuto = yaw > 52 ? 'dtl' : yaw < 38 ? 'fo' : widthView;
  const view = opts.view === 'dtl' || opts.view === 'fo' ? opts.view : viewAuto;
  const square = view === 'dtl' ? 90 - yaw : yaw;
  const unclearView = !Number.isFinite(yaw) || view !== widthView || view !== viewAuto;
  if (unclearView) notes.push(viewAuto !== view && viewAuto === widthView
    ? 'The selected view conflicts with the picture. Check the camera angle under Change.'
    : 'I could not confirm the camera angle. Film again from straight on or directly behind.');
  else if (square > 28) notes.push(view === 'dtl'
    ? 'The camera looks off line. Film from behind, in line with your hands and looking toward the target.'
    : 'The camera looks off line. Film from directly in front, square to your chest.');

  // Image direction and the golfer's own left/right can disagree on mirrored videos.
  // Check the outward pass too, before the hands wrap back around in the finish.
  const faceOn = view === 'fo';
  const backDir = Math.sign(S.rx[top] - at(S.rx));
  const through = Math.sign(S.rx[ph.through] - at(S.rx));
  const toes = (setupSeen(31, 29) ? px(31) - px(29) : 0) +
    (setupSeen(32, 30) ? px(32) - px(30) : 0);
  const nose = setupSeen(0, 7, 8) ? 2 * px(0) - px(7) - px(8) : 0;
  const dir = faceOn ? -backDir : Math.sign(toes + nose);
  const unclearDirection = !dir || (faceOn
    ? !setupSeen(11, 12) || px(12) === px(11) || through !== dir || Math.sign(px(12) - px(11)) !== Math.sign(px(24) - px(23))
    : toes * nose < 0);
  if (unclearDirection) notes.push('The body and hand positions do not give a clear direction. Film one full swing with both feet and hands in view.');
  const handAuto = (faceOn ? backDir * (px(12) - px(11)) : dir) > 0 ? 'R' : 'L';
  const hand = opts.hand === 'R' || opts.hand === 'L' ? opts.hand : handAuto;
  if (hand !== handAuto) notes.push('The picture looks reversed for your selected hand. Check for a mirrored video or a saved hand under Change.');
  const lead = SIDE[handAuto === 'R' ? 'L' : 'R'], trail = SIDE[handAuto === 'R' ? 'R' : 'L'];

  // --- is the camera itself moving? the feet should not, so motion both feet share is the camera ---
  const footPt = (s, i) => [(P.x[s.ank][i] + P.x[s.heel][i] + P.x[s.toe][i]) / 3, (P.y[s.ank][i] + P.y[s.heel][i] + P.y[s.toe][i]) / 3];
  const foot0 = (s) => {
    let x = 0, y = 0;
    for (let i = a0; i <= a1; i++) { const p = footPt(s, i); x += p[0]; y += p[1]; }
    return [x / (a1 - a0 + 1), y / (a1 - a0 + 1)];
  };
  const l0 = foot0(lead), t0 = foot0(trail);
  const shared = (a, b) => (a * b > 0 ? (Math.abs(a) < Math.abs(b) ? a : b) : 0);
  const camAt = (i) => {
    const l = footPt(lead, i), r = footPt(trail, i);
    return [shared(l[0] - l0[0], r[0] - t0[0]), shared(l[1] - l0[1], r[1] - t0[1])];
  };
  let drift = 0;
  for (let i = a0; i <= impact; i++) { const c = camAt(i); drift = Math.max(drift, pct(Math.hypot(c[0], c[1]))); }
  // Foot landmarks wander a little on their own, so only a large shared move counts as the camera.
  const shaky = drift > 4.5;
  const wild = drift > 12; // a pan or a cut to another camera: positions mean nothing
  if (wild) notes.push('The picture shifts too far to compare positions. Film one continuous swing with the phone propped up and still.');
  else if (shaky) notes.push('Both feet move in the picture. Prop the phone up and film again before changing your swing.');

  // Reference lines stay at setup. Foot motion is a warning, never a correction.
  const n = P.n;
  const hip0x = at(S.hipX), hip0y = at(S.hipY), head0x = at(S.headX), head0y = at(S.headY);
  const pelvis = new Float64Array(n), headUp = new Float64Array(n), headSide = new Float64Array(n);
  const spine = new Float64Array(n), kneeLead = new Float64Array(n), kneeTrail = new Float64Array(n), armLead = new Float64Array(n);
  const k3 = (s, i) => angleAt3(
    [P.wx[s.hip][i], P.wy[s.hip][i], P.wz[s.hip][i]],
    [P.wx[s.knee][i], P.wy[s.knee][i], P.wz[s.knee][i]],
    [P.wx[s.ank][i], P.wy[s.ank][i], P.wz[s.ank][i]]);
  const k2 = (s, i) => angleAt(P.x[s.hip][i], P.y[s.hip][i], P.x[s.knee][i], P.y[s.knee][i], P.x[s.ank][i], P.y[s.ank][i]);
  const e3 = (s, i) => angleAt3(
    [P.wx[s.sh][i], P.wy[s.sh][i], P.wz[s.sh][i]],
    [P.wx[s.el][i], P.wy[s.el][i], P.wz[s.el][i]],
    [P.wx[s.wr][i], P.wy[s.wr][i], P.wz[s.wr][i]]);
  const e2 = (s, i) => angleAt(P.x[s.sh][i], P.y[s.sh][i], P.x[s.el][i], P.y[s.el][i], P.x[s.wr][i], P.y[s.wr][i]);
  const knee = view === 'dtl' || !P.hasWorld ? k2 : k3; // side-on the bend is in the picture; face-on it points at the lens
  for (let i = 0; i < n; i++) {
    pelvis[i] = pct((S.hipX[i] - hip0x) * dir);
    headUp[i] = pct(-(S.headY[i] - head0y));
    headSide[i] = pct((S.headX[i] - head0x) * dir);
    const dx = S.shX[i] - S.hipX[i], dy = S.shY[i] - S.hipY[i];
    // DTL: forward bend toward the ball. Face on: lean away from the target.
    spine[i] = Math.atan2(dx * (view === 'dtl' ? dir : -dir), -dy) * R2D;
    kneeLead[i] = knee(lead, i);
    kneeTrail[i] = knee(trail, i);
    armLead[i] = P.hasWorld ? Math.max(e2(lead, i), e3(lead, i)) : e2(lead, i);
  }

  // --- tempo ---
  const slow = P.slow;
  const back = (t[top] - t[takeaway]) / slow;
  const down = (ph.exact - t[top]) / slow;
  const ratio = down > 0 ? back / down : NaN;
  const frameSec = 1 / rate / slow;

  // --- distances in words: inches or centimetres, from the golfer's height (5 ft 9 in if not given) ---
  const hCm = opts.heightCm > 0 ? opts.heightCm : 175;
  const metric = opts.units === 'cm';
  const inches = p => p * hCm / 254;
  const units = {
    assumed: !(opts.heightCm > 0),
    inches,
    roundedInches: p => Math.round(inches(p) * 2) / 2,
    mark: n => metric ? `${(n * 2.54).toFixed(1)} cm` : `${n} in`,
    tiny: (p) => (metric ? Math.abs(p) * hCm / 100 < 1 : Math.abs(p) * hCm / 254 < 0.4),
    dist: (p) => {
      const cm = Math.abs(p) * hCm / 100;
      return metric ? `${Math.max(1, Math.round(cm))} cm` : `${Math.max(0.5, Math.round(cm / 2.54 * 2) / 2)} in`;
    },
  };
  // A saved preference alone cannot identify the anatomical side on a mirrored clip.
  const say = hand !== handAuto ? { lead: 'front', trail: 'back', Lead: 'Front', Trail: 'Back' }
    : hand === 'R'
    ? { lead: 'left', trail: 'right', Lead: 'Left', Trail: 'Right' }
    : { lead: 'right', trail: 'left', Lead: 'Right', Trail: 'Left' };

  const key = (i) => ({
    i, t: t[i], pelvis: pelvis[i], headUp: headUp[i], headSide: headSide[i], spine: spine[i],
    kneeLead: kneeLead[i], kneeTrail: kneeTrail[i], armLead: armLead[i],
  });
  const kA = key(Math.round(0.5 * (a0 + a1))), kT = key(top), kI = key(impact);
  // setup values are the average over the still stretch, not one frame
  kA.spine = at(spine); kA.kneeLead = at(kneeLead); kA.kneeTrail = at(kneeTrail); kA.armLead = at(armLead);
  kA.pelvis = 0; kA.headUp = 0; kA.headSide = 0;

  // Use the observed slowdown, never the most flattering hip position since impact.
  const finishSeen = finish !== null && !!P.ok[finish] && seenAt(finish, 23, 24);
  const end = finishSeen ? finish : highBound;
  const fin = view === 'fo' && finishSeen && seenAt(end, lead.ank)
    ? { hips: pct((S.hipX[end] - P.x[lead.ank][end]) * dir) } : null;

  const leadLegSeen = Math.min(at(P.vis[lead.knee]), at(P.vis[lead.ank])) > 0.7;
  const awayFromAnkle = k => ((P.x[k][top] - P.x[trail.ank][top]) - (px(k) - px(trail.ank))) * dir < 0;
  const trailMoved = setupSeen(trail.knee, trail.ank) && seenAt(top, trail.knee, trail.ank) &&
    awayFromAnkle(trail.hip) && awayFromAnkle(trail.knee);
  const m = {
    view, graded: !wild && !unclearView && !unclearDirection,
    ungraded: wild ? 'moving' : unclearView || unclearDirection ? 'unclear' : null,
    shaky, drift, offSquare: square,
    tempo: {
      back, down, ratio,
      // a real downswing takes about a quarter of a second, and is always quicker than the backswing
      unreal: down > 0.45 ? 'slow' : down < 0.12 ? 'fast' : ratio <= 1 ? 'uneven' : null,
    },
    head: { seen: setupSeen(7, 8) && seenAt(impact, 7, 8), upTop: kT.headUp, upImpact: kI.headUp, sideTop: kT.headSide, sideImpact: kI.headSide },
    hips: { trailMoved, top: kT.pelvis, impact: kI.pelvis },
    spine: {
      address: setupSeen(11, 12) ? kA.spine : NaN,
      top: seenAt(top, 11, 12) ? kT.spine : NaN,
    },
    knee: {
      trail0: setupSeen(trail.knee, trail.ank) ? kA.kneeTrail : NaN,
      lead0: kA.kneeLead, leadSeen: leadLegSeen,
      trailTop: seenAt(top, trail.knee, trail.ank) ? kT.kneeTrail : NaN,
    },
    stance: setupSeen(27, 28, 11, 12) ? Math.abs(px(27) - px(28)) / Math.abs(px(11) - px(12)) : NaN,
    finish: fin,
  };

  return {
    view, viewAuto, hand, handAuto, dir, lead: handAuto === 'R' ? 'L' : 'R',
    yaw, widthRatio, bodyPx, shaky, drift, notes,
    idx: { start: lowBound, a0, a1, takeaway, top, impact, finish: end, hold: end, end: highBound },
    time: { takeaway: t[takeaway], top: t[top], impact: ph.exact, finish: finishSeen ? t[end] : null },
    addressSeen: ph.addressSeen, leadLegSeen,
    tempo: { back, down, ratio, frameSec },
    series: { pelvis, headUp, headSide, spine, kneeLead, kneeTrail, armLead, u: S.u },
    hands: { x: S.hx, y: S.hy },
    ref: { hipX: hip0x, hipY: hip0y, headX: head0x, headY: head0y },
    key: { address: kA, top: kT, impact: kI },
    m, units, say,
    findings: diagnose(m, units, say),
    labels: {
      view: unclearView ? 'View unclear' : TEXT.views[view],
      hand: unclearDirection || unclearView ? 'Hand unclear' : TEXT.hands[hand],
    },
  };
}

// ---------- public API ----------

function bounds(P, swings, j) {
  // each swing owns the stretch from the previous swing's finish to the next swing's start
  const prev = swings[j - 1], next = swings[j + 1];
  const lo = prev ? (prev.B ? prev.B.pk : prev.lo) : 0;
  const hi = next ? Math.max(swings[j].B ? swings[j].B.pk : swings[j].lo, next.A.a - 1) : P.n - 1;
  return [lo, hi];
}

// Rough pass over a whole video: where are the swings? Returns media-time windows.
export function locate(raw) {
  const P = prepare(raw);
  if (P.trackedFrac < 0.2) return { tracked: P.trackedFrac, swings: [] };
  const S = series(P);
  const sws = findSwings(P, S);
  const out = [];
  sws.forEach((sw, j) => {
    if (!sw.B) return; // a last lowering of the arms is not a full swing
    const [lo, hi] = bounds(P, sws, j);
    const ph = refine(P, S, sw, lo, hi);
    const k = ph.k >= 2.5 ? ph.k : 1; // a coarse pass cannot tell 1× from 2×; only stretch for clear slow motion
    const from = Math.max(P.t[lo], P.t[ph.takeaway] - 1.0 * k);
    const to = Math.min(P.t[hi], Math.max(ph.exact + 1.3 * k, P.t[ph.finish ?? sw.B.pk] + 0.3 * k));
    out.push({ from, to, top: P.t[ph.top], impact: ph.exact, addressSeen: ph.addressSeen, k });
  });
  return { tracked: P.trackedFrac, swings: out };
}

// Full pass over a clip (or one window of a longer video).
// opts: { view, hand, heightCm, units, slowFactor, near }
export function analyze(raw, opts = {}) {
  if (!(raw.width > 0 && raw.height > 0) || raw.frames.some(({ t }, i, frames) =>
    !Number.isFinite(t) || (i && t <= frames[i - 1].t))) return { ok: false, reason: 'format', tracked: 0 };
  const P = prepare(raw, [2, 4, 8].includes(opts.slowFactor) ? opts.slowFactor : 1);
  if (P.n < 8 || P.trackedFrac < 0.5) return { ok: false, reason: 'lost', tracked: P.trackedFrac, P };
  const S = series(P);
  const sws = findSwings(P, S);
  if (!sws.length) return { ok: false, reason: 'noswing', tracked: P.trackedFrac, P };
  let pick = sws.map((_, j) => j);
  if (Number.isFinite(opts.near)) {
    pick.sort((a, b) => Math.abs(P.t[sws[a].lo] - opts.near) - Math.abs(P.t[sws[b].lo] - opts.near));
    pick = [pick[0]];
  }
  const swings = [];
  let reason;
  for (const j of pick) {
    const [lo, hi] = bounds(P, sws, j);
    const ph = refine(P, S, sws[j], lo, hi);
    const problem = incomplete(raw, P, S, sws[j], ph);
    if (problem) { reason ??= problem; continue; }
    swings.push(measure(raw, P, S, ph, lo, hi, opts));
  }
  if (!swings.length) return { ok: false, reason, tracked: P.trackedFrac, P };
  return { ok: true, P, swings, tracked: P.trackedFrac };
}
