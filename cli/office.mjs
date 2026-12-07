#!/usr/bin/env node
/* office — zero-dependency CLI for My AI Company agents (Node >= 18). Reports state to the Visual Office bridge.
 *
 *   office status   <agent> <working|idle|stuck|waiting_approval|offline|done> [--task <id> "<titolo>"] [--project <id>] [--note "..."] [--progress 0..1]
 *   office progress <agent> <taskId> <0..1> [--note "..."]
 *   office ask      <agent> <taskId> "<domanda> [Approva / Rifiuta]" [--id <confirmId>]
 *   office done     <agent> <taskId> [--note "..."]
 *   office stuck    <agent> [<taskId>] "<motivo>"
 *   office idle     <agent>
 *   office ack      <agent> <confirmId> <seen|handled> [--note "..."]
 *   office health   [<agent>]
 *   office artifact <agent> "<titolo>" <url> [--kind link|document|file|image]
 *   office say      <agent> "testo" [--to alex|sviluppo|business|<agente>]
 *   office inbox    <agent> [--since <iso>]          (messaggi per te e risposte alle tue richieste)
 *   office kb add   <agent> <kind> "<titolo>" "<testo>" [--project <id>] [--id <kbId>] [--tags "..."]
 *   office kb search <agent> "<parole>" [--division my-office|friend-office]
 *   office usage    <agent> <quantità> [--unit crediti] [--project <id>] [--note "..."]   (solo visibilità dei consumi)
 *   office screen   claim|release|show <agent>     (live desktop preview: claim = "my current desktop ($DISPLAY) is this agent's"; run it from the agent's OWN shell)
 *   Common: --subtasks '[{"title":"...","status":"done"}]'  --dry-run  --json
 *
 * Config (env wins over file): BRIDGE_URL, OFFICE_TOKEN (token of this agent) or OFFICE_TOKEN_<AGENT>,
 * OFFICE_CONFIG (default ~/.config/my-ai-company/office.json, chmod 600, outside git):
 *   { "bridgeUrl": "https://...", "tokens": { "developer": "..." } }
 * Events are retried (same eventId, the bridge deduplicates) on network errors and 5xx. Exit codes: 0 ok, 1 error, 2 usage. */
import { readFileSync, statSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

const USAGE = readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(2, 26).map((l) => l.replace(/^ \*\s?/, '')).join('\n');
const die = (msg, code = 1) => { process.stderr.write('office: ' + msg + '\n'); process.exit(code); };

function parse(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run' || a === '--json' || a === '-h' || a === '--help') { opt[a.replace(/^-+/, '')] = true; continue; }
    if (a === '--task') { opt.task = argv[++i]; if (argv[i + 1] != null && !argv[i + 1].startsWith('--')) opt.taskTitle = argv[++i]; continue; }
    if (a.startsWith('--')) { const k = a.slice(2); if (argv[i + 1] == null) die(`manca il valore per ${a}`, 2); opt[k] = argv[++i]; continue; }
    pos.push(a);
  }
  return { pos, opt };
}

function loadConfig(agent) {
  const path = process.env.OFFICE_CONFIG || join(homedir(), '.config', 'my-ai-company', 'office.json');
  let file = {};
  try {
    const st = statSync(path);
    if ((st.mode & 0o077) !== 0) process.stderr.write(`office: attenzione, ${path} è leggibile da altri utenti (usa chmod 600)\n`);
    file = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) { if (e.code !== 'ENOENT') die(`config non leggibile (${path}): ${e.message}`); }
  const up = String(agent || '').toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const bridgeUrl = (process.env.BRIDGE_URL || file.bridgeUrl || '').replace(/\/+$/, '');
  const token = process.env['OFFICE_TOKEN_' + up] || process.env.OFFICE_TOKEN || (file.tokens || {})[agent];
  return { bridgeUrl, token, path };
}

async function call(cfg, method, path, body, { dry, retries = 3 } = {}) {
  if (dry) { process.stdout.write(JSON.stringify({ method, url: (cfg.bridgeUrl || '<BRIDGE_URL>') + path, body }, null, 2) + '\n'); return { ok: true, dryRun: true }; }
  if (!cfg.bridgeUrl) die('BRIDGE_URL mancante (env o ' + cfg.path + ')');
  if (!cfg.token) die('token dell\'agente mancante (OFFICE_TOKEN o tokens.<agente> in ' + cfg.path + ')');
  let last;
  for (let i = 0; i <= retries; i++) {
    if (i) await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    try {
      const res = await fetch(cfg.bridgeUrl + path, {
        method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.token, 'user-agent': 'my-ai-company-office-cli/0.1' },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
      });
      const text = await res.text(); let j; try { j = JSON.parse(text); } catch { j = { ok: false, error: text.slice(0, 200) }; }
      if (res.status >= 500 || res.status === 429) { last = `HTTP ${res.status}: ${j.error || ''}`; continue; }
      if (!res.ok) die(`HTTP ${res.status}: ${j.error || text.slice(0, 200)}`);
      return j;
    } catch (e) { last = e.message; }
  }
  die('bridge non raggiungibile dopo vari tentativi: ' + last);
}

