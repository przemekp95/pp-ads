import assert from "node:assert/strict";
import { chromium } from "playwright";
import { startPanel } from "./panel-server.mjs";

export async function provePanel(t) {
  const { origin, auth } = await startPanel(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  return async (actor) => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    try {
      const code = auth.grant(actor);
      const redeem = () =>
        page.request.post(origin + "/redeem", {
          headers: { origin },
          data: { code },
        });
      assert.equal((await redeem()).status(), 204);
      assert.equal((await redeem()).status(), 401);
      const [cookie] = await page.context().cookies(origin);
      assert.ok(cookie?.httpOnly);
      await page.goto(origin);
      await page.getByText("Nowa kampania", { exact: true }).click();
      await page.getByLabel("Nazwa kampanii").fill("Proof " + actor.tenant);
      await page.getByText("Utwórz szkic", { exact: true }).click();
      if (actor.role === "author") {
        await page.getByText("Wersja 1", { exact: true }).waitFor();
        await page.getByText("Wyloguj SSO", { exact: true }).click();
        await page
          .getByText("Zaloguj przez Keycloak", { exact: true })
          .waitFor();
        assert.equal((await page.context().cookies(origin)).length, 0);
        await page.context().addCookies([cookie]);
      } else {
        await page
          .getByRole("alert")
          .filter({ hasText: "Brak uprawnień" })
          .waitFor();
        assert.equal(await page.getByText("Proof a").count(), 0);
        auth.revoke(actor.user);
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
      assert.equal(
        (
          await page.request.get(origin + "/api/v1/campaigns", {
            headers: { authorization: "Bearer panel" },
          })
        ).status(),
        401,
      );
      t.diagnostic(
        "HousePanel " +
          actor.role +
          " rejected after " +
          (actor.role === "author" ? "logout" : "local membership revocation"),
      );
    } finally {
      await page.close();
    }
  };
}
