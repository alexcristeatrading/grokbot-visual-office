/* Live screen previews of the agents' desktops. Only the LATEST frame per agent is kept (D1, base64 text), never a history.
     POST   /api/ingest/screen?agent=&hash=&w=&h=&display=&source=&at=   body = JPEG          uploader bearer (SCREEN_UPLOAD_TOKEN)
     POST   /api/ingest/screen?agent=&hash=&unchanged=1                  no body: frame identical, only refreshes the timestamp
     DELETE /api/ingest/screen?agent=                                    drop the frame (agent stopped working)
     GET    /api/ingest/targets                                          [{id,status}] so the uploader only captures working agents
     POST   /api/ingest/screen-map                                       {map:{<agent>:{display,source,claimedAt}}} (mapping + its evidence)
     GET    /api/screens                                                 frames metadata + mapping                       Cloudflare Access
     GET    /api/screens/<agent>.jpg                                     the frame                                       Cloudflare Access
     GET    /api/activity?agent=<id>                                     latest status events / notes of the agent        Cloudflare Access
   Frames are accepted only for agents whose status is 'working'. Metadata never carries secrets (only ids, display label, sizes, times). */
import { HttpError, json, readJson, iso, safeEqual, ID_RE } from './util.js';

const MAX_JPEG = 700 * 1024;
const MIN_GAP_MS = 4000;
const KEEP_MS = 15 * 60e3;
const SOURCES = ['agent-claim', 'test', 'manual'];

export async function requireUploader(env, req) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '');
  if (!m || !(await safeEqual(m[1], env.SCREEN_UPLOAD_TOKEN))) throw new HttpError(401, 'Token uploader non valido');
}

