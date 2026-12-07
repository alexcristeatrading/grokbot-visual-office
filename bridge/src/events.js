import { HttpError, json, readJson, iso, str, id, AGENT_STATUSES, TASK_STATUSES, SUBTASK_STATUSES, EVENT_TYPES } from './util.js';
import { agentFromBearer, mayActFor } from './auth.js';

const FUTURE_SKEW_MS = 5 * 60e3;

/* POST /api/events — one state change from one agent.
   { eventId, agentId, at, type: status|task|progress|confirm|done|error,
     status?, currentTask?, project?, note?,
     task?: { id, title?, project?, status?, progress?, note?, subtasks?: [{title, status}] },
     confirm?: { id?, question, options? } }
   - eventId already seen -> 200 {duplicate:true}, nothing applied
   - older than the last event applied to the same agent / task -> logged with applied=0, state untouched (per agent / per task)
   - everything (audit log + state) is written in one D1 batch (a single transaction) */
export async function postEvent(req, env) {
  const agentRows = (await env.DB.prepare('SELECT id FROM agents').all()).results;
  const tokenAgent = await agentFromBearer(env, req, agentRows.map((r) => r.id));
  const b = await readJson(req);
  const eventId = id(b.eventId, 'eventId', { required: true });
  const agentId = id(b.agentId, 'agentId', { required: true });
  const type = b.type;
  if (!EVENT_TYPES.includes(type)) throw new HttpError(400, `type deve essere uno di: ${EVENT_TYPES.join(', ')}`);
  if (!agentRows.some((r) => r.id === agentId)) throw new HttpError(404, `Agente sconosciuto: ${agentId}`);
  if (!(await mayActFor(env, tokenAgent, agentId))) throw new HttpError(403, `Il token di ${tokenAgent} non può scrivere per ${agentId}`);

  const receivedAt = new Date().toISOString();
  const at = iso(b.at, 'at') || receivedAt;
  if (Date.parse(at) > Date.now() + FUTURE_SKEW_MS) throw new HttpError(400, 'at è nel futuro');

  const dup = await env.DB.prepare('SELECT 1 FROM events WHERE event_id = ?').bind(eventId).first();
  if (dup) return json({ ok: true, eventId, duplicate: true });

  const agent = await env.DB.prepare('SELECT * FROM agents WHERE id = ?').bind(agentId).first();

  // ---- validate the payload
  let status = b.status != null ? b.status : undefined;
  if (status !== undefined && !AGENT_STATUSES.includes(status)) throw new HttpError(400, `status deve essere uno di: ${AGENT_STATUSES.join(', ')}`);
  const project = b.project !== undefined ? id(b.project, 'project') : undefined;
  const t = b.task == null ? null : b.task;
  if (t !== null && (typeof t !== 'object' || Array.isArray(t))) throw new HttpError(400, 'task deve essere un oggetto');
  const taskId = t ? id(t.id, 'task.id', { required: true }) : null;
  if (['progress', 'confirm', 'done'].includes(type) && !taskId) throw new HttpError(400, `type=${type} richiede task.id`);
  const projIds = new Set((await env.DB.prepare('SELECT id FROM projects').all()).results.map((r) => r.id));
  if (project && !projIds.has(project)) throw new HttpError(400, `Progetto sconosciuto: ${project}`);

  let task = null, newTask = null;
  if (taskId) {
    task = await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(taskId).first();
    if (task && task.agent_id !== agentId) throw new HttpError(409, `Il task ${taskId} appartiene a ${task.agent_id}`);
    const title = str(t.title, 'task.title', 200);
    if (!task && !title) throw new HttpError(422, `Task ${taskId} sconosciuto: crealo prima con un titolo (office status ... --task ${taskId} "Titolo")`);
    let tStatus = t.status != null ? t.status : undefined;
    if (tStatus !== undefined && !TASK_STATUSES.includes(tStatus)) throw new HttpError(400, `task.status deve essere uno di: ${TASK_STATUSES.join(', ')}`);
    if (type === 'done') tStatus = 'done';
    if (type === 'error') tStatus = 'stuck';
    let progress = t.progress !== undefined ? t.progress : undefined;
    if (progress !== undefined && progress !== null && (typeof progress !== 'number' || !(progress >= 0 && progress <= 1))) throw new HttpError(400, 'task.progress deve essere un numero tra 0 e 1');
    if (type === 'progress' && (progress === undefined || progress === null)) throw new HttpError(400, 'type=progress richiede task.progress');
    if (type === 'done' && progress === undefined) progress = 1;
    const tProject = t.project !== undefined ? id(t.project, 'task.project') : undefined;
    if (tProject && !projIds.has(tProject)) throw new HttpError(400, `Progetto sconosciuto: ${tProject}`);
    const note = t.note !== undefined ? str(t.note, 'task.note', 1000) : (type === 'error' && b.note !== undefined ? str(b.note, 'note', 1000) : undefined);
    let subtasks;
    if (t.subtasks !== undefined) {
      if (!Array.isArray(t.subtasks) || t.subtasks.length > 50) throw new HttpError(400, 'task.subtasks deve essere una lista (max 50)');
      subtasks = t.subtasks.map((s, i) => {
        const st = s && s.status != null ? s.status : 'todo';
        if (!SUBTASK_STATUSES.includes(st)) throw new HttpError(400, `subtasks[${i}].status non valido`);
        return { title: str(s && s.title, `subtasks[${i}].title`, 200, { required: true }), status: st };
      });
    }
    const status0 = tStatus !== undefined ? tStatus : task ? task.status : 'running';
    newTask = {
      id: taskId,
      title: title || task.title,
      status: status0,
      project: tProject !== undefined ? tProject : task ? task.project : (project !== undefined ? project : agent.project),
      progress: progress !== undefined ? progress : task ? task.progress : null,
      note: note !== undefined ? note : task ? task.note : null,
      started_at: (task && task.started_at) || (status0 === 'running' || status0 === 'done' || status0 === 'stuck' ? at : null),
      updated_at: at,
      done_at: status0 === 'done' ? (task && task.status === 'done' && task.done_at ? task.done_at : at) : null,
      subtasks,
    };
  }

  let confirm = null;
  if (type === 'confirm') {
    const c = b.confirm || {};
    const question = str(c.question, 'confirm.question', 1000, { required: true });
    const cid = id(c.id, 'confirm.id') || `${taskId}-c${crypto.randomUUID().slice(0, 8)}`;
    const prev = await env.DB.prepare('SELECT agent_id, task_id FROM confirms WHERE id = ?').bind(cid).first();
    if (prev && (prev.agent_id !== agentId || prev.task_id !== taskId)) throw new HttpError(409, `confirm.id ${cid} già usato`);
    const options = Array.isArray(c.options) ? c.options.slice(0, 5).map((o, i) => str(o, `confirm.options[${i}]`, 50, { required: true })) : ['Approva', 'Rifiuta'];
    confirm = { id: cid, question, options, exists: !!prev };
  }

  let artifact = null;
  if (type === 'artifact') {
    const ar = b.artifact || {};
    const title = str(ar.title || b.title, 'artifact.title', 200, { required: true });
    const url = str(ar.url || b.url, 'artifact.url', 2000, { required: true });
    if (!/^https?:\/\//i.test(url)) throw new HttpError(400, 'artifact.url deve essere http(s)');
    if (env.ENVIRONMENT !== 'development' && !/^https:\/\//i.test(url)) throw new HttpError(400, 'artifact.url deve essere https');
    const kind = str(ar.kind || b.kind, 'artifact.kind', 40) || 'link';
    const aid = id(ar.id || b.artifactId, 'artifact.id') || ('art-' + crypto.randomUUID().slice(0, 10));
    artifact = { id: aid, title, url, kind };
  }

  // ---- agent fields (defaults by event type)
  if (status === undefined) {
    status = { done: 'idle', error: 'stuck', confirm: 'waiting_approval' }[type];
    if (status === undefined && newTask && newTask.status === 'running') status = 'working';
  }
  let currentTask = b.currentTask !== undefined ? str(b.currentTask, 'currentTask', 200) : undefined;
  if (currentTask === undefined) {
    if (status === 'idle' || status === 'offline' || status === 'done') currentTask = null;
    else if (newTask && newTask.status !== 'done') currentTask = newTask.title;
  }

  // ---- ordering
  const staleAgent = !!(agent.last_event_at && at < agent.last_event_at);
  const staleTask = !!(task && task.last_event_at && at < task.last_event_at);
  const stmts = [];
  const applied = { agent: false, task: false, confirm: false };

  if (newTask && !staleTask) {
    applied.task = true;
    stmts.push(env.DB.prepare(`INSERT INTO tasks (id, agent_id, title, status, project, progress, note, started_at, updated_at, done_at, last_event_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
      ON CONFLICT(id) DO UPDATE SET title=?3, status=?4, project=?5, progress=?6, note=?7, started_at=?8, updated_at=?9, done_at=?10, last_event_at=?11`)
      .bind(newTask.id, agentId, newTask.title, newTask.status, newTask.project, newTask.progress, newTask.note, newTask.started_at, newTask.updated_at, newTask.done_at, at));
    if (newTask.subtasks) {
      stmts.push(env.DB.prepare('DELETE FROM subtasks WHERE task_id = ?').bind(taskId));
      newTask.subtasks.forEach((s, i) => stmts.push(env.DB.prepare('INSERT INTO subtasks (task_id, idx, title, status) VALUES (?, ?, ?, ?)').bind(taskId, i, s.title, s.status)));
    }
  }
  if (confirm && !confirm.exists && (task || applied.task)) {
    applied.confirm = true;
    stmts.push(env.DB.prepare('INSERT INTO confirms (id, task_id, agent_id, question, options_json, status, created_at) VALUES (?, ?, ?, ?, ?, \'pending\', ?)')
      .bind(confirm.id, taskId, agentId, confirm.question, JSON.stringify(confirm.options), at));
  }
  if (artifact && !staleAgent) {
    stmts.push(env.DB.prepare(`INSERT INTO artifacts (id, agent_id, title, url, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title, url=excluded.url, kind=excluded.kind`).bind(artifact.id, agentId, artifact.title, artifact.url, artifact.kind, at));
  }
  if (!staleAgent) {
    applied.agent = true;
    stmts.push(env.DB.prepare(`UPDATE agents SET status = COALESCE(?2, status), current_task = CASE WHEN ?3 = 1 THEN ?4 ELSE current_task END,
      project = COALESCE(?5, project), last_active = ?6, last_event_at = ?6, connection = 'connected' WHERE id = ?1`)
      .bind(agentId, status ?? null, currentTask !== undefined ? 1 : 0, currentTask ?? null, project ?? null, at));
  }
  const anyApplied = applied.agent || applied.task || applied.confirm;
  // audit log first in the batch: a concurrent duplicate fails the whole transaction on the primary key
  stmts.unshift(env.DB.prepare('INSERT INTO events (event_id, agent_id, type, payload_json, at, received_at, applied, actor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(eventId, agentId, type, JSON.stringify(b), at, receivedAt, anyApplied ? 1 : 0, 'token:' + tokenAgent));
  try { await env.DB.batch(stmts); }
  catch (e) {
    if (/UNIQUE constraint failed: events\.event_id/i.test(String(e && e.message))) return json({ ok: true, eventId, duplicate: true });
    throw e;
  }
  return json({ ok: true, eventId, applied, stale: { agent: staleAgent, task: staleTask }, confirmId: confirm ? confirm.id : undefined, artifactId: artifact ? artifact.id : undefined });
}
