type Binding = Readonly<{
  protocol: "cas" | "saml";
  tenant: string;
  subject: string;
  issuer: string;
  audience: string;
  recipient: string;
  requestId: string;
  role: "author" | "reviewer";
}>;

function present(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() === value &&
    value.length > 0 &&
    value.length <= 2048
  );
}

// Server-side only. Input must already have passed the protocol verifier.
// Binding is trusted server state, including active membership and login request.
export async function acceptFederation(
  verified: unknown,
  binding: Binding,
  now: number,
  consumeOnce: (key: string, expires: number) => Promise<boolean>,
) {
  if (!verified || typeof verified !== "object") return null;
  const claims = verified as Record<string, unknown>;
  for (const field of [
    "protocol",
    "tenant",
    "issuer",
    "audience",
    "recipient",
    "subject",
    "requestId",
  ] as const) {
    if (!present(binding[field]) || claims[field] !== binding[field])
      return null;
  }
  const { protocol, issuer, subject, tenant, role } = binding;
  const { id, roles, notBefore, expires } = claims;
  if (
    (protocol !== "cas" && protocol !== "saml") ||
    (role !== "author" && role !== "reviewer") ||
    !Array.isArray(roles) ||
    roles.length !== 1 ||
    roles[0] !== role ||
    !present(id) ||
    typeof notBefore !== "number" ||
    typeof expires !== "number" ||
    ![now, notBefore, expires].every(Number.isSafeInteger) ||
    now < notBefore ||
    now >= expires
  )
    return null;
  try {
    if (
      (await consumeOnce(JSON.stringify([protocol, issuer, id]), expires)) !==
      true
    )
      return null;
  } catch {
    return null;
  }
  return { tenant, issuer, subject, role };
}
