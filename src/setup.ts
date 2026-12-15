import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
for (const name of [".env", ".env.worker"]) {
  const template = readFileSync(name + ".example", "utf8");
  try {
    writeFileSync(
      name,
      template
        .replace(
          /^CREDENTIAL_KEY=$/m,
          "CREDENTIAL_KEY=" + randomBytes(32).toString("hex"),
        )
        .replace(
          /^INVITE_CODES=$/m,
          "INVITE_CODES=" + randomBytes(24).toString("base64url"),
        ),
      { flag: "wx", mode: 0o600 },
    );
    console.log("Created " + name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    console.log("Preserved existing " + name);
  }
}
