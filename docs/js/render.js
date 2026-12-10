// Drawing: the overlay on the video, the small charts, the gauges.

const BONES_MID = [[11, 12], [23, 24], [11, 23], [12, 24]];
const BONES_SIDE = {
  L: [[11, 13], [13, 15], [23, 25], [25, 27], [27, 29], [29, 31], [27, 31]],
  R: [[12, 14], [14, 16], [24, 26], [26, 28], [28, 30], [30, 32], [28, 32]],
};
const SIDE = {
  L: { sh: 11, el: 13, wr: 15, hip: 23, knee: 25, ank: 27 },
  R: { sh: 12, el: 14, wr: 16, hip: 24, knee: 26, ank: 28 },
};

// Colours on the stage are fixed: they sit on top of video, not on the page.
const INK = {
  bone: '#f4f6f0', lead: '#ffd24a', shade: 'rgba(6,10,8,0.55)', ref: 'rgba(244,246,240,0.7)',
  back: '#77bdff', down: '#ff8552', tagBg: 'rgba(8,12,10,0.82)', tagInk: '#f4f6f0', ghost: 'rgba(244,246,240,0.13)',
};

const lerp = (a, b, w) => a + (b - a) * w;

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

// A viewport that frames the golfer for the whole swing (used when there is no video behind).
export function frameGolfer(P, sw, aspect) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = sw.idx.a0; i <= sw.idx.finish; i++) {
    for (let k = 0; k < 33; k++) {
      x0 = Math.min(x0, P.fx[k][i]); x1 = Math.max(x1, P.fx[k][i]);
      y0 = Math.min(y0, P.fy[k][i]); y1 = Math.max(y1, P.fy[k][i]);
    }
  }
  const pad = 0.1 * sw.bodyPx;
  x0 -= pad * 1.6; x1 += pad * 1.6; y0 -= pad * 1.4; y1 += pad * 0.9;
  let w = x1 - x0, h = y1 - y0;
  if (w / h < aspect) { const nw = h * aspect; x0 -= (nw - w) / 2; w = nw; }
  else { const nh = w / aspect; y0 -= (nh - h) * 0.6; h = nh; }
  return { x: x0, y: y0, w, h };
}

