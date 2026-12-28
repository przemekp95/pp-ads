import { randomUUID } from "node:crypto";
import {
  constants,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  openSync,
  closeSync,
} from "node:fs";
import { join } from "node:path";
import type { CompanyDirectory, Session } from "./company.js";

type ResourceAction = "read" | "campaign" | "finance";
export function scope(
  directory: CompanyDirectory,
  actor: Session,
  action: ResourceAction,
) {
  const { tenant } = directory.authorize(actor, action);
  if (!directory.ready(tenant)) throw Error("company unavailable");
  return tenant;
}

export function resourceId(id: string) {
  if (typeof id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id))
    throw Error("invalid object id");
  return id;
}

type ObjectRef = { path: string; size: number; cache?: Buffer };
type Space = { files: Map<string, ObjectRef>; queue: Map<string, Session> };
type Grant = { tenant: string; id: string; expires: number };

export class CompanyResources {
  readonly #spaces = new Map<string, Space>();
  readonly #links = new WeakMap<Session, Map<string, Grant>>();
  readonly #root: string;
  constructor(
    private readonly directory: CompanyDirectory,
    dir: string,
    private readonly clock = Date.now,
  ) {
    this.#root = mkdtempSync(join(dir, "objects-"));
  }
  #space(actor: Session, action: ResourceAction) {
    const tenant = scope(this.directory, actor, action);
    let space = this.#spaces.get(tenant);
    if (!space) {
      space = { files: new Map(), queue: new Map() };
      this.#spaces.set(tenant, space);
    }
    return { tenant, ...space };
  }
  #file(files: Space["files"], id: string) {
    const object = files.get(resourceId(id));
    if (!object) throw Error("unavailable");
    return object;
  }
  put(actor: Session, id: string, bytes: Buffer) {
    const { files } = this.#space(actor, "campaign");
    if (files.has(resourceId(id)) || !Buffer.isBuffer(bytes) || !bytes.length)
      throw Error("invalid object");
    const path = join(this.#root, randomUUID());
    writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
    files.set(id, { path, size: bytes.length });
  }
  read(actor: Session, id: string) {
    const object = this.#file(this.#space(actor, "read").files, id);
    if (!object.cache) {
      const fd = openSync(
        object.path,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      try {
        object.cache = readFileSync(fd);
      } finally {
        closeSync(fd);
      }
    }
    return Buffer.from(object.cache);
  }
  enqueue(actor: Session, id: string) {
    const { files, queue } = this.#space(actor, "campaign");
    this.#file(files, id);
    if (queue.has(id)) throw Error("already queued");
    queue.set(id, actor);
  }
  consume(actor: Session, id: string) {
    const { tenant, queue } = this.#space(actor, "campaign");
    const producer = queue.get(resourceId(id));
    if (!producer) throw Error("unavailable");
    queue.delete(id);
    if (scope(this.directory, producer, "campaign") !== tenant)
      throw Error("unavailable");
    return this.read(actor, id);
  }
  report(actor: Session) {
    const { files } = this.#space(actor, "read");
    return Array.from(files, ([id, object]) => ({ id, size: object.size }));
  }
  exportCsv(actor: Session) {
    scope(this.directory, actor, "finance");
    return (
      "id,bytes\r\n" +
      this.report(actor)
        .map(({ id, size }) => id + "," + size + "\r\n")
        .join("")
    );
  }
  grant(actor: Session, id: string) {
    const { tenant, files } = this.#space(actor, "read");
    this.#file(files, id);
    let links = this.#links.get(actor);
    if (!links) {
      links = new Map();
      this.#links.set(actor, links);
    }
    const now = this.clock();
    for (const [token, grant] of links)
      if (grant.expires <= now) links.delete(token);
    const token = randomUUID();
    links.set(token, { tenant, id, expires: now + 60000 });
    return token;
  }
  download(actor: Session, token: string) {
    const tenant = scope(this.directory, actor, "read");
    const grant = this.#links.get(actor)?.get(token);
    if (!grant || grant.tenant !== tenant || this.clock() >= grant.expires)
      throw Error("unavailable");
    return this.read(actor, grant.id);
  }
}
