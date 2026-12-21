// "Lantern Run": a 60-second top-down arena game used to record how you play.
// It reads a layout ({ action: KeyboardEvent.code }) so the same game can be played
// with the default two-handed keys and then with the one-handed layout.
// The simulation (step) is separate from drawing (render) so it can run in tests.

export const ACTIONS = [
  { id: 'up', name: 'Move up', key: 'KeyW' },
  { id: 'left', name: 'Move left', key: 'KeyA' },
  { id: 'down', name: 'Move down', key: 'KeyS' },
  { id: 'right', name: 'Move right', key: 'KeyD' },
  { id: 'dash', name: 'Dash', key: 'Space' },
  { id: 'attack', name: 'Attack', key: 'KeyJ' },
  { id: 'shield', name: 'Shield (hold)', key: 'KeyK' },
  { id: 'potion', name: 'Potion', key: 'KeyL' },
  { id: 'bomb', name: 'Lantern bomb', key: 'KeyU' },
];
export const DEFAULT_LAYOUT = Object.fromEntries(ACTIONS.map((a) => [a.id, a.key]));
export const ACTION_NAME = Object.fromEntries(ACTIONS.map((a) => [a.id, a.name]));

const W = 640;
const H = 400;
const ROUND = 60;

function rand(rng, a, b) {
  return a + rng() * (b - a);
}

export function newGame(seed = 1) {
  let s = seed >>> 0;
  const rng = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    rng,
    time: 0,
    over: false,
    player: { x: W / 2, y: H / 2, r: 10, hp: 5, vx: 0, vy: 0, face: [1, 0], dash: 0, dashCd: 0, atkCd: 0, swing: 0, inv: 0 },
    potions: 2,
    bombs: 3,
    bombFx: 0,
    enemies: [],
    coins: [],
    spawn: 1,
    score: 0,
    kills: 0,
    hits: 0,
    blocked: 0,
    held: new Set(),
    pressed: new Set(),
    // visual effects only; they use their own random numbers so the game stays the same
    fx: [],
    fxSeed: 99,
    trail: [],
    hurtFx: 0,
    shake: 0,
  };
}

