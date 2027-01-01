#!/bin/bash
# The watch-logs stack (Loki + Alloy + Grafana + the logs MCP server).
#
#   deploy/logging/logs.sh up       build and start it (makes its secrets first time)
#   deploy/logging/logs.sh down     stop it; the stored logs stay
#   deploy/logging/logs.sh status   what is running and whether the MCP answers
#   deploy/logging/logs.sh key      print the MCP API key and the Grafana password
#   deploy/logging/logs.sh rotate   new MCP API key (clients must be updated)
#   deploy/logging/logs.sh logs     follow the stack's own output
#
# Settings come from two files: the site's .env at the repo root (for
# ADMIN_API_KEY, so the MCP can read the site's event feed) and this folder's
# own .env (LOGS_MCP_API_KEY, GRAFANA_ADMIN_PASSWORD, and optionally
# LOGS_MCP_BIND / GRAFANA_BIND / LOGS_RETENTION). Neither is in git.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
OWN_ENV="$HERE/.env"

gen() { openssl rand -base64 48 | tr -d '/+=\n' | cut -c1-"$1"; }

ensure_env() {
  if [ ! -f "$OWN_ENV" ]; then
    umask 077
    {
      echo "# watch-logs secrets. Not in git. See deploy/logging/README.md."
      echo "LOGS_MCP_API_KEY=wl_$(gen 48)"
      echo "GRAFANA_ADMIN_PASSWORD=$(gen 24)"
      echo "# LOGS_MCP_BIND=127.0.0.1"
      echo "# GRAFANA_BIND=127.0.0.1"
      echo "# LOGS_RETENTION=336h"
    } > "$OWN_ENV"
    echo "Made $OWN_ENV with a new MCP API key and Grafana password."
  fi
  chmod 600 "$OWN_ENV"
}

compose() {
  local files=()
  [ -f "$ROOT/.env" ] && files+=(--env-file "$ROOT/.env")
  files+=(--env-file "$OWN_ENV")
  docker compose -f "$HERE/docker-compose.yml" "${files[@]}" "$@"
}

value() { sed -n "s/^$1=//p" "$OWN_ENV" | tr -d '"\r'; }

case "${1:-status}" in
  up)
    ensure_env
    compose up -d --build
    "$0" status
    ;;
  down)
    compose down
    ;;
  status)
    ensure_env
    compose ps --format 'table {{.Name}}\t{{.Status}}'
    port=3301
    if curl -fsS --max-time 5 "http://127.0.0.1:$port/healthz" >/dev/null 2>&1; then
      echo "MCP:     http://127.0.0.1:$port/mcp  (answering; Loki ready)"
    else
      echo "MCP:     http://127.0.0.1:$port/mcp  (not answering yet)"
    fi
    echo "Grafana: http://127.0.0.1:3300  (user admin; password: $0 key)"
    ;;
  key)
    ensure_env
    echo "LOGS_MCP_API_KEY=$(value LOGS_MCP_API_KEY)"
    echo "GRAFANA_ADMIN_PASSWORD=$(value GRAFANA_ADMIN_PASSWORD)"
    ;;
  rotate)
    ensure_env
    new="wl_$(gen 48)"
    tmp="$(mktemp)"
    sed "s/^LOGS_MCP_API_KEY=.*/LOGS_MCP_API_KEY=$new/" "$OWN_ENV" > "$tmp" && mv "$tmp" "$OWN_ENV" && chmod 600 "$OWN_ENV"
    compose up -d logs-mcp
    echo "New key in $OWN_ENV. Update every MCP client (logs.sh key prints it)."
    ;;
  logs)
    compose logs -f --tail 50
    ;;
  *)
    sed -n '2,12p' "$0"; exit 2
    ;;
esac
