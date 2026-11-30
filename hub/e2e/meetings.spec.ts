import { expect, test, type Page } from "@playwright/test";

/* Meetings Phase 1 (25 Nov 2026) in a real browser at the Mac's 1280 and the phone's 390: Home's
   Appointments/meetings (time order, where, Join, past ones faded), + Meeting in the side panel,
   the quick add's Meeting chip, This week's timed rows, and Home still fitting 1280x800 on a
   light day. The clock is fixed at 10:00 on Wednesday 25 November 2026. All data is fictional.
   Set SHOTS_DIR to save screenshots. */

type Row = Record<string, unknown>;
const DAY = "2026-11-25";

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function seed(page: Page, stores: Record<string, Row[]>) {
  if (Object.keys(stores).length === 0) return; // nothing to put in (a transaction needs a store)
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

const meeting = (id: string, title: string, extra: Row = {}): Row => ({
  id, title, date: DAY, start: "15:00", how: "in-person", areaId: "admin", status: "on", createdAt: "2026-11-20", ...extra,
});
const todo = (id: string, title: string, extra: Row = {}): Row => ({
  id, kind: "task", title, links: [], areaId: "writing", priority: 2, status: "open", createdAt: "2026-11-01", touchedAt: "2026-11-01", ...extra,
});

const MEETINGS: Row[] = [
  meeting("m-standup", "Pretend stand-up", { start: "09:00", how: "call", link: "https://meet.example.com/standup" }),
  meeting("m-dentist", "Pretend dentist", { start: "15:00", end: "15:45", place: "Pretend Clinic", travelMin: 20 }),
  meeting("m-ana", "Pretend call with Ana", { start: "17:30", how: "call", link: "https://meet.example.com/ana" }),
  meeting("m-thu", "Pretend haircut", { date: "2026-11-26", start: "11:00", place: "Pretend Salon" }),
];

async function open(page: Page, width: number, height = 900, stores: Record<string, Row[]> = { meetings: MEETINGS }) {
  await page.clock.setFixedTime(new Date(`${DAY}T10:00:00`));
  await page.setViewportSize({ width, height });
  await page.goto("/");
  await expect(page.getByRole("tablist", { name: "Home" })).toBeVisible();
  await seed(page, stores);
  await page.reload();
  await expect(page.getByRole("tablist", { name: "Home" })).toBeVisible();
}

const section = (page: Page) => page.getByRole("region", { name: "Appointments/meetings" });
const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test("Home: today's and the next days' meetings in time order, where, Join, leave-by; the past one fades", async ({ page }) => {
      await open(page, width);
      const s = section(page);
      await expect(s.getByRole("button", { name: "Pretend dentist" })).toBeVisible();
      await expect(s.locator(".meeting-open")).toHaveText(["Pretend stand-up", "Pretend dentist", "Pretend call with Ana", "Pretend haircut"]);
      const dentist = s.locator(".meeting-line").nth(1);
      await expect(dentist).toContainText("3:00pm–3:45pm");
      await expect(dentist).toContainText("Pretend Clinic");
      await expect(dentist).toContainText("Leave by 2:35pm");
      await expect(s.getByRole("link", { name: /Join: Pretend call with Ana/ })).toHaveAttribute("href", "https://meet.example.com/ana");
      // 9:00 is over at 10:00: faded, never "missed".
      await expect(s.locator(".meeting-line").first()).toHaveClass(/is-past/);
      await expect(s).not.toContainText(/missed|overdue/i);
      // A meeting starting soon is on screen without scrolling (the design's need).
      const box = await s.boundingBox();
      expect(box!.y).toBeLessThan(await page.evaluate(() => window.innerHeight));
      await noSideways(page);
      await shoot(page, `meetings-home-${width}`);
    });

    test("+ Meeting: the form in the side panel adds a call; it shows on Home", async ({ page }) => {
      await open(page, width, 900, {});
      await section(page).getByRole("button", { name: "+ Meeting" }).click();
      const panel = page.getByRole("complementary", { name: "New meeting" });
      await panel.getByLabel("Title").fill("Pretend catch-up");
      await panel.getByLabel("Starts").fill("16:30");
      await panel.getByLabel("How").selectOption("call");
      await panel.getByLabel("Link").fill("meet.example.com/xyz");
      await shoot(page, `meetings-form-${width}`);
      await panel.getByRole("button", { name: "Add meeting" }).click();
      await expect(panel).toBeHidden();
      await expect(section(page).getByRole("button", { name: "Pretend catch-up" })).toBeVisible();
      await expect(section(page).getByRole("link", { name: /Join/ })).toHaveAttribute("href", "https://meet.example.com/xyz");
      await noSideways(page);
    });

    test("quick add: the Meeting chip, Tomorrow, a time, Return", async ({ page }) => {
      await open(page, width, 900, {});
      await page.getByRole("button", { name: "Add", exact: true }).click();
      const box = page.getByLabel("What's on your mind?");
      await box.fill("Pretend optician");
      await page.getByRole("button", { name: "Meeting", exact: true }).click();
      await page.getByRole("button", { name: "Tomorrow" }).click();
      await page.getByLabel("Time", { exact: true }).fill("09:15");
      await shoot(page, `meetings-quick-${width}`);
      await page.getByRole("button", { name: "Add meeting" }).click();
      await expect(page.getByRole("status")).toHaveText("Added");
      await page.keyboard.press("Escape");
      await expect(section(page).getByRole("button", { name: "Pretend optician" })).toBeVisible();
      await expect(section(page)).toContainText("Tomorrow");
    });

    test("This week: meetings are timed rows in their day, first by time", async ({ page }) => {
      await open(page, width, 900, { meetings: MEETINGS, items: [todo("t-thu", "Sketch the made-up harbour", { due: "2026-11-26" })] });
      await page.getByRole("tab", { name: "This week" }).click();
      const thu = page.getByRole("region", { name: "Thursday", exact: true });
      await expect(thu.locator(".week-list .week-title")).toHaveText(["Pretend haircut", "Sketch the made-up harbour"]);
      await expect(thu.locator(".week-mini").first()).toContainText("11:00am");
      await thu.getByRole("button", { name: /Pretend haircut/ }).click();
      await expect(page.getByRole("complementary", { name: "Pretend haircut" })).toBeVisible();
      await noSideways(page);
      await shoot(page, `meetings-week-${width}`);
    });
  });
}

test("at 1280x800, a light day with the section (empty, then two meetings) needs no scroll", async ({ page }) => {
  const light = [todo("t-today", "Post the pretend letter", { due: DAY }), todo("t-thu", "Sketch the made-up harbour", { pinnedDate: "2026-11-26" })];
  await open(page, 1280, 800, { items: light });
  await expect(page.getByText("Post the pretend letter")).toBeVisible();
  await expect(section(page).getByText("Nothing in the next 3 days")).toBeVisible();
  const tall = () => page.evaluate(() => document.documentElement.scrollHeight);
  expect(await tall()).toBeLessThanOrEqual(800);
  await seed(page, { meetings: MEETINGS.slice(1, 3) });
  await page.reload();
  await expect(section(page).getByRole("button", { name: "Pretend dentist" })).toBeVisible();
  expect(await tall()).toBeLessThanOrEqual(800);
  await shoot(page, "meetings-home-1280x800");
});
