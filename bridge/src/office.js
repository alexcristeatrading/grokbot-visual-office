/* GET /office.json — Grokbot Visual Office schema v1 (schema/office.schema.json), built from D1.
   Only schema properties are emitted. Derived rule (documented in README_IT.md): an agent declared `working`
   with no event for STALE_HOURS (default 2) is shown as `stuck` with the reason in currentTask. */
const MAX_TASKS_PER_AGENT = 40;
const DONE_DAYS = 30;

export async function buildOffice(env, now = Date.now()) {
  const staleMs = (+env.STALE_HOURS || 2) * 36e5;
  const since = new Date(now - DONE_DAYS * 864e5).toISOString();
  const [projects, agents, tasks, subtasks, confirms, last, meta, artifacts, divisions, owners, usage] = await env.DB.batch([
    env.DB.prepare('SELECT id, name, division FROM projects ORDER BY sort, id'),
    env.DB.prepare('SELECT * FROM agents ORDER BY sort, id'),
    env.DB.prepare(`SELECT * FROM tasks WHERE status IN ('running','queued','stuck') OR COALESCE(done_at, updated_at, '') >= ?
                    ORDER BY COALESCE(updated_at, started_at, '') DESC`).bind(since),
    env.DB.prepare('SELECT task_id, idx, title, status FROM subtasks ORDER BY task_id, idx'),
    env.DB.prepare('SELECT c.id, c.task_id, c.question, c.status, a.confirm_id AS has_answer FROM confirms c LEFT JOIN answers a ON a.confirm_id = c.id ORDER BY c.created_at, c.id'),
    env.DB.prepare('SELECT MAX(received_at) AS t FROM events'),
    env.DB.prepare("SELECT name FROM office_meta WHERE id = 'office'"),
    env.DB.prepare('SELECT id, agent_id, title, url, kind, created_at FROM artifacts ORDER BY created_at DESC'),
    env.DB.prepare('SELECT id, name, director_agent_id, goal, owner_id FROM divisions ORDER BY sort, id'),
    env.DB.prepare('SELECT id, name, division_id, role FROM owners ORDER BY sort, id'),
    env.DB.prepare('SELECT agent_id, unit, SUM(amount) AS total, COUNT(*) AS n, MAX(at) AS last FROM usage GROUP BY agent_id, unit'),
  ]);
  const pName = Object.fromEntries(projects.results.map((p) => [p.id, p.name]));
  const subsBy = {}, confBy = {};
  subtasks.results.forEach((s) => (subsBy[s.task_id] = subsBy[s.task_id] || []).push({ title: s.title, status: s.status }));
  /* A confirm answered through the bridge stays `pending` here: the dashboard overlays the answer state
     (answered / seen / handled / failed) from GET /api/answers, as src/replies.js expects ("server is authoritative"),
     so the panel can show "Vista dall'agente" / "Eseguita" / "Invio non riuscito". */
  confirms.results.forEach((c) => (confBy[c.task_id] = confBy[c.task_id] || []).push({ id: c.id, question: c.question, status: c.has_answer ? 'pending' : c.status }));
  const tasksBy = {};
  tasks.results.forEach((t) => {
    const list = (tasksBy[t.agent_id] = tasksBy[t.agent_id] || []);
    if (list.length >= MAX_TASKS_PER_AGENT) return;
    list.push({
      id: t.id, title: t.title, status: t.status,
      project: t.project ?? null, projectName: t.project ? pName[t.project] ?? null : null,
      startedAt: t.started_at ?? null, updatedAt: t.updated_at ?? null, doneAt: t.done_at ?? null,
      progress: t.progress ?? null, note: t.note ?? null,
      subtasks: subsBy[t.id] || [], confirms: confBy[t.id] || [],
    });
  });
  const out = {
    schemaVersion: 1,
    office: { name: (meta.results[0] && meta.results[0].name) || env.OFFICE_NAME || 'Ufficio del Socio Supremo Alex' },
    projects: projects.results.map((p) => ({ id: p.id, name: p.name, division: p.division ?? null })),
    /* Unified AI Office: divisions with their own director and objective, owners (all admins), reported consumption (visibility only). */
    divisions: divisions.results.map((d) => ({ id: d.id, name: d.name, directorId: d.director_agent_id, goal: d.goal, ownerId: d.owner_id })),
    owners: owners.results.map((o) => ({ id: o.id, name: o.name, division: o.division_id, role: o.role })),
    usage: usage.results.map((u) => ({ agentId: u.agent_id, unit: u.unit, total: u.total, entries: u.n, lastAt: u.last })),
    agents: agents.results.map((a) => {
      let status = a.status, currentTask = a.current_task ?? null;
      if (status === 'working' && a.last_active && now - Date.parse(a.last_active) > staleMs) {
        status = 'stuck';
        currentTask = (currentTask ? currentTask + ' · ' : '') + `Nessun aggiornamento da ${Math.round(staleMs / 36e5)} h`;
      }
      const o = { id: a.id, name: a.name };
      if (a.role) o.role = a.role;
      if (a.color) o.color = a.color;
      o.kind = a.kind === 'human' ? 'human' : 'ai';
      if (a.is_boss) o.isBoss = true;
      if (a.seat != null) o.seat = a.seat;
      const arts = (artifacts.results || []).filter((x) => x.agent_id === a.id).slice(0, 40).map((x) => ({ id: x.id, title: x.title, url: x.url, kind: x.kind, createdAt: x.created_at }));
      o.division = a.division || 'my-office';
      if (a.connection === 'not_connected') o.connection = 'not_connected';
      if (a.skills) o.skills = a.skills;
      Object.assign(o, { status, currentTask, project: a.project ?? null, lastActive: a.last_active ?? null, tasks: tasksBy[a.id] || [], artifacts: arts });
      return o;
    }),
  };
  const t = last.results[0] && last.results[0].t;
  if (t) out.office.updatedAt = t;
  return out;
}
