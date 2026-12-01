import { expect, test, type Page } from "@playwright/test";

/* Therapy homework in a real browser (WRITTEN, NOT RUN in the build session: no browser there):
   the Journal's "Therapy homework" tab, + Session for today, + Homework with a title and details,
   saved as she types; the item is a green row on Home until she ticks it; ticked done, it leaves
   Home and the Mental health exercise row ticks; a note on how it went; everything still there
   after a reload; no sideways scroll. FICTIONAL words only; the sync address is a made-up one that
   never answers. Set SHOTS_DIR to save screenshots. */

const PASS = "fake-journal-e2e-passphrase";
const TITLE = "Pretend Fennick breathing, twice a day";

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

/** Sync set up for PASS and the journal unlocked (as the Sync page and Unlock would). */
async function unlocked(page: Page, path = "/journal") {
  await page.goto("/");
  await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
  await page.evaluate(async (pass) => {
    const at = (p: string): Promise<any> => import(/* @vite-ignore */ p); // the app's own module (dev server)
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

async function noSidewaysScroll(page: Page) {
  const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  expect(m.s).toBeLessThanOrEqual(m.w);
}

/** The item as stored (read through the app's own repo with the unlocked key). */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const at = (p: string): Promise<any> => import(/* @vite-ignore */ p);
    const { db } = await at("/src/data/db.ts");
    const keys = await at("/src/journal/keyStore.ts");
    const repo = await at("/src/data/repo.ts");
    const dates = await at("/src/domain/dates.ts");
    const jk = await keys.loadJournalKey(db);
    const day = await repo.readTherapySession(jk, dates.todayISO());
    return day.fields.items[0] ?? null;
  });

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("a session's homework: saved as she types, a green row on Home until ticked, still there after a reload", async ({ page }) => {
      await unlocked(page, "/journal/therapy");
      const tab = page.getByRole("region", { name: "Therapy homework" });
      await expect(tab.getByText("No homework yet. After your next session, add it here.")).toBeVisible();
      await tab.getByRole("button", { name: "+ Session" }).click();
      await tab.getByLabel("Day of the session").selectOption({ label: "Today" });
      await tab.getByRole("button", { name: "Add", exact: true }).click();
      await expect(tab.getByRole("heading", { name: /^Session · / })).toBeVisible();
      await tab.getByRole("button", { name: "+ Homework" }).click();
      await tab.getByLabel("What to do").fill(TITLE);
      await tab.getByLabel("Details (optional)").fill("Pretend four in, four out");
      await tab.getByLabel("What to do").blur();
      await expect.poll(async () => (await stored(page))?.title).toBe(TITLE);
      await noSidewaysScroll(page);
      await shoot(page, `therapy-tab-${width}`);

      // Home: its own green row, opening the tab.
      await page.goto("/");
      const row = page.getByRole("list", { name: "Journal" }).getByRole("button", { name: TITLE });
      await expect(row).toBeVisible();
      await expect(row.locator("xpath=ancestor::li[1]")).toContainText("Therapy homework · by ");
      await noSidewaysScroll(page);
      await shoot(page, `therapy-home-row-${width}`);
      await row.click();
      await expect(page).toHaveURL(/\/journal\/therapy$/);

      // Ticked done, with a note: off Home's list, and the Mental health exercise row ticks.
      const tab2 = page.getByRole("region", { name: "Therapy homework" });
      await tab2.getByRole("checkbox", { name: `Done: ${TITLE}` }).check();
      await tab2.getByLabel("How did it go? (optional)").fill("Pretend it helped a bit");
      await tab2.getByLabel("How did it go? (optional)").blur();
      await expect.poll(async () => (await stored(page))?.note).toBe("Pretend it helped a bit");
      await page.reload();
      await expect(page.getByRole("region", { name: "Therapy homework" }).getByLabel("What to do")).toHaveValue(TITLE);
      await expect(page.getByRole("region", { name: "Therapy homework" }).getByLabel("How did it go? (optional)")).toHaveValue("Pretend it helped a bit");
      await expect(page.getByRole("region", { name: "Therapy homework" }).getByRole("checkbox", { name: `Done: ${TITLE}` })).toBeChecked();

      await page.goto("/");
      const journal = page.getByRole("list", { name: "Journal" });
      await expect(journal.getByRole("button", { name: "Mental health exercise" })).toBeVisible();
      await expect(journal.getByRole("button", { name: TITLE })).toHaveCount(0);
      await expect(journal.getByRole("checkbox", { name: "Mental health exercise done today" })).toHaveAttribute("aria-checked", "true");
      await expect(page.locator("body")).not.toContainText(/overdue/i);
    });
  });
}
