// Population check: many simulated players with different styles, each fitted on one
// round and replayed on a different round they never saw. Run: node bench/population.mjs [players]
// The players are scripted bots (we have no recordings of real players yet), so this
// measures how well the layout generalizes across styles, not how people feel about it.
import { newGame, step, DEFAULT_LAYOUT } from '../src/game.js';
import { buildProfile, parseDescription } from '../src/profile.js';
import { optimize, nearestFree } from '../src/optimizer.js';
import { makeHand, KEYS } from '../src/keyboard.js';
import { replay } from '../src/simulate.js';

function lcg(seed) {
  let r = (12345 + seed * 7919) >>> 0;
  return () => ((r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
}

// A player style: how fast they react, how close they let enemies get, how much they
// shield, dash, mash attack and how long they hold taps.
export function makeStyle(id) {
  const r = lcg(id * 31 + 1);
  const between = (a, b) => a + r() * (b - a);
  return {
    react: between(0.6, 1.6),
    engage: between(45, 95),
    flee: between(18, 34),
    shieldCrowd: r() < 0.5 ? 2 : 3,
    shieldNear: between(20, 40),
    dashRate: between(0.05, 0.35),
    atkGap: between(0.1, 0.3),
    tapMin: between(0.04, 0.09),
    tapSpread: between(0.02, 0.09),
    bombCrowd: 3 + Math.floor(r() * 3),
    potionHp: 2 + Math.floor(r() * 2),
    diagonal: between(6, 20), // dead zone before pressing a second direction
  };
}

// Play one round with two hands and record the key log, as the app would.
export function record(style, seed) {
  const g = newGame(seed);
  const rnd = lcg(seed * 13 + 5);
  const want = new Set();
  const taps = [];
  const log = [];
  let decide = 0;
  let nextAtk = 0;
  const dt = 1 / 60;
  let t = 0;
  const set = (a, on) => {
    if (on && !want.has(a)) { want.add(a); log.push({ action: a, type: 'down', t: Math.round(t * 1000) }); }
    else if (!on && want.has(a)) { want.delete(a); log.push({ action: a, type: 'up', t: Math.round(t * 1000) }); }
  };
  const tap = (a) => { set(a, true); taps.push([t + style.tapMin + rnd() * style.tapSpread, a]); };
  while (!g.over && t < 60) {
    const pressed = new Set(want);
    for (let i = taps.length - 1; i >= 0; i--) if (taps[i][0] <= t) { set(taps[i][1], false); taps.splice(i, 1); }
    if (t >= decide) {
      decide = t + (0.08 + rnd() * 0.08) * style.react;
      const p = g.player;
      const near = g.enemies.map((e) => ({ e, d: Math.hypot(e.x - p.x, e.y - p.y) })).sort((a, b) => a.d - b.d);
      const coin = g.coins.slice().sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
      let tx = p.x;
      let ty = p.y;
      if (near[0] && near[0].d < style.flee && t < nextAtk) { tx = 2 * p.x - near[0].e.x; ty = 2 * p.y - near[0].e.y; }
      else if (near[0] && near[0].d < style.engage) { tx = near[0].e.x; ty = near[0].e.y; }
      else if (coin) { tx = coin.x; ty = coin.y; }
      const dx = tx - p.x;
      const dy = ty - p.y;
      const dz = style.diagonal;
      set('right', dx > dz); set('left', dx < -dz); set('down', dy > dz); set('up', dy < -dz);
      const crowd = near.filter((n) => n.d < 55).length;
      set('shield', crowd >= style.shieldCrowd || (near[0] && near[0].d < style.shieldNear));
      if (near[0] && near[0].d < style.engage - 10 && t >= nextAtk && !want.has('attack')) { tap('attack'); nextAtk = t + (style.atkGap + rnd() * 0.1) * style.react; }
      if (near[0] && near[0].d < 30 && rnd() < style.dashRate && !want.has('dash')) tap('dash');
      else if (coin && !near.length && rnd() < style.dashRate / 4 && !want.has('dash')) tap('dash');
      if (p.hp <= style.potionHp && g.potions > 0 && !want.has('potion') && rnd() < 0.3) tap('potion');
      if (near.filter((n) => n.d < 110).length >= style.bombCrowd && g.bombs > 0 && !want.has('bomb')) tap('bomb');
    }
    const now = new Set(want);
    const justPressed = new Set([...now].filter((a) => !pressed.has(a)));
    step(g, dt, now, justPressed);
    t += dt;
  }
  for (const a of [...want]) log.push({ action: a, type: 'up', t: Math.round(t * 1000) });
  return log;
}

// A good generic one-hand preset: the same optimizer, fitted to a generic description of
// an action game instead of to the player (the app's one-hand starter layout).
const GENERIC = `Move = WASD
dash = Space, often, with Move
attack = J, constant, mash, with Move
shield = K, often, hold, with Move, attack
potion = L, rare
bomb = U, sometimes, with Move`;
const genericCache = {};
function generic(side) {
  if (!genericCache[side]) genericCache[side] = optimize(parseDescription(GENERIC).profile, { side, iters: 1500 });
  return genericCache[side];
}

export function evaluate(players = 100) {
  const rows = [];
  for (let id = 1; id <= players; id++) {
    const style = makeStyle(id);
    const train = record(style, 1000 + id);
    const test = record(style, 5000 + id);
    if (train.filter((e) => e.type === 'down').length < 25 || test.filter((e) => e.type === 'down').length < 25) continue;
    const prof = buildProfile(train, Object.keys(DEFAULT_LAYOUT));
    for (const side of ['left', 'right']) {
      const r = optimize(prof, { side });
      const h0 = makeHand({ side });
      const nf = nearestFree(prof, DEFAULT_LAYOUT, h0, KEYS);
      const gp = generic(side);
      rows.push({ id, side, base: replay(test, nf, h0), gen: replay(test, gp.layout, gp.hand), ours: replay(test, r.layout, r.hand) });
    }
  }
  return rows;
}

const median = (xs) => { const s = xs.slice().sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (xs, q) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] || 100);
  const rows = evaluate(n);
  for (const side of ['left', 'right']) {
    const R = rows.filter((r) => r.side === side);
    const bl = R.map((r) => r.base.lateShare * 100);
    const ol = R.map((r) => r.ours.lateShare * 100);
    const bd = R.map((r) => r.base.avgDelayMs);
    const od = R.map((r) => r.ours.avgDelayMs);
    const gl = R.map((r) => r.gen.lateShare * 100);
    const beatGen = R.filter((r) => r.ours.lateShare < r.gen.lateShare).length;
    const better = R.filter((r) => r.ours.lateShare < r.base.lateShare).length;
    const same = R.filter((r) => r.ours.lateShare === r.base.lateShare).length;
    console.log(`${side}: players ${R.length}, Handspan fewer late presses for ${better} (${Math.round(better / R.length * 100)}%), tie ${same}`);
    console.log(`  late presses, median [10th-90th pct]: nearest ${median(bl).toFixed(1)}% [${pct(bl, .1).toFixed(1)}-${pct(bl, .9).toFixed(1)}], Handspan ${median(ol).toFixed(1)}% [${pct(ol, .1).toFixed(1)}-${pct(ol, .9).toFixed(1)}]`);
    console.log(`  generic one-hand preset: ${median(gl).toFixed(1)}% [${pct(gl, .1).toFixed(1)}-${pct(gl, .9).toFixed(1)}]; Handspan beats it for ${beatGen} (${Math.round(beatGen / R.length * 100)}%)`);
    console.log(`  average delay, median: nearest ${median(bd).toFixed(0)} ms, Handspan ${median(od).toFixed(0)} ms`);
  }
}
