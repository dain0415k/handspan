// Exports for a new layout: an AutoHotkey v2 remap script (works with PC games that have
// no remapping menu), a JSON file, and a plain-text cheat sheet.

import { keyLabel } from './keyboard.js';

const AHK = {
  Space: 'Space', ShiftLeft: 'LShift', ShiftRight: 'RShift', ControlLeft: 'LCtrl', ControlRight: 'RCtrl', AltLeft: 'LAlt', AltRight: 'RAlt',
  Tab: 'Tab', CapsLock: 'CapsLock', Enter: 'Enter',
  // punctuation by scan code, so the script works with any keyboard language
  Semicolon: 'SC027', Quote: 'SC028', Comma: 'SC033', Period: 'SC034', Slash: 'SC035', BracketLeft: 'SC01A', BracketRight: 'SC01B', Minus: 'SC00C', Equal: 'SC00D', Backquote: 'SC029',
};

export function ahkKey(code) {
  if (AHK[code]) return AHK[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  throw new Error(`No AutoHotkey name for ${code}`);
}

// layout: { action: newCode }, original: { action: gameCode }, names: { action: label }
export function toAutoHotkey(layout, original, names, { game = 'your game' } = {}) {
  const lines = [
    '; Handspan one-handed layout (AutoHotkey v2)',
    `; Made for: ${game}`,
    '; Each line makes the key on the left act like the key the game expects on the right.',
    '; F12 turns the remap on and off. Close the script to stop it.',
    '; Some online games with anti-cheat do not allow input remappers. Check the game\'s rules first.',
    '#Requires AutoHotkey v2.0',
    '; To limit the remap to one game, remove the ; on the next line and put in the game\'s .exe name',
    '; #HotIf WinActive("ahk_exe YourGame.exe")',
    '',
  ];
  const physical = new Set(Object.values(layout));
  for (const [a, code] of Object.entries(layout)) {
    const target = original[a];
    if (!target || target === code) {
      lines.push(`; ${names[a] || a}: ${keyLabel(code)} (no change)`);
      continue;
    }
    lines.push(`${ahkKey(code)}::${ahkKey(target)}  ; ${names[a] || a}: press ${keyLabel(code)}`);
  }
  // Old keys that are no longer part of the layout would still send their old action.
  const blocked = Object.values(original).filter((c) => !physical.has(c));
  if (blocked.length) {
    lines.push('', '; Old keys switched off so a stray press does not trigger the old action:');
    for (const c of [...new Set(blocked)]) lines.push(`${ahkKey(c)}::return`);
  }
  lines.push('', '#HotIf', '#SuspendExempt', 'F12::Suspend()', '#SuspendExempt False', '');
  return lines.join('\n');
}

export function toJson(layout, original, names, meta = {}) {
  return {
    tool: 'Handspan',
    ...meta,
    actions: Object.keys(layout).map((a) => ({ action: names[a] || a, gameKey: original[a] ? keyLabel(original[a]) : null, newKey: keyLabel(layout[a]), code: layout[a] })),
  };
}

export function cheatSheet(layout, names, finger) {
  return Object.keys(layout)
    .map((a) => `${(names[a] || a).padEnd(16)} ${keyLabel(layout[a]).padEnd(6)} ${finger && finger[a] ? finger[a] : ''}`)
    .join('\n');
}
