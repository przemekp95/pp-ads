import test from "node:test";
import assert from "node:assert/strict";
import { languageFor, localLink } from "../apps/admin/language.js";
test("explicit locale wins and only supported languages persist", () => {
  assert.equal(languageFor("?lang=en", "pl"), "en");
  assert.equal(languageFor("?lang=pl", "en"), "pl");
  assert.equal(languageFor("?other=1", "en"), "en");
  assert.equal(languageFor("?lang=invalid", null), "pl");
  assert.equal(localLink("#lab", "en"), "#lab");
  assert.equal(
    localLink("http://127.0.0.1:4321/#ads", "en"),
    "http://127.0.0.1:4321/?lang=en#ads",
  );
});
