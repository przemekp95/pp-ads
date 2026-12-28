import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { draft } from "./media-library-fixture.js";
import { verifyPartners } from "../apps/api/media/partner.js";
function fixture() {
  return (["A", "B"] as const).map((profile) => {
    const cycle = (direction: string) => {
      const id = profile.toLowerCase() + "-" + direction;
      function capture(version: number) {
        const data = draft();
        data.name += " " + version;
        const files = new Map(
          data.bundle.files.map((key) => [key, Buffer.from(key + version)]),
        );
        for (const file of [data.source, data.artwork, ...data.tracks])
          file.sha256 = createHash("sha256")
            .update(files.get(file.id)!)
            .digest("hex");
        return {
          manifest: JSON.stringify({
            schema: profile + "/1",
            publisher: "pp",
            id: "film",
            data,
          }),
          files,
        };
      }
      return {
        direction,
        id,
        initial: capture(1),
        update: capture(2),
        events: ["import", "update", "retry", "late", "export", "delete"].map(
          (action, i) => ({
            action,
            requestId: id + [1, 2, 2, 1, 3, 4][i],
            at: 100 + i,
            pp: i === 5 ? null : capture(i === 0 ? 1 : 2),
            partner: i === 5 ? null : capture(i === 0 ? 1 : 2),
          }),
        ),
      };
    };
    return {
      profile,
      provider: "synthetic-" + profile.toLowerCase(),
      protocol: "test-" + profile.toLowerCase(),
      api: "1",
      adapter: "local",
      limits: "test",
      environment: "offline",
      specification: "normalized/1",
      scope: "pp-test",
      sandboxApproved: true,
      confirmed: true,
      cycles: [cycle("in"), cycle("out")],
    };
  });
}
test("two normalized profiles, both directions, never authorize deployment", () => {
  assert.equal(verifyPartners(fixture()), "REVIEW_ONLY");
});
test("reject incomplete, reused, reordered and divergent partner records without disclosing input", () => {
  for (const change of [
    (p: ReturnType<typeof fixture>) => p.pop(),
    (p: ReturnType<typeof fixture>) => (p[1].sandboxApproved = false),
    (p: ReturnType<typeof fixture>) => (p[1].specification = ""),
    (p: ReturnType<typeof fixture>) => (p[1].cycles[0].events[3].at = 0),
    (p: ReturnType<typeof fixture>) =>
      p[1].cycles[0].events[4].pp!.files.set(
        "pp/film/master",
        Buffer.from("wrong"),
      ),
    (p: ReturnType<typeof fixture>) =>
      (p[1].cycles[1].update = p[1].cycles[1].initial),
    (p: ReturnType<typeof fixture>) => (p[1].provider = p[0].provider),
    (p: ReturnType<typeof fixture>) => (p[1].confirmed = false),
    (p: ReturnType<typeof fixture>) => p[1].cycles[1].events.pop(),
    (p: ReturnType<typeof fixture>) => p[1].cycles[1].events.reverse(),
    (p: ReturnType<typeof fixture>) =>
      (p[1].cycles[1].events[2].requestId = "other"),
    (p: ReturnType<typeof fixture>) =>
      (p[1].cycles[1].events[3].partner = p[1].cycles[1].initial),
    (p: ReturnType<typeof fixture>) =>
      p[1].cycles[1].events[4].pp!.files.clear(),
    (p: ReturnType<typeof fixture>) =>
      (p[1].cycles[1].events[4].partner!.manifest = "PRIVATE"),
    (p: ReturnType<typeof fixture>) =>
      (p[1].cycles[1].events[5].pp = p[1].cycles[1].update),
  ]) {
    const p = fixture();
    change(p);
    assert.equal(verifyPartners(p), "NO-GO");
  }
});
