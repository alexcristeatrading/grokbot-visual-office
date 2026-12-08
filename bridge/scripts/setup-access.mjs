// Protects the dashboard with Cloudflare Access via the API (needs CLOUDFLARE_API_TOKEN with
// "Account > Access: Apps and Policies > Edit". Reading ACCESS_TEAM_DOMAIN from the org API also
// needs "Account > Access: Organizations, Identity Providers, and Groups > Read"; if that call is
// refused, the team domain is taken from the Access login redirect after the app is created).
// Usage: node scripts/setup-access.mjs <staging|production> <worker-hostname> [email]
// Creates: 1 self-hosted app on the whole hostname (allow only <email>) and bypass apps for
// /api/events, /api/ack, /api/health, /api/messages, /api/ingest/* (screen uploader; the Worker checks the agent bearer token itself).
// Staging also bypasses /api/answers so end-to-end tests can post Approva/Rifiuta with a bearer token.
// Idempotent. Prints ACCESS_TEAM_DOMAIN and ACCESS_AUD, no secrets.
// Both owners (Alex Sensei and Alex Bodiu): a rerun without extra emails must not drop Bodiu from the Access policy.
const DEFAULT_EMAILS = ['alexcristeatrading@icloud.com', 'senseialexplaystation@gmail.com', 'alexbodiu98@gmail.com'];
const [env, host, ...extra] = process.argv.slice(2);
const emails = extra.length ? extra : DEFAULT_EMAILS;
if (!env || !host) { console.error('uso: node scripts/setup-access.mjs <staging|production> <hostname> [email ...]'); process.exit(2); }
const ACC = process.env.CLOUDFLARE_ACCOUNT_ID || 'f4fe459d114e11aa6c58a36d6ad0d11d', TOKEN = process.env.CLOUDFLARE_API_TOKEN;
async function api(method, path, body) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACC}${path}`, {
    method, headers: { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json();
  return { ok: !!j.success, status: r.status, result: j.result, errors: j.errors || [] };
}
function fail(step, res) { console.error(step, JSON.stringify(res.errors)); process.exit(1); }

async function teamFromOrg() {
  const r = await api('GET', '/access/organizations');
  if (r.ok && r.result && r.result.auth_domain) return { team: 'https://' + String(r.result.auth_domain).replace(/^https?:\/\//, ''), source: 'organizations API' };
  return { error: r.errors, status: r.status };
}

const org = await teamFromOrg();
if (org.error) {
  const msgs = (org.error || []).map((e) => e.message || e).join('; ');
  console.error('GET /access/organizations failed (' + org.status + '): ' + msgs);
  console.error('Continuing: team domain will be read from the Access login redirect. If you want the org API to work, add Account permission: Access: Organizations, Identity Providers, and Groups → Read.');
}

const listed = await api('GET', '/access/apps');
if (!listed.ok) fail('GET /access/apps', listed);
const apps = listed.result || [];
const label = `Ufficio del Socio Supremo Alex (${env})`;

function bodyFor(name, domain, policies) {
  // current Access API prefers destinations[]; `domain` is kept for compatibility
  return {
    name, type: 'self_hosted', session_duration: '24h', app_launcher_visible: false, auto_redirect_to_identity: false,
    domain, destinations: [{ type: 'public', uri: domain }], policies,
  };
}

async function syncPolicies(app, policies) {
  const listed = await api('GET', `/access/apps/${app.id}/policies`);
  if (!listed.ok) fail('GET policies ' + app.name, listed);
  const have = listed.result || [];
  for (const pol of policies) {
    const ex = have.find((p) => p.name === pol.name) || (have.length === 1 && have[0]);
    if (ex) {
      const u = await api('PUT', `/access/apps/${app.id}/policies/${ex.id}`, { ...pol, precedence: ex.precedence || pol.precedence || 1 });
      if (!u.ok) fail('PUT policy ' + pol.name, u);
      console.log('updated policy:', app.name, pol.name);
    } else {
      const c = await api('POST', `/access/apps/${app.id}/policies`, pol);
      if (!c.ok) fail('POST policy ' + pol.name, c);
      console.log('added policy:', app.name, pol.name);
    }
  }
  return app;
}

async function domainOf(app) { return app && (app.domain || ((app.destinations || [])[0] || {}).uri || ''); }
async function syncDomain(app, domain) {
  const have = [app.domain, ...((app.destinations || []).map((d) => d.uri))].filter(Boolean);
  if (have.includes(domain) && have.filter((u) => u === domain || u.startsWith(domain + '/')).length === have.length && app.domain === domain) return app;
  const r = await api('PUT', `/access/apps/${app.id}`, bodyFor(app.name, domain, undefined));
  if (!r.ok) fail('PUT domain ' + app.name, r);
  Object.assign(app, r.result);
  console.log('updated domain:', app.name, domain);
  return app;
}
async function ensure(name, domain, policies) {
  const ex = apps.find((a) => a.name === name || a.domain === domain || (a.destinations || []).some((d) => d.uri === domain));
  if (ex) { console.log('exists:', name, ex.id); await syncDomain(ex, domain); await syncPolicies(ex, policies); return ex; }
  let r = await api('POST', '/access/apps', bodyFor(name, domain, policies));
  if (!r.ok) {
    // retry without embedded policies, then attach them (some accounts reject inline policies)
    r = await api('POST', '/access/apps', bodyFor(name, domain));
    if (!r.ok) fail('POST /access/apps ' + name, r);
    for (let i = 0; i < policies.length; i++) {
      const p = await api('POST', `/access/apps/${r.result.id}/policies`, policies[i]);
      if (!p.ok) fail('POST policy ' + name, p);
    }
  }
  console.log('created:', name, domain, r.result.id);
  apps.push(r.result);
  return r.result;
}

const allow = [{ name: 'Proprietari', decision: 'allow', include: emails.map((email) => ({ email: { email } })), precedence: 1 }];
const bypass = [{ name: 'Bearer token (controllato dal Worker)', decision: 'bypass', include: [{ everyone: {} }], precedence: 1 }];
const main = await ensure(label, host, allow);
for (const p of ['/api/events', '/api/ack', '/api/health', '/api/messages', '/api/ingest/*', '/api/inbox', '/api/knowledge', '/api/usage']) {
  await ensure(`${label} bypass ${p}`, host + p, bypass);
}
// Production: /api/office is bypassed ONLY on request (OFFICE_BYPASS=1) for a verification run, then removed again (the Worker still requires an agent token).
if (env === 'production' && process.env.OFFICE_BYPASS === '1') await ensure(`${label} bypass /api/office`, host + '/api/office', bypass);
// Staging only: agent bearer tokens may call /api/answers for verified end-to-end tests. Production stays Access-only.
if (env === 'staging') {
  await ensure(`${label} bypass /api/answers`, host + '/api/answers', bypass);
  // same for the live-screen viewing endpoints (tests fetch them with an agent token; production keeps them Access-only)
  for (const p of ['/api/screens', '/api/screens/*', '/api/activity', '/api/office']) await ensure(`${label} bypass ${p}`, host + p, bypass);
}


async function teamFromRedirect() {
  const url = 'https://' + host + '/';
  for (let i = 0; i < 10; i++) {
    if (i) await new Promise((r) => setTimeout(r, 2000));
    try {
      const r = await fetch(url, { method: 'GET', redirect: 'manual', headers: { 'user-agent': 'my-ai-company-setup' } });
      const loc = r.headers.get('location') || '';
      const m = loc.match(/^https:\/\/([^/]+)\//);
      if (m && /cloudflareaccess\.com$/i.test(m[1])) return 'https://' + m[1];
      console.error('redirect after Access setup (try ' + (i + 1) + '):', r.status, loc.slice(0, 120));
    } catch (e) { console.error('redirect probe failed:', e.message); }
  }
  return null;
}

const team = org.team || await teamFromRedirect();
const aud = main.aud || (Array.isArray(main.auds) ? main.auds[0] : null) || main.audience;
if (!team || !aud) {
  console.error(JSON.stringify({ error: 'Access app created but ACCESS_TEAM_DOMAIN or ACCESS_AUD is missing', team, aud, appId: main.id }, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({ ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, source: org.team ? 'organizations API' : 'login redirect' }, null, 2));
