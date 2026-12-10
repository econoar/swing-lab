// Swing analysis: pure functions from tracked landmarks to phases, numbers and checks.
// No DOM here, so the same file runs in the page and in Node tests.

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
const round1 = (v) => Math.round(v * 10) / 10;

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
export function prepare(raw) {
  const { frames, width: W, height: H } = raw;
  const n = frames.length;
  const t = new Float64Array(n);
  const ok = new Uint8Array(n);
  let tracked = 0;
  for (let i = 0; i < n; i++) { t[i] = frames[i].t; if (frames[i].lm) { ok[i] = 1; tracked++; } }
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

  const sBody = 0.04 * rate, sFast = 0.017 * rate;
  const P = { n, t, rate, W, H, ok, trackedFrac: n ? tracked / n : 0, x: [], y: [], fx: [], fy: [], vis: [], wx: [], wy: [], wz: [] };
  if (!tracked) return P;
  const hasWorld = frames.some((f) => f.wl);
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
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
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
  const k = Math.max(1, roughDown / 0.4);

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
  let a1 = Math.max(lowBound, takeaway - Math.round(0.03 * rate));
  let a0 = a1;
  const span = Math.round(0.4 * rate);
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
  let finish = highBound;
  for (let i = impact + Math.max(1, Math.round(0.2 * rate)); i <= highBound; i++) {
    if (speed[i] < 0.12 * vDown && u[i] > 0.5) { finish = i; break; }
  }
  return { a0, a1, takeaway, top, impact, exact, finish, addressSeen, k, vDown };
}

// ---------- 5. measure ----------

const TEXT = {
  views: { dtl: 'Down the line', fo: 'Face on' },
  hands: { R: 'Right-handed', L: 'Left-handed' },
};

function grade(v, good, watch) {
  if (v >= good[0] && v <= good[1]) return 'good';
  if (v >= watch[0] && v <= watch[1]) return 'watch';
  return 'work';
}

