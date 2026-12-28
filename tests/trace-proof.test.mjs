import test from "node:test";
import assert from "node:assert/strict";
import { verifyRetry } from "./trace-proof.mjs";

const server = {
  service: "hub",
  kind: "server",
  parent: "root",
  span: "request",
  status: 204,
};
const timeout = {
  service: "hub",
  kind: "client",
  parent: "request",
  span: "first",
  status: 504,
  attempt: 1,
  timeout: true,
};
const retry = {
  ...timeout,
  span: "second",
  status: 201,
  attempt: 2,
  timeout: false,
};
const result = {
  service: "stream",
  kind: "server",
  parent: "first",
  span: "r1",
  status: 201,
};
const rows = [
  server,
  timeout,
  retry,
  result,
  { ...result, parent: "second", span: "r2" },
];
test("trace ties a timed out client and successful retry to two distinct Stream receipts", () => {
  verifyRetry(rows, "root", "request");
  for (const patch of [{ parent: "first" }, { status: 500 }, { span: "r1" }])
    assert.throws(() =>
      verifyRetry(
        [...rows.slice(0, 4), { ...rows[4], ...patch }],
        "root",
        "request",
      ),
    );
  assert.throws(() => verifyRetry([...rows, timeout], "root", "request"));
  assert.throws(() => verifyRetry(rows, "wrong", "request"));
  assert.throws(() =>
    verifyRetry(
      [server, { ...timeout, status: 201 }, ...rows.slice(2)],
      "root",
      "request",
    ),
  );
});
