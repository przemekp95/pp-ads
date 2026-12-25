import { commit, type withConnection } from "./db.js";
import { recordSettlement } from "./ledger.js";

type Member = {
  run: typeof withConnection;
  occ: string;
  resolve: (duplicate: boolean) => void;
  reject: (error: unknown) => void;
};
const pending = new Map<string, Member[]>();
// Enter after a read-only replay check. No pool slot is held while waiting.
export function groupConfirm(
  run: typeof withConnection,
  campaign: string,
  occ: string,
) {
  return new Promise<boolean>((resolve, reject) => {
    const member = { run, occ, resolve, reject };
    const group = pending.get(campaign);
    if (group) {
      group.push(member);
      if (group.length === 8) pending.delete(campaign);
      return;
    }
    const batch = [member];
    pending.set(campaign, batch);
    setTimeout(() => {
      if (pending.get(campaign) === batch) pending.delete(campaign);
      flush(campaign, batch).catch((error) => {
        for (const m of batch) m.reject(error);
      });
    }, 15);
  });
}
async function flush(campaign: string, batch: Member[]) {
  const results = await batch[0].run(async (c) => {
    const flags: boolean[] = [];
    try {
      for (const m of batch)
        flags.push(await recordSettlement(c, campaign, m.occ, "spent"));
    } catch (error) {
      if (batch.length === 1) throw error;
      await c.rollback();
      return null;
    }
    await commit(c);
    return flags;
  });
  if (results) {
    batch.forEach((m, i) => {
      m.resolve(results[i]);
    });
    return;
  }
  // Only isolate after a confirmed rollback. Never retry an ambiguous commit.
  for (const m of batch) {
    m.run(async (c) => {
      const duplicate = await recordSettlement(c, campaign, m.occ, "spent");
      await commit(c);
      return duplicate;
    }).then(m.resolve, m.reject);
  }
}
