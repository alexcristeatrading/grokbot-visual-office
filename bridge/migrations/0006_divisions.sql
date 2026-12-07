-- Phase 1 (Unified AI Office): divisions, owners, division-aware registry, shared projects, knowledge base (FTS5),
-- consumption log (visibility only: no budgets, no limits). ADDITIVE ONLY: no DROP, no data rewrite of existing rows.
-- Friend Office rows (division, its owner, its agents) are NOT seeded here: they live in seeds/ and are applied per environment.
CREATE TABLE divisions (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  director_agent_id TEXT,
  goal              TEXT,
  owner_id          TEXT,
  sort              INTEGER NOT NULL DEFAULT 0
);
-- Human owners of the shared ecosystem. Every owner is an admin with the same rights (decided by Alex Sensei, 2026-12-07).
CREATE TABLE owners (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  division_id TEXT,
  email       TEXT,             -- comma-separated, set per environment (never in git); names who answered an approval
  role        TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin')),
  sort        INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO divisions (id, name, director_agent_id, goal, owner_id, sort) VALUES
  ('my-office', 'My Office', 'director', 'Sviluppo del sito', 'alex-sensei', 1);
INSERT OR IGNORE INTO owners (id, name, division_id, role, sort) VALUES ('alex-sensei', 'Alex Sensei', 'my-office', 'admin', 1);

-- Registry: every agent belongs to exactly one division. connection = has the agent ever reported with its own token.
ALTER TABLE agents ADD COLUMN division TEXT NOT NULL DEFAULT 'my-office';
ALTER TABLE agents ADD COLUMN connection TEXT NOT NULL DEFAULT 'connected' CHECK (connection IN ('connected','not_connected'));
ALTER TABLE agents ADD COLUMN skills TEXT;
-- SHA-256 (hex) of the agent's bearer token. Used for agents registered at runtime (Friend Office); never the token itself.
ALTER TABLE agents ADD COLUMN token_hash TEXT;

-- Projects: division NULL = shared project (Unified AI HQ); otherwise it belongs to that division's objective.
ALTER TABLE projects ADD COLUMN division TEXT;
CREATE TABLE project_members (
  project_id TEXT NOT NULL REFERENCES projects(id),
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  PRIMARY KEY (project_id, agent_id)
);

-- Shared knowledge base. Each change is a new row in knowledge_versions (history), knowledge holds the current version.
CREATE TABLE knowledge (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('objective','progress','report','analysis','decision','procedure','solution','doc','product')),
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  division   TEXT NOT NULL,
  project    TEXT,
  tags       TEXT,
  version    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX knowledge_updated ON knowledge(updated_at DESC);
CREATE TABLE knowledge_versions (
  knowledge_id TEXT NOT NULL REFERENCES knowledge(id),
  version      INTEGER NOT NULL,
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  agent_id     TEXT NOT NULL,
  at           TEXT NOT NULL,
  PRIMARY KEY (knowledge_id, version)
);
CREATE TABLE knowledge_links (
  from_id TEXT NOT NULL,
  to_type TEXT NOT NULL CHECK (to_type IN ('knowledge','task','project')),
  to_id   TEXT NOT NULL,
  PRIMARY KEY (from_id, to_type, to_id)
);
CREATE VIRTUAL TABLE knowledge_fts USING fts5(kid UNINDEXED, title, body, tokenize = 'unicode61 remove_diacritics 2');
CREATE TRIGGER knowledge_ai AFTER INSERT ON knowledge BEGIN
  INSERT INTO knowledge_fts (kid, title, body) VALUES (new.id, new.title, new.body);
END;
CREATE TRIGGER knowledge_au AFTER UPDATE OF title, body ON knowledge BEGIN
  DELETE FROM knowledge_fts WHERE kid = old.id;
  INSERT INTO knowledge_fts (kid, title, body) VALUES (new.id, new.title, new.body);
END;

-- Consumption reported by agents or owners. Visibility only: nothing reads this table to block or cap anything.
CREATE TABLE usage (
  id       TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  project  TEXT,
  amount   REAL NOT NULL CHECK (amount >= 0),
  unit     TEXT NOT NULL DEFAULT 'crediti',
  source   TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
CREATE INDEX usage_agent ON usage(agent_id, at);
