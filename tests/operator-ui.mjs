import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build } from "vite";

const bundle = await build({
  logLevel: "error",
  plugins: [
    {
      name: "operator-fixture",
      resolveId(id) {
        if (id === "operator-fixture") return id;
      },
      load(id) {
        if (id === "operator-fixture")
          return `
 import {createElement} from "react";
 import {createRoot} from "react-dom/client";
 import "/apps/admin/style.css";
 import {HousePanel} from "/apps/admin/HousePanel.tsx";
 createRoot(document.querySelector("main")).render(createElement(HousePanel));
 `;
      },
    },
  ],
  build: { write: false, rolldownOptions: { input: "operator-fixture" } },
});
const rows = ["Łuna", "Łuna II", "Orbita"].map((name, i) => ({
  name,
  id: String(i),
  status: i === 1 ? "draft" : "running",
  version: 1,
  budget: 10000000,
  daily: 1000000,
  cpm: 2000,
  start: "2026-01-01T00:00:00Z",
  end: "2027-01-01T00:00:00Z",
}));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(2500);
  let allowed = true;
  await page.route("https://operator.test/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/")
      return route.fulfill({ contentType: "text/html", body: "<main></main>" });
    if (path.endsWith("/audit"))
      return route.fulfill({
        status: allowed ? 200 : 403,
        json: {
          campaign: "0",
          freshness: "fresh",
          count: 2,
          spentMicros: 40000,
          reconciled: true,
        },
      });
    return route.fulfill({ json: path.endsWith("/0") ? rows[0] : rows });
  });
  await page.goto("https://operator.test/");
  for (const file of bundle.output) {
    if (file.type === "chunk")
      await page.addScriptTag({ type: "module", content: file.code });
    else if (file.fileName.endsWith(".css"))
      await page.addStyleTag({ content: file.source });
  }
  await page.getByLabel("Token lokalny").fill("synthetic");
  await page.getByText("Połącz", { exact: true }).click();
  const entries = page.locator(".house-entry");
  await entries.first().waitFor();
  await page.getByLabel("Szukaj po nazwie").fill(" łUNA ");
  assert.equal(await entries.count(), 2);
  await page.getByLabel("Stan kampanii").selectOption("running");
  assert.equal(await entries.count(), 1);
  await entries.click();
  const report = page.getByRole("button", { name: "Raport rozliczeń" });
  await report.click();
  await page.getByText(/0,04\s+zł z 10,00\s+zł/).waitFor();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 720 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  allowed = false;
  await report.click();
  await page.getByRole("alert").waitFor();
  assert.equal(await page.locator(".campaign-audit").count(), 0);
  await page.getByLabel("Szukaj po nazwie").fill("zzz");
  await page.getByText(/Brak dopasowań/).waitFor();
  await page.getByText("Wyczyść filtry").click();
  assert.equal(await entries.count(), 3);
} finally {
  await browser.close();
}
