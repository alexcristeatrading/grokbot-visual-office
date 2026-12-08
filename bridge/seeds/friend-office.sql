-- Friend Office (Alex Bodiu) — applied per environment with:
--   npx wrangler d1 execute DB --env staging --remote --file seeds/friend-office.sql
-- Originally the 3 agents Alex Sensei asked to register (2026-12-07): Grok Bot (director), miniAlexBot, AgencyBot.
-- 2026-12-08 (Alex approved): displayed names ab-grokbot -> 'SocioBot', ab-minialexbot -> 'ContentBot' (ids unchanged),
-- plus 2 new agents requested by Alex Bodiu: Joe Dispenza Bot (ab-joedispenzabot) and JewBot (ab-jewbot).
-- INSERT OR IGNORE never renames existing rows, so the UPDATEs below apply the new names.
-- Alex Bodiu consented to share objectives and project progress only: names and role titles here, no personal data.
-- The agents have no live connection yet: status 'offline' + connection 'not_connected' (shown as "Non collegato").
-- Tokens are set separately by scripts/friend-agents.mjs (hash only). Idempotent.
INSERT OR IGNORE INTO divisions (id, name, director_agent_id, goal, owner_id, sort) VALUES
  ('friend-office', 'Friend Office', 'ab-grokbot', 'Sviluppo dell''applicazione', 'alex-bodiu', 2);
INSERT OR IGNORE INTO owners (id, name, division_id, role, sort) VALUES ('alex-bodiu', 'Alex Bodiu', 'friend-office', 'admin', 2);
INSERT OR IGNORE INTO projects (id, name, sort, division) VALUES
  ('fo-coordinamento', 'Friend Office · Coordinamento', 10, 'friend-office'),
  ('fo-minialex',      'miniAlex · Grafica e usabilità', 11, 'friend-office'),
  ('fo-reelhavn',      'Reelhavn · Agenzia video',       12, 'friend-office'),
  ('hq-comuni',        'Unified AI HQ · Progetti comuni', 20, NULL);
INSERT OR IGNORE INTO agents (id, name, role, color, kind, seat, is_boss, status, project, webhook_secret_name, sort, division, connection, skills) VALUES
  ('ab-grokbot',     'SocioBot',    'AI Director · Caporeparto e coordinatore', '#e2b24c', 'ai', NULL, 1, 'offline', 'fo-coordinamento', NULL, 100, 'friend-office', 'not_connected', 'obiettivi giornalieri, Bacheca dei soci, approvazioni, consumo crediti'),
  ('ab-minialexbot', 'ContentBot', 'Grafica e usabilità di miniAlex',          '#5ad1a0', 'ai', 1,    0, 'offline', 'fo-minialex',      NULL, 101, 'friend-office', 'not_connected', 'grafica, usabilità'),
  ('ab-agencybot',   'AgencyBot',   'Agenzia video Reelhavn',                   '#ff7ab6', 'ai', 2,    0, 'offline', 'fo-reelhavn',      NULL, 102, 'friend-office', 'not_connected', 'clienti e montatori video (contatti solo con ok di Alex Bodiu)'),
  ('ab-joedispenzabot','Joe Dispenza Bot','Team Mentalist',                          '#9b8cff', 'ai', 3,    0, 'offline', NULL,               NULL, 103, 'friend-office', 'not_connected', 'Team Mentalist'),
  ('ab-jewbot',        'JewBot',          'Conti aziendali',                         '#f2c14e', 'ai', 4,    0, 'offline', NULL,               NULL, 104, 'friend-office', 'not_connected', 'conti aziendali');
-- Names on databases where the 3 original rows already exist (INSERT OR IGNORE above is a no-op there).
UPDATE agents SET name = 'SocioBot'   WHERE id = 'ab-grokbot'     AND division = 'friend-office';
UPDATE agents SET name = 'ContentBot' WHERE id = 'ab-minialexbot' AND division = 'friend-office';
INSERT OR IGNORE INTO project_members (project_id, agent_id) VALUES
  ('hq-comuni', 'director'), ('hq-comuni', 'ab-grokbot');
