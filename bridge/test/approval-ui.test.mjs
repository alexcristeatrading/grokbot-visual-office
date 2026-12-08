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

// Inspector lotto 2 (2026-12-08): the answered section must open and show "non consegnata" right after answering, without
// reload and without a manual refresh; "Cambia risposta" only for recorded-but-undelivered answers; a 409 on change shows a
// clear message; a successful change updates the UI at once; buttons have type="button".
const view = () => page.evaluate(() => {
  const det = [...document.querySelectorAll('#p-body details.answered')].find((d) => !d.classList.contains('closedq'));
  return {
    answeredOpen: det ? det.open : null,
    answeredSummary: det ? det.querySelector('summary').textContent.trim() : null,
    flags: [...document.querySelectorAll('#p-body .rflag')].map((f) => f.textContent.trim()),
    answers: [...document.querySelectorAll('#p-body .rans')].map((f) => f.textContent.replace(/\s+/g, ' ').trim()),
    change: [...document.querySelectorAll('#p-body details.rchange')].length,
    notice: [...document.querySelectorAll('#p-body .rnotice')].map((f) => f.textContent.trim()),
    types: [...document.querySelectorAll('#p-body button[data-rsend]')].map((b) => b.getAttribute('type')),
    active: document.activeElement ? document.activeElement.tagName + (document.activeElement.dataset && document.activeElement.dataset.decision ? '[' + document.activeElement.dataset.decision + ']' : '') : null,
  };
});
const openConf = async (agent) => {
  await page.evaluate((a) => VisualOffice.ui.open({ type: 'agent', id: a }), agent);
  await page.evaluate(() => { const b = [...document.querySelectorAll('#p-tabs button')].find((x) => x.dataset.tab === 'conf'); b && b.click(); });
};

test('after a 401 delivery, without reload: answered section opens and shows "non consegnata"; "Cambia risposta" works and updates the UI', { skip: !existsSync(CHROME) && 'Chrome not found' }, async () => {
  mode = 401;
  const r2 = cli(B.base, 'developer', ['ask', 'developer', 'DEV-3', 'Seconda richiesta?']);
  const cid2 = /confirmId: (\S+)/.exec(r2.out)[1];
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.__visualOfficeReady === true', { timeout: 20000 });
  await openConf('developer');
  await page.waitForSelector('#p-body .rbox button[data-decision="approve"]');
  assert.deepEqual((await view()).types.filter((t) => t !== 'button'), [], 'every reply button has type="button"');
  await page.$eval(`#p-body .rbox[data-cid="${cid2}"] button[data-decision="approve"]`, (b) => b.click());
  const v = await until(async () => { const x = await view(); return x.flags.some((f) => /non consegnata/.test(f)) && x.answeredOpen ? x : null; }, 20000);
  console.log('after 401, same page:', JSON.stringify(v || (await view())));
  assert.ok(v, 'answered section open with the undelivered flag, no reload');
  assert.ok(v.answers.some((a) => /Tua risposta:\s*Approva/.test(a)));
  await page.screenshot({ path: join(SHOTS, 'office-it-approval-after-401-same-page.png') });
  // change Approva -> Rifiuta on the undelivered answer (allowed by the bridge)
  assert.ok(v.change >= 1, '"Cambia risposta" offered for an undelivered answer');
  await page.evaluate((c) => { const d = document.querySelector(`#p-body .rbox[data-cid="${c}"]`); const det = d && d.closest('details.rchange'); if (det) det.open = true; }, cid2);
  await page.$eval(`#p-body .rbox[data-cid="${cid2}"] button[data-decision="reject"]`, (b) => b.click());
  const srv = await until(async () => (await (await fetch(B.base + '/api/answers')).json()).items.find((x) => x.confirmId === cid2 && /^Rifiuta/.test(x.text)), 10000);
  assert.ok(srv, 'server stored the changed answer');
  const c = await until(async () => { const x = await view(); return x.answers.some((a) => /Tua risposta:\s*Rifiuta/.test(a)) ? x : null; }, 15000);
  console.log('after change, same page:', JSON.stringify(c || (await view())));
  assert.ok(c, 'UI shows the changed answer without reload');
  await page.screenshot({ path: join(SHOTS, 'office-it-approval-after-change-same-page.png') });
});

