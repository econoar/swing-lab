// Drawing on the video: the skeleton, and the evidence for whichever finding is selected.

const BONES = [
  [11, 12], [23, 24], [11, 23], [12, 24],
  [11, 13], [13, 15], [23, 25], [25, 27], [27, 29], [29, 31], [27, 31],
  [12, 14], [14, 16], [24, 26], [26, 28], [28, 30], [30, 32], [28, 32],
];
const SIDE = {
  L: { sh: 11, hip: 23, knee: 25, ank: 27 },
  R: { sh: 12, hip: 24, knee: 26, ank: 28 },
};

// Colours on the stage are fixed: they sit on top of video, not on the page.
const INK = {
  bone: 'rgba(244,246,240,0.92)', shade: 'rgba(6,10,8,0.5)', ref: 'rgba(244,246,240,0.85)',
  back: '#77bdff', down: '#ff8552',
};
const STATUS = { good: '#63e09b', reference: '#f4f6f0', watch: '#ffd24a', work: '#ff7a59', info: '#f4f6f0' };

const lerp = (a, b, w) => a + (b - a) * w;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Landmark positions at a fractional frame index.
export function poseAt(P, f) {
  const i = Math.max(0, Math.min(P.n - 1, Math.floor(f)));
  const j = Math.min(P.n - 1, i + 1);
  const w = Math.max(0, Math.min(1, f - i));
  const x = new Float64Array(33), y = new Float64Array(33);
  for (let k = 0; k < 33; k++) { x[k] = lerp(P.fx[k][i], P.fx[k][j], w); y[k] = lerp(P.fy[k][i], P.fy[k][j], w); }
  return { x, y };
}

export function valueAt(arr, f) {
  const n = arr.length;
  const i = Math.max(0, Math.min(n - 1, Math.floor(f)));
  const j = Math.min(n - 1, i + 1);
  return lerp(arr[i], arr[j], Math.max(0, Math.min(1, f - i)));
}

