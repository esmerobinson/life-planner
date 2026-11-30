import { expect, test, type Page } from "@playwright/test";

/* "N times a week, any day" (Esme, 16 and 25 Nov 2026), in a real browser at the Mac's 1280 and
   the phone's 390: make a once-a-week habit from Add; it shows "0 of 1 this week" in the area's
   Habits and on Today; tick it and the week is met; the next day it has left Today; next Monday
   it is back. Weeks run Monday to Sunday (app days). All data is fictional. Set SHOTS_DIR to save
   screenshots. */

const WED = "2026-11-25";
const THU = "2026-11-26";
const NEXT_MON = "2026-11-30";

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function noSideways(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

/** The clock at 10am on `day`, then the page reloaded so the app reads it. */
async function at(page: Page, day: string, path: string) {
  await page.clock.setFixedTime(new Date(`${day}T10:00:00`));
  await page.goto(path);
}

const rhythm = (page: Page) => page.getByRole("list", { name: "Rhythm" });

for (const width of [1280, 390]) {
  test.describe(`flexible weekly habits at ${width}px`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 } });

    test("a once-a-week habit: 0 of 1 this week, ticked and met, off Today for the week, back next Monday", async ({ page }) => {
      await at(page, WED, "/area/art");
      await page.getByRole("button", { name: "To-dos", exact: true }).click();
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await page.getByRole("button", { name: "More options" }).click();
      const form = page.locator("form.quick-add");
      await expect(form.getByLabel("Type")).toHaveValue("task");
      await form.getByLabel("Title").fill("Pretend art session");
      await form.getByRole("button", { name: "Times a week, any day" }).click();
      await expect(form.getByRole("button", { name: "Times a week, any day" })).toHaveAttribute("aria-pressed", "true");
      await expect(form.getByLabel("Times a week")).toHaveValue("1");
      await noSideways(page);
      await shoot(page, `flex-add-${width}`);
      await form.getByRole("button", { name: "Add item" }).click();
      await expect(form).toHaveCount(0);

      // The area's Habits: this week's count and the month's sessions.
      const habits = page.getByRole("region", { name: "Habits" });
      await expect(habits.getByText("Pretend art session")).toBeVisible();
      await expect(habits.getByText("0 of 1 this week")).toBeVisible();
      await expect(habits.getByText("0 of 4 this month")).toBeVisible();

      // Today: on the list with its count; tick it and the week is met.
      await at(page, WED, "/");
      await expect(rhythm(page).getByText("Pretend art session")).toBeVisible();
      await expect(rhythm(page).getByText("0 of 1 this week")).toBeVisible();
      await shoot(page, `flex-today-${width}`);
      await rhythm(page).getByRole("checkbox", { name: "Mark done: Pretend art session" }).click();
      await expect(rhythm(page).getByText("Done for today · 1 of 1 this week")).toBeVisible();
      await expect(rhythm(page).getByRole("checkbox", { name: "Done: Pretend art session" })).toBeChecked();
      await noSideways(page);
      await shoot(page, `flex-today-met-${width}`);

      // The next day: off Today for the rest of the week; the area shows it done this week.
      await at(page, THU, "/");
      await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
      await expect(page.getByText("Pretend art session")).toHaveCount(0);
      await at(page, THU, "/area/art");
      await expect(habits.getByText("Done this week · 1 of 1 this week")).toBeVisible();

      // Next Monday: back, with a fresh count.
      await at(page, NEXT_MON, "/");
      await expect(rhythm(page).getByText("Pretend art session")).toBeVisible();
      await expect(rhythm(page).getByText("0 of 1 this week")).toBeVisible();
      await noSideways(page);
      await shoot(page, `flex-next-monday-${width}`);
    });

    test("the side panel changes it to set days and back, keeping its history", async ({ page }) => {
      await at(page, WED, "/");
      await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
      await page.evaluate(async () => {
        const repo = await import(/* @vite-ignore */ "/src/data/repo.ts" as string);
        await repo.createItem(
          { kind: "task", title: "Pretend sketching", areaId: "art", priority: 2, recur: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], perWeek: 1, doneDates: ["2026-11-21"] },
          "2026-11-01",
        );
      });
      await page.goto("/area/art");
      await page.getByRole("button", { name: "Pretend sketching", exact: true }).click();
      const panel = page.getByRole("complementary", { name: "Pretend sketching" });
      await expect(panel.getByText("Repeats once a week, any day · in Art")).toBeVisible();
      await panel.getByRole("button", { name: "Change how it repeats" }).click();
      await panel.getByRole("button", { name: "On these days" }).click();
      await panel.getByRole("checkbox", { name: "sat" }).check();
      await noSideways(page);
      await shoot(page, `flex-panel-change-${width}`);
      await panel.getByRole("button", { name: "Save" }).click();
      await expect(panel.getByText("Repeats Saturdays · in Art")).toBeVisible();
      await panel.getByRole("button", { name: "Change how it repeats" }).click();
      await panel.getByRole("button", { name: "Times a week, any day" }).click();
      await panel.getByLabel("Times a week").selectOption("2");
      await panel.getByRole("button", { name: "Save" }).click();
      await expect(panel.getByText("Repeats twice a week, any day · in Art")).toBeVisible();
      const row = await page.evaluate(async () => {
        const repo = await import(/* @vite-ignore */ "/src/data/repo.ts" as string);
        const it = (await repo.listItems()).find((i: { title: string }) => i.title === "Pretend sketching");
        return { perWeek: it.perWeek, recur: it.recur, doneDates: it.doneDates };
      });
      expect(row).toEqual({ perWeek: 2, recur: ["sat"], doneDates: ["2026-11-21"] });
    });
  });
}
