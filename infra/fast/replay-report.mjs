import assert from "node:assert/strict";
export function sanitize(value) {
  return typeof value === "string"
    ? value
        .replace(/[?][^\s]*/g, "")
        .replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi, "redacted")
    : value;
}
export function verifyReplay({ plays, trace }) {
  assert.equal(plays.length, 19, "trial count");
  assert.ok(plays.every((p) => p.done && !p.error));
  assert.equal(
    plays.filter((p) => p.frames > 50 && p.lastTime > 5.8).length,
    13,
  );
  assert.equal(
    plays.filter(
      (p) =>
        p.denied && p.requests.length === 1 && p.requests[0].status === 403,
    ).length,
    6,
  );
  assert.equal(trace.filter((t) => t.stopped).length, 6);
  assert.equal(trace.filter((t) => t.restartedPeer).length, 6);
  assert.deepEqual(
    trace.slice(-3).map((t) => t.status),
    [403, 200, 200],
  );
}
