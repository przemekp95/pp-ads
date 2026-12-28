import { Witness } from "./region-journal.mjs";
import assert from "node:assert/strict";
process.on("message", ({ epoch, row, region }) => {
  const db = new Witness(process.argv[2], region);
  assert.equal(db.append(epoch, row), true);
  process.send("journaled");
});
