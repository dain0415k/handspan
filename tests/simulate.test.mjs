import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { replay, presses, LATE_MS } from '../src/simulate.js';
import { buildProfile } from '../src/profile.js';
import { optimize, nearestFree, layoutCost, costFunction } from '../src/optimizer.js';
import { makeHand, KEYS } from '../src/keyboard.js';
import { DEFAULT_LAYOUT } from '../src/game.js';

const sample = JSON.parse(fs.readFileSync(new URL('../samples/sample-recording.json', import.meta.url)));
const profile = buildProfile(sample.log, Object.keys(DEFAULT_LAYOUT));

test('presses pairs every key-down with its key-up', () => {
  const p = presses([{ action: 'a', type: 'down', t: 0 }, { action: 'a', type: 'down', t: 30 }, { action: 'a', type: 'up', t: 100 }]);
  assert.equal(p.length, 1);
  assert.equal(p[0].up - p[0].down, 100);
});

test('one finger cannot hold two keys at once', () => {
  const hand = makeHand({ side: 'left' });
  const log = [{ action: 'a', type: 'down', t: 0 }, { action: 'b', type: 'down', t: 10 }, { action: 'a', type: 'up', t: 400 }, { action: 'b', type: 'up', t: 410 }];
  // Q and A are both best on the pinky; with only the pinky allowed for both, b waits
  const r = replay(log, { a: 'KeyA', b: 'KeyQ' }, hand);
  const apart = replay(log, { a: 'KeyA', b: 'KeyF' }, hand);
  assert.ok(r.avgDelayMs > apart.avgDelayMs);
});

test('the fast cost function matches layoutCost', () => {
  for (const side of ['left', 'right']) {
    const r = optimize(profile, { side });
    assert.ok(Math.abs(costFunction(profile, r.hand)(r.layout) - r.detail.total) < 1e-6);
  }
});

test('on held-out play, Handspan presses land late less often than the nearest-free remap', () => {
  const mid = (sample.log[0].t + sample.log[sample.log.length - 1].t) / 2;
  const train = buildProfile(sample.log.filter((e) => e.t < mid), Object.keys(DEFAULT_LAYOUT));
  const testLog = sample.log.filter((e) => e.t >= mid);
  for (const side of ['left', 'right']) {
    const r = optimize(train, { side });
    const h0 = makeHand({ side });
    const base = replay(testLog, nearestFree(train, DEFAULT_LAYOUT, h0, KEYS), h0);
    const ours = replay(testLog, r.layout, r.hand);
    assert.ok(ours.lateShare < base.lateShare, `${side}: ${ours.lateShare} vs ${base.lateShare} (late = over ${LATE_MS} ms)`);
    assert.ok(ours.avgDelayMs < base.avgDelayMs);
    assert.equal(ours.unusable, 0);
  }
});
