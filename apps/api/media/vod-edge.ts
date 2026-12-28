import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
type Grant = {
  rightsId: string;
  release: string;
  digest: string;
  from: number;
  until: number;
  territory: string;
  device: string;
  mode: string;
  avod: boolean;
  origin: string;
};
type Rotation = {
  verify(digest: string): Promise<void>;
  read(digest: string, file: string): Promise<Buffer>;
  key(digest: string, kid: string): Promise<{ kid: string; key: string }>;
};
type Session = {
  rightsId: string;
  title: string;
  release: string;
  digest: string;
  expires: number;
  nonce: string;
};
function requireAccess(ok: unknown): asserts ok {
  if (!ok) throw new ForbiddenException();
}

// Do not expose private paths, parser diagnostics or provider details to the client.
async function available<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ForbiddenException) throw error;
    throw new ServiceUnavailableException("VOD_UNAVAILABLE");
  }
}
export class VodEdge {
  private readonly secret = randomBytes(32);
  private readonly sessions = new Map<string, Session>();
  private readonly cache = new Map<string, Buffer>();
  constructor(
    private readonly release: (title: string) => Promise<Grant | undefined>,
    private readonly read: (digest: string, file: string) => Promise<Buffer>,
    private readonly key: (
      digest: string,
      requestedKid: string,
    ) => Promise<{ kid: string; key: string }>,
    private readonly now = Date.now,
    private readonly rotation?: Rotation,
  ) {}
  private valid(
    title: string,
    grant: Grant | undefined,
  ): asserts grant is Grant {
    const now = this.now();
    requireAccess(
      grant &&
        (grant.rightsId === `pp/${title}/eme` ||
          (this.rotation && grant.rightsId === `pp/${title}/eme-rotate`)) &&
        grant.origin === "synthetic" &&
        grant.device === "web" &&
        grant.mode === "vod" &&
        grant.avod === true &&
        grant.territory === "PL" &&
        grant.from <= now &&
        now < grant.until,
    );
  }
  private source(rightsId: string) {
    if (!rightsId.endsWith("/eme-rotate"))
      return { read: this.read, key: this.key };
    requireAccess(this.rotation);
    return this.rotation;
  }
  private verifyRotation(digest: string) {
    const store = this.rotation;
    requireAccess(store);
    return available(() => store.verify(digest));
  }
  private sign(id: string, s: Session) {
    return createHmac("sha256", this.secret)
      .update(
        JSON.stringify([id, s.title, s.rightsId, s.release, s.digest, s.nonce]),
      )
      .digest("hex");
  }
  private issue(id: string, title: string, g: Grant) {
    const expires = Math.min(this.now() + 120000, g.until);
    const session = {
      title,
      rightsId: g.rightsId,
      release: g.release,
      digest: g.digest,
      expires,
      nonce: randomBytes(16).toString("hex"),
    };
    this.sessions.set(id, session);
    return { id, expires, token: this.sign(id, session) };
  }
  async start(title: string) {
    requireAccess(
      typeof title === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(title),
    );
    const grant = await this.release(title);
    this.valid(title, grant);
    if (grant.rightsId.endsWith("/eme-rotate")) {
      await this.verifyRotation(grant.digest);
      const current = await this.release(title);
      this.valid(title, current);
      requireAccess(
        current.rightsId === grant.rightsId &&
          current.release === grant.release &&
          current.digest === grant.digest &&
          current.until === grant.until,
      );
    }
    for (const [id, s] of this.sessions)
      if (this.now() >= s.expires) this.sessions.delete(id);
    // Single development household shared by both local devices.
    requireAccess(this.sessions.size < 2);
    return this.issue(randomBytes(16).toString("hex"), title, grant);
  }
  private authenticate(id: string, token: string) {
    const s = this.sessions.get(id);
    requireAccess(
      s &&
        this.now() < s.expires &&
        /^[a-f0-9]{64}$/.test(token) &&
        timingSafeEqual(Buffer.from(token), Buffer.from(this.sign(id, s))),
    );
    return s;
  }
  private async check(id: string, token: string) {
    const s = this.authenticate(id, token);
    const grant = await this.release(s.title);
    this.valid(s.title, grant);
    requireAccess(
      this.authenticate(id, token) === s &&
        grant.rightsId === s.rightsId &&
        grant.release === s.release &&
        grant.digest === s.digest,
    );
    return grant;
  }
  async renew(id: string, token: string) {
    let g = await this.check(id, token);
    if (g.rightsId.endsWith("/eme-rotate")) {
      await this.verifyRotation(g.digest);
      g = await this.check(id, token);
    }
    const s = this.authenticate(id, token);
    s.expires = Math.min(this.now() + 120000, g.until);
    return { id, token, expires: s.expires };
  }
  close(id: string, token: string) {
    this.authenticate(id, token);
    this.sessions.delete(id);
  }
  async get(id: string, token: string, file: string) {
    requireAccess(
      /^(manifest\.mpd|init-\d+\.mp4|seg-\d+-\d+\.m4s)$/.test(file),
    );
    const { digest, rightsId } = this.authenticate(id, token);
    const cacheKey = `${rightsId}/${digest}/${file}`;
    let data = this.cache.get(cacheKey);
    if (!data) {
      await this.check(id, token);
      data = await available(() => this.source(rightsId).read(digest, file));
      await this.check(id, token);
      if (data.length <= 2 * 1024 * 1024) {
        if (this.cache.size >= 32)
          this.cache.delete(this.cache.keys().next().value as string);
        this.cache.set(cacheKey, data);
      }
    } else await this.check(id, token);
    return data;
  }
  async license(id: string, token: string, kids: unknown) {
    const { digest, rightsId } = await this.check(id, token);
    requireAccess(Array.isArray(kids) && kids.length === 1);
    // Canonical base64url for a single 16-byte Clear Key identifier.
    const requested = kids[0];
    requireAccess(
      typeof requested === "string" &&
        /^[A-Za-z0-9_-]{21}[AQgw]$/.test(requested),
    );
    const { kid, key } = await available(() =>
      this.source(rightsId).key(digest, requested),
    );
    const encoded = Buffer.from(kid, "hex").toString("base64url");
    requireAccess(
      /^[a-f0-9]{32}$/.test(kid) &&
        /^[a-f0-9]{32}$/.test(key) &&
        requested === encoded,
    );
    await this.check(id, token);
    return {
      type: "temporary",
      keys: [
        {
          kty: "oct",
          kid: encoded,
          k: Buffer.from(key, "hex").toString("base64url"),
        },
      ],
    };
  }
}
