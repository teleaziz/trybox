import { env, workerConfig } from "./config";
import { connect, openRunner } from "./db";
import { vault } from "./crypto";
import { Store } from "./store";
import { RailwayProvider } from "./railway/index";
import { templateIds } from "./catalog";
import { track } from "./telemetry";

export async function live(mode: "worker" | "operator" = "worker") {
  const { connection, key, scope, images, token, tokenType } = workerConfig(
    env("worker"),
  );
  for (const id of templateIds) {
    if (!images[id])
      console.warn("Unpublished template in src/templates.json:", id);
  }
  const provider = new RailwayProvider({ ...scope, token, tokenType });
  const credentials = vault(key);
  const pool = await connect(connection);
  const runner = await openRunner(connection).catch(async (error) => {
    await pool.close();
    throw error;
  });
  if (!runner && mode === "worker") {
    await pool.close();
    throw new Error(
      "A Trybox worker is already running against this database.",
    );
  }
  const disconnected = () => {
    console.error(
      "Worker database connection lost. Restart to resume pending steps.",
    );
    process.exit(1);
  };
  runner?.client.on("error", disconnected);
  runner?.client.on("end", disconnected);
  // Inventory checks can run while a job transaction is in progress.
  const inventory = { store: new Store(pool.db, credentials), scope, provider };
  const store = runner ? new Store(runner.db, credentials) : inventory.store;
  return {
    runtime: { store, scope, provider, images, track },
    inventory,
    canRun: !!runner,
    async close() {
      runner?.client.off("end", disconnected);
      await runner?.client.end();
      await pool.close();
    },
  };
}
