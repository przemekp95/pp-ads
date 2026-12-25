import { execFileSync } from "node:child_process";
export function localDocker(environment = process.env, exec = execFileSync) {
  const env = { ...environment };
  const context = env.DOCKER_CONTEXT;
  const host = env.DOCKER_HOST;
  delete env.DOCKER_CONTEXT;
  delete env.DOCKER_HOST;
  const options = { env, timeout: 25000, encoding: "utf8" };
  const endpoint =
    (!context && host) ||
    exec(
      "docker",
      [
        "context",
        "inspect",
        ...(context ? [context] : []),
        "--format",
        "{{.Endpoints.docker.Host}}",
      ],
      options,
    ).trim();
  if (!/^unix:\/\/\/[^\s]+$/.test(endpoint))
    throw Error("local Docker required");
  const run = (args, input) =>
    exec("docker", ["--host", endpoint, ...args], { ...options, input }).trim();
  run.seedOracle = (image, id) =>
    exec(
      "bash",
      [
        "-o",
        "pipefail",
        "-c",
        `
      docker --host "$1" run --rm --pull=never --network none --log-driver none --read-only --entrypoint tar "$2" -C /opt/oracle/oradata -cf - FREE |
      docker --host "$1" exec -i "$3" tar -C /opt/oracle/oradata -xf -
    `,
        "seed-oracle",
        endpoint,
        image,
        id,
      ],
      { ...options, timeout: 120000 },
    );
  return run;
}
