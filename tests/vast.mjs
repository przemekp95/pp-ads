import { chromium } from "playwright";
import { createServer } from "vite";
import assert from "node:assert/strict";
const server = await createServer({
  server: { host: "127.0.0.1", port: 0, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const browser = await chromium.launch();
try {
  await server.listen();
  const page = await browser.newPage();
  await page.route("**/sandbox", (r) =>
    r.fulfill({ contentType: "text/html", body: "<main/>" }),
  );
  await page.goto(server.resolvedUrls.local[0] + "sandbox");
  const ready = await page.evaluate(async () => {
    window.contract = await import("/packages/contracts/vast.ts").catch(
      () => null,
    );
    return typeof window.contract?.vastXml === "function";
  });
  assert.ok(ready, "VAST profile unavailable");
  const requests = [];
  await page.route("**/*", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  const result = await page.evaluate(() => {
    const { vastXml, vmapXml, parseVast, parseVmap } = window.contract;
    const origin = location.origin,
      token = crypto.randomUUID();
    const ad = vastXml(origin, token),
      schedule = vmapXml(45, 90);
    const info = parseVast(ad, origin);
    if (
      info.impression !== origin + "/api/impression/" + token ||
      info.media !== origin + "/media/spot.webm" ||
      info.token !== token ||
      parseVmap(schedule, 90).midSeconds !== 45
    )
      throw Error("roundtrip");
    const bad = [
      ...[
        ad.replaceAll("InLine", "Wrapper"),
        ad.replace("<Linear>", "<Linear><InteractiveCreativeFile/>"),
        ad.replace(origin, "https://outside.invalid"),
        ad.replace("/media/spot.webm", "/media/../other"),
        ad.replace("00:00:10", "00:00:00"),
        ad.replace("4.3", "4.1"),
        ad.replace("<Impression>", "<Impression/><Impression>"),
        ad.replace("complete", "start"),
        '<!DOCTYPE VAST [<!ENTITY file SYSTEM "https://outside.invalid/">]>' +
          ad.replace("PP Ads", "&file;"),
        '<?xml-stylesheet href="https://outside.invalid/"?>' + ad,
        ad.slice(0, -1),
      ].map((xml) => () => parseVast(xml, origin)),
      () => parseVmap(schedule.replace("00:00:45", "00:01:30"), 90),
      () => parseVmap(schedule.replace("end", "start"), 90),
      () => parseVmap(schedule.replace("mid-roll", "post-roll"), 90),
      () => vmapXml(0, 90),
      () => vastXml(origin, '"><Script/>'),
      () => vastXml("https://a.example/</Ad>", token),
    ];
    for (const [i, test] of bad.entries()) {
      try {
        test();
      } catch {
        continue;
      }
      throw Error("accepted invalid case " + i);
    }
    return bad.length;
  });
  assert.deepEqual(requests, []);
  console.log(
    browser.version(),
    "roundtrips: 2, rejected:",
    result,
    "network: 0",
  );
} finally {
  await browser.close();
  await server.close();
}
