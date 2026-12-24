import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { unpack } from '../docs/js/example.js';
import { analyze, locate } from '../docs/js/analysis.js';
import { prioritise } from '../docs/js/coach.js';

const packed = JSON.parse(fs.readFileSync(new URL('../docs/example.json', import.meta.url)));
const example = () => unpack(packed);

test('example retains its hand, view and event order at 60 and 30 samples per second', () => {
  for (const step of [1, 2]) {
    const raw = example();
    raw.frames = raw.frames.filter((_, i) => i % step === 0);
    const { ok, swings } = analyze(raw);
    assert.ok(ok);
    assert.equal(swings.length, 1);
    const [sw] = swings;
    assert.equal(sw.view, 'fo');
    assert.equal(sw.hand, 'R');
    const { a0, a1, takeaway, top, impact, finish } = sw.idx;
    assert.ok(a0 < a1 && a1 <= takeaway && takeaway < top && top < impact && impact < finish);
    assert.ok(Math.abs(top * step - 96) <= 2);
    assert.ok(Math.abs(impact * step - 111) <= 2);
    assert.equal(prioritise(sw.findings, null, sw).first.id, 'sway');
    const [window] = locate(raw).swings;
    assert.ok(window.from <= sw.time.takeaway && window.to >= sw.time.impact);
  }
});

test('stationary golfer and empty track do not yield a swing', () => {
  const raw = example();
  raw.frames = raw.frames.map(({ t }) => ({ ...raw.frames[0], t }));
  assert.equal(analyze(raw).reason, 'noswing');
  assert.equal(analyze({ ...raw, frames: [] }).reason, 'lost');
});

test('constant slow motion preserves the swing in real time across playback rates', () => {
  const raw = example();
  const [original] = analyze(raw).swings;
  for (const slowFactor of [2, 4, 8]) for (const rate of [24, 30, 60]) {
    const frames = Array.from({ length: Math.floor(raw.frames.length * rate * slowFactor / 60) },
      (_, i) => ({ ...raw.frames[Math.floor(i * 60 / rate / slowFactor)], t: i / rate }));
    const result = analyze({ ...raw, frames }, { slowFactor });
    assert.ok(result.ok, `${slowFactor}× at ${rate} fps`);
    const [sw] = result.swings;
    assert.ok(Math.abs(sw.tempo.back - original.tempo.back) < 0.04);
    assert.ok(Math.abs(sw.tempo.down - original.tempo.down) < 0.02);
    assert.ok(Math.abs(sw.m.hips.top - original.m.hips.top) < 0.3);
    assert.equal(prioritise(sw.findings).first.id, 'sway');
  }
});

test('a late start and a clip ending at the bottom cannot produce coaching', () => {
  const raw = example();
  assert.equal(analyze({ ...raw, frames: raw.frames.slice(83) }).reason, 'late');
  assert.equal(analyze({ ...raw, frames: raw.frames.slice(0, 109) }).reason, 'incomplete');
  const [cut] = analyze({ ...raw, frames: raw.frames.slice(0, 131) }).swings;
  assert.equal(cut.time.finish, null);
  assert.equal(cut.m.finish, null);
});

test('do not fill in missing events, hidden hands or cropped feet', () => {
  for (const [from, to] of [[90, 101], [84, 99], [107, 115], [115, 123]]) {
    const raw = example();
    for (let i = from; i <= to; i++) raw.frames[i].lm = raw.frames[i].wl = null;
    assert.equal(analyze(raw).ok, false);
  }
  for (const [points, component, value] of [[[15,16], 3, 0], [[27,28], 1, 1.1], [[23], 0, NaN]]) {
    const raw = example();
    for (const k of points) raw.frames[96].lm[4 * k + component] = value;
    assert.equal(analyze(raw).ok, false);
  }
});

test('fallback on missing world data and reject broken media timestamps', () => {
  const raw = example();
  raw.frames[30].wl = null;
  const result = analyze(raw);
  assert.ok(result.ok);
  assert.equal(result.P.hasWorld, false);
  raw.frames[30].t = raw.frames[29].t;
  assert.equal(analyze(raw).reason, 'format');
});

test('a pan after the top invalidates positions and timing', () => {
  const raw = example();
  for (const { lm } of raw.frames.slice(103)) for (let k = 0; k < 33; k++) lm[k * 4] += 0.10;
  const [sw] = analyze(raw).swings;
  assert.equal(sw.m.ungraded, 'moving');
  assert.ok(sw.findings.every(f => f.status === 'info'));
  assert.equal(prioritise(sw.findings, null, sw).first, null);
});

test('conflicting view geometry cannot switch the golfer into a different diagnosis', () => {
  const raw = example();
  for (const { wl } of raw.frames) for (let i = 0; i < wl.length; i += 4) {
    [wl[i], wl[i + 2]] = [wl[i + 2], -wl[i]];
  }
  const [sw] = analyze(raw).swings;
  assert.equal(sw.m.ungraded, 'unclear');
  assert.equal(prioritise(sw.findings, null, sw).first, null);
});

