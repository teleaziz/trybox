import { specs } from "./catalog";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHmac,
} from "node:crypto";
import type { Session, TemplateId } from "./contracts";

export function trialCredentials(template: TemplateId) {
  const username =
    "trial-" +
    randomBytes(6).toString("hex") +
    (specs[template].login === "email" ? "@example.com" : "");
  return { username, password: randomBytes(24).toString("base64url") };
}

export function vault(key: Buffer) {
  if (key.length !== 32) throw new Error("Expected 32-byte key");
  return {
    sign(value: string) {
      return createHmac("sha256", key)
        .update("identity:" + value)
        .digest("hex");
    },
    issue(id: string, template: TemplateId) {
      const { username, password } = trialCredentials(template);
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(id));
      const data = Buffer.concat([
        cipher.update(JSON.stringify({ username, password })),
        cipher.final(),
      ]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
    },
    open(id: string, secret: string): NonNullable<Session["credentials"]> {
      const data = Buffer.from(secret, "base64");
      const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
      cipher.setAAD(Buffer.from(id));
      cipher.setAuthTag(data.subarray(12, 28));
      return JSON.parse(
        Buffer.concat([
          cipher.update(data.subarray(28)),
          cipher.final(),
        ]).toString(),
      );
    },
  };
}
export type Vault = ReturnType<typeof vault>;
