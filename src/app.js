// Page controller: record or describe how someone plays, build a one-handed layout, show it.

import { KEYS, KEY_WIDTH, ALL_ROWS, keyLabel, makeHand } from './keyboard.js';
import { buildProfile, parseDescription } from './profile.js';
import { optimize, layoutCost, nearestFree, explain, fingerName } from './optimizer.js';
import { ACTIONS, DEFAULT_LAYOUT, ACTION_NAME, newGame, render, play } from './game.js';
import { toAutoHotkey, toJson, cheatSheet } from './export.js';
import { TAP_KEYS, TAP_ORDER, TAP_SECONDS, fitStrength, describe } from './calibrate.js';
import { replay, LATE_MS } from './simulate.js';
import { PRESETS } from './presets.js';

const $ = (id) => document.getElementById(id);
const FINGER_COLOR = { pinky: '#b48cf2', ring: '#f2a65a', middle: '#5fc7d3', index: '#7ed36b', thumb: '#f27fb2' };
const DRAW_WIDTH = { ...KEY_WIDTH, Enter: 1.5, ShiftRight: 2 };
const UNIT = 52;
const SEED = 11;
const MIN_PRESSES = 25;

const EXAMPLE = `# Example: a top-down action game. Replace with your own game's keys.
Move = WASD
Dodge = Space, often, with Move
Attack = J, constant, mash, with Move
Block = K, often, hold, with Move, Attack
Heal = L, rare
Skill = U, sometimes, with Move
Interact = E, sometimes
Map = M, rare`;

export const state = {
  profile: null,
  defaults: null, // action -> key the game expects
  names: null, // action -> label
  source: null, // 'game' | 'sample' | 'description'
  gameTitle: 'Lantern Run',
  result: null, // { layout, hand, detail }
  baseline: null, // { layout, hand, cost }
  locked: {},
  view: 'new',
  runs: [],
  playing: null,
  logs: [], // every usable recorded round of Lantern Run, so the profile keeps learning
  strength: null, // learned finger weights from the hand check
  tapSide: null,
  tapReport: null,
  tapping: null,
};

// ---------- step 1: getting a profile ----------

function setTab(name) {
  for (const t of document.querySelectorAll('.tab')) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  for (const p of document.querySelectorAll('.pane')) p.hidden = p.dataset.pane !== name;
}

