import { Witness } from "./region-journal.mjs";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import db from "oracledb";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fork } from "node:child_process";
import { once } from "node:events";

// Terminate the writer before any receipt or Oracle projection is sent.
async function interrupt(path, epoch, row, region) {
  const child = fork(new URL("./region-write.mjs", import.meta.url), [path], {
    execArgv: [],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  try {
    const signal = once(child, "message", {
      signal: AbortSignal.timeout(10000),
    });
    child.send({ epoch, row, region });
    const [message] = await signal;
    assert.equal(message, "journaled");
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    assert.equal((await exited)[1], "SIGKILL");
  } finally {
    if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
  }
}
async function replay(c, w, epoch, region) {
  const rows = w.entries(epoch);
  const read = async () =>
    (
      await c.execute(
        "select op,slot_id,units from drill_projection where site=:site order by seq",
        [region],
      )
    ).rows.map(([kind, id, amount]) => ({ kind, id, amount }));
  const previous = await read();
  assert.deepEqual(previous, rows.slice(0, previous.length));
  for (let i = previous.length; i < rows.length; i++) {
    const { kind, id, amount } = rows[i];
    await c.execute(
      "insert into drill_projection(site,seq,op,slot_id,units) values(:site,:seq,:op,:slot,:units)",
      [region, i + 1, kind, id, amount],
      { autoCommit: false },
    );
  }
  await c.commit();
  const copy = await read();
  w.ready(epoch, copy);
  return copy;
}
async function drill(c, path) {
  await c.execute(
    "create table drill_projection(site varchar2(8),seq number(8),op varchar2(8) not null,slot_id varchar2(48) not null,units number(8) not null,primary key(site,seq),unique(site,op,slot_id))",
  );
  const w = new Witness(path, "east"),
    peer = new Witness(path, "west");
  try {
    const trace = [];
    let east = w.take(0, "east");
    await replay(c, w, east, "east");
    for (let i = 1; i <= 3; i++) {
      const hold = { kind: "hold", id: "slot-" + i, amount: 5 },
        debit = { ...hold, kind: "debit" };
      const start = new Date().toISOString();
      await interrupt(path, east, hold, "east");
      const west = peer.take(east, "west");
      assert.throws(() => w.append(east, debit));
      assert.throws(() => w.append(west, debit));
      await replay(c, peer, west, "west");
      assert.equal(peer.append(west, hold), false);
      await interrupt(path, west, debit, "west");
      east = w.take(west, "east");
      assert.throws(() => w.append(west, debit));
      const rows = await replay(c, w, east, "east");
      assert.equal(w.append(east, debit), false);
      assert.equal(rows.length, i * 2);
      const spent = rows
        .filter((x) => x.kind === "debit")
        .reduce((n, x) => n + x.amount, 0);
      assert.equal(spent, 5 * i);
      trace.push({ cycle: i, start, end: new Date().toISOString(), spent });
    }
    const final = peer.take(east, "west");
    const all = await replay(c, peer, final, "west");
    assert.deepEqual(all, peer.entries(final));
    assert.equal(
      (await c.execute("select count(*) from drill_projection")).rows[0][0],
      12,
    );
    return { trace, entries: all };
  } finally {
    peer.close();
    w.close();
  }
}
const stop = await isolatedOracle();
try {
  const root = mkdtempSync(join(tmpdir(), "region-"));
  try {
    const c = await db.getConnection();
    try {
      const trace = await drill(c, join(root, "witness.db"));
      const out = mkdtempSync(".local/region-");
      writeFileSync(join(out, "trace.json"), JSON.stringify(trace), {
        mode: 0o600,
      });
      console.log(out, trace);
    } finally {
      await c.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
} finally {
  await stop();
}
