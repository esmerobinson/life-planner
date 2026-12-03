import { expect, test, type Page } from "@playwright/test";
import { pageDate } from "./helpers";

/* The Stickers page (2026-12-03; Esme's Rio shelved) in a real browser, at 1280 and 390. All
   data is fictional: a fresh browser context per test, so nothing real is touched. */

type Row = Record<string, unknown>;

async function seed(page: Page, rows: [string, Row][]) {
  await page.evaluate(async (rows) => {
    const db: IDBDatabase = await new Promise((res, rej) => {
      const r = indexedDB.open("life-hub");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(["farm", "items"], "readwrite");
      for (const [table, row] of rows) tx.objectStore(table).put({ ...row, updatedAt: Date.now() });
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  }, rows);
}

const farmRow = (page: Page, id: string) =>
  page.evaluate(async (id) => {
    const db: IDBDatabase = await new Promise((res, rej) => {
      const r = indexedDB.open("life-hub");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const row = await new Promise((res) => {
      const q = db.transaction("farm").objectStore("farm").get(id);
      q.onsuccess = () => res(q.result ?? null);
    });
    db.close();
    return row as Row | null;
  }, id);

/** Counting started a few days ago, with a ticked Writing to-do (it earns the first Writing sticker). */
async function started(page: Page) {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const start = await pageDate(page, -3);
  const ticked = await pageDate(page, -1);
  await seed(page, [
    ["farm", { id: "start:e2e-device", kind: "start", date: start }],
    ["items", {
      id: "e2e-t1", kind: "task", title: "Pretend Writing task", links: [], areaId: "writing", priority: 2, status: "done",
      completedAt: ticked, createdAt: start, touchedAt: ticked,
    }],
  ]);
}

const shots = process.env.CLAUDE_JOB_DIR ? `${process.env.CLAUDE_JOB_DIR}/tmp` : "test-results";

for (const width of [1280, 390]) {
  const phone = width === 390;
  test.describe(`Stickers at ${width}px`, () => {
    test.use({ viewport: { width, height: phone ? 844 : 900 } });

    test("opens from the app's own menu, shows earned and still-to-earn stickers, and a new one stays earned after a reload", async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      await started(page);
      await page.reload();
      // From the sidebar (Mac) or the app grid (phone), like she would.
      await (phone ? page.locator('.phone-app[href="/stickers"]') : page.locator('.sidebar-item[href="/stickers"]')).click();
      await expect(page).toHaveURL(/\/stickers$/);
      await expect(page.getByRole("heading", { level: 1, name: "Stickers" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "To-dos" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Showing up" })).toBeAttached();

      const first = page.locator('.sticker-cell.is-earned[data-sticker="seeds-writing"]');
      await expect(first).toBeVisible();
      await expect(first.getByText("New")).toBeVisible();
      const notYet = page.locator('.sticker-cell:not(.is-earned)').filter({ hasText: "10 to-dos ticked off in Writing" });
      await expect(notYet).toBeVisible();
      // No game left anywhere: no Rio heading, no nook.
      await expect(page.getByText("Esme's Rio")).toHaveCount(0);
      await expect(page.locator(".farm-nook")).toHaveCount(0);
      // Nothing scrolls sideways on the phone.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      await first.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${shots}/stickers-${width}.png` });
      await page.locator(".stickers-group").first().screenshot({ path: `${shots}/stickers-todos-${width}.png` });

      // Seen: written to the farm table, so after a reload it's still earned and no longer "New".
      await expect.poll(() => farmRow(page, "seen:seeds-writing")).toMatchObject({ kind: "seen" });
      await page.reload();
      await expect(page.locator('.sticker-cell.is-earned[data-sticker="seeds-writing"]')).toBeVisible();
      await expect(page.locator('[data-sticker="seeds-writing"]').getByText("New")).toHaveCount(0);
      expect(errors).toEqual([]);
    });

    test("old /farm links open the stickers", async ({ page }) => {
      await page.goto("/farm");
      await expect(page).toHaveURL(/\/stickers$/);
      await expect(page.getByRole("heading", { level: 1, name: "Stickers" })).toBeVisible();
    });
  });
}
