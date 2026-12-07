-- Artifacts reported by agents (documents/files/links) and dashboard chat messages.
CREATE TABLE artifacts (
  id         TEXT PRIMARY KEY,
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  title      TEXT NOT NULL,
  url        TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'link',
  created_at TEXT NOT NULL
);
CREATE INDEX artifacts_agent ON artifacts(agent_id, created_at DESC);

CREATE TABLE messages (
  id                TEXT PRIMARY KEY,
  from_id           TEXT NOT NULL,
  from_name         TEXT,
  to_id             TEXT NOT NULL,
  text              TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  delivery_state    TEXT NOT NULL DEFAULT 'sending' CHECK (delivery_state IN ('sending','sent','failed')),
  delivered_at      TEXT,
  delivery_attempts INTEGER NOT NULL DEFAULT 0,
  last_error        TEXT
);
CREATE INDEX messages_created ON messages(created_at DESC);
