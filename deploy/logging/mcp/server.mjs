// watch-logs MCP server: lets an MCP client (Claude Code, Claude Desktop, ...)
// read the watch stack's logs from Loki, plus the site's own event feed.
//
// Transport: Streamable HTTP, stateless, on POST /mcp. Every request needs the
// API key, as `Authorization: Bearer <key>` or `X-API-Key: <key>`.
// GET /healthz answers without the key, so Docker and scripts can check it.
//
// Read-only: it only ever queries Loki and GETs the gate's events endpoint.

import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = Number(process.env.PORT || 3301);
const API_KEY = process.env.LOGS_MCP_API_KEY || "";
const LOKI_URL = (process.env.LOKI_URL || "http://loki:3100").replace(/\/+$/, "");
const GATE_URL = (process.env.GATE_URL || "").replace(/\/+$/, "");
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || "";

if (API_KEY.length < 24) {
  console.error("[logs-mcp] LOGS_MCP_API_KEY is missing or shorter than 24 characters; refusing to start.");
  process.exit(1);
}

// ---- Auth -------------------------------------------------------------------

const digest = (s) => createHash("sha256").update(s).digest();
const KEY_DIGEST = digest(API_KEY);

/** Constant-time: hash both sides to the same length, then compare. */
function keyOk(req) {
  const auth = req.headers.authorization || "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const provided = bearer || String(req.headers["x-api-key"] || "");
  return timingSafeEqual(digest(provided), KEY_DIGEST) && provided.length > 0;
}

// Failed keys per address: 20 in 10 minutes, then 429 until the window passes.
const failures = new Map();
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const FAIL_LIMIT = 20;
function clientAddr(req) {
  return String(req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "?");
}
function blocked(addr) {
  const f = failures.get(addr);
  if (!f) return false;
  if (Date.now() - f.since > FAIL_WINDOW_MS) {
    failures.delete(addr);
    return false;
  }
  return f.count >= FAIL_LIMIT;
}
function noteFailure(addr) {
  const f = failures.get(addr);
  if (!f || Date.now() - f.since > FAIL_WINDOW_MS) failures.set(addr, { since: Date.now(), count: 1 });
  else f.count += 1;
}

// ---- Loki helpers -------------------------------------------------------------

const MAX_LINE = 2000;
const MAX_OUTPUT = 60_000;

/** "90s", "15m", "2h", "7d", "1w" -> milliseconds. */
function parseDuration(s) {
  const m = /^(\d+(?:\.\d+)?)\s*(s|m|h|d|w)$/i.exec(String(s).trim());
  if (!m) throw new Error(`Not a duration: "${s}". Use e.g. 15m, 2h, 7d.`);
  const unit = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 }[m[2].toLowerCase()];
  return Number(m[1]) * unit;
}

/** An ISO time, or a duration meaning "that long ago". */
function parseTime(s) {
  if (!s) return null;
  if (/^\d+(\.\d+)?\s*[smhdw]$/i.test(s)) return Date.now() - parseDuration(s);
  const t = Date.parse(s);
  if (Number.isNaN(t)) throw new Error(`Not a time: "${s}". Use ISO 8601 or a duration like 2h.`);
  return t;
}

function window({ since = "1h", start, end }) {
  const endMs = parseTime(end) ?? Date.now();
  const startMs = parseTime(start) ?? endMs - parseDuration(since);
  if (startMs >= endMs) throw new Error("The start of the time range must be before its end.");
  return { startNs: `${Math.floor(startMs)}000000`, endNs: `${Math.floor(endMs)}000000`, startMs, endMs };
}

/** Quote a value for a LogQL string literal. */
const q = (s) => JSON.stringify(String(s));

/** A stream selector from the optional filters, every value a regex match. */
function selector({ project, service, level, container }) {
  const parts = [];
  if (project) parts.push(`project=~${q(project)}`);
  if (service) parts.push(`service=~${q(service)}`);
  if (container) parts.push(`container=~${q(container)}`);
  if (level) parts.push(`level=~${q(level)}`);
  if (parts.length === 0) parts.push('source=~".+"');
  return `{${parts.join(", ")}}`;
}

function lineFilters({ contains, regex, exclude }) {
  let f = "";
  if (contains) f += ` |= ${q(contains)}`;
  if (regex) f += ` |~ ${q(regex)}`;
  if (exclude) f += ` != ${q(exclude)}`;
  return f;
}

async function loki(path, params) {
  const url = `${LOKI_URL}${path}?${new URLSearchParams(params)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  const body = await res.text();
  if (!res.ok) throw new Error(`Loki ${res.status}: ${body.slice(0, 500)}`);
  return JSON.parse(body);
}

function cap(text) {
  return text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n… (cut at ${MAX_OUTPUT} characters; narrow the query)` : text;
}

