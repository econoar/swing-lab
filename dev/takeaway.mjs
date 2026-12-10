// usage: node dev/takeaway.mjs <dump.json> [swingIndex] — hand displacement and speed around the detected takeaway
import fs from 'node:fs';
import { _series, analyze } from '../docs/js/analysis.js';
const [file, which = '0', sliceJson] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(file, 'utf8'));
let frames = d.frames.map(f => ({ t: f.t, lm: f.lm, wl: f.wl }));
if (sliceJson) { const s = JSON.parse(sliceJson); frames = frames.slice(s[0], s[1] + 1); }
const r = analyze({ frames, width: d.width, height: d.height }, {});
const P = r.P, S = _series(P), sw = r.swings[+which];
const { takeaway, top, impact, a0, a1 } = sw.idx;
const rate = P.rate;
const w0 = Math.max(0, takeaway - Math.round(0.6 * rate)), w1 = Math.max(0, takeaway - Math.round(0.2 * rate));
const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
const px = med(Array.from(S.rx.slice(w0, w1 + 1))), py = med(Array.from(S.ry.slice(w0, w1 + 1)));
console.log(`${file.split('/').pop()} rate ${rate.toFixed(0)} takeaway ${takeaway} (t ${P.t[takeaway].toFixed(2)}) top ${top} impact ${impact} a0-a1 ${a0}-${a1}  back ${sw.tempo.back.toFixed(2)} down ${sw.tempo.down.toFixed(2)}`);
const step = Math.max(1, Math.round(rate / 20));
let line = '';
for (let i = takeaway - Math.round(0.8 * rate); i <= takeaway + Math.round(0.3 * rate); i += step) {
  if (i < 0) continue;
  const dd = Math.hypot(S.rx[i] - px, S.ry[i] - py);
  line += `${((i - takeaway) / rate).toFixed(2)}:${dd.toFixed(3)}/${S.speed[i].toFixed(2)}  `;
}
console.log('  dt:disp/speed  ' + line);
