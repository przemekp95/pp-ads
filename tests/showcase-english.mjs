import assert from "node:assert/strict";
import { chromium } from "playwright";

const ads = "http://127.0.0.1:4321",
  stream = "http://127.0.0.1:4322";
const token = process.env.AUTHOR_TOKEN;
if (token) {
  assert.equal(process.env.PP_PROFILE, "local");
  assert.equal(process.env.PP_PROOF, "1");
  assert.ok(/^[a-f0-9]{64}$/.test(token), "invalid showcase author credential");
}
const polish =
  /[ąćęłńóśźż]|\b(Kampanie|Kampania|Widok|Reklama|Gotowy|Gotowe|Uruchom|Brak|seans|przerwy|Odtworz|zapisz|Katalog|Biblioteka|Sesja|Resetuj|Ustawienia|Podgląd|Warunki|Koniec|Pobieranie|Zaloguj|Wybierz|Treść|Emisje|raport|limit dzienny|Lokalny|Oczekiwanie|lokalne|animacja|fragment filmu)\b/iu;

async function check(browser, width) {
  const page = await browser.newPage({
    viewport: { width, height: 844 },
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(9000);
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.name));
  page.on("response", (response) => {
    if (response.status() >= 400) failures.push(`HTTP ${response.status()}`);
  });
  await page.route("**/*", async (route) => {
    const req = route.request();
    const { origin, pathname } = new URL(req.url());
    const get = req.method() === "GET";
    if (
      token &&
      origin === ads &&
      get &&
      pathname === "/api/v1/campaigns" &&
      (await req.headerValue("authorization")) === "Bearer local-preview"
    ) {
      // Keep real credentials out of page state, screenshots and locator diagnostics.
      try {
        const response = await route.fetch({
          maxRedirects: 0,
          headers: { authorization: `Bearer ${token}` },
        });
        if (response.ok()) return route.fulfill({ response });
      } catch {
        // Do not surface credential-bearing network diagnostics.
      }
      failures.push("author read failed");
      return route.abort();
    }
    const read =
      get &&
      (!pathname.startsWith("/api/") ||
        [
          "/api/lab",
          "/api/campaign",
          "/api/report",
          "/api/stream/film",
        ].includes(pathname));
    const catalog =
      origin === stream &&
      pathname === "/api/v1/vod/catalog" &&
      req.method() === "POST";
    if ([ads, stream].includes(origin) && (read || catalog))
      return route.continue();
    failures.push("unexpected request");
    return route.abort();
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const nav = (name) =>
    page.locator("header nav").getByRole("button", { name, exact: true });
  const label = (name) => page.getByLabel(name, { exact: true });
  async function english(route) {
    await page.locator('html[lang="en"]').waitFor();
    await page.getByRole("navigation", { name: "View", exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const { text, overflow } = await page.evaluate(() => ({
      text: [
        document.title,
        // biome-ignore lint/performance/useDomNodeTextContent: test visible text only
        document.body.innerText,
        ...Array.from(
          document.querySelectorAll(
            "[aria-label],[placeholder],[title],[alt],option",
          ),
          (node) =>
            ["aria-label", "placeholder", "title", "alt"]
              .map((k) => node.getAttribute(k))
              .concat(node.tagName === "OPTION" ? node.textContent : "")
              .join(" "),
        ),
      ].join("\n"),
      overflow:
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    }));
    assert.ok(!polish.test(text), `${route} contains Polish labels`);
    assert.ok(!overflow, `${route} horizontal overflow at ${width}`);
    assert.deepEqual(failures, [], route);
  }
  async function visit(origin, hash, heading, ready, via) {
    const url = `${origin}/?lang=en#${hash}`;
    if (via) await nav(via).click();
    else await page.goto(url);
    await page.waitForURL(url);
    await page
      .getByRole("heading", { level: 1, name: heading, exact: true })
      .waitFor();
    await ready.waitFor();
    await english(hash);
  }
  async function retain(field, value, translated) {
    await field.fill(value);
    await button("Polski").click();
    await page.locator('html[lang="pl"]').waitFor();
    assert.equal(await label(translated).inputValue(), value);
    await button("English").click();
    await page.locator('html[lang="en"]').waitFor();
    assert.equal(await field.inputValue(), value);
    assert.equal(new URL(page.url()).searchParams.get("lang"), "en");
    await english("switch");
  }
  await visit(ads, "ads", "Campaign studio", page.locator("[data-spent]"));
  await retain(label("Budget (PLN)"), "31.27", "Budżet (zł)");
  await visit(
    stream,
    "stream",
    "Orbita",
    button("Start watching"),
    "PP Stream",
  );
  await visit(
    ads,
    "ads",
    "Campaign studio",
    page.locator("[data-spent]"),
    "PP Ads",
  );
  await visit(ads, "campaigns", "House campaigns", label("Local token"));
  if (token) {
    await label("Local token").fill("local-preview");
    await button("Connect").click();
    await button("New campaign").click();
    await button("Create draft").waitFor();
    await retain(label("Campaign name"), "Unsaved campaign", "Nazwa kampanii");
    await button("Event processing").waitFor();
  }
  await visit(stream, "media", "Media library", label("Local token"), "Media");
  const response = page.waitForResponse(
    (r) => r.url() === `${stream}/api/v1/vod/catalog`,
  );
  await visit(stream, "vod", "VOD catalog", label("Video or series"));
  assert.ok((await response).ok());
  await page
    .getByText("Loading…", { exact: true })
    .waitFor({ state: "hidden" });
  await english("catalog");
  for (const hash of ["rolls", "csai", "dash", "hls", "avod"]) {
    await visit(stream, hash, "Orbita", page.locator(".screen button").first());
  }
  for (const [hash, start] of [
    ["lab", "Start watching"],
    ["lab-hls", "Play"],
    ["lab-ima", "GAM · test redirect error"],
  ]) {
    await visit(stream, hash, "PP Ads Lab", button(start));
    await page
      .getByRole("complementary", { name: "Playback diagnostics" })
      .waitFor();
    for (const service of ["Ads", "Stream", "Hub"])
      await page.getByText(`${service} online`, { exact: true }).waitFor();
    await english(hash);
  }
  await page.close();
  assert.deepEqual(failures, []);
  console.log(
    "English showcase",
    width,
    "13 routes, cross-origin navigation, retained edits",
    token ? "including House draft" : "(without author)",
  );
}
const browser = await chromium.launch({
  env: { PATH: process.env.PATH, HOME: process.env.HOME },
});
try {
  for (const width of [1280, 390]) await check(browser, width);
} finally {
  await browser.close();
}
