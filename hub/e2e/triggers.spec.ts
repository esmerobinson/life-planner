import { expect, test, type Page } from "@playwright/test";

/* Triggers in a real browser (WRITTEN, NOT RUN in the build session: no browser there): Home's
   "Log a trigger" opens a new entry in the Journal's Triggers tab at once; only the trigger is
   needed; "Did it become a fight?" Yes opens what happened, the chain and the body; saved sealed as
   she types; Done closes it into This week; still there after a reload (and with a reload before
   Done); Delete asks first; the Journal's own "Log a trigger" from another tab; no sideways scroll.
   FICTIONAL words only; the sync address is a made-up one that never answers. Set SHOTS_DIR to
   save screenshots. */

const PASS = "fake-journal-e2e-passphrase";
const WORDS = "Pretend Ashcombe remark at dinner";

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

/** The entries as stored (read through the app's own repo with the unlocked key). */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const at = (p: string): Promise<any> => import(/* @vite-ignore */ p);
    const { db } = await at("/src/data/db.ts");
    const keys = await at("/src/journal/keyStore.ts");
    const repo = await at("/src/data/repo.ts");
    const jk = await keys.loadJournalKey(db);
    return (await repo.shownTriggers(jk)).map((v: any) => v.fields);
  });

/** No word she typed is stored in clear. */
const sealed = (page: Page, words: string) =>
  page.evaluate(async (w) => {
    const { db } = await import(/* @vite-ignore */ "/src/data/db.ts" as string);
    return !JSON.stringify(await db.journal.toArray()).includes(w);
  }, words);

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("from Home: the quick log, a fight's chain and body, saved as she types, there after a reload", async ({ page }) => {
      await unlocked(page, "/");
      await page.getByRole("link", { name: "Log a trigger" }).first().click();
      await expect(page).toHaveURL(/\/journal\/triggers$/);
      const box = page.getByRole("group", { name: "New trigger" });
      await expect(box).toBeVisible();
      await expect(box.getByLabel("When")).not.toHaveValue("");
      await box.getByLabel("The trigger").fill(WORDS);
      await box.getByRole("group", { name: "How strong was it? (0 to 10, optional)" }).getByRole("button", { name: "7" }).click();
      await box.getByRole("group", { name: "Did it become a fight?" }).getByRole("button", { name: "Yes" }).click();
      await box.getByLabel("What happened").fill("Pretend Ashcombe argument");
      await box.getByLabel("Thoughts").fill("Pretend Ashcombe thought");
      await box.getByRole("group", { name: "Body sensations and symptoms" }).getByRole("button", { name: "Racing heart" }).click();
      await box.getByLabel("Anything else I felt (optional)").fill("Pretend Ashcombe ache");
      await expect.poll(async () => (await stored(page))[0]?.bodyNote ?? null, { timeout: 5000 }).toBe("Pretend Ashcombe ache");
      expect(await sealed(page, "Ashcombe")).toBe(true);
      await noSidewaysScroll(page);
      await shoot(page, `triggers-box-${width}`);
      // A reload before Done: everything is still there, listed under This week.
      await page.reload();
      const entry = page.locator("summary", { hasText: WORDS });
      await expect(entry).toBeVisible();
      await entry.click();
      await expect(page.getByText("Pretend Ashcombe thought")).toBeVisible();
      await expect(page.getByText("Intensity 7 out of 10 · It became a fight")).toBeVisible();
      await noSidewaysScroll(page);
      await shoot(page, `triggers-week-${width}`);
    });

    test("from the Journal's top on another tab; Done closes; Delete asks first", async ({ page }) => {
      await unlocked(page, "/journal/morning");
      await page.locator(".journal-head").getByRole("link", { name: "Log a trigger" }).click();
      const box = page.getByRole("group", { name: "New trigger" });
      await expect(box).toBeVisible();
      await box.getByLabel("The trigger").fill("Pretend Ashcombe short one");
      await box.getByRole("group", { name: "Did it become a fight?" }).getByRole("button", { name: "No" }).click();
      await expect(box.getByLabel("What happened")).toHaveCount(0);
      await box.getByRole("button", { name: "Done" }).click();
      await expect(box).toHaveCount(0);
      const entry = page.locator("summary", { hasText: "Pretend Ashcombe short one" });
      await expect(entry).toBeVisible();
      await page.reload();
      await entry.click();
      await page.getByRole("button", { name: "Edit" }).click();
      const edit = page.getByRole("group", { name: "Trigger" });
      await edit.getByRole("button", { name: "Delete" }).click();
      await edit.getByRole("button", { name: "Keep it" }).click();
      await edit.getByRole("button", { name: "Delete" }).click();
      await edit.getByRole("button", { name: "Delete it" }).click();
      await expect(page.getByText("Nothing logged yet.")).toBeVisible();
      await expect.poll(async () => (await stored(page)).length).toBe(0);
      await noSidewaysScroll(page);
    });

    test("the tab is listed last, with no tick or streak; no red", async ({ page }) => {
      await unlocked(page, "/journal/triggers");
      const tabs = page.getByRole("navigation", { name: "Journal parts" });
      await expect(tabs.getByRole("link").last()).toHaveText(/Triggers/);
      await expect(tabs.getByRole("link", { name: /Triggers/ }).locator(".tick-auto, .streak")).toHaveCount(0);
      const reds = await page.evaluate(() =>
        [...document.querySelectorAll(".trigger-placeholder, .trigger-placeholder *")].filter((el) => {
          const c = getComputedStyle(el);
          return [c.color, c.backgroundColor, c.borderTopColor].some((x) => /^rgb\(2[0-9]{2}, [0-4]?[0-9], [0-4]?[0-9]\)$/.test(x));
        }).length,
      );
      expect(reds).toBe(0);
      await noSidewaysScroll(page);
    });
  });
}
