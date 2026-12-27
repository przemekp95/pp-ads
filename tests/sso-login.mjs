import assert from "node:assert/strict";

export async function loginPanel(page, origin, name, password, expectedStatus) {
  await page.goto(origin + "/#campaigns");
  await page.getByText("Zaloguj przez Keycloak").click();
  await page.locator("#username").fill(name);
  await page
    .locator("#password")
    .fill(password)
    .catch(() => {
      throw Error("Login form");
    });
  const campaigns = origin + "/api/v1/campaigns";
  const list = page.waitForResponse(
    (response) =>
      response.url().startsWith(campaigns + "?") &&
      response.request().method() === "GET",
  );
  await page.locator("#kc-login").click();
  assert.equal((await list).status(), expectedStatus);
  assert.equal(page.url(), origin + "/#campaigns");
  const create = page.getByRole("button", { name: "Nowa kampania" });
  const forbidden = page
    .getByRole("alert")
    .filter({ hasText: "Brak uprawnień" });
  if (expectedStatus === 200) await create.waitFor();
  else {
    await forbidden.waitFor();
    assert.equal(await create.count(), 0);
  }
  return { campaigns, create, forbidden };
}

export async function logoutPanel(page, origin) {
  await page.getByText("Wyloguj SSO", { exact: true }).click();
  await page.waitForURL(origin + "/");
}
