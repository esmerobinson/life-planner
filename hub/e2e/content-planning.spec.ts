import { expect, test, type Page } from "@playwright/test";

/* Content planning (1 Dec 2026) in a real browser at the Mac's 1280 and the phone's 390: the Content
   area's tabs (Board, Reel Lab, Posting schedule, To-dos & ideas); the Board's six columns, moving
   a card by drag (1280) and by Move to… (both), setting a post day; the Posting schedule showing the
   same card on that day with the Tue/Fri slots marked; the card's side panel with Remind me to post
   (a "Post: …" to-do on Home's Today on the day); a Reel Lab import and Make it a card; nothing
   scrolls sideways. The clock is fixed at 10:00 on Tuesday 1 December 2026. All data is fictional.
   WRITTEN, NOT RUN in the build session (no browser there). Set SHOTS_DIR to save screenshots. */

type Row = Record<string, unknown>;
const DAY = "2026-12-01";

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function seed(page: Page, stores: Record<string, Row[]>) {
  if (Object.keys(stores).length === 0) return;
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

const card = (id: string, title: string, extra: Row = {}): Row => ({
  id, kind: "card", status: "on", title, stage: "idea", createdAt: "2026-11-20", ...extra,
});

const CARDS: Row[] = [
  card("c-lamp", "Pretend lamp build", { stage: "filmed", postDate: "2026-12-04", postTime: "18:00" }),
  card("c-zine", "Pretend zine flip-through"),
  card("c-late", "Pretend late reel", { stage: "edited", postDate: "2026-11-27" }),
  card("c-went", "Pretend posted reel", { stage: "posted", postDate: "2026-11-24", postedOn: "2026-11-24" }),
];

async function open(page: Page, width: number, path = "/area/content", stores: Record<string, Row[]> = { content: CARDS }) {
  await page.clock.setFixedTime(new Date(`${DAY}T10:00:00`));
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("tablist", { name: "Home" })).toBeVisible();
  await seed(page, stores);
  await page.goto(path);
  await expect(page.getByRole("tablist", { name: "Content" })).toBeVisible();
}

