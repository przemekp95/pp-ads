// Real Ads + Stream HTTP servers with dynamic loopback ports and disposable Oracle.
import { randomBytes, randomUUID } from "node:crypto";
import { mock } from "node:test";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { createHttp } from "../apps/api/main.ts";
import { migrateHouse, migrateDecisions } from "../apps/api/ads/index.ts";
if (import.meta.main)
  await runOracle(
    "csai",
    Number(process.argv[2] ?? 100),
    process.argv[3] === "dash",
  );
export async function runOracle(mode, trials, dash = false) {
  assert.ok(!dash || mode === "csai");
  assert.ok(["csai", "ssai"].includes(mode));
  const stitched = mode === "ssai";
  const web = ".local/" + mode + "-web";
  assert.ok(Number.isInteger(trials) && trials >= 1 && trials <= 100);
  const directory = await mkdtemp(".local/" + mode + "-");
  const video = await readFile(".local/media/spot.webm");
  const html = (await readFile(web + "/index.html", "utf8")).replace(
    "<head>",
    '<head><meta name="pp-service" content="stream">',
  );
  const secret = () => randomBytes(32).toString("hex");
  Object.assign(process.env, {
    PP_PROFILE: "local",
    PP_ALLOW_SYNTHETIC_PLAYER: "1",
    AUTHOR_TOKEN: secret(),
    REVIEWER_TOKEN: secret(),
    ISSUER_KEY: secret(),
  });
  const ads = await createHttp("ads");
  const stream = await createHttp("stream");
  const browser = await chromium.launch();
  const placements = ["pre-roll", "mid-roll", "post-roll"];
  const timeline = [];
  let close;
  try {
    close = await isolatedOracle();
    await migrateHouse();
    await migrateDecisions();
    await ads.listen(0, "127.0.0.1");
    await stream.listen(0, "127.0.0.1");
    const origin = await stream.getUrl(),
      server = await ads.getUrl();
    // Keep the normal proxy and HTTP contract, changing only the ephemeral port.
    const request = globalThis.fetch;
    mock.method(globalThis, "fetch", async (url, init) => {
      if (!String(url).startsWith("http://127.0.0.1:4321/"))
        return request(url, init);
      return request(server + new URL(url).pathname, {
        ...init,
        headers: { ...init.headers, origin: server },
      });
    });
    async function campaign(body, action = "", value = {}) {
      const r = await request(
        server +
          "/api/v1/campaigns" +
          (action ? "/" + value.id + "/" + action : ""),
        {
          method: "POST",
          headers: {
            origin: server,
            "content-type": Buffer.isBuffer(body)
              ? "video/webm"
              : "application/json",
            authorization:
              "Bearer " +
              (action === "approve"
                ? process.env.REVIEWER_TOKEN
                : process.env.AUTHOR_TOKEN),
            ...(action ? { "if-match": '"' + value.version + '"' } : {}),
          },
          body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
        },
      );
      assert.equal(r.status, 201, "campaign " + action + " status " + r.status);
      return r.json();
    }
    const running = [];
    for (const placement of placements) {
      let value = await campaign({
        name: mode + " rehearsal",
        category: "science",
        placement,
        publisher: "PP Stream",
        content: "orbita",
        start: "2025-01-01T00:00:00.000Z",
        end: "2099-01-01T00:00:00.000Z",
        priority: 100,
        cpm: 2000,
        budget: 20000000,
        daily: 20000000,
        pace: "fast",
        cap: 1,
        url: "https://pp.example/",
      });
      for (const step of ["spot", "approve", "start"])
        value = await campaign(step === "spot" ? video : {}, step, value);
      running.push(value);
    }
    console.log("Chromium", browser.version(), directory);
    let next = 0;
    const sessions = new Set();
    async function run(worker) {
      const context = await browser.newContext(
        worker === 0
          ? {
              recordVideo: {
                dir: directory,
                size: { width: 640, height: 360 },
              },
            }
          : {},
      );
      const page = await context.newPage();
      await page.route(origin + "/", (r) =>
        r.fulfill({ contentType: "text/html", body: html }),
      );
      await page.route(origin + "/assets/*", (r) =>
        r.fulfill({
          path: web + new URL(r.request().url()).pathname,
        }),
      );
      // No film metadata database is needed by this isolated synthetic fixture.
      await page.route(origin + "/api/stream/film", (r) =>
        r.fulfill({ json: { title: "Orbita" } }),
      );
      await page.goto(
        origin + (dash ? "/#dash" : stitched ? "/#hls" : "/#csai"),
      );
      await page.evaluate(
        (speed) =>
          document.addEventListener(
            "playing",
            (e) => {
              e.target.playbackRate = speed;
            },
            true,
          ),
        stitched || dash ? 4 : 8,
      );
      page.setDefaultTimeout(dash ? 50000 : 20000);
      let events = [];
      let receipts = [];
      page.on("response", (response) => {
        const r = response.request();
        if (r.method() !== "POST") return;
        const path = new URL(r.url()).pathname.split("/").pop();
        const { event, context } = r.postDataJSON();
        if (!response.ok()) console.log("error", path, response.status());
        const record = {
          path,
          eventId: event?.id,
          atMs: event?.atMs,
          placement: context?.placement,
          session: context?.session,
          id: context?.occurrence,
          offset: context?.ssaiOffset,
          mode: event?.mode,
          status: response.status(),
          time: Date.now(),
          mediaMs: event?.mediaMs,
          frames: event?.frames,
          type: event?.type,
        };
        events.push(record);
        if (event)
          receipts.push(
            response
              .json()
              .then(({ verdict, reason, duplicate, completed }) => {
                Object.assign(record, {
                  verdict,
                  reason,
                  duplicate,
                  completed,
                });
              })
              .catch(() => {
                record.unreadable = true;
              }),
          );
      });
      while (next < trials) {
        const index = next++;
        events = [];
        receipts = [];
        const started = page.waitForResponse((r) =>
          r.url().endsWith(stitched ? "/stream/hls" : "/stream/break"),
        );
        await page
          .getByRole("button", {
            name: stitched ? "Odtwórz" : "Rozpocznij seans",
          })
          .click();
        await started;
        await page
          .getByText(stitched ? "Koniec" : "Koniec filmu", { exact: true })
          .waitFor();
        for (
          let i = 0;
          i < 60 && events.filter((e) => e.path === "complete").length < 3;
          i++
        )
          await page.waitForTimeout(50);
        await Promise.all(receipts);
        timeline.push({ index, events });
        assert.ok(
          events.every((e) => e.status === 201),
          JSON.stringify(events.map((e) => [e.path, e.status])),
        );
        for (const operation of stitched
          ? ["confirm", "complete"]
          : [
              "decisions",
              "vast",
              dash ? "media" : "spot",
              "confirm",
              "complete",
            ])
          assert.deepEqual(
            events.filter((e) => e.path === operation).map((e) => e.placement),
            placements,
            operation + " at " + index,
          );
        const charges = events.filter((e) => e.path === "confirm");
        if (stitched) {
          assert.deepEqual(
            charges.map((e) => e.offset),
            [0, 16, 32],
          );
          for (const op of ["hls", "verify"])
            assert.equal(events.filter((e) => e.path === op).length, 1);
        }
        assert.ok(charges.every((e) => e.mode === mode));
        assert.equal(new Set(charges.map((e) => e.id)).size, 3);
        assert.ok(
          charges.every(
            (e) =>
              e.frames > 0 &&
              e.type === "first-frame" &&
              e.session === charges[0].session,
          ),
        );
        assert.ok(!sessions.has(charges[0].session));
        sessions.add(charges[0].session);
        if (timeline.length % 10 === 0)
          console.log("finished", timeline.length);
      }
      await context.close();
    }
    const runs = await Promise.allSettled(
      Array.from({ length: Math.min(4, trials) }, (_, i) => run(i)),
    );
    const c = await db.getConnection();
    try {
      const result = (
        await c.execute(
          "select count(*),sum(debit_micros),count(distinct occurrence) from ad_settlement where result_state='spent'",
        )
      ).rows;
      const evidence = (
        await c.execute(
          "select event_type,verdict,reason,count(*) from ad_playback_event group by event_type,verdict,reason order by 1,2",
        )
      ).rows;
      console.log(result, evidence);
      const rows = (
        await c.execute(
          "select event_id, occurrence, event_type, media_ms, frames, verdict, reason from ad_playback_event order by occurrence, at_ms",
        )
      ).rows;
      await writeFile(
        directory + "/ledger.json",
        JSON.stringify({ result, evidence, rows }),
        { mode: 0o600 },
      );
      for (const run of runs) if (run.status === "rejected") throw run.reason;
      assert.equal(rows.length, trials * 18);
      assert.equal(new Set(rows.map((r) => r[0])).size, trials * 18);
      assert.deepEqual(
        new Set(rows.map((r) => r[0])),
        new Set(
          timeline.flatMap((x) =>
            x.events.filter((e) => e.eventId).map((e) => e.eventId),
          ),
        ),
      );
      assert.deepEqual(result, [[3 * trials, 60000 * trials, 3 * trials]]);
      for (const event of [
        "first-frame",
        "start",
        "q1",
        "q2",
        "q3",
        "complete",
      ])
        assert.equal(
          evidence.find(
            ([type, state]) => type === event && state === "accepted",
          )?.[3],
          trials * 3,
          event,
        );
      if (dash) {
        const post = async (path, body) => {
          const response = await request(`${origin}/api/v1/${path}`, {
            method: "POST",
            headers: { origin, "content-type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(5000),
          });
          assert.equal(response.status, 201, path);
          return response.json();
        };
        const proofs = await checkPause(running, campaign, post, c);
        await writeFile(directory + "/paused.json", JSON.stringify(proofs), {
          mode: 0o600,
        });
        console.log(
          "After campaign pause",
          proofs.length,
          "fresh decisions, 0 fills, 0 holds, 0 AdReserved events",
        );
      }
    } finally {
      await c.close();
    }
  } finally {
    await browser.close();
    await stream.close();
    await ads.close();
    await close?.();
    await writeFile(directory + "/timeline.json", JSON.stringify(timeline), {
      mode: 0o600,
    });
  }
}

export async function checkPause(running, campaign, post, c) {
  assert.equal(running.length, 3);
  for (const value of running) {
    assert.equal(value.status, "running");
    const paused = await campaign({}, "pause", value);
    assert.equal(paused.id, value.id);
    assert.equal(paused.status, "paused");
    assert.equal(paused.version, value.version + 1);
  }
  // Fresh sessions keep the one-per-session cap from masking a stale selection.
  const cases = [];
  for (let i = 0; i < 20; i++) {
    const { placement } = running[i % running.length];
    const session = randomUUID();
    const signed = await post("stream/break", {
      vp9: true,
      placement,
      session,
      evidence: "csai",
    });
    assert.equal(signed.context.session, session);
    assert.equal(signed.context.placement, placement);
    assert.deepEqual(await post("decisions", signed), { fill: false });
    cases.push({ placement, session, occurrence: signed.context.occurrence });
  }
  const ids = cases.map((row) => row.occurrence);
  assert.equal(new Set(ids).size, 20);
  const { rows } = await c.execute(
    `select a.occurrence,a.outcome,h.occurrence,o.event_id
    from ad_choice a left join ad_hold h on h.occurrence=a.occurrence
    left join ad_outbox o on o.occurrence=a.occurrence and o.event_type='AdReserved'
    where a.occurrence in (${ids.map((_, i) => `:${i + 1}`).join(",")})`,
    ids,
  );
  assert.equal(rows.length, 20);
  assert.deepEqual(new Set(rows.map((row) => row[0])), new Set(ids));
  for (const [, outcome, hold, reserved] of rows) {
    assert.deepEqual(JSON.parse(outcome), { fill: false });
    assert.equal(hold, null);
    assert.equal(reserved, null);
  }
  return cases;
}
