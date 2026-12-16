import { timingSafeEqual } from "node:crypto";
import { Hono, type Context } from "hono";
import { getSignedCookie, setSignedCookie, deleteCookie } from "hono/cookie";
import { streamSSE } from "hono/streaming";
import { bodyLimit } from "hono/body-limit";
import { serveStatic } from "@hono/node-server/serve-static";
import { z } from "zod";
import { catalog, templateIds } from "./catalog";
import { Problem, Store } from "./store";

interface Options {
  origin: string;
  invites: string[];
}
async function parse<T>(c: Context, schema: z.ZodType<T>) {
  const result = schema.safeParse(await c.req.json().catch(() => null));
  if (!result.success) throw new Problem(400, "Invalid request.");
  return result.data;
}

export function api(store: Store, { origin, invites }: Options) {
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
  app.get("/api/me", async (c) => {
    return c.json({ authenticated: !!c.get("owner") });
  });
  app.post("/api/login", async (c) => {
    const { inviteCode } = await parse(
      c,
      z.strictObject({ inviteCode: z.string().max(512) }),
    );
    const owner = store.vault.sign("invite:" + inviteCode);
    if (
      !identities.some((id) =>
        timingSafeEqual(Buffer.from(id), Buffer.from(owner)),
      )
    )
      throw new Problem(401, "Invalid invite code.");
    await signIn(c, owner);
    return c.json({ authenticated: true });
  });
  app.post("/api/logout", (c) => {
    deleteCookie(c, cookie, { path: "/" });
    return c.body(null, 204);
  });
  app.use("/api/*", async (c, next) => {
    if (!c.get("owner")) throw new Problem(401, "Enter your invite code.");
    await next();
  });
  app.get("/api/templates", (c) => c.json(templates));
  app.get("/api/sessions", async (c) =>
    c.json(await store.list(c.get("owner"))),
  );
  app.post("/api/sessions", async (c) => {
    const body = await parse(
      c,
      z.strictObject({
        templateId: z.enum(templateIds),
        idempotencyKey: z.uuid(),
      }),
    );
    const row = await store.launch(
      c.get("owner"),
      body.templateId,
      body.idempotencyKey,
    );
    return c.json(store.view(row), 202);
  });
  app.get("/api/sessions/:id", async (c) => {
    const row = await store.get(c.get("owner"), c.req.param("id"));
    return c.json({
      ...store.view(row, true),
      events: await store.history(row.id),
    });
  });
  app.delete("/api/sessions/:id", async (c) =>
    c.json(
      store.view(await store.destroy(c.get("owner"), c.req.param("id"))),
      202,
    ),
  );
  app.get("/api/sessions/:id/events", async (c) => {
    const row = await store.get(c.get("owner"), c.req.param("id"));
    let last = Number(c.req.header("last-event-id")) || 0;
    if (!Number.isSafeInteger(last) || last < 0 || last > 2147483647) last = 0;
    c.header("X-Accel-Buffering", "no");
    return streamSSE(
      c,
      async (stream) => {
        // Short-lived streams reauthorize on reconnect and work through idle proxy timeouts.
        for (let i = 0; i < 60 && !stream.aborted; i++) {
          for (const event of await store.history(row.id, last)) {
            await stream.writeSSE({
              data: JSON.stringify(event),
              id: String(event.id),
            });
            last = event.id;
          }
          if (i % 10 === 0) await stream.write(": keepalive\n\n");
          await stream.sleep(1000);
        }
      },
      async () => {},
    );
  });
  app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));
  app.use("*", serveStatic({ root: "./dist/web" }));
  app.get("*", serveStatic({ path: "./dist/web/index.html" }));
  return app;
}