function skeleton(ctx, p, T, s, lead, alpha, lw) {
  const line = (a, b) => { ctx.moveTo(...T(p.x[a], p.y[a])); ctx.lineTo(...T(p.x[b], p.y[b])); };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (alpha === 1) {
    ctx.strokeStyle = INK.shade; ctx.lineWidth = lw + 3;
    ctx.beginPath();
    for (const [a, b] of BONES_MID) line(a, b);
    for (const [a, b] of BONES_SIDE.L) line(a, b);
    for (const [a, b] of BONES_SIDE.R) line(a, b);
    ctx.stroke();
  }
  const trail = lead === 'L' ? 'R' : 'L';
  ctx.lineWidth = lw;
  ctx.strokeStyle = alpha === 1 ? INK.bone : INK.ghost;
  ctx.beginPath();
  for (const [a, b] of BONES_SIDE[trail]) line(a, b);
  for (const [a, b] of BONES_MID) line(a, b);
  ctx.stroke();
  ctx.strokeStyle = alpha === 1 ? INK.lead : INK.ghost;
  ctx.beginPath();
  for (const [a, b] of BONES_SIDE[lead]) line(a, b);
  ctx.stroke();
  // head
  const hx = 0.5 * (p.x[7] + p.x[8]), hy = 0.5 * (p.y[7] + p.y[8]);
  const [cx, cy] = T(hx, hy);
  ctx.beginPath(); ctx.arc(cx, cy, s.head, 0, Math.PI * 2);
  ctx.strokeStyle = alpha === 1 ? INK.bone : INK.ghost; ctx.stroke();
  // neck
  const [nx, ny] = T(0.5 * (p.x[11] + p.x[12]), 0.5 * (p.y[11] + p.y[12]));
  const d = Math.hypot(cx - nx, cy - ny) || 1;
  ctx.beginPath(); ctx.moveTo(nx, ny); ctx.lineTo(cx - (cx - nx) / d * s.head, cy - (cy - ny) / d * s.head); ctx.stroke();
  if (alpha === 1) {
    ctx.fillStyle = INK.bone;
    for (const k of [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
      const [jx, jy] = T(p.x[k], p.y[k]);
      ctx.beginPath(); ctx.arc(jx, jy, lw * 0.9, 0, Math.PI * 2); ctx.fill();
    }
  }
}

function tag(ctx, text, x, y, size, align = 'left') {
  ctx.font = `500 ${size}px "Chivo Mono", ui-monospace, Menlo, monospace`;
  const w = ctx.measureText(text).width + size * 0.9, h = size * 1.7;
  const bx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
  ctx.fillStyle = INK.tagBg;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(bx, y - h / 2, w, h, h / 2); else ctx.rect(bx, y - h / 2, w, h);
  ctx.fill();
  ctx.fillStyle = INK.tagInk; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.fillText(text, bx + size * 0.45, y + size * 0.05);
}

// Draws everything that sits on the stage for fractional frame f.
// o: { w, h, vp, backdrop, skeleton, path, refs, tags, ghosts }
export function drawStage(ctx, P, sw, f, o) {
  const { w, h, vp } = o;
  const k = w / vp.w;
  const T = (x, y) => [(x - vp.x) * k, (y - vp.y) * k];
  const s = { head: Math.max(5, 0.052 * sw.bodyPx * k) };
  const lw = Math.max(2, Math.min(5, 0.0085 * sw.bodyPx * k));
  const fs = Math.max(10, Math.min(15, w / 46));
  ctx.clearRect(0, 0, w, h);

  if (o.backdrop) {
    ctx.fillStyle = '#0c110f'; ctx.fillRect(0, 0, w, h);
    // the ground under the feet
    let gy = 0;
    for (const j of [27, 28, 29, 30, 31, 32]) gy = Math.max(gy, P.y[j][sw.idx.a1]);
    const [, groundY] = T(0, gy + 0.012 * sw.bodyPx);
    ctx.strokeStyle = 'rgba(244,246,240,0.22)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, groundY); ctx.lineTo(w, groundY); ctx.stroke();
    ctx.fillStyle = 'rgba(244,246,240,0.035)'; ctx.fillRect(0, groundY, w, h - groundY);
  }

  if (o.ghosts) {
    const a = sw.idx.takeaway, b = sw.idx.finish, steps = 9;
    for (let q = 0; q <= steps; q++) {
      const fi = a + (b - a) * (q / steps);
      skeleton(ctx, poseAt(P, fi), T, s, sw.lead, 0.13, Math.max(1.5, lw * 0.7));
    }
  }

  const p = poseAt(P, f);
  const hipX = 0.5 * (p.x[23] + p.x[24]), hipY = 0.5 * (p.y[23] + p.y[24]);
  const shX = 0.5 * (p.x[11] + p.x[12]), shY = 0.5 * (p.y[11] + p.y[12]);

  if (o.refs) {
    ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5; ctx.strokeStyle = INK.ref;
    // where the head started
    const [rx, ry] = T(sw.ref.headX, sw.ref.headY);
    ctx.beginPath(); ctx.arc(rx, ry, s.head, 0, Math.PI * 2); ctx.stroke();
    // where the hips started
    const [px0, py0] = T(sw.ref.hipX, sw.ref.hipY);
    ctx.beginPath(); ctx.moveTo(px0, py0 - 0.2 * sw.bodyPx * k); ctx.lineTo(px0, py0 + 0.2 * sw.bodyPx * k); ctx.stroke();
    ctx.setLineDash([]);
    const [cx, cy] = T(hipX, hipY);
    ctx.fillStyle = INK.lead;
    ctx.beginPath(); ctx.arc(cx, cy, lw * 1.3, 0, Math.PI * 2); ctx.fill();
  }

  if (o.path) {
    const a = sw.idx.takeaway, top = sw.idx.top;
    const end = Math.min(f, sw.idx.finish);
    const stroke = (from, to, colour) => {
      if (to <= from) return;
      ctx.beginPath();
      for (let i = Math.ceil(from); i <= Math.floor(to); i++) {
        const [x, y] = T(sw.hands.x[i], sw.hands.y[i]);
        if (i === Math.ceil(from)) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      const [x, y] = T(valueAt(sw.hands.x, to), valueAt(sw.hands.y, to));
      ctx.lineTo(x, y);
      ctx.strokeStyle = colour; ctx.lineWidth = Math.max(2, lw * 0.8); ctx.lineJoin = 'round'; ctx.stroke();
    };
    stroke(a, Math.min(end, top), INK.back);
    stroke(top, end, INK.down);
  }

  if (o.skeleton) skeleton(ctx, p, T, s, sw.lead, 1, lw);

  if (o.tags) {
    const lead = SIDE[sw.lead], trail = SIDE[sw.lead === 'L' ? 'R' : 'L'];
    // spine line and its angle
    const [ax, ay] = T(hipX, hipY), [bx, by] = T(shX, shY);
    ctx.strokeStyle = INK.lead; ctx.lineWidth = Math.max(2, lw * 0.7); ctx.setLineDash([2, 6]);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.setLineDash([]);
    const spine = valueAt(sw.series.spine, f);
    const facing = sw.view === 'dtl' ? sw.dir : 1;
    tag(ctx, `spine ${Math.round(spine)}°`, bx - facing * fs * 1.2, by - fs * 0.4, fs, facing > 0 ? 'right' : 'left');
    if (sw.view === 'dtl') {
      const kt = T(p.x[trail.knee], p.y[trail.knee]), kl = T(p.x[lead.knee], p.y[lead.knee]);
      // each label goes on the outer side of its own knee so they never cross
      const tLeft = kt[0] <= kl[0];
      tag(ctx, `trail ${Math.round(valueAt(sw.series.kneeTrail, f))}°`, kt[0] + (tLeft ? -1 : 1) * fs * 1.1, kt[1], fs, tLeft ? 'right' : 'left');
      if (sw.leadLegSeen !== false) tag(ctx, `lead ${Math.round(valueAt(sw.series.kneeLead, f))}°`, kl[0] + (tLeft ? 1 : -1) * fs * 1.1, kl[1] + fs * 1.9, fs, tLeft ? 'left' : 'right');
    } else {
      const [hx2, hy2] = T(hipX, hipY);
      const v = valueAt(sw.series.pelvis, f);
      tag(ctx, `hips ${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${Math.abs(v).toFixed(1)}%`, hx2, hy2 + fs * 2.2, fs, 'center');
    }
  }
}

// Quick skeleton for the progress preview while tracking.
export function drawTracking(ctx, w, h, lm) {
  if (!lm) return;
  const T = (k) => [lm[k * 4] * w, lm[k * 4 + 1] * h];
  ctx.lineCap = 'round'; ctx.lineWidth = Math.max(2, w / 220); ctx.strokeStyle = INK.lead;
  ctx.beginPath();
  for (const [a, b] of [...BONES_MID, ...BONES_SIDE.L, ...BONES_SIDE.R]) { ctx.moveTo(...T(a)); ctx.lineTo(...T(b)); }
  ctx.stroke();
}

// ---------- charts ----------

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// A small line chart of one series across the swing. Returns { el, set(f) }.
export function lineChart({ t, y, i0, i1, marks, band, unit }) {
  const W = 320, H = 118, L = 34, R = 8, Tp = 10, B = 20;
  let lo = 0, hi = 0;
  for (let i = i0; i <= i1; i++) { lo = Math.min(lo, y[i]); hi = Math.max(hi, y[i]); }
  if (band) { lo = Math.min(lo, Math.max(band[0], -1e3) > -50 ? band[0] : lo); hi = Math.max(hi, band[1] < 50 ? band[1] : hi); }
  const span = Math.max(hi - lo, 2);
  lo -= span * 0.12; hi += span * 0.12;
  const X = (i) => L + ((t[i] - t[i0]) / (t[i1] - t[i0] || 1)) * (W - L - R);
  const Y = (v) => Tp + (1 - (v - lo) / (hi - lo)) * (H - Tp - B);
  let d = '';
  for (let i = i0; i <= i1; i++) d += `${i === i0 ? 'M' : 'L'}${X(i).toFixed(1)} ${Y(y[i]).toFixed(1)}`;
  const step = span > 12 ? 5 : span > 5 ? 2 : 1;
  let grid = '';
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    grid += `<line class="grid${v === 0 ? ' zero' : ''}" x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/>`;
    grid += `<text class="tick" x="${L - 5}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end">${v > 0 ? '+' : ''}${v}</text>`;
  }
  let bandRect = '';
  if (band) {
    const top = Y(Math.min(hi, band[1])), bot = Y(Math.max(lo, band[0]));
    bandRect = `<rect class="band" x="${L}" y="${top.toFixed(1)}" width="${W - L - R}" height="${Math.max(0, bot - top).toFixed(1)}"/>`;
  }
  let ticks = '';
  for (const m of marks) {
    ticks += `<line class="mark" x1="${X(m.i).toFixed(1)}" x2="${X(m.i).toFixed(1)}" y1="${Tp}" y2="${H - B}"/>`;
    ticks += `<text class="marklabel" x="${X(m.i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(m.label)}</text>`;
  }
  const el = document.createElement('div');
  el.className = 'chart';
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="chart">${bandRect}${grid}${ticks}<path class="area" d="${d}L${X(i1).toFixed(1)} ${Y(0).toFixed(1)}L${X(i0).toFixed(1)} ${Y(0).toFixed(1)}Z"/><path class="line" d="${d}"/><line class="playhead" x1="0" x2="0" y1="${Tp}" y2="${H - B}"/><circle class="dot" r="4" cx="0" cy="0"/></svg>`;
  const ph = el.querySelector('.playhead'), dot = el.querySelector('.dot');
  return {
    el,
    set(f) {
      const c = Math.max(i0, Math.min(i1, f));
      const i = Math.floor(c), j = Math.min(i1, i + 1), w = c - i;
      const x = lerp(X(i), X(j), w), v = lerp(y[i], y[j], w);
      ph.setAttribute('x1', x.toFixed(1)); ph.setAttribute('x2', x.toFixed(1));
      dot.setAttribute('cx', x.toFixed(1)); dot.setAttribute('cy', Y(v).toFixed(1));
      return v;
    },
    unit,
  };
}

// The target-range bar under each check.
export function gauge(g) {
  const pos = (v) => Math.max(0, Math.min(100, ((v - g.min) / (g.max - g.min)) * 100));
  const a = pos(g.lo), b = pos(g.hi);
  const el = document.createElement('div');
  el.className = 'gauge';
  el.innerHTML = `<span class="zone" style="left:${a.toFixed(1)}%;width:${(b - a).toFixed(1)}%"></span><span class="pin" style="left:${pos(g.v).toFixed(1)}%"></span>`;
  return el;
}