function b64(buf) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s) { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
const short = (v, max) => (v == null ? null : String(v).slice(0, max));
const intIn = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const DISPLAY_RE = /^:\d{1,3}$/;

async function agentOr404(env, agent) {
  if (!agent || !ID_RE.test(agent)) throw new HttpError(400, 'agent non valido');
  const a = await env.DB.prepare('SELECT id, status FROM agents WHERE id = ?').bind(agent).first();
  if (!a) throw new HttpError(404, 'Agente sconosciuto: ' + agent);
  return a;
}

export async function ingestScreen(req, env) {
  await requireUploader(env, req);
  const url = new URL(req.url), q = url.searchParams, agent = q.get('agent');
  if (req.method === 'DELETE') {
    await agentOr404(env, agent);
    await env.DB.prepare('DELETE FROM screens WHERE agent_id = ?').bind(agent).run();
    return json({ ok: true, deleted: true });
  }
  if (req.method !== 'POST') throw new HttpError(405, 'Metodo non consentito');
  const a = await agentOr404(env, agent);
  if (a.status !== 'working') throw new HttpError(409, `${agent} non sta lavorando (stato: ${a.status}): frame rifiutato`);
  const hash = q.get('hash') || '';
  if (!/^[a-f0-9]{16,64}$/.test(hash)) throw new HttpError(400, 'hash non valido');
  const now = new Date().toISOString();
  const cur = await env.DB.prepare('SELECT content_hash, received_at FROM screens WHERE agent_id = ?').bind(agent).first();
  if (q.get('unchanged') === '1') {
    if (!cur || cur.content_hash !== hash) throw new HttpError(409, 'nessun frame con questo hash: invia il frame completo');
    await env.DB.prepare('UPDATE screens SET captured_at = ?2, received_at = ?2 WHERE agent_id = ?1').bind(agent, now).run();
    return json({ ok: true, unchanged: true });
  }
  if (cur && now && Date.parse(now) - Date.parse(cur.received_at) < MIN_GAP_MS) throw new HttpError(429, 'troppo frequente');
  const len = +req.headers.get('content-length') || 0;
  if (len > MAX_JPEG) throw new HttpError(413, 'Frame troppo grande');
  const buf = await req.arrayBuffer();
  if (buf.byteLength > MAX_JPEG) throw new HttpError(413, 'Frame troppo grande');
  const u = new Uint8Array(buf);
  if (u.length < 1000 || u[0] !== 0xff || u[1] !== 0xd8 || u[2] !== 0xff) throw new HttpError(415, 'Il corpo non è un JPEG');
  const display = q.get('display'); if (display && !DISPLAY_RE.test(display)) throw new HttpError(400, 'display non valido');
  const source = q.get('source') || null; if (source && !SOURCES.includes(source)) throw new HttpError(400, 'source non valido');
  const capturedAt = Math.min(Date.now(), Date.parse(iso(q.get('at'), 'at') || now));
  await env.DB.prepare(`INSERT INTO screens (agent_id, image_b64, content_hash, width, height, bytes, display, source, captured_at, received_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
    ON CONFLICT(agent_id) DO UPDATE SET image_b64=excluded.image_b64, content_hash=excluded.content_hash, width=excluded.width, height=excluded.height,
      bytes=excluded.bytes, display=excluded.display, source=excluded.source, captured_at=excluded.captured_at, received_at=excluded.received_at`)
    .bind(agent, b64(buf), hash, intIn(q.get('w'), 1, 10000), intIn(q.get('h'), 1, 10000), u.length, display, source, new Date(capturedAt).toISOString(), now).run();
  return json({ ok: true, bytes: u.length });
}

export async function ingestTargets(req, env) {
  await requireUploader(env, req);
  if (req.method !== 'GET') throw new HttpError(405, 'Metodo non consentito');
  const rows = (await env.DB.prepare('SELECT id, status FROM agents ORDER BY sort, id').all()).results;
  const seen = await env.DB.prepare("SELECT v FROM screen_state WHERE k = 'uploader_seen_at'").first();
  const now = new Date().toISOString();
  if (!seen || Date.now() - Date.parse(seen.v) > 60e3) {
    await env.DB.prepare("INSERT INTO screen_state (k, v) VALUES ('uploader_seen_at', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(now).run();
  }
  return json({ ok: true, now, agents: rows });
}

export async function ingestMap(req, env) {
  await requireUploader(env, req);
  if (req.method !== 'POST') throw new HttpError(405, 'Metodo non consentito');
  const b = await readJson(req, 16384), map = b.map;
  if (!map || typeof map !== 'object' || Array.isArray(map)) throw new HttpError(400, 'map mancante');
  const known = new Set((await env.DB.prepare('SELECT id FROM agents').all()).results.map((r) => r.id));
  const now = new Date().toISOString(), stmts = [env.DB.prepare('DELETE FROM screen_map')];
  for (const [agent, v] of Object.entries(map)) {
    if (!known.has(agent) || !v || !DISPLAY_RE.test(String(v.display))) throw new HttpError(400, 'map non valida per ' + agent);
    if (!SOURCES.includes(v.source)) throw new HttpError(400, 'source non valido per ' + agent);
    stmts.push(env.DB.prepare('INSERT INTO screen_map (agent_id, display, source, claimed_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .bind(agent, v.display, v.source, v.claimedAt ? iso(v.claimedAt, 'claimedAt') : null, now));
  }
  await env.DB.batch(stmts);
  return json({ ok: true, mapped: Object.keys(map).length });
}

export async function listScreens(env) {
  const [fr, mp, st] = await env.DB.batch([
    env.DB.prepare('SELECT agent_id, width, height, bytes, display, source, content_hash, captured_at, received_at FROM screens'),
    env.DB.prepare('SELECT agent_id, display, source, claimed_at FROM screen_map'),
    env.DB.prepare("SELECT v FROM screen_state WHERE k = 'uploader_seen_at'"),
  ]);
  return json({
    ok: true, now: new Date().toISOString(), uploaderSeenAt: (st.results[0] || {}).v || null,
    frames: fr.results.map((r) => ({ agentId: r.agent_id, width: r.width, height: r.height, bytes: r.bytes, display: r.display, source: r.source, hash: r.content_hash.slice(0, 12), capturedAt: r.captured_at, receivedAt: r.received_at })),
    map: mp.results.map((r) => ({ agentId: r.agent_id, display: r.display, source: r.source, claimedAt: r.claimed_at })),
  });
}

export async function screenImage(env, agent) {
  if (!ID_RE.test(agent)) throw new HttpError(404, 'Nessuna anteprima');
  const r = await env.DB.prepare('SELECT image_b64, content_hash FROM screens WHERE agent_id = ?').bind(agent).first();
  if (!r) throw new HttpError(404, 'Nessuna anteprima');
  return new Response(unb64(r.image_b64), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', etag: '"' + r.content_hash + '"' } });
}

const clip = (v, n = 300) => (v == null ? null : String(v).slice(0, n));
export async function activity(env, agent) {
  await agentOr404(env, agent);
  const [ev, tk] = await env.DB.batch([
    env.DB.prepare('SELECT event_id, type, payload_json, at, received_at, applied FROM events WHERE agent_id = ? ORDER BY received_at DESC, rowid DESC LIMIT 40').bind(agent),
    env.DB.prepare('SELECT id, title FROM tasks WHERE agent_id = ?').bind(agent),
  ]);
  const titles = Object.fromEntries(tk.results.map((t) => [t.id, t.title]));
  const items = ev.results.map((r) => {
    let b = {}; try { b = JSON.parse(r.payload_json) || {}; } catch { /* keep empty */ }
    const t = b.task || null;
    return {
      id: r.event_id, type: r.type, at: r.at, receivedAt: r.received_at, applied: !!r.applied, status: b.status || (t && t.status) || null,
      taskId: t ? t.id : null, taskTitle: clip(t ? (t.title || titles[t.id]) : null, 160), currentTask: clip(b.currentTask, 200),
      progress: t && typeof t.progress === 'number' ? t.progress : null, note: clip((t && t.note) || b.note, 300),
      question: clip(b.confirm && b.confirm.question, 300), artifact: r.type === 'artifact' ? clip(b.title, 160) : null,
    };
  });
  return json({ ok: true, agentId: agent, now: new Date().toISOString(), items });
}

export async function pruneScreens(env) {
  const cutoff = new Date(Date.now() - KEEP_MS).toISOString();
  const r = await env.DB.prepare('DELETE FROM screens WHERE received_at < ?').bind(cutoff).run();
  return { deleted: (r.meta && r.meta.changes) || 0 };
}
