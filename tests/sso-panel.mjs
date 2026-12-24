import { chromium } from "playwright";
import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const env = parseEnv(readFileSync(".local/sso.env", "utf8"));
const b = await chromium.launch();
const origin = "http://127.0.0.1:4317";
try {
  for (const name of ["author", "reviewer"]) {
    const p = await b.newPage();
    p.setDefaultTimeout(6000);
    await p.goto(origin + "/#campaigns");
    await p.getByText("Zaloguj przez Keycloak").click();
    await p.locator("#username").fill(name);
    await p
      .locator("#password")
      .fill(env["SSO_" + name.toUpperCase() + "_PASSWORD"])
      .catch(() => {
        throw Error("Login form");
      });
    await p.locator("#kc-login").click();
    await p.getByRole("button", { name: "Nowa kampania" }).waitFor();
    assert.equal(p.url(), origin + "/#campaigns");
    await p.getByRole("button", { name: "Nowa kampania" }).click();
    await p.getByLabel("Nazwa kampanii").fill("SSO smoke");
    await p.getByText("Utwórz szkic", { exact: true }).click();
    if (name === "author")
      await p.getByText("Wersja 1", { exact: true }).waitFor();
    else
      await p
        .getByRole("alert")
        .filter({ hasText: "Brak uprawnień" })
        .waitFor();
    await p.getByText("Wyloguj SSO", { exact: true }).click();
    await p.waitForURL(origin + "/");
    await p.getByText("Kampanie", { exact: true }).click();
    await p.getByText("Zaloguj przez Keycloak").click();
    await p.locator("#username").waitFor();
    await p.close();
    console.log(name, "SSO, campaign permission, logout OK");
  }
} finally {
  await b.close();
}