function measure(P, S, ph, lowBound, highBound, opts) {
  const { t, rate } = P;
  const { a0, a1, takeaway, top, impact, finish } = ph;
  const at = (arr) => mean(arr, a0, a1); // address value
  const px = (k) => at(P.x[k]), py = (k) => at(P.y[k]);
  const notes = [];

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
  let viewAuto;
  if (Number.isFinite(yaw)) viewAuto = yaw > 52 ? 'dtl' : yaw < 38 ? 'fo' : (widthRatio < 0.42 ? 'dtl' : 'fo');
  else viewAuto = widthRatio < 0.42 ? 'dtl' : 'fo';
  const view = opts.view === 'dtl' || opts.view === 'fo' ? opts.view : viewAuto;
  const square = view === 'dtl' ? (Number.isFinite(yaw) ? 90 - yaw : 0) : (Number.isFinite(yaw) ? yaw : 0);
  if (square > 28) notes.push(`The camera looks about ${Math.round(square)}° off a square ${view === 'dtl' ? 'down-the-line' : 'face-on'} view, so sideways distances read short. Film square to the target line for tighter numbers.`);

  let handAuto;
  if (view === 'fo') {
    const toRight = Math.sign(px(12) - px(11)) || 1; // which way the golfer's right is on screen
    handAuto = (S.hx[top] - at(S.hx)) * toRight > 0 ? 'R' : 'L';
  } else {
    const facing = Math.sign((0.5 * (px(31) + px(32)) - 0.5 * (px(29) + px(30))) + (px(0) - 0.5 * (px(7) + px(8)))) || 1;
    handAuto = facing > 0 ? 'R' : 'L';
  }
  const hand = opts.hand === 'R' || opts.hand === 'L' ? opts.hand : handAuto;
  const lead = SIDE[hand === 'R' ? 'L' : 'R'], trail = SIDE[hand === 'R' ? 'R' : 'L'];

  // +1 when the thing we measure toward (ball in DTL, target face-on) is to the right of the picture
  let dir;
  if (view === 'dtl') {
    dir = Math.sign((0.5 * (px(31) + px(32)) - 0.5 * (px(29) + px(30))) + (px(0) - 0.5 * (px(7) + px(8)))) || 1;
  } else {
    const dh = px(lead.hip) - px(trail.hip), ds = px(lead.sh) - px(trail.sh);
    dir = Math.sign(Math.abs(dh) > 0.02 * bodyPx ? dh : ds) || 1;
  }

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
  for (let i = a1; i <= top; i++) { const c = camAt(i); drift = Math.max(drift, pct(Math.hypot(c[0], c[1]))); }
  // Foot landmarks wander a little on their own, so only a large shared move counts as the camera.
  const shaky = drift > 4.5;
  if (shaky) notes.push('The picture seems to move during the swing, which throws off the head and hip distances. Prop the phone up or use a tripod for numbers you can trust.');
  const camX = new Float64Array(P.n), camY = new Float64Array(P.n);

  // --- time series for the charts (all relative to address) ---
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
    pelvis[i] = pct((S.hipX[i] - camX[i] - hip0x) * dir);
    headUp[i] = pct(-(S.headY[i] - camY[i] - head0y));
    headSide[i] = pct((S.headX[i] - camX[i] - head0x) * dir);
    const dx = S.shX[i] - S.hipX[i], dy = S.shY[i] - S.hipY[i];
    // DTL: forward bend toward the ball. Face on: lean away from the target.
    spine[i] = Math.atan2(dx * (view === 'dtl' ? dir : -dir), -dy) * R2D;
    kneeLead[i] = knee(lead, i);
    kneeTrail[i] = knee(trail, i);
    armLead[i] = P.hasWorld ? Math.max(e2(lead, i), e3(lead, i)) : e2(lead, i);
  }

  // --- turn, from the tracker's 3D guess ---
  let turn = null;
  if (P.hasWorld) {
    const yawOf = (a, b, i) => Math.atan2(P.wz[b][i] - P.wz[a][i], P.wx[b][i] - P.wx[a][i]) * R2D;
    const diff = (a, b) => { let d = b - a; while (d > 180) d -= 360; while (d < -180) d += 360; return Math.abs(d); };
    const sh0 = yawOf(11, 12, Math.round(0.5 * (a0 + a1))), hp0 = yawOf(23, 24, Math.round(0.5 * (a0 + a1)));
    turn = { shoulders: diff(sh0, yawOf(11, 12, top)), hips: diff(hp0, yawOf(23, 24, top)) };
  }
  if (view === 'fo') {
    // Face on, depth is the tracker's weakest axis; how much the shoulders and hips narrow says more.
    const narrow = (a, b) => Math.acos(clamp(Math.abs(P.x[a][top] - P.x[b][top]) / (Math.abs(px(a) - px(b)) || 1), 0, 1)) * R2D;
    turn = { shoulders: narrow(11, 12), hips: narrow(23, 24) };
  }

  // --- tempo ---
  const slow = opts.slowFactor > 1 ? opts.slowFactor : 1;
  const back = (t[top] - t[takeaway]) / slow;
  const down = (ph.exact - t[top]) / slow;
  const ratio = down > 0 ? back / down : NaN;
  const frameSec = 1 / rate / slow;

  // --- distance formatting ---
  const hCm = opts.heightCm > 0 ? opts.heightCm : 0;
  const dist = (p) => {
    const a = Math.abs(p);
    if (!hCm) return `${round1(a)}% of your height`;
    return opts.units === 'cm' ? `${round1(a * hCm / 100)} cm` : `${round1(a * hCm / 100 / 2.54)} in`;
  };
  const sgn = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + round1(Math.abs(v));
  const deg = (v) => `${Math.round(v)}°`;

  const key = (i) => ({
    i, t: t[i], pelvis: pelvis[i], headUp: headUp[i], headSide: headSide[i], spine: spine[i],
    kneeLead: kneeLead[i], kneeTrail: kneeTrail[i], armLead: armLead[i],
  });
  const kA = key(Math.round(0.5 * (a0 + a1))), kT = key(top), kI = key(impact);
  // address values are the average over the still stretch, not one frame
  kA.spine = at(spine); kA.kneeLead = at(kneeLead); kA.kneeTrail = at(kneeTrail); kA.armLead = at(armLead);
  kA.pelvis = 0; kA.headUp = 0; kA.headSide = 0;

  // ---------- checks ----------
  const checks = [];
  const lowConfidence = !ph.addressSeen;
  if (lowConfidence) notes.push('The video starts after the swing was already under way, so there is no still address position to measure from. Start recording a second or two before you take the club back.');

  // Tempo
  {
    let status = grade(ratio, [2.4, 3.6], [2.0, 4.3]);
    let say, fix = null;
    const downFrames = Math.max(1, Math.round(down / frameSec));
    const unreal = down > 0.45 || down < 0.12; // a real downswing takes about a quarter of a second
    if (unreal) {
      status = 'info';
      say = down > 0.45
        ? `The downswing lasts ${down.toFixed(2)} s in this clip. A real one takes about a quarter of a second, so this looks like slow motion and tempo is not graded. Set “Recorded in slow motion” above, or film at normal speed: phone slow-motion clips change speed part-way through, which breaks the timing.`
        : `The downswing lasts only ${down.toFixed(2)} s in this clip, faster than a real swing, so tempo is not graded. Check the slow-motion setting above.`;
    } else if (status === 'good') say = 'Right in the 3-to-1 window that most tour swings share.';
    else if (ratio < 2.4) {
      say = 'Your backswing is quick compared with your downswing. A snatched takeaway leaves no time to load before you fire.'
        + (down > 0.36 ? ' If this clip was filmed in slow motion, set that above first: the timing is off otherwise.' : '');
      fix = { name: 'Two-beat count', how: 'Say “one-and-two” on the way back and “three” at the ball. Or set a metronome to 56–64 bpm: start the club back on one click and strike on the next.' };
    } else {
      say = 'Your backswing takes a long time relative to the hit. A slow, careful backswing often turns into a lunge from the top.';
      fix = { name: 'Metronome swings', how: 'Set a metronome to 56–64 bpm. Start the club back on one click and strike the ball on the next, so the backswing has to keep moving.' };
    }
    const fuzzy = !unreal && downFrames <= 10;
    checks.push({
      id: 'tempo', title: 'Tempo', at: 'impact', status, weight: 0.6,
      value: `${ratio.toFixed(1)} : 1`,
      detail: `${back.toFixed(2)} s back, ${down.toFixed(2)} s down.${fuzzy ? ` The downswing is only ${downFrames} frames of this video, so read the ratio as ±${downFrames <= 6 ? '0.5' : '0.3'}. Filming at 60 frames a second tightens it.` : ''}`,
      say, fix,
      gauge: { min: 1, max: 5, lo: 2.4, hi: 3.6, v: ratio, unit: ':1' },
    });
  }

  // Head height (both views)
  {
    const v = kI.headUp;
    const status = lowConfidence ? 'info' : grade(v, [-3.5, 2.0], [-6.0, 4.0]);
    let say, fix = null;
    if (v < -3.5) {
      say = 'Your head dips on the way down. A little is normal (tour players drop an inch or two); this much usually means the knees or waist are folding, and you have to stand up at the last moment to make room.';
      fix = { name: 'Forehead on the wall', how: 'Without a club, take your posture with your forehead resting lightly against a wall or door frame. Make slow turns back and through, keeping the same light pressure the whole way.' };
    } else if (v > 2.0) {
      say = 'Your head rises before impact: you are standing up out of your posture, which leads to thin strikes and an open face.';
      fix = { name: 'Buttons to the ball', how: 'Hit half shots keeping your shirt buttons pointing down at the ball until the club has passed your lead thigh. Feel your chest stay over it.' };
    } else say = 'Your head stays level from address to impact.';
    checks.push({
      id: 'headHeight', title: 'Head height', at: 'impact', status, weight: 0.9,
      value: `${sgn(v)}%`,
      detail: `${Math.abs(v) < 0.5 ? 'Level' : (v < 0 ? 'Dropped ' : 'Rose ') + dist(v)} by impact (${sgn(kT.headUp)}% at the top).`,
      say, fix,
      gauge: { min: -10, max: 10, lo: -3.5, hi: 2.0, v, unit: '%' },
    });
  }

  const leadLegSeen = Math.min(at(P.vis[lead.knee]), at(P.vis[lead.ank])) > 0.7;
  if (view === 'dtl') {
    // Early extension
    {
      const v = kI.pelvis;
      const status = lowConfidence ? 'info' : grade(v, [-99, 2.0], [-99, 3.5]);
      let say, fix = null;
      if (v > 2.0) {
        say = 'Your hips move toward the ball on the way down (early extension). That crowds your arms, so you have to stand up or flip the club to reach the ball: blocks, hooks and heel strikes.';
        fix = { name: 'Chair drill', how: 'Set up with your backside just touching a chair back or your golf bag. Make slow swings keeping contact: trail cheek on it going back, lead cheek on it coming through.' };
      } else say = 'Your hips stay back through impact, which leaves your arms room to swing.';
      checks.push({
        id: 'hipDepth', title: 'Hips toward the ball', at: 'impact', status, weight: 1.0,
        value: `${sgn(v)}%`,
        detail: `${Math.abs(v) < 0.5 ? 'No movement' : dist(v) + (v > 0 ? ' toward the ball' : ' away from the ball')} by impact.`,
        say, fix,
        gauge: { min: -6, max: 8, lo: -6, hi: 2.0, v, unit: '%' },
      });
    }
    // Posture
    {
      const a = kA.spine, d = kI.spine - kA.spine;
      const sPost = grade(Math.abs(d), [0, 6], [0, 10]);
      const sSet = grade(a, [25, 48], [18, 55]);
      const order = { good: 0, watch: 1, work: 2 };
      const status = lowConfidence ? 'info' : (order[sPost] >= order[sSet] ? sPost : sSet);
      let say, fix = null;
      if (sPost !== 'good' && d < 0) {
        say = 'You lose your forward bend on the way down: the chest lifts and the club has to find the ball from higher up.';
        fix = { name: 'Club across the shoulders', how: 'Hold a club across your chest, take your address bend, then turn back and through slowly. Each way, the end of the club should point down at the ball line, not at the horizon.' };
      } else if (sPost !== 'good') {
        say = 'You bend further over the ball on the way down, which drops the club behind it.';
        fix = { name: 'Club across the shoulders', how: 'Hold a club across your chest, take your address bend, then turn back and through slowly, keeping the same tilt to the ground each way.' };
      } else if (sSet !== 'good' && a < 25) {
        say = 'You hold your bend, but you start quite upright. Hinge from the hips until your arms hang straight down under your shoulders.';
        fix = { name: 'Hip hinge', how: 'Stand tall, hold a club along your spine, then push your hips back until the club tilts about 35–40° while it still touches your head and tailbone.' };
      } else if (sSet !== 'good') {
        say = 'You hold your bend, but you start hunched well over the ball. Stand a little taller with your weight over your shoelaces.';
        fix = { name: 'Hip hinge', how: 'Stand tall, hold a club along your spine, then push your hips back until the club tilts about 35–40° while it still touches your head and tailbone.' };
      } else say = 'You keep the forward bend you set at address all the way to impact.';
      checks.push({
        id: 'posture', title: 'Spine bend', at: 'impact', status, weight: 0.9,
        value: `${sgn(d)}°`,
        detail: `${deg(a)} at address, ${deg(kT.spine)} at the top, ${deg(kI.spine)} at impact.`,
        say, fix,
        gauge: { min: -20, max: 20, lo: -6, hi: 6, v: d, unit: '°' },
      });
    }
    // Knees at address
    {
      const l = kA.kneeLead, r = kA.kneeTrail;
      // down the line the lead leg sits behind the trail leg; only grade it when the tracker can see it
      const seen = leadLegSeen;
      const straightest = seen ? Math.max(l, r) : r, deepest = seen ? Math.min(l, r) : r;
      let status = 'good';
      if (straightest > 172 || deepest < 138) status = 'work';
      else if (straightest > 166 || deepest < 146) status = 'watch';
      if (lowConfidence) status = 'info';
      let say, fix = null;
      if (straightest > 166) {
        say = 'Your legs are close to straight at address. With no flex there is nothing to load into, and the knees tend to buckle later to make up for it.';
        fix = { name: 'Athletic set-up', how: 'Stand tall, then soften your knees as if you were about to jump: weight on the balls of your feet, kneecaps over your shoelaces. Then hinge from the hips.' };
      } else if (deepest < 146) {
        say = 'You are sitting deep into your knees at address, which makes it hard to turn your hips.';
        fix = { name: 'Athletic set-up', how: 'Stand tall, then soften your knees only until your kneecaps cover your shoelaces. Let the bend come from your hips, not a squat.' };
      } else say = seen ? 'A soft, athletic flex in both knees at address.' : 'A soft, athletic flex in your trail knee at address.';
      checks.push({
        id: 'kneesSetup', title: 'Knee flex at address', at: 'address', status, weight: 0.5,
        value: seen ? `${deg(r)} / ${deg(l)}` : deg(r),
        detail: seen
          ? `Trail knee ${deg(r)}, lead knee ${deg(l)} (180° is a straight leg).`
          : `Trail knee ${deg(r)} (180° is a straight leg). Your lead leg is hidden behind it from this angle, so it is not graded.`,
        say, fix,
        gauge: { min: 130, max: 180, lo: 146, hi: 166, v: straightest, unit: '°' },
      });
    }
    // Trail knee going back
    {
      const d = kT.kneeTrail - kA.kneeTrail, vTop = kT.kneeTrail;
      let status = 'good';
      if (vTop > 176) status = 'work';
      else if (vTop > 171 || d > 18) status = 'watch';
      if (lowConfidence) status = 'info';
      let say, fix = null;
      if (status !== 'good' && status !== 'info') {
        say = 'Your trail leg straightens going back. Once that knee locks, the hips over-turn and slide instead of loading into your trail side.';
        fix = { name: 'Knee over the laces', how: 'Make slow backswings feeling your trail kneecap stay over your shoelaces and pressure stay on the inside of your trail foot. Stop where you feel the trail glute tighten.' };
      } else say = 'Your trail knee keeps its flex to the top, so you have something to push from.';
      const dl = kT.kneeLead - kA.kneeLead;
      checks.push({
        id: 'trailKnee', title: 'Trail knee at the top', at: 'top', status, weight: 0.6,
        value: deg(vTop),
        detail: `${deg(kA.kneeTrail)} at address to ${deg(vTop)} at the top.${leadLegSeen ? ` Lead knee ${dl < 0 ? 'folded' : 'opened'} ${deg(Math.abs(dl))}.` : ''}`,
        say, fix,
        gauge: { min: 140, max: 180, lo: 140, hi: 171, v: vTop, unit: '°' },
      });
    }
  } else {
    // Hip sway going back
    {
      const v = -kT.pelvis; // away from target
      const status = lowConfidence ? 'info' : grade(v, [-3, 2.5], [-5, 4.5]);
      let say, fix = null;
      if (v > 2.5) {
        say = 'Your hips slide away from the target going back instead of turning. From there you have to slide all the way back to find the ball, and the low point wanders: fat one swing, thin the next.';
        fix = { name: 'Stick outside the hip', how: 'Push an alignment stick into the ground just outside your trail hip. Make backswings that turn without bumping it: feel your trail hip pocket move back behind you, not sideways.' };
      } else if (v < -3) {
        say = 'Your hips drift toward the target going back, a reverse pivot. Your weight ends up on your lead side at the top with nowhere to go.';
        fix = { name: 'Load the trail heel', how: 'Make slow backswings feeling pressure move into the inside of your trail heel by the time your lead arm is level with the ground.' };
      } else say = 'Your hips turn in place going back rather than sliding.';
      checks.push({
        id: 'sway', title: 'Hip sway going back', at: 'top', status, weight: 0.9,
        value: `${sgn(v)}%`,
        detail: `${Math.abs(v) < 0.5 ? 'No drift' : dist(v) + (v > 0 ? ' away from the target' : ' toward the target')} at the top.`,
        say, fix,
        gauge: { min: -8, max: 10, lo: -3, hi: 2.5, v, unit: '%' },
      });
    }
    // Shift to the lead side
    {
      const v = kI.pelvis;
      const status = lowConfidence ? 'info' : grade(v, [1.5, 99], [0, 99]);
      let say, fix = null;
      if (v < 1.5) {
        say = v < 0
          ? 'At impact your hips are still behind where they started: you are hanging back on your trail side, which scoops the ball and bottoms the club out early.'
          : 'Your hips have barely moved toward the target by impact. Good ball-strikers have shifted clearly onto the lead side before the club arrives.';
        fix = { name: 'Step-through', how: 'Hit soft shots where your trail foot steps past your lead foot right after impact, like walking after the ball. Then keep that feeling with the foot staying down.' };
      } else say = 'Your hips have moved onto your lead side by impact.';
      checks.push({
        id: 'shift', title: 'Shift to the lead side', at: 'impact', status, weight: 1.0,
        value: `${sgn(v)}%`,
        detail: `${Math.abs(v) < 0.5 ? 'No shift' : dist(v) + (v > 0 ? ' toward the target' : ' behind your start')} at impact.`,
        say, fix,
        gauge: { min: -6, max: 12, lo: 1.5, hi: 12, v, unit: '%' },
      });
    }
    // Head side to side
    {
      const back = -kT.headSide, fwd = kI.headSide;
      const sBack = grade(back, [-2.5, 3.5], [-4.5, 6]);
      const sFwd = grade(fwd, [-99, 2.5], [-99, 5]);
      const order = { good: 0, watch: 1, work: 2 };
      const status = lowConfidence ? 'info' : (order[sBack] >= order[sFwd] ? sBack : sFwd);
      let say, fix = null;
      if (sFwd !== 'good' && order[sFwd] >= order[sBack]) {
        say = 'Your head has moved ahead of where it started by impact. Getting in front of the ball steepens the club and takes loft off unpredictably.';
        fix = { name: 'Feet together', how: 'Hit easy shots with your feet touching. You cannot lunge without losing balance, so your head learns to stay behind the ball.' };
      } else if (sBack !== 'good' && back > 0) {
        say = 'Your head drifts well off the ball going back. A small move is fine; this much means your whole upper body is sliding and has to slide back in time.';
        fix = { name: 'Shadow check', how: 'With the sun behind you, put a tee on the shadow of your head. Make backswings keeping the shadow on the tee.' };
      } else if (sBack !== 'good') {
        say = 'Your head moves toward the target going back, which tips your upper body the wrong way at the top.';
        fix = { name: 'Shadow check', how: 'With the sun behind you, put a tee on the shadow of your head. Make backswings keeping the shadow on the tee, or just behind it.' };
      } else say = 'Your head stays centred going back and behind the ball at impact.';
      checks.push({
        id: 'headSide', title: 'Head side to side', at: 'impact', status, weight: 0.8,
        value: `${sgn(fwd)}%`,
        detail: `${dist(back)} ${back >= 0 ? 'back' : 'forward'} at the top, ${dist(fwd)} ${fwd >= 0 ? 'ahead of' : 'behind'} its start at impact.`,
        say, fix,
        gauge: { min: -8, max: 8, lo: -8, hi: 2.5, v: fwd, unit: '%' },
      });
    }
    // Upper-body lean at the top
    {
      const v = kT.spine; // + = away from target
      const status = lowConfidence ? 'info' : grade(v, [-3, 99], [-8, 99]);
      let say, fix = null;
      if (v < -3) {
        say = 'At the top your upper body leans toward the target (a reverse spine angle). It is hard on the lower back and forces an over-the-top move to start down.';
        fix = { name: 'Chest over the trail thigh', how: 'Hold a club across your shoulders and turn back until your lead shoulder is under your chin and your breastbone sits over your trail thigh. Your lead shoulder turns down and behind the ball, not up.' };
      } else say = 'At the top your chest is loaded behind the ball, not leaning at the target.';
      checks.push({
        id: 'lean', title: 'Lean at the top', at: 'top', status, weight: 0.8,
        value: `${sgn(v)}°`,
        detail: `Upper body ${deg(Math.abs(kA.spine))} ${kA.spine >= 0 ? 'away from' : 'toward'} the target at address, ${deg(Math.abs(v))} ${v >= 0 ? 'away' : 'toward'} at the top, ${deg(Math.abs(kI.spine))} ${kI.spine >= 0 ? 'away' : 'toward'} at impact.`,
        say, fix,
        gauge: { min: -20, max: 30, lo: -3, hi: 30, v, unit: '°' },
      });
    }
    // Stance width
    {
      const v = Math.abs(px(27) - px(28)) / (Math.abs(px(11) - px(12)) || 1);
      const status = lowConfidence ? 'info' : grade(v, [0.85, 1.75], [0.7, 2.0]);
      let say, fix = null;
      if (v < 0.85) {
        say = 'Your feet are close together for a full swing. A narrow base makes it hard to stay balanced once you turn hard.';
        fix = { name: 'Heels under shoulders', how: 'For a mid iron, set the insides of your heels under the outsides of your shoulders. Go a touch wider for the driver and a touch narrower for wedges.' };
      } else if (v > 1.75) {
        say = 'Your stance is very wide. It feels stable, but it locks your hips and makes it hard to get onto your lead side.';
        fix = { name: 'Heels under shoulders', how: 'For a mid iron, set the insides of your heels under the outsides of your shoulders. Go a touch wider for the driver and a touch narrower for wedges.' };
      } else say = 'A balanced base: wide enough to stay stable, narrow enough to turn.';
      checks.push({
        id: 'stance', title: 'Stance width', at: 'address', status, weight: 0.4,
        value: `${v.toFixed(2)}×`,
        detail: `Ankles ${v.toFixed(2)} times as far apart as your shoulder joints.`,
        say, fix,
        gauge: { min: 0.4, max: 2.4, lo: 0.85, hi: 1.75, v, unit: '×' },
      });
    }
  }

  const FOCUS = {
    tempo: 'your tempo', headHeight: 'your head height', hipDepth: 'your hips moving toward the ball', posture: 'your spine bend',
    kneesSetup: 'your knee flex at address', trailKnee: 'your trail knee', sway: 'your hip sway', shift: 'your shift to the lead side',
    headSide: 'your head position', lean: 'your lean at the top', stance: 'your stance width',
  };
  for (const c of checks) c.focus = FOCUS[c.id];
  const rank = { work: 3, watch: 2, good: 1, info: 0 };
  const worst = checks.filter((c) => c.status === 'work' || c.status === 'watch')
    .sort((p, q) => (rank[q.status] * 10 + q.weight) - (rank[p.status] * 10 + p.weight))[0] || null;

  const end = Math.min(highBound, Math.max(finish, impact + 1));
  return {
    view, viewAuto, hand, handAuto, dir, lead: hand === 'R' ? 'L' : 'R',
    yaw, widthRatio, bodyPx, shaky, drift, notes,
    idx: { start: lowBound, a0, a1, takeaway, top, impact, finish: end, end: highBound },
    time: { takeaway: t[takeaway], top: t[top], impact: ph.exact, finish: t[end] },
    addressSeen: ph.addressSeen, leadLegSeen,
    tempo: { back, down, ratio, frameSec },
    series: { pelvis, headUp, headSide, spine, kneeLead, kneeTrail, armLead, u: S.u },
    hands: { x: S.hx, y: S.hy },
    ref: { hipX: hip0x, hipY: hip0y, headX: head0x, headY: head0y },
    key: { address: kA, top: kT, impact: kI },
    turn,
    checks,
    startHere: worst ? worst.id : null,
    labels: { view: TEXT.views[view], hand: TEXT.hands[hand] },
  };
}

