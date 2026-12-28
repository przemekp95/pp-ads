import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtempSync,
  copyFileSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type db from "oracledb";
import { HistoryController } from "../apps/api/stream/history.js";
import { initializeViewer } from "../apps/api/stream/viewer-journal.js";
import { trackHistory } from "../apps/admin/stream/history.js";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "viewer-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const journal = join(dir, "privacy"),
    file = join(dir, "history.db"),
    backup = join(dir, "old.db");
  t.mock.property(process, "env", {
    ...process.env,
    PP_PROFILE: "local",
    PP_BIND_POD: "0",
    PP_VIEWER_JOURNAL: journal,
  });
  initializeViewer(journal);
  const seed = new DatabaseSync(file);
  seed.exec(
    "create table stream_history(title_id text primary key,revision_no integer not null,position_ms integer,device_id text,changed_utc text)",
  );
  seed.close();
  let offline = false;
  const acquire = async () => {
    if (offline) throw Error("offline");
    const c = new DatabaseSync(file);
    c.exec("begin");
    return {
      async execute(
        sql: string,
        params: Record<string, string | number | null> = {},
      ) {
        const q = c.prepare(
          sql.replaceAll("sys_extract_utc(systimestamp)", "CURRENT_TIMESTAMP"),
        );
        if (sql.trim().toLowerCase().startsWith("select")) {
          q.setReturnArrays(true);
          return { rows: q.all(params) };
        }
        return { rowsAffected: q.run(params).changes };
      },
      async commit() {
        c.exec("commit;begin");
      },
      async close() {
        c.close();
      },
    } as unknown as db.Connection;
  };
  const open = () => new HistoryController(acquire);
  const device = crypto.randomUUID();
  const update = (revision: number) => ({
    revision,
    device,
    positionMs: 15000,
  });
  const snapshot = () => copyFileSync(file, backup);
  const restore = () => copyFileSync(backup, file);
  function count() {
    const c = new DatabaseSync(file, { readOnly: true });
    try {
      return c
        .prepare(
          "select * from stream_history where device_id is not null or position_ms is not null or changed_utc is not null",
        )
        .all().length;
    } finally {
      c.close();
    }
  }
  return {
    open,
    acquire,
    update,
    journal,
    snapshot,
    restore,
    count,
    device,
    fail: (value: boolean) => {
      offline = value;
    },
  };
}
test("deleted title remains empty after older DB restore, including missing titles and delayed writes", async (t) => {
  const { open, update, snapshot, restore, count } = setup(t);
  const api = open();
  await api.save("film", update(0));
  await api.save("kept", update(0));
  snapshot();
  await api.save("film", update(1));
  await api.save("film", { revision: 2, positionMs: null });
  await api.save("absent", { revision: 0, positionMs: null });
  restore();
  const recovered = open();
  await recovered.onModuleInit();
  assert.equal(count(), 1);
  assert.equal((await recovered.read("film")).positionMs, null);
  assert.equal((await recovered.read("kept")).positionMs, 15000);
  for (const rev of [0, 1, 2])
    await assert.rejects(recovered.save("film", update(rev)), /Conflict/);
  await assert.rejects(recovered.save("absent", update(0)), /Conflict/);
  await recovered.save("film", update(3));
  await open().onModuleInit();
  assert.equal((await recovered.read("film")).positionMs, 15000);
});
test("withdrawal survives failed purge, restart and repeat restore without identifying writes", async (t) => {
  const { open, update, journal, snapshot, restore, count, device, fail } =
    setup(t);
  const api = open();
  for (const title of ["one", "two"]) await api.save(title, update(0));
  snapshot();
  fail(true);
  await assert.rejects(api.withdraw(), /offline/);
  await assert.rejects(api.read("one"), /Forbidden/);
  fail(false);
  for (let i = 0; i < 2; i++) {
    restore();
    assert.equal(count(), 2);
    const next = open();
    await next.onModuleInit();
    assert.equal(count(), 0);
    await assert.rejects(next.read("one"), /Forbidden/);
    await assert.rejects(next.save("one", update(1)), /Forbidden/);
    await assert.rejects(next.save("new", update(0)), /Forbidden/);
    await next.withdraw();
    assert.equal(count(), 0);
    assert.ok(!readFileSync(journal, "utf8").includes(device));
  }
  assert.throws(() => initializeViewer(journal));
});
test("lost, empty and corrupt privacy journal block reads, updates and startup", async (t) => {
  const { open, update, journal } = setup(t);
  const api = open();
  await api.save("film", update(0));
  const valid = readFileSync(journal, "utf8");
  for (const bytes of [undefined, "", valid.replace("false", "true"), "{}"]) {
    if (bytes === undefined) rmSync(journal);
    else writeFileSync(journal, bytes);
    await assert.rejects(open().onModuleInit());
    await assert.rejects(api.read("film"));
    await assert.rejects(api.save("film", update(1)));
  }
});
test("denied viewer clears local identifier and never sends progress", async (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const removed: string[] = [];
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { removeItem: (key: string) => removed.push(key) },
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const request = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 403 }),
  );
  const v = Object.assign(new EventTarget(), {
    currentTime: 20,
    readyState: 1,
  });
  await trackHistory(v as HTMLVideoElement, "film").ready;
  v.dispatchEvent(new Event("pause"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(removed, ["pp-stream-history-device"]);
});
test("withdrawal stops queued checkpoints and sends no device through the withdrawal route", async (t) => {
  const video = Object.assign(new EventTarget(), {
    currentTime: 20,
    readyState: 1,
  });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    calls.push(url);
    if (url.endsWith("/privacy/withdraw")) {
      assert.equal(opts.body, undefined);
      return Response.json({ withdrawn: true });
    }
    return Response.json({ revision: 1, positionMs: null, canWithdraw: true });
  });
  const h = trackHistory(
    video as HTMLVideoElement,
    "film",
    crypto.randomUUID(),
  );
  await h.ready;
  video.dispatchEvent(new Event("pause"));
  await h.withdraw();
  video.dispatchEvent(new Event("pause"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [
    "/api/v1/stream/history/film",
    "/api/v1/stream/history/privacy/withdraw",
  ]);
});

