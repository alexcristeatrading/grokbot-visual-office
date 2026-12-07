// Two owners with exactly the same rights (Alex Sensei and Alex Bodiu, t76u 2026-12-07).
// Real Cloudflare Access JWTs signed with a local RS256 key; the bridge verifies them against a local certs endpoint.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { startBridge, tokenOf, d1, BRIDGE } from './helpers.mjs';

const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
const srv = createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ keys: [jwk] })); });
const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const team = `http://127.0.0.1:${port}`, aud = 'aud-owners';
const b64u = (b) => Buffer.from(b).toString('base64url');
async function jwt(email) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })), p = b64u(JSON.stringify({ aud: [aud], email, exp: now + 600, iss: team }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(h + '.' + p));
  return h + '.' + p + '.' + b64u(new Uint8Array(sig));
}
const SENSEI = 'sensei@example.com', BODIU = 'bodiu@example.com', STRANGER = 'stranger@example.com';
let B;
before(async () => {
  // ENVIRONMENT=staging: Access is enforced (no dev-owner shortcut), like the deployed environments.
  B = await startBridge({ vars: { ENVIRONMENT: 'staging', ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud } });
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', B.persist, '--file', join(BRIDGE, 'seeds', 'friend-office.sql')], { cwd: BRIDGE, stdio: 'pipe' });
  d1(B.persist, `UPDATE owners SET email = '${SENSEI}' WHERE id = 'alex-sensei'`);
  d1(B.persist, `UPDATE owners SET email = '${BODIU}' WHERE id = 'alex-bodiu'`);
});
after(() => { srv.close(); B && B.stop(); });

async function call(path, { method = 'GET', email = null, agent = null, body = null } = {}) {
  const headers = {};
  if (email) headers['cf-access-jwt-assertion'] = await jwt(email);
  if (agent) headers.authorization = 'Bearer ' + tokenOf(agent);
  if (body) headers['content-type'] = 'application/json';
  const r = await fetch(B.base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j };
}

test('both owners are recognised as owners (no main-owner distinction)', async () => {
  for (const [email, id] of [[SENSEI, 'alex-sensei'], [BODIU, 'alex-bodiu']]) {
    const r = await call('/api/office/goals', { email });
    assert.equal(r.status, 200);
    assert.equal(r.body.who.kind, 'owner');
    assert.equal(r.body.who.id, id);
  }
});

for (const [name, email, other] of [['Bodiu', BODIU, SENSEI], ['Sensei', SENSEI, BODIU]]) {
  test(`${name} creates, edits, assigns, links tasks and cancels goals in My Office, Friend Office and Shared`, async () => {
    for (const office of ['my-office', 'friend-office', 'shared']) {
      let r = await call('/api/office/goals', { method: 'POST', email, body: { title: `Obiettivo ${office} di ${name}`, office, leadAgentId: 'developer', agents: ['developer'] } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const g = r.body.goal;
      assert.equal(g.createdBy, email === BODIU ? 'alex-bodiu' : 'alex-sensei');
      r = await call('/api/office/goals/' + g.id, { method: 'PATCH', email, body: { title: 'Modificato da ' + name, leadAgentId: 'ab-minialexbot', agents: ['ab-minialexbot', 'inspector'], priority: 'high', status: 'in_progress' } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.goal.leadAgentId, 'ab-minialexbot');
      assert.deepEqual(r.body.goal.agents.map((a) => a.id).sort(), ['ab-minialexbot', 'inspector']);
      d1(B.persist, `INSERT OR IGNORE INTO tasks (id, agent_id, title, status) VALUES ('T-${name}-${office}', 'developer', 'x', 'done')`);
      r = await call(`/api/office/goals/${g.id}/tasks`, { method: 'POST', email, body: { taskId: `T-${name}-${office}` } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.goal.progress.pct, 100);
      // the OTHER owner can cancel it (cross-owner edit allowed)
      r = await call('/api/office/goals/' + g.id, { method: 'PATCH', email: other, body: { status: 'cancelled' } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.goal.status, 'cancelled');
      r = await call('/api/office/goals/' + g.id, { email });
      const actors = r.body.history.map((h) => h.actor);
      assert.ok(actors.includes('alex-bodiu') && actors.includes('alex-sensei'), 'history records both owners: ' + actors.join(','));
    }
  });

  test(`${name} can set warning thresholds and read the Performance Center`, async () => {
    let r = await call('/api/office/usage-thresholds', { method: 'PUT', email, body: { scope: 'agent', scopeId: 'developer', pct: 50 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await call('/api/office/performance', { email });
    assert.equal(r.status, 200);
    assert.equal(r.body.who.kind, 'owner');
    assert.ok(r.body.usage.thresholds.some((t) => t.scope_id === 'developer' && t.pct === 50));
  });

  test(`${name} can answer (approve) a critical request of an agent of either division`, async () => {
    for (const agent of ['developer', 'ab-grokbot']) {
      const cid = `C-${name}-${agent}`;
      d1(B.persist, `INSERT INTO tasks (id, agent_id, title, status) VALUES ('TK-${cid}', '${agent}', 'x', 'stuck')`);
      d1(B.persist, `INSERT INTO confirms (id, task_id, agent_id, question, created_at) VALUES ('${cid}', 'TK-${cid}', '${agent}', 'Operazione critica?', '2026-12-07T20:00:00Z')`);
      const r = await call('/api/answers', { method: 'POST', email, body: { confirmId: cid, text: 'Approva' } });
      assert.ok(r.status === 200 || r.status === 201, agent + ' ' + r.status + ' ' + JSON.stringify(r.body));
    }
  });
}

test('agents and unknown Access users cannot create or change goals', async () => {
  let r = await call('/api/office/goals', { method: 'POST', agent: 'developer', body: { title: 'x', office: 'my-office' } });
  assert.equal(r.status, 403);
  r = await call('/api/office/goals', { method: 'POST', email: STRANGER, body: { title: 'x', office: 'my-office' } });
  assert.equal(r.status, 403);
  r = await call('/api/office/usage-thresholds', { method: 'PUT', agent: 'director', body: { scope: 'agent', scopeId: 'developer', pct: 10 } });
  assert.equal(r.status, 403);
});

test('no secrets (token hash, webhook names) in goals / performance / office data', async () => {
  for (const p of ['/api/office/goals', '/api/office/performance', '/api/office']) {
    const r = await call(p, { email: BODIU });
    assert.equal(r.status, 200);
    const s = JSON.stringify(r.body);
    assert.ok(!/token_hash|webhook_secret|WEBHOOK_|TOKEN_/i.test(s), p + ' leaks a secret field');
  }
});
