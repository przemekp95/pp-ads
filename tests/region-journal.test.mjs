import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Witness } from "./region-journal.mjs";
const reserve = { kind: "hold", id: "a", amount: 20 };
function setup(t) {
  const path = mkdtempSync(join(tmpdir(), "region-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const open = (region = "east") => {
    const w = new Witness(join(path, "journal.db"), region);
    t.after(() => w.close());
    return w;
  };
  return { open, w: open() };
}
test("a stale election cannot write, a lost reply preserves reservations and budget", (t) => {
  const { open, w } = setup(t);
  const peer = open("west");
  const epoch = w.take(0, "east");
  assert.throws(() => peer.take(0, "west"));
  assert.throws(() => w.append(epoch, reserve));
  w.ready(epoch, []);
  assert.throws(() => peer.ready(epoch, []));
  assert.throws(() => peer.append(epoch, reserve));
  w.append(epoch, reserve);
  assert.throws(() => w.append(epoch, { kind: "hold", id: "b", amount: 1 }));
  const next = peer.take(epoch, "west");
  assert.throws(() => w.append(epoch, reserve));
  assert.throws(() => peer.ready(next, []));
  peer.ready(next, [reserve]);
  peer.append(next, reserve);
  assert.throws(() => peer.append(next, { ...reserve, amount: 10 }));
  const debit = { ...reserve, kind: "debit" };
  peer.append(next, debit);
  peer.append(next, debit);
  assert.throws(() => peer.append(next, { ...reserve, kind: "release" }));
  assert.deepEqual(open("west").entries(next), [reserve, debit]);
});
test("release returns budget once and old epoch stays fenced after return", (t) => {
  const { w, open } = setup(t);
  const setupPeer = open("west");
  const east = w.take(0, "east");
  w.ready(east, []);
  assert.throws(() => w.append(east, { ...reserve, kind: "debit" }));
  w.append(east, reserve);
  w.append(east, { ...reserve, kind: "release" });
  w.append(east, { ...reserve, kind: "release" });
  w.append(east, { ...reserve, id: "b" });
  const west = setupPeer.take(east, "west");
  w.take(west, "east");
  assert.throws(() => w.entries(east));
});
