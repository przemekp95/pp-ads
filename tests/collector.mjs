import assert from "node:assert/strict";
import {
  openSync,
  closeSync,
  readSync,
  writeFileSync,
  fstatSync,
  constants,
} from "node:fs";

const dir = process.argv[2];
assert.match(dir, /^\.local\/ness\.[a-zA-Z0-9]+$/);
const output = openSync(dir + "/spans.jsonl", "wx", 0o600);
const fields = [
  "kind",
  "service",
  "trace",
  "span",
  "parent",
  "status",
  "attempt",
  "timeout",
];
function id(value, size) {
  return (
    typeof value === "string" &&
    value.length === size &&
    /^[0-9a-f]+$/.test(value) &&
    !/^0+$/.test(value)
  );
}
function accept(row, service) {
  if (
    row?.service !== service ||
    !id(row.trace, 32) ||
    !id(row.span, 16) ||
    !id(row.parent, 16) ||
    Object.keys(row).some((k) => !fields.includes(k))
  )
    return false;
  const { status, attempt, kind } = row;
  if (service === "hub" && kind === "client") {
    if (typeof row.timeout !== "boolean" || (row.timeout && status !== 504))
      return false;
  } else if (row.timeout !== undefined) return false;
  const http = Number.isInteger(status) && status >= 100 && status <= 599;
  if (kind === "server") return http && attempt === undefined;
  if (kind === "consumer" && service === "stream")
    return (
      Number.isSafeInteger(attempt) &&
      attempt >= 1 &&
      attempt <= 10 &&
      (http || ["timeout", "schema", "error"].includes(status))
    );
  if (kind !== "client") return false;
  if (service === "hub")
    return [1, 2].includes(attempt) && [201, 502, 504].includes(status);
  return status === undefined && attempt === undefined;
}
function collect(line, service) {
  if (!line.startsWith("{")) return;
  let row;
  try {
    row = JSON.parse(line);
  } catch {
    return;
  }
  if (accept(row, service)) writeFileSync(output, JSON.stringify(row) + "\n");
}

// Read each byte once, even when logs arrive before the first poll.
const buffer = Buffer.alloc(64 * 1024);
function tail(service) {
  let fd,
    offset = 0,
    pending = "",
    discard = false;
  return () => {
    if (fd === undefined) {
      try {
        fd = openSync(
          dir + "/" + service + ".log",
          constants.O_RDONLY | constants.O_NOFOLLOW,
        );
      } catch (error) {
        if (error.code === "ENOENT") return;
        throw error;
      }
    }
    const info = fstatSync(fd);
    assert.ok(
      info.isFile() && info.size >= offset,
      "expected an append-only proof log",
    );
    while (offset < info.size) {
      const n = readSync(
        fd,
        buffer,
        0,
        Math.min(buffer.length, info.size - offset),
        offset,
      );
      assert.ok(n > 0);
      offset += n;
      const parts = buffer.toString("latin1", 0, n).split("\n");
      for (const [index, part] of parts.entries()) {
        if (pending.length + part.length > 1024) discard = true;
        if (!discard) pending += part;
        if (index === parts.length - 1) break;
        if (!discard) collect(pending, service);
        pending = "";
        discard = false;
      }
    }
  };
}
const readers = ["ads", "stream", "hub"].map(tail);
function drain() {
  for (const read of readers) read();
}
const timer = setInterval(drain, 50);
const marker = (name) =>
  writeFileSync(dir + "/collector." + name, String(process.pid), {
    flag: "wx",
    mode: 0o600,
  });
process.once("SIGTERM", () => {
  clearInterval(timer);
  drain();
  closeSync(output);
  marker("stopped");
});
drain();
marker("ready");
