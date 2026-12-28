import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";

export function matchEvents(binding, frames, rows, history) {
  const { tenant, orderId, transactionId, campaign, spot, version } = binding;
  assert.equal(rows.length, frames.length);
  assert.equal(history.length, frames.length * 2 + 2);
  const bySlot = new Map(rows.map((r) => [r[4], r]));
  for (const key of ["eventId", "occurrence", "session"])
    assert.equal(new Set(frames.map((f) => f[key])).size, frames.length);
  const days = new Map();
  for (const [i, row] of history.entries()) {
    const closing = i === history.length - 1;
    const held = !closing && i % 2 === 1;
    const used = Math.floor((i - Number(closing)) / 2) * 20000;
    assert.deepEqual(
      [row.tenant, row.orderId, row.transactionId, row.step],
      [tenant, orderId, transactionId, i + 1],
    );
    assert.deepEqual(
      [
        row.availableMicro,
        row.reservedMicro,
        row.usedMicro,
        row.withdrawnMicro,
      ],
      [
        closing ? 0 : 100000000 - used - (held ? 20000 : 0),
        held ? 20000 : 0,
        used,
        closing ? 100000000 - used : 0,
      ],
    );
    if (!i || closing) {
      assert.deepEqual(
        [row.kind, row.occurrence, row.eventId],
        [closing ? "close" : "open", null, null],
      );
      continue;
    }
    const {
      session,
      occurrence,
      eventId,
      atMs,
      mediaMs,
      frames: count,
    } = frames[Math.floor((i - 1) / 2)];
    assert.deepEqual(
      [row.kind, row.occurrence, row.eventId],
      held ? ["reserve", occurrence, null] : ["charge", occurrence, eventId],
    );
    if (held) continue;
    const ad = bySlot.get(occurrence);
    assert.ok(ad);
    assert.deepEqual(ad.slice(0, 11), [
      tenant,
      campaign,
      version,
      spot,
      occurrence,
      eventId,
      atMs,
      mediaMs,
      count,
      session,
      20000,
    ]);
    const day = ad[11];
    assert.match(day, /^\d{4}-\d{2}-\d{2}$/);
    days.set(day, (days.get(day) ?? 0) + 20000);
  }
  return days;
}
export async function audit(c, server, binding, frames, history) {
  const { rows } = await c.execute(
    `select t.tenant_id,h.campaign_id,h.version,r.spot_id,h.occurrence,e.event_id,e.at_ms,e.media_ms,e.frames,h.session_id,s.debit_micros,h.day_key
from ad_hold h join house_campaign t on t.id=h.campaign_id
join house_revision r on r.campaign_id=h.campaign_id and r.version=h.version
join ad_settlement s on s.occurrence=h.occurrence
join ad_playback_event e on e.occurrence=h.occurrence
where h.campaign_id=:campaign and e.event_type='first-frame' and e.verdict='accepted' and e.playback_mode='csai'
and e.source_kind='player' and e.automated=1 and s.result_state='spent' and h.state='spent' and r.cpm=2000 and h.micros=s.debit_micros
order by h.occurrence`,
    [binding.campaign],
  );
  const reports = [];
  for (const [day, debit] of matchEvents(binding, frames, rows, history)) {
    const response = await fetch(
      server + "/api/v1/campaigns/" + binding.campaign + "/daily/" + day,
      { headers: { authorization: "Bearer " + process.env.REVIEWER_TOKEN } },
    );
    assert.equal(response.status, 200);
    const report = await response.json();
    const n = debit / 20000;
    assert.deepEqual(
      [
        report.campaign,
        report.day,
        report.debit,
        report.balance,
        report.reconciled,
      ],
      [binding.campaign, day, debit, 80000000, true],
    );
    assert.equal(
      report.csv.split("\r\n")[1],
      [
        binding.campaign,
        day,
        "csai",
        n,
        n,
        n,
        n,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        debit,
        debit,
        0,
        0,
        debit,
        80000000,
      ].join(","),
    );
    assert.equal(
      report.sha256,
      createHash("sha256").update(report.csv).digest("hex"),
    );
    assert.equal(
      report.signature,
      createHmac("sha256", process.env.REPORT_SIGNING_KEY)
        .update(report.csv)
        .digest("hex"),
    );
    reports.push(report);
  }
  return { rows, reports };
}

export function checkDenials(ids, rows) {
  assert.ok(ids.length > 0);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(rows.length, ids.length);
  assert.deepEqual(new Set(rows.map((r) => r[0])), new Set(ids));
  for (const row of rows)
    assert.deepEqual(row.slice(1), ["false", null, null, null]);
}
