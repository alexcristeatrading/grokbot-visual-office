// Regression for DEV-3-cf08996d2 (2026-12-07): Alex answered Approva/Rifiuta, the answer was STORED but the delivery to the
// agent's webhook failed (HTTP 401). The dashboard used to show the question again as "Serve te" with "Invio non riuscito"
// and fresh Approva/Rifiuta buttons, as if nothing had been recorded. Now: the question leaves "Serve te", the recorded
// answer is shown with a precise flag, and the buttons are behind "Cambia risposta". Headless Chrome against `wrangler dev`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { startBridge, cli, cliAsync, until, BRIDGE } from './helpers.mjs';

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SHOTS = join(BRIDGE, 'test-artifacts'); mkdirSync(SHOTS, { recursive: true });
let B, hook, hookCalls = 0, mode = 401, browser, page, cid;

before(async () => {
  hook = createServer((req, res) => { req.on('data', () => {}); req.on('end', () => { hookCalls++; res.writeHead(mode); res.end(mode === 200 ? '{"ok":true}' : 'unauthorized'); }); });
  const port = await new Promise((r) => hook.listen(0, '127.0.0.1', () => r(hook.address().port)));
  B = await startBridge({ vars: { WEBHOOK_DEVELOPER: `http://127.0.0.1:${port}/hook` } });
  cli(B.base, 'developer', ['status', 'developer', 'working', '--task', 'DEV-3', 'PR #1 Trading Journal']);
  cid = /confirmId: (\S+)/.exec(cli(B.base, 'developer', ['ask', 'developer', 'DEV-3', 'Approvi il merge su main?']).out)[1];
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  page = await browser.newPage(); await page.setViewport({ width: 1280, height: 800 });
  await page.setRequestInterception(true);
  page.on('request', (r) => { new URL(r.url()).hostname === '127.0.0.1' ? r.continue() : r.abort(); });
});
after(async () => { browser && await browser.close(); B && B.stop(); hook && hook.close(); });

const panel = () => page.evaluate(() => ({
  tabs: [...document.querySelectorAll('#p-tabs button')].map((b) => b.textContent.trim()),
  flags: [...document.querySelectorAll('#p-body .rflag')].map((f) => f.textContent.trim()),
  answer: (document.querySelector('#p-body .rans') || {}).textContent || null,
  openButtons: [...document.querySelectorAll('#p-body .rbox button[data-rsend]')].filter((b) => b.checkVisibility({ checkVisibilityCSS: true, contentVisibilityAuto: true })).length,
  hasChange: !!document.querySelector('#p-body details.rchange'),
  serveTe: document.querySelector('#counts') ? document.querySelector('#counts').textContent : '',
}));

test('stored answer with failed webhook delivery: question leaves "Serve te", answer is shown, buttons behind "Cambia risposta"', { skip: !existsSync(CHROME) && 'Chrome not found' }, async () => {
  await page.goto(B.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.__visualOfficeReady === true', { timeout: 20000 });
  await page.evaluate(() => VisualOffice.ui.open({ type: 'agent', id: 'developer' }));
  await page.waitForSelector('#p-body .rbox button[data-decision="approve"]');
  assert.equal((await panel()).openButtons, 2, 'before answering: Approva + Rifiuta visible');
  await page.$eval('#p-body .rbox button[data-decision="approve"]', (b) => b.click());
  // wait until the bridge exhausted its inline retries and marked the answer failed
  const failed = await until(async () => (await (await fetch(B.base + '/api/answers')).json()).items.find((x) => x.confirmId === cid && x.status === 'failed'), 20000);
  assert.ok(failed, 'answer stored with state failed (delivery 401)'); assert.equal(failed.text, 'Approva');
  await page.evaluate(() => VisualOffice.app.refresh());
  await page.evaluate(() => { const b = [...document.querySelectorAll('#p-tabs button')].find((x) => x.dataset.tab === 'conf'); b && b.click(); });
  const s = await until(async () => { const x = await panel(); return x.answer ? x : null; }, 8000);
  assert.ok(s, 'recorded answer is visible');
  assert.match(s.answer, /Tua risposta:\s*Approva/);
  assert.deepEqual(s.flags, ['Risposta registrata · non consegnata all\'agente']);
  assert.match(s.tabs.join('|'), /Serve te0/, 'no longer counted as waiting for Alex');
  assert.equal(s.hasChange, true); assert.equal(s.openButtons, 0, 'Approva/Rifiuta not shown loose again');
  await page.screenshot({ path: join(SHOTS, 'office-it-approval-stored.png') });
  // after a reload the server state is authoritative: same view
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.__visualOfficeReady === true', { timeout: 20000 });
  await page.evaluate(() => VisualOffice.ui.open({ type: 'agent', id: 'developer' }));
  await page.evaluate(() => { const b = [...document.querySelectorAll('#p-tabs button')].find((x) => x.dataset.tab === 'conf'); b && b.click(); });
  const r = await until(async () => { const x = await panel(); return x.answer ? x : null; }, 8000);
  assert.ok(r && /Approva/.test(r.answer) && r.openButtons === 0);
});

test('"Cambia risposta" re-opens Approva/Rifiuta and a changed answer is recorded; delivery recovers when the webhook works', { skip: !existsSync(CHROME) && 'Chrome not found' }, async () => {
  mode = 200;
  await page.evaluate(() => { const d = document.querySelector('#p-body details.rchange'); if (d) d.open = true; });
  await page.$eval('#p-body details.rchange button[data-decision="reject"]', (b) => b.click());
  const done = await until(async () => (await (await fetch(B.base + '/api/answers')).json()).items.find((x) => x.confirmId === cid && x.status === 'answered' && /^Rifiuta/.test(x.text)), 15000);
  assert.ok(done, 'changed answer stored and delivered');
  const inbox = await (await fetch(B.base + '/api/inbox', { headers: { authorization: 'Bearer test-token-developer-0123456789abcdef' } })).json();
  assert.equal(inbox.answers.find((a) => a.confirmId === cid).decision, 'reject');
  assert.ok(hookCalls >= 4);
});
