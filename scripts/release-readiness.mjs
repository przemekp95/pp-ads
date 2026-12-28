import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

// A local completeness check, never a deployment permit. Do not copy
// evidence, signatory names or arbitrary input into the output.
export const required = Object.freeze([
  "D",
  "F",
  "A1",
  "M",
  "I",
  "S1",
  "A2",
  "S2",
  "B1",
  "B2",
  "R",
  "C1",
  "C2",
  "C3",
  "P",
  "C4",
  "U1",
  "U2",
  "U3",
  "U4",
  "U5",
  "U6",
  "U7",
  "versions",
  "rights",
  "privacy",
  "providers",
  "realAdapter",
  "devices",
  "load",
  "slo",
  "incidentLog",
  "recovery",
  "rtoRpo",
  "reconciliation",
  "rollback",
  "onCall",
  "procedures",
  "costs",
  "product",
  "engineering",
  "broadcast",
  "security",
  "finance",
  "ppOwner",
]);
const text = (value) => typeof value === "string" && value.trim().length > 0;
export function check(issues, evidence, revision) {
  const completed = new Map();
  for (const { number, state, stateReason } of issues) {
    if (!Number.isSafeInteger(number) || number <= 0 || completed.has(number))
      throw Error("Invalid issue snapshot");
    completed.set(number, state === "CLOSED" && stateReason === "COMPLETED");
  }
  const pilot = [67, 60, 80, 142].filter((n) => !completed.get(n));
  const downstream = [68, 69, 70, 71, 72].filter((n) => !completed.get(n));
  const missing = required.filter((key) => {
    const record = evidence?.records?.[key];
    return record?.passed !== true || !text(record.owner) || !text(record.ref);
  });
  if (!/^[a-f0-9]{40}$/.test(revision) || evidence?.revision !== revision)
    missing.push("revision");
  if (!text(evidence?.pilotPath) || evidence.pilotPath !== evidence.currentPath)
    missing.push("repeatPilot");
  if (!Number.isSafeInteger(evidence?.days) || evidence.days < 30)
    missing.push("days");
  for (const key of ["openHigh", "openCritical", "deltaGrosz"])
    if (evidence?.[key] !== 0) missing.push(key);
  return {
    status:
      pilot.length || downstream.length || missing.length
        ? "NO-GO"
        : "REVIEW_ONLY",
    pilot,
    downstream,
    missing,
  };
}
if (import.meta.main) {
  const read = (p) => JSON.parse(readFileSync(p, "utf8"));
  const [snapshot, protocol] = process.argv.slice(2);
  const revision = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const report = check(
    read(snapshot),
    protocol ? read(protocol) : {},
    revision,
  );
  console.log(JSON.stringify({ revision, ...report }, null, 2));
  if (report.status === "NO-GO") process.exitCode = 2;
}
