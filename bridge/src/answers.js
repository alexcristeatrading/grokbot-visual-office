import { HttpError, json, readJson, str, id, envKey } from './util.js';
import { agentFromBearer, mayActFor } from './auth.js';

const INLINE_TRIES = [0, 2000, 5000];   // delays of the immediate attempts after an answer
const MAX_ATTEMPTS = 12;                // total, including the cron retries (every 5 min)
const RANK = { answered: 0, failed: 0, seen: 1, handled: 2 };

export function decisionOf(text) {
  const s = String(text || '').trim().toLowerCase();
  if (/^(approva|approve|approved|同意)/.test(s)) return 'approve';
  if (/^(rifiuta|reject|rejected|拒绝)/.test(s)) return 'reject';
  return 'comment';
}
function noteOf(text) { const m = /^(approva|rifiuta|approve|reject)\s*[:\-–—]\s*([\s\S]+)$/i.exec(String(text || '').trim()); return m ? m[2].trim() : null; }

/* GET /api/answers -> {items:[{confirmId, status, text}]}  (status: answered|seen|handled|failed) */
export async function listAnswers(env) {
  const r = await env.DB.prepare('SELECT confirm_id, state, text FROM answers ORDER BY answered_at DESC LIMIT 500').all();
  return json({ items: r.results.map((a) => ({ confirmId: a.confirm_id, status: a.state, text: a.text })) });
}

/* POST /api/answers  {agentId, taskId, task, confirmId, question, text}  (body fixed by src/replies.js) */
export async function postAnswer(req, env, ctx, who) {
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) throw new HttpError(403, 'Origine non consentita');
  const b = await readJson(req);
  const confirmId = id(b.confirmId, 'confirmId', { required: true });
  const text = str(b.text, 'text', 2000, { required: true });
  const c = await env.DB.prepare('SELECT * FROM confirms WHERE id = ?').bind(confirmId).first();
  if (!c) throw new HttpError(404, `Richiesta ${confirmId} sconosciuta`);
  if (b.agentId != null && b.agentId !== c.agent_id) throw new HttpError(400, 'agentId non corrisponde alla richiesta');
  if (b.taskId != null && b.taskId !== c.task_id) throw new HttpError(400, 'taskId non corrisponde alla richiesta');
  const prev = await env.DB.prepare('SELECT * FROM answers WHERE confirm_id = ?').bind(confirmId).first();
  if (prev && prev.state !== 'failed') {
    if (prev.text === text) return json({ ok: true, confirmId, state: prev.state, duplicate: true });
    throw new HttpError(409, 'Questa richiesta ha già una risposta');
  }
  const now = new Date().toISOString(), decision = decisionOf(text);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO events (event_id, agent_id, type, payload_json, at, received_at, applied, actor) VALUES (?, ?, \'answer\', ?, ?, ?, 1, ?)')
      .bind('answer:' + crypto.randomUUID(), c.agent_id, JSON.stringify({ confirmId, taskId: c.task_id, text, decision, replaced: !!prev }), now, now, who || 'dashboard'),
    env.DB.prepare(`INSERT INTO answers (confirm_id, text, decision, state, answered_at, answered_by, delivery_attempts, delivered_at, next_attempt_at, last_error)
      VALUES (?1, ?2, ?3, 'answered', ?4, ?5, 0, NULL, NULL, NULL)
      ON CONFLICT(confirm_id) DO UPDATE SET text=?2, decision=?3, state='answered', answered_at=?4, answered_by=?5, delivery_attempts=0, delivered_at=NULL, next_attempt_at=NULL, last_error=NULL, ack_at=NULL`)
      .bind(confirmId, text, decision, now, who || null),
    env.DB.prepare('UPDATE confirms SET status = \'answered\' WHERE id = ?').bind(confirmId),
  ]);
  const base = new URL(req.url).origin;
  const p = deliverInline(env, confirmId, base);
  if (ctx && ctx.waitUntil) ctx.waitUntil(p); else await p;
  return json({ ok: true, confirmId, state: 'answered', decision });
}

