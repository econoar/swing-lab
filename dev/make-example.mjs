// Builds docs/example.json (pose landmarks only, no video) from a saved track.
import fs from 'node:fs';
import { analyze } from '../docs/js/analysis.js';
const [file, out] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(file, 'utf8'));
const r = analyze({ frames: d.frames, width: d.width, height: d.height }, {});
const sw = r.swings[0], rate = r.P.rate;
const a = Math.max(0, sw.idx.takeaway - Math.round(1.0 * rate)), b = Math.min(d.frames.length - 1, sw.idx.finish + Math.round(0.7 * rate));
const fr = d.frames.slice(a, b + 1);
const lm = fr.map(f => { const o = []; for (let k = 0; k < 33; k++) o.push(Math.round(f.lm[k*4]*1e4), Math.round(f.lm[k*4+1]*1e4), Math.round(f.lm[k*4+2]*1e3), Math.round(f.lm[k*4+3]*100)); return o; });
const wl = fr.map(f => { const o = []; for (let k = 0; k < 33; k++) o.push(Math.round(f.wl[k*4]*1e3), Math.round(f.wl[k*4+1]*1e3), Math.round(f.wl[k*4+2]*1e3)); return o; });
const obj = { width: d.width, height: d.height, rate: +rate.toFixed(3), t0: 0.5 / rate, lm, wl };
fs.writeFileSync(out, JSON.stringify(obj));
console.log('frames', fr.length, 'bytes', fs.statSync(out).size);
