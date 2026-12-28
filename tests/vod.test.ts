import test from "node:test";
import assert from "node:assert/strict";
import { createHttp } from "../apps/api/main.js";

test("VOD denies direct access to private manifests and licensing without a session", async (t) => {
  t.mock.property(process, "env", { ...process.env, PP_PROFILE: "local" });
  const app = await createHttp("stream");
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const origin = await app.getUrl();
  for (const path of ["manifest.mpd", "license", "renew"]) {
    const response = await fetch(
      origin + "/api/v1/vod/" + "a".repeat(32) + "/" + path,
      { method: path === "manifest.mpd" ? "GET" : "POST", headers: { origin } },
    );
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
});
import { VodEdge } from "../apps/api/media/vod-edge.js";
test("VOD guards warm ciphertext, renewal, exact expiry and key exchange", async () => {
  let now = 1;
  let reads = 0;
  const grant = {
    rightsId: "pp/film/eme",
    release: "v1",
    digest: "one",
    from: 0,
    until: 150001,
    territory: "PL",
    device: "web",
    mode: "vod",
    avod: true,
    origin: "synthetic",
  };
  let resolve!: (value: Buffer) => void;
  const delayed = new Promise<Buffer>((done) => {
    resolve = done;
  });
  const edge = new VodEdge(
    async () => grant,
    async (_, file) =>
      file === "seg-1-3.m4s" ? delayed : Buffer.from(String(++reads)),
    async () => ({ kid: "01".repeat(16), key: "02".repeat(16) }),
    () => now,
  );
  const session = await edge.start("film");
  assert.equal(session.expires, 120001);
  const { id, token } = session;
  const get = () => edge.get(id, token, "seg-1-2.m4s");
  assert.equal((await get()).toString(), "1");
  assert.equal((await get()).toString(), "1");
  assert.equal(reads, 1);
  await assert.rejects(edge.get(id, token + "x", "manifest.mpd"));
  await assert.rejects(edge.get(id, token, "../secret"));
  await assert.rejects(edge.get(id, token, "master.m3u8"));
  await assert.rejects(edge.license(id, token, ["wrong"]));
  await assert.rejects(
    edge.license(id, token, [Buffer.alloc(16, 2).toString("base64url")]),
  );
  const jwk = await edge.license(id, token, [
    Buffer.alloc(16, 1).toString("base64url"),
  ]);
  assert.equal(jwk.keys[0].k, Buffer.alloc(16, 2).toString("base64url"));
  const second = await edge.start("film");
  await assert.rejects(edge.start("film"));
  const loading = edge.get(id, token, "seg-1-3.m4s");
  now = 60001;
  const renewed = await edge.renew(id, token);
  assert.equal(renewed.expires, grant.until);
  resolve(Buffer.from("frame"));
  assert.equal((await loading).toString(), "frame");
  for (const override of [
    { release: "v2" },
    { territory: "DE" },
    { mode: "live" },
    { avod: false },
    { device: "tv" },
    { origin: "licensed" },
    { from: now + 1 },
  ]) {
    const old = { ...grant };
    Object.assign(grant, override);
    await assert.rejects(edge.renew(second.id, second.token));
    await assert.rejects(edge.get(id, renewed.token, "seg-1-2.m4s"));
    Object.assign(grant, old);
  }
  now = grant.until;
  await assert.rejects(edge.get(id, renewed.token, "seg-1-2.m4s"));
  await assert.rejects(edge.renew(id, renewed.token));
  await assert.rejects(edge.start("film"));
});
test("VOD rejects release profile changes and license outages without reading another asset", async () => {
  const grant = {
    release: "v1",
    digest: "one",
    from: 0,
    until: 5000,
    territory: "PL",
    device: "web",
    mode: "vod",
    avod: true,
    origin: "synthetic",
    rightsId: "pp/film/eme",
  };
  let read = 0;
  let keys = 0;
  const edge = new VodEdge(
    async () => grant,
    async () => Buffer.from(String(++read)),
    async () => {
      keys++;
      throw Error("unavailable");
    },
    () => 1,
  );
  const { id, token } = await edge.start("film");
  await assert.rejects(
    edge.license(id, token, [Buffer.alloc(16, 1).toString("base64url")]),
    { name: "ServiceUnavailableException", message: "VOD_UNAVAILABLE" },
  );
  assert.equal(read, 0);
  for (const rightsId of [
    "pp/other/eme",
    "pp/film/license",
    "pp/film/unknown",
    "",
  ]) {
    grant.rightsId = rightsId;
    await assert.rejects(edge.start("film"));
    await assert.rejects(edge.renew(id, token));
    await assert.rejects(edge.get(id, token, "manifest.mpd"));
    await assert.rejects(
      edge.license(id, token, [Buffer.alloc(16, 1).toString("base64url")]),
    );
  }
  assert.deepEqual({ read, keys }, { read: 0, keys: 1 });
});

test("one VOD session selects only its authorized period keys and rechecks revocation during lookup", async () => {
  const grant = {
    rightsId: "pp/film/eme",
    release: "v1",
    digest: "one",
    from: 0,
    until: 5000,
    territory: "PL",
    device: "web",
    mode: "vod",
    avod: true,
    origin: "synthetic",
  };
  const ids = [1, 2, 3].map((n) => Buffer.alloc(16, n).toString("base64url"));
  let active = true,
    reads = 0;
  const edge = new VodEdge(
    async () => (active ? grant : undefined),
    async () => Buffer.from("data"),
    async (digest, kid: string) => {
      reads++;
      assert.equal(digest, "one");
      const n = ids.indexOf(kid);
      if (n === 2) active = false;
      return {
        kid: Buffer.alloc(16, n + 1).toString("hex"),
        key: Buffer.alloc(16, n + 10).toString("hex"),
      };
    },
    () => 1,
  );
  const { id, token } = await edge.start("film");
  const license = (kids: string[]) => edge.license(id, token, kids);
  await assert.rejects(license(ids.slice(0, 2)));
  await assert.rejects(license(["bad"]));
  await assert.rejects(license(["x".repeat(22)]));
  assert.equal(reads, 0);
  for (const kid of ids.slice(0, 2)) {
    const response = await license([kid]);
    assert.equal(response.keys.length, 1);
    assert.equal(response.keys[0].kid, kid);
  }
  await assert.rejects(license([ids[2]]));
  await assert.rejects(edge.renew(id, token));
  await assert.rejects(license([ids[0]]));
  assert.equal(reads, 3);
});

test("rotating release uses separate storage and cache and cannot renew with a damaged package or altered profile", async () => {
  const grant = {
    rightsId: "pp/film/eme",
    release: "v1",
    digest: "one",
    from: 0,
    until: 5000,
    territory: "PL",
    device: "web",
    mode: "vod",
    avod: true,
    origin: "synthetic",
  };
  const single = async () => Buffer.from("single");
  const key = async () => ({ kid: "01".repeat(16), key: "02".repeat(16) });
  let damaged = false;
  const store = {
    read: async () => Buffer.from("rotated"),
    key,
    verify: async () => {
      if (damaged) throw Error("broken");
    },
  };
  const edge = new VodEdge(
    async () => grant,
    single,
    key,
    () => 1,
    store,
  );
  const first = await edge.start("film");
  const get = ({ id, token }: typeof first) =>
    edge.get(id, token, "manifest.mpd");
  assert.equal((await get(first)).toString(), "single");
  grant.rightsId = "pp/film/eme-rotate";
  await assert.rejects(get(first));
  await assert.rejects(edge.renew(first.id, first.token));
  edge.close(first.id, first.token);
  await assert.rejects(
    new VodEdge(
      async () => grant,
      single,
      key,
      () => 1,
    ).start("film"),
  );
  const next = await edge.start("film");
  assert.equal((await get(next)).toString(), "rotated");
  damaged = true;
  await assert.rejects(edge.renew(next.id, next.token));
  await assert.rejects(edge.start("film"));
});
