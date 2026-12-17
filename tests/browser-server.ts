import { randomBytes } from "node:crypto";
import { serve } from "@hono/node-server";
import { testDatabase } from "./database";
import { vault } from "../src/crypto";
import { Store } from "../src/store";
import { FakeProvider } from "./fake";
import { loop } from "../src/loop";
import { templateIds } from "../src/catalog";
import { api } from "../src/api";

const invite = process.env.TRYBOX_TEST_INVITE;
if (!invite) throw new Error("Playwright must supply a test invite.");
const port = Number(process.env.TRYBOX_TEST_PORT);
const origin = "http://127.0.0.1:" + port;
const { db, notifications, close } = await testDatabase();
const store = new Store(db, vault(randomBytes(32)));
const app = api(store, { origin, invites: [invite] }, notifications);
const controller = new AbortController();
const provider = new FakeProvider();
if (process.env.TRYBOX_TEST_SCENARIO === "failure")
  provider.status = async () => {
    throw new Error("Simulated failure");
  };
const worker = loop(
  {
    store,
    provider,
    scope: { projectId: "fake", environmentId: "fake" },
    images: Object.fromEntries(templateIds.map((id) => [id, "fake"])),
    duration: process.env.TRYBOX_TEST_SCENARIO === "expiry" ? 2500 : undefined,
  },
  controller.signal,
  500,
);
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () =>
  console.log("Browser test server running at " + origin),
);
async function shutdown() {
  controller.abort();
  server.close();
  await worker;
  await close();
  process.exit(0);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
