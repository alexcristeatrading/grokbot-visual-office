/* Unified AI Office, phase 1: agent inbox (pull, no polling loop: an agent reads it when it starts a job or is woken),
   shared knowledge base (FTS5) and consumption log (visibility only: no budgets, no limits). */
import { HttpError, json, readJson, str, id, iso } from './util.js';
import { agentFromBearer } from './auth.js';
import { GROUPS } from './messages.js';

const KINDS = ['objective', 'progress', 'report', 'analysis', 'decision', 'procedure', 'solution', 'doc', 'product'];
/* Alex Bodiu agreed to share objectives and project progress only (2026-12-07): Friend Office agents may write only these. */
const FRIEND_KINDS = ['objective', 'progress'];
/* Secrets never enter the shared memory: refuse anything shaped like a credential. */
const SECRET_RE = /(-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.|\b(?:password|passwd|pwd|token|api[_-]?key|secret)\s*[:=]\s*\S{6,}|\b[A-Za-z0-9_-]{40,}\b)/i;

async function bearerAgent(env, req) {
  const rows = (await env.DB.prepare('SELECT id, name, division FROM agents').all()).results;
  const aid = await agentFromBearer(env, req, rows.map((r) => r.id));
  return rows.find((r) => r.id === aid);
}

/* GET /api/inbox — messages addressed to this agent (or to a group it belongs to) and the answers to its approvals. */
export async function inbox(req, env) {
  const me = await bearerAgent(env, req);
  const url = new URL(req.url), since = iso(url.searchParams.get('since'), 'since') || '1970-01-01T00:00:00.000Z';
  const groups = Object.values(GROUPS).filter((g) => g.members.includes(me.id)).map((g) => g.id);
  const targets = [me.id, ...groups];
  const ph = targets.map(() => '?').join(',');
  const [msgs, ans] = await env.DB.batch([
    env.DB.prepare(`SELECT id, from_id, from_name, to_id, text, created_at FROM messages WHERE to_id IN (${ph}) AND created_at > ? ORDER BY created_at LIMIT 100`).bind(...targets, since),
    env.DB.prepare(`SELECT a.confirm_id, a.decision, a.text, a.state, a.answered_at, o.name AS by_name, c.task_id, c.question FROM answers a
      JOIN confirms c ON c.id = a.confirm_id LEFT JOIN owners o ON o.email IS NOT NULL AND instr(',' || lower(replace(o.email, ' ', '')) || ',', ',' || lower(a.answered_by) || ',') > 0
      WHERE c.agent_id = ? AND a.state IN ('answered','failed','seen') ORDER BY a.answered_at LIMIT 100`).bind(me.id),
  ]);
  return json({
    ok: true, agentId: me.id, division: me.division,
    messages: msgs.results.map((m) => ({ id: m.id, fromId: m.from_id, fromName: m.from_name, toId: m.to_id, text: m.text, createdAt: m.created_at })),
    answers: ans.results.map((a) => ({ confirmId: a.confirm_id, taskId: a.task_id, question: a.question, decision: a.decision, text: a.text, state: a.state, answeredAt: a.answered_at, answeredBy: a.by_name || null })),
  });
}