function num(v, name) { const n = Number(v); if (v == null || Number.isNaN(n) || n < 0 || n > 1) die(`${name} deve essere un numero tra 0 e 1`, 2); return n; }

export function buildEvent(cmd, pos, opt) {
  const [agent] = pos, at = new Date().toISOString(), ev = { eventId: randomUUID(), agentId: agent, at };
  const subtasks = opt.subtasks ? (() => { try { return JSON.parse(opt.subtasks); } catch { die('--subtasks deve essere JSON', 2); } })() : undefined;
  const withTask = (t) => { if (subtasks) t.subtasks = subtasks; if (opt.note != null && t.note === undefined) t.note = opt.note; return t; };
  switch (cmd) {
    case 'status': {
      const st = pos[1]; if (!st) die('uso: office status <agente> <stato> [--task <id> "titolo"]', 2);
      Object.assign(ev, { type: 'status', status: st });
      if (opt.project) ev.project = opt.project;
      if (opt.task) {
        const t = { id: opt.task }; if (opt.taskTitle) t.title = opt.taskTitle; if (opt.project) t.project = opt.project;
        if (opt['task-status']) t.status = opt['task-status']; else if (st === 'working') t.status = 'running';
        if (opt.progress != null) t.progress = num(opt.progress, '--progress');
        ev.task = withTask(t);
      } else if (opt.note != null) ev.note = opt.note;
      return ev;
    }
    case 'progress': {
      const [, taskId, p] = pos; if (!taskId || p == null) die('uso: office progress <agente> <taskId> <0..1> [--note "..."]', 2);
      return Object.assign(ev, { type: 'progress', task: withTask({ id: taskId, progress: num(p, 'progress') }) });
    }
    case 'ask': {
      const [, taskId, q] = pos; if (!taskId || !q) die('uso: office ask <agente> <taskId> "domanda [Approva / Rifiuta]"', 2);
      const question = /\[[^\]]*\]\s*$/.test(q) ? q : q + ' [Approva / Rifiuta]';
      const cid = opt.id || `${taskId}-c${randomUUID().slice(0, 8)}`;
      return Object.assign(ev, { type: 'confirm', task: { id: taskId }, confirm: { id: cid, question } });
    }
    case 'done': {
      const [, taskId] = pos; if (!taskId) die('uso: office done <agente> <taskId> [--note "..."]', 2);
      return Object.assign(ev, { type: 'done', task: withTask({ id: taskId }) });
    }
    case 'stuck': {
      let taskId = pos[1], why = pos[2]; if (pos.length === 2) { why = pos[1]; taskId = null; }
      if (!why) die('uso: office stuck <agente> [<taskId>] "motivo"', 2);
      Object.assign(ev, { type: 'error', status: 'stuck', note: why });
      if (taskId) ev.task = withTask({ id: taskId, note: why }); else ev.currentTask = why;
      return ev;
    }
    case 'idle': return Object.assign(ev, { type: 'status', status: 'idle', currentTask: null });
    case 'artifact': {
      const [, title, url] = pos; if (!title || !url) die('uso: office artifact <agente> "titolo" <url> [--kind link]', 2);
      return Object.assign(ev, { type: 'artifact', title, url, kind: opt.kind || 'link' });
    }
    default: return null;
  }
}

/* live screen: the display of the shell that runs `office screen claim <agent>` is recorded as that agent's desktop (evidence: $DISPLAY of its own session).
   The uploader (box/screen-uploader.mjs) reads this file; claims expire after 6 h, so agents re-claim at the start of each job. */
