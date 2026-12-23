import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch();
try {
  const p = await b.newPage({ recordVideo: { dir: ".local/form" } });
  p.setDefaultTimeout(3000);
  await p.goto("http://127.0.0.1:4317");
  await p.getByText("Reset demo").click();
  await p.getByText("Wyczyść dane").click();
  await p.getByText("Przywrócono ustawienia").waitFor();
  await p.getByLabel("Budżet (zł)").fill("0.06");
  await p.getByText("Zapisz kampanię").click();
  await p.getByText("Zapisano w Oracle").waitFor();
  await p.reload();
  await p.locator("[data-ready]").waitFor();
  assert.equal(await p.getByLabel("Budżet (zł)").inputValue(), "0.06");
  await p.getByText("Reset demo").click();
  await p.getByText("Wyczyść dane").click();
  await p.getByText("Przywrócono ustawienia").waitFor();
  assert.equal(await p.getByLabel("Budżet (zł)").inputValue(), "0.04");
  await p.close();
} finally {
  await b.close();
}
