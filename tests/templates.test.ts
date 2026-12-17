import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import {
  catalog,
  isTemplateId,
  ready,
  registry,
  specs,
  templateIds,
} from "../src/catalog";
import { trialCredentials } from "../src/crypto";
import {
  buildArgs,
  publishTag,
  pushedPin,
  scaffold,
  smokePath,
} from "../tools/templates";

it("scaffolds a standalone app without overwriting files or passing unfinished checks", async () => {
  const root = mkdtempSync(join(tmpdir(), "trybox-test-"));
  try {
    mkdirSync(join(root, "src"));
    mkdirSync(join(root, "templates"));
    const file = join(root, "src/templates.json");
    writeFileSync(file, JSON.stringify({ flatnotes: specs.flatnotes }));
    for (const id of [
      "../escape",
      "a b",
      "--help",
      "boards",
      "constructor",
      "flatnotes",
    ])
      expect(() => scaffold(root, id)).toThrow();
    mkdirSync(join(root, "templates/existing"));
    expect(() => scaffold(root, "existing")).toThrow();
    scaffold(root, "sample-app");
    const entries = registry.parse(JSON.parse(readFileSync(file, "utf8")));
    expect(Object.keys(entries)).toEqual(["flatnotes", "sample-app"]);
    expect(entries["sample-app"]).toMatchObject({
      name: "Sample App",
      image: null,
      login: "username",
      build: "standalone",
    });
    expect(() => scaffold(root, "sample-app")).toThrow();
    const hook = await import(
      pathToFileURL(join(root, "templates/sample-app/smoke.mjs")).href
    );
    await expect(hook.smoke({})).rejects.toThrow(/Implement/);
    expect(existsSync(join(root, ".env"))).toBe(false);
  } finally {
    rmSync(root, { recursive: true });
  }
});

it("rejects unsafe paths, commands, environment, image, and build overrides", () => {
  for (const overrides of [
    { open: "//example.org" },
    { open: "/../other" },
    { open: "/\\evil" },
    { port: 65536 },
    { probe: { path: "https://example.org/", equals: "ok" } },
    { probe: { path: "/", contains: " " } },
    { image: "unreviewed" },
    { command: "run" },
    { env: {} },
    { build: "../other" },
    { editor: "sample" },
    { enabled: true },
    { defaultEnabled: false },
  ])
    expect(
      registry.safeParse({ flatnotes: { ...specs.flatnotes, ...overrides } })
        .success,
    ).toBe(false);
  expect(isTemplateId("constructor")).toBe(false);
});

it.each(templateIds)(
  "wires %s to a build, smoke check, login and public catalog entry",
  (id) => {
    const args = buildArgs(id);
    expect(existsSync(args.at(-1) + "/Dockerfile")).toBe(true);
    expect(existsSync(smokePath(id))).toBe(true);
    expect(trialCredentials(id).username.endsWith("@example.com")).toBe(
      specs[id].login === "email",
    );
    expect(catalog().find((x) => x.id === id)).toEqual({
      id,
      name: specs[id].name,
      description: specs[id].description,
      icon: specs[id].icon,
      login: specs[id].login,
      theme: specs[id].theme,
      enabled: true,
      trialMinutes: 30,
    });
  },
);

it("matches the pinned PocketBase JSON and refuses redirects and generic success pages", async () => {
  expect(await ready("pocketbase", Response.json({ code: 200 }))).toBe(true);
  expect(await ready("pocketbase", Response.json({ status: 200 }))).toBe(false);
  expect(await ready("pocketbase", new Response("OK"))).toBe(false);
  expect(
    await ready("grafana", new Response("grafana ready", { status: 302 })),
  ).toBe(false);
});

it("allows unpublished scaffolds and accepts only matching GHCR digests", () => {
  const ref = "ghcr.io/example/trybox-flatnotes@sha256:" + "a".repeat(64);
  const valid = (image: unknown) =>
    registry.safeParse({ flatnotes: { ...specs.flatnotes, image } }).success;
  expect(valid(ref)).toBe(true);
  expect(valid(null)).toBe(true);
  for (const image of [
    undefined,
    "",
    ref.slice(0, -1),
    ref.replace("flatnotes", "grafana"),
    ref.replace("ghcr.io", "example.com"),
    "ghcr.io/example/trybox-flatnotes:latest",
  ])
    expect(valid(image)).toBe(false);
});

it("uses the pushed registry digest and refuses unreviewed release arguments", () => {
  const tag = publishTag("grafana", "Example", "v2");
  const digest = "sha256:" + "a".repeat(64);
  expect(pushedPin(tag, "v2: digest: " + digest + " size: 123")).toBe(
    "ghcr.io/example/trybox-grafana@" + digest,
  );
  expect(() => pushedPin(tag, digest)).toThrow();
  expect(() => publishTag("grafana", "a/b", "v2")).toThrow();
  expect(() => publishTag("grafana", "example", "latest")).toThrow();
});
