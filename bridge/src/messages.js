import { HttpError, json, readJson, str, id } from './util.js';
import { agentFromBearer, mayActFor } from './auth.js';
import { webhookTarget } from './answers.js';

export const GROUPS = {
  sviluppo: { id: 'sviluppo', name: 'Sviluppo Trading Journal', members: ['director', 'developer', 'inspector', 'creative', 'licensing', 'trader'] },
  business: { id: 'business', name: 'Business e Lancio', members: ['director', 'marketing', 'creative', 'strategist', 'licensing'] },
};

function targetOf(toId) {
  if (GROUPS[toId]) return { type: 'group', id: toId, name: GROUPS[toId].name, members: GROUPS[toId].members };
  return { type: 'agent', id: toId, name: toId, members: [toId] };
}

export async function listMessages(env) {
  const r = await env.DB.prepare('SELECT * FROM messages ORDER BY created_at DESC LIMIT 200').all();
  return json({
    groups: Object.values(GROUPS).map((g) => ({ id: g.id, name: g.name, members: g.members })),
    items: r.results.map((m) => ({
      id: m.id, fromId: m.from_id, fromName: m.from_name, toId: m.to_id, text: m.text,
      createdAt: m.created_at, status: m.delivery_state, deliveredAt: m.delivered_at, lastError: m.last_error,
    })),
  });
}

/* POST /api/messages  { to, text }  — Alex (Access) or an agent (bearer, office say) */
export async function postMessage(req, env, ctx, who) {
  const b = await readJson(req);
  const toId = id(b.to || b.toId, 'to', { required: true });
  const text = str(b.text, 'text', 4000, { required: true });
  if (!GROUPS[toId]) {
    const ag = await env.DB.prepare('SELECT id FROM agents WHERE id = ?').bind(toId).first();
    if (!ag && toId !== 'alex') throw new HttpError(404, `Destinatario sconosciuto: ${toId}`);
  }
  let fromId, fromName;
  const asAlex = who && who.agentId === 'director' && (b.as === 'alex' || b.from === 'alex') && (env.ENVIRONMENT === 'staging' || env.ENVIRONMENT === 'development');
  if (asAlex || (who && who.dev) || (who && who.email) || (who && !who.agentId)) {
    fromId = 'alex'; fromName = 'Alex';
    const o = who && who.email ? await env.DB.prepare(`SELECT name FROM owners WHERE email IS NOT NULL AND instr(',' || lower(replace(email, ' ', '')) || ',', ',' || lower(?) || ',') > 0`).bind(who.email).first() : null;
    if (o && o.name) fromName = o.name;
  }
  else if (who && who.agentId) { fromId = who.agentId; fromName = who.agentName || who.agentId; }
  else { fromId = 'alex'; fromName = 'Alex'; }
  const mid = id(b.id, 'id') || ('msg-' + crypto.randomUUID());
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO events (event_id, agent_id, type, payload_json, at, received_at, applied, actor) VALUES (?, ?, \'message\', ?, ?, ?, 1, ?)')
      .bind('message:' + mid, fromId === 'alex' ? null : fromId, JSON.stringify({ id: mid, fromId, toId, text }), now, now, who && (who.email || who.serviceToken || ('token:' + who.agentId)) || 'dashboard'),
    env.DB.prepare('INSERT INTO messages (id, from_id, from_name, to_id, text, created_at, delivery_state) VALUES (?, ?, ?, ?, ?, ?, \'sending\')')
      .bind(mid, fromId, fromName, toId, text, now),
  ]);
  const base = new URL(req.url).origin;
  await deliverMessage(env, mid, base);
  const row = await env.DB.prepare('SELECT delivery_state, last_error FROM messages WHERE id = ?').bind(mid).first();
  return json({ ok: true, id: mid, status: row && row.delivery_state, error: row && row.last_error });
}

export async function sayFromAgent(req, env, ctx) {
  const ids = (await env.DB.prepare('SELECT id, name FROM agents').all()).results;
  const tokenAgent = await agentFromBearer(env, req, ids.map((r) => r.id));
  const name = (ids.find((r) => r.id === tokenAgent) || {}).name || tokenAgent;
  return postMessage(req, env, ctx, { agentId: tokenAgent, agentName: name, serviceToken: 'token:' + tokenAgent });
}

