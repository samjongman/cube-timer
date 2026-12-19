// Phone version: talks to the GAN 356i over Web Bluetooth (Bluefy on iPhone, Chrome on Android/desktop)
// and keeps solves and calibration in this browser, so no laptop server is needed.
// It sends the same messages the laptop server sent ('state', 'gyro', 'reset') as window 'cube' events.
(() => {
// ---------- storage: answer the page's /solves, /calib and /reset requests locally ----------
const LS = { solves: 'gan.solves', calib: 'gan.calib', state: 'gan.state' };
// localStorage, or memory if the browser refuses it (then solves only last until the page closes)
let store; try { store = window.localStorage; store.getItem('x'); } catch { store = null; }
const mem = {};
const load = (k, d) => { try { const v = store ? store.getItem(k) : mem[k]; return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k, v) => { const t = JSON.stringify(v); if (store) store.setItem(k, t); else mem[k] = t; };
// The laptop calibration fits this cube's sensor, so it is the starting point until the phone has its own.
const LAPTOP_CALIB = {"mode": "world", "M": [[0.26129799331871595, -0.9649003749998313, -0.02627974529551696], [0.011008781914320302, -0.024244839554785944, 0.9996454343794732], [-0.9651954027078533, -0.26149465401829464, 0.004287249873419222]], "k": [0.9595678348455842, 0.9737230096897752, 0.9825205635506776], "report": {"date": "2026-12-18T14:20:20.291Z", "before": 25.1, "after": 4.9, "turnAngles": [92.4, 93.8, 91.6], "scale": [0.96, 0.974, 0.983], "backErr": 5, "axisErr": [2.3, 0.2, 2.3], "returnHome": 3.9, "mode": "world", "det": 1}};
if (!load(LS.calib, null) && LAPTOP_CALIB) save(LS.calib, LAPTOP_CALIB);

const reply = (body, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const realFetch = window.fetch.bind(window);
window.fetch = (url, opt = {}) => {
  const u = String(url), method = (opt.method || 'GET').toUpperCase();
  const body = opt.body ? JSON.parse(opt.body) : null;
  if (u === '/solves' && method === 'GET') return reply(load(LS.solves, []));
  if (u === '/solves' && method === 'POST') {
    const solves = load(LS.solves, []);
    body.id = solves.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    solves.push(body); save(LS.solves, solves); return reply(body);
  }
  const m = u.match(/^\/solves\/(\d+)$/);
  if (m) {
    const id = +m[1]; let solves = load(LS.solves, []);
    if (method === 'DELETE') solves = solves.filter(x => x.id !== id);
    else solves.forEach(x => { if (x.id === id) x.penalty = body.penalty ?? x.penalty; });
    save(LS.solves, solves); return reply({ ok: true });
  }
  if (u === '/calib' && method === 'GET') { const c = load(LS.calib, null); return reply(c, c ? 200 : 404); }
  if (u === '/calib' && method === 'POST') { save(LS.calib, body); return reply({ ok: true }); }
  if (u === '/reset') {
    facelets = SOLVED; save(LS.state, facelets);
    emit({ type: 'reset', ok: true, facelets });
    return reply({ ok: true });
  }
  return realFetch(url, opt);
};

// ---------- AES-128 (ECB, one 16-byte block at a time), enough for the cube's packets ----------
const SBOX = new Uint8Array(256), INV = new Uint8Array(256);
(() => {
  let p = 1, q = 1;
  do {
    p = p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0); p &= 0xff;
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 0xff; if (q & 0x80) q ^= 0x09;
    const x = q ^ ((q << 1 | q >> 7) & 0xff) ^ ((q << 2 | q >> 6) & 0xff) ^ ((q << 3 | q >> 5) & 0xff) ^ ((q << 4 | q >> 4) & 0xff) ^ 0x63;
    SBOX[p] = x; INV[x] = p;
  } while (p !== 1);
  SBOX[0] = 0x63; INV[0x63] = 0;
})();
const xt = a => ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
const mul = (a, b) => { let r = 0; while (b) { if (b & 1) r ^= a; a = xt(a); b >>= 1; } return r; };
function expandKey(k) {
  const w = [...k];
  for (let i = 16, rc = 1; i < 176; i += 4) {
    let t = w.slice(i - 4, i);
    if (i % 16 === 0) { t = [SBOX[t[1]] ^ rc, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]]; rc = xt(rc); }
    for (let j = 0; j < 4; j++) w.push(w[i - 16 + j] ^ t[j]);
  }
  return w;
}
function aes(key) {
  const w = expandKey(key);
  const addKey = (s, r) => { for (let i = 0; i < 16; i++) s[i] ^= w[r * 16 + i]; };
  const shift = (s, inv) => { const t = s.slice(); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) s[c * 4 + r] = t[((inv ? c - r + 4 : c + r) % 4) * 4 + r]; };
  const mix = (s, m) => { for (let c = 0; c < 4; c++) { const a = s.slice(c * 4, c * 4 + 4); for (let r = 0; r < 4; r++) s[c * 4 + r] = mul(a[0], m[(4 - r) % 4]) ^ mul(a[1], m[(5 - r) % 4]) ^ mul(a[2], m[(6 - r) % 4]) ^ mul(a[3], m[(7 - r) % 4]); } };
  return {
    enc(b) { const s = [...b]; addKey(s, 0); for (let r = 1; r < 10; r++) { s.forEach((v, i) => s[i] = SBOX[v]); shift(s); mix(s, [2, 3, 1, 1]); addKey(s, r); } s.forEach((v, i) => s[i] = SBOX[v]); shift(s); addKey(s, 10); return s; },
    dec(b) { const s = [...b]; addKey(s, 10); for (let r = 9; r > 0; r--) { shift(s, true); s.forEach((v, i) => s[i] = INV[v]); addKey(s, r); mix(s, [14, 11, 13, 9]); } shift(s, true); s.forEach((v, i) => s[i] = INV[v]); addKey(s, 0); return s; },
  };
}
// keys the GAN firmware uses (from csTimer), indexed by the second byte of the firmware version
const KEYS = [[198,202,21,223,79,110,19,182,119,13,230,89,58,175,186,162], [67,226,91,214,125,220,120,216,7,96,163,218,130,60,1,241]];
function makeCodec(version, hw) {
  const idx = version >> 8 & 0xff;
  if (!(version > 0x010007 && (version & 0xfffe00) === 0x010000) || idx >= KEYS.length) return { dec: b => [...b], enc: b => [...b] };
  const key = KEYS[idx].slice();
  for (let i = 0; i < 6; i++) key[i] = (key[i] + hw[5 - i]) & 0xff;
  const a = aes(key);
  return {
    dec(b) { b = [...b]; if (b.length > 16) { const o = b.length - 16; b.splice(o, 16, ...a.dec(b.slice(o))); } b.splice(0, 16, ...a.dec(b.slice(0, 16))); return b; },
    enc(b) { b = [...b]; b.splice(0, 16, ...a.enc(b.slice(0, 16))); if (b.length > 16) { const o = b.length - 16; b.splice(o, 16, ...a.enc(b.slice(o))); } return b; },
  };
}
window._aes = { aes, makeCodec };

// ---------- the cube ----------
const SOLVED = 'URFDLB'.split('').map(f => f.repeat(9)).join('');
const SUF = '-0000-1000-8000-00805f9b34fb', ch = n => '0000' + n + SUF;
let facelets = load(LS.state, null), connected = false, device = null, status = { battery: null, fw: null };
const emit = m => window.dispatchEvent(new CustomEvent('cube', { detail: m }));
const setState = (s, extra = {}) => { Object.assign(status, extra); emit({ type: 'state', status: s, ...status, facelets }); };
const bytes = dv => [...new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength)];
function decodeFacelets(v) {
  let s = '';
  for (let i = 0; i < 18; i += 3) {
    const face = v[i ^ 1] << 16 | v[(i + 1) ^ 1] << 8 | v[(i + 2) ^ 1];
    for (let j = 21; j >= 0; j -= 3) { const c = face >> j & 7; s += c < 6 ? 'URFDLB'[c] : '?'; if (j === 12) s += 'URFDLB'[i / 3]; }
  }
  return s;
}
const valid = fl => typeof fl === 'string' && fl.length === 54 && [...'URFDLB'].every(f => fl.split(f).length === 10);

