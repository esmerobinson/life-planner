import { expect, test, type Page } from "@playwright/test";
import { pageDate } from "./helpers";

/* The 2026-11-02 round in a real browser: the Add form's Notes and its defaults from the
   page it opened on, compact strips (See more, hover look), and choosing the Home goals.
   All data is fictional. Set SHOTS_DIR to also save screenshots. */

type Row = Record<string, unknown>;

async function seed(page: Page, items: Row[], goals: Row[]) {
  await page.evaluate(
    async ([is, gs]) => {
      const db: IDBDatabase = await new Promise((res, rej) => {
        const r = indexedDB.open("life-hub");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      await new Promise<void>((res, rej) => {
        const tx = db.transaction(["items", "goals"], "readwrite");
        for (const r of is) tx.objectStore("items").put(r);
        for (const g of gs) tx.objectStore("goals").put(g);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      db.close();
    },
    [items, goals] as const,
  );
}

async function seedWorld(page: Page) {
  await page.goto("/");
  await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
  const today = await pageDate(page, 0);
  const y = today.slice(0, 4);
  const task = (id: string, title: string, extra: Row = {}): Row => ({
    id, kind: "task", title, links: [], areaId: "content", priority: 2, status: "open",
    createdAt: today, touchedAt: today, ...extra,
  });
  await seed(
    page,
    [
      task("c1", "Film the pretend studio tour", { due: await pageDate(page, 3), notes: "Shots: desk, shelves, window" }),
      task("c2", "Edit the imaginary vlog intro", { due: await pageDate(page, -1) }),
      task("c3", "Reply to pretend comments", { pinnedDate: await pageDate(page, 1), tags: ["weekly"] }),
      task("c4", "Plan the fictional newsletter"),
      { ...task("c5", "A series about invented houseplants"), kind: "idea", notes: "Each episode one plant" },
    ],
    [
      { id: "g1", title: "Post twice a week (pretend)", areaId: "content", kind: "practice", monthlyTarget: 8, milestones: [], createdAt: today },
      { id: "g2", title: "Run a pretend 10k", areaId: "body", kind: "finite", deadline: `${y}-12-31`, milestones: [], createdAt: today },
      { id: "g3", title: "Learn pretend watercolour", areaId: "art", kind: "practice", monthlyTarget: 4, milestones: [], createdAt: today },
      { id: "g4", title: "Tidy the fictional files", areaId: "admin", kind: "practice", milestones: [], createdAt: today },
    ],
  );
}

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function sideways(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("compact strips: title and due line, See more, the hover look", async ({ page }) => {
      await seedWorld(page);
      await page.goto("/area/content?tab=todos"); // the area page is the To-dos & ideas tab (content planning)
      const todos = page.getByRole("list", { name: "To-dos" });
      await expect(todos.getByText("Film the pretend studio tour")).toBeVisible();
      await expect(page.getByText("Shots: desk, shelves, window")).toHaveCount(0);
      await expect(page.getByText("#weekly")).toHaveCount(0);
      await expect(page.getByText("Each episode one plant")).toHaveCount(0);
      await expect(todos.getByText(/· 1 day late$/)).toBeVisible();
      await expect(todos.getByRole("button", { name: "See more: Film the pretend studio tour" })).toBeVisible();
      await expect(todos.getByRole("button", { name: "See more: Plan the fictional newsletter" })).toHaveCount(0);
      const strip = todos.getByRole("listitem").filter({ hasText: "Plan the fictional newsletter" });
      expect(await strip.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(239, 235, 224)"); // --row (Content's own since the content studio, 10 Dec 2026: parchment)
      await strip.getByText("Plan the fictional newsletter").hover();
      expect(await strip.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(230, 223, 208)"); // --track (Content's chip)
      // The icon squares keep --panel, so they still stand out from the hovered strip.
      expect(await strip.locator("button.icon").first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(
        "rgb(248, 245, 236)", // --panel (Content's card)
      );
      expect(await strip.evaluate((e) => getComputedStyle(e).cursor)).toBe("pointer");
      expect(
        await strip.locator(".strip-title").evaluate((e) => getComputedStyle(e).textDecorationLine),
      ).toBe("underline");
      expect(await sideways(page)).toBe(true);
      await shoot(page, `area-compact-hover-${width}`);

      await todos.getByRole("button", { name: "See more: Film the pretend studio tour" }).click();
      await expect(page.getByText("Shots: desk, shelves, window")).toBeVisible();
      await shoot(page, `area-see-more-panel-${width}`);
    });

    test("keyboard focus on a strip's title shows the same look", async ({ page }) => {
      await seedWorld(page);
      await page.goto("/area/content?tab=todos"); // the area page is the To-dos & ideas tab (content planning)
      const strip = page.getByRole("list", { name: "To-dos" }).getByRole("listitem").filter({ hasText: "Plan the fictional newsletter" });
      await strip.getByRole("button", { name: "Plan the fictional newsletter", exact: true }).focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      expect(await strip.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(230, 223, 208)"); // --track (Content's chip)
    });

    test("Add from Content › To-dos opens there, with Notes; it saves into Content", async ({ page }) => {
      await seedWorld(page);
      await page.goto("/area/content?tab=todos"); // the area page is the To-dos & ideas tab (content planning)
      await page.getByRole("button", { name: "To-dos", exact: true }).click();
      await page.getByRole("button", { name: "Add", exact: true }).click();
      // The + opens the one-box quick add (2026-11-17); the full form is More options.
      await page.getByRole("button", { name: "More options" }).click();
      const form = page.locator("form.quick-add");
      await expect(form.getByLabel("Type")).toHaveValue("task");
      await expect(form.getByLabel("Area")).toHaveValue("content");
      await form.getByLabel("Title").fill("Storyboard the pretend trailer");
      await form.getByLabel("Notes").fill("Six frames\nend on the logo\nkeep it under a minute");
      const box = form.getByLabel("Notes");
      const h = await box.evaluate((e) => e.getBoundingClientRect().height);
      expect(await box.evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true); // grown, not scrolling
      expect(h).toBeGreaterThan(40);
      expect(await sideways(page)).toBe(true);
      await shoot(page, `add-from-content-todos-${width}`);
      await form.getByRole("button", { name: "Add item" }).click();
      const todos = page.getByRole("list", { name: "To-dos" });
      await expect(todos.getByText("Storyboard the pretend trailer")).toBeVisible();
      await expect(form).toHaveCount(0); // the Add form closes once the item is saved
      await shoot(page, `add-closed-after-add-${width}`);
      await expect(todos.getByRole("button", { name: "See more: Storyboard the pretend trailer" })).toBeVisible();
    });

    // Goals v2: "Show on Home" became Focus (Home shows the focus goals), in the goal's … menu.
    test("a goal's … menu puts it in focus (Home shows the focus goals)", async ({ page }) => {
      await seedWorld(page);
      await page.goto("/goals");
      const strip = page.locator(".gv2-strip").first();
      const title = (await strip.getAttribute("aria-label"))!;
      await strip.getByRole("button", { name: `More for ${title}` }).click();
      await page.getByRole("button", { name: "Focus", exact: true }).click();
      await expect(page.locator("article.gv2-card", { hasText: title })).toBeVisible();
      expect(await sideways(page)).toBe(true);
      await shoot(page, `goal-focus-${width}`);
    });
  });
}

test.describe("Home goals at 1280px", () => {
  test.skip(true, "Goals v2 (30 Nov 2026): Home shows the focus goals and Change focus; see goals-v2.spec.ts");
  test.use({ viewport: { width: 1280, height: 900 } });

  test("Choose goals (the pop-up): tap which show on Home; they show by area, Mind first, then sidebar order", async ({ page }) => {
    await seedWorld(page);
    await page.goto("/");
    const column = page.getByRole("complementary", { name: "Goals this month" });
    // Nothing chosen: the goals with a monthly target, as before.
    await expect(column.getByRole("link", { name: "Post twice a week (pretend)" })).toBeVisible();
    await expect(column.getByRole("link", { name: "Run a pretend 10k" })).toHaveCount(0);
    await column.getByRole("button", { name: "Choose goals" }).click();
    const sheet = page.getByRole("dialog", { name: "Goals on Home" });
    await sheet.getByRole("button", { name: "Run a pretend 10k" }).click();
    await sheet.getByRole("button", { name: "Tidy the fictional files" }).click();
    await sheet.getByRole("button", { name: "Post twice a week (pretend)" }).click();
    await expect(sheet.getByRole("button", { name: "Post twice a week (pretend)" })).toHaveAttribute("aria-pressed", "true");
    await shoot(page, "home-choose-goals-1280");
    await sheet.getByRole("button", { name: "Done" }).click();
    await expect(column.locator(".goal-mini-link")).toHaveText([
      "Tidy the fictional files",
      "Post twice a week (pretend)",
      "Run a pretend 10k",
    ]);
    await expect(column.getByRole("link", { name: "Learn pretend watercolour" })).toHaveCount(0);
    expect(await sideways(page)).toBe(true);
    await shoot(page, "home-chosen-goals-1280");
  });
});
