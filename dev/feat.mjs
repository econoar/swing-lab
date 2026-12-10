// usage: node dev/feat.mjs <dump.json>...  — features that separate real swings from gestures
import fs from 'node:fs';
import { prepare, _series, analyze, J } from '../docs/js/analysis.js';
for (const file of process.argv.slice(2)) {
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  const raw = { frames: d.frames.map(f => ({ t: f.t, lm: f.lm, wl: f.wl })), width: d.width, height: d.height };
  const r = analyze(raw, {});
  if (!r.ok) { console.log(file.split('/').pop(), 'FAILED', r.reason); continue; }
  const P = r.P, S = _series(P);
  for (const sw of r.swings) {
    const { takeaway, top, impact, finish } = sw.idx;
    const sep = [], us = [];
    for (let i = takeaway; i <= impact; i++) {
      const dx = (P.fx[15][i] - P.fx[16][i]), dy = (P.fy[15][i] - P.fy[16][i]);
      sep.push(Math.hypot(dx, dy) / S.T);
    }
    sep.sort((a, b) => a - b);
    let umax = -9, umin = 9, vmaxB = 0, vmaxD = 0;
    for (let i = takeaway; i <= top; i++) { umax = Math.max(umax, S.u[i]); vmaxB = Math.max(vmaxB, S.speed[i]); }
    for (let i = top; i <= impact; i++) { umin = Math.min(umin, S.u[i]); vmaxD = Math.max(vmaxD, S.speed[i]); }
    const yawOf = (a, b, i) => Math.atan2(P.wz[a][i] - P.wz[b][i], P.wx[a][i] - P.wx[b][i]) * 180 / Math.PI;
    const diff = (a, b) => { let d = b - a; while (d > 180) d -= 360; while (d < -180) d += 360; return Math.abs(d); };
    let yawMax = 0; const i0 = Math.round(0.5 * (sw.idx.a0 + sw.idx.a1));
    for (let i = takeaway; i <= impact; i++) yawMax = Math.max(yawMax, diff(yawOf(11, 12, i0), yawOf(11, 12, i)));
    const w = (i) => Math.hypot(P.x[11][i] - P.x[12][i], P.y[11][i] - P.y[12][i]) / S.T;
    let wmin = 9, wmax = 0; for (let i = takeaway; i <= impact; i++) { wmin = Math.min(wmin, w(i)); wmax = Math.max(wmax, w(i)); }
    console.log(`    yaw3D top ${diff(yawOf(11, 12, i0), yawOf(11, 12, top)).toFixed(0)}° max ${yawMax.toFixed(0)}°  shoulder width addr ${w(i0).toFixed(2)} min ${wmin.toFixed(2)} max ${wmax.toFixed(2)}  view ${sw.view}`);
    console.log(`${file.split('/').pop().padEnd(22)} t=${sw.time.top.toFixed(1)} sepMed ${sep[sep.length >> 1].toFixed(2)} sep90 ${sep[Math.floor(sep.length * 0.9)].toFixed(2)}  uTop ${S.u[top].toFixed(2)} uAddr ${S.u[takeaway].toFixed(2)} uImp ${S.u[impact].toFixed(2)}  vBack ${vmaxB.toFixed(1)} vDown ${vmaxD.toFixed(1)}  tempo ${sw.tempo.ratio.toFixed(1)} (${sw.tempo.back.toFixed(2)}/${sw.tempo.down.toFixed(2)})`);
  }
}
