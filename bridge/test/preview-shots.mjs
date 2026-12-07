import puppeteer from 'puppeteer-core';
import { startBridge } from './helpers.mjs';
const B = await startBridge();
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  for (const [name, w, h, mobile] of [['desktop-1280x800', 1280, 800, false], ['phone-390x844', 390, 844, true]]) {
    const p = await browser.newPage();
    await p.setViewport({ width: w, height: h, deviceScaleFactor: mobile ? 3 : 1, isMobile: mobile, hasTouch: mobile });
    await p.setRequestInterception(true);
    p.on('request', (r) => new URL(r.url()).hostname === '127.0.0.1' ? r.continue() : r.abort());
    await p.goto(B.base + '/', { waitUntil: 'domcontentloaded' });
    await p.waitForFunction('window.__visualOfficeReady === true', { timeout: 20000 });
    await new Promise((r) => setTimeout(r, 2500));
    const info = await p.evaluate(() => ({ n: VisualOffice.app.data.agents.length, src: VisualOffice.app.src.source, st: VisualOffice.app.data.agents.map((a) => a.id + ':' + a.status + ':' + a.tasks.length).join(' ') }));
    console.log(name, JSON.stringify(info));
    await p.screenshot({ path: `/workspace/projects/my-ai-company/preview-shots/${name}.png` });
  }
} finally { await browser.close(); B.stop(); }
