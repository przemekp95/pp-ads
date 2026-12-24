import "./no-network.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { synthesize } from "./stack.mjs";
import { localMedia } from "./s3.mjs";
const dir = mkdtempSync(join(tmpdir(), "pp-s3-"));
const stacks = synthesize(dir).stacks;
test.after(() => rmSync(dir, { recursive: true, force: true }));
for (const stack of stacks) {
  const {
    template,
    environment: { region },
  } = stack;
  test(
    region + " synthetic PP media uses only serialized SDK requests",
    async () => {
      const store = localMedia(template, region);
      const bytes = Buffer.from("synthetic-orbita");
      const path = "incoming/orbita.webm";
      await assert.rejects(store.read("stream", "published/orbita.webm"), {
        name: "NoSuchKey",
      });
      await assert.rejects(
        store.write("hub", path, bytes, { loseAck: true }),
        /lost ACK/,
      );
      assert.equal(await store.write("hub", path, bytes), "duplicate");
      assert.equal(store.versions(path), 1);
      await assert.rejects(
        store.write("hub", path, Buffer.from("different")),
        /conflict/,
      );
      assert.equal(store.versions(path), 1);
      await assert.rejects(store.read("stream", path), {
        name: "AccessDenied",
      });
      store.fixture("published/orbita.webm", bytes);
      assert.deepEqual(
        await store.read("stream", "published/orbita.webm"),
        bytes,
      );
      for (const role of ["ads", "hub"])
        await assert.rejects(store.read(role, "published/orbita.webm"), {
          name: "AccessDenied",
        });
      for (const role of ["ads", "stream"])
        await assert.rejects(store.write(role, path, bytes), {
          name: "AccessDenied",
        });
      await assert.rejects(store.write("hub", "published/x", bytes), {
        name: "AccessDenied",
      });
      for (const key of [
        "incoming/../published/x",
        "incoming/%2e%2e/x",
        "incoming/a?query",
        "incoming//x",
      ])
        await assert.rejects(store.write("hub", key, bytes), /key/);
      assert.ok(store.calls() > 8);
      assert.equal(localMedia(template, region).versions(path), 0);
    },
  );
  test(region + " permission drift is visible to the mock", async () => {
    const changed = structuredClone(template);
    changed.Resources.hubRole.Properties.Policies = [];
    await assert.rejects(
      localMedia(changed, region).write("hub", "incoming/film", Buffer.of(1)),
      { name: "AccessDenied" },
    );
  });
}
