// Finds a one-handed key layout that fits how this player actually plays.
// The cost model sums, per minute of play:
//   press effort   how hard each key is to reach, times how often it is pressed
//   hold effort    holding a key down with a weak finger is tiring
//   mash effort    rapid repeats on a weak finger are slow
//   chord clashes  two actions held together on the same finger can't both be pressed
//   roll clashes   two actions pressed in quick succession on the same finger are slow
// The search tries each resting position and each WASD-style movement cluster that fits
// the hand, then improves the other actions with simulated annealing.

import { makeHand, movementClusters } from './keyboard.js';
import { MOVE, pairKey } from './profile.js';

export const W = { press: 1, hold: 0.35, mash: 0.8, chord: 5, chordStrain: 0.6, roll: 2.5 };

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const fingerName = (f) => (f === 'thumb' ? 'thumb' : `${f} finger`);

const ADJ = new Set(['pinky|ring', 'middle|ring']); // tendons are linked; pressing both is a strain

function pairsOf(map) {
  return Object.entries(map)
    .map(([k, n]) => {
      const [a, b] = k.split('|');
      return { a, b, n };
    })
    .filter((p) => p.n > 0);
}

// Cost of one layout ({ action: code }) for a hand. Unreachable keys cost Infinity.
export function layoutCost(profile, hand, layout) {
  const out = { press: 0, hold: 0, mash: 0, chord: 0, roll: 0, sameFingerChords: 0, unreachable: [] };
  const finger = {};
  for (const [a, s] of Object.entries(profile.actions)) {
    const k = hand.keys[layout[a]];
    if (!k) {
      out.unreachable.push(a);
      continue;
    }
    finger[a] = k.best.finger;
    out.press += W.press * s.presses * k.best.effort;
    out.hold += W.hold * s.holdSec * k.best.effort;
    out.mash += W.mash * s.mash * k.best.effort;
  }
  if (out.unreachable.length) return { ...out, total: Infinity, finger };
  for (const { a, b, n } of pairsOf(profile.together)) {
    if (!(a in finger) || !(b in finger)) continue;
    const fa = finger[a];
    const fb = finger[b];
    if (fa === fb) {
      // one of the two must move to its second-best finger, and it is still awkward
      const alt = (x) => {
        const o = hand.keys[layout[x]].options.find((op) => op.finger !== fa);
        return o ? o.effort - hand.keys[layout[x]].best.effort : 3;
      };
      out.chord += n * (W.chord + Math.min(alt(a), alt(b)));
      out.sameFingerChords += n;
    } else if (ADJ.has([fa, fb].sort().join('|'))) {
      out.chord += n * W.chordStrain;
    }
  }
  for (const { a, b, n } of pairsOf(profile.quick)) {
    if (finger[a] && finger[a] === finger[b] && layout[a] !== layout[b]) out.roll += W.roll * n;
  }
  out.total = out.press + out.hold + out.mash + out.chord + out.roll;
  return { ...out, finger };
}

function importance(profile, a) {
  const s = profile.actions[a];
  let t = 0;
  for (const [k, n] of Object.entries(profile.together)) if (k.split('|').includes(a)) t += n;
  return s.presses + s.holdSec * 0.5 + s.mash + t;
}

// The same total as layoutCost, but with the profile's pairs and the hand's key efforts
// looked up once, so the search can try many more layouts in the same time.
export function costFunction(profile, hand) {
  const acts = Object.entries(profile.actions).map(([a, s]) => ({ a, w: W.press * s.presses + W.hold * s.holdSec + W.mash * s.mash }));
  const together = pairsOf(profile.together);
  const quick = pairsOf(profile.quick);
  const keys = hand.keys;
  const alt = {}; // code -> extra effort on the second-best finger, by first finger
  for (const [code, k] of Object.entries(keys)) {
    const o = k.options.find((op) => op.finger !== k.best.finger);
    alt[code] = o ? o.effort - k.best.effort : 3;
  }
  return function cost(layout) {
    let total = 0;
    for (const { a, w } of acts) {
      const k = keys[layout[a]];
      if (!k) return Infinity;
      total += w * k.best.effort;
    }
    for (const { a, b, n } of together) {
      const ka = keys[layout[a]];
      const kb = keys[layout[b]];
      if (!ka || !kb) continue;
      const fa = ka.best.finger;
      const fb = kb.best.finger;
      if (fa === fb) total += n * (W.chord + Math.min(alt[layout[a]], alt[layout[b]]));
      else if (ADJ.has(fa < fb ? `${fa}|${fb}` : `${fb}|${fa}`)) total += n * W.chordStrain;
    }
    for (const { a, b, n } of quick) {
      const ka = keys[layout[a]];
      const kb = keys[layout[b]];
      if (ka && kb && ka.best.finger === kb.best.finger && layout[a] !== layout[b]) total += W.roll * n;
    }
    return total;
  };
}