const ok = (text) => ({ content: [{ type: "text", text: cap(text) }] });
const fail = (e) => ({ isError: true, content: [{ type: "text", text: String(e?.message || e) }] });

function isoNs(ns) {
  return new Date(Number(BigInt(ns) / 1_000_000n)).toISOString();
}

/** Flatten a streams result into time-sorted lines. */
function streamLines(data, direction) {
  const out = [];
  for (const s of data.result || []) {
    const l = s.stream || {};
    for (const [ts, line] of s.values || []) out.push({ ts, labels: l, line });
  }
  out.sort((a, b) => (BigInt(a.ts) < BigInt(b.ts) ? -1 : 1) * (direction === "forward" ? 1 : -1));
  return out;
}

function fmtLine({ ts, labels, line }) {
  const where = labels.project && labels.project !== "host" && labels.project !== "watch" ? `${labels.project}/${labels.service}` : labels.service || labels.container || "?";
  const text = line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}…` : line;
  return `${isoNs(ts)} [${where}] ${(labels.level || "").toUpperCase().padEnd(5)} ${text.replace(/\s+$/, "")}`;
}

/** Collapse ids, numbers, times and paths so similar lines group together. */
function signature(line) {
  return line
    .replace(/\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?([+-]\d{2}:?\d{2})?/g, "<time>")
    .replace(/\[\d{2}:\d{2}:\d{2}\]/g, "")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/\b[0-9a-f]{16,}\b/gi, "<id>")
    .replace(/(\/[^\s/'"]+){2,}/g, "<path>")
    .replace(/\d+(\.\d+)?/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

// ---- Tools ------------------------------------------------------------------

const timeArgs = {
  since: z.string().optional().describe('How far back from `end`, e.g. "15m", "2h", "7d". Default 1h (24h for summaries).'),
  start: z.string().optional().describe("Start of the range: ISO 8601, or a duration meaning that long ago. Overrides `since`."),
  end: z.string().optional().describe("End of the range: ISO 8601, or a duration meaning that long ago. Default now."),
};
const filterArgs = {
  project: z.string().optional().describe('Compose project regex: "watch" (the live site), "watch-dev", "watch-logs", "host" (the Mac\'s launchd job logs).'),
  service: z.string().optional().describe('Service regex, e.g. "gate", "worker", "jellyfin", "home-door", "watch-up", "jellyfin-gate-host-jobs". Use list_services to see them.'),
  level: z.string().optional().describe('Level regex: "error", "warn", "info", or e.g. "error|warn". Levels are guessed from the text.'),
};

function buildServer() {
  const server = new McpServer(
    { name: "watch-logs", version: "1.0.0" },
    {
      instructions:
        "Logs of the watch media stack on the owner's Mac: the site (service gate), the conversion worker, Jellyfin, home-door, " +
        "the dev copy (project watch-dev) and the Mac's launchd jobs (project host). Start with list_services or error_summary, " +
        "then query_logs to read lines. site_events is the site's own structured event feed (API failures, playback errors, " +
        "worker failures) and is often the clearest place to look first for user-facing problems. Times are UTC.",
    },
  );

  server.registerTool(
    "list_services",
    {
      title: "List log sources",
      description: "Every project/service that has logged in the time range, with line counts per level. Use it to learn the service names.",
      inputSchema: { since: timeArgs.since },
      annotations: { readOnlyHint: true },
    },
    async ({ since = "24h" }) => {
      try {
        const range = `${Math.max(1, Math.round(parseDuration(since) / 60000))}m`;
        const data = await loki("/loki/api/v1/query", {
          query: `sum by (project, service, level) (count_over_time({source=~".+"}[${range}]))`,
          time: `${Date.now()}000000`,
        });
        const rows = new Map();
        for (const r of data.data.result || []) {
          const k = `${r.metric.project}\t${r.metric.service}`;
          const row = rows.get(k) || { error: 0, warn: 0, info: 0 };
          row[r.metric.level] = Number(r.value[1]);
          rows.set(k, row);
        }
        if (rows.size === 0) return ok(`No logs in the last ${since}.`);
        const lines = [...rows.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([k, v]) => {
            const [project, service] = k.split("\t");
            return `${project.padEnd(11)} ${service.padEnd(28)} error ${String(v.error).padStart(6)}  warn ${String(v.warn).padStart(6)}  info ${String(v.info).padStart(7)}`;
          });
        return ok(`Log sources, last ${since}:\nproject     service                      counts\n${lines.join("\n")}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "query_logs",
    {
      title: "Read log lines",
      description:
        "Read log lines, newest first by default. Filter by project/service/level and text, or pass a raw LogQL `logql` query " +
        "(log query, not a metric query) for anything the filters can't express.",
      inputSchema: {
        ...filterArgs,
        container: z.string().optional().describe("Container name regex, e.g. jellyfin-gate-worker."),
        contains: z.string().optional().describe("Only lines containing this text (case-sensitive)."),
        regex: z.string().optional().describe('Only lines matching this RE2 regex, e.g. "(?i)subtitle.*fail".'),
        exclude: z.string().optional().describe("Drop lines containing this text."),
        logql: z.string().optional().describe('Raw LogQL log query; replaces every filter above. e.g. {service="gate"} |= "502"'),
        ...timeArgs,
        limit: z.number().int().min(1).max(2000).optional().describe("Most lines to return. Default 200."),
        direction: z.enum(["backward", "forward"]).optional().describe("backward = newest first (default), forward = oldest first."),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        const { startNs, endNs } = window(args);
        const query = args.logql || selector(args) + lineFilters(args);
        const limit = args.limit ?? 200;
        const direction = args.direction ?? "backward";
        const data = await loki("/loki/api/v1/query_range", { query, start: startNs, end: endNs, limit: String(limit), direction });
        if (data.data.resultType !== "streams") return fail(new Error("That LogQL is a metric query; use log_volume, or give a log query."));
        const lines = streamLines(data.data, direction);
        if (lines.length === 0) return ok(`No lines for ${query} between ${isoNs(startNs)} and ${isoNs(endNs)}.`);
        const more = lines.length >= limit ? `\n(${limit} lines shown, the limit; there may be more)` : "";
        return ok(`${query}  ${isoNs(startNs)} → ${isoNs(endNs)}, ${lines.length} lines\n\n${lines.map(fmtLine).join("\n")}${more}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "error_summary",
    {
      title: "Summarize errors",
      description:
        "Errors and warnings per service over a time range, plus the most frequent distinct error messages " +
        "(ids, numbers and paths collapsed) with a count, when each was last seen, and one example line.",
      inputSchema: {
        project: filterArgs.project,
        service: filterArgs.service,
        since: timeArgs.since,
        include_warnings: z.boolean().optional().describe("Also group warnings, not only errors. Default false."),
        top: z.number().int().min(1).max(50).optional().describe("How many distinct messages to list. Default 15."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ project, service, since = "24h", include_warnings = false, top = 15 }) => {
      try {
        const levels = include_warnings ? "error|warn" : "error";
        const sel = selector({ project, service, level: levels });
        const range = `${Math.max(1, Math.round(parseDuration(since) / 60000))}m`;
        const counts = await loki("/loki/api/v1/query", {
          query: `sum by (project, service, level) (count_over_time(${sel}[${range}]))`,
          time: `${Date.now()}000000`,
        });
        const countRows = (counts.data.result || [])
          .map((r) => ({ ...r.metric, n: Number(r.value[1]) }))
          .sort((a, b) => b.n - a.n);
        if (countRows.length === 0) return ok(`No ${include_warnings ? "errors or warnings" : "errors"} in the last ${since}.`);

        const { startNs, endNs } = window({ since });
        const sample = await loki("/loki/api/v1/query_range", { query: sel, start: startNs, end: endNs, limit: "3000", direction: "backward" });
        const groups = new Map();
        for (const l of streamLines(sample.data, "backward")) {
          const key = `${l.labels.service}\u0000${signature(l.line)}`;
          const g = groups.get(key);
          if (g) g.n += 1;
          else groups.set(key, { n: 1, last: l.ts, example: l });
        }
        const topGroups = [...groups.values()].sort((a, b) => b.n - a.n).slice(0, top);
        const sampled = [...groups.values()].reduce((s, g) => s + g.n, 0);

        const head = countRows.map((r) => `  ${`${r.project}/${r.service}`.padEnd(40)} ${r.level.padEnd(5)} ${r.n}`).join("\n");
        const body = topGroups
          .map((g, i) => `${i + 1}. ×${g.n}, last ${isoNs(g.last)}\n   ${fmtLine(g.example)}`)
          .join("\n");
        return ok(
          `Last ${since} — lines by service:\n${head}\n\nMost frequent messages (from the newest ${sampled} lines):\n${body}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "log_volume",
    {
      title: "Log counts over time",
      description: "Line counts per service in time buckets, to see when something started or stopped. Optionally only lines matching text.",
      inputSchema: {
        ...filterArgs,
        contains: z.string().optional().describe("Only count lines containing this text."),
        regex: z.string().optional().describe("Only count lines matching this RE2 regex."),
        ...timeArgs,
        step: z.string().optional().describe('Bucket size, e.g. "5m", "1h". Default: about 24 buckets across the range.'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        const { startNs, endNs, startMs, endMs } = window({ ...args, since: args.since ?? "24h" });
        const stepMs = args.step ? parseDuration(args.step) : Math.max(60_000, Math.round((endMs - startMs) / 24 / 60_000) * 60_000);
        const step = `${Math.round(stepMs / 1000)}s`;
        const query = `sum by (service) (count_over_time(${selector(args)}${lineFilters(args)} [${step}]))`;
        const data = await loki("/loki/api/v1/query_range", { query, start: startNs, end: endNs, step });
        const series = data.data.result || [];
        if (series.length === 0) return ok(`No matching lines in that range.\n${query}`);
        const times = [...new Set(series.flatMap((s) => s.values.map((v) => v[0])))].sort((a, b) => a - b);
        const names = series.map((s) => s.metric.service || "?");
        const byName = series.map((s) => new Map(s.values.map(([t, v]) => [t, v])));
        const header = `bucket start (UTC)    ${names.map((n) => n.slice(0, 14).padStart(14)).join(" ")}`;
        const rows = times.map(
          (t) => `${new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ")}  ${byName.map((m) => String(m.get(t) ?? 0).padStart(14)).join(" ")}`,
        );
        return ok(`${query}\nbuckets of ${step}\n\n${header}\n${rows.join("\n")}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "site_events",
    {
      title: "Site event feed",
      description:
        "The site's own structured event log (the admin Health tab): external API failures, route errors, playback problems the player reported, " +
        "conversion and scrape job failures, upload scans. Newest first.",
      inputSchema: {
        category: z
          .enum(["internal_api", "external_api", "playback", "client", "media_job", "scrape_job", "upload"])
          .optional(),
        severity: z.enum(["info", "warning", "error", "critical"]).optional(),
        limit: z.number().int().min(1).max(500).optional().describe("Default 50."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ category, severity, limit = 50 }) => {
      try {
        if (!GATE_URL || !ADMIN_API_KEY) return fail(new Error("site_events is off: GATE_URL and ADMIN_API_KEY are not set for logs-mcp."));
        const params = new URLSearchParams({ limit: String(limit) });
        if (category) params.set("category", category);
        if (severity) params.set("severity", severity);
        const res = await fetch(`${GATE_URL}/api/admin/events?${params}`, {
          headers: { "X-Admin-Key": ADMIN_API_KEY },
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) throw new Error(`The site answered ${res.status} for /api/admin/events.`);
        const { events = [] } = await res.json();
        if (events.length === 0) return ok("No events match.");
        return ok(JSON.stringify(events, null, 1));
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}

// ---- HTTP ---------------------------------------------------------------------

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 1_000_000) throw Object.assign(new Error("Request body too large"), { status: 413 });
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : undefined;
}

function sendJson(res, status, obj, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(obj));
}

const http = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");

  if (url.pathname === "/healthz") {
    try {
      const r = await fetch(`${LOKI_URL}/ready`, { signal: AbortSignal.timeout(3000) });
      return sendJson(res, r.ok ? 200 : 503, { ok: r.ok, loki: r.ok ? "ready" : `status ${r.status}` });
    } catch {
      return sendJson(res, 503, { ok: false, loki: "unreachable" });
    }
  }

  if (url.pathname !== "/mcp") return sendJson(res, 404, { error: "not found" });

  const addr = clientAddr(req);
  if (blocked(addr)) return sendJson(res, 429, { error: "too many failed attempts; try later" }, { "Retry-After": "600" });
  if (!keyOk(req)) {
    noteFailure(addr);
    console.warn(`[logs-mcp] rejected a request without a valid key from ${addr}`);
    return sendJson(res, 401, { error: "a valid API key is required" }, { "WWW-Authenticate": 'Bearer realm="watch-logs"' });
  }

  // Stateless: no sessions, so no server-sent stream to GET and nothing to DELETE.
  if (req.method !== "POST") {
    return sendJson(res, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }, { Allow: "POST" });
  }

  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    transport.close();
    server.close();
  });
  try {
    const body = await readBody(req);
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (e) {
    console.error("[logs-mcp] request failed:", e?.message || e);
    if (!res.headersSent) {
      sendJson(res, e?.status || 400, { jsonrpc: "2.0", error: { code: -32700, message: String(e?.message || "Bad request") }, id: null });
    }
  }
});

http.listen(PORT, "0.0.0.0", () => console.log(`[logs-mcp] listening on :${PORT}/mcp, Loki at ${LOKI_URL}`));

for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => http.close(() => process.exit(0)));
