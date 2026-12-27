import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import assert from "node:assert/strict";
import { AbrPanel } from "../apps/admin/AbrPanel.js";
test("ABR action requires a token, no active upload, and an accepted receipt", () => {
  const render = (token: string, busy: boolean, id?: string) =>
    renderToStaticMarkup(
      createElement(AbrPanel, { token, busy, id, onBusy: () => {} }),
    );
  assert.equal(render("admin", false), "");
  assert.match(render("admin", false, "id"), /Uruchom FFmpeg/);
  assert.match(render("", false, "id"), /disabled/);
  assert.match(render("admin", true, "id"), /disabled/);
});
