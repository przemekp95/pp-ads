// The shared runner uses the gated RAM Oracle and dynamic loopback ports.
import { runOracle } from "./csai-oracle.mjs";

await runOracle("ssai", Number(process.argv[2] ?? 100));
