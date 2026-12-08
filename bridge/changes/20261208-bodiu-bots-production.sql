-- Friend Office (Bodiu): rename + 2 new agents. Idempotent.
UPDATE agents SET name = 'SocioBot'   WHERE id = 'ab-grokbot'     AND division = 'friend-office';
UPDATE agents SET name = 'ContentBot' WHERE id = 'ab-minialexbot' AND division = 'friend-office';
INSERT OR IGNORE INTO agents (id, name, role, color, kind, seat, is_boss, status, project, webhook_secret_name, sort, division, connection, skills) VALUES
  ('ab-joedispenzabot', 'Joe Dispenza Bot', 'Team Mentalist',     '#9b8cff', 'ai', 3, 0, 'offline', NULL, NULL, 103, 'friend-office', 'not_connected', 'Team Mentalist'),
  ('ab-jewbot',         'JewBot',           'Conti aziendali',    '#f2c14e', 'ai', 4, 0, 'offline', NULL, NULL, 104, 'friend-office', 'not_connected', 'conti aziendali');