// input: held = Set of action ids held now; pressed = Set of actions pressed since last step
export function step(g, dt, held, pressed) {
  if (g.over) return;
  const p = g.player;
  g.time += dt;
  if (g.time >= ROUND) {
    g.over = true;
    return;
  }
  // movement
  let mx = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
  let my = (held.has('down') ? 1 : 0) - (held.has('up') ? 1 : 0);
  const len = Math.hypot(mx, my);
  if (len) {
    mx /= len;
    my /= len;
    p.face = [mx, my];
  }
  const shielding = held.has('shield');
  let speed = shielding ? 90 : 170;
  p.dashCd = Math.max(0, p.dashCd - dt);
  p.atkCd = Math.max(0, p.atkCd - dt);
  p.swing = Math.max(0, p.swing - dt);
  p.inv = Math.max(0, p.inv - dt);
  g.bombFx = Math.max(0, g.bombFx - dt);
  if (pressed.has('dash') && p.dashCd === 0) {
    p.dash = 0.15;
    p.dashCd = 0.8;
  }
  if (p.dash > 0) {
    p.dash -= dt;
    speed = 520;
    if (!len) {
      mx = p.face[0];
      my = p.face[1];
    }
  }
  p.x = Math.min(W - p.r, Math.max(p.r, p.x + mx * speed * dt));
  p.y = Math.min(H - p.r, Math.max(p.r, p.y + my * speed * dt));
  // attack: short swing in front of you
  if (pressed.has('attack') && p.atkCd === 0) {
    p.atkCd = 0.22;
    p.swing = 0.12;
    const ax = p.x + p.face[0] * 22;
    const ay = p.y + p.face[1] * 22;
    for (const e of g.enemies) {
      if (Math.hypot(e.x - ax, e.y - ay) < 30 + e.r) {
        e.hp -= 1;
        e.x += p.face[0] * 18;
        e.y += p.face[1] * 18;
      }
    }
  }
  if (pressed.has('potion') && g.potions > 0 && p.hp < 5) {
    g.potions--;
    p.hp = Math.min(5, p.hp + 2);
  }
  if (pressed.has('bomb') && g.bombs > 0) {
    g.bombs--;
    g.bombFx = 0.3;
    for (const e of g.enemies) if (Math.hypot(e.x - p.x, e.y - p.y) < 110) e.hp = 0;
  }
  // enemies
  g.spawn -= dt;
  if (g.spawn <= 0) {
    const edge = (g.rng() * 4) | 0;
    const x = edge === 0 ? 0 : edge === 1 ? W : rand(g.rng, 0, W);
    const y = edge === 2 ? 0 : edge === 3 ? H : rand(g.rng, 0, H);
    g.enemies.push({ x, y, r: 9, hp: 2, speed: rand(g.rng, 45, 70) + g.time * 0.5 });
    g.spawn = Math.max(0.5, 1.5 - g.time / 60);
  }
  if (g.coins.length < 4 && g.rng() < dt * 1.5) g.coins.push({ x: rand(g.rng, 30, W - 30), y: rand(g.rng, 30, H - 30) });
  for (const e of g.enemies) {
    const dx = p.x - e.x;
    const dy = p.y - e.y;
    const d = Math.hypot(dx, dy) || 1;
    e.x += (dx / d) * e.speed * dt;
    e.y += (dy / d) * e.speed * dt;
    if (d < p.r + e.r && p.inv === 0) {
      if (shielding) {
        g.blocked++;
        e.x -= (dx / d) * 30;
        e.y -= (dy / d) * 30;
      } else {
        p.hp--;
        g.hits++;
        p.inv = 1.0;
        g.hurtFx = 0.35;
        g.shake = 0.2;
      }
    }
  }
  const before = g.enemies.length;
  for (const e of g.enemies) if (e.hp <= 0) burst(g, e.x, e.y, '#ff7a5c', 14, 160);
  g.enemies = g.enemies.filter((e) => e.hp > 0);
  g.kills += before - g.enemies.length;
  g.score += (before - g.enemies.length) * 5;
  g.coins = g.coins.filter((c) => {
    if (Math.hypot(c.x - p.x, c.y - p.y) < p.r + 7) {
      g.score += 10;
      burst(g, c.x, c.y, '#ffd25e', 10, 110);
      return false;
    }
    return true;
  });
  if (pressed.has('bomb') && g.bombFx === 0.3) burst(g, p.x, p.y, '#ffc46b', 40, 320);
  // effects
  g.hurtFx = Math.max(0, g.hurtFx - dt);
  g.shake = Math.max(0, g.shake - dt);
  g.trail.push({ x: p.x, y: p.y, dash: p.dash > 0 });
  if (g.trail.length > 14) g.trail.shift();
  for (const f of g.fx) {
    f.x += f.vx * dt;
    f.y += f.vy * dt;
    f.vx *= 0.92;
    f.vy *= 0.92;
    f.life -= dt;
  }
  g.fx = g.fx.filter((f) => f.life > 0);
  if (p.hp <= 0) g.over = true;
}

function fxRand(g) {
  g.fxSeed = (g.fxSeed * 1103515245 + 12345) & 0x7fffffff;
  return g.fxSeed / 0x7fffffff;
}

function burst(g, x, y, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const a = fxRand(g) * Math.PI * 2;
    const v = speed * (0.3 + fxRand(g) * 0.7);
    g.fx.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.35 + fxRand(g) * 0.35, max: 0.7, color, size: 1.5 + fxRand(g) * 2 });
  }
}

