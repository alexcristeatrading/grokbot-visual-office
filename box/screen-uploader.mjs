#!/usr/bin/env node
/* Screen uploader for the Visual Office (zero dependencies, Node >= 18, needs ffmpeg + xwininfo on the box).
 * Every ~10 s it asks the bridge which agents are `working`, and for those that have a desktop display ASSIGNED
 * (never guessed: see ~/.config/my-ai-company/screen-map.json, written by `office screen claim <agente>` from the agent's own shell,
 * where $DISPLAY is the display of that very session) it grabs one JPEG (1280 px wide, quality ~60) with ffmpeg x11grab and POSTs it.
 * Unchanged frames (same hash) are not re-sent: only a tiny "unchanged" touch every 30 s. Only the latest frame lives on the bridge.
 *
 *   node box/screen-uploader.mjs --env production|staging [--map <file>] [--interval 10] [--once] [--dry-run]
 *
 * Config (chmod 600, outside git): ~/.config/my-ai-company/screen-uploader.json
 *   { "production": { "bridgeUrl": "https://...", "token": "<SCREEN_UPLOAD_TOKEN>" }, "staging": { ... } }
 * Map file: { "<agentId>": { "display": ":2", "source": "agent-claim", "claimedAt": "<ISO>" } }
 *   source: agent-claim (expires after 6 h unless re-claimed) | test | manual.  A display claimed by two agents is ambiguous and skipped.
 * Logs are JSON lines without secrets or frame content. */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes('--' + n);
const ENV = opt('env', 'production');
const CFG_DIR = join(homedir(), '.config', 'my-ai-company');
const MAP_FILE = opt('map', join(CFG_DIR, ENV === 'production' ? 'screen-map.json' : `screen-map.${ENV}.json`));
const INTERVAL = Math.max(5, +opt('interval', 10)) * 1000;
const WIDTH = 1280, QV = 8, TOUCH_MS = 30e3, CLAIM_TTL_MS = 6 * 3600e3, MAP_RESEND_MS = 5 * 60e3;
const DRY = flag('dry-run');

const log = (o) => process.stdout.write(JSON.stringify({ t: new Date().toISOString(), env: ENV, ...o }) + '\n');

function loadCfg() {
  const path = process.env.SCREEN_UPLOADER_CONFIG || join(CFG_DIR, 'screen-uploader.json');
  const st = statSync(path);
  if ((st.mode & 0o077) !== 0) throw new Error(`${path} deve essere chmod 600`);
  const c = JSON.parse(readFileSync(path, 'utf8'))[ENV];
  if (!c || !c.bridgeUrl || !c.token) throw new Error(`config mancante per ${ENV} in ${path}`);
  return { url: c.bridgeUrl.replace(/\/+$/, ''), token: c.token };
}
const cfg = loadCfg();
const H = { authorization: 'Bearer ' + cfg.token, 'user-agent': 'my-ai-company-screen-uploader/0.1' };

async function api(method, path, body, headers = {}) {
  const res = await fetch(cfg.url + path, { method, headers: { ...H, ...headers }, body, signal: AbortSignal.timeout(20000) });
  const text = await res.text(); let j; try { j = JSON.parse(text); } catch { j = { error: text.slice(0, 120) }; }
  return { status: res.status, ok: res.ok, j };
}

