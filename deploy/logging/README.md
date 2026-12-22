# watch-logs: logging dashboard + logs MCP server

Everything the watch stack logs, in one place, on the Mac itself:

- **Grafana dashboard**: <http://127.0.0.1:3300> (user `admin`). Opens on
  *watch — logs*: errors and warnings over the range, errors by service, log
  volume, a per-service table, recent errors, and every line. Filter by project,
  service, level and a regex.
- **MCP server**: `http://127.0.0.1:3301/mcp` (Streamable HTTP). Every request
  needs the API key. Lets Claude (or any MCP client) read the same logs.

It is its own compose project (`watch-logs`), apart from the site: deploying
the site never touches it, and stopping it never touches the site.

```
deploy/logging/logs.sh up       # build + start (first time: makes .env with the secrets)
deploy/logging/logs.sh status   # what is running, does the MCP answer
deploy/logging/logs.sh key      # print the MCP API key and the Grafana password
deploy/logging/logs.sh rotate   # new MCP API key
deploy/logging/logs.sh down     # stop; the stored logs stay
```

## What is collected

| Source | How | Labels |
|---|---|---|
| Every container (watch, watch-dev, the console, this stack) | Docker socket, read-only | `source=docker`, `project`, `service`, `container` |
| The Mac's launchd job logs in `~/Library/Logs` (`watch-*.log`, `jellyfin-gate-*.log`) | tailed from the end | `source=host`, `project=host`, `service` = file name |
| `~/Library/Logs/watch-health/*`, `watch-subtitles/*` (one file a night) | each new file read whole | same |

Every line also gets `level` = `error` / `warn` / `info`. None of the site's own
output is structured, so the level is worked out from the text
(`alloy/config.alloy`): words like *error*, *failed*, *ENOENT* make it an error;
*warning*, *timed out* make it a warning. Jellyfin's `[ERR]`/`[WRN]`/`[INF]`
tags and a logfmt `level=` win over the words. Expect the odd misjudged line;
fix the rule in `alloy/config.alloy` rather than working around it.

Kept for 14 days (`LOGS_RETENTION=336h` in `deploy/logging/.env` to change it).
On the first start each container's existing Docker log is read too; lines
older than the retention are refused by Loki (alloy logs that, once).

The site's own structured event feed (the admin Health tab:
`/api/admin/events`) is not copied into Loki; the MCP reads it live with
`ADMIN_API_KEY` from the site's `.env`.

## MCP tools

| Tool | What it gives |
|---|---|
| `list_services` | every project/service that logged in a range, with error/warn/info counts |
| `query_logs` | log lines, filtered by project/service/container/level/text/regex, or raw LogQL |
| `error_summary` | errors (and optionally warnings) per service, plus the most frequent distinct messages with counts and an example |
| `log_volume` | counts per service in time buckets: when did it start / stop |
| `site_events` | the site's event feed: API failures, playback errors, job failures, upload scans |

All read-only. Output is capped at 60,000 characters; narrow the query for more.

### Auth

`Authorization: Bearer <key>` (or `X-API-Key: <key>`). The key is
`LOGS_MCP_API_KEY` in `deploy/logging/.env` (`logs.sh key` prints it). The
comparison is constant-time; 20 wrong keys from one address in 10 minutes and
that address gets 429 for the rest of the window. `/healthz` needs no key and
says only whether Loki is ready.

### Connecting a client

Claude Code on this Mac:

```bash
claude mcp add --transport http --scope user watch-logs http://127.0.0.1:3301/mcp --header "Authorization: Bearer $(deploy/logging/logs.sh key | sed -n 's/^LOGS_MCP_API_KEY=//p')"
```

Any other client: URL `http://<mac>:3301/mcp`, transport Streamable HTTP,
header `Authorization: Bearer <key>`.

### Reaching it from other machines

Both ports bind to `127.0.0.1` by default. To open them up, set in
`deploy/logging/.env` and run `logs.sh up`:

- **LAN**: `LOGS_MCP_BIND=0.0.0.0` (and `GRAFANA_BIND=0.0.0.0` for the dashboard).
  Plain HTTP: the key crosses the LAN in the clear.
- **Internet**: add a public hostname to the Cloudflare tunnel (its ingress is
  in the Cloudflare dashboard, not in this repo) pointing at
  `http://localhost:3301`. The tunnel gives HTTPS; the API key still guards
  every request. Grafana should only go out behind Cloudflare Access.

## Memory

Hard limits: loki 384 MB, alloy 256 MB, grafana 384 MB, logs-mcp 128 MB.
In use about 350-450 MB together. The Docker VM is small and has killed builds
before; `logs.sh down` frees all of it if a build needs the room.

## Files

```
docker-compose.yml               the four services
loki-config.yaml                 single-process Loki, filesystem storage, retention
alloy/config.alloy               what is collected, labels, level rules
grafana/provisioning/            Loki data source + dashboard provider
grafana/dashboards/watch-logs.json  the dashboard (read-only in Grafana; edit here)
mcp/server.mjs                   the MCP server
logs.sh                          up / down / status / key / rotate / logs
.env                             secrets, made by logs.sh, not in git
```
