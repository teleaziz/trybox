// Run only against disposable containers. There is no host port or external network.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

const databaseImage =
  "postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67";
const secret = () => randomBytes(32).toString("hex");
const password = secret();
const env = {
  ...process.env,
  POSTGRES_PASSWORD: password,
  DATABASE_URL:
    "postgresql://postgres:" + password + "@127.0.0.1:5432/postgres",
  INVITE_CODES: secret(),
  CREDENTIAL_KEY: secret(),
  PUBLIC_ORIGIN: "http://127.0.0.1:3000",
};
function docker(args, input) {
  return execFileSync("docker", args, {
    env,
    input,
    timeout: 90000,
    encoding: "utf8",
  }).trim();
}
const run = ["run", "-d", "--rm", "--platform", "linux/amd64"];
const db = docker([
  ...run,
  "--network",
  "none",
  "-e",
  "POSTGRES_PASSWORD",
  databaseImage,
]);
let web;
try {
  for (let attempt = 0; ; attempt++) {
    try {
      docker(["exec", db, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]);
      break;
    } catch {
      if (attempt >= 50) throw new Error("Postgres did not start");
      await wait(400);
    }
  }
  web = docker([
    ...run,
    "--pull=never",
    "--mount",
    `type=bind,source=${resolve("tests/fake.ts")},target=/app/tests/fake.ts,readonly`,
    "--network",
    "container:" + db,
    "-e",
    "DATABASE_URL",
    "-e",
    "INVITE_CODES",
    "-e",
    "CREDENTIAL_KEY",
    "-e",
    "PUBLIC_ORIGIN",
    "trybox-platform:local",
  ]);
  const check = (restart) =>
    docker(
      [
        "exec",
        "-i",
        web,
        "node",
        "--import",
        "tsx",
        "--input-type=module",
        "-",
      ],
      "await (" + verify.toString() + ")(" + restart + ")",
    );
  check(false);
  docker(["restart", web]);
  check(true);
  console.log(
    "Postgres, authenticated API, job processing with fake provider, web restart and cleanup passed.",
  );
} finally {
  try {
    if (web) docker(["stop", "--time", "5", web]);
  } finally {
    docker(["stop", "--time", "5", db]);
  }
}

// This function runs in a separate process inside the built web image.
async function verify(restart) {
  const { default: assert } = await import("node:assert/strict");
  const { connect } = await import("./src/db.ts");
  const { vault } = await import("./src/crypto.ts");
  const { Store } = await import("./src/store.ts");
  const { FakeProvider } = await import("./tests/fake.ts");
  const { tick } = await import("./src/execution.ts");
  const { DATABASE_URL, CREDENTIAL_KEY, INVITE_CODES, PUBLIC_ORIGIN } =
    process.env;
  const headers = { origin: PUBLIC_ORIGIN, "content-type": "application/json" };
  const api = (path, method = "GET", body) =>
    fetch(PUBLIC_ORIGIN + path, {
      headers,
      method,
      body: JSON.stringify(body),
    });
  for (let i = 0; i < 40; i++) {
    if ((await api("/healthz").catch(() => null))?.ok) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.equal((await api("/api/sessions")).status, 401);
  assert.match(
    (await api("/flatnotes.png")).headers.get("content-type"),
    /image\/png/,
  );
  const login = await api("/api/login", "POST", { inviteCode: INVITE_CODES });
  assert.equal(login.status, 200);
  headers.cookie = login.headers.get("set-cookie").split(";")[0];
  let id;
  if (!restart) {
    const launch = await api("/api/sessions", "POST", {
      templateId: "flatnotes",
      idempotencyKey: crypto.randomUUID(),
    });
    assert.equal(launch.status, 202);
    id = (await launch.json()).id;
  } else {
    const list = await (await api("/api/sessions")).json();
    assert.equal(list.length, 1);
    assert.equal(list[0].phase, "ready");
    id = list[0].id;
    const ready = await (await api("/api/sessions/" + id)).json();
    assert.ok(ready.credentials?.password);
    assert.equal((await api("/api/sessions/" + id, "DELETE")).status, 202);
  }
  const { db, close } = await connect(DATABASE_URL);
  try {
    const store = new Store(db, vault(Buffer.from(CREDENTIAL_KEY, "hex")));
    const provider = new FakeProvider();
    const scope = { projectId: "test", environmentId: "test" };
    if (restart) {
      const row = await store.get(
        store.vault.sign("invite:" + INVITE_CODES),
        id,
      );
      provider.services.set(row.state.name, row.state.serviceId);
    }
    for (let i = 0; i < 40; i++) {
      if (
        !(await tick(
          { store, provider, scope, images: { flatnotes: "simulation" } },
          id,
        ))
      ) {
        const detail = await (await api("/api/sessions/" + id)).json();
        if (detail.phase === (restart ? "destroyed" : "ready")) {
          assert.equal(provider.services.size, restart ? 0 : 1);
          assert.equal(!!detail.credentials, !restart);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    throw new Error("Unexpected trial state");
  } finally {
    await close();
  }
}