const errText = e => { if (e == null) return String(e); if (typeof e !== 'object') return String(e); const parts = [e.name, e.message, e.code].filter(x => x != null && x !== ''); if (parts.length) return parts.join(' '); try { return JSON.stringify(e); } catch { return String(e); } };
const say = t => { const h = document.getElementById('hint'); if (h) { h.textContent = t; h.style.color = 'var(--warn)'; } };
async function connect(all) {
  if (!navigator.bluetooth) { const t = 'This browser has no Bluetooth for web pages. On iPhone, open this page in the Bluefy app.'; setState(t); say(t); return; }
  try {
    if (device && all) device = null;
    if (!device) {
      say(all ? 'Pick your cube (GAN-…) from the list.' : 'Looking for the cube: turn it a little to wake it, then pick GAN-… from the list.');
      const opts = { optionalServices: [ch('180a'), ch('fff0')] };
      device = await navigator.bluetooth.requestDevice(all ? { acceptAllDevices: true, ...opts } : { filters: [{ namePrefix: 'GAN' }], ...opts });
      say('Connecting to ' + (device.name || 'the cube') + '…');
      device.addEventListener('gattserverdisconnected', () => { connected = false; setState('disconnected, reconnecting…'); setTimeout(run, 1000); });
    }
    await run();
  } catch (e) { device = null; const t = 'Not connected: ' + errText(e); setState(t); say(t + ' (if the cube was not listed, wake it by turning it, or try Show all devices)'); }
}
let running = false;
async function run() {
  if (running || !device) return;
  running = true;
  try {
    setState('connecting');
    const gatt = await device.gatt.connect();
    const info = await gatt.getPrimaryService(ch('180a')), svc = await gatt.getPrimaryService(ch('fff0'));
    const vb = bytes(await (await info.getCharacteristic(ch('2a28'))).readValue());
    const hw = bytes(await (await info.getCharacteristic(ch('2a23'))).readValue());
    const version = vb[0] << 16 | vb[1] << 8 | vb[2];
    const { dec, enc } = makeCodec(version, hw);
    const [f2, f5, f7] = await Promise.all(['fff2', 'fff5', 'fff7'].map(n => svc.getCharacteristic(ch(n))));
    const battery = dec(bytes(await f7.readValue()))[7];
    if (!valid(facelets)) facelets = decodeFacelets(dec(bytes(await f2.readValue())));
    if (!valid(facelets)) facelets = SOLVED;
    save(LS.state, facelets);
    connected = true;
    setState('connected', { battery, fw: `${version >> 16}.${version >> 8 & 0xff}.${version & 0xff}` });
    let lastCnt = null, lastBat = Date.now();
    while (device.gatt.connected) {
      const t0 = Date.now();
      const v = dec(bytes(await f5.readValue()));
      const t = (t0 + Date.now()) / 2;
      const dv = new DataView(new Uint8Array(v).buffer);
      const g = [0, 2, 4, 6, 8, 10].map(o => dv.getInt16(o, true));
      const [x, y, z] = g.slice(0, 3).map(n => n / 16384);
      const msg = { type: 'gyro', q: [x, y, z, Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z))], raw: g.slice(0, 3), raw2: g.slice(3), t };
      const cnt = v[12];
      if (lastCnt !== null && cnt !== lastCnt) {
        const n = Math.min((cnt - lastCnt) & 0xff, 6);
        const moves = v.slice(19 - n, 19).filter(m => m < 18).map(m => 'URFDLB'[Math.floor(m / 3)] + ['', '2', "'"][m % 3]);
        for (const mv of moves) facelets = window._timer.apply(facelets, mv);
        save(LS.state, facelets);
        msg.moves = moves; msg.facelets = facelets;
      }
      lastCnt = cnt;
      emit(msg);
      if (Date.now() - lastBat > 30000) { lastBat = Date.now(); setState('connected', { battery: dec(bytes(await f7.readValue()))[7] }); }
    }
  } catch (e) {
    connected = false;
    setState('connection lost (' + errText(e) + '), retrying…'); say('Connection lost: ' + errText(e) + ' (retrying)');
    setTimeout(() => { running = false; run(); }, 1500);
    return;
  }
  running = false;
}
window.connectCube = connect;
window.cubeSolved = () => { if (confirm('Is the real cube solved right now? The screen will be set to solved.')) fetch('/reset', { method: 'POST' }); };

// ---------- export / import of solves (same file format as the laptop's solves.json) ----------
window.exportSolves = async () => {
  const text = JSON.stringify(load(LS.solves, []), null, 1);
  const file = new File([text], 'solves.json', { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch {} }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = 'solves.json'; a.click();
};
window.importSolves = file => file.text().then(t => {
  const add = JSON.parse(t), solves = load(LS.solves, []);
  const seen = new Set(solves.map(s => s.date));
  let id = solves.reduce((m, x) => Math.max(m, x.id), 0);
  for (const s of add) if (!seen.has(s.date)) solves.push({ ...s, id: ++id });
  solves.sort((a, b) => a.date < b.date ? -1 : 1);
  save(LS.solves, solves); location.reload();
});
addEventListener('load', () => {
  setState(navigator.bluetooth ? 'tap Connect cube' : 'no Bluetooth in this browser: on iPhone open this page in Bluefy');
  if (!store) document.getElementById('status2').textContent += ' (this browser will not keep solves after closing: export them)';
});
})();
