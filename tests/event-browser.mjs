import { chromium } from "playwright";
import assert from "node:assert/strict";

export async function eventBrowser(origin) {
  const url = new URL("/#campaigns", origin);
  assert.equal(url.hostname, "127.0.0.1");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(url.href);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const reason = page.getByLabel("Uzasadnienie ponowienia");
    async function inspect(token) {
      assert.ok(token);
      await page
        .getByLabel("Token lokalny")
        .fill(token)
        .catch(() => {
          throw Error("Nie udało się podać tokenu");
        });
      await click("Połącz");
      await click("Przetwarzanie zdarzeń");
      const [result] = await Promise.all([
        page.waitForResponse((r) =>
          r.url().endsWith("/api/v1/events?offset=0&status=dead"),
        ),
        page.getByLabel("Stan zdarzenia").selectOption("dead"),
      ]);
      assert.equal(result.status(), 200);
      const { items, canReplay } = await result.json();
      assert.ok(items.length);
      const id = items[0].id;
      const [history] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/history?offset=0")),
        page.getByText(id, { exact: true }).click(),
      ]);
      await page.getByText("Historia zdarzenia", { exact: true }).waitFor();
      const [latest] = (await history.json()).items;
      assert.equal(latest.action, "dead");
      return { id, canReplay, deadSeq: latest.seq };
    }
    const author = await inspect(process.env.AUTHOR_TOKEN);
    assert.equal(author.canReplay, false);
    assert.equal(await reason.count(), 0);
    const path = new URL(`/api/v1/events/${encodeURIComponent(author.id)}`, url)
      .href;
    const denied = await page.request.post(`${path}/replay`, {
      headers: {
        Origin: url.origin,
        Authorization: `Bearer ${process.env.AUTHOR_TOKEN}`,
      },
      data: { reason: "Test odmowy", deadSeq: author.deadSeq },
    });
    assert.equal(denied.status(), 403);
    await click("Rozłącz");
    await page
      .getByText("Historia zdarzenia", { exact: true })
      .waitFor({ state: "detached" });
    const reviewer = await inspect(process.env.REVIEWER_TOKEN);
    assert.deepEqual(reviewer, { ...author, canReplay: true });
    const justification = "Przywrócono obsługę zdarzeń";
    await reason.fill(justification);
    const [result] = await Promise.all([
      page.waitForResponse((r) => r.url() === `${path}/replay`),
      click("Ponów przetwarzanie"),
    ]);
    assert.equal(result.status(), 201);
    await page.getByText("Zlecono ponowienie.", { exact: true }).waitFor();
    const history = await page.request.get(`${path}/history`, {
      headers: { Authorization: `Bearer ${process.env.REVIEWER_TOKEN}` },
    });
    assert.equal(history.status(), 200);
    const [entry, previous] = (await history.json()).items;
    assert.equal(entry.action, "replay");
    assert.equal(entry.actor, "reviewer");
    assert.equal(entry.reason, justification);
    assert.equal(previous.seq, author.deadSeq);
    return author.id;
  } finally {
    await browser.close();
  }
}