function renderControls(layout) {
  const ul = $('controls');
  ul.innerHTML = '';
  for (const a of ACTIONS) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="kbd">${esc(keyLabel(layout[a.id]))}</span><span>${esc(a.name)}</span>`;
    ul.appendChild(li);
  }
}

function startRound(layout, label, onDone) {
  if (state.playing) return;
  const canvas = $('game');
  renderControls(layout);
  setTab('play');
  $('playBtn').disabled = true;
  $('tryBtn').disabled = true;
  canvas.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  canvas.focus?.();
  state.playing = play(canvas, layout, {
    seed: SEED,
    onEnd: ({ log, result }) => {
      state.playing = null;
      $('playBtn').disabled = false;
      $('tryBtn').disabled = !canTry();
      state.runs.push({ label, ...result });
      renderRuns();
      onDone(log, result);
    },
  });
}

function useProfile(profile, defaults, names, source, title) {
  state.profile = profile;
  state.defaults = defaults;
  state.names = names;
  state.source = source;
  state.gameTitle = title;
  state.locked = {};
  state.result = null;
  $('result').hidden = true;
  renderLearned();
  $('step2').classList.remove('off');
  $('fitBtn').disabled = false;
  $('fitErr').textContent = '';
  for (const id of ['dlAhk', 'dlJson', 'copySheet', 'tryBtn']) $(id).disabled = true;
  $('step3').classList.add('off');
  $('tryText').textContent = source === 'description'
    ? `Your layout is for ${title}. The test game uses its own actions, so try the layout in ${title} itself.`
    : 'Play Lantern Run again with the new one-handed keys and compare.';
}

// Join recorded rounds into one timeline, with a gap between them, so the profile
// learns from every round you play, not just the first.
export function joinLogs(logs) {
  const out = [];
  let offset = 0;
  for (const log of logs) {
    if (!log.length) continue;
    const t0 = log[0].t;
    for (const e of log) out.push({ ...e, t: e.t - t0 + offset });
    offset = out[out.length - 1].t + 1000;
  }
  return out;
}

export function useRecording(log, source = 'game', { keep = false } = {}) {
  const presses = log.filter((e) => e.type === 'down').length;
  if (presses < MIN_PRESSES) {
    $('fitErr').textContent = '';
    if (!keep) showLearnedError(`Only ${presses} key ${presses === 1 ? 'press was' : 'presses were'} recorded. Play a little longer so Handspan can see how you play.`);
    return false;
  }
  if (source === 'sample' || state.source === 'description' || state.source === 'sample') state.logs = [];
  state.logs.push(log);
  const profile = buildProfile(joinLogs(state.logs), Object.keys(DEFAULT_LAYOUT));
  if (keep && state.profile && state.source !== 'description') {
    // a later round: update what was learned but keep the layout and locks on screen
    state.profile = profile;
    renderLearned();
    return true;
  }
  useProfile(profile, { ...DEFAULT_LAYOUT }, { ...ACTION_NAME }, source, 'Lantern Run');
  return true;
}

// A first guess for players who can't use the game's two-handed keys at all. It is built
// from a generic guess of how an action game is played, then each recorded round replaces
// the guess with how this person actually plays.
const STARTER_GUESS = `Move = WASD
dash = Space, often, with Move
attack = J, constant, mash, with Move
shield = K, often, hold, with Move, attack
potion = L, rare
bomb = U, sometimes, with Move`;
const starterCache = {};
export function starterLayout(side) {
  if (!starterCache[side]) starterCache[side] = optimize(parseDescription(STARTER_GUESS).profile, { side, iters: 1500 }).layout;
  return starterCache[side];
}

export function useDescription(text, title) {
  const { profile, defaults, errors } = parseDescription(text);
  const n = Object.keys(profile.actions).length;
  if (errors.length || n < 2) {
    $('descErr').textContent = errors.length ? errors.slice(0, 3).join(' · ') : 'List at least two actions.';
    return false;
  }
  const keys = Object.values(defaults);
  if (new Set(keys).size !== keys.length) {
    $('descErr').textContent = 'Two actions use the same key. Give each action its own key.';
    return false;
  }
  $('descErr').textContent = '';
  const names = Object.fromEntries(Object.keys(profile.actions).map((a) => [a, ACTION_NAME[a] && ['up', 'left', 'down', 'right'].includes(a) ? ACTION_NAME[a] : a]));
  useProfile(profile, defaults, names, 'description', title || 'your game');
  return true;
}

function showLearnedError(msg) {
  const box = $('learned');
  box.hidden = false;
  $('bars').innerHTML = `<li class="err" style="display:block">${esc(msg)}</li>`;
  $('chords').innerHTML = '';
}

function renderLearned() {
  const { profile, names } = state;
  $('learned').hidden = false;
  const n = state.source === 'game' ? state.logs.length : 0;
  $('learnedTitle').textContent = n > 1 ? `What Handspan learned from your ${n} rounds` : 'What Handspan learned about how you play';
  const rows = Object.entries(profile.actions).sort((a, b) => b[1].presses - a[1].presses);
  const max = Math.max(...rows.map(([, s]) => s.presses), 1);
  $('bars').innerHTML = rows
    .map(([a, s]) => {
      const tags = [s.holdSec > s.presses * 0.3 ? 'held' : '', s.mash > s.presses * 0.25 ? 'tapped fast' : ''].filter(Boolean).join(', ');
      return `<li><span>${esc(names[a])}${tags ? ` <span class="muted">(${tags})</span>` : ''}</span><span class="bar" style="width:${Math.max(3, (s.presses / max) * 100)}%"></span><span class="n">${Math.round(s.presses)}</span></li>`;
    })
    .join('');
  const chords = Object.entries(profile.together).sort((a, b) => b[1] - a[1]).slice(0, 5);
  $('chords').innerHTML = chords.length
    ? chords.map(([k, n]) => {
      const [a, b] = k.split('|');
      return `<li>${esc(names[a])} + ${esc(names[b])} <span class="muted">· ${Math.round(n)} a minute</span></li>`;
    }).join('')
    : '<li class="muted">No keys held together.</li>';
}

// ---------- step 2: building the layout ----------

function options() {
  return {
    side: [...document.querySelectorAll('input[name="side"]')].find((r) => r.checked)?.value || 'left',
    maxReach: Number($('reach').value),
    avoidPinky: $('noPinky').checked,
  };
}

function handOptions() {
  const o = options();
  return state.strength && state.tapSide === o.side ? { ...o, strength: state.strength } : o;
}

export function fit() {
  if (!state.profile) return null;
  const opt = handOptions();
  const n = Object.keys(state.profile.actions).length;
  const hand0 = makeHand(opt);
  const keep = Object.fromEntries(Object.entries(state.locked).filter(([, c]) => hand0.keys[c] || makeHand({ ...opt, shift: opt.side === 'left' ? 1 : -1 }).keys[c]));
  const res = optimize(state.profile, { ...opt, keep });
  if (!res || !Number.isFinite(res.detail.total)) {
    const reach = Object.keys(hand0.keys).length;
    $('fitErr').textContent = reach < n
      ? `This hand can reach ${reach} keys, but the game needs ${n}. Allow a longer reach or use the little finger.`
      : 'No layout fits these settings. Unlock some keys or allow a longer reach.';
    $('result').hidden = true;
    return null;
  }
  $('fitErr').textContent = '';
  const base = nearestFree(state.profile, state.defaults, hand0, KEYS);
  state.result = res;
  state.baseline = base ? { layout: base, hand: hand0, cost: layoutCost(state.profile, hand0, base) } : null;
  state.view = 'new';
  renderResult();
  $('step3').classList.remove('off');
  for (const id of ['dlAhk', 'dlJson', 'copySheet']) $(id).disabled = false;
  $('tryBtn').disabled = !canTry();
  return res;
}

function canTry() {
  return !!state.result && state.source !== 'description' && !state.playing;
}

function renderResult() {
  const { profile, defaults, result, baseline, names } = state;
  $('result').hidden = false;
  const n = Object.keys(profile.actions).length;
  const unreachable = layoutCost(profile, makeHand(handOptions()), defaults).unreachable.length;
  const pct = baseline ? Math.round((1 - result.detail.total / baseline.cost.total) * 100) : null;
  const sfBefore = baseline ? baseline.cost.sameFingerChords : null;
  const sfAfter = result.detail.sameFingerChords;
  $('metrics').innerHTML = [
    metric(`${unreachable} of ${n}`, `actions out of reach with ${esc(state.gameTitle)}'s own keys`),
    pct !== null ? metric(`${pct > 0 ? '−' : '+'}${Math.abs(pct)}%`, 'finger effort compared with moving each key to the nearest free key', pct > 0) : '',
    sfBefore !== null ? metric(`${Math.round(sfBefore)} → ${Math.round(sfAfter)}`, 'times a minute one finger has to hold two keys at once', sfAfter < sfBefore) : '',
    replayMetric(),
  ].join('');
  renderViewSwitch();
  drawKeyboard();
  const tbody = $('mapBody');
  tbody.innerHTML = '';
  for (const a of Object.keys(profile.actions)) {
    const tr = document.createElement('tr');
    const f = result.detail.finger[a];
    tr.innerHTML = `<td>${esc(names[a])}</td><td><span class="kbd">${esc(keyLabel(defaults[a]))}</span></td><td><span class="kbd">${esc(keyLabel(result.layout[a]))}</span></td><td><span style="color:${FINGER_COLOR[f]}">${esc(cap(fingerName(f)))}</span></td><td><input type="checkbox" aria-label="Lock ${esc(names[a])}" ${state.locked[a] ? 'checked' : ''}></td>`;
    tr.querySelector('input').addEventListener('change', (e) => {
      if (e.target.checked) state.locked[a] = result.layout[a];
      else delete state.locked[a];
    });
    tbody.appendChild(tr);
  }
  const label = (a) => names[a];
  const why = baseline ? explain(profile, baseline.hand, baseline.layout, result.hand, result.layout, label) : [];
  if (result.hand.shift) why.push(`Your hand rests one key ${result.hand.side === 'left' ? 'to the right' : 'to the left'} of the usual typing position, which puts more keys in easy reach.`);
  if (result.hand.strength && state.tapReport && state.tapSide === result.hand.side) why.push(...describe(state.tapReport).slice(0, 2));
  const rc = replayCheck();
  if (rc && rc.before.avgDelayMs > rc.after.avgDelayMs + 5) why.push(`Replaying your recorded play with one hand, presses would land about ${Math.round(rc.after.avgDelayMs)} ms after you meant them, compared with ${Math.round(rc.before.avgDelayMs)} ms with the nearest-free-key remap.`);
  if (!why.length) why.push('Each action went to the easiest key that does not clash with the keys you press with it.');
  $('why').innerHTML = why.map((s) => `<li>${esc(s)}</li>`).join('');
  $('legend').innerHTML = Object.entries(FINGER_COLOR).map(([f, c]) => `<span style="--c:${c}">${cap(f)}</span>`).join('') + '<span style="--c:#1d212c">In reach, unused</span><span style="--c:#f07a6a">Out of reach</span>';
}