/* POST /api/ack  {confirmId, state: seen|handled, note?}  (agent bearer token) */
export async function postAck(req, env) {
  const agentIds = (await env.DB.prepare('SELECT id FROM agents').all()).results.map((r) => r.id);
  const tokenAgent = await agentFromBearer(env, req, agentIds);
  const b = await readJson(req);
  const confirmId = id(b.confirmId, 'confirmId', { required: true });
  const state = b.state;
  if (state !== 'seen' && state !== 'handled') throw new HttpError(400, 'state deve essere seen o handled');
  const note = str(b.note, 'note', 1000);
  const row = await env.DB.prepare('SELECT a.*, c.agent_id FROM answers a JOIN confirms c ON c.id = a.confirm_id WHERE a.confirm_id = ?').bind(confirmId).first();
  if (!row) throw new HttpError(404, `Nessuna risposta per ${confirmId}`);
  if (!(await mayActFor(env, tokenAgent, row.agent_id))) throw new HttpError(403, `La richiesta ${confirmId} è di ${row.agent_id}`);
  if (RANK[state] <= RANK[row.state]) return json({ ok: true, confirmId, state: row.state, unchanged: true });
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO events (event_id, agent_id, type, payload_json, at, received_at, applied, actor) VALUES (?, ?, \'ack\', ?, ?, ?, 1, ?)')
      .bind('ack:' + crypto.randomUUID(), row.agent_id, JSON.stringify({ confirmId, state, note }), now, now, 'token:' + tokenAgent),
    env.DB.prepare('UPDATE answers SET state = ?, ack_at = ?, delivered_at = COALESCE(delivered_at, ?), last_error = NULL WHERE confirm_id = ?').bind(state, now, now, confirmId),
  ]);
  return json({ ok: true, confirmId, state });
}

/* ---- delivery to the agent's webhook (secret WEBHOOK_<AGENT>, optional WEBHOOK_AUTH_<AGENT> bearer) ---- */
async function loadForDelivery(env, confirmId) {
  return env.DB.prepare(`SELECT a.*, c.question, c.task_id, c.agent_id, t.title AS task_title, g.name AS agent_name, g.webhook_secret_name, g.division, o.name AS answered_by_name
    FROM answers a JOIN confirms c ON c.id = a.confirm_id JOIN tasks t ON t.id = c.task_id JOIN agents g ON g.id = c.agent_id
    LEFT JOIN owners o ON o.email IS NOT NULL AND instr(',' || lower(replace(o.email, ' ', '')) || ',', ',' || lower(a.answered_by) || ',') > 0
    WHERE a.confirm_id = ?`).bind(confirmId).first();
}

export function deliveryPayload(r, base) {
  const decision = r.decision, note = noteOf(r.text);
  const word = decision === 'approve' ? 'APPROVATA' : decision === 'reject' ? 'RIFIUTATA' : 'COMMENTO';
  const answer = word === 'COMMENTO' ? r.text : word;
  return {
    type: 'office.answer',
    agentId: r.agent_id, agentName: r.agent_name || r.agent_id,
    taskId: r.task_id, task: r.task_title,
    confirmId: r.confirm_id, answerId: r.confirm_id,
    question: r.question, questionText: r.question,
    decision, answer, text: r.text, comment: note, note,
    timestamp: r.answered_at, answeredAt: r.answered_at, answeredBy: r.answered_by || null, answeredByName: r.answered_by_name || null,
    ackUrl: base ? base + '/api/ack' : null,
    message: `Risposta di ${r.answered_by_name || 'Alex'} alla tua richiesta ${r.confirm_id} (task ${r.task_id} «${r.task_title}»): ${word}.` +
      (decision === 'comment' ? ` Testo: ${r.text}` : note ? ` Nota: ${note}` : '') +
      ` Conferma subito la ricezione con: office ack ${r.agent_id} ${r.confirm_id} seen — e quando hai eseguito: office ack ${r.agent_id} ${r.confirm_id} handled`,
  };
}

/* Shared routine webhook (WEBHOOK_URL + WEBHOOK_SECRET), with optional per-agent WEBHOOK_<AGENT> / WEBHOOK_AUTH_<AGENT> override. */
/* Agents of another division (Friend Office) never fall back to the shared My Office routine webhook:
   they need their own WEBHOOK_<AGENT> (sent privately by their owner). Until then delivery fails visibly and the
   agent reads the answer with `office inbox`. */
