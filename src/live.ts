import { env, workerConfig } from "./config";
import { connect } from "./db";
import { vault } from "./crypto";
import { Store } from "./store";
import { RailwayProvider } from "./railway/index";
import { templateIds } from "./catalog";

export async function live() {
  const { connection, key, scope, images, token, tokenType } = workerConfig(
    env("worker"),
  );
  for (const id of templateIds) {
    if (!images[id])
      console.warn("Unpublished template in src/templates.json:", id);
  }
  const { db, close } = await connect(connection);
  const store = new Store(db, vault(key));
  const provider = new RailwayProvider({ ...scope, token, tokenType });
  return { runtime: { store, scope, provider, images }, close };
}
