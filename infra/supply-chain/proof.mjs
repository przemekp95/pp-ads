import { CompactSign, compactVerify } from "jose";
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

export const images = [
  {
    repo: "pp-ads",
    tag: "k92-71dc43b",
    digest:
      "sha256:7ddb9b91da8246cc8218363c74e3fe698b3e255310f12304b4b6e27efe1502f5",
  },
  {
    repo: "pp-hub",
    tag: "k92-71dc43b",
    digest:
      "sha256:cd6e616ca25d77f55d30c47972126d552a3206b854bb9cfa2dfdd129b9d9e798",
  },
];
const platform = "linux/amd64";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const check = (condition, reason = "Invalid evidence") => {
  if (!condition) throw Error(reason);
};
export const pin = (key) => sha(key.export({ format: "der", type: "spki" }));
const header = { alg: "EdDSA", typ: "pp-local-image+jws" };
function statement({ repo, tag, digest }, sbom) {
  return Buffer.from(
    JSON.stringify({
      purpose: "pp-image-local-test-v1",
      repo,
      tag,
      digest,
      platform,
      cycloneDxSha256: sha(sbom),
    }),
  );
}
export function issue(image, sbom, privateKey) {
  return new CompactSign(statement(image, sbom))
    .setProtectedHeader(header)
    .sign(privateKey);
}
export async function verify(image, sbom, jws, key, trusted) {
  check(
    key.type === "public" &&
      key.asymmetricKeyType === "ed25519" &&
      pin(key) === trusted,
  );
  const { payload, protectedHeader } = await compactVerify(jws, key, {
    algorithms: ["EdDSA"],
  });
  check(
    isDeepStrictEqual(protectedHeader, header) &&
      statement(image, sbom).equals(payload),
  );
}

