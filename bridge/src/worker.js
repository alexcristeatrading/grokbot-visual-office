/* My AI Company — Visual Office Data Bridge (Cloudflare Worker + D1 + static assets).
   Routes (everything else is the static Visual Office):
     GET  /office.json   dashboard data (schema v1)                       Cloudflare Access
     GET  /api/answers   answers list for the dashboard                    Cloudflare Access
     POST /api/answers   Approva / Rifiuta from the dashboard              Cloudflare Access
     POST /api/events    agent state change                                agent bearer token (Access bypass on this path)
     POST /api/ack       agent: answer seen / handled                      agent bearer token (Access bypass on this path)
     POST|DELETE /api/ingest/screen, GET /api/ingest/targets, POST /api/ingest/screen-map   screen uploader bearer (Access bypass on /api/ingest)
     GET  /api/screens, /api/screens/<agent>.jpg, /api/activity?agent=   live screen + activity feed          Cloudflare Access
     GET  /api/health    monitoring                                        Cloudflare Access or any agent token
   Cron (every 5 min): retries undelivered answers. */
import { HttpError, json } from './util.js';
import { requireAccess, agentFromBearer } from './auth.js';
import { postEvent } from './events.js';
import { buildOffice } from './office.js';
import { listAnswers, postAnswer, postAck, retryDeliveries } from './answers.js';
import { ingestScreen, ingestTargets, ingestMap, listScreens, screenImage, activity, pruneScreens } from './screens.js';
import { listMessages, postMessage, sayFromAgent, retryMessages } from './messages.js';
import { inbox, postKnowledge, listKnowledge, postUsage } from './hub.js';
import { listGoals, getGoal, createGoal, updateGoal, linkTask, proposeGoal, rejectProposal, performance, putThreshold } from './goals.js';

/* On staging only, a valid agent bearer token may call the dashboard POSTs (used for verified end-to-end tests). Production always requires Access. */
async function requireAccessOrStagingToken(env, req) {
  const auth = req.headers.get('authorization');
  if (env.ENVIRONMENT === 'staging' && auth) {
    const ids = (await env.DB.prepare('SELECT id, name FROM agents').all()).results;
    try {
      const agentId = await agentFromBearer(env, req, ids.map((r) => r.id));
      const name = (ids.find((r) => r.id === agentId) || {}).name;
      return { email: null, serviceToken: 'token:' + agentId, agentId, agentName: name };
    } catch (e) { /* fall through to Access */ }
  }
  return requireAccess(env, req);
}


async function health(env) {
  const [agents, del, last] = await env.DB.batch([
    env.DB.prepare('SELECT id, status, last_event_at FROM agents ORDER BY sort, id'),
    env.DB.prepare(`SELECT SUM(CASE WHEN delivered_at IS NULL AND state = 'answered' THEN 1 ELSE 0 END) AS pending,
                           SUM(CASE WHEN state = 'failed' THEN 1 ELSE 0 END) AS failed FROM answers`),
    env.DB.prepare('SELECT MAX(received_at) AS t FROM events'),
  ]);
  return json({
    ok: true, version: env.APP_VERSION || null, environment: env.ENVIRONMENT || null, now: new Date().toISOString(),
    lastEventAt: last.results[0].t || null,
    deliveries: { pending: del.results[0].pending || 0, failed: del.results[0].failed || 0 },
    agents: agents.results.map((a) => ({ id: a.id, status: a.status, lastEventAt: a.last_event_at })),
  });
}

