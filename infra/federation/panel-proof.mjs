import assert from "node:assert/strict";
import { chromium } from "playwright";
import { startPanel } from "./panel-server.mjs";

export async function provePanel(t, provider) {
  const { origin, revoke, callback } = await startPanel(t, provider);
  const browser = await chromium.launch(provider.browser);
  t.after(() => browser.close());
  let campaignId;
  async function separatedBrowsers(user, password) {
    const initiator = await browser.newContext();
    const other = await browser.newPage();
    other.setDefaultTimeout(7500);
    try {
      const start = await initiator.request.post(
        origin + "/api/v1/federation/start",
        { headers: { origin } },
      );
      assert.equal(start.status(), 200);
      await other.goto((await start.json()).url);
      await other.locator("#username").fill(user);
      await other.locator("#password").fill(password);
      const attempted = other.waitForResponse(
        (r) => r.url() === origin + "/api/v1/federation/finish",
      );
      await other.locator(provider.submit).click();
      assert.equal((await attempted).status(), 401);
      const result = await initiator.request.post(
        origin + "/api/v1/federation/finish",
        { headers: { origin } },
      );
      assert.equal(result.status(), 401);
      for (const client of [initiator.request, other.request]) {
        assert.equal(
          (await client.get(origin + "/api/v1/federation/session")).status(),
          401,
        );
      }
      t.diagnostic("Cross-browser callback denied for both contexts");
    } finally {
      await initiator.close();
      await other.close();
    }
  }
  async function login(user, password) {
    if (user === "alice") await separatedBrowsers(user, password);
    const page = await browser.newPage();
    page.setDefaultTimeout(7500);
    try {
      await page.goto(origin + "/#campaigns");
      await page
        .getByText("Zaloguj przez " + provider.name, { exact: true })
        .click();
      await page.locator("#username").fill(user);
      await page.locator("#password").fill(password);
      await page.locator(provider.submit).click();
      await page.waitForURL(origin + "/#campaigns");
      await page.getByText("Nowa kampania", { exact: true }).click();
      const cookies = async () =>
        (await page.context().cookies(origin + "/api/v1/campaigns")).filter(
          (c) => c.name === "ppSession" + new URL(origin).port,
        );
      const [cookie] = await cookies();
      assert.ok(cookie?.httpOnly);
      await page.getByLabel("Nazwa kampanii").fill("Proof " + user);
      const saved = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          r.url().endsWith("/api/v1/campaigns"),
      );
      await page.getByText("Utwórz szkic", { exact: true }).click();
      const response = await saved;
      assert.equal(response.status(), user === "alice" ? 201 : 403);
      const headers = { authorization: "Bearer pp-session" };
      const request = (path) =>
        page.request.get(origin + "/api/v1/campaigns" + path, { headers });
      for (const path of [
        "/api/campaign",
        "/api/report",
        "/api/v1/decisions",
      ]) {
        assert.equal(
          (await page.request.get(origin + path, { headers })).status(),
          404,
        );
      }
      if (user === "alice") {
        campaignId = (await response.json()).id;
        assert.ok(campaignId);
        await page.reload();
        await page
          .locator(".house-entry")
          .filter({ hasText: "Proof alice" })
          .click();
        await page.getByText("Wersja 1", { exact: true }).waitFor();
        await page.getByText("Wyloguj SSO", { exact: true }).click();
        await page
          .getByText("Zaloguj przez " + provider.name, { exact: true })
          .waitFor();
        assert.equal((await cookies()).length, 0);
        await page.context().addCookies([cookie]);
      } else {
        await page
          .getByRole("alert")
          .filter({ hasText: "Brak uprawnień" })
          .waitFor();
        assert.equal(await page.locator(".house-entry").count(), 0);
        for (const path of ["", "/history", "/spot"])
          assert.equal((await request("/" + campaignId + path)).status(), 404);
        await revoke(user);
        const next = page.waitForResponse((r) =>
          r.url().includes("/api/v1/campaigns"),
        );
        await page.getByText("Odśwież", { exact: true }).click();
        assert.equal((await next).status(), 401);
        await page
          .getByRole("alert")
          .filter({ hasText: "Token nieważny" })
          .waitFor();
      }
      assert.equal((await request("")).status(), 401);
      t.diagnostic(
        "Nest + Oracle " +
          user +
          " denied after " +
          (user === "alice" ? "logout" : "membership revocation"),
      );
    } finally {
      await page.close();
    }
  }
  return { login, callback };
}
