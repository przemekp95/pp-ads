import { randomBytes, timingSafeEqual } from "node:crypto";
import { staffFactors } from "./staff.js";
// In-memory C1 pilot. register and accept are trusted
// fixture inputs standing in for identity-provider events. Never bind to HTTP.
declare const sessionBrand: unique symbol;
declare const inviteBrand: unique symbol;
export type Session = Readonly<{ [sessionBrand]: true }>;
export type Invitation = Readonly<{ [inviteBrand]: true }>;
type Employee = "campaign" | "reader" | "finance";
type Staff = "moderator" | "operator" | "refund";
export type Role = "owner" | Employee | Staff;
export type Action =
  | "owner"
  | "read"
  | "campaign"
  | "finance"
  | "moderate"
  | "operator"
  | "refund";
export type Principal = Readonly<{
  tenant: string;
  user: string;
  role: Role;
  epoch: number;
}>;
const checks = ["representative", "billing", "industry", "tax"] as const;
export type Approval = (typeof checks)[number];
const permissions: Record<Role, readonly Action[]> = {
  owner: ["owner", "read", "campaign", "finance"],
  campaign: ["campaign", "read"],
  finance: ["finance", "read"],
  reader: ["read"],
  operator: ["operator", "read"],
  moderator: ["moderate", "read"],
  refund: ["refund", "read"],
};
const staffRole = (role: Role): role is Staff =>
  role === "operator" || role === "moderator" || role === "refund";
const employee = (role: Role) =>
  role === "campaign" || role === "reader" || role === "finance";
const valid = (value: string) =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(value);
type Audit = Readonly<{
  tenant: string;
  user: string;
  action: string;
  allowed: boolean;
  detail: string;
  at: number;
}>;
type Ticket = { tenant: string; user: string; role: Employee; until: number };
const profileFields = {
  representative: ["representative", "mandate"],
  billing: ["billingName", "billingAddress", "billingId"],
} as const;
type Profile = Readonly<
  Record<(typeof profileFields)[keyof typeof profileFields][number], string>
>;
type Submission = Profile & Readonly<{ version: number }>;
type Company = {
  reference?: Profile;
  submitted?: Submission;
  address: boolean;
  challenge?: { owner: Principal; created: number; code: Buffer };
  letter?: Readonly<{ to: string; code: string }>;
  approved: Set<Approval>;
  required: string;
  accepted?: string;
  members: Map<string, Principal>;
  pending: Map<string, Ticket>;
  history: Audit[];
};

