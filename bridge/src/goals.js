/* Office Goals (My Office / Friend Office / Shared) and Office Performance Center. Staging first.
   Rules (Alex, 2026-12-07): only the two owners (Cloudflare Access) create, change or cancel goals; agents may only PROPOSE.
   Completion % = linked tasks done / linked tasks not cancelled/archived (computed here, never estimated).
   Consumption: visibility + warning thresholds only, never limits. */
import { HttpError, json, readJson, iso, str, id } from './util.js';
import { requireAccess, agentFromBearer } from './auth.js';

const OFFICES = ['my-office', 'friend-office', 'shared'];
const STATUSES = ['planned', 'in_progress', 'on_hold', 'completed', 'cancelled'];
const PRIORITIES = ['low', 'medium', 'high', 'critical'];
const SECRET_RE = /(-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9]{10,}\.|\b(?:password|passwd|pwd|token|api[_-]?key|secret)\s*[:=]\s*\S{6,})/i;
const ACTIVE_HOURS = 24;

/* Who is calling: an owner (Access, matched by email in `owners`) or an agent (bearer token). */
export async function whoAmI(env, req) {
  if (req.headers.get('authorization')) {
    const rows = (await env.DB.prepare('SELECT id, name, division FROM agents').all()).results;
    const aid = await agentFromBearer(env, req, rows.map((r) => r.id));
    const a = rows.find((r) => r.id === aid);
    return { kind: 'agent', id: aid, name: a.name, division: a.division };
  }
  const acc = await requireAccess(env, req);
  if (acc.dev) return { kind: 'owner', id: 'dev-owner', name: 'Sviluppo locale', division: null };
  const email = (acc.email || '').toLowerCase();
  if (email) {
    const owners = (await env.DB.prepare('SELECT id, name, division_id, email FROM owners').all()).results;
    const o = owners.find((x) => (x.email || '').split(',').map((s) => s.trim().toLowerCase()).includes(email));
    if (o) return { kind: 'owner', id: o.id, name: o.name, division: o.division_id };
  }
  return { kind: 'viewer', id: acc.serviceToken ? 'service:' + acc.serviceToken : 'unknown', name: null, division: null };
}
const isOwner = (w) => w.kind === 'owner';
function requireOwner(w) { if (!isOwner(w)) throw new HttpError(403, 'Solo i due owner (Alex e Bodiu) possono creare o modificare obiettivi. Gli agenti possono proporli.'); }

const oneOf = (v, list, field) => { if (!list.includes(v)) throw new HttpError(400, `${field} deve essere uno di: ${list.join(', ')}`); return v; };
const noSecrets = (...xs) => { if (SECRET_RE.test(xs.filter(Boolean).join('\n'))) throw new HttpError(422, 'Sembra contenere una credenziale o un segreto: non va negli obiettivi'); };

