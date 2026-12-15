import { specs, templateIds, type Images } from "./catalog";
import { config } from "dotenv";
import { z } from "zod";

export function env(role: "web" | "worker") {
  config({ path: [".env." + role, ".env"], quiet: true });
  return process.env;
}
export function required<T>(
  key: string,
  schema: z.ZodType<T>,
  values: NodeJS.ProcessEnv = process.env,
): T {
  const parsed = schema.safeParse(values[key]);
  if (!parsed.success)
    throw new Error("Missing or invalid configuration for " + key);
  return parsed.data;
}

export function shared(values: NodeJS.ProcessEnv) {
  return {
    connection: required(
      "DATABASE_URL",
      z.url({ protocol: /^postgres(ql)?$/ }),
      values,
    ),
    key: Buffer.from(
      required("CREDENTIAL_KEY", z.string().regex(/^[a-f0-9]{64}$/i), values),
      "hex",
    ),
  };
}
export function webConfig(values: NodeJS.ProcessEnv) {
  const origin = required(
    "PUBLIC_ORIGIN",
    z.url().refine((v) => {
      const url = new URL(v);
      return (
        v === url.origin &&
        (url.protocol === "https:" ||
          (["localhost", "127.0.0.1"].includes(url.hostname) &&
            url.protocol === "http:"))
      );
    }),
    values,
  );
  const invites = required(
    "INVITE_CODES",
    z
      .string()
      .transform((s) => s.split(",").map((c) => c.trim()))
      .pipe(z.array(z.string().min(20).max(512)).min(1)),
    values,
  );
  return {
    ...shared(values),
    origin,
    invites,
    port: required(
      "PORT",
      z.coerce.number().int().min(1).max(65535).default(3000),
      values,
    ),
  };
}
export function workerConfig(values: NodeJS.ProcessEnv) {
  const base = shared(values);
  const scope = {
    projectId: required("TRIAL_PROJECT_ID", z.uuid(), values),
    environmentId: required("TRIAL_ENVIRONMENT_ID", z.uuid(), values),
  };
  if (scope.projectId === values.RAILWAY_PROJECT_ID)
    throw new Error("The platform project cannot host trials.");
  required("ALLOW_LIVE_TRIALS", z.literal("true"), values);
  const token = required("TRIAL_TOKEN", z.string().trim().min(10), values);
  const tokenType = required(
    "TRIAL_TOKEN_TYPE",
    z.enum(["project", "workspace"]),
    values,
  );
  const images: Images = {};
  for (const id of templateIds) {
    const pin = specs[id].image;
    if (pin) images[id] = pin;
  }
  return { ...base, scope, images, token, tokenType };
}
