// Setup Engineer - what a Le Mans Ultimate recording says about the car: balance per corner phase, slides, TC, off-track moments.
// Input: samples ten times a second from full laps. Output: plain numbers; web/lmu-rec.js turns them into setup changes.
// Balance = the steering angle at the wheels minus what the corner's radius needs (wheelbase x curvature), in degrees: high = the front
// is sliding more (pushes), low or negative = the rear is (loose). The steering lock comes from the setup, the wheelbase from the class,
// so slow corners, where the radius part is large, are less exact than fast ones.
const G = 9.81, DEG = 180 / Math.PI, FAST = 150;   // km/h: at or above = fast corner
const median = (a) => { const b = a.slice().sort((x, y) => x - y), n = b.length; return n ? (b[(n - 1) >> 1] + b[n >> 1]) / 2 : null; };
const wheelbase = (cls) => (/gt3|gte/i.test(cls) ? 2.65 : /p3/i.test(cls) ? 2.9 : /p2/i.test(cls) ? 3.0 : 3.15);

// cold = laps on tyres still warming up: they slide for that reason, so their balance and TC say nothing about the setup; slides there are marked
// rows: {i lap, t, dist, ay, v, steer, thr, brk, tc, off = wheels on grass / dirt / gravel}
function analyse(rows, cls, steerText, cold = new Set()) {
  const lock = +((/\(\s*([\d.]+)\s*(?:deg)?\s*\)/.exec(steerText || '') || [])[1] || 0), laps = [...new Set(rows.map((r) => r.i))];
  if (!(lock > 5 && lock < 45) || rows.length < 300) return { laps: laps.length, balance: null, offs: offTrack(rows), slides: [] };
  const sign = Math.sign(rows.reduce((s, r) => s + r.ay * r.steer, 0)) || 1, wb = wheelbase(cls), offs = offTrack(rows);
  const nearOff = (r) => offs.some((o) => o.i === r.i && r.t > o.t - 4 && r.t < o.end + 4);
  const road = (r) => sign * r.steer / 100 * lock, us = (r) => Math.sign(r.ay) * (road(r) - r.ay * G / Math.pow(r.v / 3.6, 2) * wb * DEG);
  const phase = (r) => (r.brk > 5 ? 'entry' : r.thr > 30 ? 'exit' : 'mid');
  // corners: the same direction above 0.8 g without a gap
  const corners = []; let c = null;
  for (const r of rows) { if (!(Math.abs(r.ay) > 0.8 && r.v > 50)) continue;
    const p = c && c[c.length - 1]; if (!p || p.i !== r.i || r.t - p.t > 0.5 || Math.sign(p.ay) !== Math.sign(r.ay)) corners.push(c = []); c.push(r); }
  const groups = {};
  for (const k of corners) { if (cold.has(k[0].i)) continue; const vmin = Math.min(...k.map((r) => r.v)), sp = vmin >= FAST ? 'fast' : 'slow';
    for (const ph of ['entry', 'mid', 'exit']) { const x = k.filter((r) => phase(r) === ph && !nearOff(r)); if (x.length < 3) continue; (groups[ph + '_' + sp] = groups[ph + '_' + sp] || []).push({ us: median(x.map(us)), i: x[0].i }); } }
  const balance = {}; for (const [k, a] of Object.entries(groups)) balance[k] = { us: median(a.map((x) => x.us)), n: a.length, laps: new Set(a.map((x) => x.i)).size };
  // slides: steering against the corner for 0.4 s or more
  const slides = []; let s = null;
  const close = () => { if (s && s.n >= 4) slides.push({ i: s.i, dist: Math.round(s.dist), v: Math.round(s.v), phase: s.phase, fast: s.v >= FAST, cold: cold.has(s.i) }); s = null; };
  for (const r of rows) { const on = Math.abs(r.ay) > 0.8 && r.v > 60 && Math.sign(r.ay) * sign * r.steer < -2;
    if (!on || (s && (s.i !== r.i || r.t - s.t > 0.25))) close(); if (on) { if (!s) s = { i: r.i, dist: r.dist, v: r.v, phase: phase(r), n: 0 }; s.n++; s.t = r.t; } }
  close();
  const ex = rows.filter((r) => !cold.has(r.i) && r.thr > 30 && Math.abs(r.ay) > 0.5 && r.v < 200);
  return { laps: laps.filter((i) => !cold.has(i)).length, balance, slides, offs, tc: ex.length ? ex.filter((r) => r.tc).length / ex.length : 0 };
}
// two or more wheels on grass, dirt or gravel; touches within 10 s are one moment
function offTrack(rows) {
  const out = []; let o = null;
  for (const r of rows) { if (r.off < 2) continue;
    if (!o || o.i !== r.i || r.t - o.end > 10) out.push(o = { i: r.i, dist: Math.round(r.dist), t: r.t, end: r.t, wheels: 0 }); o.end = r.t; o.wheels = Math.max(o.wheels, r.off); }
  return out.filter((x) => x.end - x.t >= 0.25);
}
module.exports = { analyse };
