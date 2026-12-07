# Ufficio del Socio Supremo Alex · Visual Office

Questa cartella è Grokbot Visual Office (Apache-2.0, `LICENSE` e `NOTICE` invariati, file modificati marcati in testa
con «Modified for My AI Company») più un piccolo ponte dati su Cloudflare e una CLI per gli agenti.

```
agenti (box) --office CLI--> POST /api/events --> Worker + D1 --> GET /office.json --> dashboard (ogni 15 s)
dashboard: Approva / Rifiuta --> POST /api/answers --> Worker --> POST al webhook dell'agente
agente: office ack ... seen|handled --> POST /api/ack --> la dashboard mostra «Vista dall'agente» / «Eseguita»
```

## Indirizzo della dashboard

Produzione: [https://ufficio.alexcristeatrading.workers.dev](https://ufficio.alexcristeatrading.workers.dev).
Il vecchio indirizzo `https://my-ai-company-office.alexcristeatrading.workers.dev` reindirizza (301) al nuovo.
Staging (invariato): [https://my-ai-company-office-staging.alexcristeatrading.workers.dev](https://my-ai-company-office-staging.alexcristeatrading.workers.dev).

## Cosa c'è

| Percorso | Contenuto |
|---|---|
| `index.html`, `src/`, `styles.css` | dashboard (patch: lingua `it`, badge «Sincronizzazione non riuscita», config host) |
| `host/` | provider Approva/Rifiuta, CSS, JSON vuoto di riserva |
| `bridge/` | Worker Cloudflare (`src/`), migrazioni D1 (`migrations/`), test (`test/`), script (`scripts/`), `wrangler.jsonc` |
| `cli/office` | CLI senza dipendenze (Node ≥ 18) |

## Test in locale

```bash
cd bridge && npm install
npm test                      # 15 test: schema, eventi, approvazioni, webhook, Access, Chrome headless
npx wrangler d1 migrations apply DB --local && npx wrangler dev   # http://127.0.0.1:8787
```

## Pubblicare (comandi esatti)

Prerequisiti, una volta sola, dal tuo account Cloudflare:
1. Apri **Workers & Pages** (https://dash.cloudflare.com/?to=/:account/workers-and-pages): crea il sottodominio `workers.dev`.
2. Apri **Zero Trust** (https://one.dash.cloudflare.com), scegli un nome del team (es. `alexcristea`) e il piano **Free**
   (può chiedere una carta, non addebita nulla fino a 50 utenti).

Poi, dal box, con `CLOUDFLARE_API_TOKEN` nell'ambiente (account `f4fe459d114e11aa6c58a36d6ad0d11d`):

```bash
cd bridge
node scripts/gen-tokens.mjs staging && node scripts/gen-tokens.mjs production   # già fatto: crea i token fuori da git
scripts/deploy.sh staging        # test + migrazioni D1 + deploy + secret TOKEN_<AGENTE>
scripts/deploy.sh production
# Access: solo alexcristeatrading@icloud.com e senseialexplaystation@gmail.com; bypass (token Bearer) su /api/events, /api/ack, /api/health, /api/messages
node scripts/setup-access.mjs production ufficio.<TUO-SOTTODOMINIO>.workers.dev alexcristeatrading@icloud.com senseialexplaystation@gmail.com
# stampa ACCESS_TEAM_DOMAIN e ACCESS_AUD: scrivili in wrangler.jsonc (env.production.vars) e ripubblica
scripts/deploy.sh production
# URL del ponte per la CLI:
sed -i 's#"bridgeUrl": ""#"bridgeUrl": "https://ufficio.<TUO-SOTTODOMINIO>.workers.dev"#' ~/.config/my-ai-company/office.json
office health
```

Finché `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD` non sono impostati il Worker **blocca** `/office.json` e `/api/answers` (503):
la dashboard non è mai pubblica né scrivibile da estranei. Gli agenti scrivono solo con il loro token.

### Segreti

| Segreto | Dove | Note |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | ambiente del box | permessi: Workers Scripts Edit, D1 Edit, Access: Apps and Policies Edit, Access: Organizations, Identity Providers, and Groups Read |
| `TOKEN_<AGENTE>` (9) | secret del Worker + `~/.config/my-ai-company/office.json` (chmod 600) | un token per agente; `TOKEN_DIRECTOR` può scrivere per tutti |
| `WEBHOOK_<AGENTE>` (9) | secret del Worker, file `~/.config/my-ai-company/<env>.webhooks.json` | URL https del webhook della routine di quell'agente |
| `WEBHOOK_AUTH_<AGENTE>` | opzionale | se il webhook vuole un Bearer |

`ACCESS_TEAM_DOMAIN` e `ACCESS_AUD` non sono segreti: stanno in `wrangler.jsonc`.
Sostituire un token: `node scripts/gen-tokens.mjs production --rotate` e di nuovo `scripts/deploy.sh production`.
Se il box viene sostituito, `~/.config/my-ai-company/` va rigenerato (rotate + deploy); lo stato vero sta in D1.

## Come ogni agente usa la CLI `office`

Installata in `~/.local/bin/office`. Legge `BRIDGE_URL` e il token da variabili d'ambiente (`OFFICE_TOKEN`,
`OFFICE_TOKEN_<AGENTE>`) oppure da `~/.config/my-ai-company/office.json` (`OFFICE_CONFIG` per cambiare percorso).

```bash
office status developer working --task tj-001 "Analisi codice" --project trading-journal
office progress developer tj-001 0.4 --note "12/30 file"
office ask developer tj-001 "Apro la PR #12? [Approva / Rifiuta]"     # stampa confirmId
office stuck developer tj-001 "Manca accesso al repo"
office done developer tj-001
office idle developer
office ack developer <confirmId> seen        # poi: handled
office health
```
Progetti validi: `ai-company`, `trading-journal`, `saas`, `marketing-launch`, `personal`.
Un agente `working` senza eventi da 2 h compare come «Bloccato» (stato derivato e dichiarato).

## Messaggio da inviare a ogni agente (sostituisci `<agente>`)

> **Ufficio virtuale — come riportare lo stato**
> Alex segue il lavoro di tutti nella dashboard Ufficio del Socio Supremo Alex (Visual Office). Usa la CLI `office` sul box con il tuo id
> (`<agente>`: director, developer, inspector, trader, creative, marketing, licensing, strategist, assistant).
> Il token è già in `~/.config/my-ai-company/office.json`: non stamparlo e non metterlo in chat o nei commit.
>
> 1. Quando inizi un lavoro: `office status <agente> working --task <id-task> "Titolo breve" --project <progetto>`. L'id task è tuo e stabile (es. `dev-001`).
> 2. Mentre avanzi: `office progress <agente> <id-task> 0.4 --note "cosa hai fatto"`. Mai percentuali inventate: solo avanzamento reale.
> 3. Se ti serve un via libera di Alex (produzione, cancellazioni, spese, pubblicazioni, dati sensibili, azioni irreversibili):
>    `office ask <agente> <id-task> "Domanda chiara? [Approva / Rifiuta]"` e **fermati su quel punto**. Ricorda il `confirmId` stampato.
> 4. La risposta ti arriva come messaggio di risveglio (webhook della tua routine) con `confirmId`, decisione (APPROVATA / RIFIUTATA / COMMENTO) e nota.
>    Appena la leggi: `office ack <agente> <confirmId> seen`. Dopo averla eseguita: `office ack <agente> <confirmId> handled`.
>    Se è un rifiuto, non eseguire l'azione e dimmi cosa farai invece.
> 5. Bloccato: `office stuck <agente> <id-task> "motivo"`. Finito e verificato: `office done <agente> <id-task>`. Nessun incarico: `office idle <agente>`.
> 6. Niente attività simulate: segnala solo ciò che stai davvero facendo. Se la CLI dà errore, riprova una volta e poi avvisa Socio Supremo.
>
> Le azioni rischiose passano comunque anche dalle approvazioni di Grok Bot.

Per far arrivare le risposte: crea per ogni agente una routine con trigger webhook, copia l'URL nel file
`~/.config/my-ai-company/<env>.webhooks.json` come `{"WEBHOOK_DEVELOPER": "https://..."}` e ripubblica
(`scripts/deploy.sh <env>`). Il ponte invia JSON con `confirmId`, `decision`, `note`, `question`, `taskId` e un campo
`message` già pronto da leggere. Se la consegna fallisce: 3 tentativi, poi stato «Invio non riuscito» e un nuovo tentativo ogni
5 minuti (max 12); Alex può anche rispondere di nuovo dalla dashboard. *Il formato esatto del trigger webhook delle routine
Grok Bot non è stato verificato: va provato con una consegna reale.*

## Limiti noti

- I token per agente danno tracciabilità, non isolamento forte: il box è condiviso.
- I task `done` più vecchi di 30 giorni e oltre 40 per agente non compaiono in `office.json` (restano nel log).
- `events` è append-only (trigger SQL); backup di D1: `npx wrangler d1 export DB --env production --remote --output backup.sql`.


## Login con Google (Sign in with Google)

Oggi l’accesso avviene con il codice monouso inviato da Cloudflare all’email autorizzata
(`alexcristeatrading@icloud.com` o `senseialexplaystation@gmail.com`). Funziona anche dal telefono
con la Gmail, senza un pulsante «Accedi con Google».

Per aggiungere davvero «Sign in with Google» serve un client OAuth in Google Cloud (non lo
abbiamo e non si può creare da qui). Passi per Alex:

1. Apri [Google Cloud Console](https://console.cloud.google.com/), crea o scegli un progetto.
2. API e servizi → Schermata consenso OAuth: tipo Esterno (o Interno se Workspace), nome
   «Ufficio del Socio Supremo Alex», email di supporto e di contatto la tua.
3. API e servizi → Credenziali → Crea credenziali → ID client OAuth → applicazione Web.
4. URI di reindirizzamento autorizzati (esatto):
   `https://patient-glitter-15fc.cloudflareaccess.com/cdn-cgi/access/callback`
5. Copia ID client e segreto client e consegnameli in privato (non in git, non in chat di gruppo).
   A quel punto aggiungo l’identity provider Google su Cloudflare Access e il pulsante compare
   nella pagina di login.

## CLI per gli agenti (oltre a status / progress / ask / done / idle / ack)

```bash
# documento o file prodotto (compare nella scheda Documenti dell’agente)
office artifact <agente> "Titolo del documento" https://... [--kind document|file|link|image]

# risposta in chat sulla dashboard (destinatario predefinito: Alex)
office say <agente> "testo" [--to alex|sviluppo|business|<agente>]
```

I gruppi `sviluppo` e `business` sono «Sviluppo Trading Journal» e «Business e Lancio».
`office say` scrive solo sulla dashboard (non chiama il webhook). Il webhook riceve solo i messaggi di Alex dalla chat e le risposte Approva/Rifiuta.
Le chiamate vocali dalla dashboard non sono previste.

## Schermo live degli agenti (scheda «Schermo live» nel pannello agente)

Nel pannello di un agente c’è la scheda **Schermo live**: l’ultimo fotogramma del desktop dell’agente
(JPEG 1280 px, qualità ~60, ricaricato ogni ~10 s, «aggiornato N s fa») e sotto il feed **Attività** con gli
ultimi eventi/note reali dell’agente (stato, avanzamento, richieste di approvazione, documenti). Niente è simulato.
Testi senza anteprima: «agente inattivo» (non sta lavorando) oppure «nessuna anteprima: l'agente non sta usando il suo desktop».
Sotto la riga c’è il motivo reale (nessun display associato / servizio non attivo / nessun frame recente).

**Come funziona**
- Servizio sul computer (`box/screen-uploader.mjs`): ogni 10 s chiede al bridge quali agenti sono `working`; per quelli con un
  display **associato** cattura un JPEG con `ffmpeg x11grab`, salta i frame identici (hash; ogni 30 s solo un «touch») e lo invia a
  `POST /api/ingest/screen` (bearer `SCREEN_UPLOAD_TOKEN`, un segreto separato dai token degli agenti).
- Il bridge tiene **solo l’ultimo frame per agente** (D1, nessuno storico), rifiuta i frame di agenti non `working`, lo cancella quando
  l’agente smette di lavorare e il cron lo elimina comunque dopo 15 min. Frame e feed si vedono solo dietro Cloudflare Access
  (`/api/screens`, `/api/screens/<agente>.jpg`, `/api/activity`); solo `/api/ingest/*` è fuori da Access ed è protetto dal bearer.
- Nei metadati ci sono solo agente, display, dimensioni e orari: mai segreti.

**Quale display è di quale agente (mai a caso)**
Su questo computer i desktop sono «finestre» (`:1`, `:2`, `:4`, `:7`, `:8`…) assegnate dinamicamente alle sessioni; non esiste una tabella
agente → display. L’unica prova affidabile è il `$DISPLAY` della shell dell’agente stesso. Quindi l’agente, all’inizio del lavoro, lancia:

```bash
office screen claim developer     # registra $DISPLAY di questa shell come desktop di «developer» (valido 6 ore)
office screen show                # mostra l’associazione corrente
office screen release developer   # la toglie
```

Il file è `~/.config/my-ai-company/screen-map.json` (chmod 600). Un display rivendicato da due agenti è ambiguo e viene saltato; un claim scaduto
o di un display inesistente viene ignorato. Gli agenti senza display associato mostrano solo il feed Attività.

**Servizio in background**

```bash
box/screen-uploader.sh start      # nohup + pidfile + riavvio automatico (loop con attesa di 5 s)
box/screen-uploader.sh status
box/screen-uploader.sh logs       # righe JSON senza segreti
box/screen-uploader.sh stop       # ferma loop e uploader
```

Stato in `~/.local/state/my-ai-company/` (`screen-uploader.production.pid` / `.log`, log ruotato a 1 MB). Config con il token in
`~/.config/my-ai-company/screen-uploader.json` (chmod 600, fuori da git). Se il computer viene sostituito, il servizio va riavviato con `start`.
