import { live } from "./live";
import { loop } from "./loop";
import { reconcile } from "./reconcile";

const controller = new AbortController();
process.once("SIGTERM", () => controller.abort());
process.once("SIGINT", () => controller.abort());
const { runtime, inventory, close } = await live();
console.log("Trybox worker ready. Live trials enabled.");
let review: Promise<void> | undefined;
function checkInventory() {
  if (review) return;
  review = reconcile(inventory)
    .then((report) => {
      if (Object.values(report).some((count) => count > 0))
        console.warn("Trial reconciliation", report);
    })
    .catch(() => {
      console.error(
        "Trial inventory unavailable. Check Railway access and environment scope.",
      );
    })
    .finally(() => {
      review = undefined;
    });
}
checkInventory();
const timer = setInterval(checkInventory, 300000);
try {
  await loop(runtime, controller.signal);
} finally {
  clearInterval(timer);
  await review;
  await close();
}
