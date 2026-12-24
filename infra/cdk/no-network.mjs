import { Socket } from "node:net";
import { mock, after } from "node:test";
import assert from "node:assert/strict";
const blocked = mock.method(Socket.prototype, "connect", () => {
  throw Error("Unexpected network attempt in offline AWS test");
});
after(() => {
  const calls = blocked.mock.callCount();
  blocked.mock.restore();
  assert.equal(calls, 0, "AWS suite must not open sockets");
});
