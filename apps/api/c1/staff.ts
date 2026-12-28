import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
  type KeyObject,
} from "node:crypto";

const digest = (password: string) =>
  createHash("sha256").update(password).digest();

// Local, randomly generated 256-bit secrets only. No human passwords.
function verifier(hash: Buffer, key: KeyObject, now: () => number) {
  let pending: { message: string; created: number } | undefined;
  return {
    begin(value: string) {
      pending = undefined;
      if (
        typeof value !== "string" ||
        !/^[0-9a-f]{64}$/.test(value) ||
        !timingSafeEqual(hash, digest(value))
      )
        return;
      const message = `pp-c1-staff-v1.${randomBytes(32).toString("hex")}`;
      pending = { message, created: now() };
      return message;
    },
    finish(signature: string) {
      const challenge = pending;
      pending = undefined;
      if (
        !challenge ||
        typeof signature !== "string" ||
        !/^[0-9a-f]{128}$/.test(signature)
      )
        return false;
      const age = now() - challenge.created;
      return (
        age >= 0 &&
        age < 60000 &&
        verify(
          null,
          Buffer.from(challenge.message),
          key,
          Buffer.from(signature, "hex"),
        )
      );
    },
  };
}

// The test driver plays the user and a separate software signing device.
// Only the verifier is retained by the sign-in interface.
export function staffFactors(now: () => number) {
  const password = randomBytes(32).toString("hex");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    password: () => password,
    sign: (message: string) =>
      sign(null, Buffer.from(message), privateKey).toString("hex"),
    verifier: verifier(digest(password), publicKey, now),
  };
}
