import { timingSafeEqual } from "node:crypto";
import { Hono, type Context } from "hono";
import { getSignedCookie, setSignedCookie, deleteCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";
import { streamSession } from "./session-stream";
import { bodyLimit } from "hono/body-limit";
import { serveStatic } from "@hono/node-server/serve-static";
import { z } from "zod";
import { catalog, templateIds } from "./catalog";
import { Problem, Store } from "./store";
import type { SessionNotifications } from "./notifications";

interface Options {
  origin: string;
  invites: string[];
}
function jsonBody<T>(schema: z.ZodType<T>) {
  return validator("json", (value) => {
    const result = schema.safeParse(value);
    if (!result.success) throw new Problem(400, "Invalid request.");
    return result.data;
  });
}

const loginBody = jsonBody(z.strictObject({ inviteCode: z.string().max(512) }));
const launchBody = jsonBody(
  z.strictObject({
    templateId: z.enum(templateIds),
    idempotencyKey: z.uuid(),
  }),
);

export function api(
  store: Store,
  { origin, invites }: Options,
  notifications: SessionNotifications,
) {
  const app = new Hono<{ Variables: { owner: string } }>();
  const cookie = "trybox_railway";
  const signingKey = store.vault.sign("cookies");
  const identities = invites.map((code) => store.vault.sign("invite:" + code));
  const templates = catalog();
  async function signIn(c: Context, id: string) {
    await setSignedCookie(c, cookie, id, signingKey, {
      secure: origin.startsWith("https:"),
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
      maxAge: 86400 * 7,
    });
  }
  app.onError((error, c) => {
    if (error instanceof HTTPException && error.status === 400)
      return c.json({ error: "Invalid request." }, 400);
    if (error instanceof Problem)
      return c.json({ error: error.message }, error.status);
    console.error(
      "Request failed. Check database availability and service configuration.",
    );
    return c.json({ error: "Request failed. Please try again." }, 500);
  });
  app.use("*", async (c, next) => {
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
    await next();
  });
  app.get("/healthz", (c) => c.json({ ok: true }));
  app.use(
    "/api/*",
    bodyLimit({
      maxSize: 65536,
      onError: (c) => c.json({ error: "Request too large." }, 413),
    }),
  );
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      if (c.req.header("origin") !== origin)
        throw new Problem(403, "Invalid request origin.");
      if (
        c.req.method !== "DELETE" &&
        c.req.header("content-type")?.split(";")[0] !== "application/json"
      )
        throw new Problem(400, "Expected JSON.");
    }
    const owner = await getSignedCookie(c, signingKey, cookie);
    if (owner && identities.includes(owner)) c.set("owner", owner);
    await next();
  });
  const routes = app
    .get("/api/me", (c) => c.json({ authenticated: !!c.get("owner") }))
    .post("/api/login", loginBody, async (c) => {
      const { inviteCode } = c.req.valid("json");
      const owner = store.vault.sign("invite:" + inviteCode);
      if (
        !identities.some((id) =>
          timingSafeEqual(Buffer.from(id), Buffer.from(owner)),
        )
      )
        throw new Problem(401, "Invalid invite code.");
      await signIn(c, owner);
      return c.json({ authenticated: true });
    })
    .post("/api/logout", (c) => {
      deleteCookie(c, cookie, { path: "/" });
      return c.body(null, 204);
    })
    .use("/api/*", async (c, next) => {
      if (!c.get("owner")) throw new Problem(401, "Enter your invite code.");
      await next();
    })
    .get("/api/templates", (c) => c.json(templates))
    .get("/api/sessions", async (c) => c.json(await store.list(c.get("owner"))))
    .post("/api/sessions", launchBody, async (c) => {
      const { templateId, idempotencyKey } = c.req.valid("json");
      const row = await store.launch(
        c.get("owner"),
        templateId,
        idempotencyKey,
      );
      return c.json(store.view(row), 202);
    })
    .get("/api/sessions/:id", async (c) =>
      c.json(await store.detail(c.get("owner"), c.req.param("id"))),
    )
    .delete("/api/sessions/:id", async (c) => {
      const row = await store.destroy(c.get("owner"), c.req.param("id"));
      return c.json(store.view(row), 202);
    })
    .get("/api/sessions/:id/events", async (c) => {
      const row = await store.get(c.get("owner"), c.req.param("id"));
      return streamSession(c, store, notifications, row.id);
    });

  app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));
  app.use("*", serveStatic({ root: "./dist/web" }));
  app.get("*", serveStatic({ path: "./dist/web/index.html" }));
  return routes;
}

export type AppType = ReturnType<typeof api>;
