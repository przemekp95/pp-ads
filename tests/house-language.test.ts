import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CampaignAudit, money } from "../apps/admin/CampaignAudit.js";
import { EventPanel } from "../apps/admin/EventPanel.js";
test("campaign reports and event controls follow the current language, keeping PLN precision", () => {
  const request = async () => {
    throw Error();
  };
  const render = () =>
    renderToStaticMarkup(
      createElement(CampaignAudit, {
        id: "id",
        budget: 1234567,
        daily: request,
        load: request,
      }),
    ) + renderToStaticMarkup(createElement(EventPanel, { request }));
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  try {
    const documentElement = { lang: "en" };
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { documentElement },
    });
    assert.match(render(), /aria-label="Settlement report"/);
    assert.match(render(), /Event processing/);
    assert.match(money(1234567), /PLN\s*1\.234567/);
    documentElement.lang = "pl";
    assert.match(render(), /aria-label="Raport rozliczeń"/);
    assert.match(render(), /Przetwarzanie zdarzeń/);
    assert.match(money(1234567), /1,234567\s*zł/);
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
