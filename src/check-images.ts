import { isTemplateId, specs, templateIds } from "./catalog";
import { imageAccessible } from "./railway/registry";

const requested = process.argv.slice(2);
if (requested.some((id) => !isTemplateId(id)))
  throw new Error("Unknown template");
for (const id of templateIds) {
  if (requested.length && !requested.includes(id)) continue;
  const pin = specs[id].image;
  if (!pin) {
    console.error(id, "has no published image in src/templates.json.");
    process.exitCode = 1;
    continue;
  }
  try {
    if (await imageAccessible(pin)) {
      console.log(id, "verified public manifest at catalog digest.");
      continue;
    }
    console.error(
      id,
      "unavailable. Check the pinned digest and GHCR package visibility.",
    );
  } catch {
    console.error(id, "could not reach GHCR. Retry later.");
  }
  process.exitCode = 1;
}
