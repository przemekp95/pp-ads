import { loginPanel, logoutPanel } from "./sso-login.mjs";
import { chromium } from "playwright";
import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const env = parseEnv(readFileSync(".local/sso.env", "utf8"));
const b = await chromium.launch();
const origin = "http://127.0.0.1:4317";
try {
  for (const name of ["author", "reviewer", "external"]) {
    const p = await b.newPage();
    p.setDefaultTimeout(6000);
    const { campaigns, create, forbidden } = await loginPanel(
      p,
      origin,
      name,
      env[`SSO_${name.toUpperCase()}_PASSWORD`],
      name === "external" ? 403 : 200,
    );
    const savedDraft = p.getByRole("button", { name: /^SSO smoke/ });
    if (name === "external") {
      assert.equal(await savedDraft.count(), 0);
    } else {
      if (name === "reviewer") await savedDraft.first().waitFor();
      await create.click();
      await p.getByLabel("Nazwa kampanii").fill("SSO smoke");
      const draft = p.waitForResponse(
        (response) =>
          response.url() === campaigns &&
          response.request().method() === "POST",
      );
      await p.getByText("Utwórz szkic", { exact: true }).click();
      assert.equal((await draft).status(), name === "author" ? 201 : 403);
      if (name === "author")
        await p.getByText("Wersja 1", { exact: true }).waitFor();
      else await forbidden.waitFor();
    }
    await logoutPanel(p, origin);
    await p.getByText("Kampanie", { exact: true }).click();
    await p.getByText("Zaloguj przez Keycloak").click();
    await p.locator("#username").waitFor();
    await p.close();
    console.log(name, "SSO, campaign permission, logout OK");
  }
} finally {
  await b.close();
}
