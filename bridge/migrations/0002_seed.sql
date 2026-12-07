-- Seed: office structure only (real state on 2026-12-07: the 8 specialist agents exist as Grok Bot agents,
-- nothing is assigned yet). No tasks, no progress, no fake activity. Agents report their own state via the CLI.
INSERT OR IGNORE INTO projects (id, name, sort) VALUES
  ('ai-company',       'Infrastruttura AI Company',  1),
  ('trading-journal',  'Trading Journal · Sviluppo', 2),
  ('saas',             'SaaS e Licenze',             3),
  ('marketing-launch', 'Marketing Launch',           4),
  ('personal',         'Personale',                  5);

INSERT OR IGNORE INTO agents (id, name, role, color, kind, seat, is_boss, status, project, webhook_secret_name, sort) VALUES
  ('director',   'Socio Supremo', 'Director · AI Manager',        '#f5c542', 'ai', NULL, 1, 'idle', 'ai-company',       'WEBHOOK_DIRECTOR',   0),
  ('developer',  'Developer',     'Senior Full-Stack Developer',  '#4fa3ff', 'ai', 1,    0, 'idle', 'trading-journal',  'WEBHOOK_DEVELOPER',  1),
  ('inspector',  'Inspector',     'QA & Security',                '#ff6b6b', 'ai', 2,    0, 'idle', 'trading-journal',  'WEBHOOK_INSPECTOR',  2),
  ('trader',     'Trader',        'Trading Performance Analyst',  '#2ecc71', 'ai', 3,    0, 'idle', 'trading-journal',  'WEBHOOK_TRADER',     3),
  ('creative',   'Creative',      'Creative Director',            '#c77dff', 'ai', 4,    0, 'idle', 'marketing-launch', 'WEBHOOK_CREATIVE',   4),
  ('marketing',  'Marketing',     'Head of Marketing',            '#ff9f43', 'ai', 5,    0, 'idle', 'marketing-launch', 'WEBHOOK_MARKETING',  5),
  ('licensing',  'Licensing',     'SaaS Product Architect',       '#00c2c7', 'ai', 6,    0, 'idle', 'saas',             'WEBHOOK_LICENSING',  6),
  ('strategist', 'Strategist',    'Business Development',         '#8395a7', 'ai', 7,    0, 'idle', 'saas',             'WEBHOOK_STRATEGIST', 7),
  ('assistant',  'Assistant',     'Personal Executive Assistant', '#f78fb3', 'ai', 8,    0, 'idle', 'personal',         'WEBHOOK_ASSISTANT',  8);
