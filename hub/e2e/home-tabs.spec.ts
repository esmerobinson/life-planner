import { expect, test, type Page } from "@playwright/test";

/* Home's tabs, Today | This week | Habits (Esme, 25 Nov 2026), in a real browser at the Mac's
   1280 and the phone's 390: the tabs, the week with each kind of thing, a timed one's place,
   ticking, the week arrows, the Habits tab, and Home still fitting 1280x800 on Today. The clock
   is fixed on Wednesday 25 November 2026 (the week runs Monday 23 to Sunday 29). All data is
   fictional. Set SHOTS_DIR to save screenshots. */

type Row = Record<string, unknown>;
const DAY = "2026-11-25";
const EVERY = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function seed(page: Page, stores: Record<string, Row[]>) {
  await page.evaluate(async (s) => {
    const db: IDBDatabase = await new Promise((res, rej) => {
      const r = indexedDB.open("life-hub");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(Object.keys(s), "readwrite");
      for (const [name, rows] of Object.entries(s)) for (const r of rows) tx.objectStore(name).put(r);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  }, stores);
}

const todo = (id: string, title: string, extra: Row = {}): Row => ({
  id, kind: "task", title, links: [], areaId: "writing", priority: 2, status: "open", createdAt: "2026-11-01", touchedAt: "2026-11-01", ...extra,
});

/** A pretend week: a to-do today, a planned one, a deadline, two timed ones, a session, habits, one from before, one done Monday. */
const WEEK: Row[] = [
  todo("t-today", "Post the pretend letter", { due: DAY }),
  todo("t-thu", "Sketch the made-up harbour", { areaId: "art", pinnedDate: "2026-11-26" }),
  todo("t-fri", "Send the fictional invoice", { areaId: "admin", due: "2026-11-27" }),
  todo("t-dentist", "Pretend dentist", { areaId: "admin", pinnedDate: "2026-11-26", time: "14:30" }),
  todo("t-call", "Pretend call with the printer", { areaId: "admin", due: "2026-11-26", time: "09:00" }),
  todo("t-before", "Return the imaginary library book", { due: "2026-11-24" }),
  todo("t-done", "Tidy the pretend desk", { areaId: "admin", status: "done", completedAt: "2026-11-23", due: "2026-11-23" }),
  todo("p-film", "Pretend short film", {
    areaId: "production", due: "2026-12-20", sessions: [{ id: "s1", plannedFor: "2026-11-28" }, { id: "s2" }],
  }),
  todo("h-walk", "Pretend evening walk", { areaId: "body", recur: EVERY, doneDates: ["2026-11-23"] }),
  todo("h-sketch", "Pretend sketch practice", { areaId: "art", recur: ["tue", "thu"] }),
];

async function open(page: Page, width: number, height = 900, items: Row[] = WEEK) {
  await page.clock.setFixedTime(new Date(`${DAY}T10:00:00`));
  await page.setViewportSize({ width, height });
  await page.goto("/");
  await expect(page.getByRole("tablist", { name: "Home" })).toBeVisible();
  await seed(page, {
    items,
    goals: [{ id: "g1", title: "Learn pretend watercolour", areaId: "art", kind: "practice", monthlyTarget: 4, milestones: [], createdAt: "2026-11-01", onHome: true }],
  });
  await page.reload();
  await expect(page.getByRole("tablist", { name: "Home" })).toBeVisible();
}

const day = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const titles = (page: Page, name: string) => day(page, name).locator(".week-list:not([aria-label]) .week-title");
const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test("the tabs: Today first, a tap switches, the choice is kept on a reload", async ({ page }) => {
      await open(page, width);
      const tabs = page.getByRole("tablist", { name: "Home" }).getByRole("tab");
      await expect(tabs).toHaveText(["Today", "This week", "Habits"]);
      await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
      await expect(page.getByText("Post the pretend letter")).toBeVisible();
      await shoot(page, `home-tabs-today-${width}`);
      await page.getByRole("tab", { name: "This week" }).click();
      await expect(page.getByRole("tabpanel", { name: "This week" })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("tab", { name: "This week" })).toHaveAttribute("aria-selected", "true");
      await expect(day(page, "Wednesday, today")).toBeVisible();
      await page.getByRole("tab", { name: "Habits" }).click();
      await expect(page.getByRole("tabpanel", { name: "Habits" })).toBeVisible();
      // The footer's underlined Repeating link is gone (Repeating has its own sidebar row / phone app instead).
      await expect(page.locator('.sidebar-footer a[href="/repeating"]')).toHaveCount(0);
      await noSideways(page);
    });

    test("This week: each kind of thing on its day, timed ones first with their time, From before on today", async ({ page }) => {
      await open(page, width);
      await page.getByRole("tab", { name: "This week" }).click();
      await expect(day(page, "Wednesday, today")).toBeVisible();
      await expect(day(page, "Wednesday, today")).toHaveClass(/is-today/);
      await expect(titles(page, "Monday")).toHaveText(["Tidy the pretend desk", "Pretend evening walk"]);
      await expect(titles(page, "Tuesday")).toHaveText([]); // days past show only what was done
      await expect(titles(page, "Wednesday, today")).toHaveText(["Post the pretend letter", "Pretend evening walk"]);
      // Timed first, by time; then the untimed to-do; then the habits.
      await expect(titles(page, "Thursday")).toHaveText([
        "Pretend call with the printer", "Pretend dentist", "Sketch the made-up harbour", "Pretend evening walk", "Pretend sketch practice",
      ]);
      await expect(day(page, "Thursday").getByText("9:00am")).toBeVisible();
      await expect(day(page, "Thursday").getByText("2:30pm")).toBeVisible();
      await expect(titles(page, "Friday")).toHaveText(["Send the fictional invoice", "Pretend evening walk"]);
      await expect(titles(page, "Saturday")).toHaveText(["Pretend short film", "Pretend evening walk"]);
      await expect(day(page, "Saturday").getByText("Session 1 of 2")).toBeVisible();
      const before = day(page, "Wednesday, today").getByRole("list", { name: "From before" });
      await expect(before.getByText("Return the imaginary library book")).toBeVisible();
      await expect(page.locator(".week-tile")).toHaveCount(await page.locator(".week-mini").count());
      // Seven columns side by side on the Mac; stacked, Monday first, on the phone.
      const boxes = await page.locator(".week-day").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
      if (width === 1280) expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(1);
      else for (let i = 1; i < boxes.length; i++) expect(boxes[i]!.top).toBeGreaterThan(boxes[i - 1]!.bottom);
      await noSideways(page);
      await shoot(page, `home-tabs-week-${width}`);
    });

    test("This week: ticking (What did you do?), tapping opens the panel, the arrows", async ({ page }) => {
      await open(page, width);
      await page.getByRole("tab", { name: "This week" }).click();
      const today = day(page, "Wednesday, today");
      await today.getByRole("checkbox", { name: "Mark done: Post the pretend letter" }).click();
      const sheet = page.getByRole("dialog", { name: "What did you do?" });
      await expect(sheet).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(today.locator(".week-mini.crossed", { hasText: "Post the pretend letter" })).toBeVisible();
      await today.getByRole("checkbox", { name: "Mark done: Pretend evening walk" }).click();
      await expect(today.getByRole("checkbox", { name: "Done: Pretend evening walk" })).toBeChecked();
      await expect(page.getByRole("dialog", { name: "What did you do?" })).toHaveCount(0);

      await day(page, "Friday").getByRole("button", { name: "Send the fictional invoice" }).click();
      await expect(page).toHaveURL(/[?&]open=t-fri/);
      await page.goBack();

      const panel = page.getByRole("tabpanel", { name: "This week" });
      await panel.getByRole("button", { name: "Next week" }).click();
      await expect(panel.getByRole("heading", { level: 2, name: /Next week/ })).toBeVisible();
      await expect(day(page, "Wednesday, today")).toHaveCount(0);
      await panel.getByRole("button", { name: "Previous week" }).click();
      await panel.getByRole("button", { name: "Previous week" }).click();
      await expect(panel.getByRole("heading", { level: 2, name: /Last week/ })).toBeVisible();
      await panel.getByRole("button", { name: "Back to this week" }).click();
      await expect(day(page, "Wednesday, today")).toBeVisible();
    });

    test("Habits: today's (ticking) and other days', with days, tiles and the month count", async ({ page }) => {
      await open(page, width);
      await page.getByRole("tab", { name: "Habits" }).click();
      const todays = page.getByRole("list", { name: "Today", exact: true });
      const others = page.getByRole("list", { name: "Other days this week" });
      await expect(todays.getByText("Pretend evening walk")).toBeVisible();
      await expect(todays.getByText("every day")).toBeVisible();
      await expect(todays.getByText("1 of 30 this month")).toBeVisible();
      await expect(others.getByText("Pretend sketch practice")).toBeVisible();
      await expect(others.getByText("Tuesdays and Thursdays")).toBeVisible();
      await expect(others.getByRole("checkbox")).toHaveCount(0);
      await todays.getByRole("checkbox", { name: "Mark done: Pretend evening walk" }).click();
      await expect(todays.getByText("Done for today")).toBeVisible();
      await expect(todays.getByText("2 of 30 this month")).toBeVisible();
      await expect(page.getByRole("link", { name: "Manage repeats" })).toHaveAttribute("href", "/repeating");
      await noSideways(page);
      await shoot(page, `home-tabs-habits-${width}`);
    });
  });
}

test("at 1280x800, Today with the tabs is no taller than with the old title, and a light day needs no scroll", async ({ page }) => {
  await open(page, 1280, 800, WEEK.filter((r) => ["t-today", "t-thu", "h-walk"].includes(r.id as string)));
  await expect(page.getByText("Post the pretend letter")).toBeVisible();
  await expect(page.getByRole("region", { name: "Today's routine" })).toBeVisible();
  const tall = () => page.evaluate(() => document.documentElement.scrollHeight);
  const withTabs = await tall();
  expect(withTabs).toBeLessThanOrEqual(800);
  // The old Home: the "Today" title where the tabs are.
  await page.addStyleTag({
    content: `.today-panel > .home-tabs { display: none !important; }
      .today-panel > h1.visually-hidden { position: static !important; width: auto !important; height: auto !important;
        margin: 0 0 24px !important; clip: auto !important; overflow: visible !important; white-space: normal !important; }`,
  });
  const withTitle = await tall();
  expect(withTabs).toBeLessThanOrEqual(withTitle);
});
