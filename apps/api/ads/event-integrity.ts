import type db from "oracledb";

// Keep the tenant on the dispatch queue for indexed reads. Composite
// references make the routing snapshot and the consumer receipt verifiable.
const keys = [
  ["house_campaign", "house_event_owner", "unique(id,tenant_id)"],
  ["ad_hold", "ad_hold_event_key", "unique(occurrence,campaign_id)"],
  [
    "ad_outbox",
    "ad_event_identity",
    "unique(event_id,tenant_id,campaign_id,event_type)",
  ],
  [
    "ad_outbox",
    "ad_event_owner_fk",
    "foreign key(campaign_id,tenant_id) references house_campaign(id,tenant_id)",
  ],
  [
    "ad_outbox",
    "ad_event_hold_fk",
    "foreign key(occurrence,campaign_id) references ad_hold(occurrence,campaign_id)",
  ],
  [
    "ad_event_receipt",
    "ad_receipt_event_fk",
    "foreign key(event_id,tenant_id,campaign_id,event_type) references ad_outbox(event_id,tenant_id,campaign_id,event_type)",
  ],
] as const;

export async function protectEvents(c: db.Connection) {
  const { rows } = await c.execute<
    [string, string]
  >(`select table_name,constraint_name from user_constraints
 where table_name in ('HOUSE_CAMPAIGN','AD_HOLD','AD_OUTBOX','AD_EVENT_RECEIPT')
 and status='ENABLED' and validated='VALIDATED'`);
  const ready = new Set(rows?.map(([table, name]) => table + "." + name));
  for (const [table, name, rule] of keys) {
    if (ready.has((table + "." + name).toUpperCase())) continue;
    await c.execute(`alter table ${table} add constraint ${name} ${rule}`);
  }
}
