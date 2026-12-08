// Screenshots of the three rooms with the Office Goals / Performance panel (desktop + phone). Same modes as preview-divisions.mjs.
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
const OUT = process.env.SHOT_OUT || '/workspace/projects/my-ai-company/preview-shots';
mkdirSync(OUT, { recursive: true });
const B = await startBridge();
if (!staging) execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', B.persist, '--file', join(BRIDGE, 'seeds', 'friend-office.sql')], { cwd: BRIDGE, stdio: 'pipe' });
let SURL = null, STOK = null;
if (staging) { const c = JSON.parse(readFileSync(join(homedir(), production ? '.config/my-ai-company/office.json' : '.config/my-ai-company/office.staging.json'), 'utf8')); SURL = c.bridgeUrl; STOK = c.tokens.director; }
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const prefix = (production ? 'unified-prod' : staging ? 'unified-staging' : 'unified-local') + (process.env.SHOT_TAG ? '-' + process.env.SHOT_TAG : '');
try {
  // SHOT_VIEWS="name:WxH[:mobile],..." adds or replaces the viewport list (e.g. phone-360x740:360x740:mobile,landscape-740x360:740x360:mobile)
  const VIEWS = process.env.SHOT_VIEWS ? process.env.SHOT_VIEWS.split(',').map((v) => { const [n, wh, m] = v.split(':'); const [w, h] = wh.split('x').map(Number); return [n, w, h, m === 'mobile']; })
    : [['desktop-1280x800', 1280, 800, false], ['phone-390x844', 390, 844, true]];
  for (const [vp, w, h, mobile] of VIEWS) {
    for (const room of ['my', 'friend', 'hq']) {
      for (const panel of ['none', 'goals', 'perf']) {
        const p = await browser.newPage();
        await p.setViewport({ width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
        await p.setRequestInterception(true);
        const seen = [];
        p.on('request', async (r) => {
          const u = new URL(r.url());
          if (u.hostname !== '127.0.0.1') return r.abort();
          if (!staging || !(u.pathname === '/office.json' || u.pathname.startsWith('/api/'))) return r.continue();
          if (r.method() !== 'GET') return r.respond({ status: 403, contentType: 'application/json', body: '{"error":"read-only preview"}' });
          const path = u.pathname === '/office.json' ? '/api/office' : u.pathname;
          try {
            const res = await fetch(SURL + path + u.search, { headers: { authorization: 'Bearer ' + STOK } });
            seen.push(path + ' ' + res.status);
            r.respond({ status: res.status, contentType: res.headers.get('content-type') || 'application/json', body: await res.text() });
          } catch (e) { r.respond({ status: 502, body: String(e.message) }); }
        });
        await p.goto(B.base + '/?room=' + room + (panel === 'none' ? '' : '&panel=' + panel), { waitUntil: 'domcontentloaded' });
        await p.waitForFunction('window.__visualOfficeReady === true', { timeout: 30000 });
        await new Promise((res) => setTimeout(res, 3500));
        const info = await p.evaluate(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return Math.round(b.width) + 'x' + Math.round(b.height); }; const gp = document.getElementById('goals-panel'); return { room: VisualOffice.divisions.room, stage: r('#stage'), wrap: r('#wrap'), panelOpen: document.body.classList.contains('goals-open'), panel: gp && getComputedStyle(gp).display, chars: Object.keys(VisualOffice.app.engine.chars).length, tools: document.querySelectorAll('#rooms [data-tool]').length, panelText: gp ? gp.innerText.replace(/\s+/g, ' ').slice(0, 220) : '' }; });
        console.log(vp, room, panel, JSON.stringify(info), seen.filter((s) => /goals|performance/.test(s)).join(','));
        await p.screenshot({ path: `${OUT}/${prefix}-${room}-${panel}-${vp}.png` });
        await p.close();
      }
    }
  }
} finally { await browser.close(); B.stop(); }
