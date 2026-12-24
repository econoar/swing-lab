import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { diagnose, prioritise, summarise } from '../docs/js/coach.js';
import { analyze } from '../docs/js/analysis.js';
import { unpack } from '../docs/js/example.js';

const raw = unpack(JSON.parse(fs.readFileSync(new URL('../docs/example.json', import.meta.url))));
const swing = opts => analyze(raw, opts).swings[0];
const sw = swing();
// Clearly inside every published mark unless a test says otherwise.
function check({ top = 0, impact = 4, ...changes } = {}, sample = sw) {
  const pct = inches => inches / sample.units.inches(1);
  const hips = { top: pct(top), impact: pct(impact), trailMoved: true };
  return diagnose({ ...sample.m, drift: 0, hips, ...changes }, sample.units, sample.say);
}
const flags = findings => findings.filter(f => f.status === 'watch' || f.status === 'work').map(f => f.id);

test('benchmark comparisons use inches, independent of preferred height and display units', () => {
  for (const sample of [sw, swing({ units: 'cm', heightCm: 160 }), swing({ heightCm: 200 })]) {
    assert.deepEqual(flags(check({ top: -1.8, impact: 3 }, sample)), []);
    assert.deepEqual(flags(check({ top: -2, impact: 6 }, sample)), ['sway']);
    assert.deepEqual(flags(check({ impact: 2.5 }, sample)), ['shift']);
    assert.deepEqual(flags(check({ impact: 6.5 }, sample)), ['shift']);
    assert.deepEqual(flags(check({ view: 'dtl', impact: 2 }, sample)), []);
    assert.deepEqual(flags(check({ view: 'dtl', impact: 2.5 }, sample)), ['earlyExt']);
  }
});

test('uncertain comparisons stay neutral, including rotation around a stable trail side', () => {
  for (const guard of [{ shaky: true }, { offSquare: 40 }, { tempo: { ratio: 2, unreal: 'fast' } }, { tempo: { ratio: 3, unreal: 'slow' } }]) {
    for (const view of ['fo', 'dtl']) {
      const doubtful = check({ view, top: -3, impact: 2, spine: { address: 30, top: -15 }, ...guard });
      assert.ok(doubtful.every(f => f.status === 'reference' || f.id === 'tempo'));
      assert.ok(doubtful.some(f => /no verdict/i.test(f.saw)));
    }
  }
  // foot drift widens the band that gets no verdict, in both directions
  const drifting = check({ top: -3, impact: 2, drift: 4 });
  assert.ok(drifting.filter(f => f.id === 'sway' || f.id === 'shift').every(f => f.status === 'reference'));
  assert.deepEqual(flags(check({ hips: { top: -6, impact: 6, trailMoved: false } })), []);
});

test('measurements without a published mark never get a verdict, however extreme', () => {
  const extreme = {
    tempo: { ratio: 1.1 }, stance: 3, head: { seen: true, upImpact: 9, sideImpact: 8 }, finish: { hips: -20 },
    knee: { trail0: 150, trailTop: 180, lead0: 150, leadSeen: true }, spine: { address: 70, top: 10 },
  };
  const sourced = ['sway', 'reverse', 'shift', 'earlyExt'];
  for (const view of ['fo', 'dtl']) {
    const rest = check({ view, ...extreme }).filter(f => !sourced.includes(f.id));
    assert.ok(rest.length >= 4);
    assert.ok(rest.every(f => f.status === 'reference'), view);
  }
});

test('leaning toward the target is flagged, away is good, and near upright gets no verdict', () => {
  const status = top => check({ spine: { top } }).find(f => f.id === 'reverse').status;
  assert.deepEqual([-15, -3, -2, 0, 2, 3, 15].map(status),
    ['watch', 'watch', 'reference', 'reference', 'reference', 'good', 'good']);
  assert.equal(prioritise(check({ spine: { top: -10 } }), 'slice').first.id, 'reverse');
});

test('praise needs the value clearly inside the published mark', () => {
  const status = (id, changes) => check(changes).find(f => f.id === id).status;
  assert.equal(status('sway', { top: 0 }), 'good');
  assert.equal(status('sway', { top: -1.7, drift: 1 }), 'reference');
  assert.equal(status('shift', { impact: 4.5 }), 'good');
  assert.equal(status('shift', { impact: 3.1, drift: 1 }), 'reference');
  assert.equal(status('earlyExt', { view: 'dtl', impact: 1 }), 'good');
  assert.equal(status('earlyExt', { view: 'dtl', impact: 1.9, drift: 1 }), 'reference');
  const plan = prioritise(check({ top: -3 }));
  assert.ok(plan.good.length && !plan.good.includes(plan.first));
  assert.match(summarise(sw, plan), /Going well/);
});

test('every practice prompt has evidence, a possible cost and cause, two drills and a target', () => {
  const findings = [...check({ top: -3, impact: 1, spine: { top: -10 } }), ...check({ impact: 8 }), ...check({ view: 'dtl' })];
  const prompts = findings.filter(f => f.status === 'watch');
  assert.equal(prompts.length, 5);
  for (const f of prompts) {
    assert.ok(f.show && f.at && f.saw && f.cost && f.why && f.home.how && f.range.how && f.rows[0].value);
    assert.match(f.done, /\d/);
  }
});

test('chronology wins by default and only a flagged match may override it', () => {
  const f = check({ top: -3, impact: 1 });
  f.find(item => item.id === 'shift').status = 'work';
  assert.equal(prioritise(f).first.id, 'sway');
  assert.equal(prioritise(f, 'fat').first.id, 'shift');
  assert.equal(prioritise(f, 'slice').first.id, 'sway');
  assert.equal(prioritise(check(), 'slice').first, null);
});

test('unavailable values never leak into share text or claim an accuracy margin', () => {
  const f = check({ graded: false, ungraded: 'moving' });
  const text = summarise({ ...sw, m: { ...sw.m, graded: false } }, prioritise(f));
  assert.ok(f.every(item => !item.rows.length));
  assert.doesNotMatch(text, /to 1|\d+ in\b|good to about|NaN|undefined/i);
});