// Keep only package coordinates. Discard paths, environment, links, license text,
// dependency graphs and non-package wrappers, never emit raw scanner diagnostics.
export function inventory(image, raw) {
  const root = raw.metadata?.component;
  const tool = raw.metadata?.tools?.components?.[0];
  check(
    raw.bomFormat === "CycloneDX" &&
      raw.specVersion === "1.7" &&
      root?.type === "container" &&
      root.name === image.digest,
    "Unexpected scan target",
  );
  check(
    tool?.name?.toLowerCase() === "trivy" &&
      /^\d+\.\d+\.\d+$/.test(tool.version),
    "Unexpected scanner",
  );
  for (const [name, value] of [
    ["ImageID", image.digest],
    ["RepoDigest", image.repo + "@" + image.digest],
  ]) {
    const found = root.properties.filter(
      (p) => p.name === "aquasecurity:trivy:" + name,
    );
    check(
      found.length === 1 && found[0].value === value,
      "Image identity mismatch",
    );
  }
  const packages = new Map();
  for (const { type, name, version, purl } of raw.components) {
    if (!purl) {
      check(type !== "library", "Missing package URL");
      continue;
    }
    const id = purl.split(/[?#]/)[0];
    check(
      /^pkg:(?:deb|npm|maven|cargo)\/[a-zA-Z0-9._~+%/@:-]+$/.test(id) &&
        !id.includes("://"),
      "Unexpected package URL",
    );
    check(
      typeof name === "string" &&
        typeof version === "string" &&
        [name, version].every(
          (v) => /^[A-Za-z0-9._~+%/@:-]{1,256}$/.test(v) && !v.includes("://"),
        ),
      "Unexpected package coordinate",
    );
    const item = { type: "library", name, version, purl: id };
    if (packages.has(id))
      check(isDeepStrictEqual(packages.get(id), item), "Ambiguous package");
    packages.set(id, item);
  }
  const app =
    image.repo === "pp-ads"
      ? "pkg:npm/oracledb@"
      : "pkg:maven/pl.pp/media-hub@";
  const keys = [...packages.keys()].sort();
  for (const prefix of ["pkg:deb/", app])
    check(
      keys.some((id) => id.startsWith(prefix)),
      "Incomplete SBOM",
    );
  return Buffer.from(
    JSON.stringify(
      {
        bomFormat: "CycloneDX",
        specVersion: "1.7",
        version: 1,
        metadata: {
          tools: {
            components: [
              { type: "application", name: "trivy", version: tool.version },
            ],
          },
          component: {
            type: "container",
            name: image.repo,
            version: image.digest,
          },
        },
        components: keys.map((id) => packages.get(id)),
      },
      null,
      2,
    ) + "\n",
  );
}
function run(cmd, args) {
  try {
    return execFileSync(cmd, args, {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      timeout: 180000,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: "/dev/shm",
        DOCKER_HOST: "unix:///var/run/docker.sock",
      },
    });
  } catch {
    throw Error(cmd + " unavailable");
  }
}
function inspect(image) {
  const format = "{{.Descriptor.digest}} {{.Id}} {{.Os}}/{{.Architecture}}";
  check(
    run("docker", [
      "image",
      "inspect",
      "--format",
      format,
      image.repo + ":" + image.tag,
    ]).trim() ===
      image.digest + " " + image.digest + " " + platform,
    "Local image mismatch",
  );
}
function scan(image) {
  const raw = run("trivy", [
    "image",
    "--quiet",
    "--image-src",
    "docker",
    "--format",
    "cyclonedx",
    "--offline-scan",
    "--skip-db-update",
    "--skip-java-db-update",
    "--skip-check-update",
    "--skip-vex-repo-update",
    "--skip-version-check",
    "--disable-telemetry",
    "--cache-backend",
    "memory",
    "--parallel",
    "1",
    image.digest,
  ]);
  return inventory(image, JSON.parse(raw));
}
function save(dir, file, bytes) {
  writeFileSync(join(dir, file), bytes, { flag: "wx", mode: 0o600 });
}
async function create() {
  mkdirSync(".local", { recursive: true });
  const dir = mkdtempSync(".local/supply-");
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  save(dir, "public.der", publicKey.export({ type: "spki", format: "der" }));
  for (const image of images) {
    inspect(image);
    const sbom = scan(image);
    save(dir, image.repo + ".cdx.json", sbom);
    save(dir, image.repo + ".jws", await issue(image, sbom, privateKey));
  }
  return [dir, pin(publicKey)];
}
async function validate(dir, trusted, rescan) {
  const key = createPublicKey({
    key: readFileSync(join(dir, "public.der")),
    type: "spki",
    format: "der",
  });
  const rows = [];
  for (const image of images) {
    inspect(image);
    const sbom = readFileSync(join(dir, image.repo + ".cdx.json"));
    await verify(
      image,
      sbom,
      readFileSync(join(dir, image.repo + ".jws"), "utf8"),
      key,
      trusted,
    );
    if (rescan) check(scan(image).equals(sbom));
    const packages = JSON.parse(sbom).components;
    rows.push({ repo: image.repo, count: packages.length, sha256: sha(sbom) });
  }
  return rows;
}
if (import.meta.main) {
  try {
    const [action, ...args] = process.argv.slice(2);
    check(
      (action === "create" && !args.length) ||
        (action === "verify" && args.length === 2),
      "Use create or verify DIR PIN",
    );
    const [dir, trusted] = action === "create" ? await create() : args;
    const rows = await validate(dir, trusted, action === "verify");
    console.log(
      "PASS",
      ...(action === "create" ? [dir, trusted] : []),
      JSON.stringify(rows),
    );
  } catch (err) {
    const allowed =
      /^(?:Invalid evidence|Unexpected (?:scan target|scanner|package URL|package coordinate)|Image identity mismatch|Missing package URL|Ambiguous package|Incomplete SBOM|Local image mismatch|(?:docker|trivy) unavailable|Use create or verify DIR PIN)$/;
    console.error(
      allowed.test(err.message) ? err.message : "Invalid local proof",
    );
    process.exitCode = 1;
  }
}
