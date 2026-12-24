import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const posts = [];
  page.on("request", (req) => {
    if (req.method() === "POST") posts.push(new URL(req.url()).pathname);
  });
  await page.goto(
    process.env.PP_PROOF === "1"
      ? "http://127.0.0.1:4318/#avod"
      : "http://127.0.0.1:4317/#avod",
  );
  await page.getByRole("button", { name: "Rozpocznij seans" }).click();
  await page.waitForFunction(() => {
    const v = document.querySelector("video");
    return v?.currentSrc.startsWith("blob:") && v.currentTime > 0.1;
  });
  await page.waitForFunction(
    () => {
      const v = document.querySelector("video");
      return v?.currentSrc.endsWith("/media/film.webm") && v.currentTime > 0.1;
    },
    undefined,
    { timeout: 15000 },
  );
  assert.deepEqual(posts, [
    "/api/v1/stream/break",
    "/api/v1/decisions",
    "/api/v1/decisions/media",
  ]);
} finally {
  await browser.close();
}