test("HTTP startup applies consent before serving old copies; delayed request and withdrawal serialize", async (t) => {
  const { acquire, update, snapshot, restore, count } = setup(t);
  const { NestFactory } = await import("@nestjs/core");
  const { Module } = await import("@nestjs/common");
  @Module({
    controllers: [HistoryController],
    providers: [{ provide: "HISTORY_CONNECTION", useValue: acquire }],
  })
  class LocalHistory {}
  async function start() {
    const app = await NestFactory.create(LocalHistory, {
      logger: false,
      abortOnError: false,
    });
    await app.listen(0, "127.0.0.1");
    const base = (await app.getUrl()) + "/api/v1/stream/history/";
    const post = (path: string, data?: unknown) =>
      fetch(base + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      });
    return { base, app, post };
  }
  const first = await start();
  try {
    assert.equal((await first.post("film", update(0))).status, 201);
    snapshot();
    assert.equal((await first.post("privacy/withdraw")).status, 201);
    assert.equal((await first.post("film", update(1))).status, 403);
  } finally {
    await first.app.close();
  }
  restore();
  assert.equal(count(), 1);
  const second = await start();
  try {
    assert.equal(count(), 0);
    assert.equal((await fetch(second.base + "film")).status, 403);
    assert.equal((await second.post("film", update(1))).status, 403);
  } finally {
    await second.app.close();
  }
});

test("shared withdrawal blocks stale GET, delayed metadata, queued save and another player", async (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const store = new Map<string, string>();
  const ids: string[] = [];
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem(k: string, v: string) {
        store.set(k, v);
        if (k === "pp-stream-history-device") ids.push(v);
      },
      removeItem: (k: string) => store.delete(k),
    },
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  let resolveStale!: (value: Response) => void;
  const stale = new Promise<Response>((resolve) => {
    resolveStale = resolve;
  });
  let deny!: (value: Response) => void;
  const lateDenial = new Promise<Response>((resolve) => {
    deny = resolve;
  });
  let attempts = 0;
  const writes: string[] = [];
  const progress = () =>
    Response.json({ revision: 2, positionMs: 15000, canWithdraw: true });
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    if (url.endsWith("/denied")) return lateDenial;
    if (url.endsWith("/privacy/withdraw"))
      return ++attempts === 1
        ? new Response(null, { status: 503 })
        : Response.json({ withdrawn: true });
    if (opts.body) writes.push(String(opts.body));
    if (url.endsWith("/late")) return stale;
    return progress();
  });
  function start(
    title: string,
    readyState = 1,
    available?: (value: boolean) => void,
  ) {
    const video = Object.assign(new EventTarget(), {
      currentTime: 0,
      readyState,
      duration: 90,
    }) as HTMLVideoElement;
    const h = trackHistory(video, title, undefined, available);
    return { video, ...h };
  }
  const first = start("first"),
    delayed = start("late"),
    metadata = start("metadata", 0),
    queued = start("queued");
  await Promise.all([first.ready, metadata.ready, queued.ready]);
  assert.equal(queued.video.currentTime, 15);
  assert.equal(ids.length, 1);
  queued.video.dispatchEvent(new Event("pause"));
  const retry: boolean[] = [];
  const other = start("denied", 1, (v) => retry.push(v));
  await assert.rejects(first.withdraw());
  deny(new Response(null, { status: 403 }));
  await other.ready;
  assert.deepEqual([...store.values()], ["pending"]);
  assert.equal(retry.at(-1), true);
  const reopened = start("reopened", 1, (v) => retry.push(v));
  await reopened.ready;
  assert.equal(retry.at(-1), true);
  await reopened.withdraw();
  assert.equal(retry.at(-1), false);
  assert.equal(attempts, 2);
  resolveStale(progress());
  await delayed.ready;
  metadata.video.dispatchEvent(new Event("loadedmetadata"));
  const later = start("later");
  await later.ready;
  for (const player of [delayed, metadata, queued, later])
    player.video.dispatchEvent(new Event("pause"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    [
      delayed.video.currentTime,
      metadata.video.currentTime,
      later.video.currentTime,
      ids.length,
      writes.length,
    ],
    [0, 0, 0, 1, 0],
  );
  assert.equal(store.has("pp-stream-history-device"), false);
  assert.deepEqual([...store.values()], ["withdrawn"]);
});
