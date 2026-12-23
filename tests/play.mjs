import { chromium } from "playwright";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
const b = await chromium.launch();
try {
  const p = await b.newPage({ recordVideo: { dir: ".local/play" } });
  p.setDefaultTimeout(3000);
  const trace = [];
  p.on("requestfailed", (r) => trace.push([r.url(), "failed"]));
  p.on("response", (r) => trace.push([r.url(), r.status()]));
  await p.goto("http://127.0.0.1:4317");
  await p.getByText("Reset demo").click();
  await p.getByText("Wyczyść dane").click();
  await p.getByText("Przywrócono ustawienia").waitFor();
  const play = () => p.getByText("Odtwórz", { exact: true }).click();
  const playing = (name) =>
    p.waitForFunction(
      (n) => {
        const v = document.querySelector("video");
        return v?.currentSrc.endsWith(`${n}.webm`) && v.currentTime > 0.1;
      },
      name,
      { timeout: 15000 },
    );
  await p.route("**/api/decision", (r) => r.abort());
  await play();
  await playing("film");
  await p.unroute("**/api/decision");
  await p.reload();
  await play();
  await playing("spot");
  const xml = await p.locator("pre").textContent();
  assert.match(xml, /VAST version="4.3"/);
  writeFileSync(".local/ad.xml", xml);
  await playing("film");
  writeFileSync(".local/trace.json", JSON.stringify(trace));
  await p.close();
} finally {
  await b.close();
}
