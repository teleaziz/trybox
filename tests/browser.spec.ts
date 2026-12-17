import { existsSync } from "node:fs";
import { specs, templateIds } from "../src/catalog";
import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, path: string) {
  await page.goto(path);
  await page.getByLabel("Invite code").fill(process.env.TRYBOX_TEST_INVITE!);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}

test("requires an invite and signs out on request", async ({ page }) => {
  await signIn(page, "/");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Invite code")).toBeVisible();
  expect((await page.request.get("/api/sessions")).status()).toBe(401);
});

test("catalog previews and session capacity fit narrow and wide screens", async ({
  page,
}) => {
  await signIn(page, "/");
  const capacity = page.getByRole("link", { name: "0 of 2 sessions active" });
  await expect(capacity).toBeVisible();
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: test.info().outputPath("catalog.png"),
    fullPage: true,
    animations: "disabled",
  });
  for (const width of [1280, 768, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(capacity).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const preview = page.getByRole("button", { name: "Preview Flatnotes" });
    await preview.click();
    const dialog = page.getByRole("dialog", { name: "Flatnotes preview" });
    await expect(dialog.getByRole("img")).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(preview).toBeFocused();
  }
  await capacity.click();
  await expect(
    page.getByRole("heading", { name: "No sessions yet" }),
  ).toBeVisible();
});

for (const id of templateIds) {
  const { name, login, open } = specs[id];
  test(
    name + " opens the assigned HTTPS domain and releases access on destroy",
    async ({ page, context }) => {
      if (id === "pocketbase" || id === "vikunja")
        await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, "/");
      const launch = page.getByRole("button", {
        name: "Try " + name,
        exact: true,
      });
      await expect(launch).toBeVisible();
      if (existsSync("web/public/" + id + ".png")) {
        const image = page.getByRole("img", {
          name: name + " interface",
          exact: true,
        });
        await expect(image).toHaveAttribute("src", "/" + id + ".png");
        await expect(image).toHaveJSProperty("naturalWidth", 1120);
      } else {
        await expect(
          page
            .getByRole("article")
            .filter({ has: launch })
            .locator(".preview-fallback"),
        ).toBeVisible();
      }
      await launch.click();
      const link = page.getByRole("link", { name: "Open app" });
      await expect(link).toBeVisible();
      const sessionPath = new URL(page.url()).pathname;
      const url = new URL((await link.getAttribute("href"))!);
      expect(url.protocol).toBe("https:");
      expect(url.hostname).toMatch(/^trybox-[a-f0-9]{24}\.invalid$/);
      expect(url.pathname).toBe(open);
      expect(url.search).toBe("");
      await expect(
        page.getByLabel(login === "email" ? "Email" : "Username", {
          exact: true,
        }),
      ).not.toHaveValue("");
      await expect(
        page.getByLabel("Password", { exact: true }),
      ).toHaveAttribute("type", "password");
      await page.reload();
      await expect(link).toHaveAttribute("href", url.href);

      // Intercept the external navigation so no request leaves the test browser.
      await context.route(url.href, (route) =>
        route.fulfill({ status: 200, body: "" }),
      );
      const [app] = await Promise.all([
        context.waitForEvent("page"),
        link.click(),
      ]);
      await expect(app).toHaveURL(url.href);
      await app.close();
      await page.getByRole("button", { name: "Destroy", exact: true }).click();
      await page.getByRole("button", { name: "Destroy session" }).click();
      await expect(
        page.getByText("Session destroyed", { exact: true }),
      ).toBeVisible();
      await expect(link).toHaveCount(0);
      await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
      await page
        .getByRole("navigation")
        .getByRole("link", { name: "My sessions" })
        .click();
      await expect(page.locator(`a[href="${sessionPath}"]`)).toContainText(
        "Destroyed",
      );
    },
  );
}
test("cancel a launch", async ({ page }) => {
  await signIn(page, "/");
  await page.getByRole("button", { name: "Try Flatnotes" }).click();
  await page.getByRole("button", { name: "Cancel launch" }).click();
  await expect(
    page.getByText("Session destroyed", { exact: true }),
  ).toBeVisible();
});
test("failed launch survives refresh", async ({ page }) => {
  await signIn(page, "http://127.0.0.1:3101");
  await page.getByRole("button", { name: "Try Flatnotes" }).click();
  await expect(page.getByText("Launch failed", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Launch failed", { exact: true })).toBeVisible();
});
test("a failed cleanup updates after operator recovery without a reload", async ({
  page,
}) => {
  const id = "b9268759-d48a-4994-a1c7-435f8d2b03af";
  let removed = false;
  await page.clock.install();
  await page.route(`**/api/sessions/${id}`, (route) =>
    route.fulfill({
      json: {
        id,
        templateId: "flatnotes",
        phase: removed ? "destroyed" : "cleanup_failed",
        createdAt: new Date().toISOString(),
        readyAt: null,
        expiresAt: null,
        credentials: null,
        url: null,
        error: null,
        cleanupError: removed ? null : "Operator review required.",
        events: [],
      },
    }),
  );
  await signIn(page, `/sessions/${id}`);
  await expect(page.getByText(/service may still be running/)).toBeVisible();
  removed = true;
  await page.clock.fastForward(16_000);
  await expect(
    page.getByRole("heading", { name: "Session destroyed" }),
  ).toBeVisible();
  await expect(page.getByText("Operator review required.")).toHaveCount(0);
});
test("expiry while the trial tab is closed", async ({ page, context }) => {
  await signIn(page, "http://127.0.0.1:3102");
  await page.getByRole("button", { name: "Try Flatnotes" }).click();
  await expect(page.getByRole("link", { name: "Open app" })).toBeVisible();
  const url = page.url();
  await page.close();
  await expect
    .poll(
      async () =>
        (
          await (
            await context.request.get(
              url.replace("/sessions/", "/api/sessions/"),
            )
          ).json()
        ).phase,
    )
    .toBe("expired");
  const reopened = await context.newPage();
  await reopened.goto(url);
  await expect(
    reopened.getByText("Session expired", { exact: true }),
  ).toBeVisible();
});

test("an unavailable trial hides access and still offers destruction", async ({
  page,
}) => {
  const id = "783d1aa4-c0bf-444a-9196-279fda8cf201";
  await page.route(`**/api/sessions/${id}/events*`, (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route(`**/api/sessions/${id}`, (route) =>
    route.fulfill({
      json: {
        id,
        templateId: "flatnotes",
        phase: "unavailable",
        createdAt: new Date().toISOString(),
        readyAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 600000).toISOString(),
        credentials: null,
        url: null,
        error: null,
        cleanupError: null,
        events: [],
      },
    }),
  );
  await signIn(page, `/sessions/${id}`);
  await expect(
    page.getByRole("heading", { name: "Trial unavailable" }),
  ).toBeVisible();
  await expect(page.getByText(/\d+:\d+ left/)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Temporary login" }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open app" })).toHaveCount(0);
  await page.getByRole("button", { name: "Destroy", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Destroy session" }),
  ).toBeVisible();
});

test("a cleanup failure still occupies a catalog slot", async ({ page }) => {
  await page.route("**/api/sessions", (route) =>
    route.fulfill({
      json: [
        { phase: "ready" },
        { phase: "cleanup_failed" },
        { phase: "failed" },
        { phase: "expired" },
        { phase: "destroyed" },
      ],
    }),
  );
  await signIn(page, "/");
  await expect(
    page.getByRole("link", { name: "2 of 2 sessions active" }),
  ).toBeVisible();
  await expect(page.getByText(/failed cleanup holds its slot/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Try Flatnotes" }),
  ).toBeDisabled();
});

test("a retry after losing the launch response and refreshing reuses the same session", async ({
  page,
}) => {
  const keys: string[] = [];
  let created: string | undefined;
  await page.route("**/api/sessions", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    keys.push(route.request().postDataJSON().idempotencyKey);
    if (keys.length > 1) return route.continue();
    const response = await route.fetch();
    created = (await response.json()).id;
    await route.abort();
  });
  await signIn(page, "/");
  const before = await (await page.request.get("/api/sessions")).json();
  const launch = page.getByRole("button", { name: "Try Flatnotes" });
  await launch.click();
  await expect(page.getByText(/reach Trybox/)).toBeVisible();
  await page.reload();
  await launch.click();
  await expect(page).toHaveURL(new RegExp("/sessions/" + created + "$"));
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  const response = await page.request.get("/api/sessions");
  expect(await response.json()).toHaveLength(before.length + 1);
  expect(
    (
      await page.request.delete("/api/sessions/" + created, {
        headers: { origin: new URL(page.url()).origin },
      })
    ).ok(),
  ).toBe(true);
});

test("an open stream delivers launch progress without polling for each step", async ({
  page,
}) => {
  await signIn(page, "/");
  const reads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && /^\/api\/sessions\/[^/]+$/.test(path))
      reads.push(path);
  });
  await page.clock.install();
  await page.getByRole("button", { name: "Try Flatnotes" }).click();
  await expect(page.getByRole("link", { name: "Open app" })).toBeVisible();
  await expect(page.getByText("Trial service created.")).toBeVisible();
  const path = new URL(page.url()).pathname;
  // The initial snapshot and the authenticated login read are the only GETs.
  expect(reads).toEqual(["/api" + path, "/api" + path]);
  await page.clock.fastForward(16_000);
  await expect(page.getByRole("link", { name: "Open app" })).toBeVisible();
  await page.getByRole("button", { name: "Destroy", exact: true }).click();
  await page.getByRole("button", { name: "Destroy session" }).click();
  await expect(
    page.getByText("Session destroyed", { exact: true }),
  ).toBeVisible();
  expect(reads).toHaveLength(2);
});

