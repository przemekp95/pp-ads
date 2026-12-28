import test from "node:test";
import assert from "node:assert/strict";
import { once, EventEmitter } from "node:events";
import { blockReceipt, verifyDebit } from "./oracle-compat-proof.mjs";

test("the crash barrier follows a real driver commit and never releases the HTTP result", async () => {
  const events = new EventEmitter();
  class Writer {
    async commit() {
      if (this.failed) throw Error("rejected");
      this.committed = true;
    }
  }
  const writer = new Writer();
  let returned = false,
    intercepted = 0;
  blockReceipt(Writer, () => {
    intercepted++;
    events.emit("committed");
  });
  writer.failed = true;
  await assert.rejects(writer.commit(), /rejected/);
  assert.equal(intercepted, 0);
  writer.failed = false;
  const signal = once(events, "committed");
  void writer.commit().then(() => {
    returned = true;
  });
  await signal;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(writer.committed, true);
  assert.equal(returned, false);
  assert.equal(intercepted, 1);
});

test("proof rejects missing, duplicate or inconsistent journal, event, outbox and balance", () => {
  const valid = [1, 1, 1, 20000, 1, 1, 1, 1, 1, 1, 20000, 0];
  verifyDebit(valid);
  for (let i = 0; i < valid.length; i++) {
    for (const delta of [-1, 1]) {
      const row = valid.slice();
      row[i] += delta;
      assert.throws(() => verifyDebit(row));
    }
  }
});
