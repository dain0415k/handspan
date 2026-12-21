import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeHand, movementClusters, KEYS } from '../src/keyboard.js';
import { buildProfile, parseDescription, pairKey, codeFor } from '../src/profile.js';
import { optimize, layoutCost, nearestFree } from '../src/optimizer.js';
import { toAutoHotkey, ahkKey } from '../src/export.js';
import { newGame, step, DEFAULT_LAYOUT } from '../src/game.js';

const sample = JSON.parse(fs.readFileSync(new URL('../samples/sample-recording.json', import.meta.url)));
const profile = buildProfile(sample.log, Object.keys(DEFAULT_LAYOUT));

test('hand zones: the left hand reaches WASD but not J; the right hand the opposite', () => {
  const L = makeHand({ side: 'left' });
  const R = makeHand({ side: 'right' });
  assert.ok(L.keys.KeyW && L.keys.KeyA && !L.keys.KeyJ);
  assert.ok(R.keys.KeyJ && R.keys.KeyL && !R.keys.KeyA);
  assert.equal(L.keys.KeyF.best.finger, 'index');
  assert.equal(L.keys.Space.best.finger, 'thumb');
  assert.ok(L.keys.KeyA.best.effort > L.keys.KeyF.best.effort, 'the pinky costs more than the index finger');
});

test('avoiding the pinky and limiting reach remove keys', () => {
  const all = Object.keys(makeHand({ side: 'left' }).keys).length;
  const short = Object.keys(makeHand({ side: 'left', maxReach: 1.2 }).keys).length;
  assert.ok(short < all);
  const noPinky = makeHand({ side: 'left', avoidPinky: true });
  assert.ok(Object.values(noPinky.keys).every((k) => k.best.finger !== 'pinky'));
});

test('movement clusters include WASD for the left hand and IJKL for the right', () => {
  const has = (list, s) => list.some((c) => c.up === s[0] && c.left === s[1] && c.down === s[2] && c.right === s[3]);
  assert.ok(has(movementClusters(makeHand({ side: 'left' })), ['KeyW', 'KeyA', 'KeyS', 'KeyD']));
  assert.ok(has(movementClusters(makeHand({ side: 'right' })), ['KeyI', 'KeyJ', 'KeyK', 'KeyL']));
});

test('profile counts presses, holds and chords from a recording', () => {
  const log = [
    { action: 'up', type: 'down', t: 0 },
    { action: 'attack', type: 'down', t: 100 },
    { action: 'attack', type: 'up', t: 150 },
    { action: 'attack', type: 'down', t: 300 },
    { action: 'attack', type: 'up', t: 350 },
    { action: 'up', type: 'up', t: 60000 },
  ];
  const p = buildProfile(log);
  assert.equal(Math.round(p.actions.attack.presses), 2);
  assert.equal(Math.round(p.actions.attack.mash), 1);
  assert.equal(Math.round(p.actions.up.holdSec), 60);
  assert.equal(Math.round(p.together[pairKey('attack', 'up')]), 2);
  assert.equal(Math.round(p.quick[pairKey('attack', 'up')]), 1);
});

test('the description format builds a profile and catches mistakes', () => {
  const { profile: p, defaults, errors } = parseDescription('Move = WASD\nJump = Space, often, with Move\nFire = J, constant, mash\nBlock = Q, hold, with Fire\nOops = ZZ');
  assert.equal(defaults.up, 'KeyW');
  assert.equal(defaults.Jump, 'Space');
  assert.ok(p.actions.Block.holdSec > p.actions.Fire.holdSec * 0);
  assert.ok(p.together[pairKey('Block', 'Fire')] > 0);
  assert.ok(p.together[pairKey('Jump', 'up')] > 0);
  assert.equal(errors.length, 1);
  assert.equal(codeFor(';'), 'Semicolon');
});

for (const side of ['left', 'right']) {
  test(`one-handed layout for the ${side} hand: every key reachable, no key used twice, and better than moving keys by hand`, () => {
    const r = optimize(profile, { side });
    const codes = Object.values(r.layout);
    assert.equal(new Set(codes).size, codes.length);
    for (const c of codes) assert.ok(r.hand.keys[c], `${c} is reachable`);
    const h0 = makeHand({ side });
    const manual = nearestFree(profile, DEFAULT_LAYOUT, h0, KEYS);
    const before = layoutCost(profile, h0, manual);
    assert.ok(r.detail.total < before.total * 0.7, `${r.detail.total.toFixed(0)} vs ${before.total.toFixed(0)}`);
    assert.ok(r.detail.sameFingerChords < before.sameFingerChords);
    assert.notEqual(r.detail.finger.attack, r.detail.finger.shield, 'attack and shield are held together, so they get different fingers');
  });
}

test('the default two-handed layout is not playable with one hand', () => {
  const c = layoutCost(profile, makeHand({ side: 'left' }), DEFAULT_LAYOUT);
  assert.equal(c.total, Infinity);
  assert.ok(c.unreachable.includes('attack'));
});

test('locked keys stay where they are', () => {
  const r = optimize(profile, { side: 'left', keep: { potion: 'KeyQ' } });
  assert.equal(r.layout.potion, 'KeyQ');
});

test('AutoHotkey export remaps new keys to the game keys and switches off old ones', () => {
  const r = optimize(profile, { side: 'left' });
  const script = toAutoHotkey(r.layout, DEFAULT_LAYOUT, { attack: 'Attack' });
  assert.match(script, /#Requires AutoHotkey v2.0/);
  assert.match(script, new RegExp(`^${ahkKey(r.layout.attack)}::j `, 'm'));
  assert.match(script, /^j::return$/m);
  assert.equal(ahkKey('Semicolon'), 'SC027');
});

test('the test game is deterministic and attacking defeats enemies', () => {
  const run = () => {
    const g = newGame(5);
    for (let i = 0; i < 600; i++) step(g, 1 / 60, new Set(['shield']), new Set(i % 12 === 0 ? ['attack'] : []));
    return g;
  };
  const a = run();
  const b = run();
  assert.equal(a.score, b.score);
  assert.ok(a.time > 9.9);
  assert.ok(a.kills > 0, 'standing still with the shield up and attacking defeats enemies');
});