test("recovers with a snapshot when the event endpoint is unavailable", async ({
  page,
}) => {
  const id = "1394634e-00ed-46ba-b14b-5e7cc9f9d6cc";
  await page.clock.install();
  let reads = 0;
  await page.route(`**/api/sessions/${id}/events*`, (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route(`**/api/sessions/${id}`, (route) =>
    route.fulfill({
      json: {
        id,
        templateId: "flatnotes",
        phase: ++reads === 1 ? "creating" : "destroyed",
        createdAt: new Date().toISOString(),
        credentials: null,
        url: null,
        events: [],
        expiresAt: null,
        readyAt: null,
        error: null,
        cleanupError: null,
      },
    }),
  );
  await signIn(page, "/sessions/" + id);
  await expect(
    page.getByRole("heading", { name: "Starting Flatnotes" }),
  ).toBeVisible();
  await page.clock.fastForward(16_000);
  await expect(
    page.getByText("Session destroyed", { exact: true }),
  ).toBeVisible();
});

test("signing out clears an open trial in another tab", async ({
  page,
  context,
}) => {
  await signIn(page, "/");
  await page.getByRole("button", { name: "Try Flatnotes" }).click();
  await expect(page.getByRole("link", { name: "Open app" })).toBeVisible();
  const path = new URL(page.url()).pathname;
  const other = await context.newPage();
  await other.goto("/");
  await other.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Invite code")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
  await other.close();
  await signIn(page, path);
  await page.getByRole("button", { name: "Destroy", exact: true }).click();
  await page.getByRole("button", { name: "Destroy session" }).click();
  await expect(
    page.getByText("Session destroyed", { exact: true }),
  ).toBeVisible();
});
