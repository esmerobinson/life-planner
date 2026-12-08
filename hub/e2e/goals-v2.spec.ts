import { expect, test, type Page } from "@playwright/test";
import { pageDate } from "./helpers";

/* Goals v2 (goals-redesign design, approved 30 Nov 2026) in a real browser: Layout A "Spotlight and
   shelves" at 1280 and 390, and the page's no-scroll rule at the design's window sizes with 0, 1, 4
   and 4 + 12 goals (design section 9). All data is fictional. Set GOALS_SHOTS to a folder to also
   save screenshots. WRITTEN, NOT YET RUN (the build session could not launch a browser). */

type Row = Record<string, unknown>;
const SHOTS = process.env.GOALS_SHOTS;

async function shoot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Raw rows into IndexedDB (a fresh context per test, so nothing real is touched). */
async function seed(page: Page, items: Row[], goals: Row[], prefs: Row[]) {
  await page.evaluate(
    async ([is, gs, ps]) => {
      const db: IDBDatabase = await new Promise((res, rej) => {
        const r = indexedDB.open("life-hub");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      await new Promise<void>((res, rej) => {
        const tx = db.transaction(["items", "goals", "prefs"], "readwrite");
        for (const r of is) tx.objectStore("items").put(r);
        for (const g of gs) tx.objectStore("goals").put(g);
        for (const p of ps) tx.objectStore("prefs").put(p);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      db.close();
    },
    [items, goals, prefs] as const,
  );
}

const AREAS = ["mind", "writing", "art", "content", "body", "tech", "production", "admin"];

/**
 * A pretend world: `focus` goals in the spotlight (each with a habit, a project and a to-do, an
 * if-then plan, a checkpoint and a dream), `shelf` more goals across the areas, one inactive goal.
 */
async function seedWorld(page: Page, focus: number, shelf: number, setupDone = true) {
  await page.goto("/");
  await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
  const today = await pageDate(page, 0);
  const month = today.slice(0, 7);
  const goals: Row[] = [{ id: "d1", kind: "dream", title: "A pretend dream", why: "Pretend line", areaId: "mind", milestones: [], createdAt: today }];
  const items: Row[] = [];
  const task = (id: string, title: string, extra: Row): Row => ({
    id, kind: "task", title, links: [], areaId: "writing", priority: 2, status: "open", createdAt: `${month}-01`, touchedAt: today, ...extra,
  });
  for (let i = 0; i < focus + shelf; i++) {
    const id = `g${i}`;
    goals.push({
      id, title: `Pretend goal number ${i + 1} with a fairly long title`, areaId: AREAS[i % AREAS.length], kind: "finite",
      deadline: `${Number(today.slice(0, 4)) + 1}-04-19`, milestones: [], createdAt: `${month}-01`,
      ...(i < focus ? {
        focus: i + 1, dreamId: "d1",
        ifThen: [{ id: "p1", if: "the bus is late", then: "read a pretend page" }, { id: "p2", if: "I'm tired", then: "five pretend minutes count" }],
        checkpoints: [{ id: "c1", by: `${Number(today.slice(0, 4)) + 1}-03-31`, target: 3 }],
      } : {}),
    });
    items.push(task(`h${i}`, `Pretend habit for goal ${i + 1}`, { goalId: id, recur: ["mon", "tue", "wed", "thu", "fri"], doneDates: [today], after: "feed the pretend cat" }));
    if (i < focus) {
      items.push(task(`p${i}`, `Pretend project ${i + 1}`, { goalId: id, sessions: [{ id: "s1", doneOn: today }, { id: "s2" }, { id: "s3" }] }));
      for (let t = 0; t < 6; t++) items.push(task(`t${i}-${t}`, `Pretend to-do ${t + 1} for goal ${i + 1}`, { goalId: id }));
    }
  }
  goals.push({ id: "rest", title: "Pretend resting goal", areaId: "art", kind: "practice", active: false, milestones: [], createdAt: today });
  const prefs: Row[] = [
    { id: "goals-v2:start", month },
    // Her goals file is in (setup waits for it, review I3).
    { id: "goals-v2:presets", bin: ["Pretend resting goal"] },
    ...(setupDone ? [{ id: "goals-v2:setup", doneOn: today }] : []),
  ];
  await seed(page, items, goals, prefs);
}

/** The Goals page never scrolls: neither the document nor the page itself runs past the window. */
async function expectNoScroll(page: Page) {
  const m = await page.evaluate(() => {
    const el = document.querySelector(".gv2") as HTMLElement | null;
    const r = el?.getBoundingClientRect();
    return {
      doc: document.scrollingElement!.scrollHeight,
      win: window.innerHeight,
      wide: document.scrollingElement!.scrollWidth,
      winW: window.innerWidth,
      pageBottom: r ? r.bottom : 0,
      pageOverflow: el ? el.scrollHeight - el.clientHeight : 0,
    };
  });
  expect(m.doc, "the document scrolls").toBeLessThanOrEqual(m.win);
  expect(m.wide, "the document scrolls sideways").toBeLessThanOrEqual(m.winW);
  expect(m.pageBottom).toBeLessThanOrEqual(m.win);
  expect(m.pageOverflow, "the Goals page's own content overflows").toBeLessThanOrEqual(1);
  // Review I7: every card's status line (and month bar) is inside its card and visible, never cut off.
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll(".gv2-card")].flatMap((card) => {
      const c = card.getBoundingClientRect();
      return [...card.querySelectorAll(".gv2-status")].filter((s) => {
        const r = s.getBoundingClientRect();
        return r.height === 0 || r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5;
      }).map(() => card.getAttribute("aria-label"));
    }),
  );
  expect(cut, "a card's status line is cut off").toEqual([]);
  // Review I6: the farm nook (phone, bottom left) never covers the last strip.
  const nook = await page.evaluate(() => {
    const n = document.querySelector(".farm-nook.is-phone")?.getBoundingClientRect();
    const strips = [...document.querySelectorAll(".gv2-strip, .gv2-other-all")].map((e) => e.getBoundingClientRect());
    return n ? strips.filter((r) => r.bottom > n.top + 0.5 && r.left < n.right && r.right > n.left).length : 0;
  });
  expect(nook, "the farm nook covers a strip").toBe(0);
}

const SIZES: [number, number][] = [
  [1440, 900], [1280, 800], [1024, 700], [800, 600], [600, 500], [390, 844], [375, 667], [320, 568],
];
const SETS: [string, number, number][] = [["0 goals", 0, 0], ["1 goal", 1, 0], ["4 goals", 4, 0], ["4 + 1 goals", 4, 1], ["4 + 12 goals", 4, 12]];

test.describe("Goals v2: the page never scrolls (design 5.1, 5.2, 9)", () => {
  for (const [w, h] of SIZES) {
    for (const [name, focus, shelf] of SETS) {
      test(`${w}×${h}, ${name}`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        await seedWorld(page, focus, shelf);
        await page.goto("/goals");
        await expect(page.getByRole("heading", { level: 1, name: "Goals" })).toBeAttached();
        if (focus + shelf > 0) await expect(page.locator(".gv2-card, .gv2-strip, .gv2-other-all").first()).toBeVisible();
        await expectNoScroll(page);
        // Text never shrinks to fit: card titles keep their size.
        if (focus > 0) {
          const size = await page.locator(".gv2-band-title").first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
          expect(size).toBeGreaterThanOrEqual(14);
        }
        await shoot(page, `goals-v2-${w}x${h}-${focus + shelf}`);
      });
    }
  }
});

test.describe("Goals v2 at 1280", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("Layout A: four focus cards in slot order, shelves by area (Mind first), Inactive goals (1), + New goal", async ({ page }) => {
    await seedWorld(page, 4, 5);
    await page.goto("/goals");
    const cards = page.locator("article.gv2-card");
    await expect(cards).toHaveCount(4);
    await expect(cards.first()).toHaveAttribute("aria-label", /Pretend goal number 1/);
    // Four full focus cards with long titles at 1280×800 run out of height: the chips row (By, Part
    // of) is design 5.1's third part to go, after the if-then and the checkpoint shrink (publish-1204:
    // hidden here in every real-browser run). So Part of shows exactly while the card keeps its chips;
    // the roomy case is checked in the next test.
    const first = cards.first();
    const dream = first.getByText("Part of: A pretend dream");
    await expect(dream).toHaveCount(1);
    if (Number(await first.getAttribute("data-drop")) < 3) await expect(dream).toBeVisible();
    else await expect(dream).toBeHidden();
    await expect(cards.first().getByText(/On track|A bit behind/)).toBeVisible();
    await expect(page.getByRole("region").first()).toHaveAttribute("aria-label", "Mind");
    await expect(page.getByRole("button", { name: "Inactive goals (1)" })).toBeVisible();
    await expect(page.getByRole("button", { name: "+ New goal" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/in a row/);
    await expectNoScroll(page);
  });

  test("one focus goal (room to spare): its chips show, By and Part of", async ({ page }) => {
    await seedWorld(page, 1, 0);
    await page.goto("/goals");
    const card = page.locator("article.gv2-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Part of: A pretend dream")).toBeVisible();
    await expect(card.locator(".goal-chip", { hasText: /^By / })).toBeVisible();
    await expectNoScroll(page);
  });

  test("the … menu: Done asks about its habits once, then the goal is under Inactive goals → Done", async ({ page }) => {
    await seedWorld(page, 1, 0);
    await page.goto("/goals");
    const card = page.locator("article.gv2-card").first();
    await card.getByRole("button", { name: /^More for / }).click();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await page.getByRole("button", { name: "Keep its habits going" }).click();
    await expect(page.locator("article.gv2-card")).toHaveCount(0);
    await expect(page.getByText(/Goal done/)).toBeVisible();
    await page.getByRole("button", { name: "Inactive goals (2)" }).click();
    const sheet = page.getByRole("dialog", { name: "Inactive goals" });
    await sheet.getByRole("button", { name: "Done (1)" }).click();
    await expect(sheet.getByText(/Pretend goal number 1/)).toBeVisible();
    await expectNoScroll(page);
  });

  test("the goal panel: pills, if-then plans, What feeds it with After I…, Past months", async ({ page }) => {
    await seedWorld(page, 1, 0);
    await page.goto("/goals?open=g0");
    const panel = page.getByRole("complementary", { name: /Pretend goal number 1/ });
    for (const name of ["Done", "Make inactive", "Make it an idea", "Delete"]) await expect(panel.getByRole("button", { name, exact: true })).toBeVisible();
    await expect(panel.getByText("If the bus is late → then I'll read a pretend page")).toBeVisible();
    await expect(panel.getByText(/After I feed the pretend cat…/)).toBeVisible();
    await expect(panel.getByText(/On track in \d of the last 6 months/)).toBeVisible();
  });

  test("the setup sheet opens by itself ONCE (also after a reload) and 'Do this later' leaves Finish setting up", async ({ page }) => {
    await seedWorld(page, 0, 3, false);
    await page.goto("/goals");
    const sheet = page.getByRole("dialog", { name: "Set up your goals" });
    await expect(sheet).toBeVisible();
    await expectNoScroll(page);
    await sheet.getByRole("button", { name: "Do this later" }).click();
    await expect(page.getByRole("button", { name: "Finish setting up" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Finish setting up" })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(sheet).toHaveCount(0);
  });

  test("setup step 2: with the defaults nothing moves (every habit keeps its goal)", async ({ page }) => {
    await seedWorld(page, 0, 3, false);
    await page.goto("/goals");
    const sheet = page.getByRole("dialog", { name: "Set up your goals" });
    await sheet.getByRole("button", { name: "Next" }).click();
    await expect(sheet.getByText("Your habits and projects")).toBeVisible();
    await sheet.getByRole("button", { name: "Next" }).click();
    await expect(sheet.getByText("Choose up to 4 focus goals")).toBeVisible();
    const goalIds = await page.evaluate(async () => {
      const db: IDBDatabase = await new Promise((res) => {
        const r = indexedDB.open("life-hub");
        r.onsuccess = () => res(r.result);
      });
      return new Promise<string[]>((res) => {
        const all = db.transaction("items").objectStore("items").getAll();
        all.onsuccess = () => res((all.result as { id: string; goalId?: string }[]).filter((i) => i.id.startsWith("h")).map((i) => i.goalId ?? ""));
      });
    });
    expect(goalIds).toEqual(["g0", "g1", "g2"]);
  });

  test("Home: the focus goals beside Today, with Change focus", async ({ page }) => {
    await seedWorld(page, 2, 2);
    await page.goto("/");
    const column = page.getByRole("complementary", { name: "Goals this month" });
    await expect(column.locator("li.goal-mini")).toHaveCount(2);
    await expect(column.getByRole("button", { name: "Change focus" })).toBeVisible();
  });

  test("the Dream board: /vision opens it at /dreams; dreams sit above the collage", async ({ page }) => {
    await seedWorld(page, 1, 0);
    await page.goto("/vision");
    await expect(page).toHaveURL(/\/dreams$/);
    await expect(page.getByRole("heading", { level: 1, name: "Dream board" })).toBeVisible();
    await expect(page.getByRole("listitem", { name: "A pretend dream" })).toBeVisible();
  });
});

test.describe("Goals v2 at 390 (phone)", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("focus cards stacked and compact (Next: …), other goals as strips or one 'Other goals (N)'; nothing scrolls", async ({ page }) => {
    await seedWorld(page, 4, 12);
    await page.goto("/goals");
    const cards = page.locator("article.gv2-card.is-phone");
    await expect(cards).toHaveCount(4);
    const boxes = await cards.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
    expect(new Set(boxes.map(Math.round)).size).toBe(1); // one column
    await expect(page.getByRole("button", { name: /^Inactive \(1\)$/ })).toBeVisible();
    await expect(page.locator(".gv2-strips, .gv2-other-all").first()).toBeVisible();
    await expectNoScroll(page);
    await shoot(page, "goals-v2-phone");
  });

  test("tapping a card opens the goal full screen", async ({ page }) => {
    await seedWorld(page, 1, 0);
    await page.goto("/goals");
    await page.locator("article.gv2-card").first().getByRole("link").click();
    await expect(page.locator(".peek.is-full")).toBeVisible();
  });
});
