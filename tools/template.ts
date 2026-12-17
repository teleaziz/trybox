import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { isTemplateId, templateIds } from "../src/catalog";
import definitions from "../src/templates.json" with { type: "json" };
import { imageAccessible } from "../src/railway/registry";
import {
  buildArgs,
  publishTag,
  pushedPin,
  scaffold,
  smokePath,
} from "./templates";

export async function main([command, id, option, ...extra]: string[]) {
  if (command === "list" && id === undefined) {
    console.table(
      templateIds.map((id) => ({
        id,
        image: definitions[id].image ?? "unpublished",
      })),
    );
    console.log(
      "Catalog only. Use pnpm check:images <id> for anonymous GHCR access.",
    );
    return;
  }
  if (command === "add" && id && option === undefined) {
    scaffold(".", id);
    console.log(
      "Added " +
        id +
        ". Edit src/templates.json and templates/" +
        id +
        "/, then run pnpm template test " +
        id +
        ".",
    );
    return;
  }
  if (
    !id ||
    !isTemplateId(id) ||
    extra.length ||
    !(
      (command === "test" &&
        (option === undefined || option === "--capture")) ||
      (command === "publish" && option)
    )
  )
    throw new Error(
      "Usage: pnpm template list | add <id> | test <id> [--capture] | publish <id> <tag>",
    );
  const tag =
    command === "publish"
      ? publishTag(id, process.env.GHCR_OWNER ?? "", option)
      : null;
  if (!existsSync(smokePath(id))) throw new Error("Missing " + smokePath(id));
  console.log("Building " + id + " for linux/amd64…");
  const image = execFileSync("docker", buildArgs(id), {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(image))
    throw new Error("Expected a local Docker image ID.");
  execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "templates/smoke.mjs",
      id,
      image,
      ...(!tag && option ? [option] : []),
    ],
    { stdio: "inherit" },
  );
  if (!tag) return;
  execFileSync("docker", ["tag", image, tag], { stdio: "inherit" });
  const output = execFileSync("docker", ["push", tag], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  const pin = pushedPin(tag, output);
  const entry = JSON.stringify(
    { [id]: { ...definitions[id], image: pin } },
    null,
    2,
  );
  const instruction = "Update the " + id + " entry in src/templates.json";
  console.log(instruction);
  console.log(entry);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      instruction + "\n\n```json\n" + entry + "\n```\n",
    );
  if (!(await imageAccessible(pin).catch(() => false)))
    throw new Error(
      "Pushed, but anonymous access is unverified. Check package visibility, update src/templates.json and retry pnpm check:images " +
        id +
        " before deploying.",
    );
  console.log(
    "Public digest verified. Review and commit the catalog change before deploying.",
  );
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main(process.argv.slice(2)).catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