// Replay the recorded rounds through a one-hand model: how many presses would land late?
export function replayCheck() {
  const { result, baseline } = state;
  if (!result || !baseline || state.source === 'description' || !state.logs.length) return null;
  const log = joinLogs(state.logs);
  return { before: replay(log, baseline.layout, baseline.hand), after: replay(log, result.layout, result.hand) };
}

function replayMetric() {
  const r = replayCheck();
  if (!r) return '';
  const pc = (x) => `${Math.round(x.lateShare * 100)}%`;
  return metric(`${pc(r.before)} → ${pc(r.after)}`, `of your recorded presses would land more than ${LATE_MS} ms late with one hand (replay check)`, r.after.lateShare < r.before.lateShare);
}

function metric(big, lbl, good) {
  return `<div class="metric"><div class="big${good ? ' good' : ''}">${big}</div><div class="lbl">${lbl}</div></div>`;
}

function renderViewSwitch() {
  let bar = $('viewBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'viewBar';
    bar.className = 'tabs';
    bar.setAttribute('role', 'tablist');
    $('keyboard').parentNode.before(bar);
  }
  const views = [['new', 'Handspan layout'], ['base', 'Nearest free key'], ['orig', `${state.gameTitle}'s keys`]];
  bar.innerHTML = '';
  for (const [v, text] of views) {
    if (v === 'base' && !state.baseline) continue;
    const b = document.createElement('button');
    b.className = 'tab';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(state.view === v));
    b.textContent = text;
    b.addEventListener('click', () => {
      state.view = v;
      renderViewSwitch();
      drawKeyboard();
    });
    bar.appendChild(b);
  }
}

