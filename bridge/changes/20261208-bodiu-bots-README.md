# Friend Office: rinomine + 2 nuovi bot (2026-12-08)

Applicato su staging e produzione l'8 dicembre 2026 (Alex: «fallo tu», «non chiedere ok. vai»).

- `ab-grokbot`: nome visualizzato Grok Bot -> SocioBot (id invariato)
- `ab-minialexbot`: nome visualizzato miniAlexBot -> ContentBot (id invariato)
- nuovi: `ab-joedispenzabot` (Joe Dispenza Bot, Team Mentalist), `ab-jewbot` (JewBot, Conti aziendali), division friend-office, connection not_connected

## Backup prima della modifica
- `/workspace/my-ai-company-backups/staging-before-bodiu-bots-20261208-015317.sql` (export sqlite3_cli_only, include FTS5)
- `/workspace/my-ai-company-backups/production-before-bodiu-bots-20261208-015317.sql`
- Bookmark Time Travel: `staging-before-bodiu-bots-20261208-015317.bookmark.txt`, `production-before-bodiu-bots-20261208-015317.bookmark.txt`

## Applicare (già fatto)
`cd bridge && npx wrangler d1 execute DB --env <staging|production> --remote --file changes/20261208-bodiu-bots-production.sql`
Token: `node scripts/friend-agents.mjs <staging|production>` (senza --rotate: non tocca i token esistenti).

## Rollback
`npx wrangler d1 execute DB --env <env> --remote --file changes/20261208-bodiu-bots-rollback.sql`
oppure Time Travel restore con il bookmark sopra (ripristina tutto il database a quel momento).
I file token dei 2 nuovi bot in `~/.config/my-ai-company/friend-agents/` si possono lasciare (inutili se le righe sono cancellate).
