import { once } from "node:events";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { seedBoard, seedDashboard, type Call } from "./seed.ts";
import { allowed } from "./policy.ts";

const app = process.argv[2];
const username = process.env.TRYBOX_USERNAME ?? "";
const password = process.env.TRYBOX_PASSWORD ?? "";
if (
  !["vikunja", "grafana"].includes(app) ||
  !/^trial-[a-f0-9]{12}$/.test(username) ||
  !/^[A-Za-z0-9_-]{32}$/.test(password)
)
  throw new Error("Invalid trial configuration");
const board = app === "vikunja";
const admin = randomBytes(32).toString("hex");
const secret = randomBytes(32).toString("hex");
const fresh = !existsSync("data/seeded");
const env = { HOME: "/trial/data", PATH: "/usr/bin:/bin" };
const start = (register = false) =>
  board
    ? spawn("./vikunja", [], {
        stdio: "ignore",
        env: {
          ...env,
          VIKUNJA_SERVICE_INTERFACE: "127.0.0.1:3456",
          VIKUNJA_CORS_ENABLE: "false",
          VIKUNJA_SERVICE_JWTSECRET: secret,
          VIKUNJA_DATABASE_TYPE: "sqlite",
          VIKUNJA_DATABASE_PATH: "/trial/data/board.db",
          VIKUNJA_FILES_BASEPATH: "/trial/data/files",
          VIKUNJA_SERVICE_ENABLEREGISTRATION: String(register),
          VIKUNJA_WEBHOOKS_ENABLED: "false",
          VIKUNJA_SERVICE_ENABLELINKSHARING: "false",
          VIKUNJA_SERVICE_ENABLEEMAILREMINDERS: "false",
          VIKUNJA_SERVICE_ENABLECALDAV: "false",
          VIKUNJA_SERVICE_ENABLEPOSTHOG: "false",
          VIKUNJA_SERVICE_ENABLEUSERDELETION: "false",
          VIKUNJA_BACKGROUNDS_ENABLED: "false",
          VIKUNJA_METRICS_ENABLED: "false",
        },
      })
    : spawn("./grafana/bin/grafana", ["server", "--homepath=/trial/grafana"], {
        stdio: "ignore",
        env: {
          ...env,
          GF_PATHS_DATA: "/trial/data",
          GF_PATHS_LOGS: "/trial/data",
          GF_PATHS_PLUGINS: "/trial/data/plugins",
          GF_SERVER_HTTP_ADDR: "127.0.0.1",
          GF_SERVER_HTTP_PORT: "3456",
          GF_SECURITY_ADMIN_USER: "bootstrap",
          GF_SECURITY_ADMIN_PASSWORD: admin,
          GF_SECURITY_SECRET_KEY: secret,
          GF_SECURITY_DISABLE_GRAVATAR: "true",
          GF_USERS_ALLOW_SIGN_UP: "false",
          GF_USERS_ALLOW_ORG_CREATE: "false",
          GF_USERS_AUTO_ASSIGN_ORG_ROLE: "Editor",
          GF_AUTH_ANONYMOUS_ENABLED: "false",
          GF_ANALYTICS_REPORTING_ENABLED: "false",
          GF_ANALYTICS_CHECK_FOR_UPDATES: "false",
          GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES: "false",
          GF_PLUGINS_PREINSTALL_DISABLED: "true",
          GF_UNIFIED_ALERTING_ENABLED: "false",
          GF_LIVE_MAX_CONNECTIONS: "0",
          GF_SNAPSHOTS_ENABLED: "false",
        },
      });
let child = start(board && fresh);
function stopped(code: number | null) {
  console.error("App stopped", code);
  process.exit(1);
}
child.on("exit", stopped);
process.on("SIGTERM", () => child.kill());
const origin = "http://127.0.0.1:3456";
const call: Call = async (path, method = "GET", body, auth) => {
  const r = await fetch(origin + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth ? { Authorization: auth } : {}),
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw new Error(method + " " + path + " returned " + r.status);
  return r.json();
};
const healthy = async () =>
  board
    ? !!(await call<{ version: string }>("/api/v1/info")).version
    : (await call<{ database: string }>("/api/health")).database === "ok";
async function waitForApp() {
  for (let i = 0; !(await healthy().catch(() => false)); i++) {
    if (i >= 240) throw new Error("Startup timed out");
    await sleep(250);
  }
}
await waitForApp();
if (fresh) {
  if (board) {
    await seedBoard(call, username, password);
    // Registration is only available on loopback during bootstrap.
    child.off("exit", stopped);
    const exited = once(child, "exit");
    child.kill();
    await exited;
    child = start();
    child.on("exit", stopped);
    await waitForApp();
  } else await seedDashboard(call, admin, username, password);
  writeFileSync("data/seeded", "ok");
}
// Only publish the seeded instance. The upstream listens on loopback.
createServer(async (req, res) => {
  const url = req.url ?? "";
  if (url === "/_trybox/" + app && req.method === "GET") {
    if (await healthy().catch(() => false)) return res.end(app + " ready");
    return res.writeHead(503).end();
  }
  if (
    req.headers.origin &&
    !["https://" + req.headers.host, "http://" + req.headers.host].includes(
      req.headers.origin,
    )
  )
    return res.writeHead(403).end();
  if (!allowed(board, req.method ?? "", url.split("?")[0]))
    return res.writeHead(403).end();
  const headers: Record<string, string> = {};
  for (const key of [
    "accept",
    "accept-encoding",
    "content-type",
    "cookie",
    "authorization",
    "x-grafana-org-id",
    "if-none-match",
    "if-modified-since",
  ]) {
    const value = req.headers[key];
    if (typeof value === "string") headers[key] = value;
  }
  const upstream = request(
    {
      hostname: "127.0.0.1",
      port: 3456,
      path: url,
      method: req.method,
      headers,
    },
    (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    },
  );
  upstream.on("error", () =>
    res.headersSent ? res.destroy() : res.writeHead(502).end(),
  );
  req.pipe(upstream);
}).listen(8080, "0.0.0.0", () => console.log(app, "ready"));
