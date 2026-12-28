import { createHash } from "node:crypto";
import type { CompanyDirectory, Session, Principal } from "./company.js";
import type { Quotes, Scope } from "./quotes.js";

// Pinned to the ten-second, silent VP9 spot from scripts/media.sh in the local pilot.
const approvedAsset = {
  spot: "af4fa367e2cc650d1bcd1f0780f2131d8060a9a0ea709b273b156357d6a4d9f0",
  caption: "PP Solutions • Technologia dla wideo",
  rights: "pp-synthetic-pl",
  category: "technology",
  context: "orbita",
};
export type Creative = typeof approvedAsset & {
  id: string;
  url: string;
  scope: Scope;
};
export function sampleCreative(scope: Scope, id = "spot1"): Creative {
  return {
    id,
    ...approvedAsset,
    url: "https://pp.example/",
    scope: { ...scope },
  };
}
type Campaign = {
  creative: Creative;
  version: number;
  author: string;
  limit?: number;
  pacing?: { start: number; duration: number; next: number };
  impressions: number;
  state: "pending" | "approved" | "rejected";
};
type Decision = {
  context: string;
  id: string;
  version: number;
  scope: Scope;
  orderId?: string;
  requestId: string;
};
type Entry = {
  tenant: string;
  user: string;
  at: number;
  id: string;
  version: number;
  house: boolean;
  action:
    "submit" | "house" | "approve" | "reject" | "fill" | "deny" | "firstFrame";
  reason: string;
  creative?: Creative;
  limit?: number;
  requestId?: string;
  orderId?: string;
};
function check(value: unknown): asserts value {
  if (!value) throw Error("Moderation refused");
}
function identifier(value: unknown) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}
function exact(input: object, keys: string[]) {
  return (
    input &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    Object.keys(input).length === keys.length &&
    keys.every((k) => Object.hasOwn(input, k))
  );
}
function validScope(scope: Scope) {
  return (
    exact(scope, ["placement", "format", "period", "targeting"]) &&
    ["pre-roll", "mid-roll", "post-roll", "live"].includes(scope.placement) &&
    scope.format === "video" &&
    ["day", "week"].includes(scope.period) &&
    ["all", "context"].includes(scope.targeting)
  );
}
function matches(a: Scope, b: Scope) {
  return (
    validScope(b) &&
    a.placement === b.placement &&
    a.format === b.format &&
    a.period === b.period &&
    a.targeting === b.targeting
  );
}
function eligible(c: Creative, spot: string) {
  return (
    Object.entries({ ...approvedAsset, spot }).every(
      ([k, v]) => c[k as keyof typeof approvedAsset] === v,
    ) &&
    ["https://pp.example/", "https://pp.example/stream"].includes(c.url) &&
    validScope(c.scope)
  );
}
export class Moderation {
  readonly #campaigns = new Map<string, Campaign>();
  readonly #requests = new Set<string>();
  readonly #entries: Entry[] = [];
  constructor(
    private readonly directory: CompanyDirectory,
    private readonly quotes: Pick<Quotes, "consume">,
    private readonly files: { read(session: Session, id: string): Uint8Array },
    private readonly spot = approvedAsset.spot,
  ) {}
  #media(session: Session, id: string) {
    try {
      const bytes = Buffer.from(this.files.read(session, id));
      if (
        bytes.length &&
        createHash("sha256").update(bytes).digest("hex") === this.spot
      )
        return new Blob([bytes], { type: "video/webm" });
    } catch {
      // Unavailable storage and denied reads both mean no fill.
    }
    return undefined;
  }
  #find(actor: Principal, id: string, version?: number) {
    check(identifier(id));
    const row = this.#campaigns.get(JSON.stringify([actor.tenant, id]));
    check(row && (version === undefined || row.version === version));
    return row;
  }
  #log(
    actor: Principal,
    row: Campaign,
    action: Entry["action"],
    reason: string,
    extra: Partial<
      Pick<Entry, "creative" | "limit" | "requestId" | "orderId">
    > = {},
  ) {
    this.#entries.push({
      tenant: actor.tenant,
      user: actor.user,
      at: Date.now(),
      id: row.creative.id,
      version: row.version,
      house: row.limit !== undefined,
      action,
      reason,
      ...extra,
    });
  }
  submit(session: Session, input: Creative) {
    const actor = this.directory.authorize(session, "campaign");
    const creative = structuredClone(input);
    check(
      exact(creative, ["id", "url", "scope", ...Object.keys(approvedAsset)]) &&
        identifier(creative.id) &&
        validScope(creative.scope),
    );
    for (const [key, value] of Object.entries(creative))
      if (key !== "scope")
        check(typeof value === "string" && value.length <= 512);
    const key = JSON.stringify([actor.tenant, creative.id]);
    const old = this.#campaigns.get(key);
    if (old?.pacing) check(creative.scope.period === old.creative.scope.period);
    const row: Campaign = {
      creative,
      version: (old?.version ?? 0) + 1,
      author: actor.user,
      state: "pending",
      limit: old?.limit,
      pacing: old?.pacing,
      impressions: old?.impressions ?? 0,
    };
    this.#campaigns.set(key, row);
    this.#log(actor, row, "submit", "pending", { creative });
    return row.version;
  }
  house(session: Session, id: string, version: number, limit: number) {
    const actor = this.directory.authorize(session, "operator");
    const row = this.#find(actor, id, version);
    check(
      actor.role === "operator" &&
        row.version === version &&
        row.limit === undefined &&
        !row.impressions &&
        Number.isSafeInteger(limit) &&
        limit > 0,
    );
    row.version++;
    row.limit = limit;
    row.state = "pending";
    this.#log(actor, row, "house", "internal limit", { limit });
    return row.version;
  }
  review(
    session: Session,
    id: string,
    version: number,
    approve: boolean,
    reason: string,
  ) {
    const actor = this.directory.authorize(session, "moderate");
    const row = this.#find(actor, id, version);
    check(
      row.version === version &&
        actor.user !== row.author &&
        row.state === "pending" &&
        typeof approve === "boolean",
    );
    check(
      typeof reason === "string" &&
        reason.length <= 256 &&
        (approve || reason.trim()),
    );
    if (approve)
      check(
        eligible(row.creative, this.spot) && this.directory.ready(actor.tenant),
      );
    // Use the same rolling day/week periods as C1 quotes. Edits cannot extend
    // a house grant or reset the minimum spacing between successful decisions.
    if (approve && row.limit !== undefined && !row.pacing) {
      const start = Date.now();
      const duration =
        row.creative.scope.period === "week" ? 604800000 : 86400000;
      check(
        Number.isSafeInteger(start) && Number.isSafeInteger(start + duration),
      );
      row.pacing = { start, duration, next: start };
    }
    row.state = approve ? "approved" : "rejected";
    this.#log(actor, row, approve ? "approve" : "reject", reason.trim());
  }
  decide(session: Session, input: Decision) {
    const actor = this.directory.authorize(session, "campaign");
    const value = structuredClone(input);
    check(
      exact(value, [
        "id",
        "version",
        "scope",
        "context",
        "requestId",
        ...(Object.hasOwn(value, "orderId") ? ["orderId"] : []),
      ]),
    );
    const { id, version, scope, requestId, orderId } = value;
    check(
      identifier(requestId) && (orderId === undefined || identifier(orderId)),
    );
    const row = this.#find(actor, id);
    const house = row.limit !== undefined;
    const key = JSON.stringify([actor.tenant, requestId]);
    if (this.#requests.has(key)) return { fill: false, house };
    this.#requests.add(key);
    const approved =
      row.version === version &&
      row.state === "approved" &&
      eligible(row.creative, this.spot) &&
      value.context === row.creative.context &&
      matches(row.creative.scope, scope) &&
      this.directory.ready(actor.tenant);
    const now = Date.now();
    const pace = row.pacing;
    const paced =
      !house ||
      (pace !== undefined &&
        Number.isSafeInteger(now) &&
        now >= pace.next &&
        now < pace.start + pace.duration);
    const media = approved && paced ? this.#media(session, id) : undefined;
    const fill =
      media !== undefined &&
      (row.limit !== undefined
        ? orderId === undefined && row.impressions < row.limit
        : orderId !== undefined &&
          this.quotes.consume(actor.tenant, orderId, scope, requestId));
    if (fill) {
      row.impressions++;
      if (pace && row.limit !== undefined)
        pace.next = now + Math.ceil(pace.duration / row.limit);
    }
    this.#log(
      actor,
      row,
      fill ? "fill" : "deny",
      fill
        ? "eligible"
        : !approved
          ? "approval, context or scope"
          : !paced
            ? "pacing"
            : !media
              ? "asset"
              : "coverage",
      { requestId, orderId },
    );
    if (!fill || !media) return { fill: false, house };
    // Local trusted player adapter only. A reserved decision is not playback evidence.
    let recorded = false;
    const firstFrame = () => {
      if (recorded || !house) return false;
      const current = this.directory.authorize(session, "campaign");
      check(
        this.#find(current, id, version) === row &&
          this.directory.ready(actor.tenant),
      );
      recorded = true;
      this.#log(current, row, "firstFrame", "house playback", { requestId });
      return true;
    };
    return { fill, house, media, firstFrame };
  }
  report(session: Session, id: string) {
    const actor = this.directory.authorize(session, "read");
    const row = this.#find(actor, id);
    return {
      house: row.limit !== undefined,
      version: row.version,
      approved: row.state === "approved",
      impressions: row.impressions,
      paid: 0,
      revenue: 0,
      invoices: 0,
    };
  }
  audit(session: Session) {
    const actor = this.directory.authorize(session, "read");
    return structuredClone(
      this.#entries.filter((e) => e.tenant === actor.tenant),
    );
  }
}