function screenCmd(sub, agent, opt) {
  const file = process.env.OFFICE_SCREEN_MAP || join(homedir(), '.config', 'my-ai-company', 'screen-map.json');
  let map = {}; try { map = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') die('screen-map.json non leggibile: ' + e.message); }
  if (sub === 'show') { process.stdout.write(JSON.stringify(agent ? { [agent]: map[agent] || null } : map, null, 2) + '\n'); return; }
  if (!agent) die('uso: office screen claim|release|show <agente>', 2);
  if (sub === 'claim') {
    const display = opt.display || process.env.DISPLAY || '';
    if (!/^:\d{1,3}$/.test(display)) die('nessun $DISPLAY locale (es. :2): questa shell non ha un desktop', 1);
    if (!existsSync('/tmp/.X11-unix/X' + display.slice(1))) die(`il display ${display} non esiste su questa macchina`, 1);
    map[agent] = { display, source: 'agent-claim', claimedAt: new Date().toISOString() };
  } else if (sub === 'release') delete map[agent];
  else die('uso: office screen claim|release|show <agente>', 2);
  if (opt['dry-run']) { process.stdout.write(JSON.stringify(map, null, 2) + '\n'); return; }
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid; writeFileSync(tmp, JSON.stringify(map, null, 2) + '\n', { mode: 0o600 }); renameSync(tmp, file);
  process.stdout.write(sub === 'claim' ? `ok: ${agent} -> display ${map[agent].display} (valido 6 ore; l'anteprima parte quando l'agente è "working")\n` : 'ok\n');
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, opt } = parse(rest);
  if (!cmd || opt.h || opt.help || cmd === 'help') { process.stdout.write(USAGE + '\n'); process.exit(cmd ? 0 : 2); }
  if (cmd === 'screen') { screenCmd(pos[0], pos[1], opt); return; }
  const agent = cmd === 'kb' ? pos[1] : pos[0];
  if (cmd !== 'health' && !agent) die('manca l\'agente (es. developer)', 2);
  const cfg = loadConfig(agent || 'director');
  let res;
  if (cmd === 'ack') {
    const [, confirmId, state] = pos; if (!confirmId || !['seen', 'handled'].includes(state)) die('uso: office ack <agente> <confirmId> <seen|handled>', 2);
    res = await call(cfg, 'POST', '/api/ack', { confirmId, state, note: opt.note }, { dry: opt['dry-run'] });
  } else if (cmd === 'health') {
    res = await call(cfg, 'GET', '/api/health', null, { dry: opt['dry-run'] });
  } else if (cmd === 'inbox') {
    res = await call(cfg, 'GET', '/api/inbox' + (opt.since ? '?since=' + encodeURIComponent(opt.since) : ''), null, { dry: opt['dry-run'] });
    if (!opt.json && !opt['dry-run']) {
      for (const m of res.messages || []) process.stdout.write(`[msg ${m.createdAt}] ${m.fromName || m.fromId} -> ${m.toId}: ${m.text}\n`);
      for (const a of res.answers || []) process.stdout.write(`[risposta ${a.answeredAt}] ${a.confirmId} (${a.taskId}): ${String(a.decision).toUpperCase()}${a.answeredBy ? ' da ' + a.answeredBy : ''}${a.text ? ' · ' + a.text : ''} [${a.state}]\n`);
      if (!(res.messages || []).length && !(res.answers || []).length) process.stdout.write('(niente di nuovo)\n');
      return;
    }
  } else if (cmd === 'kb') {
    const sub = pos[0], who = pos[1];
    if (sub === 'add') {
      const [, , kind, title, body] = pos; if (!kind || !title || !body) die('uso: office kb add <agente> <kind> "titolo" "testo"', 2);
      const c2 = loadConfig(who); res = await call(c2, 'POST', '/api/knowledge', { id: opt.id, kind, title, body, project: opt.project, tags: opt.tags }, { dry: opt['dry-run'] });
      if (!opt.json && !opt['dry-run']) { process.stdout.write(`ok: ${res.id} v${res.version}\n`); return; }
    } else if (sub === 'search') {
      const q = pos[2] || ''; const c2 = loadConfig(who);
      res = await call(c2, 'GET', '/api/knowledge?q=' + encodeURIComponent(q) + (opt.division ? '&division=' + encodeURIComponent(opt.division) : ''), null, { dry: opt['dry-run'] });
      if (!opt.json && !opt['dry-run']) { for (const k of res.items || []) process.stdout.write(`${k.id} v${k.version} [${k.kind} · ${k.division} · ${k.agentName}] ${k.title}\n  ${String(k.body).slice(0, 200)}\n`); if (!(res.items || []).length) process.stdout.write('(nessun risultato)\n'); return; }
    } else die('uso: office kb add|search <agente> ...', 2);
  } else if (cmd === 'usage') {
    const [, amount] = pos; if (amount == null) die('uso: office usage <agente> <quantità>', 2);
    res = await call(cfg, 'POST', '/api/usage', { agentId: agent, amount: Number(amount), unit: opt.unit, project: opt.project, note: opt.note, source: 'office-cli' }, { dry: opt['dry-run'] });
  } else if (cmd === 'say') {
    const [, text] = pos; if (!text) die('uso: office say <agente> "testo" [--to alex|sviluppo|business|<agente>]', 2);
    res = await call(cfg, 'POST', '/api/messages', { to: opt.to || 'alex', text }, { dry: opt['dry-run'] });
  } else {
    const ev = buildEvent(cmd, pos, opt);
    if (!ev) die(`comando sconosciuto: ${cmd}\n\n${USAGE}`, 2);
    res = await call(cfg, 'POST', '/api/events', ev, { dry: opt['dry-run'] });
    if (ev.confirm && !opt.json && !opt['dry-run']) { process.stdout.write(`confirmId: ${res.confirmId || ev.confirm.id}\n`); return; }
  }
  if (opt.json || cmd === 'health') process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  else if (!opt['dry-run']) process.stdout.write(cmd === 'say' ? `ok (${res.status || 'sending'})\n` : (res.duplicate ? 'ok (già ricevuto)\n' : 'ok\n'));
}
main().catch((e) => die(e.stack || e.message));
