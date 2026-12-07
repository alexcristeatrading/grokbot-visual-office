// Generates per-agent bearer tokens for one environment and writes them OUTSIDE git:
//   ~/.config/my-ai-company/office.json            (production; read by the `office` CLI; needs bridgeUrl set after deploy)
//   ~/.config/my-ai-company/office.staging.json    (staging)
//   ~/.config/my-ai-company/<env>.secrets.json     ({ "TOKEN_DEVELOPER": "...", ... } for `wrangler secret bulk`)
// Existing files are never overwritten unless --rotate is given. Prints no secret values.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const env = process.argv[2] === 'staging' ? 'staging' : 'production';
const rotate = process.argv.includes('--rotate');
const AGENTS = ['director', 'developer', 'inspector', 'trader', 'creative', 'marketing', 'licensing', 'strategist', 'assistant'];
const dir = join(homedir(), '.config', 'my-ai-company'); mkdirSync(dir, { recursive: true, mode: 0o700 });
const cfgFile = join(dir, env === 'staging' ? 'office.staging.json' : 'office.json'), secFile = join(dir, env + '.secrets.json');
if ((existsSync(cfgFile) || existsSync(secFile)) && !rotate) { console.log('already exists, use --rotate to regenerate:', cfgFile); process.exit(0); }
const tokens = Object.fromEntries(AGENTS.map((a) => [a, randomBytes(32).toString('base64url')]));
writeFileSync(cfgFile, JSON.stringify({ bridgeUrl: process.env.BRIDGE_URL || '', tokens }, null, 2) + '\n', { mode: 0o600 });
writeFileSync(secFile, JSON.stringify(Object.fromEntries(AGENTS.map((a) => ['TOKEN_' + a.toUpperCase(), tokens[a]])), null, 2) + '\n', { mode: 0o600 });
chmodSync(cfgFile, 0o600); chmodSync(secFile, 0o600);
console.log('written (mode 600):', cfgFile, secFile);
