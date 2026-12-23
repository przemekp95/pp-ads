import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { draft } from "../dist/tests/media-library-fixture.js";
import { receive } from "../dist/apps/api/media/exchange.js";

const data = draft();
const files = new Map(data.bundle.files.map((id) => [id, Buffer.from(id)]));
for (const file of [data.source, data.artwork, ...data.tracks])
  file.sha256 = createHash("sha256").update(file.id).digest("hex");

for (const provider of ["A", "B"]) {
  const input = { schema: provider + "/1", publisher: "pp", id: "film", data };
  const expected = receive(provider, "pp", JSON.stringify(input), files);
  for (const [name, value] of Object.entries({ input, expected }))
    compare(
      new URL(
        `../apps/hub/src/test/resources/${provider}-${name}.json`,
        import.meta.url,
      ),
      JSON.stringify(value, null, 2) + "\n",
    );
}
function compare(file, expected) {
  if (process.argv.includes("--update")) writeFileSync(file, expected);
  else if (readFileSync(file, "utf8") !== expected)
    throw Error("Hub contract drift: " + file.pathname);
}