test('delivered answer: no "Cambia risposta"; a 409 on a change attempt shows a clear message', { skip: !existsSync(CHROME) && 'Chrome not found' }, async () => {
  mode = 200;
  const cid3 = /confirmId: (\S+)/.exec(cli(B.base, 'developer', ['ask', 'developer', 'DEV-3', 'Terza richiesta?']).out)[1];
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.__visualOfficeReady === true', { timeout: 20000 });
  await openConf('developer');
  await page.$eval(`#p-body .rbox[data-cid="${cid3}"] button[data-decision="approve"]`, (b) => b.click());
  const delivered = await until(async () => (await (await fetch(B.base + '/api/answers')).json()).items.find((x) => x.confirmId === cid3 && x.status === 'answered'), 10000);
  assert.ok(delivered);
  await page.evaluate(() => VisualOffice.app.refresh());
  const v = await until(async () => { const x = await view(); return x.answers.some((a) => /Approva/.test(a)) && x.answeredOpen ? x : null; }, 10000);
  assert.ok(v, 'delivered answer visible in the open answered section');
  const own = await page.evaluate((c) => { const box = document.querySelector(`#p-body [data-cid="${c}"]`); const item = box ? box.closest('.qq') : [...document.querySelectorAll('#p-body .qq')].find((q) => /Terza/.test(q.textContent));
    return { change: item ? item.querySelectorAll('details.rchange').length : -1, text: item ? item.textContent.replace(/\s+/g, ' ').trim() : null }; }, cid3);
  console.log('delivered:', JSON.stringify(own), JSON.stringify(v));
  assert.equal(own.change, 0, 'no "Cambia risposta" on a delivered answer');
  await page.screenshot({ path: join(SHOTS, 'office-it-approval-delivered-no-change.png') });
  // race: the page still offers "Cambia risposta" (stale view) and the POST is refused with 409 -> clear message
  const info3 = await page.evaluate((c) => { const d = VisualOffice.app.data; for (const a of d.agents) for (const t of a.tasks) for (const cf of t.confirms || []) if (cf.id === c) return { ag: a.id, tid: t.id, tk: t.title, q: cf.question }; return null; }, cid3);
  await page.evaluate(({ c, i }) => {
    const anchor = [...document.querySelectorAll('#p-body .qq')].find((q) => /Terza richiesta/.test(q.textContent));
    const e = (s) => String(s == null ? '' : s).replace(/"/g, '&quot;');
    anchor.insertAdjacentHTML('beforeend', `<details class="rchange" open><summary>Cambia risposta</summary><div class="rbox" data-cid="${e(c)}" data-ag="${e(i.ag)}" data-tid="${e(i.tid)}" data-tk="${e(i.tk)}" data-q="${e(i.q)}"><textarea rows="1"></textarea><div class="rr"><button type="button" data-rsend data-decision="reject" class="rej">Rifiuta</button></div></div></details>`);
  }, { c: cid3, i: info3 });
  const resp = page.waitForResponse((r) => r.url().includes('/api/answers') && r.request().method() === 'POST');
  await page.$eval(`#p-body .rbox[data-cid="${cid3}"] button[data-decision="reject"]`, (b) => b.click());
  assert.equal((await resp).status(), 409);
  const n = await until(async () => { const x = await view(); return x.notice.length ? x : null; }, 10000);
  console.log('after 409:', JSON.stringify(n || (await view())));
  assert.ok(n, '409 message shown');
  assert.match(n.notice.join(' '), /Non puoi cambiare la risposta/);
  await page.screenshot({ path: join(SHOTS, 'office-it-approval-409-message.png') });
});
