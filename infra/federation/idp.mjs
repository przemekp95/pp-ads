import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
function run(...args) {
  return execFileSync("docker", args, {
    encoding: "utf8",
    timeout: 20000,
  }).trim();
}
export async function idp(t, callbackUrl) {
  const endpoint =
    process.env.DOCKER_HOST ||
    run("context", "inspect", "--format", "{{.Endpoints.docker.Host}}");
  if (!endpoint.startsWith("unix://")) throw Error("local Docker required");
  const password = randomUUID();
  const dir = mkdtempSync(join(tmpdir(), "pp-saml-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const realm = {
    realm: "proof",
    enabled: true,
    sslRequired: "none",
    users: ["alice", "bob"].map((username, i) => ({
      username,
      firstName: username,
      lastName: "Proof",
      email: username + "@example.invalid",
      enabled: true,
      emailVerified: true,
      attributes: {
        tenant: [i ? "b" : "a"],
        grant: [i ? "reviewer" : "author"],
      },
      credentials: [{ type: "password", value: password, temporary: false }],
    })),
    clients: [
      {
        clientId: "pp-proof",
        protocol: "saml",
        enabled: true,
        redirectUris: [callbackUrl],
        attributes: {
          "saml.client.signature": "false",
          "saml.server.signature": "true",
          "saml.assertion.signature": "true",
          "saml.signature.algorithm": "RSA_SHA256",
          saml_name_id_format: "username",
          saml_force_name_id_format: "true",
          "saml.force.post.binding": "true",
        },
        protocolMappers: ["tenant", "grant"].map((name) => ({
          name,
          protocol: "saml",
          protocolMapper: "saml-user-attribute-mapper",
          config: {
            "user.attribute": name,
            "attribute.name": name,
            "attribute.nameformat": "Basic",
          },
        })),
      },
    ],
  };
  writeFileSync(join(dir, "proof-realm.json"), JSON.stringify(realm), {
    mode: 0o600,
  });
  const id = run(
    "create",
    "--pull=never",
    "-p",
    "127.0.0.1::8080",
    "quay.io/keycloak/keycloak:26.7.0",
    "start-dev",
    "--import-realm",
  );
  if (!/^[a-f0-9]{64}$/.test(id)) throw Error("container ID");
  t.after(() => run("rm", "-f", "-v", id));
  const input = execFileSync("tar", [
    "-C",
    dir,
    "--transform=s,^,data/import/,",
    "--owner=1000",
    "--mode=600",
    "-cf",
    "-",
    "proof-realm.json",
  ]);
  execFileSync("docker", ["cp", "-a", "-", id + ":/opt/keycloak/"], { input });
  run("start", id);
  const addr = run("port", id, "8080/tcp");
  if (!/^127\.0\.0\.1:\d+$/.test(addr)) throw Error("loopback only");
  const issuer = "http://" + addr + "/realms/proof";
  for (let i = 0; i < 60; i++) {
    const response = await fetch(issuer + "/protocol/saml/descriptor", {
      signal: AbortSignal.timeout(1500),
      redirect: "error",
    }).catch(() => null);
    if (response?.ok) {
      const xml = await response.text();
      const idpCert = xml.match(/<(?:\w+:)?X509Certificate>([^<]+)/)?.[1];
      if (!idpCert) throw Error("certificate missing");
      return { realm: issuer, idpCert, password };
    }
    await wait(500);
  }
  throw Error("Keycloak not ready");
}
