import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";

const id = (s, n) =>
  typeof s === "string" &&
  s.length === n &&
  /^[a-f0-9]+$/.test(s) &&
  !/^0+$/.test(s);
export function payload(trace, root, start, end, events, times) {
  assert.ok(id(trace, 32) && id(root, 16) && events.length === 6);
  const groups = new Map();
  const seen = new Set();
  function add(service, name, kind, spanId, parentSpanId, a, b, status) {
    assert.ok(id(spanId, 16) && !seen.has(spanId));
    assert.ok(typeof a === "bigint" && typeof b === "bigint" && b > a);
    seen.add(spanId);
    if (!groups.has(service)) groups.set(service, []);
    const span = {
      traceId: trace,
      spanId,
      name,
      kind,
      startTimeUnixNano: String(a),
      endTimeUnixNano: String(b),
    };
    if (parentSpanId) span.parentSpanId = parentSpanId;
    if (status !== undefined) {
      assert.ok(Number.isInteger(status) && status >= 100 && status <= 599);
      span.attributes = [
        {
          key: "http.response.status_code",
          value: { intValue: String(status) },
        },
      ];
    }
    groups.get(service).push(span);
  }
  add(
    "ness-client",
    "Check decision and media preview",
    1,
    root,
    null,
    start,
    end,
  );
  for (const [target, operation] of [
    ["ads", "decision"],
    ["hub", "media preview"],
  ]) {
    const remote = events.find(
      (e) => e.service === target && e.kind === "server",
    );
    const client = events.find(
      (e) =>
        e.service === "stream" &&
        e.kind === "client" &&
        e.span === remote?.parent,
    );
    const server = events.find(
      (e) =>
        e.service === "stream" &&
        e.kind === "server" &&
        e.span === client?.parent,
    );
    assert.ok(server && client && remote && server.parent === root);
    for (const [e, name] of [
      [server, operation],
      [client, "call " + target],
      [remote, operation],
    ]) {
      assert.equal(e.trace, trace);
      const pair = times.get(e.span);
      assert.ok(pair, "missing duration for " + e.service + " " + e.kind);
      add(
        "pp-" + e.service,
        name,
        e.kind === "server" ? 2 : 3,
        e.span,
        e.parent,
        pair[0],
        pair[1],
        e.status,
      );
    }
  }
  return {
    resourceSpans: Array.from(groups, ([service, spans]) => ({
      resource: {
        attributes: [{ key: "service.name", value: { stringValue: service } }],
      },
      scopeSpans: [{ scope: { name: "pp-ness" }, spans }],
    })),
  };
}

