// Setup Engineer - Le Mans Ultimate: finds the game, lists and reads its setup files (.svm), reads the live garage.
// The game itself is only ever read (GET requests). Changes are saved as a NEW .svm; an existing file is never overwritten.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { analyse } = require('./lmu-analyse');

const API = 'http://127.0.0.1:6397/rest/garage/';   // the game's own local garage API, there while it runs

function steamPath() {
  return new Promise((resolve) => execFile('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { windowsHide: true }, (e, out) => {
    const m = !e && /SteamPath\s+REG_SZ\s+(.+)/.exec(out); resolve(m ? path.normalize(m[1].trim()) : 'C:\\Program Files (x86)\\Steam'); }));
}
function libraries(steam) {
  const libs = [steam];
  try { const t = fs.readFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'), 'utf8');
    for (const m of t.matchAll(/"path"\s+"([^"]+)"/g)) libs.push(m[1].replace(/\\\\/g, '\\')); } catch (e) {}
  return libs;
}
let found = null;
async function settingsDir() {
  if (found) return found;
  for (const lib of libraries(await steamPath())) {
    const player = path.join(lib, 'steamapps', 'common', 'Le Mans Ultimate', 'UserData', 'player');
    if (fs.existsSync(player)) return (found = path.join(player, 'Settings'));
  }
  return null;
}
// a path inside the Settings folder, or an error
function inside(dir, rel) {
  const f = path.resolve(dir, String(rel));
  if (!f.toLowerCase().startsWith(dir.toLowerCase() + path.sep) || !/\.svm$/i.test(f)) throw new Error('Not an LMU setup file');
  return f;
}
async function list() {
  const dir = await settingsDir(); if (!dir) return { dir: null, files: [] };
  const files = [];
  const walk = (d) => { let L = []; try { L = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const x of L) { const f = path.join(d, x.name);
      if (x.isDirectory()) walk(f); else if (/\.svm$/i.test(x.name)) files.push({ rel: path.relative(dir, f), time: fs.statSync(f).mtimeMs }); } };
  walk(dir);
  return { dir, files: files.sort((a, b) => b.time - a.time) };
}
async function read(rel) {
  const dir = await settingsDir(); if (!dir) throw new Error('Le Mans Ultimate not found');
  return fs.readFileSync(inside(dir, rel), 'latin1');   // latin1 keeps every byte as it is
}
async function save(fromRel, name, text) {
  const dir = await settingsDir(); if (!dir) throw new Error('Le Mans Ultimate not found');
  const clean = String(name).replace(/\.svm$/i, '').trim();
  if (!clean || clean.length > 80 || !/^[\w][\w .+()-]*$/.test(clean) || clean.endsWith('.')) throw new Error('Use letters, numbers, spaces, - and _ in the name');
  const rel = path.join(path.dirname(path.relative(dir, inside(dir, fromRel))), clean + '.svm');
  try { fs.writeFileSync(inside(dir, rel), text, { encoding: 'latin1', flag: 'wx' }); }   // wx: fails if the file exists
  catch (e) { throw new Error(e.code === 'EEXIST' ? 'A setup with that name already exists' : e.message); }
  return rel;
}
async function live() {
  const get = async (p) => { const r = await fetch(API + p, { signal: AbortSignal.timeout(3000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  try { const [garage, s] = await Promise.all([get('getPlayerGarageData'), get('summary')]);
    if (!garage || !garage.VM_REAR_WING || !s || !s.car) return null;
    return { garage, entry: (s.car.name || '').replace(/\s+\d+(\.\d+)+$/, ''), setup: s.activeSetup || '', unsaved: !!s.unsavedChanges, fixed: !!s.fixedSetupRace, veh: s.car.vehFile || '',
      car: ((s.car.fullPathTree || '').split(',').pop() || s.car.name || '').trim(), track: (s.track && s.track.name) || '' };
  } catch (e) { return null; }   // game not running, or no car loaded
}

// ---------- recordings (UserData\Telemetry\*.duckdb) ----------
let ENV = null;   // { bridge(), cache() } from main.js
async function gameDir() { const d = await settingsDir(); return d ? path.resolve(d, '..', '..', '..') : null; }
async function recs() {
  const g = await gameDir(); if (!g) return { dir: null, files: [] };
  const dir = path.join(g, 'UserData', 'Telemetry'); let L = [];
  try { L = fs.readdirSync(dir).filter((n) => /\.duckdb$/i.test(n)); } catch (e) {}
  const files = L.map((name) => { const s = fs.statSync(path.join(dir, name)); return { name, size: s.size, time: s.mtimeMs }; });
  return { dir, files: files.sort((a, b) => b.time - a.time) };
}
function sql(dll, queries) {
  return new Promise((resolve, reject) => {
    const p = spawn(ENV.bridge(), ['--lmu-sql', dll], { windowsHide: true }), out = [];
    const t = setTimeout(() => { p.kill(); reject(new Error('Reading the recording took too long')); }, 120000);
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.stdout.on('data', (d) => out.push(d));
    p.on('close', () => { clearTimeout(t); try { const j = JSON.parse(Buffer.concat(out).toString('utf8')); if (j.error) reject(new Error(j.error)); else resolve(j); } catch (e) { reject(new Error('The recording could not be read')); } });
    p.stdin.on('error', () => {}); p.stdin.end(queries.join('\n;;\n'));
  });
}
// Channels are plain columns without a time: they run from the first to the last GPS Time at a steady rate, so a row's time comes from
// its position. Events carry their own time (ts). Wheels are in the order left front, right front, left rear, right rear.
const W = [1, 2, 3, 4], each = (f) => W.map(f).join(', ');
const used = (v) => `first(${v} ORDER BY tt) - last(${v} ORDER BY tt)`;
const perLap = (table, cols, from) => `SELECT i, ${cols} FROM (SELECT x.*, s.a + x.rowid * (s.b - s.a) / greatest(c.n - 1, 1) AS tt FROM ${from || `"${table}"`} x, span s, (SELECT count(*) n FROM "${table}") c) q JOIN laps ON tt >= laps.a AND tt < laps.b GROUP BY i ORDER BY i`;
const events = (t) => `SELECT ts, value FROM "${t}" ORDER BY ts`;
const QUERIES = {
  meta: 'SELECT key, value FROM metadata',
  laps: 'SELECT i, n, a, b, done FROM laps ORDER BY i',
  times: events('Lap Time'), pits: events('In Pits'), sectors: events('Current Sector'),
  speed: perLap('Ground Speed', 'max(value)'),
  fuel: perLap('Fuel Level', used('value') + ', last(value ORDER BY tt)'),
  energy: perLap('Virtual Energy', used('value') + ', last(value ORDER BY tt)'),
  press: perLap('TyresPressure', each((w) => `avg(value${w})`)),
  carcass: perLap('TyresCarcassTemp', each((w) => `avg(value${w})`)),
  left: perLap('TyresTempLeft', each((w) => `avg(value${w})`)),
  centre: perLap('TyresTempCentre', each((w) => `avg(value${w})`)),
  right: perLap('TyresTempRight', each((w) => `avg(value${w})`)),
  wear: perLap('Tyres Wear', each((w) => used('value' + w))),
  tread: perLap('Tyres Wear', each((w) => `last(value${w} ORDER BY tt)`)),
  low: perLap('RideHeights', each((w) => `quantile_cont(value${w}, 0.01) * 1000`)),
  fast: perLap('RideHeights', each((w) => `avg(value${w}) FILTER (WHERE kmh > 200) * 1000`), '(SELECT r.*, r.rowid AS rowid, v.value AS kmh FROM "RideHeights" r JOIN "Ground Speed" v ON v.rowid = r.rowid)'),
  // ten samples a second from the last 15 finished laps, for the balance; channels run at 5, 10, 50 and 100 a second, so rows line up by position
  trace: `WITH g AS (SELECT x.rowid k, x.value ay, s.a + x.rowid * (s.b - s.a) / greatest(c.n - 1, 1) tt FROM "G Force Lat" x, span s, (SELECT count(*) n FROM "G Force Lat") c),
    keep AS (SELECT * FROM laps WHERE done AND i > 1 ORDER BY i DESC LIMIT 15)
    SELECT i, tt, d.value, ay, v.value, st.value, th.value, br.value, tc.value::INT,
      (su.value1 IN (2,3,4))::INT + (su.value2 IN (2,3,4))::INT + (su.value3 IN (2,3,4))::INT + (su.value4 IN (2,3,4))::INT
    FROM g JOIN keep ON tt >= a AND tt < b JOIN "Lap Dist" d ON d.rowid = k JOIN "Ground Speed" v ON v.rowid = k * 10 JOIN "Steering Pos" st ON st.rowid = k * 10
      JOIN "Throttle Pos" th ON th.rowid = k * 5 JOIN "Brake Pos" br ON br.rowid = k * 5 JOIN "TC" tc ON tc.rowid = k * 10
      JOIN "SurfaceTypes" su ON su.rowid = k // 2 ORDER BY k`,
  track: 'SELECT avg(value) FROM "Track Temperature"', air: 'SELECT avg(value) FROM "Ambient Temperature"',
};
const CACHE_V = 5;   // raise when the numbers below change, so recordings are read again
async function rec(name) {
  const g = await gameDir(); if (!g) throw new Error('Le Mans Ultimate not found');
  if (path.basename(String(name)) !== name || !/\.duckdb$/i.test(name)) throw new Error('Not an LMU recording');
  const file = path.join(g, 'UserData', 'Telemetry', name), st = fs.statSync(file, { throwIfNoEntry: false }) || (() => { throw new Error('That recording is no longer there. Press Refresh.'); })(), key = [CACHE_V, st.size, Math.round(st.mtimeMs)].join('|');
  const cacheFile = path.join(ENV.cache(), name.replace(/\.duckdb$/i, '.json'));
  try { const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); if (c.key === key) return c.rec; } catch (e) {}
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'se-lmu-')), 'rec.duckdb');   // read a copy: the game may still be writing the file
  let R;
  try {
    await fs.promises.copyFile(file, tmp);
    const names = Object.keys(QUERIES);
    const all = await sql(path.join(g, 'duckdb.dll'), ["ATTACH '" + tmp.replace(/'/g, "''") + "' AS r (READ_ONLY)", 'USE r',
      'CREATE TEMP TABLE span AS SELECT min(value) a, max(value) b FROM "GPS Time"',
      'CREATE TEMP TABLE laps AS SELECT row_number() OVER w i, value n, ts a, coalesce(lead(ts) OVER w, (SELECT b FROM span) + 0.001) b, lead(ts) OVER w IS NOT NULL done FROM "Lap" WINDOW w AS (ORDER BY ts)',
      ...names.map((k) => QUERIES[k])]);
    if (all.slice(0, 4).some((x) => x.error)) throw new Error('This recording can\'t be read yet. If LMU is still recording, leave the session and press Refresh.');
    R = Object.fromEntries(names.map((k, i) => [k, all[i + 4].rows || []]));   // a channel the game didn't record is just empty
  } finally { try { fs.rmSync(path.dirname(tmp), { recursive: true, force: true }); } catch (e) {} }
  const out = tidy(R);
  try { fs.mkdirSync(ENV.cache(), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify({ key, rec: out })); } catch (e) {}
  return out;
}
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v);
function tidy(R) {
  const meta = Object.fromEntries(R.meta), ev = (k) => R[k].map(([t, v]) => [+t, +v]), times = ev('times'), pits = ev('pits'), sect = ev('sectors');
  const by = (k) => new Map(R[k].map(([i, ...v]) => [+i, v.map(num)])), M = Object.fromEntries(['speed', 'fuel', 'energy', 'press', 'carcass', 'left', 'centre', 'right', 'wear', 'tread', 'low', 'fast'].map((k) => [k, by(k)]));
  const inPit = (a, b) => pits.some(([t, v], i) => v > 0 && t < b && (i + 1 < pits.length ? pits[i + 1][0] : Infinity) > a);
  const laps = R.laps.map(([i, n, a, b, done], x) => {
    i = +i; a = +a; b = +b; const whole = x > 0 && done === 'true', pit = inPit(a, b);
    const t = times.find(([ts, v]) => v > 0 && Math.abs(ts - b) < 1), g = (k) => M[k].get(i) || [];
    const s2 = sect.find(([ts, v]) => v === 2 && ts > a && ts < b), s3 = sect.find(([ts, v]) => v === 0 && ts > a && ts < b);   // LMU numbers the sectors 1, 2, 0
    return { i, n: +n, secs: b - a, time: whole && t ? t[1] : null, whole, pit, sectors: whole && s2 && s3 && s3[0] > s2[0] ? [s2[0] - a, s3[0] - s2[0], b - s3[0]] : null,
      vmax: g('speed')[0] ?? null, fuel: pit ? null : g('fuel')[0] ?? null, fuelLeft: g('fuel')[1] ?? null, ve: pit ? null : g('energy')[0] ?? null, veLeft: g('energy')[1] ?? null,
      press: g('press'), carcass: g('carcass'), left: g('left'), centre: g('centre'), right: g('right'), wear: pit ? [] : g('wear'), tread: g('tread'), low: g('low'), fast: g('fast') };
  });
  let garage = null; try { garage = JSON.parse(meta.CarSetup); } catch (e) {}
  const clean = new Set(laps.filter((l) => l.whole && !l.pit).map((l) => l.i));
  const rows = R.trace.map((r) => r.map(Number)).filter((r) => clean.has(r[0])).map(([i, t, dist, ay, v, steer, thr, brk, tc, off]) => ({ i, t, dist, ay, v, steer, thr, brk, tc, off }));
  // no tyre window is published for LMU, so a lap is cold when its carcass average is over 5 C below the warmest lap of the run
  const heat = (l) => (l.carcass.length === 4 && l.carcass.every(Number.isFinite) ? l.carcass.reduce((a, b) => a + b, 0) / 4 : NaN), top = Math.max(...laps.map(heat).filter(Number.isFinite));
  for (const l of laps) l.cold = heat(l) < top - 5;
  // every full lap cold: the warmest of them still gives a first read of the balance (its slides stay marked as cold)
  const full = laps.filter((l) => l.whole && !l.pit), only = full.length && full.every((l) => l.cold) ? full.reduce((a, b) => (heat(b) > heat(a) ? b : a)) : null;
  const car = analyse(rows, meta.CarClass || '', garage && garage.VM_STEER_LOCK && garage.VM_STEER_LOCK.stringValue, new Set(laps.filter((l) => l.cold && l !== only).map((l) => l.i)));
  if (only) { car.coldOnly = true; for (const x of car.slides) x.cold = true; }
  return { car, entry: meta.CarName || '', cls: meta.CarClass || '', track: meta.TrackLayout || meta.TrackName || '', session: meta.SessionType || '', weather: meta.WeatherConditions || '',
    trackTemp: num((R.track[0] || [])[0]), airTemp: num((R.air[0] || [])[0]), laps, garage };
}

function register(ipcMain, env) {
  ENV = env;
  const h = (name, fn) => ipcMain.handle(name, async (_e, ...a) => { try { return { ok: await fn(...a) }; } catch (e) { return { error: e.message }; } });
  h('lmu:list', list); h('lmu:read', read); h('lmu:save', save); h('lmu:live', live); h('lmu:recs', recs); h('lmu:rec', rec);
}
module.exports = { register };
