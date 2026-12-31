// Setup Engineer - Le Mans Ultimate: finds the game, lists and reads its setup files (.svm), reads the live garage.
// The game itself is only ever read (GET requests). Changes are saved as a NEW .svm; an existing file is never overwritten.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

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
    return { garage, setup: s.activeSetup || '', unsaved: !!s.unsavedChanges, fixed: !!s.fixedSetupRace, veh: s.car.vehFile || '',
      car: ((s.car.fullPathTree || '').split(',').pop() || s.car.name || '').trim(), track: (s.track && s.track.name) || '' };
  } catch (e) { return null; }   // game not running, or no car loaded
}

function register(ipcMain) {
  const h = (name, fn) => ipcMain.handle(name, async (_e, ...a) => { try { return { ok: await fn(...a) }; } catch (e) { return { error: e.message }; } });
  h('lmu:list', list); h('lmu:read', read); h('lmu:save', save); h('lmu:live', live);
}
module.exports = { register };
