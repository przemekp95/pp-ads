// In-memory C1 pilot. register, staff, confirmAddress and accept are trusted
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
type Company = {
  address: boolean;
  approved: Set<Approval>;
  required: string;
  accepted?: string;
  members: Map<string, Principal>;
  pending: Map<string, Ticket>;
  history: Audit[];
};

export class CompanyDirectory {
  readonly #companies = new Map<string, Company>();
  readonly #sessions = new WeakMap<Session, Principal>();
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
  #deny(tenant = "", user = "", action = "invalid"): never {
    this.#record(tenant, user, action, false);
    throw new Error("Access denied");
  }
  #grant(tenant: string, user: string, role: Role) {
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
    const session = Object.freeze({}) as Session;
    company.members.set(user, principal);
    this.#sessions.set(session, principal);
    this.#record(tenant, user, "grant", true, role);
    return session;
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
    return this.#grant(tenant, ownerUser, "owner");
  }
  staff(tenant: string, user: string, role: Staff, mfa: boolean): Session {
    if (mfa !== true || !["operator", "moderator", "refund"].includes(role))
      this.#deny(tenant, valid(user) ? user : "", "staff");
    return this.#grant(tenant, user, role);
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
    const actor = this.#sessions.get(session);
    if (!actor) this.#deny();
    const { tenant, user, role } = actor;
    if (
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
  confirmAddress(owner: Session) {
    const { tenant, user } = this.authorize(owner, "owner");
    this.#companies.get(tenant)!.address = true;
    this.#record(tenant, user, "confirmAddress", true);
  }
  approve(operator: Session, check: Approval, approved: boolean) {
    const { tenant, user } = this.authorize(operator, "operator");
    if (!checks.includes(check) || typeof approved !== "boolean")
      this.#deny(tenant, user, "approve");
    const { approved: state } = this.#companies.get(tenant)!;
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
    return this.#grant(tenant, user, role);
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
}

export function companyFixture(
  tenant = "alpha",
  directory = new CompanyDirectory(),
) {
  const owner = directory.register(tenant, "owner");
  const operator = directory.staff(tenant, "operator", "operator", true);
  directory.confirmAddress(owner);
  for (const check of checks) directory.approve(operator, check, true);
  directory.acceptTerms(owner, "local-v1");
  const join = (role: Employee) =>
    directory.accept(directory.invite(owner, role, role), role);
  return {
    tenant,
    directory,
    owner,
    operator,
    campaign: join("campaign"),
    finance: join("finance"),
    reader: join("reader"),
    moderator: directory.staff(tenant, "moderator", "moderator", true),
    refund: directory.staff(tenant, "refund", "refund", true),
  };
}
