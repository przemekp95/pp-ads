import { chromium } from "playwright";
import assert from "node:assert/strict";

// Isolated driver for the domain pilot. No production routes or cookies.
export async function inBrowser(run) {
  const browser = await chromium.launch();
  try {
    const actions = [];
    async function company(name, register) {
      const context = await browser.newContext({ offline: true });
      const page = await context.newPage();
      await page.route("**/*", (route) => route.abort());
      await page.setContent(
        "<label>Firma<input></label><button>Rejestruj</button><output></output><video muted playsinline></video>",
      );
      let company;
      await page.exposeFunction("registerCompany", (tenant) => {
        assert.equal(tenant, name);
        assert.equal(company, undefined);
        company = register(tenant);
        return tenant;
      });
      await page.evaluate(() => {
        document.querySelector("button").onclick = async () => {
          document.querySelector("output").textContent =
            await window.registerCompany(document.querySelector("input").value);
        };
      });
      await page.getByLabel("Firma").fill(name);
      await page.getByRole("button", { name: "Rejestruj" }).click();
      await page.getByText(name, { exact: true }).waitFor();
      actions.push("register-" + name);
      return { company, page };
    }
    const step = async (page, label, operation) => {
      const key = "action" + actions.length;
      let result;
      await page.exposeFunction(key, async () => {
        result = await operation();
      });
      await page.evaluate(
        ({ key, label }) => {
          const button = document.querySelector("button");
          button.textContent = label;
          button.onclick = async () => {
            await window[key]();
            document.querySelector("output").textContent = key;
          };
        },
        { key, label },
      );
      await page.getByRole("button", { name: label }).click();
      await page.getByText(key, { exact: true }).waitFor({ timeout: 5000 });
      actions.push(label);
      return result;
    };
    await run({ company, step, actions, version: browser.version() });
  } finally {
    await browser.close();
  }
}
export async function firstFrames(page, bytes, count, reserve, charge) {
  await page.exposeFunction("reserveSpot", reserve);
  await page.exposeFunction("chargeSpot", charge);
  return page.evaluate(
    async ({ data, count }) => {
      const video = document.querySelector("video");
      const url = URL.createObjectURL(
        new Blob([Uint8Array.fromBase64(data)], { type: "video/webm" }),
      );
      let frames = 0;
      try {
        for (let i = 0; i < count; i++) {
          const id = "spot-" + i;
          await window.reserveSpot(id);
          video.src = url;
          const frame = new Promise((resolve, reject) => {
            const timer = setTimeout(
              () => reject(Error("missing frame")),
              5000,
            );
            video.requestVideoFrameCallback((_, metadata) => {
              clearTimeout(timer);
              resolve(metadata);
            });
          });
          await video.play();
          const { mediaTime, width, presentedFrames } = await frame;
          video.pause();
          if (!(
            mediaTime >= 0 &&
            mediaTime < 0.25 &&
            width > 0 &&
            presentedFrames > 0
          ))
            throw Error("unexpected frame");
          await window.chargeSpot(id, "frame-" + i);
          frames++;
        }
      } finally {
        URL.revokeObjectURL(url);
      }
      return frames;
    },
    { data: bytes.toString("base64"), count },
  );
}
