// Unified AI Office, phase 1: per-agent tokens for the Friend Office agents.
//   node scripts/friend-agents.mjs <staging|production> [--rotate]
// Token files: friend-agents/<id>.json + friend-agents/office.json (staging) or office.production.json (production).
// Writes OUTSIDE git, mode 600 (directory 700):
//   ~/.config/my-ai-company/friend-agents/<agentId>.json   { agentId, bridgeUrl, token }
//   ~/.config/my-ai-company/friend-agents/office.json      { bridgeUrl, tokens: {...} }  — the `office` CLI config for Alex Bodiu's box
// Stores ONLY the SHA-256 hash of each token in D1 (agents.token_hash). Prints no secret values.
import { randomBytes, createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync, chmodSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.argv[2];
if (env !== 'staging' && env !== 'production') { console.error('uso: friend-agents.mjs <staging|production> [--rotate]'); process.exit(2); }
const rotate = process.argv.includes('--rotate');
const AGENTS = ['ab-grokbot', 'ab-minialexbot', 'ab-agencybot', 'ab-joedispenzabot', 'ab-jewbot'];   // Friend Office: 3 agents decided on 2026-12-07 + Joe Dispenza Bot and JewBot (added 2026-12-08)
const BRIDGE = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(homedir(), '.config', 'my-ai-company');
const dir = join(root, 'friend-agents');
mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
let bridgeUrl = '';
try { bridgeUrl = JSON.parse(readFileSync(join(root, env === 'staging' ? 'office.staging.json' : 'office.json'), 'utf8')).bridgeUrl || ''; } catch {}
if (!bridgeUrl) bridgeUrl = env === 'staging' ? 'https://my-ai-company-office-staging.alexcristeatrading.workers.dev' : 'https://ufficio.alexcristeatrading.workers.dev';

const tokens = {};
for (const a of AGENTS) {
  const f = join(dir, env === 'staging' ? a + '.json' : a + '.production.json');
  if (existsSync(f) && !rotate) { tokens[a] = JSON.parse(readFileSync(f, 'utf8')).token; continue; }
  tokens[a] = randomBytes(32).toString('base64url');
  writeFileSync(f, JSON.stringify({ agentId: a, bridgeUrl, token: tokens[a] }, null, 2) + '\n', { mode: 0o600 }); chmodSync(f, 0o600);
}
const cfg = join(dir, env === 'staging' ? 'office.json' : 'office.production.json');
writeFileSync(cfg, JSON.stringify({ bridgeUrl, tokens }, null, 2) + '\n', { mode: 0o600 }); chmodSync(cfg, 0o600);

const sha = (t) => createHash('sha256').update(t).digest('hex');
const tmp = mkdtempSync(join(tmpdir(), 'fo-')), sqlFile = join(tmp, 'hashes.sql');
writeFileSync(sqlFile, AGENTS.map((a) => `UPDATE agents SET token_hash = '${sha(tokens[a])}' WHERE id = '${a}';`).join('\n') + '\n', { mode: 0o600 });
try {
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--env', env, '--remote', '--file', sqlFile], { cwd: BRIDGE, stdio: ['ignore', 'pipe', 'pipe'] });
} finally { rmSync(tmp, { recursive: true, force: true }); }
const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--env', env, '--remote', '--json', '--command',
  `SELECT id, connection, (token_hash IS NOT NULL) AS has_hash, length(token_hash) AS hash_len FROM agents WHERE division = 'friend-office' ORDER BY id`], { cwd: BRIDGE, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
console.log('token files (mode 600):', AGENTS.map((a) => join(dir, env === 'staging' ? a + '.json' : a + '.production.json')).join(', '), '+', cfg);
console.log('D1', env, JSON.stringify(JSON.parse(out)[0].results));
