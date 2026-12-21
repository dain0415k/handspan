// Turns a recording of play into a profile of how the player uses each action:
// how often, how long it is held, which actions are held together (chords),
// and which follow each other quickly (rolls). All counts are per minute of play.

export const MOVE = ['up', 'left', 'down', 'right'];
export const QUICK_MS = 220; // two presses closer than this are a fast sequence
export const MASH_MS = 260; // repeats of one action closer than this are mashing

export function pairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// log: [{ action, type: 'down' | 'up', t }] in time order (t in ms).
export function buildProfile(log, actionNames) {
  const names = actionNames || [...new Set(log.map((e) => e.action))];
  const stats = Object.fromEntries(names.map((n) => [n, { presses: 0, holdMs: 0, mash: 0 }]));
  const together = new Map();
  const quick = new Map();
  const held = new Map(); // action -> down time
  const lastDown = new Map();
  let prev = null; // last action pressed { action, t }
  const t0 = log.length ? log[0].t : 0;
  let tEnd = t0;
  for (const e of log) {
    if (!stats[e.action]) continue;
    tEnd = Math.max(tEnd, e.t);
    if (e.type === 'down') {
      if (held.has(e.action)) continue; // key repeat
      const s = stats[e.action];
      s.presses++;
      const last = lastDown.get(e.action);
      if (last !== undefined && e.t - last < MASH_MS) s.mash++;
      lastDown.set(e.action, e.t);
      for (const other of held.keys()) {
        const k = pairKey(other, e.action);
        together.set(k, (together.get(k) || 0) + 1);
      }
      if (prev && prev.action !== e.action && e.t - prev.t < QUICK_MS) {
        const k = pairKey(prev.action, e.action);
        quick.set(k, (quick.get(k) || 0) + 1);
      }
      held.set(e.action, e.t);
      prev = { action: e.action, t: e.t };
    } else if (held.has(e.action)) {
      stats[e.action].holdMs += e.t - held.get(e.action);
      held.delete(e.action);
    }
  }
  for (const [a, t] of held) stats[a].holdMs += tEnd - t;
  const minutes = Math.max((tEnd - t0) / 60000, 1 / 60);
  const per = (n) => n / minutes;
  const actions = {};
  for (const n of names) {
    const s = stats[n];
    actions[n] = {
      presses: per(s.presses),
      holdSec: per(s.holdMs / 1000),
      mash: per(s.mash),
    };
  }
  const pm = (m) => Object.fromEntries([...m].map(([k, v]) => [k, per(v)]));
  return { minutes, actions, together: pm(together), quick: pm(quick), source: 'recording' };
}

// Build a profile from a plain description, for games we can't record.
// One action per line:  Name = Key, often|sometimes|rare|constant[, hold][, with A, B]
// The four movement directions can be written as one line:  Move = WASD
const FREQ = { constant: 90, often: 40, sometimes: 12, rare: 3 };

export function parseDescription(text) {
  const actions = {};
  const defaults = {};
  const withs = [];
  const errors = [];
  let hasMove = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const m = line.match(/^([^=]+)=(.+)$/);
    if (!m) {
      errors.push(`Could not read: "${line}"`);
      continue;
    }
    const name = m[1].trim();
    const parts = m[2].split(',').map((p) => p.trim()).filter(Boolean);
    const key = parts.shift() || '';
    if (/^move$/i.test(name)) {
      const k = key.toUpperCase();
      const letters = k === 'ARROWS' ? null : k.split('');
      if (!letters || letters.length !== 4) {
        errors.push('Move needs four keys in the order up, left, down, right, like WASD');
        continue;
      }
      hasMove = true;
      MOVE.forEach((dir, i) => {
        actions[dir] = { presses: 60, holdSec: 25, mash: 0 };
        defaults[dir] = codeFor(letters[i]);
      });
      continue;
    }
    let freq = FREQ.sometimes;
    let hold = false;
    let mash = false;
    let withList = [];
    for (const p of parts) {
      const w = p.toLowerCase();
      if (FREQ[w] !== undefined) freq = FREQ[w];
      else if (w === 'hold') hold = true;
      else if (w === 'mash') mash = true;
      else if (w.startsWith('with ')) withList = p.slice(5).split(/\s*(?:\+|&|and|\/)\s*/i);
      else withList.push(p);
    }
    actions[name] = { presses: freq, holdSec: hold ? freq * 0.8 : freq * 0.1, mash: mash ? freq * 0.5 : 0 };
    defaults[name] = codeFor(key);
    if (!defaults[name]) errors.push(`Unknown key "${key}" for ${name}`);
    for (const w of withList) withs.push([name, w.trim()]);
  }
  const together = {};
  if (hasMove) {
    // diagonal movement holds two directions at once
    for (const [a, b] of [['up', 'left'], ['up', 'right'], ['down', 'left'], ['down', 'right']]) together[pairKey(a, b)] = 8;
  }
  for (const [a, b] of withs) {
    const targets = /^move$/i.test(b) && hasMove ? MOVE : [b];
    for (const t of targets) {
      if (!actions[t]) {
        errors.push(`"${b}" in "${a}" is not an action`);
        continue;
      }
      const k = pairKey(a, t);
      together[k] = (together[k] || 0) + Math.min(actions[a].presses, actions[t].presses) * (targets.length > 1 ? 0.25 : 0.5);
    }
  }
  return { profile: { minutes: 1, actions, together, quick: {}, source: 'description' }, defaults, errors };
}

const NAMED = { SPACE: 'Space', SHIFT: 'ShiftLeft', LSHIFT: 'ShiftLeft', RSHIFT: 'ShiftRight', CTRL: 'ControlLeft', CONTROL: 'ControlLeft', ALT: 'AltLeft', TAB: 'Tab', ENTER: 'Enter', CAPS: 'CapsLock', CAPSLOCK: 'CapsLock', ';': 'Semicolon', "'": 'Quote', ',': 'Comma', '.': 'Period', '/': 'Slash', '[': 'BracketLeft', ']': 'BracketRight', '-': 'Minus', '=': 'Equal', '`': 'Backquote' };

export function codeFor(key) {
  const k = String(key).trim().toUpperCase();
  if (NAMED[k]) return NAMED[k];
  if (/^[A-Z]$/.test(k)) return `Key${k}`;
  if (/^[0-9]$/.test(k)) return `Digit${k}`;
  return null;
}
