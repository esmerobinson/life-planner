import { expect, test, type Page } from "@playwright/test";
import { checkCardFile } from "../src/journal/exercise";
import { cardFieldTexts, describeAnchor } from "../src/journal/highlights";
import { FakeInboxServer } from "../src/inbox/fakeInboxServer";
import { sendEntries } from "../src/inbox/sender";
import { FAKE_CARD_FILE_TRACKS } from "../src/test/exerciseCards";
import { FakeSyncServer } from "../src/sync/fakeServer";
import { deriveToken } from "../src/sync/token";

/* The Claude inbox in a real browser, at 1280 and 390: the journal is unlocked on a fresh
   device; by itself it makes the inbox key and publishes it once its sealed row has synced.
   Claude (this test, with the inbox token only) seals an entry for yesterday; after the app's
   next sync it is filed as Freeform work under yesterday, marked "Added by Claude", and the drop
   is reported filed only once the server has the entry. The sync server is an in-memory stand-in
   behind page.route (FakeSyncServer + FakeInboxServer). FICTIONAL words only. Set SHOTS_DIR to
   save screenshots. */

const PASS = "fake-journal-e2e-inbox-passphrase";
const ADDRESS = "https://sync.example.test";
const INBOX_TOKEN = "e2e1".padEnd(64, "b"); // fake

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

/** The stand-in sync server, answering every request the app makes to ADDRESS. */
async function servers(page: Page) {
  const sync = new FakeSyncServer(await deriveToken(PASS));
  const inbox = new FakeInboxServer(sync, INBOX_TOKEN);
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "POST, GET, OPTIONS",
  };
  await page.route(`${ADDRESS}/**`, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const res = await inbox.fetch(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined });
    return route.fulfill({ status: res.status, headers: { ...cors, "content-type": "application/json" }, body: await res.text() });
  });
  return { sync, inbox };
}

/** Sync set up for PASS and the journal unlocked (as the Sync page and Unlock would). */
async function unlocked(page: Page) {
  await page.goto("/");
  await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
  await page.evaluate(
    async ({ pass, address }) => {
      const at = (p: string): Promise<any> => import(/* @vite-ignore */ p); // the app's own module (dev server)
      const engine = await at("/src/sync/engine.ts");
      const token = await at("/src/sync/token.ts");
      const keys = await at("/src/journal/keyStore.ts");
      const { db } = await at("/src/data/db.ts");
      await engine.saveSyncSettings(db, { serverUrl: address, token: await token.deriveToken(pass) });
      const jkey = await at("/src/test/journalKey.ts");
      await db.journal.put(await jkey.verifierRow(await jkey.keyFor(pass)));
      await keys.unlockJournal(db, pass);
    },
    { pass: PASS, address: ADDRESS },
  );
}

/** A sync run now (as the app's own triggers would, sooner). */
const syncNow = (page: Page) =>
  page.evaluate(async () => {
    const at = (p: string): Promise<any> => import(/* @vite-ignore */ p);
    await (await at("/src/sync/index.ts")).syncController.syncNow();
  });

