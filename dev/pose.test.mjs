import test from 'node:test';
import assert from 'node:assert/strict';
import { FrameSource, probeFps, track } from '../docs/js/pose.js';

function fakeVideo() {
  const video = new EventTarget();
  const source = Object.assign(Object.create(FrameSource.prototype), {
    video, useRvfc: true, misses: 0, canvas: {}, ctx: { drawImage() { video.draws++; } },
  });
  Object.assign(video, {
    duration: 3, readyState: 2, draws: 0,
    requestVideoFrameCallback(fn) { video.callback = fn; return 7; },
    cancelVideoFrameCallback(id) { assert.equal(id, 7); video.callback = null; },
  });
  return { video, source };
}

test('a complete seek draws once and releases the video callback', async () => {
  const { video, source } = fakeVideo();
  const grab = source.grab(1);
  video.callback();
  video.dispatchEvent(new Event('seeked'));
  await grab;
  assert.equal(video.draws, 1);
  assert.equal(video.callback, null);
});

test('stalled seek never turns the preceding image into a new frame', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { source, video } = fakeVideo();
  const grab = source.grab(1);
  t.mock.timers.tick(3000);
  await assert.rejects(grab, { code: 'seek' });
  assert.equal(video.draws, 0);
  assert.equal(video.callback, null);
});

test('cancel and decode failure clean up a pending seek', async () => {
  for (const stop of [true, false]) {
    const { source, video } = fakeVideo();
    const ctl = new AbortController();
    const grab = source.grab(1, ctl.signal);
    if (stop) ctl.abort();
    else video.dispatchEvent(new Event('error'));
    await assert.rejects(grab, stop ? { name: 'AbortError' } : { code: 'seek' });
    assert.equal(video.callback, null);
    assert.equal(video.draws, 0);
  }
});

test('cancelling a frame rate probe pauses playback and releases the callback', async () => {
  const { video } = fakeVideo();
  video.play = async () => {};
  video.pause = () => { video.paused = true; };
  const ctl = new AbortController();
  const probe = probeFps(video, ctl.signal);
  ctl.abort();
  await assert.rejects(probe, { name: 'AbortError' });
  assert.equal(video.callback, null);
  assert.ok(video.paused);
});

test('a retry uses increasing timestamps even after cancellation on the last frame', async () => {
  const times = [0, 0.04], source = { grab: async () => ({}) };
  const ctl = new AbortController();
  const stamps = [];
  const entry = { base: 0, delegate: 'CPU', lm: { detectForVideo(_, ts) { stamps.push(ts); return {}; } } };
  await assert.rejects(track({ source, entry, times, signal: ctl.signal, onFrame(i) {
    if (i === 1) ctl.abort();
  } }), { name: 'AbortError' });
  await track({ source, entry, times });
  assert.deepEqual(stamps, [1, 41, 42, 82]);
});

test('a failed GPU detection retries on CPU without a second download', async () => {
  let closed = 0;
  const entry = {
    base: 0, delegate: 'GPU',
    lm: { detectForVideo() { throw new Error('lost context'); }, close() { closed++; } },
    async make(delegate) {
      assert.equal(delegate, 'CPU');
      return { detectForVideo() { return {}; } };
    },
  };
  const result = await track({ source: { grab: async () => ({}) }, entry, times: [0, 0.1] });
  assert.equal(closed, 1);
  assert.equal(entry.delegate, 'CPU');
  assert.equal(result.length, 2);
});
