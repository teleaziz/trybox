// Exercise the shipped policy with the PocketBase globals supplied by the host.
// Only a real image test verifies middleware registration and route compatibility.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

function source(path) {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

test("dashboard login permits task edits and blocks privileged operations", () => {
  let check;
  class ForbiddenError extends Error {}
  runInNewContext(source("pocketbase/pb_hooks/guard.pb.js"), {
    ForbiddenError,
    $app: { findCollectionByNameOrId: (name) => ({ id: name + "Id" }) },
    routerUse: (callback) => {
      check = callback;
    },
  });
  function invoke(method, path, signedIn = true) {
    return check({
      request: { method, url: { path, query: () => new URLSearchParams() } },
      json: (status, body) => ({ status, body }),
      hasSuperuserAuth: () => signedIn,
      next: () => true,
    });
  }
  assert.ok(invoke("GET", "/api/health", false));
  assert.ok(invoke("GET", "/_/index.html", false));
  assert.ok(
    invoke("POST", "/api/collections/_superusers/auth-with-password", false),
  );
  const listed = invoke("GET", "/api/collections");
  assert.equal(listed.status, 200);
  assert.equal(listed.body.items.length, 1);
  assert.equal(listed.body.items[0].id, "tasksId");
  assert.throws(() => invoke("GET", "/api/collections", false), ForbiddenError);
  assert.ok(invoke("GET", "/api/collections/tasks/records"));
  for (const path of [
    "/api/collections/meta/scaffolds",
    "/api/collections/meta/oauth2-providers",
  ]) {
    assert.ok(invoke("GET", path));
    assert.throws(() => invoke("GET", path, false), ForbiddenError);
    assert.throws(() => invoke("POST", path), ForbiddenError);
  }
  assert.ok(
    invoke("PATCH", "/api/collections/tasksId/records/abcdefghijklmno"),
  );
  assert.throws(
    () => invoke("GET", "/api/collections/tasks/records", false),
    ForbiddenError,
  );
  for (const [method, path] of [
    ["POST", "/api/collections/_superusers/records"],
    ["PATCH", "/api/collections/_superusers/records/abcdefghijklmno"],
    ["DELETE", "/api/collections/tasks/records/abcdefghijklmno"],
    ["POST", "/api/collections"],
    ["POST", "/api/settings/test/email"],
    ["PATCH", "/api/settings"],
    ["GET", "/api/logs"],
    ["POST", "/api/batch"],
    ["GET", "/api/backups"],
    ["POST", "/api/crons/test"],
  ])
    assert.throws(() => invoke(method, path), ForbiddenError);
});

test("migration fails before writing anything without credentials", () => {
  let migration;
  runInNewContext(source("pocketbase/pb_migrations/1797200000_trial.js"), {
    $os: { getenv: () => "" },
    migrate: (callback) => {
      migration = callback;
    },
  });
  assert.throws(() => migration({}), /invalid trial credentials/);
});
