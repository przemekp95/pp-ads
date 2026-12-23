import test from "node:test";
import assert from "node:assert/strict";
import { member } from "./sp.mjs";
test("signed recipient and company membership must match", () => {
  const recipient = "http://127.0.0.1:1234/acs";
  const profile = {
    nameID: "alice",
    tenant: "a",
    grant: "author",
    getAssertion: () => ({
      Assertion: {
        Subject: [
          {
            SubjectConfirmation: [
              { SubjectConfirmationData: [{ $: { Recipient: recipient } }] },
            ],
          },
        ],
      },
    }),
  };
  assert.equal(member(profile, recipient, "a"), "author");
  assert.throws(() => member(profile, recipient, "b"));
  assert.throws(() => member(profile, "http://127.0.0.1:5555/acs", "a"));
  assert.throws(() =>
    member({ ...profile, grant: "reviewer" }, recipient, "a"),
  );
});