// Simulated annealing over the non-movement actions, with movement fixed to `cluster`.
function anneal(profile, hand, fixed, free, keysAvail, rng, iters) {
  // greedy start: most important action gets the easiest key
  const keysByEase = keysAvail.slice().sort((x, y) => hand.keys[x].best.effort - hand.keys[y].best.effort);
  const order = free.slice().sort((x, y) => importance(profile, y) - importance(profile, x));
  const layout = { ...fixed };
  const used = new Set(Object.values(fixed));
  let ki = 0;
  for (const a of order) {
    while (used.has(keysByEase[ki])) ki++;
    layout[a] = keysByEase[ki];
    used.add(keysByEase[ki]);
  }
  const costOf = costFunction(profile, hand);
  let cost = costOf(layout);
  let best = { ...layout };
  let bestCost = cost;
  const pool = keysAvail;
  let T = Math.max(1, cost * 0.05);
  const cool = Math.pow(0.002, 1 / iters);
  for (let it = 0; it < iters; it++) {
    const a = free[(rng() * free.length) | 0];
    const target = pool[(rng() * pool.length) | 0];
    if (layout[a] === target) continue;
    const other = free.find((b) => layout[b] === target);
    const prevA = layout[a];
    layout[a] = target;
    if (other) layout[other] = prevA;
    const c = costOf(layout);
    if (c <= cost || rng() < Math.exp((cost - c) / T)) {
      cost = c;
      if (c < bestCost) {
        bestCost = c;
        best = { ...layout };
      }
    } else {
      layout[a] = prevA;
      if (other) layout[other] = target;
    }
    T *= cool;
  }
  return { layout: best, cost: bestCost };
}

// options: { side, maxReach, avoidPinky, strength (learned finger weights), keep: { action: code } (locked keys), seed, iters }
export function optimize(profile, options = {}) {
  const { side = 'left', maxReach = 2.6, avoidPinky = false, strength, keep = {}, seed = 7, iters = 2500 } = options;
  const actions = Object.keys(profile.actions);
  const hasMove = MOVE.every((m) => actions.includes(m));
  const rng = mulberry32(seed);
  let winner = null;
  const shifts = side === 'left' ? [0, 1] : [0, -1];
  for (const shift of shifts) {
    const hand = makeHand({ side, shift, maxReach, avoidPinky, strength });
    const keepOk = Object.values(keep).every((c) => hand.keys[c]);
    if (!keepOk) continue;
    const clusters = hasMove ? movementClusters(hand) : [null];
    for (const cluster of clusters) {
      const fixed = { ...keep };
      if (cluster) {
        if (MOVE.some((m) => keep[m] && keep[m] !== cluster[m])) continue;
        if (Object.values(cluster).some((c) => Object.entries(keep).some(([a, k]) => k === c && !MOVE.includes(a)))) continue;
        for (const m of MOVE) fixed[m] = cluster[m];
      }
      const free = actions.filter((a) => !(a in fixed));
      const used = new Set(Object.values(fixed));
      const keysAvail = Object.keys(hand.keys).filter((c) => !used.has(c));
      if (keysAvail.length < free.length) continue;
      const res = free.length ? anneal(profile, hand, fixed, free, keysAvail, rng, iters) : { layout: fixed, cost: layoutCost(profile, hand, fixed).total };
      if (!winner || res.cost < winner.cost) winner = { ...res, hand, cluster };
    }
  }
  if (!winner) return null;
  return { layout: winner.layout, hand: winner.hand, detail: layoutCost(profile, winner.hand, winner.layout) };
}

// What most people would do by hand: keep keys that are already reachable and move each
// unreachable action to the nearest free key the hand can reach. Use a hand in its natural
// resting position (shift 0) for a fair comparison.
export function nearestFree(profile, defaults, hand, keyboard) {
  const layout = {};
  const used = new Set();
  const actions = Object.keys(profile.actions);
  for (const a of actions) {
    if (hand.keys[defaults[a]] && !used.has(defaults[a])) {
      layout[a] = defaults[a];
      used.add(defaults[a]);
    }
  }
  for (const a of actions) {
    if (layout[a]) continue;
    const from = keyboard[defaults[a]] || { x: 6.5, y: 2 };
    const options = Object.keys(hand.keys)
      .filter((c) => !used.has(c))
      .sort((x, y) => Math.hypot(keyboard[x].x - from.x, keyboard[x].y - from.y) - Math.hypot(keyboard[y].x - from.x, keyboard[y].y - from.y));
    if (!options.length) return null;
    layout[a] = options[0];
    used.add(options[0]);
  }
  return layout;
}

// Human-readable reasons for the biggest wins, comparing two layouts.
export function explain(profile, handBefore, before, handAfter, after, label) {
  const b = layoutCost(profile, handBefore, before);
  const a = layoutCost(profile, handAfter, after);
  const notes = [];
  const chords = pairsOf(profile.together).sort((x, y) => y.n - x.n);
  for (const { a: x, b: y, n } of chords.slice(0, 6)) {
    if (n < 0.5) continue;
    const fb = [b.finger[x], b.finger[y]];
    const fa = [a.finger[x], a.finger[y]];
    if (fb[0] && fb[0] === fb[1] && fa[0] !== fa[1]) {
      notes.push(`${label(x)} and ${label(y)} are held together about ${Math.round(n)} times a minute. Before, both were on your ${fingerName(fb[0])}; now ${label(x)} is on your ${fingerName(fa[0])} and ${label(y)} on your ${fingerName(fa[1])}.`);
    }
  }
  const heavy = Object.entries(profile.actions)
    .sort((x, y) => y[1].presses + y[1].mash - (x[1].presses + x[1].mash))
    .slice(0, 3);
  for (const [x, s] of heavy) {
    if (!b.finger[x] || !a.finger[x]) continue;
    const eb = handBefore.keys[before[x]].best.effort;
    const ea = handAfter.keys[after[x]].best.effort;
    if (ea < eb * 0.8) notes.push(`${label(x)} is pressed about ${Math.round(s.presses)} times a minute, so it moved to an easier key for your ${fingerName(a.finger[x])}.`);
  }
  return notes.slice(0, 4);
}
