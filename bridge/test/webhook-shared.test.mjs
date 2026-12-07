// Shared WEBHOOK_URL + WEBHOOK_SECRET is used when the per-agent webhook is not set.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startBridge, mockWebhook, cli, until, tokenOf } from './helpers.mjs';

let B, W;
const post = (path, body, token) => fetch(B.base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
const answers = async () => (await (await fetch(B.base + '/api/answers')).json()).items;

before(async () => {
  W = await mockWebhook();
  B = await startBridge({ vars: { WEBHOOK_URL: W.url('/hook/shared'), WEBHOOK_SECRET: 'shared-secret' } });
});
after(async () => { B && B.stop(); W && await W.close(); });

test('Approva for trader is delivered to WEBHOOK_URL with Bearer WEBHOOK_SECRET', async () => {
  cli(B.base, 'trader', ['status', 'trader', 'working', '--task', 'tr-shared', 'Report settimanale']);
  const t = cli(B.base, 'trader', ['ask', 'trader', 'tr-shared', 'Uso i trade reali?']); const tcid = /confirmId: (\S+)/.exec(t.out)[1];
  assert.equal((await post('/api/answers', { agentId: 'trader', taskId: 'tr-shared', confirmId: tcid, text: 'Approva' })).status, 200);
  const call = await until(() => W.calls.find((c) => c.body && c.body.confirmId === tcid));
  assert.ok(call); assert.equal(call.path, '/hook/shared');
  assert.equal(call.headers.authorization, 'Bearer shared-secret');
  assert.equal(call.body.type, 'office.answer');
  assert.equal(call.body.decision, 'approve');
  assert.equal(call.body.answer, 'APPROVATA');
  assert.equal((await answers()).find((x) => x.confirmId === tcid).status, 'answered');
});
