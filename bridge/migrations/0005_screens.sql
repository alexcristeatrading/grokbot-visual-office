-- Live screen previews: ONLY the latest JPEG frame per agent is stored (no history), plus the display mapping reported by the box uploader.
CREATE TABLE screens (
  agent_id     TEXT PRIMARY KEY REFERENCES agents(id),
  image_b64    TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  width        INTEGER,
  height       INTEGER,
  bytes        INTEGER,
  display      TEXT,
  source       TEXT,
  captured_at  TEXT NOT NULL,
  received_at  TEXT NOT NULL
);
-- agent -> X display on the box, with the evidence the mapping rests on (never a guess)
CREATE TABLE screen_map (
  agent_id   TEXT PRIMARY KEY,
  display    TEXT NOT NULL,
  source     TEXT NOT NULL,
  claimed_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE screen_state (k TEXT PRIMARY KEY, v TEXT NOT NULL);
