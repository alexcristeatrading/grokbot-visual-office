-- Office Goals + Office Performance Center (staging first). ADDITIVE ONLY: no DROP, no rewrite of existing rows.
CREATE TABLE goals (
  id               TEXT PRIMARY KEY,
  title            TEXT NOT NULL,
  description      TEXT,
  office           TEXT NOT NULL CHECK (office IN ('my-office','friend-office','shared')),
  lead_agent_id    TEXT REFERENCES agents(id),
  priority         TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','critical')),
  status           TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','on_hold','completed','cancelled')),
  start_at         TEXT,
  due_at           TEXT,
  expected_result  TEXT,
  actual_result    TEXT,
  blockers         TEXT,
  project          TEXT REFERENCES projects(id),
  parent_goal_id   TEXT REFERENCES goals(id),
  created_by       TEXT NOT NULL,
  created_by_kind  TEXT NOT NULL CHECK (created_by_kind IN ('owner','agent')),
  updated_by       TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  completed_at     TEXT
);
CREATE INDEX goals_office ON goals(office, status);
CREATE TABLE goal_agents (
  goal_id  TEXT NOT NULL REFERENCES goals(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  PRIMARY KEY (goal_id, agent_id)
);
-- Append-only history: who created, changed, completed a goal.
CREATE TABLE goal_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id     TEXT NOT NULL REFERENCES goals(id),
  at          TEXT NOT NULL,
  actor       TEXT NOT NULL,
  actor_kind  TEXT NOT NULL CHECK (actor_kind IN ('owner','agent','system')),
  action      TEXT NOT NULL,
  detail_json TEXT
);
CREATE INDEX goal_history_goal ON goal_history(goal_id, at);
CREATE TRIGGER goal_history_no_update BEFORE UPDATE ON goal_history BEGIN SELECT RAISE(ABORT, 'goal_history is append-only'); END;
CREATE TRIGGER goal_history_no_delete BEFORE DELETE ON goal_history BEGIN SELECT RAISE(ABORT, 'goal_history is append-only'); END;
-- Agents may only PROPOSE a goal; an owner accepts (creates the goal) or rejects.
CREATE TABLE goal_proposals (
  id           TEXT PRIMARY KEY,
  office       TEXT NOT NULL CHECK (office IN ('my-office','friend-office','shared')),
  title        TEXT NOT NULL,
  description  TEXT,
  proposed_by  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  goal_id      TEXT REFERENCES goals(id),
  decided_by   TEXT,
  decided_at   TEXT,
  created_at   TEXT NOT NULL
);
-- Tasks linked to a goal: the completion % of a goal is computed from these rows only.
ALTER TABLE tasks ADD COLUMN goal_id TEXT REFERENCES goals(id);
-- Warning thresholds (visibility only: nothing blocks or caps anything; Alex decided no spending limits, 2026-12-07).
CREATE TABLE usage_alert_thresholds (
  scope      TEXT NOT NULL CHECK (scope IN ('agent','division')),
  scope_id   TEXT NOT NULL,
  pct        REAL NOT NULL CHECK (pct > 0 AND pct <= 100),
  set_by     TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (scope, scope_id)
);