// The box around the golfer for the whole swing, with room for the club and the ball.
// With `frame` ({ W, H }) it is trimmed to the video.
export function golferBox(P, sw, frame) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = sw.idx.a0; i <= sw.idx.finish; i++) {
    for (let k = 0; k < 33; k++) {
      x0 = Math.min(x0, P.fx[k][i]); x1 = Math.max(x1, P.fx[k][i]);
      y0 = Math.min(y0, P.fy[k][i]); y1 = Math.max(y1, P.fy[k][i]);
    }
  }
  const b = sw.bodyPx;
  x0 -= 0.42 * b; x1 += 0.42 * b; y0 -= 0.3 * b; y1 += 0.1 * b;
  if (frame) { x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(frame.W, x1); y1 = Math.min(frame.H, y1); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// Grow a box to the shape `aspect` (width / height). With `frame` the result stays inside the video.
export function fitView(box, aspect, frame) {
  let { x, y, w, h } = box;
  if (w / h < aspect) { const nw = h * aspect; x -= (nw - w) / 2; w = nw; }
  else { const nh = w / aspect; y -= (nh - h) * 0.65; h = nh; }
  if (frame) {
    const s = Math.min(1, frame.W / w, frame.H / h);
    const cx = x + w / 2, cy = y + h / 2;
    w *= s; h *= s;
    x = clamp(cx - w / 2, 0, frame.W - w); y = clamp(cy - h / 2, 0, frame.H - h);
  }
  return { x, y, w, h };
}

function skeleton(ctx, p, T, R, lw) {
  const trace = () => {
    ctx.beginPath();
    for (const [a, b] of BONES) { ctx.moveTo(...T(p.x[a], p.y[a])); ctx.lineTo(...T(p.x[b], p.y[b])); }
  };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = INK.shade; ctx.lineWidth = lw + 3; trace(); ctx.stroke();
  ctx.strokeStyle = INK.bone; ctx.lineWidth = lw; trace(); ctx.stroke();
  const [cx, cy] = T(0.5 * (p.x[7] + p.x[8]), 0.5 * (p.y[7] + p.y[8]));
  const [nx, ny] = T(0.5 * (p.x[11] + p.x[12]), 0.5 * (p.y[11] + p.y[12]));
  const d = Math.hypot(cx - nx, cy - ny) || 1;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.moveTo(nx, ny); ctx.lineTo(cx - (cx - nx) / d * R, cy - (cy - ny) / d * R);
  ctx.stroke();
  ctx.fillStyle = INK.bone;
  for (const k of [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    const [jx, jy] = T(p.x[k], p.y[k]);
    ctx.beginPath(); ctx.arc(jx, jy, lw * 0.85, 0, Math.PI * 2); ctx.fill();
  }
}

// ---------- evidence: one drawing per check, each returns the caption to show ----------

function stroke(ctx, colour, width, dash, draw) {
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.setLineDash(dash || []);
  if (!dash) { ctx.strokeStyle = INK.shade; ctx.lineWidth = width + 3; ctx.beginPath(); draw(); ctx.stroke(); }
  ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.beginPath(); draw(); ctx.stroke();
  ctx.restore();
}

function arrow(ctx, colour, width, x0, y0, x1, y1) {
  const d = Math.hypot(x1 - x0, y1 - y0);
  if (d < 4) return;
  const ux = (x1 - x0) / d, uy = (y1 - y0) / d, a = Math.min(9, d * 0.6) + width;
  stroke(ctx, colour, width, null, () => {
    ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
    ctx.moveTo(x1 - a * (ux + 0.6 * uy), y1 - a * (uy - 0.6 * ux)); ctx.lineTo(x1, y1);
    ctx.lineTo(x1 - a * (ux - 0.6 * uy), y1 - a * (uy + 0.6 * ux));
  });
}

// The head against where it was at setup: a dashed ring that stays put and a solid one that follows the head.
// With `label`, how far it has moved is written beside it, up to impact (after that the head is meant to go).
function headRings(E, colour, width, label) {
  const { ctx, T, p, sw, R, f } = E;
  const [rx, ry] = T(sw.ref.headX, sw.ref.headY);
  const [cx, cy] = T(0.5 * (p.x[7] + p.x[8]), 0.5 * (p.y[7] + p.y[8]));
  stroke(ctx, INK.ref, 2, [5, 5], () => ctx.arc(rx, ry, R, 0, Math.PI * 2));
  stroke(ctx, colour, width, null, () => ctx.arc(cx, cy, R, 0, Math.PI * 2));
  if (!label || f > sw.idx.impact + 0.06 * E.rate) return;
  const U = sw.units, up = valueAt(sw.series.headUp, f), side = valueAt(sw.series.headSide, f);
  const parts = [];
  if (!U.tiny(up)) parts.push(`${up > 0 ? '\u2191' : '\u2193'} ${U.dist(up)}`);
  if (!U.tiny(side)) parts.push(`${side * sw.dir > 0 ? '\u2192' : '\u2190'} ${U.dist(side)}`);
  if (!parts.length) return;
  const title = 'HEAD VS SETUP';
  const big = '500 12.5px "Chivo Mono", ui-monospace, Menlo, Consolas, monospace', small = '700 9.5px "Chivo Mono", ui-monospace, Menlo, Consolas, monospace';
  ctx.save();
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  ctx.font = small; const wTitle = ctx.measureText(title).width + 0.6 * title.length;
  ctx.font = big;
  const size = (lines) => ({ lines, bw: Math.max(wTitle, ...lines.map((t) => ctx.measureText(t).width)) + 16, bh: 21 + 16 * lines.length });
  // Beside the head, clear of both rings, on the side the backswing does not use. If the wide form
  // does not fit there the two numbers stack; only if that fails too does it go to the other side.
  const right = Math.max(cx, rx) + R + 8, left = Math.min(cx, rx) - R - 8;
  const fits = (box, onRight) => (onRight ? right + box.bw <= E.w - 4 : left - box.bw >= 4);
  const wide = size([parts.join('  ')]), tall = size(parts), pref = sw.dir > 0;
  const [box, onRight] = fits(wide, pref) ? [wide, pref] : fits(tall, pref) ? [tall, pref] : fits(wide, !pref) ? [wide, !pref] : [tall, !pref];
  const bx = clamp(onRight ? right : left - box.bw, 4, Math.max(4, E.w - 4 - box.bw));
  const by = clamp(cy - box.bh / 2, 4, Math.max(4, E.h - 4 - box.bh));
  ctx.fillStyle = 'rgba(6,10,8,0.72)';
  ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(bx, by, box.bw, box.bh, 7); else ctx.rect(bx, by, box.bw, box.bh); ctx.fill();
  ctx.fillStyle = 'rgba(244,246,240,0.7)'; ctx.font = small;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0.6px';
  ctx.fillText(title, bx + 8, by + 13);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  ctx.fillStyle = '#f4f6f0'; ctx.font = big;
  box.lines.forEach((t, i) => ctx.fillText(t, bx + 8, by + 29 + 16 * i));
  ctx.restore();
}

function head(E, sideways) {
  headRings(E, E.ink, E.lw + 1.5);
  const v = valueAt(sideways ? E.sw.series.headSide : E.sw.series.headUp, E.f);
  if (E.units.tiny(v)) return sideways ? 'Head where it started' : 'Head level with setup';
  if (sideways) return `Head ${E.units.dist(v)} ${v > 0 ? 'toward the target' : 'away from the target'}`;
  return `Head ${E.units.dist(v)} ${v > 0 ? 'higher' : 'lower'} than at setup`;
}

function hips(E) {
  const { ctx, T, p, sw, lw, ink, body } = E;
  const hx = 0.5 * (p.x[23] + p.x[24]), hy = 0.5 * (p.y[23] + p.y[24]);
  const [x0, y0] = T(sw.ref.hipX, sw.ref.hipY);
  const [cx, cy] = T(hx, hy);
  stroke(ctx, INK.ref, 2, [5, 5], () => { ctx.moveTo(x0, y0 - 0.24 * body); ctx.lineTo(x0, y0 + 0.24 * body); });
  arrow(ctx, ink, lw + 1, x0, cy, cx, cy);
  ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(cx, cy, lw * 1.9, 0, Math.PI * 2); ctx.fill();
  const v = valueAt(sw.series.pelvis, E.f);
  if (E.units.tiny(v)) return 'Hips where they started';
  if (sw.view === 'dtl') return `Hips ${E.units.dist(v)} ${v > 0 ? 'closer to the ball' : 'further from the ball'}`;
  return `Hips ${E.units.dist(v)} ${v > 0 ? 'toward the target' : 'away from the target'}`;
}

function spine(E) {
  const { ctx, T, p, pA, sw, lw, ink } = E;
  const mid = (q, a, b) => [0.5 * (q.x[a] + q.x[b]), 0.5 * (q.y[a] + q.y[b])];
  const hipN = mid(p, 23, 24), shN = mid(p, 11, 12), hipA = mid(pA, 23, 24), shA = mid(pA, 11, 12);
  const [hx, hy] = T(...hipN), [sx, sy] = T(...shN);
  const len = Math.hypot(sx - hx, sy - hy) || 1;
  const now = valueAt(sw.series.spine, E.f);
  if (sw.view === 'dtl') {
    // the setup tilt, pivoted on where the hips are now
    const [ax, ay] = T(hipN[0] + shA[0] - hipA[0], hipN[1] + shA[1] - hipA[1]);
    stroke(ctx, INK.ref, 2, [5, 5], () => { ctx.moveTo(hx, hy); ctx.lineTo(hx + (ax - hx) * 1.15, hy + (ay - hy) * 1.15); });
    stroke(ctx, ink, lw + 1.5, null, () => { ctx.moveTo(hx, hy); ctx.lineTo(hx + (sx - hx) * 1.15, hy + (sy - hy) * 1.15); });
    const set = sw.key.address.spine;
    if (E.f <= sw.idx.takeaway) return `Bent forward ${Math.round(set)}° at setup`;
    return Math.abs(now - set) < 1.5 ? `Bent forward ${Math.round(now)}°, same as setup` : `Bent forward ${Math.round(now)}° (${Math.round(set)}° at setup)`;
  }
  stroke(ctx, INK.ref, 2, [5, 5], () => { ctx.moveTo(hx, hy); ctx.lineTo(hx, hy - len * 1.15); });
  stroke(ctx, ink, lw + 1.5, null, () => { ctx.moveTo(hx, hy); ctx.lineTo(hx + (sx - hx) * 1.15, hy + (sy - hy) * 1.15); });
  if (Math.abs(now) < 1.5) return 'Upper body upright';
  return `Upper body tilted ${Math.round(Math.abs(now))}° ${now > 0 ? 'away from the target' : 'toward the target'}`;
}

function leg(E, side) {
  const { ctx, T, p, lw, ink } = E, s = SIDE[side];
  const a = T(p.x[s.hip], p.y[s.hip]), b = T(p.x[s.knee], p.y[s.knee]), c = T(p.x[s.ank], p.y[s.ank]);
  stroke(ctx, ink, lw + 2, null, () => { ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(...c); });
  ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(b[0], b[1], lw * 1.9, 0, Math.PI * 2); ctx.fill();
}

function knees(E, trailOnly) {
  const { sw } = E, trail = sw.lead === 'L' ? 'R' : 'L';
  const tv = Math.round(valueAt(sw.series.kneeTrail, E.f)), lv = Math.round(valueAt(sw.series.kneeLead, E.f));
  leg(E, trail);
  if (trailOnly) return `${sw.say.Trail} knee ${tv}° (${Math.round(sw.key.address.kneeTrail)}° at setup)`;
  if (sw.leadLegSeen === false) return `${sw.say.Trail} knee ${tv}° (180° is a straight leg)`;
  leg(E, sw.lead);
  return `${sw.say.Trail} knee ${tv}°, ${sw.say.lead} knee ${lv}° (180° is straight)`;
}

function stance(E) {
  const { ctx, T, pA, lw, ink } = E;
  const a = T(pA.x[27], pA.y[27]), b = T(pA.x[28], pA.y[28]), c = T(pA.x[11], pA.y[11]), d = T(pA.x[12], pA.y[12]);
  const y = Math.max(a[1], b[1]) + lw * 4;
  stroke(ctx, INK.ref, 2, [5, 5], () => { ctx.moveTo(c[0], c[1]); ctx.lineTo(c[0], y); ctx.moveTo(d[0], d[1]); ctx.lineTo(d[0], y); });
  stroke(ctx, ink, lw + 2, null, () => { ctx.moveTo(a[0], y); ctx.lineTo(b[0], y); });
  return `Ankles ${E.sw.m.stance.toFixed(1)}× as wide as your shoulders`;
}

function finish(E) {
  const { ctx, T, p, sw, lw, ink, body } = E;
  const lead = SIDE[sw.lead], trail = SIDE[sw.lead === 'L' ? 'R' : 'L'];
  const [fx, fy] = T(p.x[lead.ank], p.y[lead.ank]);
  const [hx, hy] = T(0.5 * (p.x[23] + p.x[24]), 0.5 * (p.y[23] + p.y[24]));
  stroke(ctx, INK.ref, 2, [5, 5], () => { ctx.moveTo(fx, fy); ctx.lineTo(fx, hy - 0.2 * body); });
  arrow(ctx, ink, lw + 1, hx, hy, fx, hy);
  ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(hx, hy, lw * 1.9, 0, Math.PI * 2); ctx.fill();
  const [ax, ay] = T(p.x[trail.ank], p.y[trail.ank]);
  ctx.beginPath(); ctx.arc(ax, ay, lw * 1.9, 0, Math.PI * 2); ctx.fill();
  const v = ((0.5 * (p.x[23] + p.x[24]) - p.x[lead.ank]) * sw.dir / sw.bodyPx) * 100;
  return E.units.tiny(v) ? `Hips over your ${sw.say.lead} ankle` : `Hips ${E.units.dist(v)} ${v > 0 ? 'past' : 'short of'} your ${sw.say.lead} ankle`;
}

function handPath(E) {
  const { ctx, T, sw, lw } = E;
  const a = sw.idx.takeaway, top = sw.idx.top, end = clamp(E.f, a, sw.idx.impact);
  const run = (from, to, colour) => {
    if (to <= from) return;
    stroke(ctx, colour, lw + 1.5, null, () => {
      for (let i = Math.ceil(from); i <= Math.floor(to); i++) {
        const [x, y] = T(sw.hands.x[i], sw.hands.y[i]);
        if (i === Math.ceil(from)) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.lineTo(...T(valueAt(sw.hands.x, to), valueAt(sw.hands.y, to)));
    });
  };
  run(a, Math.min(end, top), INK.back);
  run(top, end, INK.down);
  const t = sw.tempo;
  return `Back ${t.back.toFixed(2)} s · down ${t.down.toFixed(2)} s`;
}

const EVIDENCE = {
  tempo: handPath,
  headHeight: (E) => head(E, false),
  headSide: (E) => head(E, true),
  hipDepth: hips, sway: hips, shift: hips,
  posture: spine, lean: spine,
  kneesSetup: (E) => knees(E, false),
  trailKnee: (E) => knees(E, true),
  stance, finish,
};

// Draws the stage for fractional frame f and returns the caption for the selected finding.
// o: { w, h, vp, backdrop, skeleton, head, focus }   head: mark the head against setup; focus: { id: which evidence to draw, status } or null
export function drawStage(ctx, P, sw, f, o) {
  const { w, h, vp } = o;
  const k = w / vp.w;
  const T = (x, y) => [(x - vp.x) * k, (y - vp.y) * k];
  const body = sw.bodyPx * k;
  const R = Math.max(6, 0.052 * body);
  const lw = clamp(0.008 * body, 2, 4.5);
  ctx.clearRect(0, 0, w, h);

  if (o.backdrop) {
    ctx.fillStyle = '#0c110f'; ctx.fillRect(0, 0, w, h);
    let gy = 0;
    for (const j of [27, 28, 29, 30, 31, 32]) gy = Math.max(gy, P.y[j][sw.idx.a1]);
    const [, groundY] = T(0, gy + 0.012 * sw.bodyPx);
    ctx.strokeStyle = 'rgba(244,246,240,0.22)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, groundY); ctx.lineTo(w, groundY); ctx.stroke();
    ctx.fillStyle = 'rgba(244,246,240,0.035)'; ctx.fillRect(0, groundY, w, h - groundY);
  }

  if (!P.ok[Math.floor(f)] || !P.ok[Math.ceil(f)]) return '';
  const p = poseAt(P, f);
  const c = o.focus, draw = sw.m.graded && c && c.status !== 'info' && EVIDENCE[c.id];
  if (o.skeleton !== false) {
    ctx.globalAlpha = draw && !o.backdrop ? 0.55 : 1; // over video, step back so the evidence stands out
    skeleton(ctx, p, T, R, lw);
    ctx.globalAlpha = 1;
  }
  // The skeleton follows fast motion. Evidence must use the same smoothing as
  // the displayed measurements, particularly around the fast impact frames.
  const measured = { fx: P.x, fy: P.y, n: P.n };
  const E = { ctx, T, p: poseAt(measured, f), sw, f, R, lw, body, w, h, rate: P.rate, units: sw.units };
  // the head is always marked against its setup position, unless the selected finding draws it itself
  if (sw.m.graded && o.head && P.vis[7][Math.round(f)] > 0.5 && P.vis[8][Math.round(f)] > 0.5 && !(draw && (c.id === 'headHeight' || c.id === 'headSide'))) headRings(E, INK.bone, lw, true);
  if (!draw) return '';
  if (c.id === 'stance' || c.id === 'posture' || c.id === 'lean') E.pA = poseAt(measured, 0.5 * (sw.idx.a0 + sw.idx.a1));
  E.ink = STATUS[c.status] || STATUS.info;
  return draw(E);
}

// Quick skeleton for the progress preview while tracking.
export function drawTracking(ctx, w, h, lm) {
  if (!lm) return;
  const T = (k) => [lm[k * 4] * w, lm[k * 4 + 1] * h];
  ctx.lineCap = 'round'; ctx.lineWidth = Math.max(2, w / 220); ctx.strokeStyle = '#ffd24a';
  ctx.beginPath();
  for (const [a, b] of BONES) { ctx.moveTo(...T(a)); ctx.lineTo(...T(b)); }
  ctx.stroke();
}
