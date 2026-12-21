// Hand check: a short tapping test that learns how fast and how steady each of the
// player's fingers is, and turns that into the per-finger effort weights the optimizer uses.
// People differ a lot here (an injury, a tremor, a weak little finger), so a layout built
// on measured fingers fits better than one built on textbook numbers.

import { STRENGTH, FINGERS } from './keyboard.js';

export const TAP_KEYS = {
  left: { index: 'KeyF', middle: 'KeyD', ring: 'KeyS', pinky: 'KeyA', thumb: 'Space' },
  right: { index: 'KeyJ', middle: 'KeyK', ring: 'KeyL', pinky: 'Semicolon', thumb: 'Space' },
};
export const TAP_ORDER = ['index', 'middle', 'ring', 'pinky', 'thumb'];
export const TAP_SECONDS = 5;

// How much slower each finger usually taps than the index finger, from finger-tapping
// studies of healthy adults (roughly). A finger that is slower than this, for this person,
// gets a heavier weight; one that keeps up gets a lighter one.
export const TYPICAL_RATIO = { index: 1, middle: 1.03, ring: 1.1, pinky: 1.15, thumb: 1.05 };

const PAUSE_MS = 1000; // a gap longer than this is a pause, not a tap rhythm
const SHRINK = 10; // how many intervals it takes before the measurement outweighs the prior

function stats(times) {
  const iv = [];
  for (let i = 1; i < times.length; i++) {
    const d = times[i] - times[i - 1];
    if (d > 30 && d < PAUSE_MS) iv.push(d);
  }
  if (iv.length < 2) return { taps: times.length, n: iv.length, interval: null, cv: null };
  const sorted = [...iv].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const mean = iv.reduce((s, x) => s + x, 0) / iv.length;
  const sd = Math.sqrt(iv.reduce((s, x) => s + (x - mean) ** 2, 0) / iv.length);
  return { taps: times.length, n: iv.length, interval: median, cv: sd / mean };
}

// taps: { finger: [press times in ms] }. Returns learned weights and a per-finger report.
export function fitStrength(taps, { prior = STRENGTH } = {}) {
  const s = Object.fromEntries(FINGERS.map((f) => [f, stats(taps[f] || [])]));
  const measured = FINGERS.filter((f) => s[f].interval);
  // reference: the index finger, or the fastest measured finger if the index is missing
  const ref = s.index.interval ? 'index' : measured.sort((a, b) => s[a].interval - s[b].interval)[0];
  const strength = { ...prior };
  const report = {};
  for (const f of FINGERS) {
    const st = s[f];
    if (!ref) {
      report[f] = { ...st, factor: 1, note: 'not measured' };
      continue;
    }
    if (!st.interval) {
      // a finger that could not keep a rhythm at all should get very little to do
      const tried = (taps[f] || []).length > 0 || f in taps;
      if (tried) strength[f] = Math.max(prior[f], 4);
      report[f] = { ...st, factor: tried ? strength[f] / prior[f] : 1, note: tried ? 'could not keep a rhythm' : 'not measured' };
      continue;
    }
    const ratio = st.interval / s[ref].interval / (TYPICAL_RATIO[f] / TYPICAL_RATIO[ref]);
    const steadiness = 1 + Math.max(0, st.cv - s[ref].cv) * 0.8; // shakier than the reference costs more
    const raw = ratio * steadiness;
    const w = st.n / (st.n + SHRINK); // few taps: stay close to the textbook weight
    const factor = Math.min(3, Math.max(0.6, 1 + (raw - 1) * w));
    strength[f] = +(prior[f] * factor).toFixed(3);
    report[f] = { ...st, factor, note: factor > 1.15 ? 'slower than usual' : factor < 0.87 ? 'faster than usual' : 'about usual' };
  }
  return { strength, report, reference: ref };
}

// One plain sentence per finger that stands out.
export function describe(report, name = (f) => (f === 'thumb' ? 'thumb' : `${f} finger`)) {
  const out = [];
  for (const f of TAP_ORDER) {
    const r = report[f];
    if (!r) continue;
    if (r.note === 'could not keep a rhythm') out.push(`Your ${name(f)} could not keep a steady rhythm, so it gets as little as possible.`);
    else if (r.note === 'slower than usual') {
      const how = r.factor >= 1.8 ? `about ${r.factor.toFixed(1)} times slower` : `about ${Math.round((r.factor - 1) * 100)}% slower`;
      out.push(`Your ${name(f)} tapped ${how} than usual for that finger, so it gets less to do.`);
    }
    else if (r.note === 'faster than usual') out.push(`Your ${name(f)} is quicker than usual, so it can take more.`);
  }
  return out;
}