const days = (page: Page) =>
  page.evaluate(async () => {
    const at = (p: string): Promise<any> => import(/* @vite-ignore */ p);
    const dates = await at("/src/domain/dates.ts");
    const bits = await at("/src/ui/journal/bits.tsx");
    const today = dates.todayISO() as string;
    return { today, yesterdayIso: dates.addDays(today, -1) as string, yesterday: bits.longDate(dates.addDays(today, -1)) as string };
  });

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("an entry Claude drops is filed as Freeform work on its day, marked as Claude's, and reported filed", async ({ page }) => {
      const { inbox } = await servers(page);
      await unlocked(page);
      await page.goto("/journal");

      // The key: made by itself, published once its sealed row reached the server.
      await expect.poll(async () => (await syncNow(page), inbox.keys.length), { timeout: 30_000 }).toBe(1);

      const { today, yesterdayIso, yesterday } = await days(page);
      const { sent } = await sendEntries(
        { serverUrl: ADDRESS, token: INBOX_TOKEN },
        [{ date: yesterdayIso, title: "Pretend Gorsemoor session", text: "• Pretend **wise** mind\nPretend second line" }],
        inbox.fetch,
        { today: today as never },
      );
      expect(JSON.stringify([...inbox.drops.values()])).not.toContain("Gorsemoor");

      await syncNow(page);
      await expect.poll(async () => (await syncNow(page), inbox.drops.get(sent[0]!.id)!.state), { timeout: 30_000 }).toBe("filed");

      const s = page.getByRole("region", { name: "Mental health exercise" });
      await s.getByText("Past exercises", { exact: true }).click();
      const item = s.locator("details", { has: page.locator("summary", { hasText: `${yesterday} · Pretend Gorsemoor session` }) }).last();
      await item.locator("summary").click();
      await expect(item.getByText("Added by Claude")).toBeVisible();
      await expect(item.locator(".journal-past-answer").first()).toHaveText("• Pretend wise mind\nPretend second line", { useInnerText: true });
      await expect(item.getByRole("button", { name: "Edit" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await shoot(page, `claude-inbox-filed-${width}`);

      // Every inbox request the app made used its sync token, never the inbox token.
      expect(inbox.calls.filter((c) => c.path === "/v1/inbox/pending").every((c) => c.token !== INBOX_TOKEN)).toBe(true);
    });

    test("a workbook card Claude files on a missed day moves its workbook on, a highlight and its note come too, and both stay after a reload", async ({ page }) => {
      const { inbox } = await servers(page);
      await unlocked(page);
      await page.goto("/journal");
      const s = page.getByRole("region", { name: "Mental health exercise" });
      await s.getByLabel("Exercise card file").setInputFiles({ name: "pretend.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(FAKE_CARD_FILE_TRACKS)) });
      const card = s.getByRole("article", { name: "Today's card" });
      await expect(card.getByText("Pretend first one", { exact: true })).toBeVisible();
      await expect.poll(async () => (await syncNow(page), inbox.keys.length), { timeout: 30_000 }).toBe(1);

      const { today, yesterdayIso, yesterday } = await days(page);
      const learn = cardFieldTexts(checkCardFile(FAKE_CARD_FILE_TRACKS)!.cards.find((c) => c.id === "first-001")!).learn;
      const anchor = describeAnchor("learn", learn, 0, learn.indexOf(" ", 8))!;
      const { sent } = await sendEntries(
        { serverUrl: ADDRESS, token: INBOX_TOKEN },
        [{ date: yesterdayIso, title: "Pretend first two", text: "", cardId: "first-002", answer: "Pretend catch-up words" },
          { date: yesterdayIso, title: "Pretend first one", text: "", cardId: "first-001", highlight: { anchor, note: "Pretend catch-up note" } }],
        inbox.fetch,
        { today: today as never },
      );
      await expect.poll(async () => (await syncNow(page), sent.map((d) => inbox.drops.get(d.id)!.state).join()), { timeout: 30_000 }).toBe("filed,filed");

      const check = async () => {
        await expect(card.getByText("Pretend first one", { exact: true })).toBeVisible(); // today's card stays today's
        await expect(card.locator("mark.hl-mark").first()).toHaveText(anchor.exact); // her highlight, on the words
        await expect(s.getByRole("button", { name: /Pretend first workbook · 1 card done · 2 to go/ })).toBeVisible(); // the book's bar moved on
        await s.getByText("Past exercises", { exact: true }).click();
        const item = s.locator("details", { has: page.locator("summary", { hasText: "Pretend first two" }) }).last();
        await expect(item.locator("summary")).toContainText(yesterday);
        await item.locator("summary").click();
        await expect(item.getByText("Pretend catch-up words")).toBeVisible();
      };
      await check();
      await shoot(page, `claude-inbox-card-${width}`);
      await page.reload();
      await check();
      await card.locator("mark.hl-mark").first().click();
      await expect(page.getByRole("dialog").getByRole("textbox")).toHaveValue("Pretend catch-up note");
    });
  });
}
