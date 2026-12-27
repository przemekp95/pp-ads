import { runPlayout } from "./playout.mjs";
import { approve } from "./schedule.mjs";
import { mkdtempSync, mkdirSync } from "node:fs";
import { verifyPlayout } from "./playout-verify.mjs";
mkdirSync(".local", { recursive: true });
const dir = mkdtempSync(".local/playout-");
console.log(dir);
const plan = approve({
  startMs: Math.ceil(Date.now() / 1000) * 1000 + 3000,
  items: Array.from({ length: 102 }, (_, i) => ({
    asset: i % 2 ? "studio" : "short",
    seconds: 2,
  })),
});
await runPlayout({ dir, plan, maxSegments: 101 });
console.log(verifyPlayout(dir));