async function history(env, goalId, who, action, detail) {
  return env.DB.prepare('INSERT INTO goal_history (goal_id, at, actor, actor_kind, action, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(goalId, new Date().toISOString(), who.id, who.kind === 'owner' ? 'owner' : who.kind === 'agent' ? 'agent' : 'system', action, detail ? JSON.stringify(detail) : null);
}

function progressOf(tasks) {
  const counted = tasks.filter((t) => !['cancelled', 'archived'].includes(t.status));
  const done = counted.filter((t) => t.status === 'done').length;
  return { linked: tasks.length, counted: counted.length, done, pct: counted.length ? Math.round((done / counted.length) * 100) : null };
}

async function loadGoals(env, { office = null, agentId = null, goalId = null } = {}) {
  const where = [], binds = [];
  if (office) { where.push('g.office = ?'); binds.push(office); }
  if (goalId) { where.push('g.id = ?'); binds.push(goalId); }
  if (agentId) { where.push('(g.lead_agent_id = ? OR EXISTS (SELECT 1 FROM goal_agents ga WHERE ga.goal_id = g.id AND ga.agent_id = ?))'); binds.push(agentId, agentId); }
  const goals = (await env.DB.prepare(`SELECT g.*, p.name AS project_name FROM goals g LEFT JOIN projects p ON p.id = g.project ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY g.office, g.due_at IS NULL, g.due_at, g.created_at`).bind(...binds).all()).results;
  if (!goals.length) return [];
  const ids = goals.map((g) => g.id), ph = ids.map(() => '?').join(',');
  const [agents, tasks] = await env.DB.batch([
    env.DB.prepare(`SELECT ga.goal_id, a.id, a.name, a.division FROM goal_agents ga JOIN agents a ON a.id = ga.agent_id WHERE ga.goal_id IN (${ph})`).bind(...ids),
    env.DB.prepare(`SELECT id, goal_id, agent_id, title, status, progress, updated_at, done_at FROM tasks WHERE goal_id IN (${ph})`).bind(...ids),
  ]);
  const now = Date.now();
  return goals.map((g) => {
    const ts = tasks.results.filter((t) => t.goal_id === g.id);
    const pr = progressOf(ts);
    const open = !['completed', 'cancelled'].includes(g.status);
    return {
      id: g.id, title: g.title, description: g.description, office: g.office, leadAgentId: g.lead_agent_id,
      agents: agents.results.filter((a) => a.goal_id === g.id).map((a) => ({ id: a.id, name: a.name, division: a.division })),
      priority: g.priority, status: g.status, startAt: g.start_at, dueAt: g.due_at, expectedResult: g.expected_result, actualResult: g.actual_result,
      blockers: g.blockers, project: g.project, projectName: g.project_name, parentGoalId: g.parent_goal_id,
      createdBy: g.created_by, createdByKind: g.created_by_kind, updatedBy: g.updated_by, createdAt: g.created_at, updatedAt: g.updated_at, completedAt: g.completed_at,
      progress: pr,
      overdue: !!(open && g.due_at && Date.parse(g.due_at) < now),
      blocked: !!(open && (g.blockers || ts.some((t) => t.status === 'stuck'))),
      tasks: ts.map((t) => ({ id: t.id, agentId: t.agent_id, title: t.title, status: t.status, progress: t.progress, doneAt: t.done_at })),
    };
  });
}

/* GET /api/goals?office=&agent=  — owners/viewers see all; an agent sees the goals it leads or takes part in,
   plus shared goals (so it can align), but nothing else of the other division beyond that. */
export async function listGoals(req, env) {
  const who = await whoAmI(env, req);
  const url = new URL(req.url);
  const office = url.searchParams.get('office');
  if (office) oneOf(office, OFFICES, 'office');
  let items;
  if (who.kind === 'agent') {
    const mine = await loadGoals(env, { agentId: who.id });
    const shared = await loadGoals(env, { office: 'shared' });
    const own = (await loadGoals(env, {})).filter((g) => g.office === who.division);
    const map = new Map([...own, ...shared, ...mine].map((g) => [g.id, g]));
    items = [...map.values()].filter((g) => !office || g.office === office);
  } else items = await loadGoals(env, { office });
  const proposals = who.kind === 'agent'
    ? (await env.DB.prepare('SELECT * FROM goal_proposals WHERE proposed_by = ? ORDER BY created_at DESC LIMIT 50').bind(who.id).all()).results
    : (await env.DB.prepare("SELECT * FROM goal_proposals ORDER BY status = 'pending' DESC, created_at DESC LIMIT 100").all()).results;
  return json({ ok: true, who: { kind: who.kind, id: who.id, name: who.name }, items, proposals: proposals.map(propOut) });
}
const propOut = (p) => ({ id: p.id, office: p.office, title: p.title, description: p.description, proposedBy: p.proposed_by, status: p.status, goalId: p.goal_id, decidedBy: p.decided_by, decidedAt: p.decided_at, createdAt: p.created_at });

export async function getGoal(req, env, goalId) {
  const who = await whoAmI(env, req);
  const [g] = await loadGoals(env, { goalId });
  if (!g) throw new HttpError(404, 'Obiettivo non trovato');
  if (who.kind === 'agent' && g.office !== 'shared' && g.office !== who.division && g.leadAgentId !== who.id && !g.agents.some((a) => a.id === who.id)) throw new HttpError(403, 'Obiettivo di un altro ufficio');
  const h = (await env.DB.prepare('SELECT at, actor, actor_kind, action, detail_json FROM goal_history WHERE goal_id = ? ORDER BY id DESC LIMIT 200').bind(goalId).all()).results;
  return json({ ok: true, goal: g, history: h.map((x) => ({ at: x.at, actor: x.actor, actorKind: x.actor_kind, action: x.action, detail: x.detail_json ? JSON.parse(x.detail_json) : null })) });
}

async function checkRefs(env, b) {
  if (b.leadAgentId && !(await env.DB.prepare('SELECT 1 FROM agents WHERE id = ?').bind(b.leadAgentId).first())) throw new HttpError(400, `Agente sconosciuto: ${b.leadAgentId}`);
  if (b.project && !(await env.DB.prepare('SELECT 1 FROM projects WHERE id = ?').bind(b.project).first())) throw new HttpError(400, `Progetto sconosciuto: ${b.project}`);
  if (b.parentGoalId && !(await env.DB.prepare('SELECT 1 FROM goals WHERE id = ?').bind(b.parentGoalId).first())) throw new HttpError(400, `Obiettivo padre sconosciuto: ${b.parentGoalId}`);
  if (Array.isArray(b.agents)) for (const a of b.agents) if (!(await env.DB.prepare('SELECT 1 FROM agents WHERE id = ?').bind(a).first())) throw new HttpError(400, `Agente sconosciuto: ${a}`);
}

/* POST /api/goals — owner only */
export async function createGoal(req, env) {
  const who = await whoAmI(env, req);
  requireOwner(who);
  const b = await readJson(req);
  const title = str(b.title, 'title', 200, { required: true });
  const office = oneOf(b.office, OFFICES, 'office');
  const description = str(b.description, 'description', 4000);
  noSecrets(title, description, b.expectedResult, b.blockers);
  await checkRefs(env, b);
  const gid = id(b.id, 'id') || ('goal-' + crypto.randomUUID().slice(0, 10));
  if (await env.DB.prepare('SELECT 1 FROM goals WHERE id = ?').bind(gid).first()) throw new HttpError(409, 'Esiste già un obiettivo con questo id');
  const now = new Date().toISOString();
  const status = b.status ? oneOf(b.status, STATUSES, 'status') : 'planned';
  const stmts = [env.DB.prepare(`INSERT INTO goals (id, title, description, office, lead_agent_id, priority, status, start_at, due_at, expected_result, actual_result, blockers, project, parent_goal_id, created_by, created_by_kind, updated_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'owner', ?, ?, ?)`)
    .bind(gid, title, description, office, id(b.leadAgentId, 'leadAgentId'), b.priority ? oneOf(b.priority, PRIORITIES, 'priority') : 'medium', status,
      iso(b.startAt, 'startAt'), iso(b.dueAt, 'dueAt'), str(b.expectedResult, 'expectedResult', 2000), str(b.actualResult, 'actualResult', 2000), str(b.blockers, 'blockers', 2000),
      id(b.project, 'project'), id(b.parentGoalId, 'parentGoalId'), who.id, who.id, now, now)];
  for (const a of new Set(Array.isArray(b.agents) ? b.agents : [])) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO goal_agents (goal_id, agent_id) VALUES (?, ?)').bind(gid, a));
  stmts.push(await history(env, gid, who, 'created', { title, office }));
  if (b.proposalId) stmts.push(env.DB.prepare("UPDATE goal_proposals SET status = 'accepted', goal_id = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'").bind(gid, who.id, now, b.proposalId));
  await env.DB.batch(stmts);
  const [g] = await loadGoals(env, { goalId: gid });
  return json({ ok: true, goal: g }, 201);
}

/* PATCH /api/goals/:id — owner only. No physical delete: status 'cancelled'. */
export async function updateGoal(req, env, goalId) {
  const who = await whoAmI(env, req);
  requireOwner(who);
  const prev = await env.DB.prepare('SELECT * FROM goals WHERE id = ?').bind(goalId).first();
  if (!prev) throw new HttpError(404, 'Obiettivo non trovato');
  const b = await readJson(req);
  const fields = {
    title: ['title', (v) => str(v, 'title', 200, { required: true })], description: ['description', (v) => str(v, 'description', 4000)],
    office: ['office', (v) => oneOf(v, OFFICES, 'office')], leadAgentId: ['lead_agent_id', (v) => id(v, 'leadAgentId')],
    priority: ['priority', (v) => oneOf(v, PRIORITIES, 'priority')], status: ['status', (v) => oneOf(v, STATUSES, 'status')],
    startAt: ['start_at', (v) => iso(v, 'startAt')], dueAt: ['due_at', (v) => iso(v, 'dueAt')],
    expectedResult: ['expected_result', (v) => str(v, 'expectedResult', 2000)], actualResult: ['actual_result', (v) => str(v, 'actualResult', 2000)],
    blockers: ['blockers', (v) => str(v, 'blockers', 2000)], project: ['project', (v) => id(v, 'project')], parentGoalId: ['parent_goal_id', (v) => id(v, 'parentGoalId')],
  };
  await checkRefs(env, b);
  noSecrets(b.title, b.description, b.expectedResult, b.actualResult, b.blockers);
  const sets = [], binds = [], changes = {};
  for (const [k, [col, fn]] of Object.entries(fields)) if (k in b) { const v = fn(b[k]); sets.push(`${col} = ?`); binds.push(v); changes[k] = { from: prev[col], to: v }; }
  const now = new Date().toISOString();
  const stmts = [];
  if (sets.length) {
    sets.push('updated_at = ?', 'updated_by = ?'); binds.push(now, who.id);
    if ('status' in b) { sets.push('completed_at = ?'); binds.push(b.status === 'completed' ? (prev.completed_at || now) : null); }
    stmts.push(env.DB.prepare(`UPDATE goals SET ${sets.join(', ')} WHERE id = ?`).bind(...binds, goalId));
  }
  if (Array.isArray(b.agents)) {
    stmts.push(env.DB.prepare('DELETE FROM goal_agents WHERE goal_id = ?').bind(goalId));
    for (const a of new Set(b.agents)) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO goal_agents (goal_id, agent_id) VALUES (?, ?)').bind(goalId, a));
    changes.agents = b.agents;
  }
  if (!stmts.length) throw new HttpError(400, 'Nessun campo da aggiornare');
  const action = b.status === 'cancelled' ? 'cancelled' : b.status === 'completed' ? 'completed' : 'updated';
  stmts.push(await history(env, goalId, who, action, changes));
  await env.DB.batch(stmts);
  const [g] = await loadGoals(env, { goalId });
  return json({ ok: true, goal: g });
}

/* POST /api/goals/:id/tasks {taskId} and DELETE — link/unlink an existing task (owner only). */
export async function linkTask(req, env, goalId, unlink = false, taskIdFromPath = null) {
  const who = await whoAmI(env, req);
  requireOwner(who);
  if (!(await env.DB.prepare('SELECT 1 FROM goals WHERE id = ?').bind(goalId).first())) throw new HttpError(404, 'Obiettivo non trovato');
  const taskId = taskIdFromPath || id((await readJson(req)).taskId, 'taskId', { required: true });
  const t = await env.DB.prepare('SELECT id, goal_id FROM tasks WHERE id = ?').bind(taskId).first();
  if (!t) throw new HttpError(404, 'Task non trovato');
  if (unlink && t.goal_id !== goalId) throw new HttpError(400, 'Il task non è collegato a questo obiettivo');
  await env.DB.batch([
    env.DB.prepare('UPDATE tasks SET goal_id = ? WHERE id = ?').bind(unlink ? null : goalId, taskId),
    await history(env, goalId, who, unlink ? 'task_unlinked' : 'task_linked', { taskId, previousGoal: t.goal_id }),
  ]);
  const [g] = await loadGoals(env, { goalId });
  return json({ ok: true, goal: g });
}

/* POST /api/goal-proposals — agents only propose. */
export async function proposeGoal(req, env) {
  const who = await whoAmI(env, req);
  if (who.kind !== 'agent') throw new HttpError(403, 'Le proposte arrivano dagli agenti; gli owner creano direttamente gli obiettivi');
  const b = await readJson(req);
  const title = str(b.title, 'title', 200, { required: true });
  const description = str(b.description, 'description', 4000);
  const office = oneOf(b.office || who.division, OFFICES, 'office');
  noSecrets(title, description);
  const pid = 'prop-' + crypto.randomUUID().slice(0, 10);
  await env.DB.prepare('INSERT INTO goal_proposals (id, office, title, description, proposed_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(pid, office, title, description, who.id, new Date().toISOString()).run();
  return json({ ok: true, id: pid, status: 'pending' }, 201);
}
/* POST /api/goal-proposals/:id/reject — owner */
export async function rejectProposal(req, env, pid) {
  const who = await whoAmI(env, req);
  requireOwner(who);
  const r = await env.DB.prepare("UPDATE goal_proposals SET status = 'rejected', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'").bind(who.id, new Date().toISOString(), pid).run();
  if (!r.meta.changes) throw new HttpError(404, 'Proposta non trovata o già decisa');
  return json({ ok: true });
}

/* ---------- Office Performance Center ---------- */
export async function performance(req, env) {
  const who = await whoAmI(env, req);
  const now = Date.now(), since = new Date(now - ACTIVE_HOURS * 36e5).toISOString();
  const [divs, agents, tasks, usage, thresholds] = await env.DB.batch([
    env.DB.prepare('SELECT id, name, director_agent_id, goal FROM divisions ORDER BY sort'),
    env.DB.prepare('SELECT id, name, division, connection, status, last_event_at FROM agents ORDER BY division, sort, id'),
    env.DB.prepare('SELECT id, agent_id, title, status, goal_id, progress FROM tasks'),
    env.DB.prepare('SELECT agent_id, unit, SUM(amount) AS total, COUNT(*) AS n FROM usage GROUP BY agent_id, unit'),
    env.DB.prepare('SELECT scope, scope_id, pct FROM usage_alert_thresholds'),
  ]);
  const goals = await loadGoals(env, {});
  const divOfAgent = Object.fromEntries(agents.results.map((a) => [a.id, a.division]));
  const open = (s) => ['running', 'queued', 'stuck'].includes(s);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9à-ÿ]+/g, ' ').trim();
  /* deterministic duplicate detection: open tasks with the same normalized title on 2+ different agents */
  const byTitle = {};
  for (const t of tasks.results) if (open(t.status) || t.status === 'done') { const k = norm(t.title); if (k) (byTitle[k] = byTitle[k] || []).push(t); }
  const duplicates = Object.values(byTitle).filter((l) => new Set(l.map((t) => t.agent_id)).size > 1)
    .map((l) => ({ title: l[0].title, agents: [...new Set(l.map((t) => t.agent_id))], tasks: l.map((t) => ({ id: t.id, agentId: t.agent_id, status: t.status })) }));
  const agentRows = agents.results.map((a) => {
    const ts = tasks.results.filter((t) => t.agent_id === a.id);
    const done = ts.filter((t) => t.status === 'done').length, counted = ts.filter((t) => !['cancelled', 'archived'].includes(t.status)).length;
    const u = usage.results.filter((x) => x.agent_id === a.id);
    return {
      id: a.id, name: a.name, division: a.division, connection: a.connection, status: a.status, lastEventAt: a.last_event_at,
      active: !!(a.last_event_at && a.last_event_at >= since),
      tasksOpen: ts.filter((t) => open(t.status)).length, tasksDone: done,
      efficiencyPct: counted ? Math.round((done / counted) * 100) : null,   // task chiusi / task registrati
      usage: u.length ? u.map((x) => ({ unit: x.unit, total: x.total, n: x.n })) : null,
    };
  });
  const offices = divs.results.map((d) => {
    const ag = agentRows.filter((a) => a.division === d.id);
    const gs = goals.filter((g) => g.office === d.id);
    const done = ag.reduce((s, a) => s + a.tasksDone, 0), opn = ag.reduce((s, a) => s + a.tasksOpen, 0);
    const gp = gs.filter((g) => g.progress.pct != null && g.status !== 'cancelled');
    return {
      id: d.id, name: d.name, directorId: d.director_agent_id, goal: d.goal,
      agentsTotal: ag.length, agentsActive: ag.filter((a) => a.active).length, agentsNotConnected: ag.filter((a) => a.connection === 'not_connected').length,
      tasksOpen: opn, tasksDone: done,
      goalsTotal: gs.length, goalsCompleted: gs.filter((g) => g.status === 'completed').length, goalsOverdue: gs.filter((g) => g.overdue).length, goalsBlocked: gs.filter((g) => g.blocked).length,
      goalsProgressPct: gp.length ? Math.round(gp.reduce((s, g) => s + g.progress.pct, 0) / gp.length) : null,
      health: gs.some((g) => g.overdue || g.blocked) || ag.some((a) => a.status === 'stuck') ? 'attenzione' : 'ok',
    };
  });
  const shared = goals.filter((g) => g.office === 'shared');
  const usageTotal = usage.results.reduce((s, x) => s + x.total, 0);
  return json({
    ok: true, who: { kind: who.kind, id: who.id }, generatedAt: new Date(now).toISOString(), activeWindowHours: ACTIVE_HOURS,
    offices,
    sharedGoals: { total: shared.length, completed: shared.filter((g) => g.status === 'completed').length, overdue: shared.filter((g) => g.overdue).length },
    goals: { total: goals.length, completed: goals.filter((g) => g.status === 'completed').length, inProgress: goals.filter((g) => g.status === 'in_progress').length, overdue: goals.filter((g) => g.overdue).length, blocked: goals.filter((g) => g.blocked).length },
    tasks: { open: tasks.results.filter((t) => open(t.status)).length, done: tasks.results.filter((t) => t.status === 'done').length },
    agents: agentRows,
    duplicates,
    usage: { reported: usage.results.length > 0, total: usage.results.length ? usageTotal : null, rows: usage.results, thresholds: thresholds.results, note: 'Solo visibilità e soglie di avviso: nessun limite e nessun blocco.' },
  });
}

/* PUT /api/usage-thresholds {scope, scopeId, pct|null} — owner only. Warning only. */
export async function putThreshold(req, env) {
  const who = await whoAmI(env, req);
  requireOwner(who);
  const b = await readJson(req);
  const scope = oneOf(b.scope, ['agent', 'division'], 'scope');
  const scopeId = id(b.scopeId, 'scopeId', { required: true });
  if (b.pct == null) { await env.DB.prepare('DELETE FROM usage_alert_thresholds WHERE scope = ? AND scope_id = ?').bind(scope, scopeId).run(); return json({ ok: true, removed: true }); }
  const pct = Number(b.pct);
  if (!(pct > 0 && pct <= 100)) throw new HttpError(400, 'pct deve essere tra 0 e 100');
  await env.DB.prepare('INSERT INTO usage_alert_thresholds (scope, scope_id, pct, set_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(scope, scope_id) DO UPDATE SET pct = excluded.pct, set_by = excluded.set_by, updated_at = excluded.updated_at')
    .bind(scope, scopeId, pct, who.id, new Date().toISOString()).run();
  return json({ ok: true });
}
