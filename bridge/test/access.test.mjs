// Cloudflare Access JWT check (src/auth.js) with a locally generated RS256 key and a mock certs endpoint,
// plus fail-closed behaviour of a non-development bridge without Access configured.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { verifyAccessJwt, requireAccess } from '../src/auth.js';
import { startBridge, tokenOf } from './helpers.mjs';

const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
const srv = createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ keys: [jwk] })); });
const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const team = `http://127.0.0.1:${port}`, aud = 'aud-123';
const b64u = (b) => Buffer.from(b).toString('base64url');
async function jwt(payload, kid = 'k1') {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })), p = b64u(JSON.stringify(payload));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(h + '.' + p));
  return h + '.' + p + '.' + b64u(new Uint8Array(sig));
}
const now = Math.floor(Date.now() / 1000);
let B;
after(() => { srv.close(); B && B.stop(); });

test('valid Access JWT accepted, returns email', async () => {
  const t = await jwt({ aud: [aud], email: 'alexcristeatrading@icloud.com', exp: now + 600, iss: team });
  const p = await verifyAccessJwt(t, { team, aud }); assert.equal(p.email, 'alexcristeatrading@icloud.com');
  const req = new Request('https://x/office.json', { headers: { 'cf-access-jwt-assertion': t } });
  assert.equal((await requireAccess({ ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud }, req)).email, 'alexcristeatrading@icloud.com');
  const req2 = new Request('https://x/office.json', { headers: { cookie: 'a=b; CF_Authorization=' + t } });
  assert.equal((await requireAccess({ ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud }, req2)).email, 'alexcristeatrading@icloud.com');
});
test('wrong audience / expired / tampered / unknown key / missing are refused', async () => {
  await assert.rejects(verifyAccessJwt(await jwt({ aud: ['other'], exp: now + 600 }), { team, aud }), /altra applicazione/);
  await assert.rejects(verifyAccessJwt(await jwt({ aud: [aud], exp: now - 10 }), { team, aud }), /scaduto/);
  const t = await jwt({ aud: [aud], exp: now + 600, email: 'a@b' }); const parts = t.split('.');
  parts[1] = b64u(JSON.stringify({ aud: [aud], exp: now + 600, email: 'evil@x' }));
  await assert.rejects(verifyAccessJwt(parts.join('.'), { team, aud }), /Firma/);
  await assert.rejects(verifyAccessJwt(await jwt({ aud: [aud], exp: now + 600 }, 'k9'), { team, aud }), /sconosciuta/);
  await assert.rejects(requireAccess({ ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud }, new Request('https://x/')), /solo tramite Cloudflare Access/);
});
test('not development + Access not configured -> fail closed (503), agents still write with tokens', async () => {
  await assert.rejects(requireAccess({ ENVIRONMENT: 'production' }, new Request('https://x/')), /non configurato/);
  B = await startBridge({ vars: { ENVIRONMENT: 'staging' } });
  assert.equal((await fetch(B.base + '/office.json')).status, 503);
  assert.equal((await fetch(B.base + '/api/answers')).status, 503);
  assert.equal((await fetch(B.base + '/api/answers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"confirmId":"x","text":"Approva"}' })).status, 503);
  const r = await fetch(B.base + '/api/events', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokenOf('developer') }, body: JSON.stringify({ eventId: 'acc-1', agentId: 'developer', type: 'status', status: 'idle' }) });
  assert.equal(r.status, 200);
  assert.equal((await fetch(B.base + '/api/health', { headers: { authorization: 'Bearer ' + tokenOf('developer') } })).status, 200);
  // staging only: a valid agent token may call dashboard POSTs (used for verified end-to-end tests)
  assert.equal((await fetch(B.base + '/api/answers', { headers: { authorization: 'Bearer ' + tokenOf('director') } })).status, 200);
  assert.equal((await fetch(B.base + '/api/messages', { headers: { authorization: 'Bearer ' + tokenOf('director') } })).status, 200);
  assert.equal((await fetch(B.base + '/api/messages')).status, 503);
});
