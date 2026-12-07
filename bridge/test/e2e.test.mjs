// End-to-end against `wrangler dev` (local D1): CLI -> /api/events -> /office.json (schema-validated) ->
// confirm -> /api/answers -> webhook delivery (mock) -> /api/ack; retries + cron; dedup; ordering; audit log.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startBridge, mockWebhook, cli, cliAsync, d1, tokenOf, validateOffice, until, AGENTS } from './helpers.mjs';

let B, W;
const office = async () => { const r = await fetch(B.base + '/office.json'); assert.equal(r.status, 200); const j = await r.json(); assert.ok(validateOffice(j), JSON.stringify(validateOffice.errors)); return j; };
const agent = (o, id) => o.agents.find((a) => a.id === id);
const post = (path, body, token) => fetch(B.base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
const answers = async () => (await (await fetch(B.base + '/api/answers')).json()).items;

before(async () => {
  W = await mockWebhook();
  B = await startBridge({ vars: { WEBHOOK_DEVELOPER: W.url('/hook/developer'), WEBHOOK_INSPECTOR: W.url('/hook/inspector'), WEBHOOK_DIRECTOR: W.url('/hook/director'), WEBHOOK_AUTH_DEVELOPER: 'hook-secret-dev' } });
});
after(async () => { B && B.stop(); W && await W.close(); });

test('seed: 9 agents, all idle with no tasks, Director is the boss, valid schema', async () => {
  const o = await office();
  assert.equal(o.office.name, 'Ufficio del Socio Supremo Alex');
  assert.deepEqual(o.agents.map((a) => a.id), AGENTS);
  assert.deepEqual(o.projects.map((p) => p.id), ['ai-company', 'trading-journal', 'saas', 'marketing-launch', 'personal']);
  for (const a of o.agents) { assert.equal(a.status, 'idle'); assert.deepEqual(a.tasks, []); assert.equal(a.lastActive, null); }
  const d = agent(o, 'director'); assert.equal(d.isBoss, true); assert.equal(d.name, 'Socio Supremo'); assert.equal(d.seat, undefined);
  assert.equal(o.office.updatedAt, undefined, 'no events yet -> no updatedAt');
  assert.deepEqual(o.agents.slice(1).map((a) => a.seat), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('auth: missing / wrong / foreign tokens are refused; director may act for others', async () => {
  const ev = { eventId: 'auth-1', agentId: 'developer', type: 'status', status: 'idle' };
  assert.equal((await post('/api/events', ev)).status, 401);
  assert.equal((await post('/api/events', ev, 'nope')).status, 401);
  assert.equal((await post('/api/events', ev, tokenOf('inspector'))).status, 403);
  assert.equal((await post('/api/events', { ...ev, eventId: 'auth-2', agentId: 'ghost' }, tokenOf('director'))).status, 404);
  const r = await post('/api/events', { ...ev, eventId: 'auth-3' }, tokenOf('director')); assert.equal(r.status, 200);
  assert.equal((await post('/api/events', { ...ev, eventId: 'auth-4', type: 'bogus' }, tokenOf('developer'))).status, 400);
});

test('CLI status/progress -> office.json updates', async () => {
  let r = cli(B.base, 'developer', ['status', 'developer', 'working', '--task', 'tj-001', 'Analisi del codice del Journal', '--project', 'trading-journal']);
  assert.equal(r.code, 0, r.err);
  r = cli(B.base, 'developer', ['progress', 'developer', 'tj-001', '0.4', '--note', '12/30 file', '--subtasks', '[{"title":"Mappa pagine","status":"done"},{"title":"Modello dati","status":"running"}]']);
  assert.equal(r.code, 0, r.err);
  const o = await office(), a = agent(o, 'developer'), t = a.tasks[0];
  assert.equal(a.status, 'working'); assert.equal(a.currentTask, 'Analisi del codice del Journal'); assert.equal(a.project, 'trading-journal');
  assert.equal(t.id, 'tj-001'); assert.equal(t.status, 'running'); assert.equal(t.progress, 0.4); assert.equal(t.note, '12/30 file');
  assert.equal(t.projectName, 'Trading Journal · Sviluppo'); assert.equal(t.subtasks.length, 2); assert.ok(t.startedAt); assert.equal(t.doneAt, null);
  assert.ok(o.office.updatedAt);
  r = cli(B.base, 'developer', ['progress', 'developer', 'tj-404', '0.1']); assert.equal(r.code, 1); assert.match(r.err, /422/);
});

test('dedup on eventId and stale (out of order) events are not applied', async () => {
  const tok = tokenOf('developer');
  const ev = { eventId: 'dup-1', agentId: 'developer', type: 'progress', task: { id: 'tj-001', progress: 0.5 } };
  assert.equal((await (await post('/api/events', ev, tok)).json()).duplicate, undefined);
  assert.equal((await (await post('/api/events', { ...ev, task: { id: 'tj-001', progress: 0.9 } }, tok)).json()).duplicate, true);
  const old = new Date(Date.now() - 3600e3).toISOString();
  const j = await (await post('/api/events', { eventId: 'stale-1', agentId: 'developer', at: old, type: 'progress', task: { id: 'tj-001', progress: 0.1 } }, tok)).json();
  assert.deepEqual(j.stale, { agent: true, task: true });
  const t = agent(await office(), 'developer').tasks[0]; assert.equal(t.progress, 0.5);
  const log = JSON.parse(d1(B.persist, "SELECT event_id, applied FROM events WHERE event_id IN ('dup-1','stale-1') ORDER BY event_id"))[0].results;
  assert.deepEqual(log, [{ event_id: 'dup-1', applied: 1 }, { event_id: 'stale-1', applied: 0 }]);
  assert.equal((await post('/api/events', { eventId: 'fut-1', agentId: 'developer', at: new Date(Date.now() + 3600e3).toISOString(), type: 'status', status: 'idle' }, tok)).status, 400);
});

test('events table is append-only', () => {
  assert.throws(() => d1(B.persist, "UPDATE events SET type = 'x'"), /append-only/);
  assert.throws(() => d1(B.persist, 'DELETE FROM events'), /append-only/);
});

let cid;
test('ask -> confirm pending; answer (Approva) -> webhook delivery -> ack seen/handled', async () => {
  const r = cli(B.base, 'developer', ['ask', 'developer', 'tj-001', 'Apro una PR con 3 fix?']);
  assert.equal(r.code, 0, r.err); cid = /confirmId: (\S+)/.exec(r.out)[1];
  let o = await office(), a = agent(o, 'developer');
  assert.equal(a.status, 'waiting_approval');
  assert.deepEqual(a.tasks[0].confirms, [{ id: cid, question: 'Apro una PR con 3 fix? [Approva / Rifiuta]', status: 'pending' }]);

  // exactly the body src/replies.js posts
  const body = { agentId: 'developer', taskId: 'tj-001', task: 'Analisi del codice del Journal', confirmId: cid, question: 'Apro una PR con 3 fix? [Approva / Rifiuta]', text: 'Approva: ok, ma niente merge' };
  const res = await post('/api/answers', body); assert.equal(res.status, 200);
  assert.equal((await res.json()).decision, 'approve');
  const call = await until(() => W.calls.find((c) => c.path === '/hook/developer' && c.body && c.body.confirmId === cid));
  assert.ok(call, 'webhook received the answer');
  assert.equal(call.headers.authorization, 'Bearer hook-secret-dev');
  assert.equal(call.body.decision, 'approve'); assert.equal(call.body.note, 'ok, ma niente merge'); assert.equal(call.body.taskId, 'tj-001');
  assert.match(call.body.message, /APPROVATA/); assert.match(call.body.message, new RegExp(`office ack developer ${cid} seen`));
  assert.equal(call.body.ackUrl, B.base + '/api/ack');

  o = await office(); assert.equal(agent(o, 'developer').tasks[0].confirms[0].status, 'pending', 'answer state is overlaid from /api/answers');
  assert.equal((await answers()).find((x) => x.confirmId === cid).status, 'answered');
  // same answer again is idempotent, a different one is refused
  assert.equal((await post('/api/answers', body)).status, 200);
  assert.equal((await post('/api/answers', { ...body, text: 'Rifiuta' })).status, 409);
  assert.equal((await post('/api/answers', { ...body, confirmId: 'nope' })).status, 404);
  assert.equal((await fetch(B.base + '/api/answers', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify(body) })).status, 403);

  assert.equal(cli(B.base, 'inspector', ['ack', 'developer', cid, 'seen']).code, 1, 'other agent cannot ack');
  assert.equal(cli(B.base, 'developer', ['ack', 'developer', cid, 'seen']).code, 0);
  assert.equal((await answers()).find((x) => x.confirmId === cid).status, 'seen');
  assert.equal(cli(B.base, 'developer', ['ack', 'developer', cid, 'handled']).code, 0);
  assert.equal(cli(B.base, 'developer', ['ack', 'developer', cid, 'seen']).code, 0);   // no regression
  assert.equal((await answers()).find((x) => x.confirmId === cid).status, 'handled');
});

test('failing webhook -> failed after retries; cron retry delivers; missing webhook -> failed', async () => {
  cli(B.base, 'inspector', ['status', 'inspector', 'working', '--task', 'qa-001', 'Verifica PR', '--project', 'trading-journal']);
  W.failCount['/hook/inspector'] = 10;
  const ask = cli(B.base, 'inspector', ['ask', 'inspector', 'qa-001', 'Segnalo il bug come critico?']); const icid = /confirmId: (\S+)/.exec(ask.out)[1];
  await post('/api/answers', { agentId: 'inspector', taskId: 'qa-001', confirmId: icid, text: 'Rifiuta: è minore' });
  assert.ok(await until(async () => (await answers()).find((x) => x.confirmId === icid && x.status === 'failed')), 'state failed after inline retries');
  assert.equal(W.calls.filter((c) => c.path === '/hook/inspector').length, 3);
  // the cron waits 5 min between retries: make the retry due now, let the webhook recover, fire the scheduled handler
  d1(B.persist, `UPDATE answers SET next_attempt_at = '2000-01-01T00:00:00.000Z' WHERE confirm_id = '${icid}'`);
  W.failCount['/hook/inspector'] = 0;
  assert.equal((await fetch(B.base + '/__scheduled?cron=*/5+*+*+*+*')).status, 200);
  assert.ok(await until(async () => (await answers()).find((x) => x.confirmId === icid && x.status === 'answered')), 'delivered by cron');
  const row = JSON.parse(d1(B.persist, `SELECT delivered_at, delivery_attempts, decision FROM answers WHERE confirm_id = '${icid}'`))[0].results[0];
  assert.ok(row.delivered_at); assert.equal(row.delivery_attempts, 4); assert.equal(row.decision, 'reject');

  // trader has no WEBHOOK_TRADER -> failed, with the reason recorded
  cli(B.base, 'trader', ['status', 'trader', 'working', '--task', 'tr-001', 'Report settimanale']);
  const t = cli(B.base, 'trader', ['ask', 'trader', 'tr-001', 'Uso i trade reali?']); const tcid = /confirmId: (\S+)/.exec(t.out)[1];
  await post('/api/answers', { agentId: 'trader', taskId: 'tr-001', confirmId: tcid, text: 'Approva' });
  assert.ok(await until(async () => (await answers()).find((x) => x.confirmId === tcid && x.status === 'failed')));
  const e = JSON.parse(d1(B.persist, `SELECT last_error FROM answers WHERE confirm_id = '${tcid}'`))[0].results[0];
  assert.match(e.last_error, /WEBHOOK_TRADER non configurato/);
  // a failed answer can be answered again from the dashboard
  assert.equal((await post('/api/answers', { agentId: 'trader', taskId: 'tr-001', confirmId: tcid, text: 'Rifiuta' })).status, 200);
});

test('done / stuck / idle and derived stale state', async () => {
  assert.equal(cli(B.base, 'developer', ['done', 'developer', 'tj-001']).code, 0);
  let o = await office(), a = agent(o, 'developer');
  assert.equal(a.status, 'idle'); assert.equal(a.currentTask, null);
  assert.equal(a.tasks[0].status, 'done'); assert.equal(a.tasks[0].progress, 1); assert.ok(a.tasks[0].doneAt);
  assert.equal(cli(B.base, 'inspector', ['stuck', 'inspector', 'qa-001', 'Manca accesso al repo']).code, 0);
  a = agent(await office(), 'inspector'); assert.equal(a.status, 'stuck'); assert.equal(a.tasks[0].status, 'stuck'); assert.equal(a.tasks[0].note, 'Manca accesso al repo');
  assert.equal(cli(B.base, 'inspector', ['idle', 'inspector']).code, 0);
  assert.equal(agent(await office(), 'inspector').status, 'idle');
  // working with no news for > 2 h -> shown as stuck (derived), DB keeps the declared status
  const old = new Date(Date.now() - 3 * 3600e3).toISOString();
  await post('/api/events', { eventId: 'old-1', agentId: 'creative', at: old, type: 'status', status: 'working', task: { id: 'cr-001', title: 'Moodboard brand', status: 'running' } }, tokenOf('creative'));
  a = agent(await office(), 'creative'); assert.equal(a.status, 'stuck'); assert.match(a.currentTask, /Nessun aggiornamento da 2 h/);
  // a task id belongs to one agent
  assert.equal((await post('/api/events', { eventId: 'own-1', agentId: 'marketing', type: 'progress', task: { id: 'cr-001', progress: 0.2 } }, tokenOf('marketing'))).status, 409);
});

test('health and static assets', async () => {
  const h = await (await fetch(B.base + '/api/health')).json();
  assert.equal(h.ok, true); assert.equal(h.agents.length, 9); assert.equal(h.environment, 'development');
  assert.equal((await fetch(B.base + '/api/health', { headers: { authorization: 'Bearer x' } })).status, 401);
  const html = await (await fetch(B.base + '/')).text(); assert.match(html, /VISUAL_OFFICE_CONFIG/); assert.match(html, /lang: 'it'/);
  assert.equal((await fetch(B.base + '/src/i18n.js')).status, 200);
  assert.equal((await fetch(B.base + '/LICENSE')).status, 200);
  assert.equal((await fetch(B.base + '/sample-data.json')).status, 404, 'fictional sample data is not deployed');
  assert.equal((await fetch(B.base + '/api/nope')).status, 404);
});

test('CLI artifact appears in office.json; empty list stays empty until reported', async () => {
  assert.deepEqual(agent(await office(), 'marketing').artifacts, []);
  const r = cli(B.base, 'marketing', ['artifact', 'marketing', 'Analisi competitor', 'https://example.com/competitor', '--kind', 'document']);
  assert.equal(r.code, 0, r.err || r.out);
  const a = agent(await office(), 'marketing');
  assert.equal(a.artifacts.length, 1);
  assert.equal(a.artifacts[0].title, 'Analisi competitor');
  assert.equal(a.artifacts[0].url, 'https://example.com/competitor');
  assert.equal(a.artifacts[0].kind, 'document');
  assert.equal((await post('/api/events', { eventId: 'art-bad', agentId: 'marketing', type: 'artifact', title: 'x', url: 'ftp://nope' }, tokenOf('marketing'))).status, 400);
});

test('chat: Alex -> group is delivered; agent say appears in the list', async () => {
  const r = await post('/api/messages', { to: 'sviluppo', text: 'Ciao squadra, aggiornatemi sullo stato', as: 'alex' }, tokenOf('director'));
  assert.equal(r.status, 200, await r.clone().text());
  const sent = await r.json();
  assert.equal(sent.status, 'sent');
  const hook = await until(() => W.calls.find((c) => c.body && c.body.type === 'office.message' && c.body.messageId === sent.id));
  assert.ok(hook, 'shared/per-agent webhook should receive the message');
  assert.equal(hook.body.target, 'sviluppo');
  assert.equal(hook.body.targetType, 'group');
  assert.equal(hook.body.fromId, 'alex');

  const say = await cliAsync(B.base, 'developer', ['say', 'developer', 'PR pronta per Inspector', '--to', 'alex', '--json']);
  assert.equal(say.code, 0, say.err || say.out);
  const sj = JSON.parse(say.out);
  assert.equal(sj.status, 'sent', say.out);
  assert.equal(W.calls.filter((c) => c.body && c.body.type === 'office.message' && c.body.fromId === 'developer').length, 0, 'office say must not hit the routine webhook');

  const list = await (await fetch(B.base + '/api/messages')).json();
  assert.ok(list.groups.some((g) => g.id === 'sviluppo' && g.name === 'Sviluppo Trading Journal'));
  assert.ok(list.groups.some((g) => g.id === 'business' && g.name === 'Business e Lancio'));
  const alexMsg = list.items.find((m) => m.id === sent.id);
  assert.equal(alexMsg.fromId, 'alex'); assert.equal(alexMsg.toId, 'sviluppo'); assert.equal(alexMsg.status, 'sent');
  const reply = list.items.find((m) => m.fromId === 'developer' && m.text === 'PR pronta per Inspector');
  assert.ok(reply); assert.equal(reply.toId, 'alex'); assert.equal(reply.status, 'sent');
});
