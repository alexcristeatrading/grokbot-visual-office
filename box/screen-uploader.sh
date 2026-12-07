#!/usr/bin/env bash
# Persistent background service for box/screen-uploader.mjs (nohup + pidfile + auto-restart loop).
#   box/screen-uploader.sh start|stop|restart|status|logs [production|staging]    (default environment: production)
# State: ~/.local/state/my-ai-company/screen-uploader.<env>.{pid,log}. Stop = `box/screen-uploader.sh stop`.
set -u
CMD="${1:-status}"; ENVN="${2:-production}"
DIR="$(cd "$(dirname "$0")" && pwd)"; ST="$HOME/.local/state/my-ai-company"; mkdir -p "$ST"
PID="$ST/screen-uploader.$ENVN.pid"; LOG="$ST/screen-uploader.$ENVN.log"
alive() { [ -f "$PID" ] && kill -0 "$(cat "$PID")" 2>/dev/null; }
case "$CMD" in
  start)
    if alive; then echo "già attivo (pid $(cat "$PID"))"; exit 0; fi
    nohup setsid bash -c '
      cd "$0"; trap "kill \$child 2>/dev/null; exit 0" TERM INT
      while :; do
        [ "$(stat -c %s "$2" 2>/dev/null || echo 0)" -gt 1048576 ] && mv -f "$2" "$2.1"
        node screen-uploader.mjs --env "$1" >>"$2" 2>&1 & child=$!; wait $child
        echo "{\"t\":\"$(date -u +%FT%TZ)\",\"ev\":\"restart\"}" >>"$2"; sleep 5
      done' "$DIR" "$ENVN" "$LOG" >/dev/null 2>&1 &
    echo $! >"$PID"; sleep 1; alive && echo "avviato (pid $(cat "$PID")), log: $LOG" || { echo "avvio fallito, vedi $LOG"; exit 1; } ;;
  stop)
    if alive; then p="$(cat "$PID")"; kill -TERM -- "-$p" 2>/dev/null || kill -TERM "$p"; sleep 1; kill -KILL -- "-$p" 2>/dev/null; rm -f "$PID"; echo "fermato"; else rm -f "$PID"; echo "non attivo"; fi ;;
  restart) "$0" stop "$ENVN"; "$0" start "$ENVN" ;;
  status) if alive; then echo "attivo (pid $(cat "$PID")), log: $LOG"; else echo "non attivo"; exit 3; fi ;;
  logs) tail -n "${3:-30}" "$LOG" ;;
  *) echo "uso: $0 start|stop|restart|status|logs [production|staging]"; exit 2 ;;
esac
