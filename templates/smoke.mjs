// Run by the template CLI against a local Docker image only.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { specs, isTemplateId, ready } from "../src/catalog.ts";
import { trialCredentials } from "../src/crypto.ts";
import { smokePath } from "../tools/templates.ts";

const [app, tag, captureFlag] = process.argv.slice(2);
if (!isTemplateId(app) || !/^sha256:[a-f0-9]{64}$/.test(tag))
  throw new Error("Use pnpm template test <id>.");
const { smoke, capture: view } = await import("../" + smokePath(app));
if (typeof smoke !== "function") throw new Error("Missing smoke test");
const { port, probe, open } = specs[app];
const { username, password } = trialCredentials(app);
function docker(...args) {
  return execFileSync("docker", args, {
    encoding: "utf8",
    timeout: 30000,
    env: {
      ...process.env,
      TRYBOX_USERNAME: username,
      TRYBOX_PASSWORD: password,
    },
  }).trim();
}
const start = Date.now();
const id = docker(
  "run",
  "-d",
  "--pull=never",
  "--platform",
  "linux/amd64",
  "--rm",
  "--memory",
  "512m",
  "--cpus",
  "0.5",
  "-p",
  "127.0.0.1::" + port,
  "-e",
  "TRYBOX_USERNAME",
  "-e",
  "TRYBOX_PASSWORD",
  tag,
);
try {
  const host = docker("port", id, port + "/tcp");
  if (!/^127\.0\.0\.1:\d+$/.test(host))
    throw new Error("Expected a local binding");
  const origin = "http://" + host;
  for (let i = 0; i < 60; i++) {
    const healthy = await fetch(origin + probe.path, {
      signal: AbortSignal.timeout(1500),
      redirect: "manual",
    })
      .then((response) => ready(app, response))
      .catch(() => false);
    if (healthy) {
      console.log(app + " ready after " + (Date.now() - start) + " ms.");
      break;
    }
    if (i === 59) throw new Error("Readiness timed out");
    await sleep(500);
  }

  let token;
  async function request(path, method = "GET", body, expected = [200]) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = token;
    const response = await fetch(origin + "/api/" + path, {
      method,
      body: JSON.stringify(body),
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!expected.includes(response.status))
      throw new Error(method + " " + path + " returned " + response.status);
    return response.ok ? response.json() : null;
  }

  await smoke({
    request,
    username,
    password,
    authorize(value) {
      token = value;
    },
  });
  console.log(app + " passed readiness, authentication, seed and edit checks.");
  if (captureFlag === "--capture") await capture(origin);
} finally {
  docker("stop", "--time", "5", id);
}

async function capture(origin) {
  if (!view)
    throw new Error("Add capture settings to this app’s smoke test first.");
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({
    channel: existsSync("/Applications/Google Chrome.app")
      ? "chrome"
      : undefined,
  });
  const page = await browser.newPage({
    viewport: view.viewport ?? { width: 1120, height: 700 },
    deviceScaleFactor: view.scale ?? 1,
  });
  try {
    page.setDefaultTimeout(10000);
    await page.goto(origin + open);
    await page
      .locator('input[type="text"], input[type="email"], input:not([type])')
      .first()
      .fill(username);
    await page.locator('input[type="password"]').first().fill(password);
    await page.keyboard.press("Enter");
    if (view.afterLogin) await view.afterLogin(page);
    else await page.getByText(view.ready).first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.getByText(username, { exact: true }).evaluateAll((elements) => {
      for (const el of elements) el.textContent = "Trial user";
    });
    const body = await page.locator("body").innerText();
    if (body.includes(username) || body.includes(password)) throw new Error();
    await page.screenshot({
      path: "web/public/" + app + ".png",
      animations: "disabled",
    });
  } catch {
    throw new Error(
      "Preview capture failed. Check login selectors and visible trial details before retrying.",
    );
  } finally {
    await browser.close();
  }
}
