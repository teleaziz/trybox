import { z } from "zod";
import type { Template, TemplateId } from "./contracts";
import { parseImage } from "./images";
import definitions from "./templates.json" with { type: "json" };

export const templateKey = z
  .string()
  .max(40)
  .regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/)
  .refine((id) => id !== "boards" && !Object.hasOwn(Object.prototype, id));
const path = z
  .string()
  .max(256)
  .regex(/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/);
const marker = z.string().trim().min(1).max(128);
const definition = z.strictObject({
  name: z.string().trim().min(1).max(48),
  description: z.string().trim().min(1).max(200),
  image: z.string().nullable(),
  port: z.int().min(1).max(65535),
  open: path,
  probe: z.union([
    z.strictObject({ path, equals: marker }),
    z.strictObject({ path, contains: marker }),
    z.strictObject({ path, jsonCode: z.literal(200) }),
  ]),
  login: z.enum(["username", "email"]).default("username"),
  icon: z
    .enum(["box", "notebook", "database", "columns", "chart"])
    .default("box"),
  theme: z.enum(["peach", "blue", "mint", "violet"]).default("blue"),
  build: z.enum(["standalone", "boards"]).default("standalone"),
});

export const registry = z
  .record(templateKey, definition)
  .superRefine((entries, ctx) => {
    for (const [id, { image }] of Object.entries(entries)) {
      if (image !== null && parseImage(image)?.id !== id)
        ctx.addIssue({
          code: "custom",
          path: [id, "image"],
          message: `Expected ghcr.io/<owner>/trybox-${id}@sha256:<digest> or null before publication.`,
        });
    }
  });
type Spec = z.infer<typeof definition>;
export type TemplateUI = Pick<Spec, "name" | "icon" | "theme" | "login">;
export const specs: Record<TemplateId, Spec> = registry.parse(definitions);
export const templateIds = Object.keys(specs) as TemplateId[];
export function isTemplateId(value: string): value is TemplateId {
  return Object.hasOwn(specs, value);
}

export async function ready(
  id: TemplateId,
  response: Response,
): Promise<boolean> {
  if (response.status !== 200) {
    await response.body?.cancel();
    return false;
  }
  const check = specs[id].probe;
  if ("jsonCode" in check) {
    const data = await response.json().catch(() => null);
    return data?.code === check.jsonCode;
  }
  const text = await response.text();
  return "equals" in check
    ? text === check.equals
    : text.toLowerCase().includes(check.contains.toLowerCase());
}

export const trialMs = 30 * 60_000;
export function catalog(): Template[] {
  return templateIds.map((id) => ({
    id,
    name: specs[id].name,
    description: specs[id].description,
    enabled: true, // Keep older catalog clients working across a deploy.
    trialMinutes: trialMs / 60_000,
  }));
}
export type Images = Partial<Record<TemplateId, string>>;
