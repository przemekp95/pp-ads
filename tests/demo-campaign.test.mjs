import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { verifyDaily } from "./demo-campaign.mjs";
test("daily demo report binds the campaign, day, completed playback and exact debit", () => {
  const key = randomBytes(32);
  const campaign = "new",
    day = "2026-03-24";
  const sign = (csv) => ({
    sha256: createHash("sha256").update(csv).digest("hex"),
    signature: createHmac("sha256", key).update(csv).digest("hex"),
  });
  const csv =
    "campaign,day,mode,fills,holds,charges,frames,starts,q1,q2,q3,clicks,completions,errors,reviews,expected,debit,unresolved,discrepancies,daily,balance\r\nnew,2026-03-24,csai,1,1,1,1,1,1,1,1,0,1,0,0,20000,20000,0,0,20000,99980000\r\n";
  verifyDaily(campaign, day, csv, sign(csv), key);
  for (const bad of [
    csv.replace("new", "other"),
    csv.replace("03-24", "03-25"),
    csv.replace("20000", "40000"),
    csv.replace("99980000", "0"),
    csv.replace("1,1,1", "1,0,1"),
    csv + csv,
  ]) {
    assert.throws(() => verifyDaily(campaign, day, bad, sign(bad), key));
  }
  assert.throws(() =>
    verifyDaily(campaign, day, csv, sign(csv), randomBytes(32)),
  );
});
