import { SAML } from "@node-saml/node-saml";
export function member(profile, recipient, tenant) {
  const subjects = profile.getAssertion().Assertion.Subject;
  const confirmations = subjects[0].SubjectConfirmation;
  const data = confirmations[0].SubjectConfirmationData;
  const allowed =
    (tenant === "a" &&
      profile.nameID === "alice" &&
      profile.grant === "author") ||
    (tenant === "b" &&
      profile.nameID === "bob" &&
      profile.grant === "reviewer");
  if (
    subjects.length !== 1 ||
    confirmations.length !== 1 ||
    data.length !== 1 ||
    data[0].$.Recipient !== recipient ||
    tenant !== profile.tenant ||
    !allowed
  )
    throw Error("membership denied");
  return profile.grant;
}
export function provider({
  realm,
  expectedIssuer = realm,
  callbackUrl,
  idpCert,
  audience = "pp-proof",
  maxAssertionAgeMs = 60000,
}) {
  return new SAML({
    issuer: "pp-proof",
    entryPoint: realm + "/protocol/saml",
    idpIssuer: expectedIssuer,
    callbackUrl,
    idpCert,
    audience,
    identifierFormat: null,
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: true,
    validateInResponseTo: "always",
    rejectReplayedAssertions: true,
    requestIdExpirationPeriodMs: 60000,
    maxAssertionAgeMs,
    acceptedClockSkewMs: 0,
  });
}
