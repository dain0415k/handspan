// Replay check: plays a real recording back through a one-hand model to see what would
// happen to each key press on a given layout. It answers "how late would my presses land,
// and how often would a finger already be busy?" using the player's own timing, so it
// measures the layout, not luck in the game.
//
// The hand model:
//   - a finger holds one key at a time; a press whose fingers are all busy waits until one is free
//   - reaching a key takes longer the farther it is from the finger's resting place
//   - pressing a different key with a finger that was just used costs extra time
// A two-handed player on the resting keys is the reference, so the reference delay is 0.

export const PRESS_MS = 38; // per unit of key effort (a resting key is about 0.6, a long stretch about 3)
export const REPOSITION_MS = 90; // same finger moves to another key within REUSE_MS
export const REUSE_MS = 160;
export const LATE_MS = 100; // a press this much later than intended feels late in a game

// Pair each key-down with its key-up: [{ action, down, up }] in time order.
export function presses(log) {
  const open = new Map();
  const out = [];
  let tEnd = 0;
  for (const e of log) {
    tEnd = Math.max(tEnd, e.t);
    if (e.type === 'down') {
      if (open.has(e.action)) continue; // key repeat
      const p = { action: e.action, down: e.t, up: e.t };
      open.set(e.action, p);
      out.push(p);
    } else if (open.has(e.action)) {
      open.get(e.action).up = e.t;
      open.delete(e.action);
    }
  }
  for (const p of open.values()) p.up = tEnd;
  return out;
}

// layout: { action: code }; hand: from makeHand.
export function replay(log, layout, hand) {
  const ref = PRESS_MS * 0.6;
  const free = {}; // finger -> time it is free
  const last = {}; // finger -> { code, t }
  let n = 0;
  let late = 0;
  let waited = 0;
  let unusable = 0;
  let sum = 0;
  let worst = 0;
  const events = [];
  for (const p of presses(log)) {
    const code = layout[p.action];
    const k = hand.keys[code];
    if (!k) { unusable++; events.push({ action: p.action, down: p.down, up: p.up, finger: null, land: null, delay: null }); continue; }
    let best = null;
    for (const o of k.options) {
      const lu = last[o.finger];
      const repo = lu && lu.code !== code && p.down - lu.t < REUSE_MS ? REPOSITION_MS : 0;
      const start = Math.max(p.down, free[o.finger] ?? 0);
      const land = start + PRESS_MS * o.effort + repo;
      if (!best || land < best.land) best = { land, finger: o.finger, waited: start > p.down };
    }
    const delay = Math.max(0, best.land - p.down - ref);
    free[best.finger] = best.land + (p.up - p.down);
    last[best.finger] = { code, t: best.land };
    n++;
    sum += delay;
    worst = Math.max(worst, delay);
    if (delay > LATE_MS) late++;
    if (best.waited) waited++;
    events.push({ action: p.action, down: p.down, up: p.up, finger: best.finger, land: best.land, delay, waited: best.waited });
  }
  return { presses: n, avgDelayMs: n ? sum / n : 0, lateShare: n ? late / n : 0, late, waited, unusable, worstMs: worst, events };
}
