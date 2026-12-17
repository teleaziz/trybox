import { serve } from "@hono/node-server";
import { env, webConfig } from "./config";
import { connect } from "./db";
import { vault } from "./crypto";
import { Store } from "./store";
import { api } from "./api";
import { listenForEvents, SessionNotifications } from "./notifications";

const options = webConfig(env("web"));
const { db, close } = await connect(options.connection);
const notifications = new SessionNotifications();
const controller = new AbortController();
const listener = listenForEvents(
  options.connection,
  notifications,
  controller.signal,
);
const app = api(new Store(db, vault(options.key)), options, notifications);
const server = serve(
  { fetch: app.fetch, port: options.port, hostname: "0.0.0.0" },
  () => console.log("Trybox web ready."),
);
function shutdown() {
  controller.abort();
  server.close(() => void Promise.all([listener, close()]));
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
