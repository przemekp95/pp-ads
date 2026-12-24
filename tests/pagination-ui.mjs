import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test, after } from "node:test";

const browser = await chromium.launch();
after(() => browser.close());
async function panel(t, service, hash, api) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(3000);
  await page.route("https://panel.test/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: readFileSync("dist/web/index.html", "utf8").replace(
          "</head>",
          `<meta name="pp-service" content="${service}"><meta name="pp-lab" content="true"></head>`,
        ),
      });
    if (url.pathname.startsWith("/assets/"))
      return route.fulfill({ path: "dist/web" + url.pathname });
    return route.fulfill({ json: api(url) });
  });
  await page.goto("https://panel.test/#" + hash);
  return page;
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
for (const size of [51, 60]) {
  test("Ads campaigns " + size, async (t) => {
    const names = Array.from({ length: size }, (_, i) => "Spot " + (i + 1));
    const page = await panel(t, "ads", "campaigns", ({ searchParams: q }) => {
      const start = q.has("after") ? names.indexOf(q.get("after")) + 1 : 0;
      return names.slice(start, start + Number(q.get("limit"))).map((name) => ({
        id: name,
        name,
        status: "draft",
        version: 1,
        budget: 100,
      }));
    });
    await page.getByLabel("Token lokalny").fill("fixture");
    await button(page, "Połącz").click();
    const seen = [];
    for (let i = 0; i < size; i += 20) {
      if (i) await button(page, "Następna").click();
      await page.getByText("Filtry na stronie " + (i / 20 + 1)).waitFor();
      seen.push(
        ...(await page
          .locator(".house-entry")
          .evaluateAll((rows) => rows.map((r) => r.firstChild.textContent))),
      );
    }
    assert.deepEqual(seen, names);
    assert.equal(await button(page, "Następna").count(), 0);
    await button(page, "Poprzednia").click();
    await page.getByText("Filtry na stronie 2").waitFor();
  });
}
test("Stream session retains older events while live events arrive", async (t) => {
  const page = await panel(t, "stream", "lab", () => ({
    hub: true,
    stream: true,
    ads: true,
  }));
  await page.getByText("Oś zdarzeń").waitFor();
  const emit = (n) =>
    page.evaluate((n) => {
      for (let i = 0; i < n; i++)
        window.dispatchEvent(
          new CustomEvent("pp:player", {
            detail: {
              kind: "pre-roll",
              message: i ? "Rezerwacja" : "Pierwsza klatka",
            },
          }),
        );
    }, n);
  await emit(51);
  const rows = page.locator(".lab ol li");
  await rows.nth(49).waitFor();
  await button(page, "Starsze").click();
  assert.equal(await rows.count(), 1);
  assert.match(await rows.innerText(), /Pierwsza klatka/);
  await emit(1);
  assert.equal(await rows.count(), 1);
  await button(page, "Nowsze").click();
  await rows.nth(49).waitFor();
  await button(page, "Nowsze").click();
  await page.getByText("3–52").waitFor();
  await button(page, "Starsze").click();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("pp:session-start"));
    window.dispatchEvent(
      new CustomEvent("pp:player", {
        detail: { kind: "pre-roll", message: "IMA start" },
      }),
    );
  });
  await page.getByText("pre-roll · IMA start").waitFor();
  assert.equal(await rows.count(), 1);
  await page.evaluate(() =>
    window.dispatchEvent(new Event("pp:session-start")),
  );
  await rows.first().waitFor({ state: "detached" });
  assert.equal(await button(page, "Starsze").count(), 0);
});
