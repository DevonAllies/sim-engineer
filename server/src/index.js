// Setup Engineer team server: a tiny file store per team, on Cloudflare Workers + D1.
// A team is a join code. Whoever has the code can read and write that team's files, nobody else.
// The code itself is never stored: the team id is a hash of it, so the database alone can't be used to join.
//
// POST /v1/create            {name}            -> {code, name}
// GET  /v1/team                                -> {name, created, files, bytes}
// GET  /v1/list?prefix=&ext=                   -> [{k, s, t}]   (key, size, modified ms)
// GET  /v1/get?k=                              -> bytes
// PUT  /v1/put?k=&ow=1                         -> {ok, k}        (ow=0: keep an existing file)
// POST /v1/del?prefix=                         -> {ok, n}
// Every call but create sends the code in the X-Team-Code header.

const MAX_FILE = 1_900_000;          // D1 stores a value up to 2 MB
const MAX_TEAM = 900_000_000;        // ~0.9 GB per team
const CODE_RE = /^SE-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/;
const KEY_RE = /^[\w .,()@&+#'!~=-]+(\/[\w .,()@&+#'!~=-]+){0,7}$/u;

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const fail = (status, error) => json({ error }, status);

async function teamId(code) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("se-team|" + code));
  return [...new Uint8Array(h)].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
}
function newCode() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", r = crypto.getRandomValues(new Uint8Array(12));
  const s = [...r].map(b => A[b % A.length]).join("");
  return `SE-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}
const okKey = k => typeof k === "string" && k.length > 0 && k.length <= 300 && !k.includes("..") && !k.startsWith("/") && KEY_RE.test(k);

export default {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname, db = env.DB;
    try {
      if (p === "/" || p === "/v1") return json({ service: "setup-engineer-team", ok: true });

      if (p === "/v1/create" && req.method === "POST") {
        let body = {}; try { body = await req.json(); } catch (e) {}
        const name = String(body.name || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60) || "Team";
        for (let i = 0; i < 5; i++) {
          const code = newCode(), id = await teamId(code);
          const r = await db.prepare("INSERT OR IGNORE INTO teams (id, name, created) VALUES (?, ?, ?)").bind(id, name, Date.now()).run();
          if (r.meta.changes) return json({ code, name });
        }
        return fail(500, "could not make a code");
      }

      const code = String(req.headers.get("x-team-code") || "").trim().toUpperCase();
      if (!CODE_RE.test(code)) return fail(401, "bad code");
      const id = await teamId(code);
      const team = await db.prepare("SELECT name, created FROM teams WHERE id = ?").bind(id).first();
      if (!team) return fail(404, "no team with that code");

      if (p === "/v1/team" && req.method === "GET") {
        const u = await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS b FROM files WHERE team = ?").bind(id).first();
        return json({ name: team.name, created: team.created, files: u.n, bytes: u.b });
      }

      if (p === "/v1/list" && req.method === "GET") {
        const prefix = url.searchParams.get("prefix") || "", ext = (url.searchParams.get("ext") || "").toLowerCase();
        if (prefix && !okKey(prefix.replace(/\/$/, ""))) return fail(400, "bad prefix");
        // keys sort as text: everything starting with prefix sits between prefix and prefix + U+FFFF
        const r = await db.prepare("SELECT key AS k, size AS s, mtime AS t FROM files WHERE team = ? AND key >= ? AND key < ? ORDER BY key LIMIT 10000")
          .bind(id, prefix, prefix + "￿").all();
        const rows = ext ? r.results.filter(x => x.k.toLowerCase().endsWith(ext)) : r.results;
        return json(rows);
      }

      if (p === "/v1/get" && req.method === "GET") {
        const k = url.searchParams.get("k");
        if (!okKey(k)) return fail(400, "bad key");
        const r = await db.prepare("SELECT data FROM files WHERE team = ? AND key = ?").bind(id, k).first();
        if (!r) return fail(404, "not found");
        // D1 hands BLOBs back as an array of numbers (or an ArrayBuffer): send them as bytes
        const bytes = r.data instanceof ArrayBuffer ? new Uint8Array(r.data) : Uint8Array.from(r.data);
        return new Response(bytes, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });
      }

      if (p === "/v1/put" && req.method === "PUT") {
        const k = url.searchParams.get("k"), ow = url.searchParams.get("ow") === "1";
        if (!okKey(k)) return fail(400, "bad key");
        const data = new Uint8Array(await req.arrayBuffer());
        if (data.length > MAX_FILE) return fail(413, "file too big");
        const u = await db.prepare("SELECT COALESCE(SUM(size), 0) AS b FROM files WHERE team = ?").bind(id).first();
        if (u.b + data.length > MAX_TEAM) return fail(507, "team storage full");
        const sql = ow
          ? "INSERT INTO files (team, key, data, size, mtime) VALUES (?, ?, ?, ?, ?) ON CONFLICT (team, key) DO UPDATE SET data = excluded.data, size = excluded.size, mtime = excluded.mtime"
          : "INSERT OR IGNORE INTO files (team, key, data, size, mtime) VALUES (?, ?, ?, ?, ?)";
        await db.prepare(sql).bind(id, k, data, data.length, Date.now()).run();
        return json({ ok: true, k });
      }

      if (p === "/v1/del" && req.method === "POST") {
        const prefix = url.searchParams.get("prefix") || "";
        if (!prefix || !okKey(prefix.replace(/\/$/, ""))) return fail(400, "bad prefix");
        const r = await db.prepare("DELETE FROM files WHERE team = ? AND key >= ? AND key < ?").bind(id, prefix, prefix + "￿").run();
        return json({ ok: true, n: r.meta.changes });
      }

      return fail(404, "unknown call");
    } catch (e) {
      return fail(500, String(e && e.message || e));
    }
  },
};
