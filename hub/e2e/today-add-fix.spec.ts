import { expect, test, type Page } from "@playwright/test";

/* URGENT fix (29 Nov 2026), at phone and desktop widths. FICTIONAL to-dos only.
   1. The quick box's day survives More options: Today, then More options to set the area and
      priority 1, saves it pinned to today, and it is on Today. The full form has its own
      "Do it on" (Today / Tomorrow / another day).
   2. A to-do she adds today with priority 1 joins Today straight away, even when the day's kept
      picks are full (the today-fill row has no places, full of overdue to-dos); the row itself
      is unchanged, and ticking it off brings nothing in.
   WRITTEN 29 Nov 2026 IN A SESSION THAT COULD NOT LAUNCH A BROWSER: NOT RUN YET.
   Set SHOTS_DIR to save screenshots. */

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

const sheet = (page: Page) => page.getByRole("dialog", { name: "Add" });
const box = (page: Page) => sheet(page).getByRole("textbox", { name: "What's on your mind?" });
const todayList = (page: Page) => page.getByRole("list", { name: "Today", exact: true });

async function titles(page: Page): Promise<string[]> {
  const labels = await todayList(page).getByRole("checkbox").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  return labels.map((l) => l.replace(/^Mark done: /, ""));
}

/** Four overdue to-dos and an older priority 1, all added a week ago (made away from Home). */
async function fullDay(page: Page): Promise<void> {
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { name: "Inbox" }).first()).toBeVisible();
  await page.evaluate(async () => {
    const at = (path: string): Promise<any> => import(/* @vite-ignore */ path); // the app's own module (dev server)
    const repo = await at("/src/data/repo.ts");
    const { todayISO, addDays } = await at("/src/domain/dates.ts");
    const weekAgo = addDays(todayISO(), -7);
    const late = addDays(todayISO(), -3);
    for (const title of ["Pretend late fern", "Pretend late letter", "Pretend late shed", "Pretend late gate"]) {
      await repo.createItem({ kind: "task", title, areaId: "writing", priority: 2, due: late }, weekAgo);
    }
    await repo.createItem({ kind: "task", title: "Pretend older p1 kite", areaId: "writing", priority: 1 }, weekAgo);
  });
  await page.goto("/");
  await expect(todayList(page).getByRole("listitem")).toHaveCount(4);
}

/** The day's shared today-fill row, as kept in this browser. */
async function keptRow(page: Page): Promise<{ ids: string[]; room: number; updatedAt?: number } | undefined> {
  return page.evaluate(async () => {
    const at = (path: string): Promise<any> => import(/* @vite-ignore */ path);
    const { db } = await at("/src/data/db.ts");
    const { todayISO } = await at("/src/domain/dates.ts");
    return db.prefs.get(`today-fill:${todayISO()}`);
  });
}

for (const width of [390, 1280]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("regression: Today, then More options, area and priority 1: it is on Today", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await box(page).fill("Pretend urgent call");
      await sheet(page).getByRole("button", { name: "Today" }).click();
      await sheet(page).getByRole("button", { name: "More options" }).click();
      const doItOn = sheet(page).getByRole("group", { name: "Do it on" });
      await expect(doItOn).toBeVisible();
      await expect(doItOn.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
      await shoot(page, `todayfix-do-it-on-${width}`);
      // Nothing in the form runs off the side of the screen.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await sheet(page).getByRole("combobox", { name: "Area" }).selectOption("body");
      await sheet(page).getByRole("combobox", { name: "Priority" }).selectOption("1");
      await sheet(page).getByRole("button", { name: "Add item" }).click();
      await expect(sheet(page)).toHaveCount(0);
      await expect(todayList(page).getByText("Pretend urgent call")).toBeVisible();
      await page.reload();
      await expect(todayList(page).getByText("Pretend urgent call")).toBeVisible();
    });

    test("the full form's Do it on: Tomorrow keeps it off Today; Today puts it on", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await sheet(page).getByRole("button", { name: "More options" }).click();
      const doItOn = sheet(page).getByRole("group", { name: "Do it on" });
      await sheet(page).getByRole("textbox", { name: "Title" }).fill("Pretend tomorrow thing");
      await doItOn.getByRole("button", { name: "Tomorrow" }).click();
      await sheet(page).getByRole("button", { name: "Add item" }).click();
      await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await sheet(page).getByRole("button", { name: "More options" }).click();
      await sheet(page).getByRole("textbox", { name: "Title" }).fill("Pretend today thing at three");
      await sheet(page).getByRole("group", { name: "Do it on" }).getByRole("button", { name: "Today" }).click();
      await sheet(page).getByLabel("Time", { exact: true }).fill("15:00");
      await sheet(page).getByRole("button", { name: "Add item" }).click();
      const row = todayList(page).locator("li", { hasText: "Pretend today thing at three" });
      await expect(row).toBeVisible();
      await expect(row.getByText("3:00pm")).toBeVisible();
      await expect(todayList(page).getByText("Pretend tomorrow thing")).toHaveCount(0);
    });

    test("regression: a full day (no places left) still takes a new priority 1 at once; ticking it brings nothing in", async ({ page }) => {
      await fullDay(page);
      await expect.poll(async () => (await keptRow(page))?.room).toBe(0);
      const before = await keptRow(page);
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await box(page).fill("Pretend new p1 parcel");
      await sheet(page).getByRole("button", { name: "More options" }).click();
      await sheet(page).getByRole("combobox", { name: "Area" }).selectOption("writing");
      await sheet(page).getByRole("combobox", { name: "Priority" }).selectOption("1");
      await sheet(page).getByRole("button", { name: "Add item" }).click();
      await expect(todayList(page).getByText("Pretend new p1 parcel")).toBeVisible();
      await expect(todayList(page).getByRole("listitem")).toHaveCount(5);
      expect(await titles(page)).not.toContain("Pretend older p1 kite");
      await shoot(page, `todayfix-full-day-new-p1-${width}`);
      // The shared row is untouched: other devices keep the same picks, and see the new one from the to-do.
      expect(await keptRow(page)).toEqual(before);
      await page.reload();
      await expect(todayList(page).getByText("Pretend new p1 parcel")).toBeVisible();
      await page.getByRole("checkbox", { name: "Mark done: Pretend new p1 parcel" }).click();
      await expect(todayList(page).getByRole("listitem")).toHaveCount(4);
      expect(await titles(page)).not.toContain("Pretend older p1 kite");
    });

    test("a full day: the quick box's Today chip puts a new one on Today too", async ({ page }) => {
      await fullDay(page);
      await expect.poll(async () => (await keptRow(page))?.room).toBe(0);
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await sheet(page).getByRole("button", { name: "Today" }).click();
      await box(page).fill("Pretend pinned from the box");
      await sheet(page).getByRole("button", { name: "Add to Inbox" }).click();
      await expect(sheet(page).getByRole("status")).toHaveText("Added");
      await page.keyboard.press("Escape"); // closes the sheet (phone) and the card (computer)
      await expect(todayList(page).getByText("Pretend pinned from the box")).toBeVisible();
      await expect(todayList(page).getByRole("listitem")).toHaveCount(5);
    });
  });
}