test('mirroring with swapped labels and saved hand preserves the direction of hip motion', () => {
  const raw = example();
  const original = analyze(raw).swings[0];
  for (const { lm, wl } of raw.frames) for (const a of [lm, wl]) {
    for (let i = 0; i < a.length; i += 4) a[i] = (a === lm ? 1 : 0) - a[i];
    for (let k = 7; k < 33; k += 2) for (let j = k * 4; j < k * 4 + 4; j++) {
      [a[j], a[j + 4]] = [a[j + 4], a[j]];
    }
  }
  const [sw] = analyze(raw, { hand: 'R' }).swings;
  assert.equal(sw.say.lead, 'front');
  assert.equal(sw.dir, -original.dir);
  assert.ok(Math.abs(sw.m.hips.top - original.m.hips.top) < 0.01);
  assert.ok(Math.abs(sw.m.hips.impact - original.m.hips.impact) < 0.01);
  assert.match(sw.notes.join(' '), /mirrored/);
});

test('a saved hand conflicting with the clip cannot give a wrong-side drill', () => {
  const [sw] = analyze(example(), { hand: 'L' }).swings;
  const first = prioritise(sw.findings).first;
  assert.doesNotMatch(first.home.how + first.saw, /left|right/i);
});

test('a hidden finish hip invalidates only the finish measurement', () => {
  const raw = example();
  raw.frames[135].lm[23 * 4 + 3] = 0.1;
  const [sw] = analyze(raw).swings;
  assert.equal(sw.m.finish, null);
  assert.equal(sw.findings.find(f => f.id === 'finish').status, 'info');
  assert.equal(prioritise(sw.findings).first.id, 'sway');
});

test('synthetic narrow profile needs a visible facing cue', () => {
  const raw = example();
  for (const { lm, wl } of raw.frames) {
    for (const i of [11, 23]) {
      const x = 0.5 * (lm[i * 4] + lm[i * 4 + 4]);
      lm[i * 4] = lm[i * 4 + 4] = x;
    }
    for (let i = 0; i < wl.length; i += 4) [wl[i], wl[i + 2]] = [wl[i + 2], -wl[i]];
    for (const i of [0, 7, 8, 29, 30, 31, 32]) lm[i * 4 + 3] = 0.01;
  }
  const [sw] = analyze(raw).swings;
  assert.equal(sw.view, 'dtl');
  assert.equal(sw.m.ungraded, 'unclear');
  for (const { lm } of raw.frames) {
    lm[30 * 4 + 3] = lm[32 * 4 + 3] = 1;
    lm[32 * 4] = lm[30 * 4] + 0.04;
  }
  const [visible] = analyze(raw).swings;
  assert.ok(visible.m.graded);
  assert.equal(visible.dir, 1);
  assert.equal(visible.findings.find(f => f.id === 'level').status, 'info');
});

test('suspect playback speed withholds every verdict until it can be corrected', () => {
  const raw = example();
  for (const frame of raw.frames) frame.t *= 2;
  const [uncertain] = analyze(raw).swings;
  assert.equal(uncertain.m.tempo.unreal, 'slow');
  assert.ok(uncertain.findings.every(f => f.status === 'reference' || f.status === 'info'));
  const [corrected] = analyze(raw, { slowFactor: 2 }).swings;
  assert.equal(prioritise(corrected.findings).first.id, 'sway');
  assert.equal(corrected.findings.find(f => f.id === 'tempo').rows.length, 1);
});

test('a downswing slower than the backswing gets no verdict', () => {
  const raw = example();
  const { top } = analyze(raw).swings[0].idx;
  // slow the clip down from the top onward, as phone slow-motion edits do
  let t = 0;
  const step = 1 / 60;
  raw.frames.forEach((f, i) => { if (i) t += i > top ? step * 0.95 : step * 0.38; f.t = t; });
  const [sw] = analyze(raw).swings;
  assert.ok(sw.tempo.ratio <= 1);
  assert.ok(sw.m.tempo.unreal);
  assert.ok(sw.findings.every(f => f.status === 'reference' || f.status === 'info'));
});

test('multiple swings keep distinct windows and the second survives a gap in the first', () => {
  const raw = example();
  const n = raw.frames.length;
  raw.frames = [...raw.frames, ...raw.frames].map((f, i) => ({ ...f, t: i / 60 }));
  const { swings } = locate(raw);
  assert.equal(swings.length, 2);
  assert.ok(swings[0].to < swings[1].top);
  const second = analyze(raw, { near: swings[1].impact });
  assert.equal(second.swings.length, 1);
  assert.equal(second.swings[0].idx.impact, n + 111);
  raw.frames[96].lm = null;
  const remaining = analyze(raw);
  assert.equal(remaining.swings.length, 1);
  assert.equal(remaining.swings[0].idx.impact, n + 111);
});

// The hands blur just after the bottom of the swing. One unseen stretch there must
// not discard a swing whose follow-through shows the hands again.
const hideHands = (raw, from, to) => ({
  ...raw,
  frames: raw.frames.map((f, i) => {
    if (i < from || i > to) return f;
    const lm = Float32Array.from(f.lm);
    lm[15 * 4 + 3] = lm[16 * 4 + 3] = 0.1;
    return { ...f, lm };
  }),
});

test('blurred hands just after impact do not reject a swing with a visible follow-through', () => {
  const raw = example();
  const [original] = analyze(raw).swings;
  const { impact } = original.idx;
  const result = analyze(hideHands(raw, impact + 1, impact + 12));
  assert.ok(result.ok, result.reason);
  assert.equal(result.swings[0].idx.impact, impact);
  assert.equal(prioritise(result.swings[0].findings).first.id, 'sway');
});

test('a follow-through that never shows the hands is still rejected', () => {
  const raw = example();
  const { impact } = analyze(raw).swings[0].idx;
  assert.equal(analyze(hideHands(raw, impact + 1, raw.frames.length - 1)).reason, 'gap');
});
