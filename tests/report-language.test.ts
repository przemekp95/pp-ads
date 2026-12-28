import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NumberTicker } from "../apps/admin/NumberTicker.js";
import { Report } from "../apps/admin/Report.js";
import { receipts, balance } from "../apps/admin/labLocale.js";
test("Lab accepts the playback completion review receipt and distinguishes pending spend", () => {
  assert.deepEqual(Reflect.get(receipts, "Zakończenie do weryfikacji"), [
    "Completion under review",
    "error",
  ]);
  const data = {
    kind: "pre-roll",
    count: 2,
    spentMicros: 40000,
    reconciled: false,
  };
  assert.equal(
    balance(data, "en"),
    "pre-roll · campaign total · 2 impressions · 0.04 PLN · pending reconciliation",
  );
  assert.equal(
    balance(data, "pl"),
    "pre-roll · suma kampanii · 2 emisje · 0,04 zł · do uzgodnienia",
  );
});
test("report reads the current language on render with Polish by default", () => {
  const render = () =>
    renderToStaticMarkup(createElement(Report, { budget: 100000000 }));
  assert.match(render(), /Pobieranie raportu/);
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  const documentElement = { lang: "en" };
  try {
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { documentElement },
    });
    assert.match(
      renderToStaticMarkup(createElement(NumberTicker, { value: 12345 })),
      /12,345/,
    );
    assert.match(render(), /Loading report/);
    documentElement.lang = "pl";
    assert.match(render(), /Pobieranie raportu/);
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
