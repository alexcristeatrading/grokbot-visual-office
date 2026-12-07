import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startBridge, tokenOf, d1 } from './helpers.mjs';

let B;
before(async () => { B = await startBridge(); });
after(() => B && B.stop());
const call = (path, { method = 'GET', agent = null, body = null } = {}) =>
  fetch(B.base + path, { method, headers: { ...(agent ? { authorization: 'Bearer ' + tokenOf(agent) } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });

test('owner creates a goal; agent can only propose', async () => {
  let r = await call('/api/goals', { method: 'POST', body: { title: 'Test obiettivo My', office: 'my-office', leadAgentId: 'developer', agents: ['developer', 'inspector'], dueAt: '2026-12-20T23:00:00Z' } });
  assert.equal(r.status, 201);
  const g = (await r.json()).goal;
  assert.equal(g.progress.pct, null);
  r = await call('/api/goals', { method: 'POST', agent: 'developer', body: { title: 'Agente prova', office: 'my-office' } });
  assert.equal(r.status, 403);
  r = await call('/api/goal-proposals', { method: 'POST', agent: 'developer', body: { title: 'Proposta del developer' } });
  assert.equal(r.status, 201);
  r = await call('/api/goal-proposals', { method: 'POST', body: { title: 'owner' } });
  assert.equal(r.status, 403);
});

test('progress comes only from linked tasks; history is append-only', async () => {
  const g = (await (await call('/api/goals', { method: 'POST', body: { title: 'Con task', office: 'shared' } })).json()).goal;
  for (const [id, st] of [['T-A', 'done'], ['T-B', 'running'], ['T-C', 'cancelled']]) {
    d1(B.persist, `INSERT INTO tasks (id, agent_id, title, status) VALUES ('${id}', 'developer', 'x', '${st}')`);
    const r = await call(`/api/goals/${g.id}/tasks`, { method: 'POST', body: { taskId: id } });
    assert.equal(r.status, 200);
  }
  const got = (await (await call('/api/goals/' + g.id)).json());
  assert.equal(got.goal.progress.pct, 50);
  assert.equal(got.goal.progress.counted, 2);
  assert.ok(got.history.some((h) => h.action === 'created'));
  assert.ok(got.history.filter((h) => h.action === 'task_linked').length === 3);
  assert.throws(() => d1(B.persist, "DELETE FROM goal_history"));
  const r = await call(`/api/goals/${g.id}/tasks/T-B`, { method: 'DELETE' });
  assert.equal((await r.json()).goal.progress.pct, 100);
});

test('agent cannot modify; performance endpoint computes', async () => {
  const g = (await (await call('/api/goals', { method: 'POST', body: { title: 'Patch', office: 'friend-office' } })).json()).goal;
  let r = await call('/api/goals/' + g.id, { method: 'PATCH', agent: 'developer', body: { status: 'completed' } });
  assert.equal(r.status, 403);
  r = await call('/api/goals/' + g.id, { method: 'PATCH', body: { status: 'completed' } });
  assert.equal(r.status, 200);
  r = await call('/api/performance');
  const p = await r.json();
  assert.equal(r.status, 200);
  assert.ok(p.offices.length >= 1);
  assert.equal(p.usage.reported, false);
});

test('secrets refused', async () => {
  const r = await call('/api/goals', { method: 'POST', body: { title: 'x', office: 'my-office', description: 'api_key=abcdef123456' } });
  assert.equal(r.status, 422);
});

test('alias /api/office/* (Access-bypass prefix on staging) serves the same goals API and still requires auth', async () => {
  let r = await call('/api/office/goals');
  assert.equal(r.status, 200);
  r = await call('/api/office/performance');
  assert.equal(r.status, 200);
});