// ---------- public API ----------

function bounds(P, S, swings, j) {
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
    const [lo, hi] = bounds(P, S, sws, j);
    const ph = refine(P, S, sw, lo, hi);
    const k = ph.k >= 2.5 ? ph.k : 1; // a coarse pass cannot tell 1× from 2×; only stretch for clear slow motion
    const from = Math.max(P.t[lo], P.t[ph.takeaway] - 1.0 * k);
    const to = Math.min(P.t[hi], Math.max(ph.exact + 1.3 * k, P.t[ph.finish] + 0.3 * k));
    out.push({ from, to, top: P.t[ph.top], impact: ph.exact, addressSeen: ph.addressSeen, k });
  });
  return { tracked: P.trackedFrac, swings: out };
}

// Full pass over a clip (or one window of a longer video).
// opts: { view, hand, heightCm, units, slowFactor, near }
export function analyze(raw, opts = {}) {
  const P = prepare(raw);
  if (P.n < 8 || P.trackedFrac < 0.5) return { ok: false, reason: 'lost', tracked: P.trackedFrac, P };
  const S = series(P);
  const sws = findSwings(P, S);
  if (!sws.length) return { ok: false, reason: 'noswing', tracked: P.trackedFrac, P };
  let pick = sws.map((_, j) => j);
  if (Number.isFinite(opts.near)) {
    pick.sort((a, b) => Math.abs(P.t[sws[a].lo] - opts.near) - Math.abs(P.t[sws[b].lo] - opts.near));
    pick = [pick[0]];
  }
  const swings = pick.map((j) => {
    const [lo, hi] = bounds(P, S, sws, j);
    const ph = refine(P, S, sws[j], lo, hi);
    return measure(P, S, ph, lo, hi, opts);
  });
  return { ok: true, P, swings, tracked: P.trackedFrac };
}

