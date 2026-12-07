export const AGENT_STATUSES = ['working', 'idle', 'stuck', 'waiting_approval', 'offline', 'done'];
export const TASK_STATUSES = ['running', 'done', 'queued', 'stuck', 'cancelled', 'archived'];
export const SUBTASK_STATUSES = ['todo', 'running', 'done', 'stuck'];
export const EVENT_TYPES = ['status', 'task', 'progress', 'confirm', 'done', 'error', 'artifact'];
export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra },
  });
}

export async function readJson(req, max = 32768) {
  const len = +req.headers.get('content-length') || 0;
  if (len > max) throw new HttpError(413, 'Corpo della richiesta troppo grande');
  const txt = await req.text();
  if (txt.length > max) throw new HttpError(413, 'Corpo della richiesta troppo grande');
  try { const v = JSON.parse(txt); if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0; return v; }
  catch { throw new HttpError(400, 'JSON non valido'); }
}

/* ISO-8601 UTC string or null; throws on garbage */
export function iso(v, field = 'data') {
  if (v == null || v === '') return null;
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw new HttpError(400, `${field}: data non valida`);
  return new Date(t).toISOString();
}

export function str(v, field, max, { required = false } = {}) {
  if (v == null) { if (required) throw new HttpError(400, `${field} è obbligatorio`); return null; }
  if (typeof v !== 'string') throw new HttpError(400, `${field} deve essere una stringa`);
  const s = v.trim();
  if (!s && required) throw new HttpError(400, `${field} è obbligatorio`);
  if (s.length > max) throw new HttpError(400, `${field} troppo lungo (max ${max})`);
  return s || null;
}

export function id(v, field, { required = false } = {}) {
  const s = str(v, field, 100, { required });
  if (s != null && !ID_RE.test(s)) throw new HttpError(400, `${field} non valido`);
  return s;
}

async function sha(s) { return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)))); }
/* constant-time compare of two secrets (compares their SHA-256 digests) */
export async function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const [x, y] = await Promise.all([sha(a), sha(b)]);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

export const envKey = (prefix, agentId) => prefix + String(agentId).toUpperCase().replace(/[^A-Z0-9]/g, '_');
