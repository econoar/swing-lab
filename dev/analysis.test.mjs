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

test('a constant slow-motion factor rescales both times without changing the ratio', () => {
  const raw = example();
  const { tempo } = analyze(raw).swings[0];
  const adjusted = analyze(raw, { slowFactor: 4 }).swings[0].tempo;
  assert.equal(adjusted.back, tempo.back / 4);
  assert.equal(adjusted.down, tempo.down / 4);
  assert.equal(adjusted.ratio, tempo.ratio);
});
