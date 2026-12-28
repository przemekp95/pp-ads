// Test-only single account (20 synthetic units). The journal is authoritative.
// Oracle stores replayable local projections, never the leadership decision.
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
function requireState(ok) {
  if (!ok) throw Error("fenced or inconsistent");
}
export class Witness {
  #db;
  #region;
  constructor(path, region) {
    requireState(["east", "west"].includes(region));
    this.#region = region;
    this.#db = new DatabaseSync(path);
    this.#db.exec(`PRAGMA synchronous=FULL;
 create table if not exists fence(id integer primary key check(id=1),epoch integer not null,region text,ready integer not null);
 insert or ignore into fence values(1,0,null,0);
 create table if not exists journal(seq integer primary key,kind text not null,id text not null,amount integer not null,unique(id,kind));`);
  }
  close() {
    this.#db.close();
  }
  #locked(epoch, fn, election = false) {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const state = this.#db.prepare("select * from fence where id=1").get();
      requireState(
        state.epoch === epoch && (election || state.region === this.#region),
      );
      const value = fn(state);
      this.#db.exec("COMMIT");
      return value;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }
  take(epoch, region) {
    requireState(this.#region === region && Number.isSafeInteger(epoch + 1));
    return this.#locked(
      epoch,
      () => {
        this.#db
          .prepare("update fence set epoch=epoch+1,region=?,ready=0 where id=1")
          .run(region);
        return epoch + 1;
      },
      true,
    );
  }
  #rows() {
    return this.#db
      .prepare("select kind,id,amount from journal order by seq")
      .all()
      .map((row) => ({ ...row }));
  }
  entries(epoch) {
    return this.#locked(epoch, () => this.#rows());
  }
  ready(epoch, projection) {
    this.#locked(epoch, () => {
      requireState(epoch > 0 && isDeepStrictEqual(this.#rows(), projection));
      this.#db.exec("update fence set ready=1 where id=1");
    });
  }
  append(epoch, { kind, id, amount }) {
    requireState(
      ["hold", "debit", "release"].includes(kind) &&
        typeof id === "string" &&
        /^[a-z0-9-]{1,48}$/.test(id) &&
        Number.isSafeInteger(amount) &&
        amount > 0,
    );
    return this.#locked(epoch, (state) => {
      requireState(state.ready === 1);
      const prev = this.#db
        .prepare("select kind,amount from journal where id=? order by seq")
        .all(id);
      if (prev.length) requireState(prev[0].amount === amount);
      if (prev.some((row) => row.kind === kind)) return false;
      if (kind === "hold") {
        const { allocated } = this.#db
          .prepare(
            "select coalesce(sum(case kind when 'hold' then amount when 'release' then -amount else 0 end),0) allocated from journal",
          )
          .get();
        requireState(allocated + amount <= 20);
      } else requireState(prev.length === 1 && prev[0].kind === "hold");
      this.#db
        .prepare("insert into journal(kind,id,amount) values(?,?,?)")
        .run(kind, id, amount);
      return true;
    });
  }
}
