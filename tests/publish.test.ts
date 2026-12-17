import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import definitions from "../src/templates.json" with { type: "json" };
import { main } from "../tools/template";

const { exec, accessible } = vi.hoisted(() => ({
  exec: vi.fn(),
  accessible: vi.fn(),
}));
vi.mock("node:child_process", () => ({ execFileSync: exec }));
vi.mock("../src/railway/registry", () => ({ imageAccessible: accessible }));

const image = "sha256:" + "b".repeat(64);
const digest = "sha256:" + "a".repeat(64);
const remote = "ghcr.io/example/trybox-grafana";
const entry = JSON.stringify(
  { grafana: { ...definitions.grafana, image: remote + "@" + digest } },
  null,
  2,
);
const release = ["publish", "grafana", "v2"];

beforeEach(() => {
  vi.stubEnv("GHCR_OWNER", "example");
  vi.stubEnv("GITHUB_STEP_SUMMARY", undefined);
  vi.spyOn(console, "log").mockImplementation(() => {});
  exec.mockReset().mockReturnValueOnce(image);
  accessible.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("pushes only the local ID that passed smoke and verifies the registry digest", async () => {
  exec
    .mockReturnValueOnce(undefined)
    .mockReturnValueOnce(undefined)
    .mockReturnValueOnce("v2: digest: " + digest + " size: 123");
  const dir = mkdtempSync(join(tmpdir(), "trybox-publish-"));
  try {
    const summary = join(dir, "summary.md");
    vi.stubEnv("GITHUB_STEP_SUMMARY", summary);
    await main(release);
    const output = readFileSync(summary, "utf8");
    expect(output).toContain("src/templates.json");
    expect(output).toContain(entry);
  } finally {
    rmSync(dir, { recursive: true });
  }
  expect(exec.mock.calls.map(([command, args]) => [command, args])).toEqual([
    [
      "docker",
      expect.arrayContaining([
        "build",
        "--target",
        "grafana",
        "templates/boards",
      ]),
    ],
    [
      process.execPath,
      ["--import", "tsx", "templates/smoke.mjs", "grafana", image],
    ],
    ["docker", ["tag", image, remote + ":v2"]],
    ["docker", ["push", remote + ":v2"]],
  ]);
  expect(accessible).toHaveBeenCalledWith(remote + "@" + digest);
  expect(console.log).toHaveBeenCalledWith(entry);
});
it("stops before tagging and pushing on a failed smoke test", async () => {
  exec.mockImplementationOnce(() => {
    throw new Error("login failed");
  });
  await expect(main(release)).rejects.toThrow("login failed");
  expect(exec).toHaveBeenCalledTimes(2);
  expect(accessible).not.toHaveBeenCalled();
});
it("reports a private package after printing a recoverable pin", async () => {
  exec.mockReturnValue("v2: digest: " + digest + " size: 123");
  accessible.mockResolvedValue(false);
  await expect(main(release)).rejects.toThrow("pnpm check:images grafana");
  expect(console.log).toHaveBeenCalledWith(entry);
});
it("rejects unknown apps and extra flags before Docker runs", async () => {
  await expect(main(["test", "../other"])).rejects.toThrow();
  await expect(main(["test", "grafana", "--push"])).rejects.toThrow();
  await expect(main(["publish", "grafana"])).rejects.toThrow();
  expect(exec).not.toHaveBeenCalled();
});