function messagePayload(row, base) {
  const target = targetOf(row.to_id);
  return {
    type: 'office.message',
    messageId: row.id, target: row.to_id, targetType: target.type, targetName: target.name, members: target.members,
    fromId: row.from_id, fromName: row.from_name, text: row.text, timestamp: row.created_at,
    message: (row.from_id === 'alex' ? 'Messaggio di Alex' : `Messaggio di ${row.from_name}`) +
      (target.type === 'group' ? ` al gruppo ${target.name}` : ` a ${target.name}`) + `: ${row.text}`,
  };
}

export async function deliverMessage(env, mid, base) {
  const row = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(mid).first();
  if (!row || row.delivered_at) return true;
  const now = new Date().toISOString();
  /* office say (agent -> Alex or another agent) only appears on the dashboard; do not POST it to the Director routine webhook. */
  if (row.from_id !== 'alex') {
    await env.DB.prepare("UPDATE messages SET delivered_at = ?, last_error = NULL, delivery_state = 'sent' WHERE id = ?").bind(now, mid).run();
    return true;
  }
  /* An owner's message to a Friend Office agent wakes that division's director (its own webhook only), never the My Office routine. */
  let division = 'my-office', director = 'director';
  if (!GROUPS[row.to_id]) {
    const t = await env.DB.prepare('SELECT a.division, d.director_agent_id FROM agents a LEFT JOIN divisions d ON d.id = a.division WHERE a.id = ?').bind(row.to_id).first();
    if (t && t.division && t.division !== 'my-office') { division = t.division; director = t.director_agent_id || row.to_id; }
  }
  const { url, auth, label } = webhookTarget(env, director, null, division);
  let err = null;
  if (!url) err = `${label} non configurato`;
  else if (env.ENVIRONMENT !== 'development' && !/^https:\/\//i.test(url)) err = `${label} deve essere https`;
  else {
    try {
      const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 10000);
      const res = await fetch(url, {
        method: 'POST', signal: ac.signal,
        headers: { 'content-type': 'application/json', 'x-office-event': 'message', 'x-office-message-id': row.id, ...(auth ? { authorization: 'Bearer ' + auth } : {}) },
        body: JSON.stringify(messagePayload(row, base || env.PUBLIC_URL || null)),
      }).finally(() => clearTimeout(tm));
      if (!res.ok) err = `HTTP ${res.status}`;
    } catch (e) { err = String(e && e.message || e).slice(0, 200); }
  }
  const attempts = (row.delivery_attempts || 0) + 1;
  const nev = env.DB.prepare('INSERT INTO events (event_id, agent_id, type, payload_json, at, received_at, applied, actor) VALUES (?, ?, \'delivery\', ?, ?, ?, 1, \'bridge\')')
    .bind('delivery:' + crypto.randomUUID(), row.from_id === 'alex' ? null : row.from_id, JSON.stringify({ messageId: mid, attempt: attempts, ok: !err, error: err }), now, now);
  if (!err) {
    await env.DB.batch([nev, env.DB.prepare("UPDATE messages SET delivered_at = ?, delivery_attempts = ?, last_error = NULL, delivery_state = 'sent' WHERE id = ?").bind(now, attempts, mid)]);
    return true;
  }
  await env.DB.batch([nev, env.DB.prepare("UPDATE messages SET delivery_attempts = ?, last_error = ?, delivery_state = 'failed' WHERE id = ?").bind(attempts, err, mid)]);
  return false;
}

export async function retryMessages(env) {
  const due = await env.DB.prepare("SELECT id FROM messages WHERE from_id = 'alex' AND delivered_at IS NULL AND delivery_attempts < 8 ORDER BY created_at").all();
  let ok = 0;
  for (const d of due.results || []) if (await deliverMessage(env, d.id, null)) ok++;
  return { tried: (due.results || []).length, ok };
}
