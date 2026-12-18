// Guided gyro calibration: known whole-cube quarter turns -> true sensor-to-cube axis mapping and turn scale.
// Uses qmul / qinv / qnorm / mapAxes / latest / ref from the main page script.
(() => {
const $ = id => document.getElementById(id);
const D = 180 / Math.PI;
const unitQ = q => { q = qnorm(q); return q[3] < 0 ? q.map(v => -v) : q; };
const angleOf = q => 2 * Math.acos(Math.min(1, unitQ(q)[3]));
function axisAngle(q) {
  q = unitQ(q); const th = 2 * Math.acos(Math.min(1, q[3])), s = Math.sin(th / 2) || 1;
  return [[q[0] / s, q[1] / s, q[2] / s], th];
}
const qang = (a, b) => angleOf(qmul(a, qinv(b)));
const rotQ = (u, deg) => { const h = deg / 2 / D, s = Math.sin(h); return [u[0] * s, u[1] * s, u[2] * s, Math.cos(h)]; };
// whole-cube rotations as named in cube notation: clockwise seen from +axis = -90 degrees
const ROT = { y: rotQ([0, 1, 0], -90), x: rotQ([1, 0, 0], -90), z: rotQ([0, 0, 1], -90) };
const EXPECT = { y: ROT.y, x: ROT.x, z: ROT.z, yx: qmul(ROT.x, ROT.y) };

// 3x3 helpers (row-major arrays of rows)
const mm = (A, B) => A.map(r => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
const mv = (A, v) => A.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const tr = A => [0, 1, 2].map(i => A.map(r => r[i]));
function inv3(m) {
  const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [[A, -(b * i - c * h), b * f - c * e], [B, a * i - c * g, -(a * f - c * d)], [C, -(a * h - b * g), a * e - b * d]].map(r => r.map(x => x / det));
}
function orthonormalize(M) {  // nearest orthogonal matrix (polar decomposition by iteration)
  for (let k = 0; k < 30; k++) { const T = tr(inv3(M)); M = M.map((r, i) => r.map((x, j) => (x + T[i][j]) / 2)); }
  return M;
}

const delta = (mode, q, home) => unitQ(mode === 'world' ? qmul(q, qinv(home)) : qmul(qinv(home), q));
// One sensor increment -> the same increment in cube axes: map the rotation vector with M, scale per cube axis.
function stepQ(c, d) {
  const [ax, th] = axisAngle(d), r = mv(c.M, ax).map((v, i) => v * th * c.k[i]);
  const t = Math.hypot(...r);
  if (t < 1e-9) return [0, 0, 0, 1];
  const s = Math.sin(t / 2) / t;
  return [r[0] * s, r[1] * s, r[2] * s, Math.cos(t / 2)];
}
function integrate(c, path, D = [0, 0, 0, 1]) {  // add up corrected increments along a recorded path
  for (let i = 1; i < path.length; i++) {
    const d = delta(c.mode, path[i], path[i - 1]);
    D = qnorm(c.mode === 'world' ? qmul(stepQ(c, d), D) : qmul(D, stepQ(c, d)));
  }
  return D;
}
function fit(mode, caps, paths) {
  const before = { y: 'home0', x: 'home_x', z: 'home_z' };  // the hold each turn started from
  const rows = ['y', 'x', 'z'].map(n => axisAngle(delta(mode, caps[n], caps[before[n]])));
  const A = tr(rows.map(r => r[0]));                                  // sensor axes as columns
  const E = tr(['y', 'x', 'z'].map(n => axisAngle(EXPECT[n])[0]));    // cube axes as columns
  const M = orthonormalize(mm(E, inv3(A)));
  const angles = rows.map(r => r[1] * D);
  // per cube axis: x, y, z  (rows are in y, x, z order)
  const k = [90 / angles[1], 90 / angles[0], 90 / angles[2]].map(v => Math.min(1.5, Math.max(0.6, v)));
  const c = { mode, M, k };
  const axisErr = ['y', 'x', 'z'].map((n, i) => Math.acos(Math.min(1, mv(M, rows[i][0]).reduce((s, v, j) => s + v * axisAngle(EXPECT[n])[0][j], 0))) * D);
  const comboErr = qang(integrate(c, paths.yx), EXPECT.yx) * D;
  const backErr = qang(integrate(c, paths.yx.concat(paths.home_end.slice(1))), [0, 0, 0, 1]) * D;
  return { c, angles, axisErr, comboErr, backErr, score: comboErr + backErr };
}
function oldMappingErr(caps) {  // the mapping used before calibration, on the same check turn
  const q = qnorm(qmul(mapAxes(caps.yx), qinv(mapAxes(caps.home_yx))));
  return qang(q, EXPECT.yx) * D;
}

// ---- guided steps ----
const STEPS = [
  ['home0', null, 'Hold the cube white on top, green facing you. Keep it still.'],
  ['y', 'y', 'Turn the whole cube a quarter turn so the <b>red</b> side faces you (a y rotation). Hold it still.'],
  ['home_x', null, 'Back to the start: white on top, green facing you. Hold still.'],
  ['x', 'x', 'Roll the top away from you so <b>green</b> ends up on top (an x rotation). Hold still.'],
  ['home_z', null, 'Back to the start: white on top, green facing you. Hold still.'],
  ['z', 'z', 'Tilt the cube clockwise like a steering wheel, so <b>white</b> faces right (a z rotation). Hold still.'],
  ['home_yx', null, 'Back to the start: white on top, green facing you. Hold still.'],
  ['yx', 'yx', 'Two turns: first <b>red</b> to the front (y), then roll it so <b>red</b> is on top (x). Hold still.'],
  ['home_end', null, 'Back to the start one last time. Hold still.'],
];
let run = null;  // { step, caps, buf }

function startCal() {
  run = { step: 0, caps: {}, buf: [], lastCap: null, armed: true, path: [], paths: {} };
  $('calbox').hidden = false;
  show();
}
function stopCal(msg) {
  run = null;
  $('calmsg').innerHTML = msg || '';
  $('calsteps').textContent = '';
  $('calprog').style.width = '0';
  if (!msg) $('calbox').hidden = true;
}
function show(extra = '') {
  const [, , text] = STEPS[run.step];
  $('calsteps').textContent = `Calibration step ${run.step + 1} of ${STEPS.length}`;
  $('calmsg').innerHTML = text + (extra ? `<br><span class="warnt">${extra}</span>` : '');
}

function onSample(t, q) {
  if (!run) return;
  q = unitQ(q);
  run.path.push(q);
  // a new hold only counts once the cube has clearly moved away from the previous one
  if (!run.armed) { if (qang(q, run.lastCap) > 45 / D) { run.armed = true; run.buf = []; } else return; }
  run.buf.push({ t, q });
  while (run.buf.length && run.buf[0].t < t - 1300) run.buf.shift();
  const still = run.buf.length > 5 && t - run.buf[0].t > 1100 && run.buf.every(s => qang(s.q, q) < 1.5 / D);
  const spread = run.buf.reduce((m, s) => Math.max(m, qang(s.q, q)), 0) * D;
  $('calprog').style.width = (still ? 100 : Math.max(0, 100 - spread * 20) * Math.min(1, (t - run.buf[0].t) / 1100)) + '%';
  if (!still) return;
  const [name, turn] = STEPS[run.step];
  if (turn) {  // sanity check the size of the turn just made
    const homeName = STEPS[run.step - 1][0];
    const deg = angleOf(qmul(q, qinv(run.caps[homeName]))) * D;
    const want = turn === 'yx' ? 120 : 90;
    if (Math.abs(deg - want) > 40) { run.buf = []; show(`That looked like a ${deg.toFixed(0)}° turn; expected about ${want}°. Try this step again.`); return; }
  }
  if (name.startsWith('home') && name !== 'home0') {
    const off = qang(q, run.caps.home0) * D;
    if (off > 40) { run.buf = []; show(`That is ${off.toFixed(0)}° away from the starting position. Go back to white on top, green facing you.`); return; }
  }
  run.caps[name] = q; run.lastCap = q; run.armed = false; run.buf = [];
  run.paths[name] = run.path; run.path = [q];
  if (++run.step < STEPS.length) return show();
  finish(run.caps);
}

function finish(caps) {
  const fits = ['world', 'body'].map(m => fit(m, caps, run.paths)).sort((a, b) => a.score - b.score);
  const best = fits[0], before = oldMappingErr(caps);
  const homes = ['home_x', 'home_z', 'home_yx', 'home_end'].map(n => qang(caps[n], caps.home0) * D);
  const c = best.c;
  c.report = {
    date: new Date().toISOString(), before: +before.toFixed(1), after: +best.comboErr.toFixed(1),
    turnAngles: best.angles.map(a => +a.toFixed(1)), scale: c.k.map(v => +v.toFixed(3)), backErr: +best.backErr.toFixed(1), axisErr: best.axisErr.map(a => +a.toFixed(1)),
    returnHome: +(homes.reduce((a, b) => a + b, 0) / homes.length).toFixed(1), mode: c.mode, det: +det3(c.M).toFixed(2),
  };
  window.CAL = c; live.home = caps.home_end; keys = [];
  save(c);
  stopCal(report(c.report));
}
const det3 = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
function report(r) {
  return `<b>Calibrated.</b> On the two-turn check the cube was off by <b>${r.before}°</b> with the old mapping and <b>${r.after}°</b> now.<br>
    The sensor reported your quarter turns as ${r.turnAngles.join('°, ')}° (scale ×${r.scale.join(' / ×')} for x / y / z); after each return home it was ${r.returnHome}° off on average.
    <br><span class="small">Press <b>C</b> (or Re-centre) while holding white up, green front whenever it drifts.</span>`;
}

// ---- saving: on the server, so it survives restarts ----
async function save(c) {
  try { await fetch('/calib', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) }); } catch {}
}
fetch('/calib').then(r => r.ok ? r.json() : null).then(c => {
  if (c && c.M) { window.CAL = c; keys = []; $('calstate').textContent = `Calibrated ${new Date(c.report.date).toLocaleDateString()}: ${c.report.after}° on the check turn.`; }
}).catch(() => {});

// ---- hooks used by the page ----
// Map the total rotation since home (no step-by-step adding up, so nothing of ours accumulates).
// The measured scale is only applied if it is clearly off; within 5% of 1 it is measurement noise.
const live = { home: null };
window.calStep = q => {
  q = unitQ(q);
  if (!live.home) live.home = q;
  const c = window.CAL, k = c.k.every(v => Math.abs(v - 1) < 0.05) ? [1, 1, 1] : c.k;
  return stepQ({ ...c, k }, delta(c.mode, q, live.home));
};
function recentre() {
  if (!latest) return;
  if (window.CAL) { live.home = unitQ(latest); keys = []; }
  else ref = mapAxes(latest);
}
window.recentre = recentre;
$('calstart').onclick = () => run ? stopCal() : startCal();
$('calclose').onclick = () => stopCal();
addEventListener('keydown', e => { if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey) recentre(); });
addEventListener('cube', ({ detail: m }) => { if (m.type === 'gyro') onSample(m.t, m.q); });
window._calib = { fit, integrate, live, EXPECT, finish, oldMappingErr, rotQ, unitQ };
})();
