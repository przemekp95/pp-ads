import { createServer } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const server = await createServer({
  plugins: [
    {
      name: "rolls-fixture",
      resolveId(id) {
        if (id === "/fixture.js") return id;
      },
      load(id) {
        if (id === "/fixture.js")
          return `
 import {createRoot} from "react-dom/client";
 import {createElement} from "react";
 import * as stream from "/apps/admin/stream/index.ts";
 export const mounted=Boolean(stream.Rolls);
 if(mounted) createRoot(document.querySelector("#app")).render(createElement(stream.Rolls));
 `;
      },
    },
  ],
  server: { host: "127.0.0.1", port: 0, watch: null },
  optimizeDeps: {
    include: ["react", "react-dom/client", "lucide-react", "react/jsx-runtime"],
  },
});
const browser = await chromium.launch();
try {
  await server.listen();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", (err) => console.error(err.message));
  await page.route("**/sandbox", (r) =>
    r.fulfill({ contentType: "text/html", body: '<div id="app"></div>' }),
  );
  await page.route("**/media/film.webm", (r) =>
    r.fulfill({ path: ".local/media/film.webm" }),
  );
  let failures = false;
  const placements = [],
    confirms = [],
    releases = [];
  await page.route("**/api/v1/**", (r) => {
    const req = r.request(),
      path = new URL(req.url()).pathname.split("/").pop();
    const { placement, context } = req.postDataJSON();
    if (path === "break") {
      placements.push(placement);
      return r.fulfill({
        json: { context: { placement, occurrence: randomUUID() } },
      });
    }
    if (path === "decisions")
      return failures && context.placement === "mid-roll"
        ? r.abort()
        : r.fulfill({
            json: {
              fill: true,
              campaign: randomUUID(),
              spot: randomUUID(),
              version: 1,
            },
          });
    if (path === "media")
      return failures && context.placement === "pre-roll"
        ? r.abort()
        : r.fulfill({ path: ".local/media/spot.webm" });
    if (path === "release") {
      releases.push(context.placement);
      return r.fulfill({ json: { state: "released" } });
    }
    if (path === "complete") {
      assert.ok(confirms.includes(context.occurrence));
      return r.fulfill({ json: { completed: true } });
    }
    assert.equal(path, "confirm");
    confirms.push(context.occurrence);
    return confirms.length === 1
      ? r.abort()
      : r.fulfill({
          json: { state: "spent", duplicate: confirms.length === 2 },
        });
  });
  await page.goto(server.resolvedUrls.local[0] + "sandbox");
  const mounted = await page.evaluate(
    async () => (await import("/fixture.js")).mounted,
  );
  assert.ok(mounted, "missing three-break player");
  await page.evaluate(() =>
    document.addEventListener(
      "playing",
      (e) => {
        e.target.playbackRate = 12;
      },
      true,
    ),
  );
  for (failures of [false, true]) {
    await page.getByRole("button", { name: "Rozpocznij seans" }).click();
    await page
      .getByText("Koniec filmu", { exact: true })
      .waitFor({ timeout: 20000 });
    assert.deepEqual(placements.splice(0), [
      "pre-roll",
      "mid-roll",
      "post-roll",
    ]);
    assert.equal(confirms.length, failures ? 5 : 4);
    assert.equal(confirms[0], confirms[1]);
    assert.equal(new Set(confirms).size, confirms.length - 1);
  }
  assert.deepEqual(releases, ["pre-roll"]);
} finally {
  await browser.close();
  await server.close();
}
