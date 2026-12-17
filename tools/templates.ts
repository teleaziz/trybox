import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { registry, specs, templateKey } from "../src/catalog";
import type { TemplateId } from "../src/contracts";

export function scaffold(root: string, id: string) {
  if (!templateKey.safeParse(id).success)
    throw new Error(
      "Use a lowercase app ID such as my-app (up to 40 characters).",
    );
  const file = join(root, "src/templates.json");
  const entries = JSON.parse(readFileSync(file, "utf8"));
  if (Object.hasOwn(entries, id)) throw new Error("Already registered: " + id);
  const name = id
    .split("-")
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
  entries[id] = {
    name,
    description: "Explore a sample workspace in " + name + ".",
    image: null,
    port: 8080,
    open: "/",
    probe: { path: "/_trybox/" + id, equals: id + " ready" },
  };
  registry.parse(entries);
  const dir = join(root, "templates", id);
  mkdirSync(dir); // Never overwrite an existing app directory.
  writeFileSync(
    join(dir, ".dockerignore"),
    ".env*\n*.pem\nsmoke.mjs\nnode_modules\n",
  );
  writeFileSync(
    join(dir, "Dockerfile"),
    [
      "# Start from a reviewed FROM image@sha256:<digest>.",
      "# Seed an editable workspace and require TRYBOX_USERNAME and TRYBOX_PASSWORD.",
      "# Serve on 8080 as a non-root user. Match open and probe in src/templates.json.",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(dir, "smoke.mjs"),
    [
      "// request(path, method, body, expectedStatuses) calls /api/<path> on loopback.",
      "// See templates/flatnotes/smoke.mjs for a complete example.",
      "export async function smoke({ request, authorize, username, password }) {",
      '  throw new Error("Implement anonymous denial, login, seed and edit checks first.");',
      "}",
      "",
    ].join("\n"),
  );
  writeFileSync(file + ".tmp", JSON.stringify(entries, null, 2) + "\n", {
    flag: "wx",
  });
  renameSync(file + ".tmp", file);
}

export function smokePath(id: TemplateId) {
  return specs[id].build === "boards"
    ? "templates/boards/" + id + ".smoke.mjs"
    : "templates/" + id + "/smoke.mjs";
}

export function buildArgs(id: TemplateId) {
  const context =
    specs[id].build === "boards"
      ? ["--target", id, "templates/boards"]
      : ["templates/" + id];
  return [
    "build",
    "--quiet",
    "--platform",
    "linux/amd64",
    "-t",
    "trybox-" + id + ":trial",
    ...context,
  ];
}

export function publishTag(id: TemplateId, owner: string, tag: string) {
  if (
    !/^[a-z0-9][a-z0-9-]*$/i.test(owner) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(tag) ||
    tag === "latest"
  )
    throw new Error("Set GHCR_OWNER and supply an explicit release tag.");
  return "ghcr.io/" + owner.toLowerCase() + "/trybox-" + id + ":" + tag;
}

export function pushedPin(tag: string, output: string) {
  const digest = /\bdigest: (sha256:[a-f0-9]{64})\b/.exec(output)?.[1];
  if (!digest)
    throw new Error(
      "Push completed without a recognized registry digest. Inspect the remote tag before deploying.",
    );
  return tag.split(":")[0] + "@" + digest;
}
