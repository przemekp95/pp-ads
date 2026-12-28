import { readFileSync } from "node:fs";

const scopes = ["eu-central-1", "eu-west-1", "shared"];
const items = [
  "fargate",
  "rds",
  "mediaLive",
  "mediaPackage",
  "cloudFront",
  "requests",
  "interRegion",
  "ssai",
  "support",
  "other",
];
const modes = ["normal", "failover"];
function exact(value, keys, path) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(value, k))
  )
    throw Error(`${path} requires ${keys.join(", ")}`);
}
function cents(value, path) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw Error(`${path} requires non-negative integer USD cents`);
  return BigInt(value);
}
function format(mills) {
  return `${String(mills / 1000n)}.${String(mills % 1000n).padStart(3, "0")}`;
}
export function sensitivity(input) {
  exact(input, ["currency", "source", ...modes], "input");
  if (
    input.currency !== "USD" ||
    typeof input.source !== "string" ||
    !input.source.trim()
  )
    throw Error("USD and source required");
  return modes.flatMap((mode) => {
    const profile = input[mode];
    exact(profile, scopes, mode);
    const costs = scopes.map((scope) => {
      const path = `${mode}.${scope}`;
      exact(profile[scope], items, path);
      let fixed = 0n,
        traffic = 0n;
      for (const item of items) {
        const line = profile[scope][item];
        const key = `${path}.${item}`;
        exact(line, ["fixed", "traffic"], key);
        fixed += cents(line.fixed, `${key}.fixed`);
        traffic += cents(line.traffic, `${key}.traffic`);
      }
      return { scope, fixed, traffic };
    });
    return [5, 10, 30].map((tenths) => {
      const byScopeUsd = {};
      let total = 0n;
      for (const { scope, fixed, traffic } of costs) {
        const mills = fixed * 10n + traffic * BigInt(tenths);
        total += mills;
        byScopeUsd[scope] = format(mills);
      }
      return { mode, scale: tenths / 10, byScopeUsd, totalUsd: format(total) };
    });
  });
}

export function worksheet() {
  const sheet = { currency: "USD", source: "" };
  for (const mode of modes) {
    sheet[mode] = {};
    for (const scope of scopes)
      sheet[mode][scope] = Object.fromEntries(
        items.map((item) => [item, { fixed: null, traffic: null }]),
      );
  }
  return sheet;
}
if (import.meta.main && process.argv[2] === "--template") {
  console.log(JSON.stringify(worksheet(), null, 2));
} else if (import.meta.main) {
  const input = JSON.parse(readFileSync(0, "utf8"));
  console.log(
    JSON.stringify({ source: input.source, rows: sensitivity(input) }, null, 2),
  );
}
