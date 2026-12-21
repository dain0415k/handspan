import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fitStrength, describe } from '../src/calibrate.js';
import { STRENGTH, makeHand } from '../src/keyboard.js';
import { buildProfile } from '../src/profile.js';
import { optimize } from '../src/optimizer.js';
import { DEFAULT_LAYOUT } from '../src/game.js';

const series = (gap, n = 25, jitter = 0) => Array.from({ length: n }, (_, i) => i * gap + (i % 2 ? jitter : -jitter));

test('a typical hand keeps the textbook weights', () => {
  const taps = { index: series(160), middle: series(165), ring: series(176), pinky: series(184), thumb: series(168) };
  const { strength } = fitStrength(taps);
  for (const f of Object.keys(STRENGTH)) assert.ok(Math.abs(strength[f] / STRENGTH[f] - 1) < 0.1, f);
});

test('a slow, shaky ring finger gets a heavier weight and a sentence', () => {
  const taps = { index: series(160), middle: series(165), ring: series(330, 14, 60), pinky: series(184), thumb: series(168) };
  const { strength, report } = fitStrength(taps);
  assert.ok(strength.ring > STRENGTH.ring * 1.5);
  assert.equal(report.ring.note, 'slower than usual');
  assert.match(describe(report).join(' '), /ring finger tapped about [\d.]+(%| times) slower/);
});

test('a finger that cannot tap a rhythm is nearly switched off; an untested finger is left alone', () => {
  const { strength, report } = fitStrength({ index: series(160), middle: series(165), ring: [0], thumb: series(170) });
  assert.ok(strength.ring >= 4);
  assert.equal(report.ring.note, 'could not keep a rhythm');
  assert.equal(strength.pinky, STRENGTH.pinky);
});

test('learned weights change the layout: a weak ring finger gets less to do', () => {
  const sample = JSON.parse(fs.readFileSync(new URL('../samples/sample-recording.json', import.meta.url)));
  const profile = buildProfile(sample.log, Object.keys(DEFAULT_LAYOUT));
  const count = (r) => Object.values(r.detail.finger).filter((f) => f === 'ring').length;
  const base = optimize(profile, { side: 'left' });
  const { strength } = fitStrength({ index: series(160), middle: series(165), ring: series(420, 12, 80), pinky: series(184), thumb: series(168) });
  const tuned = optimize(profile, { side: 'left', strength });
  assert.ok(count(tuned) < count(base), `ring actions ${count(base)} -> ${count(tuned)}`);
  assert.equal(makeHand({ side: 'left', strength }).strength.ring, strength.ring);
});
