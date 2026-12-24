import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(
    process.env.PP_PROOF === "1"
      ? "http://127.0.0.1:4318/#campaigns"
      : "http://127.0.0.1:4317/#campaigns",
  );
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const name = `Spot ${Date.now()}`;
  async function login(token) {
    assert.ok(token);
    const input = page.getByLabel("Token lokalny");
    await input.waitFor();
    await input.fill(token).catch(() => {
      throw new Error("Błąd wprowadzania tokenu");
    });
    await click("Połącz");
    await page.getByText("Nowa kampania", { exact: true }).waitFor();
  }
  const version = (n) =>
    page.getByText(`Wersja ${n}`, { exact: true }).waitFor();
  await login(process.env.AUTHOR_TOKEN);
  await click("Nowa kampania");
  await page.getByLabel("Nazwa kampanii").fill(name);
  await click("Utwórz szkic");
  await version(1);
  await page.getByLabel("Priorytet").fill("3");
  await click("Zapisz zmiany");
  await version(2);
  await page.getByLabel("Plik WebM").setInputFiles(".local/media/spot.webm");
  await click("Prześlij spot");
  await version(3);
  await page.waitForFunction(
    () => document.querySelector("video")?.readyState >= 2,
  );
  await click("Zatwierdź");
  await page.getByRole("alert").filter({ hasText: "Brak uprawnień" }).waitFor();
  async function reopen(token) {
    await click("Rozłącz");
    await login(token);
    await page.getByRole("button", { name: new RegExp(name) }).click();
  }
  await reopen(process.env.REVIEWER_TOKEN);
  await page.getByLabel("Priorytet").fill("99");
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await page.waitForFunction(
    () => !document.querySelector("fieldset").disabled,
  );
  assert.equal(await page.getByLabel("Priorytet").inputValue(), "3");
  await click("Zatwierdź");
  await version(4);
  await reopen(process.env.AUTHOR_TOKEN);
  for (const [i, action] of [
    "Uruchom",
    "Wstrzymaj",
    "Wznów",
    "Zakończ",
    "Potwierdź zakończenie",
  ].entries()) {
    await click(action);
    if (i !== 3) await version(Math.min(i + 5, 8));
  }
  await click("Historia zmian");
  await page.locator("ol li:nth-child(8)").waitFor();
  assert.equal(await page.getByLabel("Priorytet").inputValue(), "3");
} finally {
  await browser.close();
}
