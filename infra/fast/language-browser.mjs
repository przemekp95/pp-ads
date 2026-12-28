import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const browser = await chromium.launch();
const base = "http://tv.invalid";
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(2500);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/hls.js")
      return route.fulfill({ contentType: "text/javascript", body: "" });
    if (pathname === "/schedule/state")
      return route.fulfill(
        route.request().method() === "POST"
          ? { status: 409, json: { error: "on-air" } }
          : { json: { revision: null } },
      );
    if (pathname === "/origins") return route.fulfill({ json: [base] });
    if (pathname.startsWith("/archive/")) return route.fulfill({ status: 403 });
    if (pathname === "/playout/status")
      return route.fulfill({ json: { state: "idle", events: [] } });
    if (pathname === "/control.json")
      return route.fulfill({
        json: {
          status: "idle",
          source: "A",
          alarms: ["A:missing"],
          manifests: {},
          inputs: {},
          history: [],
          version: "v1",
        },
      });
    const file =
      pathname === "/"
        ? "index.html"
        : /^\/(schedule|control|broadcast|replay)$/.test(pathname)
          ? pathname.slice(1) + ".html"
          : pathname.slice(1);
    if (!/^[a-z-]+\.(m?js|html|css)$/.test(file))
      return route.fulfill({ status: 503 });
    return route.fulfill({
      contentType: file.endsWith(".html")
        ? "text/html;charset=utf-8"
        : file.endsWith(".css")
          ? "text/css"
          : "text/javascript",
      body: await readFile(new URL(file, import.meta.url)),
    });
  });
  const text = async (s) =>
    page.getByText(s, { exact: true }).first().waitFor();
  const link = async (name) =>
    page.getByRole("link", { name, exact: true }).click();
  await page.goto(base);
  await text("Ramówka");
  await text("Oglądaj na żywo");
  assert.equal(await page.locator("button").count(), 1);
  await link("English");
  await text("Schedule");
  assert.equal(
    await page.evaluate(() => sessionStorage.getItem("pp-lab-language")),
    "en",
  );
  await page.getByRole("button", { name: "Watch live" }).click();
  await text("Channel unavailable");
  await link("Schedule");
  await text("No schedule published");
  await page.getByLabel("Reason for publishing or extending").fill("demo");
  await page.locator("#publish").click();
  await text("Changes are locked during playout.");
  for (const [path, label] of [
    ["schedule", "Programme cycle"],
    ["control", "A · No signal"],
    ["broadcast", "Ready for rehearsal"],
    ["replay", "Channel playback"],
  ]) {
    await page.goto(base + "/" + path);
    await text(label);
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    const ui = await page.evaluate(() =>
      [
        document.title,
        document.body.innerText,
        ...Array.from(
          document.querySelectorAll("[aria-label]"),
          (n) => n.ariaLabel,
        ),
      ].join(" "),
    );
    assert.doesNotMatch(
      ui,
      /[ąćęłóńśżź]|\b(Kanał|Audycja|Czas|Wstecz|Dalej|Historia|Ostatnie|Przeglądarka|Plansza|Blokada|Tor|Wybierz)\b/i,
    );
  }
  await page.locator("#blocked").click();
  await text("Access denied • blocked");
  await link("Polish");
  await text("Odtwarzanie kanału");
  await page.goto(base + "/control");
  await text("A · Brak sygnału");
  await page.addInitScript(() =>
    Object.defineProperty(window, "sessionStorage", {
      get() {
        throw Error("blocked");
      },
    }),
  );
  await page.goto(base + "/?lang=en");
  await link("Control room");
  await text("A · No signal");
  assert.deepEqual(errors, []);
  console.log(
    "TV: five screens, language links, storage, denial and errors passed",
  );
} finally {
  await browser.close();
}