async function route(req, env, ctx) {
  const url = new URL(req.url); let p = url.pathname.replace(/\/+$/, '') || '/', m = req.method;
  if (p === '/office.json') {
    if (m !== 'GET' && m !== 'HEAD') throw new HttpError(405, 'Metodo non consentito');
    await requireAccess(env, req);
    return json(await buildOffice(env));
  }
  /* The same office.json for an agent bearer token (verified checks and screenshots of the real data). Reachable without
     Access only where an Access bypass for this path exists (staging; production only while a check is running); the Worker
     always authenticates: a valid agent token, or Cloudflare Access. */
  if (p === '/api/office') {
    if (m !== 'GET') throw new HttpError(405, 'Metodo non consentito');
    if (req.headers.get('authorization')) { const ids = (await env.DB.prepare('SELECT id FROM agents').all()).results.map((r) => r.id); await agentFromBearer(env, req, ids); }
    else await requireAccess(env, req);
    return json(await buildOffice(env));
  }
  if (p === '/api/answers') {
    const who = await requireAccessOrStagingToken(env, req);
    if (m === 'GET') return listAnswers(env);
    if (m === 'POST') return postAnswer(req, env, ctx, who.email || who.serviceToken || (who.dev ? 'dev' : null));
    throw new HttpError(405, 'Metodo non consentito');
  }
  if (p === '/api/messages') {
    if (m === 'GET') { await requireAccessOrStagingToken(env, req); return listMessages(env); }
    if (m === 'POST') {
      if (req.headers.get('authorization')) return sayFromAgent(req, env, ctx);
      const who = await requireAccessOrStagingToken(env, req);
      return postMessage(req, env, ctx, who);
    }
    throw new HttpError(405, 'Metodo non consentito');
  }
  if (p === '/api/inbox') { if (m !== 'GET') throw new HttpError(405, 'Metodo non consentito'); return inbox(req, env); }
  if (p === '/api/knowledge') {
    if (m === 'POST') return postKnowledge(req, env);
    if (m === 'GET') { if (req.headers.get('authorization')) { const ids = (await env.DB.prepare('SELECT id FROM agents').all()).results.map((r) => r.id); await agentFromBearer(env, req, ids); } else await requireAccess(env, req); return listKnowledge(req, env); }
    throw new HttpError(405, 'Metodo non consentito');
  }
  if (p === '/api/usage') { if (m !== 'POST') throw new HttpError(405, 'Metodo non consentito'); return postUsage(req, env); }
  if (p === '/api/ingest/screen') return ingestScreen(req, env);
  if (p === '/api/ingest/targets') return ingestTargets(req, env);
  if (p === '/api/ingest/screen-map') return ingestMap(req, env);
  if (p === '/api/screens') { if (m !== 'GET') throw new HttpError(405, 'Metodo non consentito'); await requireAccessOrStagingToken(env, req); return listScreens(env); }
  { const sm = /^\/api\/screens\/([A-Za-z0-9._:-]+)\.jpg$/.exec(p);
    if (sm) { if (m !== 'GET') throw new HttpError(405, 'Metodo non consentito'); await requireAccessOrStagingToken(env, req); return screenImage(env, sm[1]); } }
  if (p === '/api/activity') { if (m !== 'GET') throw new HttpError(405, 'Metodo non consentito'); await requireAccessOrStagingToken(env, req); return activity(env, url.searchParams.get('agent')); }
  if (p === '/api/events') { if (m !== 'POST') throw new HttpError(405, 'Metodo non consentito'); return postEvent(req, env); }
  if (p === '/api/ack') { if (m !== 'POST') throw new HttpError(405, 'Metodo non consentito'); return postAck(req, env); }
  if (p === '/api/health') {
    if (req.headers.get('authorization')) {
      const ids = (await env.DB.prepare('SELECT id FROM agents').all()).results.map((r) => r.id);
      await agentFromBearer(env, req, ids);
    } else await requireAccess(env, req);
    return health(env);
  }

  /* Office Goals + Performance Center (staging first) */
  /* Same goals API under the /api/office/ prefix: that prefix is reachable without Cloudflare Access on staging
     (agents call it with their bearer token, as for /api/office); the Worker still authenticates every call. */
  if (p.startsWith('/api/office/')) p = '/api' + p.slice('/api/office'.length);

  if (p === '/api/goals') {
    if (m === 'GET') return listGoals(req, env);
    if (m === 'POST') return createGoal(req, env);
    throw new HttpError(405, 'Metodo non consentito');
  }
  if (p === '/api/goal-proposals') { if (m !== 'POST') throw new HttpError(405, 'Metodo non consentito'); return proposeGoal(req, env); }
  { const pr = /^\/api\/goal-proposals\/([A-Za-z0-9._:-]+)\/reject$/.exec(p);
    if (pr) { if (m !== 'POST') throw new HttpError(405, 'Metodo non consentito'); return rejectProposal(req, env, pr[1]); } }
  { const gt = /^\/api\/goals\/([A-Za-z0-9._:-]+)\/tasks(?:\/([A-Za-z0-9._:-]+))?$/.exec(p);
    if (gt) {
      if (m === 'POST' && !gt[2]) return linkTask(req, env, gt[1]);
      if (m === 'DELETE' && gt[2]) return linkTask(req, env, gt[1], true, gt[2]);
      throw new HttpError(405, 'Metodo non consentito');
    } }
  { const g = /^\/api\/goals\/([A-Za-z0-9._:-]+)$/.exec(p);
    if (g) {
      if (m === 'GET') return getGoal(req, env, g[1]);
      if (m === 'PATCH') return updateGoal(req, env, g[1]);
      throw new HttpError(405, 'Metodo non consentito');
    } }
  if (p === '/api/performance') { if (m !== 'GET') throw new HttpError(405, 'Metodo non consentito'); return performance(req, env); }
  if (p === '/api/usage-thresholds') { if (m !== 'PUT') throw new HttpError(405, 'Metodo non consentito'); return putThreshold(req, env); }
  if (p.startsWith('/api/')) throw new HttpError(404, 'Endpoint sconosciuto');
  return env.ASSETS.fetch(req);
}

export default {
  async fetch(req, env, ctx) {
    try { return await route(req, env, ctx); }
    catch (e) {
      if (e instanceof HttpError) return json({ ok: false, error: e.message }, e.status);
      console.error('bridge error', e && e.stack || e);
      return json({ ok: false, error: 'Errore interno del bridge' }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(Promise.all([
      retryDeliveries(env).then((r) => console.log('retryDeliveries', JSON.stringify(r))),
      retryMessages(env).then((r) => console.log('retryMessages', JSON.stringify(r))),
      pruneScreens(env).then((r) => console.log('pruneScreens', JSON.stringify(r))),
    ]));
  },
};
