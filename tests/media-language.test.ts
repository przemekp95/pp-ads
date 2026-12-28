import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AbrPanel } from "../apps/admin/AbrPanel.js";
import { Vod } from "../apps/admin/stream/Vod.js";
import { VodEditor } from "../apps/admin/stream/VodEditor.js";

test("VOD catalog, publishing and ABR panels use the current language at render time", () => {
  const render = () =>
    [
      createElement(Vod, { key: "vod" }),
      createElement(VodEditor, { key: "editor", token: "" }),
      createElement(AbrPanel, {
        key: "abr",
        token: "",
        id: "sample",
        busy: false,
        onBusy: () => {},
      }),
    ]
      .map((el) => renderToStaticMarkup(el))
      .join("");
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  const documentElement = { lang: "pl" };
  try {
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { documentElement },
    });
    const polish = render();
    assert.match(polish, /Katalog VOD/);
    assert.match(polish, /Zatwierdź wersję 1/);
    assert.match(polish, /Uruchom FFmpeg/);
    documentElement.lang = "en";
    const english = render();
    assert.match(english, /VOD catalog/);
    assert.match(english, /Approve version 1/);
    assert.match(english, /Run FFmpeg/);
    assert.match(english, /Rights end \(UTC, exclusive\)/);
    assert.doesNotMatch(english, /[ąćęłńóśźż]/iu);
    documentElement.lang = "pl";
    assert.equal(render(), polish);
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
