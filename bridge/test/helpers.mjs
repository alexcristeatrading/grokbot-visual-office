import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { readFileSync } from 'node:fs';

export const BRIDGE = join(dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = join(BRIDGE, '..');
export const AGENTS = ['director', 'developer', 'inspector', 'trader', 'creative', 'marketing', 'licensing', 'strategist', 'assistant'];
export const tokenOf = (a) => 'test-token-' + a + '-0123456789abcdef';

const schema = JSON.parse(readFileSync(join(ROOT, 'schema', 'office.schema.json'), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true }); addFormats(ajv);
export const validateOffice = ajv.compile(schema);

export async function freePort() {
  return new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}

/* mock agent webhook: records every POST; failCount[path] = n makes the next n calls answer 500 */
export async function mockWebhook() {
  const calls = [], failCount = {};
  const srv = createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
      let j = null; try { j = JSON.parse(body); } catch {}
      calls.push({ path: req.url, headers: req.headers, body: j, at: Date.now() });
      res.setHeader('Connection', 'close');
      if (failCount[req.url] > 0) { failCount[req.url]--; res.writeHead(500); res.end('fail'); return; }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}');
    });
  });
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  return { calls, failCount, port, url: (p) => `http://127.0.0.1:${port}${p}`, close: () => new Promise((r) => srv.close(r)) };
}

export async function startBridge({ vars = {} } = {}) {
  const persist = mkdtempSync(join(tmpdir(), 'mac-d1-'));
  const port = await freePort();
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persist], { cwd: BRIDGE, stdio: 'pipe' });
  const args = ['wrangler', 'dev', '--local', '--port', String(port), '--ip', '127.0.0.1', '--persist-to', persist, '--test-scheduled', '--show-interactive-dev-session=false'];
  const allVars = { RETRY_SCALE: '0.01', ...Object.fromEntries(AGENTS.map((a) => ['TOKEN_' + a.toUpperCase(), tokenOf(a)])), ...vars };
  for (const [k, v] of Object.entries(allVars)) args.push('--var', `${k}:${v}`);
  const child = spawn('npx', args, { cwd: BRIDGE, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLOUDFLARE_API_TOKEN: '', WRANGLER_SEND_METRICS: 'false' }, detached: true });
  let log = ''; child.stdout.on('data', (d) => (log += d)); child.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try { const r = await fetch(base + '/office.json'); if (r.status) break; } catch {}
    if (child.exitCode != null) throw new Error('wrangler dev exited:\n' + log);
  }
  return { base, persist, log: () => log, stop: () => { try { process.kill(-child.pid, 'SIGTERM'); } catch {} } };
}

export function d1(persist, sql) {
  try { return d1raw(persist, sql); } catch (e) { throw new Error(String(e.stdout || '') + String(e.stderr || '') + e.message); }
}
function d1raw(persist, sql) {
  return execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', persist, '--json', '--command', sql], { cwd: BRIDGE, stdio: 'pipe' }).toString();
}

export function cli(base, agent, args, token = tokenOf(agent)) {
  try {
    const out = execFileSync('node', [join(ROOT, 'cli', 'office.mjs'), ...args], {
      env: { ...process.env, BRIDGE_URL: base, OFFICE_TOKEN: token, OFFICE_CONFIG: '/nonexistent' }, stdio: 'pipe' }).toString();
    return { code: 0, out };
  } catch (e) { return { code: e.status, out: String(e.stdout || ''), err: String(e.stderr || '') }; }
}

/* Non-blocking: use this when the command makes the Worker call the in-process mock webhook (execFileSync would deadlock the event loop). */
export function cliAsync(base, agent, args, token = tokenOf(agent)) {
  return new Promise((resolve) => {
    const child = spawn('node', [join(ROOT, 'cli', 'office.mjs'), ...args], {
      env: { ...process.env, BRIDGE_URL: base, OFFICE_TOKEN: token, OFFICE_CONFIG: '/nonexistent' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, ms = 8000) {
  const end = Date.now() + ms; let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); }
  return v;
}