export const PHASES = ['Address', 'Backswing', 'Downswing', 'Follow-through', 'Finish'];

export function phaseAt(sw, i) {
  const x = sw.idx;
  if (i < x.takeaway) return 0;
  if (i < x.top) return 1;
  if (i < x.impact) return 2;
  if (i < x.finish) return 3;
  return 4;
}

// Plain-text summary, for copying to a coach or handing to Claude.
export function summarize(sw, extra = {}) {
  const L = [];
  L.push(`Golf swing, ${sw.labels.view.toLowerCase()} view, ${sw.labels.hand.toLowerCase()}${extra.club ? ', ' + extra.club : ''}.`);
  L.push(`Tempo ${sw.tempo.ratio.toFixed(1)}:1 (${sw.tempo.back.toFixed(2)}s back, ${sw.tempo.down.toFixed(2)}s down).`);
  const word = { good: 'OK', watch: 'WATCH', work: 'NEEDS WORK', info: 'INFO' };
  for (const c of sw.checks) if (c.id !== 'tempo') L.push(`${c.title}: ${c.value} [${word[c.status]}]. ${c.detail}`);
  if (sw.turn) L.push(`Estimated turn at the top (single-camera 3D guess): shoulders ${Math.round(sw.turn.shoulders)}°, hips ${Math.round(sw.turn.hips)}°.`);
  for (const n of sw.notes) L.push(`Note: ${n}`);
  L.push('Measured from one phone camera with 2D pose tracking. Distances are relative to address, as a share of body height.');
  return L.join('\n');
}
