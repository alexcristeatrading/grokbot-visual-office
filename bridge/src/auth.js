import { HttpError, safeEqual, envKey } from './util.js';

/* ---- Agents: per-agent bearer tokens (secrets TOKEN_<AGENT>). TOKEN_DIRECTOR may act for any agent. ---- */
export async function agentFromBearer(env, req, agentIds) {
  const h = req.headers.get('authorization') || '';
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  if (!m) throw new HttpError(401, 'Token agente mancante (Authorization: Bearer ...)');
  for (const a of agentIds) {
    if (await safeEqual(m[1], env[envKey('TOKEN_', a)])) return a;
  }
  throw new HttpError(401, 'Token agente non valido');
}
export function mayActFor(tokenAgent, agentId) { return tokenAgent === agentId || tokenAgent === 'director'; }

/* ---- People and the box: Cloudflare Access JWT (Cf-Access-Jwt-Assertion), checked again inside the Worker. ----
   Configured with vars ACCESS_TEAM_DOMAIN (https://<team>.cloudflareaccess.com) and ACCESS_AUD (application AUD tag).
   Not configured: allowed only when ENVIRONMENT=development (wrangler dev); otherwise fail closed with 503. */
let certCache = { url: null, at: 0, keys: null };
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64uJson = (s) => JSON.parse(new TextDecoder().decode(b64u(s)));

async function getKeys(team, force) {
  const url = team.replace(/\/+$/, '') + '/cdn-cgi/access/certs';
  if (!force && certCache.url === url && certCache.keys && Date.now() - certCache.at < 600e3) return certCache.keys;
  const r = await fetch(url);
  if (!r.ok) throw new HttpError(503, 'Impossibile leggere le chiavi di Cloudflare Access');
  const j = await r.json();
  certCache = { url, at: Date.now(), keys: j.keys || [] };
  return certCache.keys;
}

export async function verifyAccessJwt(token, { team, aud, now = Date.now() }) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new HttpError(403, 'Token Access non valido');
  let header, payload;
  try { header = b64uJson(parts[0]); payload = b64uJson(parts[1]); } catch { throw new HttpError(403, 'Token Access non valido'); }
  if (header.alg !== 'RS256') throw new HttpError(403, 'Algoritmo del token Access non supportato');
  let keys = await getKeys(team, false), jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) { keys = await getKeys(team, true); jwk = keys.find((k) => k.kid === header.kid); }
  if (!jwk) throw new HttpError(403, 'Chiave del token Access sconosciuta');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new HttpError(403, 'Firma del token Access non valida');
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) throw new HttpError(403, 'Token Access per un\'altra applicazione');
  if (typeof payload.exp !== 'number' || payload.exp * 1000 < now) throw new HttpError(403, 'Token Access scaduto');
  if (payload.nbf && payload.nbf * 1000 > now + 60e3) throw new HttpError(403, 'Token Access non ancora valido');
  if (payload.iss && payload.iss.replace(/\/+$/, '') !== team.replace(/\/+$/, '')) throw new HttpError(403, 'Emittente del token Access non valido');
  return payload;
}

export async function requireAccess(env, req) {
  if (!env.ACCESS_AUD || !env.ACCESS_TEAM_DOMAIN || !/^https?:\/\//.test(env.ACCESS_TEAM_DOMAIN)) {
    if (env.ENVIRONMENT === 'development') return { email: null, dev: true };
    throw new HttpError(503, 'Cloudflare Access non configurato (ACCESS_TEAM_DOMAIN / ACCESS_AUD): accesso bloccato');
  }
  let token = req.headers.get('cf-access-jwt-assertion');
  if (!token) { const m = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(req.headers.get('cookie') || ''); token = m && m[1]; }
  if (!token) throw new HttpError(403, 'Accesso consentito solo tramite Cloudflare Access');
  const p = await verifyAccessJwt(token, { team: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD });
  return { email: p.email || null, serviceToken: p.common_name || null };
}
