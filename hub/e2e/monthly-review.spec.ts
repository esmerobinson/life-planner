import { expect, test, type Page } from "@playwright/test";

/* Monthly review (Esme, 3 Nov 2026: "2B month letter" plus reflections saved in the journal) in a
   real browser, at the phone's width and the Mac's: Home's notice on the 2nd of a month; its own
   Journal tab with last month's letter built from her data (a done to-do), the month's Rio stickers
   popping in; the reflections box saved sealed (never in clear in the browser's storage) and kept
   across a reload; Done; no sideways scroll. FICTIONAL words only. WRITTEN, NOT RUN in the build
   environment (no browser there). */

const PASS = "fake-journal-e2e-passphrase";
const THINK_MS = 1500;
const WORDS = "Pretend Thistlewick month, a made-up harbour walk";

/** The 2nd of next month at noon, local time (so "last month" is this month). */
function secondOfNextMonth(): Date {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + 1, 2, 12, 0, 0, 0);
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function unlocked(page: Page, path: string) {
  await page.goto("/");
  await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
  await page.evaluate(async (pass) => {
    const at = (p: string): Promise<any> => import(/* @vite-ignore */ p);
    const engine = await at("/src/sync/engine.ts");
    const token = await at("/src/sync/token.ts");
    const keys = await at("/src/journal/keyStore.ts");
    const { db } = await at("/src/data/db.ts");
    await engine.saveSyncSettings(db, { serverUrl: "https://sync.example.test", token: await token.deriveToken(pass) });
    const jkey = await at("/src/test/journalKey.ts");
    await db.journal.put(await jkey.verifierRow(await jkey.keyFor(pass)));
    await keys.unlockJournal(db, pass);
  }, PASS);
  await page.goto(path);
}

/** A done to-do and two Rio stickers last month (fictional). */
async function lastMonthData(page: Page, lastMonthDay: string) {
  await page.evaluate(async (day) => {
    const at = (p: string): Promise<any> => import(/* @vite-ignore */ p);
    const { db } = await at("/src/data/db.ts");
    const farm = await at("/src/farm/state.ts");
    await db.items.put({
      id: "e2e-month-todo", kind: "task", title: "Pretend Thistlewick errand", links: [], areaId: "admin", priority: 2,
      status: "done", completedAt: day, createdAt: day, touchedAt: day,
    });
    await db.farm.bulkPut([farm.startRow("deviceE2e01", day), farm.seenRow("hen", day), farm.seenRow("daisy", day)]);
  }, lastMonthDay);
}

async function noSidewaysScroll(page: Page) {
  const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  expect(m.s).toBeLessThanOrEqual(m.w);
}

/** Every IndexedDB row and local/session storage, as text: `words` may not be in it. */
async function notInClear(page: Page, words: string) {
  const dump = await page.evaluate(async () => {
    const parts: string[] = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })];
    for (const info of await indexedDB.databases()) {
      const idb: IDBDatabase = await new Promise((res, rej) => {
        const r = indexedDB.open(info.name!);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      for (const store of Array.from(idb.objectStoreNames)) {
        const rows: unknown[] = await new Promise((res, rej) => {
          const r = idb.transaction(store, "readonly").objectStore(store).getAll();
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        parts.push(JSON.stringify(rows));
      }
      idb.close();
    }
    return parts.join("\n");
  });
  expect(dump).toContain("month-reflection:");
  expect(dump, "the reflection is stored in clear").not.toContain(words);
}

for (const width of [390, 1280]) {
  test.describe(`Monthly review at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("Home's notice opens last month's letter; stickers pop in; reflections save sealed and stay after a reload", async ({ page }) => {
      test.setTimeout(150_000);
      const now = secondOfNextMonth();
      const last = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12);
      const monthName = MONTHS[last.getMonth()]!;
      await page.clock.install({ time: now });
      await unlocked(page, "/");
      await lastMonthData(page, isoOf(last));
      await page.reload();

      // Home: the notice, then into the Journal's Monthly review tab.
      const notice = page.getByRole("region", { name: `Your ${monthName} letter is here` });
      await expect(notice).toBeVisible();
      await noSidewaysScroll(page);
      await notice.getByRole("link", { name: "Read it" }).click();
      await expect(page).toHaveURL(/\/journal\/monthly-review$/);
      const tabs = page.getByRole("navigation", { name: "Journal parts" });
      await expect(tabs.getByRole("link", { name: "Monthly review" })).toHaveAttribute("aria-current", "page");

      // The letter, from her data.
      const letter = page.getByRole("region", { name: "Monthly review" });
      await expect(letter.getByRole("heading", { name: `${monthName} review` })).toBeVisible();
      await expect(letter.getByText(`Dear Esme, here's what ${monthName} held.`)).toBeVisible();
      await expect(letter.locator('[data-part="todos"]')).toContainText("You ticked off 1 to-do.");
      // The stickers, one by one, until both are in.
      await expect(letter.getByRole("heading", { name: `Stickers you earned in Rio in ${monthName}` })).toBeVisible();
      const popin = letter.locator(".farm-popin");
      await expect(popin).toHaveAttribute("data-total", "2");
      await page.clock.runFor(5000);
      await expect(popin).toHaveAttribute("data-shown", "2");
      await noSidewaysScroll(page);

      // Reflections: saved as she types, sealed, kept after a reload.
      const box = page.getByLabel(`Anything you want to keep from ${monthName}?`);
      await box.click();
      await box.pressSequentially(WORDS, { delay: 20 });
      await page.waitForTimeout(THINK_MS);
      await page.getByRole("heading", { name: "Your reflections" }).click();
      await page.reload();
      await expect(page.getByLabel(`Anything you want to keep from ${monthName}?`)).toHaveValue(WORDS);
      await notInClear(page, WORDS);
      await page.getByRole("region", { name: "Your reflections" }).getByRole("button", { name: "Done" }).click();
      await expect(page.getByText("Saved in your journal", { exact: true })).toBeVisible();

      // Back on Home, the notice is gone (opened on this device).
      await page.goto("/");
      await expect(page.getByRole("region", { name: `Your ${monthName} letter is here` })).toHaveCount(0);
    });
  });
}
