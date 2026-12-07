// Headless Chrome against `wrangler dev`: Italian UI, live data, Approva from the panel reaches the agent webhook,
// sync-failure badge keeps the last good snapshot. Needs Chrome (CHROME_PATH, default /usr/bin/google-chrome).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { startBridge, mockWebhook, cli, cliAsync, until, BRIDGE } from './helpers.mjs';

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SHOTS = join(BRIDGE, 'test-artifacts'); mkdirSync(SHOTS, { recursive: true });
let B, W, browser, page, cid, failOffice = false;

before(async () => {
  W = await mockWebhook();
  B = await startBridge({ vars: { WEBHOOK_DEVELOPER: W.url('/hook/developer'), WEBHOOK_DIRECTOR: W.url('/hook/director') } });
  cli(B.base, 'developer', ['status', 'developer', 'working', '--task', 'tj-001', 'Analisi del codice del Journal', '--project', 'trading-journal']);
  cli(B.base, 'developer', ['progress', 'developer', 'tj-001', '0.4', '--note', '12/30 file']);
  cid = /confirmId: (\S+)/.exec(cli(B.base, 'developer', ['ask', 'developer', 'tj-001', 'Apro una PR con 3 fix?']).out)[1];
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900 });
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.hostname !== '127.0.0.1') return r.abort();               // never reach the internet
    if (failOffice && u.pathname === '/office.json') return r.abort('failed');
    r.continue();
  });
});
after(async () => { browser && await browser.close(); B && B.stop(); W && await W.close(); });

test.skip = test.skip; // keep lint quiet
test('dashboard loads in Italian with live bridge data', { skip: !existsSync(CHROME) && 'Chrome not found' }, async () => {
  await page.goto(B.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.__visualOfficeReady === true', { timeout: 20000 });
  const s = await page.evaluate(() => ({
    lang: document.documentElement.lang, title: document.getElementById('title').textContent, stamp: document.getElementById('stamp').textContent,
    btn: document.getElementById('b-lang').textContent, team: document.getElementById('b-team').textContent, n: VisualOffice.app.data.agents.length,
    src: VisualOffice.app.src.source, refresh: VisualOffice.app.cfg.refreshSec, counts: document.getElementById('counts').textContent,
  }));
  assert.equal(s.lang, 'it'); assert.equal(s.title, 'Ufficio del Socio Supremo Alex'); assert.equal(s.src, 'live'); assert.equal(s.n, 9);
  assert.equal(s.refresh, 15); assert.equal(s.btn, 'EN'); assert.match(s.team, /Squadra/); assert.match(s.stamp, /Dati in tempo reale/); assert.match(s.counts, /Serve te/);
  await page.screenshot({ path: join(SHOTS, 'office-it.png') });
});

test('Approva from the panel -> POST /api/answers -> agent webhook', { skip: !existsSync(CHROME) && 'Chrome not found' }, async () => {
  await page.evaluate(() => VisualOffice.ui.open({ type: 'agent', id: 'developer' }));
  await page.waitForSelector('#p-body .rbox button[data-decision="approve"]');
  const labels = await page.$$eval('#p-body .rbox button', (b) => b.map((x) => x.textContent.trim()));
  assert.deepEqual(labels, ['✕ Rifiuta', '✓ Approva']);
  await page.screenshot({ path: join(SHOTS, 'office-it-panel.png') });
  await page.type('#p-body .rbox textarea', 'va bene, niente merge');
  await page.click('#p-body .rbox button[data-decision="approve"]');
  const call = await until(() => W.calls.find((c) => c.body && c.body.confirmId === cid), 10000);
  assert.ok(call, 'webhook got the answer');
  assert.equal(call.body.text, 'Approva: va bene, niente merge'); assert.equal(call.body.decision, 'approve');
  // agent acks: the dashboard shows "Eseguita" after its next sync
  assert.equal(cli(B.base, 'developer', ['ack', 'developer', cid, 'handled']).code, 0);
  await page.evaluate(() => VisualOffice.app.refresh());
  const flag = await until(() => page.evaluate(() => { const e = document.querySelector('#p-body .rflag'); return e && e.textContent; }), 8000);
  assert.equal(flag, 'Eseguita');
});

test('sync failure shows the warning badge and keeps the last good snapshot', { skip: !existsSync(CHROME) && 'Chrome not found' }, async () => {
  failOffice = true;
  await page.evaluate(() => VisualOffice.app.refresh());
  const st = await page.evaluate(() => ({ cls: document.getElementById('stamp').className, txt: document.getElementById('stamp').textContent, n: VisualOffice.app.data.agents.length }));
  assert.match(st.cls, /err/); assert.match(st.txt, /Sincronizzazione non riuscita · ultimo dato valido/); assert.equal(st.n, 9);
  await page.screenshot({ path: join(SHOTS, 'office-it-syncfail.png') });
  failOffice = false;
  await page.evaluate(() => VisualOffice.app.refresh());
  const ok = await page.evaluate(() => document.getElementById('stamp').className);
  assert.doesNotMatch(ok, /err/);
});

test('agent panel Documenti tab is empty, then shows a real artifact; chat panel works', { skip: !existsSync(CHROME) && 'Chrome not found' }, async () => {
  await page.evaluate(() => { VisualOffice.ui.open({ type: 'agent', id: 'inspector' }); });
  await page.waitForFunction(() => [...document.querySelectorAll('#p-tabs button')].some((b) => b.dataset.tab === 'docs'));
  await page.evaluate(() => document.querySelector('#p-tabs button[data-tab="docs"]').click());
  const empty = await page.$eval('#p-body .emp', (e) => e.textContent);
  assert.equal(empty, 'nessun documento ancora');
  await page.screenshot({ path: join(SHOTS, 'office-it-docs-empty.png') });

  assert.equal(cli(B.base, 'inspector', ['artifact', 'inspector', 'Report QA', 'https://example.com/qa-report', '--kind', 'document']).code, 0);
  await page.evaluate(() => VisualOffice.app.refresh());
  await until(() => page.evaluate(() => VisualOffice.app.data.agents.find((a) => a.id === 'inspector').artifacts.length > 0));
  await page.evaluate(() => { VisualOffice.ui.open({ type: 'agent', id: 'inspector' }); VisualOffice.ui.state.tab = 'docs'; VisualOffice.ui.renderPanel(); });
  const doc = await page.$eval('#p-body .doc a.tn', (e) => ({ t: e.textContent, href: e.getAttribute('href') }));
  assert.equal(doc.t, 'Report QA'); assert.equal(doc.href, 'https://example.com/qa-report');
  await page.screenshot({ path: join(SHOTS, 'office-it-docs.png') });

  await page.click('#b-chat');
  await page.waitForSelector('#chat-panel.open');
  const chatEmpty = await page.$eval('#ch-body .emp', (e) => e.textContent);
  assert.equal(chatEmpty, 'Nessun messaggio ancora');
  const voice = await page.$eval('#ch-voice', (e) => e.textContent);
  assert.match(voice, /chiamate vocali non sono previste/i);
  await page.screenshot({ path: join(SHOTS, 'office-it-chat-empty.png') });

  assert.equal((await cliAsync(B.base, 'director', ['say', 'director', 'Messaggio di prova dalla dashboard', '--to', 'inspector'])).code, 0);
  await page.evaluate(() => VisualOffice.chat.load());
  const msg = await until(() => page.evaluate(() => { const e = document.querySelector('#ch-body .ch-tx'); return e && e.textContent; }));
  assert.equal(msg, 'Messaggio di prova dalla dashboard');
  await page.screenshot({ path: join(SHOTS, 'office-it-chat.png') });
});