export function render(g, ctx) {
  const p = g.player;
  const t = g.time;
  ctx.save();
  if (g.shake > 0) ctx.translate((fxRand(g) - 0.5) * 8 * g.shake * 5, (fxRand(g) - 0.5) * 8 * g.shake * 5);
  // night floor
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0d1220');
  bg.addColorStop(1, '#141a2b');
  ctx.fillStyle = bg;
  ctx.fillRect(-10, -10, W + 20, H + 20);
  ctx.strokeStyle = 'rgba(120, 140, 200, 0.07)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 0; y <= H; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  // lantern light pool
  const glow = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, 150);
  glow.addColorStop(0, 'rgba(255, 196, 107, 0.30)');
  glow.addColorStop(0.5, 'rgba(255, 170, 80, 0.10)');
  glow.addColorStop(1, 'rgba(255, 170, 80, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  if (g.bombFx > 0) {
    const k = g.bombFx / 0.3;
    ctx.strokeStyle = `rgba(255, 210, 120, ${k})`;
    ctx.lineWidth = 6 * k + 1;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 110 * (1.15 - k * 0.6), 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = `rgba(255, 200, 90, ${0.25 * k})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 110, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1;
  }
  // coins
  for (const c of g.coins) {
    const bob = Math.sin(t * 4 + c.x) * 2;
    const cg = ctx.createRadialGradient(c.x, c.y + bob, 1, c.x, c.y + bob, 16);
    cg.addColorStop(0, 'rgba(255, 220, 110, 0.55)');
    cg.addColorStop(1, 'rgba(255, 220, 110, 0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(c.x, c.y + bob, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffd25e';
    ctx.beginPath();
    ctx.arc(c.x, c.y + bob, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff6cf';
    ctx.beginPath();
    ctx.arc(c.x - 1.6, c.y + bob - 1.6, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  // shades (enemies)
  for (const e of g.enemies) {
    const wob = Math.sin(t * 9 + e.x * 0.1) * 1.5;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + e.r + 3, e.r, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = e.hp < 2 ? '#ff9a7a' : '#e8615a';
    ctx.beginPath();
    ctx.moveTo(e.x, e.y - e.r - 3 + wob);
    ctx.lineTo(e.x + e.r + 1, e.y + e.r);
    ctx.lineTo(e.x + e.r * 0.3, e.y + e.r - 3);
    ctx.lineTo(e.x, e.y + e.r);
    ctx.lineTo(e.x - e.r * 0.3, e.y + e.r - 3);
    ctx.lineTo(e.x - e.r - 1, e.y + e.r);
    ctx.closePath();
    ctx.fill();
    const ang = Math.atan2(p.y - e.y, p.x - e.x);
    ctx.fillStyle = '#fff3c4';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(e.x + s * 3 + Math.cos(ang) * 1.5, e.y + 1 + Math.sin(ang) * 1.5, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // trail
  g.trail.forEach((tp, i) => {
    const a = (i / g.trail.length) * (tp.dash ? 0.5 : 0.18);
    ctx.fillStyle = `rgba(122, 167, 255, ${a})`;
    ctx.beginPath();
    ctx.arc(tp.x, tp.y, p.r * (0.5 + (i / g.trail.length) * 0.5), 0, Math.PI * 2);
    ctx.fill();
  });
  // attack swing
  if (p.swing > 0) {
    const k = p.swing / 0.12;
    const ang = Math.atan2(p.face[1], p.face[0]);
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.4 + 0.6 * k})`;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 27, ang - 1.0 + (1 - k) * 0.4, ang + 1.0 - (1 - k) * 0.4);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.lineCap = 'butt';
  }
  // player
  const blink = p.inv > 0 && Math.floor(p.inv * 20) % 2;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y + p.r + 3, p.r, 3.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = blink ? 'rgba(122, 167, 255, 0.35)' : '#7aa7ff';
  ctx.beginPath();
  ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
  ctx.fill();
  // the lantern, held to the front
  const lx = p.x + p.face[0] * 9;
  const ly = p.y + p.face[1] * 9 - 3;
  ctx.fillStyle = '#ffd88a';
  ctx.beginPath();
  ctx.arc(lx, ly, 3.5 + Math.sin(t * 12) * 0.4, 0, Math.PI * 2);
  ctx.fill();
  if (g.held.has('shield')) {
    ctx.strokeStyle = 'rgba(159, 231, 196, 0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r + 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(159, 231, 196, 0.25)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  // particles
  for (const f of g.fx) {
    ctx.globalAlpha = Math.max(0, f.life / f.max);
    ctx.fillStyle = f.color;
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // darkness at the edges
  const vig = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.7);
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
  ctx.fillStyle = vig;
  ctx.fillRect(-10, -10, W + 20, H + 20);
  if (g.hurtFx > 0) {
    ctx.fillStyle = `rgba(232, 97, 90, ${g.hurtFx * 0.6})`;
    ctx.fillRect(-10, -10, W + 20, H + 20);
  }
  ctx.restore();
  // HUD
  ctx.fillStyle = 'rgba(10, 12, 20, 0.55)';
  ctx.fillRect(0, 0, W, 30);
  ctx.font = 'bold 14px system-ui, sans-serif';
  ctx.fillStyle = '#ff7a7a';
  ctx.fillText('♥'.repeat(Math.max(0, p.hp)) + '♡'.repeat(Math.max(0, 5 - p.hp)), 12, 20);
  ctx.fillStyle = '#eceef3';
  ctx.fillText(`Score ${g.score}`, 120, 20);
  ctx.fillStyle = '#9aa0ad';
  ctx.fillText(`Potions ${g.potions}   Bombs ${g.bombs}`, 230, 20);
  ctx.fillStyle = '#ffd25e';
  ctx.fillText(`${Math.max(0, Math.ceil(ROUND - g.time))}s`, W - 44, 20);
  if (g.over) {
    ctx.fillStyle = 'rgba(5, 7, 12, 0.7)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`Round over: ${g.score} points`, W / 2, H / 2 - 6);
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillStyle = '#9aa0ad';
    ctx.fillText(`${g.kills} shades cleared · ${g.hits} hits taken`, W / 2, H / 2 + 22);
    ctx.textAlign = 'left';
  }
}

