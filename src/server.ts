import { serve } from "@hono/node-server";
import { env, webConfig } from "./config";
import { connect } from "./db";
import { vault } from "./crypto";
import { Store } from "./store";
import { api } from "./api";

const options = webConfig(env("web"));
const { db, close } = await connect(options.connection);
const app = api(new Store(db, vault(options.key)), options);
const server = serve(
  { fetch: app.fetch, port: options.port, hostname: "0.0.0.0" },
  () => console.log("Trybox web ready."),
);
process.once("SIGTERM", () => server.close(() => void close()));
