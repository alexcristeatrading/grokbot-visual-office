// Screenshots of the three Unified AI Office rooms (desktop + phone).
//   node test/preview-divisions.mjs            -> local wrangler dev + Friend Office seed (layout check)
//   node test/preview-divisions.mjs --production -> same, against production (token from ~/.config/my-ai-company/office.json; needs the temporary /api/office bypass)
//   node test/preview-divisions.mjs --staging  -> the page from this checkout, data from the REAL staging bridge
//      (/office.json -> staging /api/office; /api/* proxied with the staging director token read from
//       ~/.config/my-ai-company/office.staging.json; the token stays in this process and is never printed)
import puppeteer from 'puppeteer-core';
import { readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { startBridge, BRIDGE } from './helpers.mjs';
const production = process.argv.includes('--production');
const staging = process.argv.includes('--staging') || production;   // 'staging' = remote bridge mode (staging or production)
const OUT = '/workspace/projects/my-ai-company/preview-shots';
mkdirSync(OUT, { recursive: true });
const B = await startBridge();
if (!staging) execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', B.persist, '--file', join(BRIDGE, 'seeds', 'friend-office.sql')], { cwd: BRIDGE, stdio: 'pipe' });
let SURL = null, STOK = null;
if (staging) { const c = JSON.parse(readFileSync(join(homedir(), production ? '.config/my-ai-company/office.json' : '.config/my-ai-company/office.staging.json'), 'utf8')); SURL = c.bridgeUrl; STOK = c.tokens.director; }
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const prefix = (production ? 'unified-prod' : staging ? 'unified-staging' : 'unified-local') + (process.env.SHOT_TAG ? '-' + process.env.SHOT_TAG : '');
try {
  for (const [vp, w, h, mobile] of [['desktop-1280x800', 1280, 800, false], ['phone-390x844', 390, 844, true]]) {
    for (const room of ['my', 'friend', 'hq']) {
      const p = await browser.newPage();
      await p.setViewport({ width: w, height: h, deviceScaleFactor: mobile ? 3 : 1, isMobile: mobile, hasTouch: mobile });
      await p.setRequestInterception(true);
      p.on('request', async (r) => {
        const u = new URL(r.url());
        if (u.hostname !== '127.0.0.1') return r.abort();
        if (!staging || !(u.pathname === '/office.json' || u.pathname.startsWith('/api/'))) return r.continue();
        if (r.method() !== 'GET') return r.respond({ status: 403, contentType: 'application/json', body: '{"error":"read-only preview"}' });
        const path = u.pathname === '/office.json' ? '/api/office' : u.pathname;
        try {
          const res = await fetch(SURL + path + u.search, { headers: { authorization: 'Bearer ' + STOK } });
          r.respond({ status: res.status, contentType: res.headers.get('content-type') || 'application/json', body: await res.text() });
        } catch (e) { r.respond({ status: 502, body: String(e.message) }); }
      });
      await p.goto(B.base + '/?room=' + room, { waitUntil: 'domcontentloaded' });
      await p.waitForFunction('window.__visualOfficeReady === true', { timeout: 30000 });
      await new Promise((res) => setTimeout(res, room === 'hq' ? 3500 : 3000));
      const info = await p.evaluate(() => ({ room: VisualOffice.divisions.room, src: VisualOffice.app.src.source, agents: VisualOffice.app.data.agents.map((a) => a.id + (a.isBoss ? '*' : '') + ':' + (a.connection || a.status)).join(' '), hq: document.getElementById('hq').classList.contains('on'), canvas: (function () { var r = document.getElementById('stage').getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); })(), chars: Object.keys(VisualOffice.app.engine.chars).length, bosses: Object.values(VisualOffice.app.engine.chars).filter(function (c) { return c.home.boss; }).map(function (c) { return c.id + '@' + c.home.seat; }).join(' '), unplugged: Object.values(VisualOffice.app.engine.chars).filter(function (c) { return c.mode === 'unplugged'; }).length }));
      console.log(vp, room, JSON.stringify(info));
      await p.screenshot({ path: `${OUT}/${prefix}-${room}-${vp}.png` });
      if (room === 'hq' && !mobile) { await p.evaluate(() => { const el = document.getElementById('hq'); const h = [...el.querySelectorAll('h2')].find((x) => /Bus/.test(x.textContent)); el.scrollTop = h ? h.offsetTop - 60 : el.scrollHeight; }); await new Promise((res) => setTimeout(res, 500)); await p.screenshot({ path: `${OUT}/${prefix}-hq-riepilogo-${vp}.png` }); }
      if (room === 'hq' && mobile) { await p.click('#hq .hq-tog'); await new Promise((res) => setTimeout(res, 1200)); await p.screenshot({ path: `${OUT}/${prefix}-hq-riepilogo-${vp}.png` }); }
      await p.close();
    }
  }
} finally { await browser.close(); B.stop(); }
