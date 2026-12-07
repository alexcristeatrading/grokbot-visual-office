// Protects the dashboard with Cloudflare Access via the API (needs CLOUDFLARE_API_TOKEN with
// "Account > Access: Apps and Policies > Edit" and "Account > Access: Organizations, Identity Providers, and Groups > Read",
// and Zero Trust enabled on the account). Usage:
//   node scripts/setup-access.mjs <staging|production> <worker-hostname> [email]
// Creates: 1 self-hosted app on the whole hostname (allow only <email>, one-time PIN login) and 4 narrow BYPASS apps for
// /api/events, /api/ack, /api/health (the Worker checks the agent bearer token itself). Prints ACCESS_TEAM_DOMAIN and ACCESS_AUD.
// Idempotent: apps with the same name are reused. Prints no secrets.
const [env, host, email = 'alexcristeatrading@icloud.com'] = process.argv.slice(2);
if (!env || !host) { console.error('uso: node scripts/setup-access.mjs <staging|production> <hostname> [email]'); process.exit(2); }
const ACC = process.env.CLOUDFLARE_ACCOUNT_ID || 'f4fe459d114e11aa6c58a36d6ad0d11d', TOKEN = process.env.CLOUDFLARE_API_TOKEN;
const api = async (method, path, body) => {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACC}${path}`, { method, headers: { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (!j.success) { console.error(method, path, JSON.stringify(j.errors)); process.exit(1); } return j.result;
};
const org = await api('GET', '/access/organizations');
const team = 'https://' + org.auth_domain;
const apps = await api('GET', '/access/apps');
const label = `My AI Company (${env})`;
async function ensure(name, domain, policies) {
  const ex = apps.find((a) => a.name === name); if (ex) { console.log('exists:', name); return ex; }
  const a = await api('POST', '/access/apps', { name, domain, type: 'self_hosted', session_duration: '24h', app_launcher_visible: false, policies });
  console.log('created:', name, domain); return a;
}
const main = await ensure(label, host, [{ name: 'Solo Alex', decision: 'allow', include: [{ email: { email } }], precedence: 1 }]);
for (const p of ['/api/events', '/api/ack', '/api/health']) {
  await ensure(`${label} bypass ${p}`, host + p, [{ name: 'Bearer token (controllato dal Worker)', decision: 'bypass', include: [{ everyone: {} }], precedence: 1 }]);
}
console.log(JSON.stringify({ ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: main.aud }, null, 2));
