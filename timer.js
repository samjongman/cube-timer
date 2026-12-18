// Smart-cube timer: scramble guide -> inspection -> first turn starts -> solved stops -> saved on the server.
(() => {
// ---- facelet cube (URFDLB order, same as the server) ----
const SOLVED = 'URFDLB'.split('').map(f => f.repeat(9)).join('');
const POS = {
  U: (r, c) => [[c - 1, 1, r - 1], [0, 1, 0]], R: (r, c) => [[1, 1 - r, 1 - c], [1, 0, 0]],
  F: (r, c) => [[c - 1, 1 - r, 1], [0, 0, 1]], D: (r, c) => [[c - 1, -1, 1 - r], [0, -1, 0]],
  L: (r, c) => [[-1, 1 - r, c - 1], [-1, 0, 0]], B: (r, c) => [[1 - c, 1 - r, -1], [0, 0, -1]],
};
const ST = []; for (const f of 'URFDLB') for (let i = 0; i < 9; i++) ST.push(POS[f](Math.floor(i / 3), i % 3));
const key = (p, n) => p.join() + '|' + n.join();
const IDX = new Map(ST.map(([p, n], i) => [key(p, n), i]));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cw = (v, a) => { const d = dot(a, v), c = [a[1] * v[2] - a[2] * v[1], a[2] * v[0] - a[0] * v[2], a[0] * v[1] - a[1] * v[0]]; return [0, 1, 2].map(i => a[i] * d - c[i] + 0); };
const PERM = {};
'URFDLB'.split('').forEach((f, fi) => {
  const a = ST[fi * 9 + 4][1], src = [...Array(54).keys()];
  ST.forEach(([p, n], i) => { if (dot(p, a) === 1) src[IDX.get(key(cw(p, a), cw(n, a)))] = i; });
  PERM[f] = src;
});
const amount = m => ({ '': 1, '2': 2, "'": 3 })[m.slice(1)];
function apply(s, m) { for (let k = 0; k < amount(m); k++) s = PERM[m[0]].map(j => s[j]).join(''); return s; }
const moveName = (f, r) => f + ['', '', '2', "'"][r];

// ---- scrambles: 20 random moves, no repeated face, no X Y X on one axis ----
const AXIS = { U: 0, D: 0, R: 1, L: 1, F: 2, B: 2 };
function genScramble(n = 20) {
  const out = [];
  while (out.length < n) {
    const f = 'URFDLB'[Math.floor(Math.random() * 6)];
    const a = out[out.length - 1], b = out[out.length - 2];
    if (a && a[0] === f) continue;
    if (a && b && AXIS[a[0]] === AXIS[f] && AXIS[b[0]] === AXIS[f]) continue;
    out.push(f + ['', '2', "'"][Math.floor(Math.random() * 3)]);
  }
  return out;
}

// ---- state ----
const $ = id => document.getElementById(id);
const clock = $('clock'), hint = $('hint');
let cur = null;           // tracked cube state
let phase = 'wait';       // wait | scramble | inspect | ready | run | done
let scr = [], prog = [], idx = 0, fix = [], target = null;
let inspStart = 0, inspMs = 0, runStart = 0, runMoves = [], lastResult = null;
let solves = [];

function newScramble() {
  if (!cur) return;
  scr = genScramble();
  prog = scr.map(m => ({ f: m[0], r: amount(m) }));
  idx = 0; fix = [];
  target = scr.reduce(apply, cur);
  phase = 'scramble';
  setClock(lastResult ? lastResult : '0.00', lastResult ? 'done' : 'idle');
  hint.textContent = 'Apply the scramble (white on top, green in front). Timing starts after inspection, on your first turn.';
  drawScramble();
}

function drawScramble() {
  $('scramble').innerHTML = prog.map((p, i) => {
    const txt = i === idx && p.r !== amount(scr[i]) ? `${moveName(p.f, p.r)}` : scr[i];
    return `<span class="${i < idx ? 'done' : i === idx && phase === 'scramble' && !fix.length ? 'cur' : ''}">${txt}</span>`;
  }).join(' ');
  $('fix').textContent = fix.length ? 'Undo: ' + fix.slice().reverse().map(x => moveName(x.f, x.r)).join(' ') : '';
}

function guide(m) {  // follow the scramble, collecting wrong turns to undo
  const d = amount(m), f = m[0];
  if (!fix.length && idx < prog.length && prog[idx].f === f) {
    prog[idx].r = (prog[idx].r - d + 4) % 4;
    if (prog[idx].r === 0) idx++;
  } else {
    const top = fix[fix.length - 1];
    if (top && top.f === f) { top.r = (top.r - d + 4) % 4; if (!top.r) fix.pop(); }
    else fix.push({ f, r: (4 - d) % 4 });
  }
}

const fmt = ms => {
  if (ms === Infinity) return 'DNF';
  const s = ms / 1000;
  return s >= 60 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}` : s.toFixed(2);
};
function setClock(text, cls) { clock.textContent = text; clock.className = cls; }

function onMove(m, t) {
  cur = apply(cur, m);
  if (phase === 'scramble') {
    guide(m);
    if (cur === target) startInspection(t);
    drawScramble();
  } else if (phase === 'inspect' || phase === 'ready') {
    inspMs = phase === 'inspect' ? t - inspStart : 0;
    phase = 'run'; runStart = t; runMoves = [[m, 0]];
    $('scramble').innerHTML = ''; $('fix').textContent = '';
    hint.textContent = 'Solving… (Esc to abandon)';
    if (cur === SOLVED) finish(t);
  } else if (phase === 'run') {
    runMoves.push([m, Math.round(t - runStart)]);
    if (cur === SOLVED) finish(t);
  }  // phase 'done' lasts only while saving; the next scramble is built from the state after these turns
}

function startInspection(t) {
  $('scramble').innerHTML = ''; $('fix').textContent = '';
  if ($('insp').checked) { phase = 'inspect'; inspStart = t; hint.textContent = 'Inspection: your first turn starts the timer.'; }
  else { phase = 'ready'; setClock('0.00', 'insp'); hint.textContent = 'Ready: your first turn starts the timer.'; }
}

async function finish(t) {
  const ms = Math.round(t - runStart);
  const penalty = inspMs > 17000 ? 'DNF' : inspMs > 15000 ? '+2' : null;
  phase = 'done';
  const solve = { date: new Date().toISOString(), time_ms: ms, penalty, scramble: scr.join(' '), inspection_ms: Math.round(inspMs),
                  turns: runMoves.length, moves: runMoves };
  lastResult = fmt(eff(solve)) + (penalty === '+2' ? '+' : '');
  setClock(lastResult, 'done');
  hint.textContent = `Solved in ${runMoves.length} turns (${(runMoves.length / (ms / 1000)).toFixed(2)} TPS). Saving…`;
  try {
    const saved = await fetch('/solves', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(solve) }).then(r => r.json());
    solves.push(saved);
    hint.textContent = `Saved. ${runMoves.length} turns, ${(runMoves.length / (ms / 1000)).toFixed(2)} TPS. Next scramble below.`;
  } catch {
    solves.push({ ...solve, id: -Date.now() });
    hint.textContent = 'Could not save this solve to the server.';
  }
  drawSolves();
  const note = hint.textContent;
  newScramble();
  hint.textContent = note.replace('Next scramble below.', 'Apply the next scramble.');
}

function abandon() {
  if (phase === 'run' || phase === 'inspect' || phase === 'ready') { lastResult = null; hint.textContent = 'Abandoned, not recorded.'; }
  newScramble();
}

// ---- stats ----
const eff = s => s.penalty === 'DNF' ? Infinity : s.time_ms + (s.penalty === '+2' ? 2000 : 0);
function avgOf(list) {  // WCA average: drop best and worst
  if (list.length < 3) return null;
  const t = list.map(eff).sort((a, b) => a - b).slice(1, -1);
  return t.includes(Infinity) ? Infinity : t.reduce((a, b) => a + b, 0) / t.length;
}
function avgAt(i, n) { return i + 1 >= n ? avgOf(solves.slice(i + 1 - n, i + 1)) : null; }
function bestAvg(n) { let b = null; for (let i = n - 1; i < solves.length; i++) { const a = avgAt(i, n); if (a !== null && (b === null || a < b)) b = a; } return b; }
function drawStats() {
  const ok = solves.map(eff).filter(x => x !== Infinity);
  const last = solves.length - 1;
  const cells = [
    ['Best', ok.length ? fmt(Math.min(...ok)) : '–'],
    ['Mean', ok.length ? fmt(ok.reduce((a, b) => a + b, 0) / ok.length) : '–'],
    ['ao5', solves.length >= 5 ? fmt(avgAt(last, 5)) : '–'], ['Best ao5', bestAvg(5) !== null ? fmt(bestAvg(5)) : '–'],
    ['ao12', solves.length >= 12 ? fmt(avgAt(last, 12)) : '–'], ['Best ao12', bestAvg(12) !== null ? fmt(bestAvg(12)) : '–'],
  ];
  $('stats').innerHTML = cells.map(([a, b]) => `<div><span>${a}</span><b>${b}</b></div>`).join('');
}
function drawSolves() {
  $('nsolves').textContent = solves.length;
  $('solves').innerHTML = solves.map((s, i) => ({ s, i })).reverse().map(({ s, i }) => {
    const a5 = avgAt(i, 5);
    return `<div class="sv" data-id="${s.id}"><div class="top"><span class="a">${i + 1}.</span>
      <span class="t" title="Show scramble and moves">${fmt(eff(s))}${s.penalty === '+2' ? '+' : ''} <span class="a">${a5 !== null ? 'ao5 ' + fmt(a5) : ''}</span></span>
      <span><button data-p="+2" class="${s.penalty === '+2' ? 'on' : ''}">+2</button> <button data-p="DNF" class="${s.penalty === 'DNF' ? 'on' : ''}">DNF</button> <button data-del title="Delete">✕</button></span></div>
      <div class="more">${new Date(s.date).toLocaleString()} · ${s.turns} turns · ${(s.turns / (s.time_ms / 1000)).toFixed(2)} TPS · inspection ${(s.inspection_ms / 1000).toFixed(1)} s<br>
      Scramble: ${s.scramble}<br>Solution: ${s.moves.map(m => m[0]).join(' ')}</div></div>`;
  }).join('');
  drawStats();
}
$('solves').addEventListener('click', async e => {
  const row = e.target.closest('.sv'); if (!row) return;
  const id = Number(row.dataset.id), s = solves.find(x => x.id === id);
  if (e.target.matches('[data-del]')) {
    if (!confirm('Delete this solve?')) return;
    await fetch('/solves/' + id, { method: 'DELETE' });
    solves = solves.filter(x => x.id !== id);
  } else if (e.target.matches('[data-p]')) {
    s.penalty = s.penalty === e.target.dataset.p ? null : e.target.dataset.p;
    await fetch('/solves/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ penalty: s.penalty }) });
  } else if (e.target.closest('.t')) { row.classList.toggle('open'); return; }
  drawSolves();
});

// ---- wiring ----
$('newscr').onclick = () => { lastResult = null; abandon(); };
$('insp').checked = localStorage.getItem('insp') !== 'off';
$('insp').onchange = () => localStorage.setItem('insp', $('insp').checked ? 'on' : 'off');
addEventListener('keydown', e => { if (e.key === 'Escape') abandon(); });
setInterval(() => {
  if (phase === 'inspect') {
    const left = 15 - (Date.now() - inspStart) / 1000;
    setClock(left > 0 ? Math.ceil(left) : left > -2 ? '+2' : 'DNF', 'insp');
  } else if (phase === 'run') setClock(fmt(Date.now() - runStart), 'run');
}, 33);

addEventListener('cube', ({ detail: m }) => {
  if ((m.type === 'state' || m.type === 'reset') && m.facelets && m.facelets !== cur) {
    const first = cur === null;
    cur = m.facelets;
    if (m.type === 'reset') hint.textContent = 'Cube set to solved.';
    if (first || phase === 'scramble' || m.type === 'reset') { lastResult = null; newScramble(); }
  } else if (m.type === 'gyro' && m.moves && cur) {
    for (const mv of m.moves) onMove(mv, m.t);
  }
});
window._timer = { onMove: (m, t) => onMove(m, t ?? Date.now()), get state() { return { phase, cur, target, idx, fix, scr }; }, apply, SOLVED };

fetch('/solves').then(r => r.json()).then(x => { solves = x; drawSolves(); }).catch(() => drawSolves());
drawStats();
})();
