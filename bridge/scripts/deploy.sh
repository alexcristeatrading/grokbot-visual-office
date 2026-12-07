#!/usr/bin/env bash
# Deploy one environment. Usage: scripts/deploy.sh <staging|production>
# Needs CLOUDFLARE_API_TOKEN (env) and the workers.dev subdomain to exist. Secrets come from ~/.config/my-ai-company/<env>.secrets.json
# (+ optional ~/.config/my-ai-company/<env>.webhooks.json with WEBHOOK_<AGENT> / WEBHOOK_AUTH_<AGENT> values).
set -euo pipefail
ENVN="${1:?staging|production}"; cd "$(dirname "$0")/.."
export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-f4fe459d114e11aa6c58a36d6ad0d11d}"
CFG="$HOME/.config/my-ai-company"
npm test --silent
npx wrangler d1 migrations apply DB --env "$ENVN" --remote
npx wrangler deploy --env "$ENVN"
npx wrangler secret bulk "$CFG/$ENVN.secrets.json" --env "$ENVN"
[ -f "$CFG/$ENVN.webhooks.json" ] && npx wrangler secret bulk "$CFG/$ENVN.webhooks.json" --env "$ENVN" || echo "(nessun $ENVN.webhooks.json: i webhook degli agenti non sono ancora configurati)"
