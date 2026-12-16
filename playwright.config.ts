import { randomUUID } from "node:crypto";
import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";

process.env.TRYBOX_TEST_INVITE ??= randomUUID();
const base = (port: number) => "http://127.0.0.1:" + port;
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  workers: 1,
  use: {
    baseURL: base(3100),
    channel: existsSync("/Applications/Google Chrome.app")
      ? "chrome"
      : undefined,
  },
  expect: { timeout: 12000 },
  webServer: ["normal", "failure", "expiry"].map((scenario, i) => ({
    command: "node --import tsx tests/browser-server.ts",
    env: { TRYBOX_TEST_PORT: String(3100 + i), TRYBOX_TEST_SCENARIO: scenario },
    url: base(3100 + i) + "/healthz",
    timeout: 60000,
  })),
});
