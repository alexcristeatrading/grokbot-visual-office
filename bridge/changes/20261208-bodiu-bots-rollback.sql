-- Rollback of bridge/changes/20261208-bodiu-bots-production.sql (Friend Office: old names back, 2 new agents removed).
-- Only safe if the 2 new agents have no tasks/events/messages/usage/knowledge referencing them (foreign keys).
-- Otherwise use Time Travel: restore the bookmark taken before the change
--   production: 00000022-000003f2-0000513b-870671e6bbd91cde1794ff3b1cdfaadd
--   staging:    00000086-00000000-0000513b-1311a226148e711b66b19546bb17811a
--   npx wrangler d1 time-travel restore DB --env <env> --bookmark=<bookmark>
UPDATE agents SET name = 'Grok Bot'     WHERE id = 'ab-grokbot'     AND division = 'friend-office';
UPDATE agents SET name = 'miniAlexBot'  WHERE id = 'ab-minialexbot' AND division = 'friend-office';
DELETE FROM agents WHERE id IN ('ab-joedispenzabot', 'ab-jewbot') AND division = 'friend-office';
