-- My AI Company Data Bridge: initial schema (D1 / SQLite). All times are ISO-8601 UTC strings (toISOString()).
CREATE TABLE projects (
  id    TEXT PRIMARY KEY,
  name  TEXT NOT NULL,
  sort  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE agents (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  role                TEXT,
  color               TEXT,
  kind                TEXT NOT NULL DEFAULT 'ai' CHECK (kind IN ('ai','human')),
  seat                INTEGER,
  is_boss             INTEGER NOT NULL DEFAULT 0,
  status              TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('working','idle','stuck','waiting_approval','offline','done')),
  current_task        TEXT,
  project             TEXT REFERENCES projects(id),
  last_active         TEXT,
  last_event_at       TEXT,
  webhook_secret_name TEXT,
  sort                INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE tasks (
  id            TEXT PRIMARY KEY,
  agent_id      TEXT NOT NULL REFERENCES agents(id),
  title         TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('running','done','queued','stuck','cancelled','archived')),
  project       TEXT,
  progress      REAL CHECK (progress IS NULL OR (progress >= 0 AND progress <= 1)),
  note          TEXT,
  started_at    TEXT,
  updated_at    TEXT,
  done_at       TEXT,
  last_event_at TEXT
);
CREATE INDEX tasks_agent ON tasks(agent_id, status);

CREATE TABLE subtasks (
  task_id TEXT NOT NULL REFERENCES tasks(id),
  idx     INTEGER NOT NULL,
  title   TEXT NOT NULL,
  status  TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','running','done','stuck')),
  PRIMARY KEY (task_id, idx)
);

CREATE TABLE confirms (
  id           TEXT PRIMARY KEY,
  task_id      TEXT NOT NULL REFERENCES tasks(id),
  agent_id     TEXT NOT NULL REFERENCES agents(id),
  question     TEXT NOT NULL,
  options_json TEXT,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','answered')),
  created_at   TEXT NOT NULL
);
CREATE INDEX confirms_task ON confirms(task_id);

-- One answer per confirm. state: answered (stored, delivery pending or done) | seen | handled (acked by the agent)
-- | failed (webhook delivery failed; retried by the cron until max attempts, the user can also answer again).
CREATE TABLE answers (
  confirm_id        TEXT PRIMARY KEY REFERENCES confirms(id),
  text              TEXT NOT NULL,
  decision          TEXT NOT NULL CHECK (decision IN ('approve','reject','comment')),
  state             TEXT NOT NULL CHECK (state IN ('answered','seen','handled','failed')),
  answered_at       TEXT NOT NULL,
  answered_by       TEXT,
  delivered_at      TEXT,
  ack_at            TEXT,
  delivery_attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at   TEXT,
  last_error        TEXT
);

-- Append-only audit log of everything received (agent events, answers, acks). Dedup on event_id.
CREATE TABLE events (
  event_id     TEXT PRIMARY KEY,
  agent_id     TEXT,
  type         TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  at           TEXT NOT NULL,
  received_at  TEXT NOT NULL,
  applied      INTEGER NOT NULL DEFAULT 1,
  actor        TEXT
);
CREATE INDEX events_agent ON events(agent_id, received_at);
CREATE TRIGGER events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'events is append-only'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'events is append-only'); END;
