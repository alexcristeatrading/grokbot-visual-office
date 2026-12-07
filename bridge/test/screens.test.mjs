// Live screen preview: ingest endpoint auth/validation, one latest frame per agent, Access-only viewing, activity feed,
// CLI `screen claim`, the real uploader (ffmpeg x11grab of this machine's display) and the "Schermo live" tab in headless Chrome.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { startBridge, cli, cliAsync, until, tokenOf, BRIDGE, ROOT, sleep } from './helpers.mjs';

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SHOTS = join(BRIDGE, 'test-artifacts'); mkdirSync(SHOTS, { recursive: true });
const UP = 'test-uploader-token-0123456789abcdef';
const tmp = mkdtempSync(join(tmpdir(), 'mac-screen-'));
let B, B2, browser;
const up = (path, o = {}, token = UP) => fetch(B.base + path, { ...o, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(o.headers || {}) } });
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
function jpeg(color = 'blue') {
  const f = join(tmp, color + '.jpg');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=1,format=yuv420p`, '-vf', `hue=h=${color === 'blue' ? 0 : 90}`, '-frames:v', '1', '-q:v', '8', f]);
  return readFileSync(f);
}

before(async () => {
  B = await startBridge({ vars: { SCREEN_UPLOAD_TOKEN: UP } });
  cli(B.base, 'developer', ['status', 'developer', 'working', '--task', 'tj-001', 'Analisi del codice del Journal', '--project', 'trading-journal']);
  cli(B.base, 'developer', ['progress', 'developer', 'tj-001', '0.4', '--note', '12/30 file analizzati']);
});
after(async () => { browser && await browser.close(); B && B.stop(); B2 && B2.stop(); });

test('ingest: refuses missing/wrong token, non-JPEG, idle agents; unconfigured token fails closed', async () => {
  const q = '/api/ingest/screen?agent=developer&hash=' + 'a'.repeat(32);
  assert.equal((await up(q, { method: 'POST', body: Buffer.alloc(2000) }, null)).status, 401);
  assert.equal((await up(q, { method: 'POST', body: Buffer.alloc(2000) }, 'wrong')).status, 401);
  assert.equal((await up(q, { method: 'POST', body: Buffer.alloc(2000, 7) })).status, 415);
  assert.equal((await up('/api/ingest/screen?agent=inspector&hash=' + 'a'.repeat(32), { method: 'POST', body: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(2000)]) })).status, 409, 'idle agent: frame refused');
  assert.equal((await up('/api/ingest/screen?agent=nobody&hash=' + 'a'.repeat(32), { method: 'POST', body: Buffer.alloc(10) })).status, 404);
  assert.equal((await up('/api/ingest/targets', {}, tokenOf('developer'))).status, 401, 'an agent token is not an uploader token');
  const r = await fetch(B.base + '/api/ingest/targets', { headers: { authorization: 'Bearer undefined' } }); assert.equal(r.status, 401);
});

test('ingest: stores only the latest frame, touch, drop, rate limit', { skip: !hasFfmpeg && 'ffmpeg missing' }, async () => {
  const a = jpeg('blue'), b = jpeg('green');
  const q = (h, extra = '') => `/api/ingest/screen?agent=developer&hash=${h}&w=1280&h=720&display=:2&source=test${extra}`;
  let r = await up(q('1'.repeat(32)), { method: 'POST', body: a, headers: { 'content-type': 'image/jpeg' } }); assert.equal(r.status, 200, await r.text());
  const img = await fetch(B.base + '/api/screens/developer.jpg'); assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.match(img.headers.get('cache-control'), /no-store/); assert.ok(Buffer.from(await img.arrayBuffer()).equals(a), 'frame bytes round-trip');
  r = await up(q('2'.repeat(32)), { method: 'POST', body: b }); assert.equal(r.status, 429, 'too frequent');
  r = await up(q('9'.repeat(32), '&unchanged=1'), { method: 'POST' }); assert.equal(r.status, 409, 'touch with a different hash is refused');
  r = await up(q('1'.repeat(32), '&unchanged=1'), { method: 'POST' }); assert.equal(r.status, 200); assert.equal((await r.json()).unchanged, true);
  let l = await (await fetch(B.base + '/api/screens')).json();
  assert.equal(l.frames.length, 1); const f = l.frames[0];
  assert.deepEqual(Object.keys(f).sort(), ['agentId', 'bytes', 'capturedAt', 'display', 'hash', 'height', 'receivedAt', 'source', 'width'], 'metadata has no secrets/extras');
  assert.equal(f.agentId, 'developer'); assert.equal(f.display, ':2'); assert.equal(f.source, 'test'); assert.equal(f.bytes, a.length);
  await sleep(4200);
  r = await up(q('2'.repeat(32)), { method: 'POST', body: b }); assert.equal(r.status, 200);
  assert.ok(Buffer.from(await (await fetch(B.base + '/api/screens/developer.jpg')).arrayBuffer()).equals(b), 'latest frame replaces the old one');
  assert.equal((await (await fetch(B.base + '/api/screens')).json()).frames.length, 1, 'no history');
  r = await up('/api/ingest/screen?agent=developer', { method: 'DELETE' }); assert.equal(r.status, 200);
  assert.equal((await fetch(B.base + '/api/screens/developer.jpg')).status, 404);
  r = await up('/api/ingest/screen?agent=developer', { method: 'DELETE' }, null); assert.equal(r.status, 401);
});

test('ingest: targets, display map with evidence, validation', async () => {
  const t = await (await up('/api/ingest/targets')).json();
  assert.equal(t.agents.find((x) => x.id === 'developer').status, 'working'); assert.equal(t.agents.find((x) => x.id === 'inspector').status, 'idle');
  const post = (map) => up('/api/ingest/screen-map', { method: 'POST', body: JSON.stringify({ map }), headers: { 'content-type': 'application/json' } });
  assert.equal((await post({ developer: { display: ':2', source: 'agent-claim', claimedAt: new Date().toISOString() } })).status, 200);
  assert.equal((await post({ developer: { display: 'rm -rf', source: 'agent-claim' } })).status, 400);
  assert.equal((await post({ developer: { display: ':2', source: 'guess' } })).status, 400);
  assert.equal((await post({ nobody: { display: ':2', source: 'manual' } })).status, 400);
  const l = await (await fetch(B.base + '/api/screens')).json();
  assert.deepEqual(l.map.map((m) => [m.agentId, m.display, m.source]), [['developer', ':2', 'agent-claim']]); assert.ok(l.uploaderSeenAt);
});

test('activity feed shows the agent’s real events', async () => {
  const j = await (await fetch(B.base + '/api/activity?agent=developer')).json();
  assert.equal(j.items[0].type, 'progress'); assert.equal(j.items[0].progress, 0.4); assert.equal(j.items[0].note, '12/30 file analizzati'); assert.equal(j.items[0].taskTitle, 'Analisi del codice del Journal');
  assert.equal(j.items[1].type, 'status'); assert.equal(j.items[1].status, 'working');
  assert.equal(JSON.stringify(j).includes(tokenOf('developer')), false);
  assert.equal((await fetch(B.base + '/api/activity?agent=nobody')).status, 404);
});

test('viewing needs Cloudflare Access (no JWT -> 403), ingest does not need it', async () => {
  B2 = await startBridge({ vars: { SCREEN_UPLOAD_TOKEN: UP, ACCESS_TEAM_DOMAIN: 'https://example.cloudflareaccess.com', ACCESS_AUD: 'a'.repeat(64) } });
  for (const p of ['/api/screens', '/api/screens/developer.jpg', '/api/activity?agent=developer']) assert.equal((await fetch(B2.base + p)).status, 403, p);
  assert.equal((await fetch(B2.base + '/api/ingest/targets', { headers: { authorization: 'Bearer ' + UP } })).status, 200);
  assert.equal((await fetch(B2.base + '/api/ingest/targets')).status, 401);
});

test('office screen claim writes a chmod-600 map from $DISPLAY and refuses missing/invalid displays', () => {
  const file = join(tmp, 'map.json'), env = { ...process.env, OFFICE_SCREEN_MAP: file };
  const run = (args, e = env) => spawnSync('node', [join(ROOT, 'cli', 'office.mjs'), 'screen', ...args], { env: e, encoding: 'utf8' });
  const d = process.env.DISPLAY || ':2';
  let r = run(['claim', 'developer'], { ...env, DISPLAY: d }); if (existsSync('/tmp/.X11-unix/X' + d.slice(1))) {
    assert.equal(r.status, 0, r.stderr); const m = JSON.parse(readFileSync(file, 'utf8')); assert.equal(m.developer.display, d); assert.equal(m.developer.source, 'agent-claim'); assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(run(['release', 'developer']).status, 0); assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {});
  }
  const e2 = { ...env }; delete e2.DISPLAY; r = run(['claim', 'developer'], e2); assert.equal(r.status, 1); assert.match(r.stderr, /nessun \$DISPLAY/);
  r = run(['claim', 'developer', '--display', ':99'], e2); assert.equal(r.status, 1); assert.match(r.stderr, /non esiste/);
});

test('the real uploader captures this machine’s display and the frame reaches the bridge (only for a working, mapped agent)', { skip: (!hasFfmpeg || !process.env.DISPLAY || !existsSync('/tmp/.X11-unix/X' + String(process.env.DISPLAY).slice(1))) && 'needs ffmpeg + an X display' }, async () => {
  const cfg = join(tmp, 'up.json'); writeFileSync(cfg, JSON.stringify({ test: { bridgeUrl: B.base, token: UP } }), { mode: 0o600 });
  const map = join(tmp, 'upmap.json');
  const runUp = () => spawnSync('node', [join(ROOT, 'box', 'screen-uploader.mjs'), '--env', 'test', '--map', map, '--once'], { env: { ...process.env, SCREEN_UPLOADER_CONFIG: cfg }, encoding: 'utf8' });
  // 1) no map -> nothing captured
  writeFileSync(map, '{}'); let r = runUp(); assert.equal(r.status, 0, r.stderr); assert.equal((await (await fetch(B.base + '/api/screens')).json()).frames.length, 0);
  // 2) mapped but the agent is idle (inspector) -> nothing
  writeFileSync(map, JSON.stringify({ inspector: { display: process.env.DISPLAY, source: 'test' } })); r = runUp(); assert.equal((await (await fetch(B.base + '/api/screens')).json()).frames.length, 0);
  // 3) mapped + working (developer) -> real JPEG
  writeFileSync(map, JSON.stringify({ developer: { display: process.env.DISPLAY, source: 'test' } })); r = runUp(); assert.match(r.stdout, /frame-sent/, r.stdout + r.stderr);
  const l = await (await fetch(B.base + '/api/screens')).json(); assert.equal(l.frames.length, 1); assert.equal(l.frames[0].width, 1280); assert.ok(l.frames[0].bytes > 3000 && l.frames[0].bytes < 600000);
  const buf = Buffer.from(await (await fetch(B.base + '/api/screens/developer.jpg')).arrayBuffer()); assert.equal(buf[0], 0xff); assert.equal(buf[1], 0xd8);
  // 4) two agents claiming one display -> ambiguous, skipped
  writeFileSync(map, JSON.stringify({ developer: { display: process.env.DISPLAY, source: 'test' }, trader: { display: process.env.DISPLAY, source: 'test' } })); r = runUp();
  assert.match(r.stdout, /map-sent/); assert.deepEqual((await (await fetch(B.base + '/api/screens')).json()).map, []);
  // 5) an expired agent-claim is ignored
  writeFileSync(map, JSON.stringify({ developer: { display: process.env.DISPLAY, source: 'agent-claim', claimedAt: new Date(Date.now() - 7 * 3600e3).toISOString() } })); r = runUp(); assert.match(r.stdout, /map-sent/);
  assert.deepEqual((await (await fetch(B.base + '/api/screens')).json()).map, []);
});

test('panel "Schermo live": idle text, working-without-frame text, frame + "aggiornato N s fa", activity feed', { skip: !existsSync(CHROME) && 'Chrome not found' }, async () => {
  await up('/api/ingest/screen?agent=developer', { method: 'DELETE' });
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900 });
  await page.setRequestInterception(true); page.on('request', (r) => new URL(r.url()).hostname === '127.0.0.1' ? r.continue() : r.abort());
  await page.goto(B.base + '/', { waitUntil: 'domcontentloaded' }); await page.waitForFunction('window.__visualOfficeReady === true', { timeout: 20000 });
  const open = async (id) => { await page.evaluate((x) => { VisualOffice.ui.open({ type: 'agent', id: x }); VisualOffice.ui.state.tab = 'live'; VisualOffice.ui.renderPanel(); }, id); await sleep(700); };
  const text = () => page.evaluate(() => document.getElementById('p-body').innerText);
  await open('inspector'); let t = await text();
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('#p-tabs button')].some((b) => b.textContent.startsWith('Schermo live'))));
  await page.evaluate(() => { VisualOffice.ui.open({ type: 'team' }); }); await sleep(300);
  assert.ok(await page.evaluate(() => ![...document.querySelectorAll('#p-tabs button')].some((b) => b.textContent.startsWith('Schermo live'))), 'team panel has no live tab');
  await open('inspector'); assert.match(t, /agente inattivo/); await page.screenshot({ path: join(SHOTS, 'office-it-live-idle.png') });
  await open('developer'); t = await text(); assert.ok(t.includes("nessuna anteprima: l'agente non sta usando il suo desktop"), t);
  assert.match(t, /Attività/); assert.match(t, /Avanzamento 40%/); assert.match(t, /12\/30 file analizzati/);
  await page.screenshot({ path: join(SHOTS, 'office-it-live-noframe.png') });
  if (hasFfmpeg) {
    const a = jpeg('blue'); const r = await up('/api/ingest/screen?agent=developer&hash=' + 'c'.repeat(32) + '&w=1280&h=720&display=:2&source=test', { method: 'POST', body: a }); assert.equal(r.status, 200, await r.text());
    await until(async () => (await page.evaluate(() => !!document.querySelector('.scr-frame img[src]'))), 14000);
    t = await text(); assert.match(t, /aggiornato \d+ s fa/); assert.match(t, /Display :2 · 1280×720 · prova/);
    const nat = await page.evaluate(() => { const i = document.querySelector('.scr-frame img'); return [i.naturalWidth, i.naturalHeight]; }); assert.deepEqual(nat, [1280, 720]);
    await sleep(2200); const t2 = await text(); assert.notEqual(t2.match(/aggiornato \d+ s fa/)[0], t.match(/aggiornato \d+ s fa/)[0], 'counter ticks');
    await page.screenshot({ path: join(SHOTS, 'office-it-live-frame.png') });
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(500); await open('developer'); await sleep(1500);
    await page.screenshot({ path: join(SHOTS, 'office-it-live-frame-phone.png') });
  }
});