/* ---- display mapping with evidence ---- */
function readMap() {
  let raw = {};
  try { raw = JSON.parse(readFileSync(MAP_FILE, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') log({ ev: 'map-unreadable', error: e.message }); }
  const now = Date.now(), valid = {}, problems = [];
  for (const [agent, v] of Object.entries(raw)) {
    if (!v || !/^:\d{1,3}$/.test(String(v.display))) { problems.push([agent, 'display non valido']); continue; }
    if (!['agent-claim', 'test', 'manual'].includes(v.source)) { problems.push([agent, 'source non valido']); continue; }
    if (v.source === 'agent-claim' && (!v.claimedAt || now - Date.parse(v.claimedAt) > CLAIM_TTL_MS)) { problems.push([agent, 'claim scaduto (rinnova con: office screen claim ' + agent + ')']); continue; }
    if (!existsSync('/tmp/.X11-unix/X' + v.display.slice(1))) { problems.push([agent, 'display ' + v.display + ' non esiste']); continue; }
    valid[agent] = v;
  }
  const byDisplay = {};
  for (const [a, v] of Object.entries(valid)) (byDisplay[v.display] = byDisplay[v.display] || []).push(a);
  for (const [d, agents] of Object.entries(byDisplay)) if (agents.length > 1) { for (const a of agents) { delete valid[a]; problems.push([a, `display ${d} rivendicato da più agenti (${agents.join(', ')}): ambiguo, saltato`]); } }
  return { valid, problems };
}

/* ---- capture ---- */
const run = (cmd, args, o = {}) => new Promise((res, rej) => execFile(cmd, args, { timeout: 8000, encoding: o.buf ? 'buffer' : 'utf8', maxBuffer: 8 * 1024 * 1024 }, (e, so, se) => e ? rej(new Error(String(se || e.message).slice(0, 200))) : res(so)));
async function capture(display) {
  const root = await run('xwininfo', ['-display', display, '-root']);
  const w = +/Width: (\d+)/.exec(root)[1], h = +/Height: (\d+)/.exec(root)[1];
  const jpeg = await run('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'x11grab', '-draw_mouse', '0', '-video_size', `${w}x${h}`, '-i', display, '-frames:v', '1',
    '-vf', `scale=${WIDTH}:-2`, '-q:v', String(QV), '-f', 'mjpeg', 'pipe:1'], { buf: true });
  const outH = Math.round(h * WIDTH / w / 2) * 2;
  return { jpeg, w: WIDTH, h: outH };
}

const state = { last: {}, uploaded: new Set(), mapSentAt: 0, mapSig: '' };

async function cycle() {
  const t = await api('GET', '/api/ingest/targets');
  if (!t.ok) { log({ ev: 'targets-failed', status: t.status, error: t.j.error }); return; }
  const status = Object.fromEntries(t.j.agents.map((a) => [a.id, a.status]));
  const { valid, problems } = readMap();
  const sig = JSON.stringify(valid);
  if (!DRY && (sig !== state.mapSig || Date.now() - state.mapSentAt > MAP_RESEND_MS)) {
    const r = await api('POST', '/api/ingest/screen-map', JSON.stringify({ map: Object.fromEntries(Object.entries(valid).map(([a, v]) => [a, { display: v.display, source: v.source, claimedAt: v.claimedAt || null }])) }), { 'content-type': 'application/json' });
    if (r.ok) { state.mapSig = sig; state.mapSentAt = Date.now(); log({ ev: 'map-sent', mapped: Object.keys(valid), problems }); } else log({ ev: 'map-failed', status: r.status, error: r.j.error });
  }
  // agents that stopped working (or lost their mapping): drop their frame once
  for (const a of [...state.uploaded]) {
    if (status[a] !== 'working' || !valid[a]) {
      if (!DRY) { const r = await api('DELETE', '/api/ingest/screen?agent=' + encodeURIComponent(a)); log({ ev: 'frame-dropped', agent: a, status: r.status }); }
      state.uploaded.delete(a); delete state.last[a];
    }
  }
  for (const [agent, v] of Object.entries(valid)) {
    if (status[agent] !== 'working') continue;
    try {
      const { jpeg, w, h } = await capture(v.display);
      const hash = createHash('sha256').update(jpeg).digest('hex').slice(0, 32);
      const prev = state.last[agent], now = Date.now();
      const q = new URLSearchParams({ agent, hash });
      if (prev && prev.hash === hash) {
        if (now - prev.sentAt < TOUCH_MS) { log({ ev: 'skip-unchanged', agent }); continue; }
        q.set('unchanged', '1');
        if (DRY) { log({ ev: 'dry-touch', agent }); continue; }
        const r = await api('POST', '/api/ingest/screen?' + q);
        if (r.ok) { prev.sentAt = now; log({ ev: 'touch', agent }); } else { delete state.last[agent]; log({ ev: 'touch-failed', agent, status: r.status, error: r.j.error }); }
        continue;
      }
      Object.entries({ w, h, display: v.display, source: v.source, at: new Date().toISOString() }).forEach(([k, x]) => q.set(k, x));
      if (DRY) { log({ ev: 'dry-frame', agent, display: v.display, bytes: jpeg.length, w, h }); continue; }
      const r = await api('POST', '/api/ingest/screen?' + q, jpeg, { 'content-type': 'image/jpeg' });
      if (r.ok) { state.last[agent] = { hash, sentAt: now }; state.uploaded.add(agent); log({ ev: 'frame-sent', agent, display: v.display, bytes: jpeg.length }); }
      else log({ ev: 'frame-rejected', agent, status: r.status, error: r.j.error });
    } catch (e) { log({ ev: 'capture-failed', agent, display: v.display, error: e.message }); }
  }
}

let stop = false;
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { stop = true; log({ ev: 'stopping', signal: s }); setTimeout(() => process.exit(0), 200); });
log({ ev: 'start', bridge: new URL(cfg.url).host, interval: INTERVAL / 1000, map: MAP_FILE, width: WIDTH });
while (!stop) {
  const t0 = Date.now();
  try { await cycle(); } catch (e) { log({ ev: 'cycle-error', error: String(e.message || e).slice(0, 200) }); }
  if (flag('once')) break;
  await new Promise((r) => setTimeout(r, Math.max(1000, INTERVAL - (Date.now() - t0))));
}
