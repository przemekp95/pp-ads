import test from "node:test";
import assert from "node:assert/strict";
import { destination } from "../apps/admin/routes.js";
test("split UI routes by owner and combined stays on its origin", () => {
  for (const route of [
    "#ads",
    "#campaigns",
    "#stream",
    "#media",
    "#vod",
    "#avod",
    "#rolls",
    "#hls",
    "#lab",
    "#lab-hls",
  ]) {
    const ads = ["#ads", "#campaigns"].includes(route);
    assert.equal(destination("demo", route), route);
    assert.equal(
      destination("stream", route),
      ads ? "http://127.0.0.1:4321/" + route : route,
    );
    assert.equal(
      destination("ads", route),
      ads ? route : "http://127.0.0.1:4322/" + route,
    );
  }
  assert.equal(destination("stream", ""), "#stream");
  assert.equal(destination("ads", "#federation=private"), "#ads");
  assert.equal(destination("stream", "#ads?token=private"), "#stream");
});
test("CSAI needs Stream's HLS endpoints even from demo", () => {
  for (const profile of ["demo", "ads"] as const)
    assert.equal(destination(profile, "#csai"), "http://127.0.0.1:4322/#csai");
  assert.equal(destination("stream", "#csai"), "#csai");
});