const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
const column = (page: Page, name: string) => page.getByRole("region", { name: new RegExp(`^${name}, `) });

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test("the tabs; the Board's six columns; Move to… moves a card; Add idea; nothing scrolls sideways", async ({ page }) => {
      await open(page, width);
      const tabs = page.getByRole("tablist", { name: "Content" });
      await expect(tabs.getByRole("tab")).toHaveText(["Board", "Reel Lab", "Posting schedule", "To-dos & ideas"]);
      await expect(tabs.getByRole("tab", { name: "Board" })).toHaveAttribute("aria-selected", "true");
      for (const s of ["Idea", "Scripted", "Filmed", "Edited", "Scheduled", "Posted"]) await expect(column(page, s)).toBeVisible();
      await expect(column(page, "Filmed").getByText("Pretend lamp build")).toBeVisible();
      await expect(column(page, "Filmed")).toContainText("Post Fri 4 Dec · 6:00pm");
      await expect(column(page, "Edited")).toContainText("4 days late");
      await noSideways(page);
      await shoot(page, `content-board-${width}`);

      await page.getByRole("button", { name: "Move to: Pretend zine flip-through" }).click();
      await page.getByRole("group", { name: "Move Pretend zine flip-through to" }).getByRole("button", { name: "Scripted" }).click();
      await expect(column(page, "Scripted").getByText("Pretend zine flip-through")).toBeVisible();

      await page.getByRole("textbox", { name: "New card title" }).fill("Pretend new idea");
      await page.getByRole("button", { name: "Add idea" }).click();
      await expect(column(page, "Idea").getByText("Pretend new idea")).toBeVisible();
      await noSideways(page);
    });

    test("a post day set on the Board puts the card on the Posting schedule, on its slot", async ({ page }) => {
      await open(page, width);
      await page.getByRole("button", { name: "Post on: Pretend zine flip-through" }).click();
      await page.getByRole("group", { name: "When to post Pretend zine flip-through" }).getByRole("button", { name: "Tue 1 Dec" }).click();
      await expect(column(page, "Idea")).toContainText("Post Tue 1 Dec");

      await page.getByRole("tab", { name: "Posting schedule" }).click();
      await expect(page).toHaveURL(/tab=schedule/);
      const week = page.getByRole("region", { name: "This week" });
      const tue = week.locator('li.content-day[data-date="2026-12-01"]');
      await expect(tue).toHaveClass(/is-slot/);
      await expect(tue).toContainText("Pretend zine flip-through");
      await expect(tue).toContainText("Posting day");
      await expect(week.locator('li.content-day[data-date="2026-12-04"]')).toContainText("Pretend lamp build");
      await expect(page.getByRole("list", { name: "Not posted yet" })).toContainText("Pretend late reel");
      await expect(page.getByRole("region", { name: "December review" })).toContainText("In the pipe");
      await page.getByText("Posted (1)").click();
      await expect(page.getByRole("list", { name: "Posted" })).toContainText("Pretend posted reel");
      await noSideways(page);
      await shoot(page, `content-schedule-${width}`);
    });

    test("the card's side panel: Remind me to post puts 'Post: …' on Home's Today on the day", async ({ page }) => {
      await open(page, width);
      await page.getByRole("button", { name: "Pretend lamp build", exact: true }).click();
      const panel = page.getByRole("complementary", { name: "Pretend lamp build" });
      await expect(panel).toBeVisible();
      await panel.getByLabel("Post on").fill(DAY);
      await panel.getByRole("checkbox", { name: /Remind me to post/ }).check();
      await expect(panel.getByRole("checkbox", { name: /Remind me to post/ })).toBeChecked();
      await panel.getByRole("textbox", { name: "New to-do for this card" }).fill("Film the pretend lamp");
      await panel.getByRole("button", { name: "Add", exact: true }).click();
      await expect(panel.getByRole("checkbox", { name: "Film the pretend lamp" })).toBeVisible();
      await noSideways(page);
      await shoot(page, `content-panel-${width}`);
      await page.goto("/");
      await expect(page.getByText("Post: Pretend lamp build")).toBeVisible();
    });

    test("Reel Lab: import the export, Make it a card, and it is on the Board", async ({ page }) => {
      await open(page, width, "/area/content?tab=reellab", {});
      await expect(page.getByText("Nothing imported yet.")).toBeVisible();
      const file = {
        format: "esmeworld-reellab", version: 1, exportedAt: "2026-12-01T09:00:00Z", boardUrl: "https://example.com/pretend-board",
        briefs: [{ id: "I-901", title: "Pretend lamp build", status: "scripted", pillar: "Make", effort: "M", targetPost: "2026-12-08", concept: "A pretend lamp." }],
        picks: [{ code: "PRETEND01", url: "https://example.com/reel/PRETEND01", account: "@pretend_maker", premise: "Someone builds a pretend lamp.", fit: 4 }],
      };
      await page.locator('input[type="file"]').setInputFiles({ name: "esmeworld-export.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
      await expect(page.getByText("Imported 1 brief and 1 starred reel.")).toBeVisible();
      await expect(page.getByRole("list", { name: "Briefs" })).toContainText("Target 8 Dec");
      await expect(page.getByRole("list", { name: "Starred reels" })).toContainText("Fit 4/5");
      await noSideways(page);
      await shoot(page, `content-reellab-${width}`);
      await page.getByRole("button", { name: "Make it a card: Pretend lamp build" }).click();
      await expect(page.getByRole("complementary", { name: "Pretend lamp build" })).toContainText("From Reel Lab brief I-901");
      await page.goto("/area/content?tab=board");
      await expect(column(page, "Scripted").getByText("Pretend lamp build")).toBeVisible();
    });

    test("To-dos & ideas is the area page as before", async ({ page }) => {
      await open(page, width, "/area/content?tab=todos", {
        items: [{ id: "t-1", kind: "task", title: "Pretend content to-do", links: [], areaId: "content", priority: 2, status: "open", createdAt: DAY, touchedAt: DAY }],
      });
      await expect(page.getByRole("list", { name: "To-dos" }).getByText("Pretend content to-do")).toBeVisible();
      await noSideways(page);
    });
  });
}

test.describe("at 1280px only", () => {
  test("dragging a card to another column moves it", async ({ page }) => {
    await open(page, 1280);
    await page.getByText("Pretend zine flip-through").dragTo(column(page, "Edited"));
    await expect(column(page, "Edited").getByText("Pretend zine flip-through")).toBeVisible();
  });
});
