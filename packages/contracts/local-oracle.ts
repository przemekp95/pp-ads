export function localOracle(value: string | undefined) {
  const address = value ?? "127.0.0.1:15317/FREEPDB1";
  if (
    !["127.0.0.1:15317/FREEPDB1", "127.0.0.1:1521/FREEPDB1"].includes(address)
  )
    throw Error("Non-local Oracle configuration");
  return address;
}
