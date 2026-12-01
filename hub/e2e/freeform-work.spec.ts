import { expect, test, type Page } from "@playwright/test";

/* Freeform work on the Mental health exercise tab in a real browser: "+ Freeform work" opens a
   form, she chooses Yesterday, gives a title and her words (several lines), saves, sees it with
   that day's entries in Past exercises, reloads, and it is still there; Home's exercise row ticks
   only for today, so it isn't checked here. FICTIONAL words only; the sync address is a made-up
   one that never answers. Set SHOTS_DIR to save screenshots. */

const PASS = "fake-journal-e2e-passphrase";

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

/** Today (the app's own 3am day), and yesterday as Past exercises names it. */
const days = (page: Page) =>
  page.evaluate(async () => {
    const at = (p: string): Promise<any> => import(/* @vite-ignore */ p);
    const dates = await at("/src/domain/dates.ts");
    const bits = await at("/src/ui/journal/bits.tsx");
    const today = dates.todayISO() as string;
    return { today, yesterday: bits.longDate(dates.addDays(today, -1)) as string };
  });

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("freeform work for yesterday: saved, listed under that day, still there after a reload", async ({ page }) => {
      await unlocked(page);
      const s = page.getByRole("region", { name: "Mental health exercise" });
      await s.getByRole("button", { name: "+ Freeform work" }).click();
      const form = s.getByRole("form", { name: "Freeform work" });
      const { today, yesterday } = await days(page);
      await expect(form.getByLabel("Day")).toHaveValue(today);
      await form.getByLabel("Day").selectOption({ label: "Yesterday" });
      await expect(form.getByRole("button", { name: "Save" })).toBeDisabled();
      await form.getByLabel("Title").fill("Pretend skills session notes");
      await form.getByLabel("What you did").fill("• Pretend **wise** mind\nPretend second line\n\nPretend after a gap");
      await noSidewaysScroll(page);
      await shoot(page, `freeform-form-${width}`);
      await form.getByRole("button", { name: "Save" }).click();
      await expect(s.getByRole("status")).toHaveText("Freeform work saved for yesterday.");
      await expect(form).toHaveCount(0);

      const line = `${yesterday} · Pretend skills session notes`;
      const check = async () => {
        await s.getByText("Past exercises", { exact: true }).click();
        const item = s.locator("details", { has: page.locator("summary", { hasText: line }) }).last();
        await item.locator("summary").click();
        const words = item.locator(".journal-past-answer").first();
        await expect(words).toHaveText("• Pretend wise mind\nPretend second line\n\nPretend after a gap", { useInnerText: true });
        await expect(words.locator("b", { hasText: "wise" })).toBeVisible();
        await expect(item.getByRole("button", { name: "Edit" })).toBeVisible();
        await expect(item.getByRole("button", { name: "Delete" })).toBeVisible();
      };
      await check();
      await noSidewaysScroll(page);
      await shoot(page, `freeform-listed-${width}`);

      await page.reload();
      await check();
    });
  });
}
