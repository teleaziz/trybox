import { specs, templateIds } from "../src/catalog";
import { randomUUID, randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { webConfig, workerConfig } from "../src/config";

function fixture() {
  return {
    CREDENTIAL_KEY: randomBytes(32).toString("hex"),
    DATABASE_URL: "postgresql://localhost/trybox",
    PUBLIC_ORIGIN: "https://demo.example.com",
    INVITE_CODES: randomUUID(),
    TRIAL_PROJECT_ID: randomUUID(),
    TRIAL_ENVIRONMENT_ID: randomUUID(),
    TRIAL_TOKEN_TYPE: "project",
    TRIAL_TOKEN: randomUUID(),
    ALLOW_LIVE_TRIALS: "true",
  };
}
it("keeps management credentials out of web options and validation errors", () => {
  const values = fixture();
  const options = webConfig(values);
  expect(options.invites).toEqual([values.INVITE_CODES]);
  expect(JSON.stringify(options)).not.toContain(values.TRIAL_TOKEN);
  expect(() => workerConfig({ ...values, TRIAL_TOKEN: "bad" })).toThrow(
    /^Missing or invalid configuration for TRIAL_TOKEN$/,
  );
});
it("requires explicit live mode and dedicated scope", () => {
  const values = fixture();
  for (const invalid of [
    { ALLOW_LIVE_TRIALS: undefined },
    { ALLOW_LIVE_TRIALS: "false" },
    { RAILWAY_PROJECT_ID: values.TRIAL_PROJECT_ID },
  ])
    expect(() => workerConfig({ ...values, ...invalid })).toThrow();
});

it("takes image pins only from the catalog, even with legacy worker settings", () => {
  const values = {
    ...fixture(),
    FLATNOTES_IMAGE: "ghcr.io/other/trybox-flatnotes@sha256:" + "a".repeat(64),
  };
  const { images } = workerConfig(values);
  for (const id of templateIds)
    expect(images[id]).toBe(specs[id].image ?? undefined);
  expect(images.flatnotes).not.toBe(values.FLATNOTES_IMAGE);
  expect(webConfig(values)).not.toHaveProperty("images");
});
