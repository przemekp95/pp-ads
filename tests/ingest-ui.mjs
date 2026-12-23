import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
  async function openPanel(token) {
    const page = await browser.newPage({
      viewport: { width: 320, height: 900 },
    });
    page.setDefaultTimeout(15000);
    await page.goto("http://127.0.0.1:4318/#media");
    const input = page.getByLabel("Token lokalny");
    await input.waitFor();
    assert.ok(token);
    await input.fill(token).catch(() => {
      throw new Error("Błąd wprowadzania tokenu");
    });
    return page;
  }
  const admin = await openPanel(process.env.MEDIA_ADMIN_TOKEN);
  const operator = await openPanel(process.env.MEDIA_OPERATOR_TOKEN);
  const button = (page, name) =>
    page.getByRole("button", { name, exact: true });
  const path = ".local/media/film.webm";
  const hash = createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
  const upload = async () => {
    await operator.getByLabel("Plik WebM").setInputFiles(path);
    const [response] = await Promise.all([
      operator.waitForResponse("**/api/v1/media/ingest"),
      button(operator, "Prześlij film").click(),
    ]);
    return response;
  };
  try {
    await button(admin, "Nadaj dostęp").click();
    await admin.getByText("Operator może przesyłać filmy.").waitFor();
    const response = await upload();
    assert.ok(response.ok());
    assert.equal(response.status(), 201);
    await operator.getByText("Przyjęto film.", { exact: true }).waitFor();
    await operator.getByText(hash, { exact: true }).waitFor();
    assert.equal(
      await operator.evaluate(() => document.documentElement.scrollWidth),
      320,
    );
  } finally {
    await button(admin, "Odbierz dostęp").click();
    await admin.getByText("Odebrano dostęp operatorowi.").waitFor();
  }
  assert.equal((await upload()).status(), 403);
  await operator
    .getByRole("alert")
    .filter({ hasText: "Brak uprawnień" })
    .waitFor();
  await operator.reload();
  assert.ok((await operator.getByLabel("Token lokalny").inputValue()) === "");
} finally {
  await browser.close();
}
