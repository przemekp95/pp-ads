import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build } from "vite";

// Bundle only the real report in memory, without touching dist or running the demo.
const bundle = await build({
  logLevel: "error",
  plugins: [
    {
      name: "report-fixture",
      resolveId(id) {
        if (id === "report-fixture") return id;
      },
      load(id) {
        if (id === "report-fixture")
          return `
      import { createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { Report } from "/apps/admin/Report.tsx";
      createRoot(document.querySelector("main")).render(createElement(Report,{budget:10000000}));
    `;
      },
    },
  ],
  build: { write: false, rolldownOptions: { input: "report-fixture" } },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  let status = 404;
  let requests = 0;
  const json = { count: 0, spent: 0, retries: 0, reserved: 0 };
  await page.route("http://report.test/**", (route) => {
    if (route.request().url().endsWith("/api/report")) {
      requests++;
      return route.fulfill({ status, json });
    }
    return route.fulfill({ contentType: "text/html", body: "<main></main>" });
  });
  await page.goto("http://report.test/");
  await page.clock.install();
  await page.addScriptTag({ type: "module", content: bundle.output[0].code });
  const retry = page.getByRole("button", { name: "Ponów" });
  await retry.waitFor();
  await page.clock.fastForward(30000);
  assert.equal(requests, 1);
  status = 200;
  await retry.click();
  await page.getByText(/Brak emisji/).waitFor();
  json.count = 1;
  json.spent = 1000000;
  await page.locator('[data-spent="1000000"]').waitFor();
  status = 503;
  await page.getByText(/nieaktualne/).waitFor();
  await page.locator("time[datetime]").waitFor();
  const failed = requests;
  for (let i = 1; i <= 2; i++) {
    const response = page.waitForResponse("**/api/report");
    await page.clock.fastForward(10000);
    await response;
    await page.getByText(new RegExp(`Próba ${i + 1}`)).waitFor();
  }
  await page.clock.fastForward(60000);
  assert.equal(requests, failed + 2);
  assert.equal(await page.locator("[data-spent]").count(), 1);
  status = 200;
  await retry.click();
  await page.locator('[data-spent="1000000"]').waitFor();
  status = 403;
  await page.getByText(/Brak dostępu/).waitFor();
  assert.equal(await page.locator("[data-spent], time").count(), 0);
  console.log("Report UI OK");
} finally {
  await browser.close();
}
