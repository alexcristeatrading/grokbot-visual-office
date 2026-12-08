# Unified AI Office — fase 1 (solo staging)

Stato al 7 dicembre 2026 (Europe/Rome). Fase 1 pubblicata su staging e, con l'ok esplicito di Alex Sensei, anche in produzione (`ufficio`, ore 20:03–20:10).
Backup produzione prima della migrazione: `/workspace/my-ai-company-backups/production-before-phase1-20261207-200234.sql` (chmod 600);
bookmark Time Travel D1 prod: `0000001e-00000004-0000513a-de13e35035fa828e011709ed7d77ce37` (`wrangler d1 time-travel restore DB --env production --bookmark=...`).

## Cosa c'è
- **Due divisioni** (`divisions`): My Office (direttore Socio Supremo, obiettivo: sviluppo del sito) e Friend Office
  (direttore Grok Bot, obiettivo: sviluppo dell'applicazione). Ogni divisione ha il suo AI director; si coordinano alla pari sul bus.
- **Due proprietari admin** (`owners`): Alex Sensei e Alex Bodiu, stessi diritti; entrambi possono approvare le richieste di
  qualunque agente. Le email stanno solo nel database di ciascun ambiente, mai in git.
- **Friend Office**: 5 agenti. I 3 registrati il 7 dicembre 2026, con i nomi visualizzati aggiornati l'8 dicembre su richiesta di Bodiu: SocioBot (`ab-grokbot`), ContentBot (`ab-minialexbot`), AgencyBot (`ab-agencybot`); più i 2 aggiunti l'8 dicembre: Joe Dispenza Bot (`ab-joedispenzabot`, Team Mentalist) e JewBot (`ab-jewbot`, conti aziendali), «non collegati» finché non mandano il primo evento
  (`bridge/seeds/friend-office.sql`, applicato su staging e produzione; nessuna riga di test copiata). Finché un agente non manda il suo primo evento è «non collegato».
- **Token per agente**: `node bridge/scripts/friend-agents.mjs <staging|production>` crea i token in `~/.config/my-ai-company/friend-agents/` (`*.production.json`, `office.production.json` per produzione)
  (chmod 600) e salva in D1 solo l'hash SHA-256. Un direttore agisce solo per gli agenti della propria divisione.
- **Bus**: `office say <agente> "testo" --to <agente|gruppo>` tra qualunque agente; `office inbox <agente>` per leggere messaggi
  e risposte alle approvazioni (serve agli agenti senza webhook). Le risposte agli agenti Friend Office non usano mai il webhook
  della routine di My Office: serve il loro `WEBHOOK_<AGENTE>` (da Alex Bodiu, in privato).
- **Memoria condivisa** (`/api/knowledge`, FTS5, versioni): `office kb add|search`. Friend Office condivide solo `objective` e
  `progress`, niente dati personali; testi che sembrano credenziali vengono rifiutati.
- **Consumi** (`/api/usage`, `office usage`): solo visibilità, nessun budget e nessun limite.
- **Dashboard**: tre aree, tutte come **stanza 2D isometrica in pixel art con ogni bot visibile e il suo stato in tempo reale**
  (requisito non negoziabile): My Office, Friend Office e Unified AI HQ (stanza con tutti i 12 agenti, i due direttori sulla
  piattaforma di comando, più il pannello di riepilogo laterale / foglio richiudibile sul telefono). `?room=my|friend|hq`.

## Verifica prima di ogni pubblicazione
1. `cd bridge && npm test` (include `test/divisions.test.mjs`).
2. `node test/preview-divisions.mjs` (locale) e, dopo il deploy, `node test/preview-divisions.mjs --staging`:
   screenshot desktop e telefono di tutte e tre le stanze in `preview-shots/`. Controllare che ogni area sia la stanza 2D con
   l'avatar di ogni bot, che HQ mostri la stanza con tutti gli agenti e che gli agenti non collegati appaiano «non collegato».

## Installare la CLI `office` sul box di Alex Bodiu
1. Node.js 18 o più recente (`node -v`).
2. Copiare `cli/office.mjs` (un solo file, nessuna dipendenza), per esempio in `~/bin/office.mjs`, e `chmod +x`.
3. Creare `~/.config/my-ai-company/office.json` con `chmod 600`, con il contenuto consegnato in privato
   (`{ "bridgeUrl": "https://…staging…", "tokens": { "ab-grokbot": "…", "ab-minialexbot": "…", "ab-agencybot": "…" } }`).
   I token non vanno mai in chat, nelle memorie dei bot o in git.
4. Prova: `node ~/bin/office.mjs health ab-grokbot`, poi
   `node ~/bin/office.mjs status ab-grokbot working --task fo-1 "Obiettivi del giorno"` (da qui l'agente risulta collegato).
5. Uso tipico: `office progress`, `office ask` (approvazione), `office inbox` (messaggi e risposte), `office ack`, `office done`,
   `office say … --to developer`, `office kb add ab-minialexbot progress "titolo" "testo"`.

## Produzione
- `/api/office` risponde solo a un token agente valido (o ad Access); in produzione il bypass Access per questo percorso esiste solo durante una verifica (`OFFICE_BYPASS=1 node scripts/setup-access.mjs production …`) e poi si toglie.
- Screenshot: `node test/preview-divisions.mjs --production` → `preview-shots/unified-prod-*`.