// POST from the local Grafana container. Never forward the application's environment.
function curl(args, input) {
  const socket = process.env.PP_TEMPO_SOCKET;
  assert.ok(socket?.startsWith("unix:///"));
  return execFileSync(
    "docker",
    [
      "--host",
      socket,
      "compose",
      "-p",
      "pp-ness-tempo",
      "-f",
      "infra/tempo/compose.yaml",
      "exec",
      "-T",
      "grafana",
      "curl",
      "-fsS",
      "--max-time",
      "5",
      ...args,
    ],
    {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
      encoding: "utf8",
      timeout: 12000,
      input,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
}
export async function publish(dir, trace, root, start, end, events) {
  assert.ok(
    process.env.PP_PROOF === "1" &&
      process.env.PP_PROFILE === "local" &&
      process.env.PP_TEMPO === "1",
  );
  const times = new Map();
  for (const service of ["ads", "stream", "hub"]) {
    for (const line of readFileSync(dir + "/" + service + ".log", "utf8").split(
      "\n",
    )) {
      const m =
        /^PP_TIME ([a-f0-9]{32}) ([a-f0-9]{16}) (\d{19}) (\d{19})$/.exec(line);
      if (m && m[1] === trace) {
        assert.ok(!times.has(m[2]));
        times.set(m[2], [BigInt(m[3]), BigInt(m[4])]);
      }
    }
  }
  const body = payload(trace, root, start, end, events, times);
  await send(trace, body, 7);
}

export async function publishBatch(dir) {
  assert.match(dir, /^\.local\/ness\.[A-Za-z0-9]+$/);
  assert.ok(
    process.env.PP_PROOF === "1" &&
      process.env.PP_PROFILE === "local" &&
      process.env.PP_TEMPO === "1",
  );
  const batch = readFileSync(dir + "/ads.log", "utf8")
    .split("\n")
    .findLast((line) => line.startsWith('{"service":"ads","kind":"outbox",'));
  assert.ok(batch, "Missing measured outbox batch for Tempo");
  const row = JSON.parse(batch);
  await send(row.trace, batchPayload(row), 1);
}

export function batchPayload(row) {
  assert.ok(
    row.service === "ads" &&
      row.kind === "outbox" &&
      id(row.trace, 32) &&
      id(row.span, 16),
  );
  assert.ok(
    Number.isSafeInteger(row.start) &&
      Number.isSafeInteger(row.end) &&
      row.start > 0 &&
      row.end >= row.start,
  );
  assert.equal(typeof row.failed, "boolean");
  const attributes = ["claimed", "acked", "retried", "dead", "stale"].map(
    (key) => {
      assert.ok(Number.isSafeInteger(row[key]) && row[key] >= 0);
      return { key: "outbox." + key, value: { intValue: String(row[key]) } };
    },
  );
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: "service.name", value: { stringValue: "pp-ads" } },
          ],
        },
        scopeSpans: [
          {
            scope: { name: "pp-ness" },
            spans: [
              {
                traceId: row.trace,
                spanId: row.span,
                name: row.failed ? "outbox batch failure" : "outbox batch",
                kind: 5,
                startTimeUnixNano: row.start + "000000",
                endTimeUnixNano: row.end + "000000",
                attributes,
              },
            ],
          },
        ],
      },
    ],
  };
}

async function send(trace, body, count) {
  curl(
    [
      "-H",
      "Content-Type: application/json",
      "--data-binary",
      "@-",
      "http://tempo:4318/v1/traces",
    ],
    JSON.stringify(body),
  );
  const hex = (s) => Buffer.from(s, "base64").toString("hex");
  for (let i = 0; i < 10; i++) {
    await wait(500);
    let result;
    try {
      result = JSON.parse(
        curl([
          "-H",
          "Accept: application/json",
          "http://tempo:3200/api/traces/" + trace,
        ]),
      );
    } catch (err) {
      if (i === 9) throw err;
      continue;
    }
    const spans = result.batches.flatMap((b) =>
      b.scopeSpans.flatMap((g) =>
        g.spans.map((s) => ({
          ...s,
          service: b.resource.attributes.find((a) => a.key === "service.name")
            ?.value.stringValue,
        })),
      ),
    );
    if (spans.length !== count) continue;
    for (const group of body.resourceSpans)
      for (const expected of group.scopeSpans[0].spans) {
        const actual = spans.find((s) => hex(s.spanId) === expected.spanId);
        assert.ok(actual && hex(actual.traceId) === trace);
        assert.equal(
          hex(actual.parentSpanId || ""),
          expected.parentSpanId || "",
        );
        assert.equal(actual.name, expected.name);
        assert.equal(
          actual.service,
          group.resource.attributes[0].value.stringValue,
        );
        assert.equal(
          actual.kind,
          [
            null,
            "SPAN_KIND_INTERNAL",
            "SPAN_KIND_SERVER",
            "SPAN_KIND_CLIENT",
            null,
            "SPAN_KIND_CONSUMER",
          ][expected.kind],
        );
        assert.deepEqual(actual.attributes ?? [], expected.attributes ?? []);
        assert.equal(actual.startTimeUnixNano, expected.startTimeUnixNano);
        assert.equal(actual.endTimeUnixNano, expected.endTimeUnixNano);
      }
    console.log("Tempo verified", trace, count, "spans");
    return;
  }
  throw Error("Tempo did not return the full trace");
}
