// usage: node dev/run.mjs <dump.json> [jsonOpts]   — run the analysis on a saved pose track
import fs from 'node:fs';
import { analyze, locate, summarize } from '../docs/js/analysis.js';
const [file, optsJson] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(file, 'utf8'));
const raw = { frames: d.frames.map(f => ({ t: f.t, lm: f.lm, wl: f.wl })), width: d.width, height: d.height };
const opts = optsJson ? JSON.parse(optsJson) : {};
if (opts.slice) raw.frames = raw.frames.slice(opts.slice[0], opts.slice[1] + 1);
if (opts.locate) {
  const r = locate(raw);
  console.log('tracked', r.tracked.toFixed(2));
  for (const s of r.swings) console.log(`  swing: window ${s.from.toFixed(2)}–${s.to.toFixed(2)}  top ${s.top.toFixed(2)}  impact ${s.impact.toFixed(2)}  address ${s.addressSeen}  k ${s.k.toFixed(2)}`);
  process.exit(0);
}
const r = analyze(raw, opts);
if (!r.ok) { console.log('FAILED', r.reason, r.tracked); process.exit(0); }
for (const sw of r.swings) {
  const P = r.P;
  console.log(`--- ${file.split('/').pop()}  rate ${P.rate.toFixed(1)}  view ${sw.view} (yaw ${sw.yaw.toFixed(0)}°, width ${sw.widthRatio.toFixed(2)})  hand ${sw.hand}  dir ${sw.dir}  bodyPx ${sw.bodyPx.toFixed(0)} of ${P.H}  drift ${sw.drift.toFixed(2)}%${sw.shaky ? ' SHAKY' : ''}`);
  console.log(`    frames: addr ${sw.idx.a0}-${sw.idx.a1}  takeaway ${sw.idx.takeaway}  top ${sw.idx.top}  impact ${sw.idx.impact}  finish ${sw.idx.finish}  | t: ${sw.time.takeaway.toFixed(2)} ${sw.time.top.toFixed(2)} ${sw.time.impact.toFixed(3)} ${sw.time.finish.toFixed(2)}`);
  if (sw.turn) console.log(`    turn: shoulders ${sw.turn.shoulders.toFixed(0)}°  hips ${sw.turn.hips.toFixed(0)}°`);
  for (const c of sw.checks) console.log(`    [${c.status.padEnd(5)}] ${c.title.padEnd(24)} ${c.value.padEnd(12)} ${c.detail}`);
  for (const n of sw.notes) console.log('    note:', n);
  if (opts.summary) console.log(summarize(sw));
}
