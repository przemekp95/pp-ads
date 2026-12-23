import { chromium } from "playwright";
import assert from "node:assert/strict";
import test from "node:test";

const browser = await chromium.launch();
try {
  for (const failure of ["settings", "spot"]) {
    await test(
      "Stream starts film without charge on stalled " + failure,
      async () => {
        const p = await browser.newPage();
        p.setDefaultTimeout(5000);
        try {
          const base = "http://127.0.0.1:4317";
          const reset = await p.request.post(base + "/api/reset", {
            headers: { Origin: base },
          });
          assert.ok(reset.ok());
          if (failure === "settings") {
            await p.route("**/api/campaign", () => {});
            await p.route("**/api/decision", (r) => r.abort());
          } else await p.route("**/media/spot.webm", () => {});
          await p.goto(base + "/#stream");
          await p.getByRole("button", { name: "Rozpocznij seans" }).click();
          await p.waitForFunction(() => {
            const v = document.querySelector("video");
            return v.currentSrc.endsWith("/film.webm") && v.currentTime > 0.1;
          });
          assert.equal(
            (await (await p.request.get(base + "/api/report")).json()).spent,
            0,
          );
        } finally {
          await p.close();
        }
      },
    );
  }
} finally {
  await browser.close();
}
