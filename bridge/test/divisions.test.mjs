// Unified AI Office, phase 1 (local wrangler dev + D1): Friend Office seed, per-agent token stored as hash only,
// division-scoped acting, "non collegato" until the first real event, cross-division bus, approvals without the
// My Office routine webhook, inbox, shared knowledge (FTS5, friend kinds limited, secrets refused), consumption (visibility only).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { startBridge, mockWebhook, cli, cliAsync, d1, tokenOf, validateOffice, until, BRIDGE } from './helpers.mjs';

let B, W;
const sha = (t) => createHash('sha256').update(t).digest('hex');
const office = async () => { const r = await fetch(B.base + '/office.json'); assert.equal(r.status, 200); const j = await r.json(); assert.ok(validateOffice(j), JSON.stringify(validateOffice.errors)); return j; };
const agent = (o, id) => o.agents.find((a) => a.id === id);
const req = (m, path, body, token) => fetch(B.base + path, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
const FO = ['ab-grokbot', 'ab-minialexbot', 'ab-agencybot', 'ab-joedispenzabot', 'ab-jewbot'];

before(async () => {
  W = await mockWebhook();
  // the shared My Office routine webhook: a Friend Office answer must never land here
  B = await startBridge({ vars: { WEBHOOK_URL: W.url('/hook/shared'), WEBHOOK_SECRET: 'shared-secret' } });
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', B.persist, '--file', join(BRIDGE, 'seeds', 'friend-office.sql')], { cwd: BRIDGE, stdio: 'pipe' });
  d1(B.persist, FO.map((a) => `UPDATE agents SET token_hash = '${sha(tokenOf(a))}' WHERE id = '${a}'`).join('; '));
});
after(async () => { B && B.stop(); W && await W.close(); });

test('seed: two divisions with their own director and goal, two admin owners, friend agents "non collegato"', async () => {
  const o = await office();
  assert.deepEqual(o.divisions.map((d) => [d.id, d.directorId, d.goal]), [['my-office', 'director', 'Sviluppo del sito'], ['friend-office', 'ab-grokbot', "Sviluppo dell'applicazione"]]);
  assert.deepEqual(o.owners.map((x) => [x.id, x.role]), [['alex-sensei', 'admin'], ['alex-bodiu', 'admin']]);
  assert.equal(o.agents.length, 14);
  assert.equal(new Set(o.agents.map((a) => a.id)).size, 14, 'each agent listed once');
  for (const id of FO) { const a = agent(o, id); assert.equal(a.division, 'friend-office'); assert.equal(a.connection, 'not_connected'); assert.equal(a.status, 'offline'); assert.equal(a.currentTask, null); }
  assert.equal(agent(o, 'developer').division, 'my-office'); assert.equal(agent(o, 'developer').connection, undefined);
  assert.deepEqual(o.usage, []);
  assert.ok(!JSON.stringify(o).includes('token_hash') && !JSON.stringify(o).includes(sha(tokenOf('ab-agencybot'))), 'hash never exposed');
});

test('auth: friend token works (hash), scoped to its division; directors act only for their own division', async () => {
  assert.equal(cli(B.base, 'ab-agencybot', ['status', 'ab-agencybot', 'working', '--task', 'fo-t1', 'Ricerca montatori', '--project', 'fo-reelhavn']).code, 0);
  let o = await office(); let a = agent(o, 'ab-agencybot');
  assert.equal(a.connection, undefined, 'first real event -> connected'); assert.equal(a.status, 'working'); assert.equal(a.currentTask, 'Ricerca montatori');
  assert.equal(cli(B.base, 'ab-agencybot', ['status', 'developer', 'idle']).code, 1, 'friend agent cannot write for My Office');
  assert.equal(cli(B.base, 'ab-agencybot', ['status', 'ab-minialexbot', 'idle']).code, 1, 'nor for a colleague');
  assert.equal(cli(B.base, 'director', ['status', 'ab-minialexbot', 'idle']).code, 1, 'My Office director cannot act for Friend Office');
  assert.equal(cli(B.base, 'ab-grokbot', ['status', 'developer', 'idle']).code, 1, 'Friend Office director cannot act for My Office');
  assert.equal(cli(B.base, 'ab-grokbot', ['progress', 'ab-agencybot', 'fo-t1', '0.4']).code, 0, 'Friend Office director acts for its own agent');
  assert.equal(cli(B.base, 'director', ['status', 'developer', 'idle']).code, 0, 'My Office director still acts for its agents');
  assert.equal(cli(B.base, 'ab-agencybot', ['status', 'ab-agencybot', 'working'], 'wrong-token-xxxxxxxxxxxxxxxx').code, 1);
  o = await office(); assert.equal(agent(o, 'ab-minialexbot').connection, 'not_connected', 'untouched agents stay non collegato');
});

test('bus: My Office <-> Friend Office agent messages, read through the inbox; no webhook woken', async () => {
  const before = W.calls.length;
  assert.equal(cli(B.base, 'developer', ['say', 'developer', 'Ciao AgencyBot, ti passo il brief del sito', '--to', 'ab-agencybot']).code, 0);
  assert.equal(cli(B.base, 'ab-agencybot', ['say', 'ab-agencybot', 'Ricevuto, grazie', '--to', 'developer']).code, 0);
  const m = await (await fetch(B.base + '/api/messages')).json();
  assert.ok(m.items.find((x) => x.fromId === 'developer' && x.toId === 'ab-agencybot' && x.status === 'sent'));
  assert.ok(m.items.find((x) => x.fromId === 'ab-agencybot' && x.toId === 'developer'));
  const r = cli(B.base, 'ab-agencybot', ['inbox', 'ab-agencybot']); assert.equal(r.code, 0); assert.match(r.out, /Developer.* -> ab-agencybot: Ciao AgencyBot/i);
  const j = await (await req('GET', '/api/inbox', null, tokenOf('ab-agencybot'))).json();
  assert.equal(j.division, 'friend-office'); assert.equal(j.messages.length, 1);
  assert.equal(W.calls.length, before, 'agent-to-agent messages do not call any webhook');
  // an owner's message to a friend agent never goes to the My Office routine webhook
  const own = await req('POST', '/api/messages', { to: 'ab-agencybot', text: 'Messaggio del proprietario' });
  assert.equal(own.status, 200); const oj = await own.json(); assert.equal(oj.status, 'failed'); assert.match(oj.error, /WEBHOOK_AB_GROKBOT non configurato/);
  assert.equal(W.calls.filter((c) => c.path === '/hook/shared').length, 0);
});

test('approval: friend agent asks, owner answers, no fallback to the shared webhook, inbox + ack', async () => {
  const r = cli(B.base, 'ab-agencybot', ['ask', 'ab-agencybot', 'fo-t1', 'Posso contattare 3 montatori? [Approva / Rifiuta]']);
  assert.equal(r.code, 0); const cid = /confirmId: (\S+)/.exec(r.out)[1];
  let o = await office(); assert.equal(agent(o, 'ab-agencybot').tasks[0].confirms[0].status, 'pending');
  const res = await req('POST', '/api/answers', { agentId: 'ab-agencybot', taskId: 'fo-t1', confirmId: cid, text: 'Approva: solo i primi 3' });
  assert.equal(res.status, 200);
  const ans = await until(async () => (await (await fetch(B.base + '/api/answers')).json()).items.find((x) => x.confirmId === cid && x.status === 'failed'));
  assert.ok(ans, 'without its own webhook the delivery fails visibly');
  assert.equal(W.calls.filter((c) => c.path === '/hook/shared').length, 0, 'shared My Office webhook never called for a Friend Office agent');
  const ib = await (await req('GET', '/api/inbox', null, tokenOf('ab-agencybot'))).json();
  const a = ib.answers.find((x) => x.confirmId === cid); assert.equal(a.decision, 'approve'); assert.match(a.text, /solo i primi 3/);
  assert.equal(cli(B.base, 'ab-agencybot', ['ack', 'ab-agencybot', cid, 'seen']).code, 0);
  assert.equal(cli(B.base, 'developer', ['ack', 'ab-agencybot', cid, 'handled']).code, 1, 'other division cannot ack');
});

test('knowledge: friend shares objectives/progress only, secrets refused, versioned, FTS search', async () => {
  let r = await req('POST', '/api/knowledge', { id: 'kb-fo-obj', kind: 'objective', title: 'Obiettivo app miniAlex', body: 'Rendere più chiara la grafica del diario', project: 'fo-minialex' }, tokenOf('ab-minialexbot'));
  assert.equal(r.status, 200); assert.equal((await r.json()).version, 1);
  r = await req('POST', '/api/knowledge', { id: 'kb-fo-obj', kind: 'progress', title: 'Obiettivo app miniAlex', body: 'Grafica del diario: nuova palette pronta' }, tokenOf('ab-minialexbot'));
  assert.equal((await r.json()).version, 2);
  assert.equal((await req('POST', '/api/knowledge', { kind: 'decision', title: 'x', body: 'y' }, tokenOf('ab-minialexbot'))).status, 403);
  assert.equal((await req('POST', '/api/knowledge', { kind: 'progress', title: 'chiave', body: 'api_key=abcdef1234567890' }, tokenOf('ab-minialexbot'))).status, 422);
  assert.equal((await req('POST', '/api/knowledge', { id: 'kb-fo-obj', kind: 'decision', title: 'Presa', body: 'tentativo' }, tokenOf('developer'))).status, 403, 'cannot overwrite another division entry');
  assert.equal((await req('POST', '/api/knowledge', { kind: 'decision', title: 'Stack del sito', body: 'Cloudflare Workers e D1' }, tokenOf('developer'))).status, 200);
  const s = cli(B.base, 'developer', ['kb', 'search', 'developer', 'palette diario']); assert.equal(s.code, 0); assert.match(s.out, /kb-fo-obj v2 \[progress · friend-office · ContentBot\]/);
  const all = await (await fetch(B.base + '/api/knowledge')).json(); assert.equal(all.items.length, 2);
  const v = JSON.parse(d1(B.persist, "SELECT COUNT(*) AS n FROM knowledge_versions WHERE knowledge_id = 'kb-fo-obj'"))[0].results[0].n; assert.equal(v, 2);
});

test('consumption: reported per agent, visibility only (no budget fields)', async () => {
  assert.equal(cli(B.base, 'ab-grokbot', ['usage', 'ab-agencybot', '12.5', '--note', 'ricerca']).code, 0);
  assert.equal(cli(B.base, 'ab-agencybot', ['usage', 'developer', '3']).code, 1);
  const o = await office(); const u = o.usage.find((x) => x.agentId === 'ab-agencybot');
  assert.equal(u.total, 12.5); assert.equal(u.unit, 'crediti');
  assert.ok(!/budget|limit/i.test(JSON.stringify(o.usage)));
});