export function viewLayout() {
  const { result, baseline, defaults } = state;
  if (state.view === 'base' && baseline) return { layout: baseline.layout, hand: baseline.hand };
  if (state.view === 'orig') return { layout: defaults, hand: baseline ? baseline.hand : result.hand };
  return { layout: result.layout, hand: result.hand };
}

function drawKeyboard() {
  const { layout, hand } = viewLayout();
  const byCode = {};
  for (const [a, c] of Object.entries(layout)) byCode[c] = a;
  const kb = $('keyboard');
  kb.innerHTML = '';
  const offset = 0.65;
  let maxX = 0;
  for (const row of ALL_ROWS) {
    for (const code of row) {
      const k = KEYS[code];
      const w = DRAW_WIDTH[code] || 1;
      const left = (k.x - w / 2 + offset) * UNIT;
      maxX = Math.max(maxX, left + w * UNIT);
      const el = document.createElement('div');
      el.className = 'key';
      el.style.left = `${left + 2}px`;
      el.style.top = `${k.y * UNIT + 2}px`;
      el.style.width = `${w * UNIT - 4}px`;
      el.style.height = `${UNIT - 4}px`;
      const a = byCode[code];
      const reach = hand.keys[code];
      if (reach) el.classList.add('zone');
      let title = keyLabel(code);
      if (a) {
        el.classList.add('used');
        el.style.background = reach ? FINGER_COLOR[reach.best.finger] : '#f07a6a';
        title += ` · ${state.names[a]}${reach ? ` · ${fingerName(reach.best.finger)}` : ' · out of reach'}`;
      }
      el.title = title;
      el.innerHTML = `<span class="cap">${esc(keyLabel(code))}</span>${a ? `<span class="act">${esc(shortName(state.names[a]))}</span>` : ''}`;
      const homeKey = Object.entries(hand.home).find(([f, h]) => f !== 'thumb' && Math.abs(h.x - k.x) < 0.3 && h.y === k.y);
      if (homeKey) el.insertAdjacentHTML('beforeend', '<span class="home"></span>');
      kb.appendChild(el);
    }
  }
  kb.style.width = `${maxX + 4}px`;
  kb.style.height = `${5 * UNIT + 4}px`;
}

