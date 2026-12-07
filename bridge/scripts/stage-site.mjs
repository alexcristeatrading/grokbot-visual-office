// Copies the Visual Office static files (explicit allowlist) into bridge/site/ for Workers static assets.
// site/ is generated and git-ignored; never put anything you need to keep there.
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'bridge', 'site');
const ALLOW = ['index.html', 'styles.css', 'LICENSE', 'NOTICE', 'src', 'adapters', 'themes', 'layouts', 'host', 'schema'];
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
for (const f of ALLOW) { const s = join(root, f); if (!existsSync(s)) throw new Error('missing ' + s); cpSync(s, join(out, f), { recursive: true }); }
console.log('site staged:', ALLOW.join(', '));
