import { createHash, randomUUID } from "node:crypto";
import {
  openSync,
  closeSync,
  fsyncSync,
  readFileSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { dirname, isAbsolute } from "node:path";
import {
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type db from "oracledb";

type State = { withdrawn: boolean; floors: Record<string, number> };
const checksum = (state: State) =>
  createHash("sha256").update(JSON.stringify(state)).digest("hex");
function persist(path: string, state: State, init = false) {
  if (!isAbsolute(path)) throw Error("Absolute journal path required");
  const tmp = init ? path : path + "." + randomUUID();
  writeFileSync(tmp, JSON.stringify({ state, digest: checksum(state) }), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  if (!init) renameSync(tmp, path);
  const fd = openSync(dirname(path), "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
// Trusted provisioning only. Never called by the server, including on startup.
export function initializeViewer(path: string) {
  persist(path, { withdrawn: false, floors: {} }, true);
}
function load(path: string): State {
  try {
    if (!isAbsolute(path)) throw Error();
    const { state, digest } = JSON.parse(readFileSync(path, "utf8"));
    if (
      typeof state.withdrawn !== "boolean" ||
      !state.floors ||
      typeof state.floors !== "object" ||
      Array.isArray(state.floors) ||
      checksum(state) !== digest
    )
      throw Error();
    for (const [title, rev] of Object.entries(
      state.floors as State["floors"],
    )) {
      if (
        !/^[A-Za-z0-9_-]{1,64}$/.test(title) ||
        !Number.isSafeInteger(rev) ||
        rev < 1 ||
        rev > 999999999999999
      )
        throw Error();
    }
    return state;
  } catch {
    throw new ServiceUnavailableException("Viewer journal unavailable");
  }
}
async function replay(c: db.Connection, title: string, revision: number) {
  const row = (
    await c.execute<[number]>(
      "select revision_no from stream_history where title_id=:title",
      { title },
    )
  ).rows?.[0];
  if (!row)
    await c.execute(
      "insert into stream_history(title_id,revision_no) values(:title,:revision)",
      { title, revision },
    );
  else if (row[0] <= revision)
    await c.execute(
      "update stream_history set revision_no=:revision,position_ms=null,device_id=null,changed_utc=null where title_id=:title and revision_no<=:revision and (revision_no<:revision or position_ms is not null)",
      { title, revision },
    );
}

// Exactly one local process and synthetic viewer. Serialize all access including
// the interval between a durable deletion intent and database commit.
export class ViewerJournal {
  readonly path = process.env.PP_VIEWER_JOURNAL;
  #tail = Promise.resolve();
  run<T>(operation: (state?: State) => Promise<T>) {
    if (this.path === undefined) return operation();
    const path = this.path;
    const next = this.#tail.then(() => operation(load(path)));
    this.#tail = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  access<T>(operation: (state?: State) => Promise<T>) {
    return this.run((state) => {
      if (state?.withdrawn) throw new ForbiddenException();
      return operation(state);
    });
  }
  async recover(c: db.Connection, state: State) {
    if (state.withdrawn) await c.execute("delete from stream_history");
    else
      for (const [title, rev] of Object.entries(state.floors))
        await replay(c, title, rev);
    await c.commit();
  }
  private write(state: State) {
    if (!this.path) throw new ServiceUnavailableException();
    persist(this.path, state);
  }
  withdraw() {
    this.write({ withdrawn: true, floors: {} });
  }
  async protect(
    c: db.Connection,
    state: State | undefined,
    title: string,
    revision?: number,
  ) {
    if (!state) return;
    if (Object.hasOwn(state.floors, title)) {
      if (revision !== undefined && revision < state.floors[title])
        throw new ConflictException();
      await replay(c, title, state.floors[title]);
      await c.commit();
    }
  }
  erase(state: State | undefined, title: string, revision: number) {
    if (state)
      this.write({
        withdrawn: false,
        floors: { ...state.floors, [title]: revision },
      });
  }
}
