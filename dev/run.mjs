// usage: node dev/run.mjs <dump.json> [jsonOpts]   — run the analysis on a saved pose track
// opts: anything analyze() takes, plus locate (list swings), slice ([from, to] frames), miss, summary
import fs from 'node:fs';
import { unpack } from '../docs/js/example.js';
import { analyze, locate } from '../docs/js/analysis.js';
import { prioritise, summarise } from '../docs/js/coach.js';
const [file, optsJson] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(file, 'utf8'));
const raw = d.frames ? d : unpack(d);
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
  console.log(`    frames: setup ${sw.idx.a0}-${sw.idx.a1}  takeaway ${sw.idx.takeaway}  top ${sw.idx.top}  impact ${sw.idx.impact}  finish ${sw.idx.finish}  hold ${sw.idx.hold}  | tempo ${sw.tempo.ratio.toFixed(2)} (${sw.tempo.back.toFixed(2)}/${sw.tempo.down.toFixed(2)})`);
  const plan = prioritise(sw.findings, opts.miss, sw);
  const tag = (f) => (f === plan.first ? 'FIRST' : f.status).padEnd(5);
  for (const f of sw.findings) console.log(`    [${tag(f)}] ${f.name.padEnd(44)} ${f.rows.map((x) => x.value).join(' | ')}${f.tie ? '  (tied)' : ''}`);
  if (plan.first) console.log(`    why first: ${plan.reason}`);
  if (plan.missNote) console.log(`    miss: ${plan.missNote}`);
  for (const n of sw.notes) console.log('    note:', n);
  if (opts.detail) for (const f of sw.findings) console.log('\n' + [f.name, f.saw, f.cost, f.why, f.home && `HOME ${f.home.name}: ${f.home.how}`, f.range && `RANGE ${f.range.name}: ${f.range.how}`, f.done, f.tie].filter(Boolean).join('\n  '));
  if (opts.summary) console.log('\n' + summarise(sw, plan));
}
