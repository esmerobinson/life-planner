import { expect, test, type Page } from "@playwright/test";

/* Three asks from Esme, 30 Nov 2026, at the phone's 390 and the Mac's 1280. FICTIONAL data only.
   1. BUG: "the add task thing still doesn't reliably add if I select today from the small box (no
      drop down) and press add". Several in a row: the Today chip stays after Add (only the words
      clear), so every one is pinned to today and on Today; the chips are one choice (No day ·
      Today · Tomorrow), so tapping Today again never turns it off; a chip tapped straight after
      an Add survives that add's save; closing the box clears the kept chip.
   2. A habit linked to a routine step shows in Today's routine instead of Home's Today list;
      "Add a habit to my routine" in Edit routine does it; removing the step brings it back.
   3. A step can be on certain days (M T W T F S S); on other days it doesn't show or count.
   WRITTEN 30 Nov 2026 IN A SESSION THAT COULD NOT LAUNCH A BROWSER: NOT RUN YET.
   Set SHOTS_DIR to save screenshots (the Days row and Add a habit are magenta placeholders). */

const DAY = "2026-11-17"; // a Tuesday
type Row = Record<string, unknown>;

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

async function allRows(page: Page, store: string): Promise<Row[]> {
  return page.evaluate(async (name) => {
    const db: IDBDatabase = await new Promise((res, rej) => {
      const r = indexedDB.open("life-hub");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const rows: Row[] = await new Promise((res) => {
      const g = db.transaction(name).objectStore(name).getAll();
      g.onsuccess = () => res(g.result);
    });
    db.close();
    return rows;
  }, store);
}

const every = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const habit = (id: string, title: string, extra: Row = {}): Row => ({
  id, kind: "task", title, links: [], areaId: "body", priority: 2, status: "open", createdAt: "2026-11-01", touchedAt: "2026-11-01", recur: every, ...extra,
});

async function home(page: Page, width: number, stores: Record<string, Row[]> = {}) {
  await page.clock.setFixedTime(new Date(`${DAY}T10:00:00`));
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Today's routine" })).toBeVisible();
  // The one-time keyword links are done: only the links set here count.
  await seed(page, { prefs: [{ id: "routine-autolinked", updatedAt: 1 }], ...stores });
  await page.reload();
  await expect(page.getByRole("region", { name: "Today's routine" })).toBeVisible();
}

const sheet = (page: Page) => page.getByRole("dialog", { name: "Add" });
const box = (page: Page) => sheet(page).getByRole("textbox", { name: "What's on your mind?" });
const todayList = (page: Page) => page.getByRole("list", { name: "Today", exact: true });
const rhythm = (page: Page) => page.getByRole("list", { name: "Rhythm" });
const routine = (page: Page) => page.getByRole("region", { name: "Today's routine" });
const editSheet = (page: Page) => page.getByRole("dialog", { name: "Edit routine" });
const stepBox = (page: Page, title: string) =>
  editSheet(page).getByRole("listitem").filter({ has: page.locator(`input[type=text][value="${title}"]`) });
async function closeAdd(page: Page, width: number) {
  if (width === 390) await sheet(page).getByRole("button", { name: "Close" }).click();
  else await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
}

for (const width of [390, 1280]) {
  test.describe(`at ${width}px`, () => {
    test("bug: three to-dos in a row with Today tapped once, by Add and by Return: all on Today", async ({ page }) => {
      await home(page, width);
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await sheet(page).getByRole("button", { name: "Today" }).click();
      await box(page).fill("Pretend first errand");
      await sheet(page).getByRole("button", { name: "Add to Inbox" }).click();
      await expect(box(page)).toHaveValue("");
      await expect(sheet(page).getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
      // Straight away, no waiting for the save.
      await page.keyboard.type("Pretend second errand");
      await sheet(page).getByRole("button", { name: "Add to Inbox" }).click();
      await page.keyboard.type("Pretend third errand");
      await page.keyboard.press("Enter");
      await expect(sheet(page).getByRole("status")).toHaveText("Added");
      await shoot(page, `chip-kept-${width}`);
      await closeAdd(page, width);
      for (const t of ["Pretend first errand", "Pretend second errand", "Pretend third errand"]) {
        await expect(todayList(page).getByText(t, { exact: true })).toBeVisible();
      }
      const items = await allRows(page, "items");
      expect(items.filter((i) => String(i.title).startsWith("Pretend")).map((i) => i.pinnedDate)).toEqual([DAY, DAY, DAY]);
      // Opened again: the kept chip has gone.
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await expect(sheet(page).getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "false");
    });

    test("No day · Today · Tomorrow is one choice: Today tapped before every add stays Today; No day clears it", async ({ page }) => {
      await home(page, width);
      await page.getByRole("button", { name: "Add", exact: true }).click();
      for (const t of ["Pretend tapped one", "Pretend tapped two", "Pretend tapped three"]) {
        await sheet(page).getByRole("button", { name: "Today" }).click();
        await expect(sheet(page).getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
        await box(page).fill(t);
        await sheet(page).getByRole("button", { name: "Add to Inbox" }).click();
        await expect(box(page)).toHaveValue("");
      }
      await sheet(page).getByRole("button", { name: "No day" }).click();
      await expect(sheet(page).getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "false");
      await box(page).fill("Pretend no day");
      await box(page).press("Enter");
      await expect(sheet(page).getByRole("status")).toHaveText("Added");
      await shoot(page, `no-day-chip-${width}`);
      await closeAdd(page, width);
      const by = new Map((await allRows(page, "items")).map((i) => [i.title, i.pinnedDate]));
      for (const t of ["Pretend tapped one", "Pretend tapped two", "Pretend tapped three"]) expect(by.get(t)).toBe(DAY);
      expect(by.get("Pretend no day")).toBeUndefined();
    });

    test("bug: type, tap Today, Add, then tap Tomorrow at once for the next: each keeps its day", async ({ page }) => {
      await home(page, width);
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await page.keyboard.type("Pretend today thing");
      await sheet(page).getByRole("button", { name: "Today" }).click();
      await sheet(page).getByRole("button", { name: "Add to Inbox" }).click();
      await sheet(page).getByRole("button", { name: "Tomorrow" }).click(); // while the first may still be saving
      await box(page).fill("Pretend tomorrow thing");
      await box(page).press("Enter");
      await expect(sheet(page).getByRole("button", { name: "Tomorrow" })).toHaveAttribute("aria-pressed", "true");
      await closeAdd(page, width);
      await expect(todayList(page).getByText("Pretend today thing")).toBeVisible();
      await expect(todayList(page).getByText("Pretend tomorrow thing")).toHaveCount(0);
      const by = new Map((await allRows(page, "items")).map((i) => [i.title, i.pinnedDate]));
      expect(by.get("Pretend today thing")).toBe(DAY);
      expect(by.get("Pretend tomorrow thing")).toBe("2026-11-18");
    });

    test("a habit in the routine shows there, not on Today; Add a habit to my routine; removing the step brings it back", async ({ page }) => {
      await home(page, width, {
        items: [habit("h-lift", "Pretend calisthenics", { remindAt: "sunset-90" }), habit("h-breathe", "Pretend breathing practice")],
        prefs: [{ id: "routine-autolinked", updatedAt: 1 }, { id: "routine-step:sbreathe", title: "Pretend breathing practice", order: 20, habitId: "h-breathe" }],
      });
      await expect(rhythm(page).getByText("Pretend calisthenics")).toBeVisible();
      await expect(rhythm(page).getByText("Pretend breathing practice")).toHaveCount(0);
      await expect(routine(page).getByText("0 of 11 today")).toBeVisible();

      await routine(page).getByRole("button", { name: "Edit routine" }).click();
      await editSheet(page).getByRole("combobox", { name: "Add a habit to my routine" }).selectOption({ label: "Pretend calisthenics" });
      await editSheet(page).getByRole("button", { name: "Add habit" }).click();
      await expect(stepBox(page, "Pretend calisthenics")).toHaveCount(1);
      await shoot(page, `routine-add-habit-${width}`);
      await editSheet(page).getByRole("button", { name: "Done" }).click();
      await expect(rhythm(page)).toHaveCount(0);
      await expect(routine(page).getByText("0 of 12 today")).toBeVisible();
      // The new step is last, in the routine's More steps.
      await routine(page).getByText(/More steps/).click();
      await expect(routine(page).getByText("Pretend calisthenics")).toBeVisible();

      // Ticking the step ticks the habit (its own history).
      // A plain click: a ticked step moves into Done, so .check() would look for it where it was.
      await routine(page).getByRole("checkbox", { name: "Mark done: Pretend breathing practice" }).click();
      await expect(routine(page).getByText("1 of 12 today")).toBeVisible();
      // The box shows ticked at once; the save lands just after.
      await expect.poll(async () => (await allRows(page, "items")).find((i) => i.id === "h-breathe")!.doneDates).toEqual([DAY]);

      await routine(page).getByRole("button", { name: "Edit routine" }).click();
      await stepBox(page, "Pretend calisthenics").getByRole("button", { name: "Remove: Pretend calisthenics" }).click();
      await editSheet(page).getByRole("button", { name: "Done" }).click();
      await expect(rhythm(page).getByText("Pretend calisthenics")).toBeVisible();
    });

    test("a step on certain days: off today it doesn't show or count; a linked step follows its habit's days", async ({ page }) => {
      await home(page, width, {
        items: [habit("h-swim", "Pretend swim", { recur: ["mon", "wed", "fri"] })],
        prefs: [{ id: "routine-autolinked", updatedAt: 1 }, { id: "routine-step:sswim", title: "Pretend swim step", order: 20, habitId: "h-swim" }],
      });
      // Tuesday: the swim step follows its habit (Mon, Wed, Fri), so it isn't on today.
      await expect(routine(page).getByText("0 of 10 today")).toBeVisible();
      await routine(page).getByRole("button", { name: "Edit routine" }).click();
      const swim = stepBox(page, "Pretend swim step");
      await expect(swim.getByRole("button", { name: "Habit's days" })).toHaveAttribute("aria-pressed", "true");
      await expect(swim).toContainText("Mondays, Wednesdays and Fridays");
      const bed = stepBox(page, "Bed");
      await bed.getByRole("button", { name: "Certain days" }).click();
      const which = bed.getByRole("group", { name: "Which days" });
      await expect(which.getByRole("button")).toHaveText(["M", "T", "W", "T", "F", "S", "S"]);
      await which.getByRole("button", { name: "Tuesday" }).click();
      await expect(which.getByRole("button", { name: "Tuesday" })).toHaveAttribute("aria-pressed", "false");
      await shoot(page, `routine-days-${width}`);
      // No sideways scroll in the sheet at either width.
      const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
      expect(m.sw).toBeLessThanOrEqual(m.w);
      await editSheet(page).getByRole("button", { name: "Done" }).click();
      await expect(routine(page).getByText("0 of 9 today")).toBeVisible();
      const prefs = await allRows(page, "prefs");
      expect(prefs.find((r) => r.id === "routine-step:d10")).toMatchObject({ days: ["mon", "wed", "thu", "fri", "sat", "sun"] });
      // The next day (Wednesday): Bed and the swim step are both on.
      await page.clock.setFixedTime(new Date("2026-11-18T10:00:00"));
      await page.reload();
      await expect(routine(page).getByText("0 of 11 today")).toBeVisible();
    });
  });
}
