// Keyboard geometry and a simple hand model.
// Positions are in key widths: x is the key's center, y is the row (0 = number row, 4 = space row).
// Keys use KeyboardEvent.code names so the layout works on any keyboard language.

const ROWS = [
  [['Backquote', '`', 0], ['Digit1', '1', 1], ['Digit2', '2', 2], ['Digit3', '3', 3], ['Digit4', '4', 4], ['Digit5', '5', 5], ['Digit6', '6', 6], ['Digit7', '7', 7], ['Digit8', '8', 8], ['Digit9', '9', 9], ['Digit0', '0', 10], ['Minus', '-', 11], ['Equal', '=', 12]],
  [['Tab', 'Tab', 0.25], ['KeyQ', 'Q', 1.5], ['KeyW', 'W', 2.5], ['KeyE', 'E', 3.5], ['KeyR', 'R', 4.5], ['KeyT', 'T', 5.5], ['KeyY', 'Y', 6.5], ['KeyU', 'U', 7.5], ['KeyI', 'I', 8.5], ['KeyO', 'O', 9.5], ['KeyP', 'P', 10.5], ['BracketLeft', '[', 11.5], ['BracketRight', ']', 12.5]],
  [['CapsLock', 'Caps', 0.4], ['KeyA', 'A', 1.75], ['KeyS', 'S', 2.75], ['KeyD', 'D', 3.75], ['KeyF', 'F', 4.75], ['KeyG', 'G', 5.75], ['KeyH', 'H', 6.75], ['KeyJ', 'J', 7.75], ['KeyK', 'K', 8.75], ['KeyL', 'L', 9.75], ['Semicolon', ';', 10.75], ['Quote', "'", 11.75], ['Enter', 'Enter', 13]],
  [['ShiftLeft', 'Shift', 0.6], ['KeyZ', 'Z', 2.25], ['KeyX', 'X', 3.25], ['KeyC', 'C', 4.25], ['KeyV', 'V', 5.25], ['KeyB', 'B', 6.25], ['KeyN', 'N', 7.25], ['KeyM', 'M', 8.25], ['Comma', ',', 9.25], ['Period', '.', 10.25], ['Slash', '/', 11.25], ['ShiftRight', 'Shift', 13]],
  [['ControlLeft', 'Ctrl', 0.3], ['AltLeft', 'Alt', 2.6], ['Space', 'Space', 6.5], ['AltRight', 'Alt', 10.4], ['ControlRight', 'Ctrl', 12.7]],
];

// Drawn width of a key on screen (for the keyboard picture).
export const KEY_WIDTH = { Tab: 1.5, CapsLock: 1.75, Enter: 2.25, ShiftLeft: 2.25, ShiftRight: 2.75, Space: 6, ControlLeft: 1.5, ControlRight: 1.5, AltLeft: 1.25, AltRight: 1.25 };

export const KEYS = {};
ROWS.forEach((row, y) => {
  for (const [code, label, x] of row) KEYS[code] = { code, label, x, y };
});

export const FINGERS = ['pinky', 'ring', 'middle', 'index', 'thumb'];

// How tiring each finger is, relative to the index finger. Pinky and ring are weaker
// and slower; the thumb is strong but only reaches the bottom row.
export const STRENGTH = { pinky: 1.7, ring: 1.3, middle: 1.0, index: 1.0, thumb: 1.0 };

const HOME = {
  left: { pinky: 'KeyA', ring: 'KeyS', middle: 'KeyD', index: 'KeyF', thumb: null },
  right: { pinky: 'Semicolon', ring: 'KeyL', middle: 'KeyK', index: 'KeyJ', thumb: null },
};
const THUMB_POS = { left: { x: 5.2, y: 4 }, right: { x: 7.8, y: 4 } };
const THUMB_KEYS = { left: ['Space', 'AltLeft'], right: ['Space', 'AltRight'] };

// Keys each hand can use (standard touch-typing halves, plus edge keys on that side).
const ZONE = {
  left: ['Backquote', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Tab', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'CapsLock', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'ShiftLeft', 'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'ControlLeft', 'AltLeft', 'Space'],
  right: ['Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote', 'Enter', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash', 'ShiftRight', 'AltRight', 'ControlRight', 'Space'],
};

// Build a hand model.
// side: 'left' | 'right'. shift: move the resting position sideways by whole keys
// (gamers often rest on ESDF instead of ASDF). maxReach: keys farther than this from the
// nearest finger's resting key are out of reach. avoidPinky: give the pinky nothing.
// strength: per-finger effort weights, learned from a tap test (see calibrate.js).
export function makeHand({ side = 'left', shift = 0, maxReach = 2.6, avoidPinky = false, strength = STRENGTH } = {}) {
  const home = {};
  for (const f of FINGERS) {
    if (f === 'thumb') home.thumb = THUMB_POS[side];
    else {
      const k = KEYS[HOME[side][f]];
      home[f] = { x: k.x + shift, y: k.y };
    }
  }
  // per key: best finger and its effort, plus the second-best for chords on one finger
  const keys = {};
  for (const code of ZONE[side]) {
    const k = KEYS[code];
    const options = [];
    for (const f of FINGERS) {
      if (f === 'pinky' && avoidPinky) continue;
      if (f === 'thumb' && !THUMB_KEYS[side].includes(code)) continue;
      if (f !== 'thumb' && k.y === 4 && code !== 'ControlLeft' && code !== 'ControlRight') continue;
      const h = home[f];
      const reach = f === 'thumb' ? Math.abs(k.x - h.x) * 0.3 : Math.hypot((k.x - h.x) * 0.9, (k.y - h.y) * 1.1);
      if (reach > maxReach) continue;
      // resting key costs 0.6, every key of travel adds more, and long stretches add a lot
      options.push({ finger: f, effort: (strength[f] ?? STRENGTH[f]) * (0.6 + 0.55 * reach + 0.25 * reach * reach), reach });
    }
    if (!options.length) continue;
    options.sort((a, b) => a.effort - b.effort);
    keys[code] = { code, best: options[0], options };
  }
  return { side, shift, maxReach, avoidPinky, strength, home, keys };
}

// Directional key clusters shaped like WASD (an inverted T) that fit inside the hand.
export function movementClusters(hand) {
  const out = [];
  const inHand = (c) => !!hand.keys[c];
  const byRow = (y) => Object.values(KEYS).filter((k) => k.y === y && k.code.startsWith('Key'));
  for (let y = 2; y <= 3; y++) {
    const row = byRow(y).sort((a, b) => a.x - b.x);
    for (let i = 1; i < row.length - 1; i++) {
      const down = row[i];
      const left = row[i - 1];
      const right = row[i + 1];
      const above = byRow(y - 1).reduce((best, k) => (Math.abs(k.x - (down.x - 0.25)) < Math.abs(best.x - (down.x - 0.25)) ? k : best));
      const set = { up: above.code, left: left.code, down: down.code, right: right.code };
      if (Object.values(set).every(inHand)) out.push(set);
    }
  }
  return out;
}

export function keyLabel(code) {
  return KEYS[code] ? KEYS[code].label : code;
}

export const ALL_ROWS = ROWS.map((row) => row.map(([code]) => code));