export function webhookTarget(env, agentId, webhookSecretName, division) {
  const agentKey = webhookSecretName || envKey('WEBHOOK_', agentId);
  const shared = !division || division === 'my-office';
  const url = env[agentKey] || (shared ? env.WEBHOOK_URL : null) || null;
  const auth = env[envKey('WEBHOOK_AUTH_', agentId)] || (shared ? env.WEBHOOK_SECRET : null) || null;
  const label = env[agentKey] ? agentKey : (shared && env.WEBHOOK_URL ? 'WEBHOOK_URL' : agentKey);
  return { url, auth, label };
}

/* one attempt; returns true when delivered (or no longer needs delivery) */
export async function deliverOnce(env, confirmId, base, { markFailed }) {
  const r = await loadForDelivery(env, confirmId);
  if (!r || r.delivered_at || r.state === 'seen' || r.state === 'handled') return true;
  const { url, auth, label } = webhookTarget(env, r.agent_id, r.webhook_secret_name, r.division);
  const now = new Date().toISOString();
  let err = null;
  if (!url) err = `${label} non configurato`;
  else if (env.ENVIRONMENT !== 'development' && !/^https:\/\//i.test(url)) err = `${label} deve essere https`;
  else {
    try {
      const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 10000);
      const res = await fetch(url, {
        method: 'POST', signal: ac.signal,
        headers: { 'content-type': 'application/json', 'x-office-event': 'answer', 'x-office-confirm-id': r.confirm_id, ...(auth ? { authorization: 'Bearer ' + auth } : {}) },
        body: JSON.stringify(deliveryPayload(r, base || env.PUBLIC_URL || null)),
      }).finally(() => clearTimeout(tm));
      if (!res.ok) err = `HTTP ${res.status}`;
    } catch (e) { err = String(e && e.message || e).slice(0, 200); }
  }
  const attempts = (r.delivery_attempts || 0) + 1;
  const nev = env.DB.prepare('INSERT INTO events (event_id, agent_id, type, payload_json, at, received_at, applied, actor) VALUES (?, ?, \'delivery\', ?, ?, ?, 1, \'bridge\')')
    .bind('delivery:' + crypto.randomUUID(), r.agent_id, JSON.stringify({ confirmId, attempt: attempts, ok: !err, error: err }), now, now);
  if (!err) {
    await env.DB.batch([nev, env.DB.prepare('UPDATE answers SET delivered_at = ?, delivery_attempts = ?, last_error = NULL, next_attempt_at = NULL, state = CASE WHEN state = \'failed\' THEN \'answered\' ELSE state END WHERE confirm_id = ?').bind(now, attempts, confirmId)]);
    return true;
  }
  const next = new Date(Date.now() + 5 * 60e3).toISOString();
  await env.DB.batch([nev, env.DB.prepare('UPDATE answers SET delivery_attempts = ?, last_error = ?, next_attempt_at = ?, state = CASE WHEN ?4 = 1 AND state = \'answered\' THEN \'failed\' ELSE state END WHERE confirm_id = ?5')
    .bind(attempts, err, next, markFailed ? 1 : 0, confirmId)]);
  return false;
}

export async function deliverInline(env, confirmId, base) {
  for (let i = 0; i < INLINE_TRIES.length; i++) {
    if (INLINE_TRIES[i]) await new Promise((r) => setTimeout(r, INLINE_TRIES[i] * (+env.RETRY_SCALE || 1)));
    if (await deliverOnce(env, confirmId, base, { markFailed: i === INLINE_TRIES.length - 1 })) return true;
  }
  return false;
}

/* cron: retry undelivered answers (state answered|failed, not yet delivered) until MAX_ATTEMPTS */
export async function retryDeliveries(env) {
  const now = new Date().toISOString();
  const due = (await env.DB.prepare(`SELECT confirm_id FROM answers WHERE delivered_at IS NULL AND state IN ('answered','failed')
    AND delivery_attempts < ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY answered_at LIMIT 25`).bind(MAX_ATTEMPTS, now).all()).results;
  let ok = 0;
  for (const d of due) if (await deliverOnce(env, d.confirm_id, null, { markFailed: true })) ok++;
  return { tried: due.length, delivered: ok };
}
