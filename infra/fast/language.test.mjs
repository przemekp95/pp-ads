import test from "node:test";
import assert from "node:assert/strict";
import { statusLabel } from "./broadcast-model.mjs";
import { controlRoute } from "./control.mjs";
import { scheduleRoute } from "./schedule.mjs";
import { pagePath } from "./page-path.mjs";
test("language queries apply to page GETs only", () => {
  for (const page of ["/", "/control", "/broadcast", "/schedule"]) {
    for (const lang of ["en", "pl"]) {
      const url = page + "?lang=" + lang;
      assert.equal(pagePath({ method: "GET", url }), page);
      assert.equal(pagePath({ method: "POST", url }), url);
    }
  }
  for (const url of [
    "/join?lang=en",
    "/control/A?lang=en",
    "/confirm?cue=8",
    "/schedule/plan?lang=en",
    "/?lang=en&lang=pl",
    "//control?lang=en",
  ])
    assert.equal(pagePath({ method: "GET", url }), url);
});
test("isolated control and schedule pages serve the locale script", async () => {
  for (const [handler, page] of [
    [controlRoute, "/control"],
    [scheduleRoute, "/schedule"],
  ]) {
    for (const url of [page + "?lang=en", page + "?lang=pl", "/tv-locale.js"]) {
      let data;
      const req = {
        method: "GET",
        url,
        socket: { localPort: 12345 },
        headers: { host: "127.0.0.1:12345" },
      };
      const res = {
        setHeader() {},
        writeHead(status) {
          assert.equal(status, 200);
        },
        end(body) {
          data = body.toString();
        },
      };
      assert.ok(await handler(req, res));
      assert.match(
        data,
        url === "/tv-locale.js" ? /pp-lab-language/ : /src="\/tv-locale.js"/,
      );
    }
  }
});
test("broadcast states include outage and unknown values", () => {
  for (const [state, text] of [
    ["idle", "Ready for rehearsal"],
    ["running", "On air"],
    ["failed", "Broadcast error"],
    ["ended", "Rehearsal finished"],
    [null, "No data"],
  ])
    assert.equal(statusLabel(state, "en"), text);
});
