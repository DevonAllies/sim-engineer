// Team server: the same team files the shared-folder team uses (laps, stints, events, members), kept on the
// Setup Engineer team server instead. You join with a code a teammate sends you; no Google Drive needed.
// Every team:* / event:* call from the app has a server version here, so the rest of the app doesn't know the difference.
const fs = require('fs'), path = require('path'), crypto = require('crypto');

// the team server (Cloudflare Worker); a different one can be set in settings.teamServer
const DEFAULT_SERVER = 'https://setup-engineer-team.setup-engineer-team.workers.dev';

module.exports = function teamCloud({ cfg, saveCfg, app, dataDir }) {
  const S = () => cfg.settings;
  // the code is also kept next to your database (DocumentsSetup Engineer), so the team survives even if the settings file can't be saved
  const mirror = () => path.join(dataDir(), 'team-server.json');
  const remember = () => { try { fs.mkdirSync(dataDir(), { recursive: true }); fs.writeFileSync(mirror(), JSON.stringify({ code: S().teamCode || '', name: S().teamName || '', server: S().teamServer || '', driver: S().teamDriver || '', teams: S().teams || [] }, null, 1)); } catch (e) {} };
  { let m = null; try { m = JSON.parse(fs.readFileSync(mirror(), 'utf8')); } catch (e) {}
    if (m) { if (!S().teamCode && m.code) { S().teamCode = m.code; S().teamName = m.name || ''; if (m.server) S().teamServer = m.server; }
      if (m.driver && !S().teamDriver) S().teamDriver = m.driver;
      if (Array.isArray(m.teams) && !(S().teams || []).length) S().teams = m.teams; } }
  // every team you're in ({code, name}); one of them is the current team (teamCode), the one your laps go to
  const teams = () => { if (!Array.isArray(S().teams)) S().teams = []; const T = S().teams;
    if (S().teamCode && !T.some(t => t.code === S().teamCode)) T.unshift({ code: S().teamCode, name: S().teamName || 'Team' });
    return T; };
  const addTeam = (code, nm) => { const T = teams(), t = T.find(x => x.code === code); if (t) t.name = nm || t.name; else T.push({ code, name: nm || 'Team' }); };
  // switch the current team; each team remembers its own current event
  const use = (code) => { const T = teams(), t = T.find(x => x.code === code); if (!t) return false;
    const ev = S().teamEvActive || (S().teamEvActive = {}); if (S().teamCode) ev[S().teamCode] = S().eventActive || '';
    S().teamCode = t.code; S().teamName = t.name; S().eventActive = ev[t.code] || ''; saveCfg(); remember(); return true; };
  teams();
  const on = () => !!S().teamCode;
  const server = () => String(S().teamServer || DEFAULT_SERVER).replace(/\/+$/, '');
  const name = () => S().teamName || 'Team';
  const cacheDir = () => path.join(app.getPath('userData'), 'team-cache');

  async function call(method, p, q, body, code) {
    const u = new URL(server() + p); for (const [k, v] of Object.entries(q || {})) u.searchParams.set(k, v);
    const r = await fetch(u, { method, headers: { 'x-team-code': code || S().teamCode || '' }, body, signal: AbortSignal.timeout(20000) });
    if (!r.ok) { let m = 'HTTP ' + r.status; try { m = (await r.json()).error || m; } catch (e) {} const err = new Error(m); err.status = r.status; throw err; }
    return r;
  }
  const keyOf = (rel) => { const k = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, ''); if (!k || k.includes('..')) throw new Error('bad path'); return k; };
  // on the wire the server takes plain ASCII names: anything else (é, ü, an emoji in a driver's name) travels as ~uXXXX and comes back as it was
  const enc = (k) => k.replace(/~/g, '~u007e').replace(/[^\w .,()@&+#'!=\/-]/g, c => '~u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  const dec = (k) => k.replace(/~u([0-9a-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  const list = async (prefix, ext) => { try { return (await (await call('GET', '/v1/list', { prefix: enc(prefix), ext: ext || '' })).json()).map(x => Object.assign(x, { k: dec(x.k) })); } catch (e) { return []; } };
  // lap files never change once written, so they're kept on disk after the first download
  const immutable = (k) => /(^|\/)laps\//.test(k) && k.endsWith('.json.gz');
  async function get(k) {
    const cf = immutable(k) ? path.join(cacheDir(), crypto.createHash('sha1').update(S().teamCode + '|' + k).digest('hex')) : '';
    if (cf) { try { return fs.readFileSync(cf); } catch (e) {} }
    try { const b = Buffer.from(await (await call('GET', '/v1/get', { k: enc(k) })).arrayBuffer());
      if (cf) { try { fs.mkdirSync(cacheDir(), { recursive: true }); fs.writeFileSync(cf, b); } catch (e) {} }
      return b; } catch (e) { return null; }
  }
  const put = async (k, bytes, ow) => { try { await call('PUT', '/v1/put', { k: enc(k), ow: ow ? '1' : '0' }, Buffer.from(bytes)); return k; } catch (e) { return null; } };
  const putJson = (k, o) => put(k, Buffer.from(JSON.stringify(o)), true);
  const getJson = async (k) => { const b = await get(k); if (!b) return null; try { return JSON.parse(b.toString('utf8')); } catch (e) { return null; } };
  const del = async (prefix) => { try { await call('POST', '/v1/del', { prefix: enc(prefix) }); return true; } catch (e) { return false; } };
  const safeId = (id) => String(id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, '-').replace(/\.\./g, '').trim().slice(0, 60);
  const evActive = () => safeId(S().eventActive);
  const evJsonCache = {};

  const calls = {
    'team:get': () => ({ dir: `team server · ${name()}`, cloud: { name: name(), code: S().teamCode, server: server() }, teams: teams().map(t => ({ code: t.code, name: t.name })), driver: S().teamDriver || '', auto: S().teamAuto !== false, eventDir: evActive() ? '@cloud' : '' }),
    'team:write': (rel, bytes) => put(keyOf(rel), bytes, false),
    'team:list': async (sub, ext) => {
      if (ext && ext.toLowerCase() === '.ibt') return [];          // raw recordings are too big for the server: laps are shared instead
      const e0 = ext || '.json.gz', subK = sub ? keyOf(sub) + '/' : '';
      const out = (await list(ext ? subK : 'laps/' + subK, e0)).map(x => ({ rel: x.k, size: x.s, time: x.t }));
      const ev = evActive(); if (ev && !ext) { const pre = `events/${ev}/`;
        for (const x of await list(pre + 'laps/' + subK, e0)) out.push({ rel: '@event/' + x.k.slice(pre.length), size: x.s, time: x.t }); }
      return out; },
    'team:read': (rel) => { rel = String(rel || ''); if (rel.startsWith('@event/')) { const ev = evActive(); return ev ? get(`events/${ev}/` + keyOf(rel.slice(7))) : null; } return get(keyOf(rel)); },
    'event:all': async () => { const L = await list('events/', '/event.json'), out = [];
      for (const x of L) { const id = x.k.split('/')[1]; const c = evJsonCache[x.k];
        let ev = c && c.t === x.t ? c.ev : await getJson(x.k); evJsonCache[x.k] = { t: x.t, ev };
        if (ev && ev.id === id) out.push(ev); }
      return { list: out, joined: S().eventJoined || [], declined: S().eventDeclined || [], active: S().eventActive || '' }; },
    'event:create': async (ev) => { if (!ev) return null; const id = safeId(ev.id); if (!id) return null; return (await putJson(`events/${id}/event.json`, Object.assign({}, ev, { id }))) ? id : null; },
    'event:write': (id, rel, bytes, overwrite) => { id = safeId(id); if (!id) return null; return put(`events/${id}/` + keyOf(rel), bytes, !!overwrite); },
    'event:list': async (id, sub, ext) => { id = safeId(id); if (!id) return []; const pre = `events/${id}/`;
      return (await list(pre + (sub ? keyOf(sub) + '/' : ''), ext || '.json.gz')).map(x => ({ rel: x.k.slice(pre.length), size: x.s, time: x.t })); },
    'event:read': (id, rel) => { id = safeId(id); return id ? get(`events/${id}/` + keyOf(rel)) : null; },
    'event:remove': async (id, what) => { id = safeId(id); if (!id) return false; const pre = `events/${id}/`;
      if (what === 'laps') return del(pre + 'laps/');
      if (what === 'all') { const ok = await del(pre); if (S().eventActive === id) { S().eventActive = ''; saveCfg(); } return ok; }
      if (String(what).startsWith('driver:')) { const who = String(what).slice(7); if (!who || /[\\/]|\.\./.test(who)) return false;
        await del(pre + 'stints/' + who + '/');
        for (const x of await list(pre + 'laps/', '')) if (x.k.split('/').pop().startsWith(who + ' ')) await del(x.k);
        return true; }
      return false; },
    'event:open': () => '',
    'team:info': async () => { try { const t = await (await call('GET', '/v1/team')).json(); return { name: t.name, created: t.created, files: t.files, bytes: t.bytes, code: S().teamCode, cloud: true, copy: MIG, oldFolder: oldFolder() }; } catch (e) { return { name: name(), code: S().teamCode, cloud: true, offline: String(e.message || e) }; } },
    'team:saveInfo': () => false,
    'team:hello': async (nm, version, extra) => { const n = safeName(nm); if (!n) return false; const k = `members/${n}.json`;
      let o = (await getJson(k)) || {};
      o = Object.assign(o, { name: n, version: String(version || '') || o.version || '', seen: Date.now(), since: o.since || Date.now() });
      if (extra && typeof extra === 'object') { const s = v => String(v == null ? '' : v).slice(0, 80);
        if (extra.last) o.last = { car: s(extra.last.car), carName: s(extra.last.carName), track: s(extra.last.track), trackName: s(extra.last.trackName), at: +extra.last.at || Date.now(), laps: +extra.last.laps || 0, best: +extra.last.best || null };
        if (extra.onTrack !== undefined) o.onTrack = extra.onTrack ? { carName: s(extra.onTrack.carName), trackName: s(extra.onTrack.trackName), at: Date.now() } : null; }
      return !!(await putJson(k, o)); },
    'team:members': async () => { const out = []; for (const x of await list('members/', '.json')) { const o = await getJson(x.k); if (o) out.push(o); } return out; },
    'event:reply': async (id, nm, how, avail) => { id = safeId(id); const n = safeName(nm); if (!id || !n) return false; const k = `events/${id}/replies/${n}.json`;
      const o = (await getJson(k)) || {};
      if (how) o.reply = String(how); if (avail) o.avail = { stints: String(avail.stints || '').replace(/[^0-9,\- ]/g, '').slice(0, 40), max: Math.max(0, Math.min(99, +avail.max || 0)) };
      return !!(await putJson(k, Object.assign(o, { name: n, at: Date.now() }))); },
    'event:replies': async (id) => { id = safeId(id); if (!id) return []; const out = []; for (const x of await list(`events/${id}/replies/`, '.json')) { const o = await getJson(x.k); if (o) out.push(o); } return out; },
    'team:find': () => null,
    'team:writeIndex': (bytes) => put('events/index.json', bytes, true),
    'team:openLink': () => false,
    'team:open': () => '',
  };

  // moving from the old shared Google Drive team folder: copy its laps, stints, events and members to the server team
  // (files already there are kept, so running it twice, or by two teammates, does no harm)
  let MIG = null;
  async function migrate(dir) {
    if (!dir || !fs.existsSync(dir) || (MIG && !MIG.finished)) return MIG;
    const files = [];
    const walk = (p, rel, depth) => { let ents = []; try { ents = fs.readdirSync(p, { withFileTypes: true }); } catch (e) { return; }
      for (const e of ents) { const q = path.join(p, e.name), r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) { if (depth < 6) walk(q, r, depth + 1); }
        else if (/\.(json\.gz|json|csv)$/i.test(e.name) && r !== 'team.json') { let st = null; try { st = fs.statSync(q); } catch (x) {} if (st && st.size <= 1900000) files.push({ q, r }); } } };
    walk(dir, '', 0);
    MIG = { done: 0, total: files.length, failed: 0, from: dir };
    for (const f of files) { let b = null; try { b = fs.readFileSync(f.q); } catch (e) {} if (!b || !(await put(keyOf(f.r), b, false))) MIG.failed++; MIG.done++; }
    MIG.finished = Date.now(); if (!MIG.failed) { S().teamDirCopied = dir; saveCfg(); }
    return MIG;
  }
  // stop using the Google Drive folder (kept as teamDirOld, so its laps can still be copied over)
  const dropFolder = () => { if (S().teamDir) { S().teamDirOld = S().teamDir; S().teamDir = ''; saveCfg(); } };
  const oldFolder = () => { const d = S().teamDirOld || S().teamDir || ''; return d && S().teamDirCopied !== d ? d : ''; };
  // create a team on the server: you get the code to send to teammates
  async function create(teamName, owner) {
    const r = await fetch(server() + '/v1/create', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: String(teamName || '').slice(0, 60) }), signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('the team server said ' + r.status);
    const o = await r.json(); addTeam(o.code, o.name); use(o.code);
    await putJson('team.json', { owner: String(owner || ''), created: Date.now(), name: o.name });
    // the old Google Drive team's laps come along (in the background)
    const old = oldFolder(); dropFolder(); const copying = !!(old && fs.existsSync(old)); if (copying) migrate(old).catch(() => {});
    return { code: o.code, name: o.name, copying };
  }
  // join with a code a teammate sent
  async function join(code) {
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.startsWith('SE')) code = code.slice(2);
    if (code.length !== 12) return { error: 'A team code looks like SE-XXXX-XXXX-XXXX.' };
    code = `SE-${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}`;
    try { const t = await (await call('GET', '/v1/team', null, null, code)).json(); addTeam(code, t.name); dropFolder(); use(code); return { name: t.name, code }; }
    catch (e) { return { error: e.status === 404 ? 'No team with that code. Check it with whoever sent it.' : 'Couldn\'t reach the team server: ' + (e.message || e) }; }
  }
  // leave the current team; if you're in others, the next one becomes current
  function leave() { const gone = S().teamCode; S().teams = teams().filter(t => t.code !== gone); if (S().teamEvActive) delete S().teamEvActive[gone];
    S().teamCode = ''; S().teamName = ''; S().eventActive = '';
    if (S().teams.length) use(S().teams[0].code); else { saveCfg(); remember(); try { fs.rmSync(cacheDir(), { recursive: true, force: true }); } catch (e) {} }
    return true; }
  // copy the old folder now (if Google Drive wasn't running when the team was made)
  const copyOld = async () => { const d = oldFolder(); if (!d) return { error: 'Nothing to copy.' }; if (!fs.existsSync(d)) return { error: `The old folder (${d}) isn't there: start Google Drive for desktop and try again.` }; migrate(d).catch(() => {}); return { started: true }; };
  const migState = () => ({ copy: MIG, oldFolder: oldFolder() });
  return { on, calls, create, join, leave, use, server, copyOld, migState, remember };
};
