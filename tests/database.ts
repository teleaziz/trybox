import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { initialize, type DB } from "../src/db";

export async function testDatabase() {
  const client = new PGlite();
  const db: DB = drizzle(client);
  await initialize(db);
  return { db, close: () => client.close() };
}
