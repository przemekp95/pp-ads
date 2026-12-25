import assert from "node:assert/strict";
import test from "node:test";
import { imaListener } from "../apps/admin/stream/ima-events.js";

function player(gam: false | "linear" | "error" = false) {
  const source = {} as Window;
  const calls: string[] = [];
  const listen = imaListener({ contentWindow: source }, gam, {
    request: () => calls.push("request"),
    finish: (error) => calls.push(error ? "failed" : "finished"),
    emit: (label) => calls.push(label),
    started: () => calls.push("timer"),
    confirm: () => {
      calls.push("confirm");
      return () => {
        calls.push("complete");
      };
    },
  });
  const send = (
    data: unknown,
    origin = "null",
    sender: Window | null = source,
  ) => listen({ data, origin, source: sender });
  return { send, calls };
}

for (const first of ["STARTED", "IMPRESSION"]) {
  test("confirm once with duplicate events starting with " + first, () => {
    const { send, calls } = player();
    const second = first === "STARTED" ? "IMPRESSION" : "STARTED";
    send("ready");
    send("ready");
    send(first);
    send(first);
    send("COMPLETE");
    assert.ok(!calls.includes("confirm") && !calls.includes("complete"));
    send(second);
    send(second);
    send("COMPLETE");
    send("COMPLETE");
    assert.deepEqual(
      calls.filter((x) => !x.startsWith("IMA")),
      ["request", "timer", "confirm", "complete"],
    );
  });
}

test("ignore foreign sources, unexpected origins and malformed payloads", () => {
  const { send, calls } = player();
  send("ready", "null", {} as Window);
  send("ready", "null", null);
  send("ready", "https://example.org");
  send({ type: "ready" });
  send("constructor");
  assert.deepEqual(calls, []);
});

for (const [message, expected] of [
  ["error", ["failed"]],
  ["error303", ["IMA błąd 303", "finished"]],
  ["CONTENT_RESUME_REQUESTED", ["finished"]],
] as const) {
  test(message + " stops subsequent events", () => {
    const { send, calls } = player();
    send(message);
    send("STARTED");
    send("IMPRESSION");
    send("error");
    assert.deepEqual(calls, expected);
  });
}

test("GAM linear and error modes never confirm a local reservation", () => {
  for (const mode of ["linear", "error"] as const) {
    const { send, calls } = player(mode);
    send("linear");
    send("STARTED");
    send("IMPRESSION");
    send("COMPLETE");
    assert.equal(calls.includes("GAM Single Inline Linear"), mode === "linear");
    assert.ok(!calls.includes("confirm"));
  }
});
