import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { images, inventory, issue, verify, pin } from "./proof.mjs";
const [ads, hub] = images;
function trivy(image) {
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.7",
    version: 1,
    metadata: {
      tools: { components: [{ name: "trivy", version: "0.71.1" }] },
      component: {
        type: "container",
        name: image.digest,
        properties: [
          { name: "aquasecurity:trivy:ImageID", value: image.digest },
          {
            name: "aquasecurity:trivy:RepoDigest",
            value: image.repo + "@" + image.digest,
          },
        ],
      },
    },
    components: [
      {
        type: "library",
        name: "base",
        version: "1",
        purl: "pkg:deb/debian/base@1?arch=amd64",
        description: "https://private.invalid/?token=SENSITIVE",
      },
      {
        type: "library",
        name: "oracledb",
        version: "26.1.0",
        purl: "pkg:npm/oracledb@26.1.0",
      },
    ],
  };
}
test("scanner output must bind both Docker identity and repository, require OS and application coverage and omit unrelated metadata", () => {
  const raw = trivy(ads);
  const sbom = inventory(ads, raw);
  assert.doesNotMatch(sbom.toString(), /token|SENSITIVE|https:/);
  assert.equal(JSON.parse(sbom).components.length, 2);
  assert.throws(() => inventory(hub, raw));
  for (const change of [
    (r) => r.components.pop(),
    (r) => r.components.shift(),
    (r) => {
      r.metadata.component.name = hub.digest;
    },
    (r) => {
      r.metadata.component.properties[0].value = hub.digest;
    },
    (r) => {
      r.metadata.component.properties[1].value = "other@" + ads.digest;
    },
    (r) => {
      r.components[0].purl = "https://invalid/";
    },
    (r) => {
      r.components = [];
    },
  ]) {
    const bad = structuredClone(raw);
    change(bad);
    assert.throws(() => inventory(ads, bad));
  }
});
test("pinned key verifies only exact image and inventory, then rejects substituted key, artifact, signature or digest", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const other = generateKeyPairSync("ed25519").publicKey;
  const sbom = inventory(ads, trivy(ads));
  const proof = await issue(ads, sbom, privateKey);
  const run = (
    image = ads,
    data = sbom,
    jws = proof,
    key = publicKey,
    trusted = pin(publicKey),
  ) => verify(image, data, jws, key, trusted);
  await run();
  await assert.rejects(run(hub));
  await assert.rejects(run({ ...ads, digest: hub.digest }));
  await assert.rejects(run({ ...ads, repo: "other" }));
  await assert.rejects(run(ads, Buffer.concat([sbom, Buffer.from(" ")])));
  await assert.rejects(run(ads, sbom, proof, other));
  await assert.rejects(run(ads, sbom, proof, publicKey, pin(other)));
  await assert.rejects(run(ads, sbom, proof.slice(0, -5)));
  await assert.rejects(run(ads, sbom, ""));
});
test("Hub requires its own Maven artifact, cargo packages survive normalization", () => {
  const raw = trivy(hub);
  const library = {
    type: "library",
    name: "base",
    version: "1",
    purl: "pkg:maven/example/base@1",
  };
  raw.components.push(library);
  assert.throws(() => inventory(hub, raw));
  raw.components.push(
    {
      type: "library",
      name: "media-hub",
      version: "0.1.0",
      purl: "pkg:maven/pl.pp/media-hub@0.1.0",
    },
    { type: "library", name: "test", version: "3", purl: "pkg:cargo/test@3" },
  );
  assert.equal(JSON.parse(inventory(hub, raw)).components.length, 5);
});
