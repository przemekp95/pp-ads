import assert from "node:assert/strict";
export function verifyRetry(rows, root, request) {
  assert.equal(rows.length, 5);
  assert.equal(new Set(rows.map((r) => r.span)).size, 5);
  assert.ok(
    rows.some(
      (r) =>
        r.service === "hub" &&
        r.kind === "server" &&
        r.parent === root &&
        r.span === request &&
        r.status === 204,
    ),
  );
  for (const attempt of [1, 2]) {
    const client = rows.find(
      (r) =>
        r.service === "hub" &&
        r.kind === "client" &&
        r.parent === request &&
        r.attempt === attempt,
    );
    assert.equal(client?.status, attempt === 1 ? 504 : 201);
    assert.equal(client.timeout, attempt === 1);
    assert.ok(
      rows.some(
        (r) =>
          r.service === "stream" &&
          r.kind === "server" &&
          r.parent === client.span &&
          r.status === 201,
      ),
    );
  }
}