// ---------- step 3: try and export ----------

function renderRuns() {
  const t = $('runs');
  t.hidden = !state.runs.length;
  t.querySelector('tbody').innerHTML = state.runs
    .map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.label)}</td><td>${r.score}</td><td>${r.hits}</td></tr>`)
    .join('');
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exports() {
  const { result, defaults, names, gameTitle } = state;
  const finger = Object.fromEntries(Object.entries(result.detail.finger).map(([a, f]) => [a, fingerName(f)]));
  return {
    ahk: toAutoHotkey(result.layout, defaults, names, { game: gameTitle }),
    json: JSON.stringify(toJson(result.layout, defaults, names, { game: gameTitle, hand: result.hand.side, restShift: result.hand.shift, ...options(), fingerWeights: result.hand.strength }), null, 2),
    sheet: `Handspan layout for ${gameTitle} (${result.hand.side} hand)\n` + cheatSheet(result.layout, names, finger),
  };
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'game';
}

// ---------- hand check (tapping test) ----------

const FINGER_LABEL = { index: 'Index finger', middle: 'Middle finger', ring: 'Ring finger', pinky: 'Pinky finger', thumb: 'Thumb' };

export function applyTaps(taps, side) {
  const fit = fitStrength(taps);
  if (!fit.reference) {
    $('tapStatus').textContent = 'Not enough taps. Try again.';
    return null;
  }
  state.strength = fit.strength;
  state.tapReport = fit.report;
  state.tapSide = side;
  $('tapStatus').textContent = `Measured (${side} hand)`;
  const lines = describe(fit.report);
  const rows = TAP_ORDER.filter((f) => fit.report[f] && fit.report[f].interval).map((f) => {
    const r = fit.report[f];
    return `${FINGER_LABEL[f]}: ${(1000 / r.interval).toFixed(1)} taps a second`;
  });
  const res = $('tapResult');
  res.hidden = false;
  res.innerHTML = [...lines, rows.join(' · ')].filter(Boolean).map((t) => `<li>${esc(t)}</li>`).join('');
  return fit;
}

function startTapTest() {
  if (state.tapping || state.playing) return;
  const side = options().side;
  const keys = TAP_KEYS[side];
  const order = TAP_ORDER.filter((f) => !(f === 'pinky' && $('noPinky').checked));
  const taps = {};
  let i = -1;
  let phase = 'ready';
  let phaseEnd = 0;
  const panel = $('tapPanel');
  panel.hidden = false;
  panel.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  $('tapResult').hidden = true;
  $('tapSteps').innerHTML = order.map((f) => `<li data-f="${f}">${FINGER_LABEL[f]}</li>`).join('');
  const keyEl = $('tapKey');
  const onKey = (e) => {
    if (phase !== 'go') return;
    const f = order[i];
    if (e.code !== keys[f]) return;
    e.preventDefault();
    if (e.repeat) return;
    taps[f].push(performance.now());
    $('tapCount').textContent = `${taps[f].length} taps`;
    keyEl.classList.add('hit');
    setTimeout(() => keyEl.classList.remove('hit'), 70);
  };
  const next = () => {
    i++;
    if (i >= order.length) return finish(true);
    const f = order[i];
    taps[f] = [];
    phase = 'ready';
    phaseEnd = performance.now() + 1500;
    keyEl.textContent = keyLabel(keys[f]);
    keyEl.classList.toggle('wide', keys[f] === 'Space');
    keyEl.style.setProperty('--c', FINGER_COLOR[f]);
    $('tapTitle').textContent = FINGER_LABEL[f];
    $('tapSub').textContent = 'Get ready…';
    $('tapCount').textContent = '0 taps';
    for (const li of $('tapSteps').children) li.className = order.indexOf(li.dataset.f) < i ? 'done' : li.dataset.f === f ? 'now' : '';
  };
  const tick = () => {
    const now = performance.now();
    if (phase === 'ready' && now >= phaseEnd) {
      phase = 'go';
      phaseEnd = now + TAP_SECONDS * 1000;
      $('tapSub').textContent = `Tap ${keyLabel(keys[order[i]])} with your ${FINGER_LABEL[order[i]].toLowerCase()} as fast as feels comfortable.`;
    } else if (phase === 'go' && now >= phaseEnd) next();
    const left = phase === 'go' ? (phaseEnd - now) / (TAP_SECONDS * 1000) : 1;
    $('tapBar').style.width = `${Math.max(0, Math.min(1, 1 - left)) * 100}%`;
  };
  const timer = setInterval(tick, 50);
  window.addEventListener('keydown', onKey);
  function finish(done) {
    clearInterval(timer);
    window.removeEventListener('keydown', onKey);
    state.tapping = null;
    panel.hidden = true;
    if (done) {
      applyTaps(taps, side);
      if (state.result) fit();
    }
  }
  state.tapping = { cancel: () => finish(false) };
  next();
}

function roundLayout() {
  const v = $('roundKeys').value;
  if (v === 'left' || v === 'right') return { layout: starterLayout(v), label: `One-hand starter (${v})` };
  return { layout: DEFAULT_LAYOUT, label: 'Two hands (game keys)' };
}

// ---------- helpers and wiring ----------

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function shortName(n) {
  let s = String(n).replace(/\s*\(.*?\)/g, '').replace(/^Move /i, '').trim();
  if (s.length > 8) {
    const words = s.split(/\s+/);
    const last = words.pop();
    // "Ability 3" -> "Abil 3", so numbered actions stay apart; otherwise keep the last word
    s = /^\d+$/.test(last) && words.length ? `${words[0].slice(0, 4)} ${last}` : last;
  }
  s = s.length > 8 ? s.slice(0, 7) + '.' : s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function init() {
  $('desc').value = EXAMPLE;
  renderControls(DEFAULT_LAYOUT);
  const canvas = $('game');
  canvas.setAttribute('tabindex', '0');
  const ctx = canvas.getContext('2d');
  if (ctx) render(newGame(SEED), ctx);
  for (const t of document.querySelectorAll('.tab[data-tab]')) t.addEventListener('click', () => setTab(t.dataset.tab));
  $('roundKeys').addEventListener('change', () => renderControls(roundLayout().layout));
  $('playBtn').addEventListener('click', () => {
    const { layout, label } = roundLayout();
    startRound(layout, label, (log) => {
      if (useRecording(log, 'game')) $('step2').scrollIntoView?.({ behavior: 'smooth' });
    });
  });
  $('useDesc').addEventListener('click', () => useDescription($('desc').value, $('gameName').value.trim()));
  $('preset').addEventListener('change', (e) => {
    const p = PRESETS[e.target.value];
    $('desc').value = p ? p.text : EXAMPLE;
    $('gameName').value = p ? p.title : '';
    $('descErr').textContent = '';
  });
  $('useSample').addEventListener('click', async () => {
    const res = await fetch('samples/sample-recording.json');
    const data = await res.json();
    useRecording(data.log, 'sample');
  });
  $('fitBtn').addEventListener('click', fit);
  $('tapBtn').addEventListener('click', startTapTest);
  $('tapCancel').addEventListener('click', () => state.tapping && state.tapping.cancel());
  $('tryBtn').addEventListener('click', () => {
    if (!canTry()) return;
    startRound(state.result.layout, `One hand (${state.result.hand.side})`, (log) => {
      if (state.source === 'game' && useRecording(log, 'game', { keep: true })) {
        $('tryNote').textContent = `Handspan also learned from this round (${state.logs.length} rounds so far). Build again to use it.`;
      }
    });
  });
  $('dlAhk').addEventListener('click', () => download(`handspan-${slug(state.gameTitle)}.ahk`, exports().ahk, 'text/plain'));
  $('dlJson').addEventListener('click', () => download(`handspan-${slug(state.gameTitle)}.json`, exports().json, 'application/json'));
  $('copySheet').addEventListener('click', async () => {
    const text = exports().sheet;
    try {
      await navigator.clipboard.writeText(text);
      $('copySheet').textContent = 'Copied';
    } catch {
      download(`handspan-${slug(state.gameTitle)}.txt`, text, 'text/plain');
    }
    setTimeout(() => ($('copySheet').textContent = 'Copy cheat sheet'), 1500);
  });
}

if (typeof window !== 'undefined' && !globalThis.HANDSPAN_NO_AUTOINIT) init();