/* POST /api/knowledge {id?, kind, title, body, project?, tags?} — agent bearer. Same id = new version (history kept). */
export async function postKnowledge(req, env) {
  const me = await bearerAgent(env, req);
  const b = await readJson(req);
  const kind = b.kind;
  if (!KINDS.includes(kind)) throw new HttpError(400, `kind deve essere uno di: ${KINDS.join(', ')}`);
  if (me.division !== 'my-office' && !FRIEND_KINDS.includes(kind)) throw new HttpError(403, `La divisione ${me.division} condivide solo: ${FRIEND_KINDS.join(', ')}`);
  const title = str(b.title, 'title', 200, { required: true });
  const body = str(b.body, 'body', 8000, { required: true });
  const tags = str(b.tags, 'tags', 200);
  const project = id(b.project, 'project');
  if (SECRET_RE.test(title + '\n' + body + '\n' + (tags || ''))) throw new HttpError(422, 'Sembra contenere una credenziale o un segreto: non va nella memoria condivisa');
  if (project && !(await env.DB.prepare('SELECT 1 FROM projects WHERE id = ?').bind(project).first())) throw new HttpError(400, `Progetto sconosciuto: ${project}`);
  const kid = id(b.id, 'id') || ('kb-' + crypto.randomUUID().slice(0, 12));
  const now = new Date().toISOString();
  const prev = await env.DB.prepare('SELECT agent_id, division, version FROM knowledge WHERE id = ?').bind(kid).first();
  if (prev && prev.division !== me.division) throw new HttpError(403, 'Questa voce appartiene a un\'altra divisione');
  const version = prev ? prev.version + 1 : 1;
  const stmts = [
    prev
      ? env.DB.prepare('UPDATE knowledge SET kind = ?, title = ?, body = ?, project = ?, tags = ?, version = ?, updated_at = ?, agent_id = ? WHERE id = ?').bind(kind, title, body, project, tags, version, now, me.id, kid)
      : env.DB.prepare('INSERT INTO knowledge (id, kind, title, body, agent_id, division, project, tags, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)').bind(kid, kind, title, body, me.id, me.division, project, tags, now, now),
    env.DB.prepare('INSERT INTO knowledge_versions (knowledge_id, version, title, body, agent_id, at) VALUES (?, ?, ?, ?, ?, ?)').bind(kid, version, title, body, me.id, now),
    env.DB.prepare('INSERT INTO events (event_id, agent_id, type, payload_json, at, received_at, applied, actor) VALUES (?, ?, \'knowledge\', ?, ?, ?, 1, ?)')
      .bind('knowledge:' + crypto.randomUUID(), me.id, JSON.stringify({ id: kid, kind, version, title }), now, now, 'token:' + me.id),
  ];
  if (project) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO knowledge_links (from_id, to_type, to_id) VALUES (?, \'project\', ?)').bind(kid, project));
  await env.DB.batch(stmts);
  return json({ ok: true, id: kid, version });
}

/* GET /api/knowledge?q=...&division=...&limit= — full-text search (FTS5) or latest entries. */
export async function listKnowledge(req, env) {
  const url = new URL(req.url), q = (url.searchParams.get('q') || '').trim(), div = url.searchParams.get('division');
  const limit = Math.min(100, Math.max(1, +url.searchParams.get('limit') || 30));
  let rows;
  if (q) {
    const terms = q.split(/\s+/).map((t) => t.replace(/["*^():]/g, '')).filter(Boolean).slice(0, 8);
    if (!terms.length) return json({ ok: true, items: [] });
    const match = terms.map((t) => '"' + t + '"*').join(' ');
    rows = (await env.DB.prepare(`SELECT k.*, a.name AS agent_name FROM knowledge_fts f JOIN knowledge k ON k.id = f.kid JOIN agents a ON a.id = k.agent_id
      WHERE knowledge_fts MATCH ? ${div ? 'AND k.division = ?' : ''} ORDER BY bm25(knowledge_fts) LIMIT ?`).bind(...[match, ...(div ? [div] : []), limit]).all()).results;
  } else {
    rows = (await env.DB.prepare(`SELECT k.*, a.name AS agent_name FROM knowledge k JOIN agents a ON a.id = k.agent_id ${div ? 'WHERE k.division = ?' : ''} ORDER BY k.updated_at DESC LIMIT ?`)
      .bind(...[...(div ? [div] : []), limit]).all()).results;
  }
  return json({ ok: true, items: rows.map((k) => ({ id: k.id, kind: k.kind, title: k.title, body: k.body, agentId: k.agent_id, agentName: k.agent_name, division: k.division, project: k.project, tags: k.tags, version: k.version, updatedAt: k.updated_at })) });
}

/* POST /api/usage {agentId?, amount, unit?, project?, source?, note?} — reported consumption. Visibility only. */
export async function postUsage(req, env) {
  const me = await bearerAgent(env, req);
  const b = await readJson(req);
  const agentId = id(b.agentId, 'agentId') || me.id;
  if (agentId !== me.id) {
    const ok = await env.DB.prepare('SELECT 1 FROM divisions d JOIN agents a ON a.division = d.id WHERE d.director_agent_id = ? AND a.id = ?').bind(me.id, agentId).first();
    if (!ok) throw new HttpError(403, `Il token di ${me.id} non può riportare consumi per ${agentId}`);
  }
  const amount = Number(b.amount);
  if (!(amount >= 0) || !Number.isFinite(amount)) throw new HttpError(400, 'amount deve essere un numero >= 0');
  const uid = 'use-' + crypto.randomUUID().slice(0, 12), now = new Date().toISOString();
  await env.DB.prepare('INSERT INTO usage (id, agent_id, project, amount, unit, source, note, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(uid, agentId, id(b.project, 'project'), amount, str(b.unit, 'unit', 20) || 'crediti', str(b.source, 'source', 100), str(b.note, 'note', 300), iso(b.at, 'at') || now).run();
  return json({ ok: true, id: uid });
}
