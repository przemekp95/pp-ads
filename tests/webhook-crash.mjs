// Test-only preload for a disposable database. Kill this isolated API after
// the real outbox transaction commits, before it can return an HTTP status.
import db from "oracledb";
import assert from "node:assert/strict";
assert.equal(process.env.PP_PROOF, "1");
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
assert.ok(process.env.HOOK_RUN);
const marked = new WeakSet();
const { execute, commit } = db.Connection.prototype;
db.Connection.prototype.execute = async function (...args) {
  const [sql, bindings] = args;
  const output = await execute.apply(this, args);
  if (
    /insert into hook_outbox/i.test(sql) &&
    bindings?.eid === process.env.HOOK_RUN
  )
    marked.add(this);
  return output;
};
db.Connection.prototype.commit = async function (...args) {
  await commit.apply(this, args);
  if (marked.has(this)) process.exit(86);
};