// Wire a game to the keyboard and a canvas. Calls onEnd({ log, result }) at the end.
export function play(canvas, layout, { seed = 1, onEnd } = {}) {
  const ctx = canvas.getContext('2d');
  canvas.width = W;
  canvas.height = H;
  const g = newGame(seed);
  const byCode = new Map(Object.entries(layout).map(([a, c]) => [c, a]));
  const log = [];
  let start = null;
  const down = (e) => {
    const a = byCode.get(e.code);
    if (!a) return;
    e.preventDefault();
    if (e.repeat || g.held.has(a)) return;
    g.held.add(a);
    g.pressed.add(a);
    log.push({ action: a, type: 'down', t: performance.now() - start });
  };
  const up = (e) => {
    const a = byCode.get(e.code);
    if (!a) return;
    e.preventDefault();
    g.held.delete(a);
    log.push({ action: a, type: 'up', t: performance.now() - start });
  };
  const blur = () => {
    for (const a of g.held) log.push({ action: a, type: 'up', t: performance.now() - start });
    g.held.clear();
  };
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', blur);
  let last = null;
  let raf = 0;
  const frame = (now) => {
    if (start === null) start = now;
    const dt = last === null ? 0 : Math.min(0.05, (now - last) / 1000);
    last = now;
    step(g, dt, g.held, g.pressed);
    g.pressed.clear();
    render(g, ctx);
    if (g.over) {
      stop();
      if (onEnd) onEnd({ log, result: { score: g.score, kills: g.kills, hits: g.hits, blocked: g.blocked, seconds: Math.min(ROUND, g.time) } });
      return;
    }
    raf = requestAnimationFrame(frame);
  };
  function stop() {
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    window.removeEventListener('blur', blur);
  }
  raf = requestAnimationFrame(frame);
  return { stop, game: g };
}
