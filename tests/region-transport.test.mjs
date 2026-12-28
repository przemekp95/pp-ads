import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Witness } from "./region-journal.mjs";
import { link } from "./region-transport.mjs";

function replay(witness, epoch, projection) {
  const source = witness.entries(epoch);
  assert.deepEqual(projection, source.slice(0, projection.length));
  projection.push(...source.slice(projection.length));
  witness.ready(epoch, projection);
}

test(
  "three transport failovers and returns fence delayed writes and preserve all debits",
  { timeout: 10000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "pp-wire-"));
    const db = join(root, "journal.db");
    const east = new Witness(db, "east"),
      west = new Witness(db, "west");
    const links = [];
    t.after(async () => {
      await Promise.all(links.map((l) => l.close()));
      east.close();
      west.close();
      rmSync(root, { recursive: true, force: true });
    });
    const a = await link(join(root, "east.sock"), east);
    links.push(a);
    const b = await link(join(root, "west.sock"), west);
    links.push(b);
    let epoch = east.take(0, "east");
    east.ready(epoch, []);
    const expected = [],
      eastRows = [],
      westRows = [];
    const confirmed = { kind: "hold", id: "confirmed", amount: 5 };
    for (const row of [confirmed, { ...confirmed, kind: "debit" }]) {
      assert.equal(await a.send(epoch, row), true);
      expected.push(row);
      eastRows.push(row);
    }
    for (let cycle = 1; cycle <= 3; cycle++) {
      const start = performance.now();
      const hold = { kind: "hold", id: `slot-${cycle}`, amount: 5 };
      const debit = { ...hold, kind: "debit" };
      const old = epoch;
      await assert.rejects(a.send(old, hold, "partial"), /unknown/);
      assert.deepEqual(east.entries(old), expected);
      await assert.rejects(a.send(old, hold, "loseReply"), /unknown/);
      expected.push(hold);
      const delayed = a.delay(old, { ...hold, kind: "release" });
      await delayed.received;
      const peer = west.take(old, "west");
      await assert.rejects(delayed.resume(), /fenced/);
      await assert.rejects(b.send(peer, debit), /fenced/);
      assert.throws(() => west.ready(peer, expected.slice(0, -1)), /fenced/);
      replay(west, peer, westRows);
      assert.deepEqual(westRows, expected);
      await assert.rejects(a.send(old, debit), /fenced/);
      await assert.rejects(a.send(peer, debit), /fenced/);
      assert.equal(await b.send(peer, hold), false);
      await assert.rejects(
        b.send(peer, { ...hold, id: "over", amount: 20 }),
        /fenced/,
      );
      const switched = performance.now();
      await assert.rejects(b.send(peer, debit, "loseReply"), /unknown/);
      expected.push(debit);
      epoch = east.take(peer, "east");
      await assert.rejects(b.send(peer, debit), /fenced/);
      await assert.rejects(a.send(epoch, debit), /fenced/);
      replay(east, epoch, eastRows);
      assert.deepEqual(eastRows, expected);
      await assert.rejects(a.send(old, debit), /fenced/);
      assert.equal(await a.send(epoch, debit), false);
      await assert.rejects(
        a.send(epoch, { ...hold, kind: "release" }),
        /fenced/,
      );
      const rows = east.entries(epoch);
      assert.deepEqual(rows, expected);
      const spent = rows
        .filter((r) => r.kind === "debit")
        .reduce((n, r) => n + r.amount, 0);
      assert.equal(spent, 5 * (cycle + 1));
      t.diagnostic(
        JSON.stringify({
          cycle,
          old,
          peer,
          epoch,
          spent,
          rows: rows.length,
          toWestMs: switched - start,
          returnMs: performance.now() - switched,
        }),
      );
    }
    const copy = new Witness(db, "east");
    try {
      assert.deepEqual(copy.entries(epoch), expected);
    } finally {
      copy.close();
    }
  },
);