export class CompanyDirectory {
  readonly #companies = new Map<string, Company>();
  readonly #sessions = new WeakMap<
    Session,
    { actor: Principal; active: boolean }
  >();
  readonly #tickets = new WeakMap<Invitation, Ticket>();
  readonly #now: () => number;
  #epoch = 0;
  constructor(now: () => number = Date.now) {
    this.#now = now;
  }
  #record(
    tenant: string,
    user: string,
    action: string,
    allowed: boolean,
    detail = "",
  ) {
    this.#companies.get(tenant)?.history.push(
      Object.freeze({
        tenant,
        user,
        action,
        allowed,
        detail,
        at: this.#now(),
      }),
    );
  }
  #deny(tenant = "", user = "", action = "invalid", detail = ""): never {
    this.#record(tenant, user, action, false, detail);
    throw new Error("Access denied");
  }
  #add(tenant: string, user: string, role: Role) {
    const company = this.#companies.get(tenant);
    if (
      !company ||
      !valid(user) ||
      company.members.has(user) ||
      company.pending.has(user)
    )
      this.#deny(tenant, "", "grant");
    const principal = Object.freeze({
      tenant,
      user,
      role,
      epoch: ++this.#epoch,
    });
    company.members.set(user, principal);
    this.#record(tenant, user, "grant", true, role);
    return principal;
  }
  #open(actor: Principal): Session {
    const session = Object.freeze({}) as Session;
    this.#sessions.set(session, { actor, active: true });
    return session;
  }
  logout(session: Session) {
    const grant = this.#sessions.get(session);
    if (!grant) this.#deny();
    if (!grant.active) return;
    grant.active = false;
    const { tenant, user } = grant.actor;
    this.#record(tenant, user, "logout", true);
  }
  register(tenant: string, ownerUser: string): Session {
    if (!valid(tenant) || !valid(ownerUser) || this.#companies.has(tenant))
      this.#deny(tenant, "", "register");
    this.#companies.set(tenant, {
      address: false,
      approved: new Set(),
      required: "local-v1",
      members: new Map(),
      pending: new Map(),
      history: [],
    });
    this.#record(tenant, ownerUser, "register", true);
    const owner = this.#open(this.#add(tenant, ownerUser, "owner"));
    this.requestAddress(owner);
    return owner;
  }
  ready(tenant: string): boolean {
    const c = this.#companies.get(tenant);
    return (
      !!c &&
      c.address &&
      c.required === c.accepted &&
      checks.every((key) => c.approved.has(key))
    );
  }
  authorize(session: Session, action: Action): Principal {
    const grant = this.#sessions.get(session);
    if (!grant) this.#deny();
    const { actor } = grant;
    const { tenant, user, role } = actor;
    if (
      !grant.active ||
      this.#companies.get(tenant)?.members.get(user) !== actor ||
      !permissions[role].includes(action) ||
      (action !== "owner" &&
        action !== "operator" &&
        action !== "read" &&
        !this.ready(tenant))
    )
      this.#deny(
        tenant,
        user,
        [
          "read",
          "owner",
          "campaign",
          "finance",
          "moderate",
          "refund",
          "operator",
        ].includes(action)
          ? action
          : "invalid",
      );
    this.#record(tenant, user, action, true);
    return actor;
  }
  requestAddress(session: Session) {
    const owner = this.authorize(session, "owner");
    const { tenant, user } = owner;
    const c = this.#companies.get(tenant) ?? this.#deny();
    if (c.address) this.#deny(tenant, user, "requestAddress");
    const code = randomBytes(32);
    c.challenge = { owner, created: this.#now(), code };
    c.letter = Object.freeze({
      to: `${user}@${tenant}.invalid`,
      code: code.toString("hex"),
    });
    this.#record(tenant, user, "requestAddress", true);
  }
  confirmAddress(session: Session, code: string) {
    const owner = this.authorize(session, "owner");
    const { tenant, user } = owner;
    const c = this.#companies.get(tenant) ?? this.#deny();
    const current = c.challenge;
    const age = this.#now() - (current?.created ?? NaN);
    if (
      !current ||
      current.owner !== owner ||
      !(age >= 0 && age < 600000) ||
      typeof code !== "string" ||
      !/^[a-f0-9]{64}$/.test(code) ||
      !timingSafeEqual(current.code, Buffer.from(code, "hex"))
    )
      this.#deny(tenant, user, "confirmAddress");
    delete c.challenge;
    delete c.letter;
    c.address = true;
    this.#record(tenant, user, "confirmAddress", true);
  }
  submitProfile(owner: Session, input: Profile): Submission {
    const { tenant, user } = this.authorize(owner, "owner");
    const c = this.#companies.get(tenant) ?? this.#deny();
    const fields = Object.values(profileFields).flat();
    const data = { ...input };
    if (
      Object.keys(data).length !== fields.length ||
      !fields.every(
        (key) =>
          typeof data[key] === "string" &&
          /^[A-Za-z0-9_-]{1,96}$/.test(data[key]),
      )
    )
      this.#deny(tenant, user, "submitProfile");
    const version = (c.submitted?.version ?? 0) + 1;
    c.submitted = Object.freeze({ ...data, version });
    c.approved.delete("representative");
    c.approved.delete("billing");
    this.#record(tenant, user, "submitProfile", true, String(version));
    return c.submitted;
  }
  approve(
    operator: Session,
    check: Approval,
    approved: boolean,
    submitted?: Submission,
  ) {
    const { tenant, user } = this.authorize(operator, "operator");
    if (!checks.includes(check) || typeof approved !== "boolean")
      this.#deny(tenant, user, "approve");
    const company = this.#companies.get(tenant) ?? this.#deny();
    const { approved: state } = company;
    if (approved && (check === "representative" || check === "billing")) {
      const { reference, submitted: current } = company;
      const detail = `${check}@${current?.version ?? 0}`;
      if (
        !reference ||
        !current ||
        current !== submitted ||
        !profileFields[check].every((key) => current[key] === reference[key])
      )
        this.#deny(tenant, user, "approve", detail);
      state.add(check);
      this.#record(tenant, user, "approve", true, detail);
      return;
    }
    if (approved) state.add(check);
    else state.delete(check);
    this.#record(tenant, user, "approve", true, `${check}=${approved}`);
  }
  requireTerms(operator: Session, version: string) {
    const { tenant, user } = this.authorize(operator, "operator");
    if (!valid(version)) this.#deny(tenant, user, "requireTerms");
    const company = this.#companies.get(tenant)!;
    if (company.required !== version) company.accepted = undefined;
    company.required = version;
    this.#record(tenant, user, "requireTerms", true, version);
  }
  acceptTerms(owner: Session, version: string) {
    const { tenant, user } = this.authorize(owner, "owner");
    const c = this.#companies.get(tenant)!;
    if (version !== c.required) this.#deny(tenant, user, "acceptTerms");
    c.accepted = version;
    this.#record(tenant, user, "acceptTerms", true, version);
  }
  invite(owner: Session, target: string, role: Employee): Invitation {
    const { tenant, user } = this.authorize(owner, "owner");
    const c = this.#companies.get(tenant)!;
    const now = this.#now();
    if (
      !valid(target) ||
      !employee(role) ||
      c.members.has(target) ||
      (c.pending.get(target)?.until ?? -Infinity) > now
    )
      this.#deny(tenant, user, "invite");
    const invitation = Object.freeze({}) as Invitation;
    const ticket = { tenant, user: target, role, until: now + 86400000 };
    this.#tickets.set(invitation, ticket);
    c.pending.set(target, ticket);
    this.#record(tenant, user, "invite", true, `${target}:${role}`);
    return invitation;
  }
  cancel(owner: Session, invitation: Invitation) {
    const { tenant, user } = this.authorize(owner, "owner");
    const ticket = this.#tickets.get(invitation);
    const c = this.#companies.get(tenant)!;
    if (
      !ticket ||
      ticket.tenant !== tenant ||
      c.pending.get(ticket.user) !== ticket
    )
      this.#deny(tenant, user, "cancel");
    c.pending.delete(ticket.user);
    this.#record(tenant, user, "cancel", true, ticket.user);
  }
  accept(invitation: Invitation, user: string): Session {
    const ticket = this.#tickets.get(invitation);
    if (!ticket) this.#deny();
    const { tenant, role } = ticket;
    const c = this.#companies.get(tenant)!;
    if (
      user !== ticket.user ||
      ticket.until <= this.#now() ||
      c.pending.get(user) !== ticket
    )
      this.#deny(tenant, valid(user) ? user : "", "accept");
    c.pending.delete(user);
    this.#record(tenant, user, "accept", true, role);
    return this.#open(this.#add(tenant, user, role));
  }
  remove(owner: Session, target: string) {
    const { tenant, user } = this.authorize(owner, "owner");
    const c = this.#companies.get(tenant)!;
    const member = c.members.get(target);
    if (!member || !employee(member.role)) this.#deny(tenant, user, "remove");
    c.members.delete(target);
    this.#record(tenant, user, "remove", true, target);
  }
  audit(owner: Session): readonly Audit[] {
    const { tenant } = this.authorize(owner, "owner");
    return Object.freeze([...this.#companies.get(tenant)!.history]);
  }

  // The trusted harness can provision staff only when creating a fresh tenant.
  // Never expose enrollment, signing or revocation controls to the client.
  static registrationFixture(
    tenant: string,
    directory: CompanyDirectory,
    founder = "owner",
  ) {
    const owner = directory.register(tenant, founder);
    // The local registrar supplies an independent synthetic record before
    // any owner submission. No reference can be installed via a session.
    const reference: Profile = Object.freeze({
      representative: founder,
      mandate: `TEST-MANDATE-${randomBytes(12).toString("hex")}`,
      billingName: `TEST-COMPANY-${tenant}`,
      billingAddress: `TEST-ADDRESS-${tenant}`,
      billingId: `TEST-BILLING-${randomBytes(12).toString("hex")}`,
    });
    const company = directory.#companies.get(tenant) ?? directory.#deny();
    company.reference = reference;
    const members = company.members;
    function enroll(user: string, role: Staff) {
      if (!staffRole(role)) return directory.#deny(tenant, "", "staff");
      const { password, sign, verifier } = staffFactors(directory.#now);
      const actor = directory.#add(tenant, user, role);
      const current = () => members.get(user) === actor;
      const auth = Object.freeze({
        begin(value: string) {
          const challenge = current() && verifier.begin(value);
          if (!challenge)
            return directory.#deny(tenant, user, "staffChallenge");
          directory.#record(tenant, user, "staffChallenge", true, role);
          return challenge;
        },
        finish(signature: string) {
          if (!current() || !verifier.finish(signature))
            return directory.#deny(tenant, user, "staffVerify");
          directory.#record(tenant, user, "staffVerify", true, role);
          return directory.#open(actor);
        },
      });
      return Object.freeze({
        auth,
        password,
        sign,
        login: () => auth.finish(sign(auth.begin(password()))),
        revoke() {
          if (!current()) return directory.#deny(tenant, user, "revokeStaff");
          members.delete(user);
          directory.#record(tenant, user, "revokeStaff", true, role);
        },
      });
    }
    const mailbox = Object.freeze({
      take() {
        const c = directory.#companies.get(tenant) ?? directory.#deny();
        if (!c.letter) throw Error("Empty test mailbox");
        const message = c.letter;
        delete c.letter;
        return message;
      },
    });
    return { owner, enroll, mailbox, reference };
  }
  static fixture(tenant = "alpha", directory = new CompanyDirectory()) {
    const { owner, enroll, mailbox, reference } =
      CompanyDirectory.registrationFixture(tenant, directory);
    const staff = Object.freeze({
      operator: enroll("operator", "operator"),
      moderator: enroll("moderator", "moderator"),
      refund: enroll("refund", "refund"),
    });
    const operator = staff.operator.login();
    directory.confirmAddress(owner, mailbox.take().code);
    const submitted = directory.submitProfile(owner, reference);
    for (const check of checks)
      directory.approve(operator, check, true, submitted);
    directory.acceptTerms(owner, "local-v1");
    const join = (role: Employee) =>
      directory.accept(directory.invite(owner, role, role), role);
    const sessions = {
      owner,
      operator,
      campaign: join("campaign"),
      finance: join("finance"),
      reader: join("reader"),
      moderator: staff.moderator.login(),
      refund: staff.refund.login(),
    };

    const members =
      directory.#companies.get(tenant)?.members ?? directory.#deny();
    const bound = new Map(
      [...members.values()].map((member) => [member.role, member]),
    );
    function original(role: Role, action: "signIn" | "revokeStaff") {
      const actor = bound.get(role);
      if (!actor || members.get(actor.user) !== actor)
        return directory.#deny(tenant, actor?.user ?? "", action);
      return actor;
    }
    return {
      tenant,
      directory,
      ...sessions,
      staff,
      enroll,
      signIn(role: Role): Session {
        const actor = original(role, "signIn");
        if (staffRole(actor.role))
          directory.#deny(tenant, actor.user, "signIn");
        directory.#record(tenant, actor.user, "signIn", true, actor.role);
        return directory.#open(actor);
      },
      revokeStaff(role: Staff) {
        const actor = original(role, "revokeStaff");
        if (!staffRole(actor.role))
          directory.#deny(tenant, actor.user, "revokeStaff");
        staff[role].revoke();
      },
    };
  }
}
export const companyFixture = CompanyDirectory.fixture;
