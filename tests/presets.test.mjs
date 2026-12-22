import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS } from '../src/presets.js';
import { parseDescription } from '../src/profile.js';
import { optimize } from '../src/optimizer.js';

test('every game preset parses and fits either hand', () => {
  for (const [id, p] of Object.entries(PRESETS)) {
    const { profile, defaults, errors } = parseDescription(p.text);
    assert.deepEqual(errors, [], id);
    const keys = Object.values(defaults);
    assert.equal(new Set(keys).size, keys.length, `${id}: two actions share a key`);
    for (const side of ['left', 'right']) {
      const r = optimize(profile, { side });
      assert.ok(r && Number.isFinite(r.detail.total), `${id} ${side}`);
      assert.equal(r.detail.sameFingerChords, 0, `${id} ${side}: keys held together share a finger`);
    }
  }
});
