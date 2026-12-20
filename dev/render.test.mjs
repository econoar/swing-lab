import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { unpack } from '../docs/js/example.js';
import { analyze } from '../docs/js/analysis.js';
import { drawStage, fitView, golferBox } from '../docs/js/render.js';

const raw = unpack(JSON.parse(fs.readFileSync(new URL('../docs/example.json', import.meta.url))));

// Exercise drawing and caption logic. No pixel or browser rendering assertions here.
const ctx = new Proxy({ measureText: s => ({ width: s.length * 8 }) }, {
  get: (obj, key) => obj[key] ?? ((...args) => {
    for (const a of args) if (typeof a === 'number') assert.ok(Number.isFinite(a), String(key));
  }),
});
const draw = (P, sw, f, id, status) => drawStage(ctx, P, sw, f, {
  w: 390, h: 300, vp: fitView(golferBox(P, sw), 390 / 300), head: true, focus: { id, status },
});

test('all example observations have usable captions at their measured moment', () => {
  const { P, swings: [sw] } = analyze(raw);
  for (const item of sw.findings) {
    const i = item.at === 'address' ? sw.key.address.i : sw.idx[item.at];
    const caption = draw(P, sw, i, item.show, item.status);
    assert.ok(caption, item.id);
    assert.doesNotMatch(caption, /NaN|undefined|Infinity/);
    if (item.id === 'sway' || item.id === 'shift') assert.ok(caption.includes(item.rows[0].value));
  }
});

test('unavailable observations and missing frames have no evidence caption', () => {
  const { P, swings: [sw] } = analyze(raw);
  assert.equal(draw(P, sw, sw.idx.top, 'sway', 'info'), '');
  P.ok[sw.idx.top] = 0;
  assert.equal(draw(P, sw, sw.idx.top, 'sway', 'watch'), '');
});
