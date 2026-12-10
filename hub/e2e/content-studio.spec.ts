import { expect, test, type Page } from "@playwright/test";

/* The content studio (Esme, 10 Dec 2026: the claude.ai Reel Lab board's look, sections and
   navigation in Content) in a real browser at the phone's 390 and the Mac's 1280: the four spaces
   and their sub-tabs (remembered per space, in the URL); Today; Projects (a shot list edited,
   reordered, ticked, deleted on a second tap, a shot from the bank, all surviving a reload);
   results on a card and the Results view; Creators on the Mac (a fake bridge serving made-up
   catalogues and a sprite) and off it; Visual inspo with a picture of her own added (this device
   only); the Coach's links; the Modern relics look scoped to Content (the bundled fonts in use, the
   rest of the app untouched); nothing scrolls sideways; every button at least 44px tall. The clock
   is fixed at 10:00 on Thursday 10 December 2026. All data is made up. SHOTS_DIR saves screenshots. */

type Row = Record<string, unknown>;
const DAY = "2026-12-10";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

const card = (id: string, title: string, extra: Row = {}): Row => ({ id, kind: "card", status: "on", title, stage: "idea", createdAt: "2026-12-01", ...extra });

const LAB: Row = {
  id: "reellab", kind: "reellab", createdAt: DAY, importedAt: DAY, exportedAt: "2026-12-10T09:00:00Z", boardUrl: "https://example.com/pretend-board", briefs: [], picks: [],
  series: ["Pretend phone series"],
  style: { name: "Pretend relics", line: "A pretend italic line", palette: [{ name: "Pretend parchment", hex: "#efebe0" }, { name: "Pretend oxblood", hex: "#5a1d22" }] },
  playbook: { sections: [{ id: "s", title: "Pretend", rules: [{ rule: "Pretend tip of the day" }] }] },
  shotbank: { lead: "Pretend shots from pretend builds", stages: [{ id: "hook", name: "Pretend hooks", shots: [{ name: "Pretend dial macro", how: "Pretend low and close", light: "Pretend window", length: "2", refs: [{ code: "PRETEND01", account: "pretend_maker" }] }] }] },
};

const CARDS: Row[] = [
  LAB,
  card("ep1", "Pretend phone · 01", { series: "Pretend phone series", postDate: "2026-12-15", hook: "Pretend hook", shots: [{ id: "a", shot: "Pretend first shot" }, { id: "b", shot: "Pretend second shot" }] }),
  card("ep2", "Pretend phone · 02", { series: "Pretend phone series" }),
  card("went", "Pretend posted reel", { stage: "posted", postDate: "2026-12-08", postedOn: "2026-12-08", format: "Pretend build", series: "Pretend phone series", sound: "Pretend voice" }),
];

async function seed(page: Page, rows: Row[]) {
  await page.evaluate(async (rs) => {
    const db: IDBDatabase = await new Promise((res, rej) => {
      const r = indexedDB.open("life-hub");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(["content"], "readwrite");
      for (const r of rs) tx.objectStore("content").put(r);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  }, rows);
}

async function open(page: Page, width: number, path: string) {
  await page.clock.setFixedTime(new Date(`${DAY}T10:00:00`));
  await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
  await page.goto("/");
  await expect(page.getByRole("tablist", { name: "Home" })).toBeVisible();
  await seed(page, CARDS);
  await page.goto(path);
  await expect(page.getByRole("tablist", { name: "Content spaces" })).toBeVisible();
}

async function goTab(page: Page, space: string, tab?: string) {
  await page.getByRole("tablist", { name: "Content spaces" }).getByRole("tab", { name: space }).click();
  if (tab) await page.getByRole("tablist", { name: `${space} tabs` }).getByRole("tab", { name: tab }).click();
}

const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

/** Every visible button and tab in Content is at least 44px tall (or wide, for icon buttons, both). */
async function targets44(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".cs button, .cs a.cs-btn")]
      .filter((b) => b.offsetParent !== null)
      .map((b) => ({ t: b.getAttribute("aria-label") ?? b.textContent ?? "", h: b.getBoundingClientRect().height }))
      .filter((b) => b.h < 43.5),
  );
  expect(small).toEqual([]);
}

async function onMac(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { webkit?: unknown }).webkit = {
      messageHandlers: {
        esmeworldReelLab: {
          postMessage: async (m: { action: string }) =>
            m.action === "status" ? { root: "~/Pretend/video-library", found: true, exportedAt: "2026-12-10T09:00:00Z" } : { root: "~/Pretend/video-library" },
        },
      },
    };
  });
  const catalogues = {
    tile: [96, 170, 10, 10],
    creators: {
      pretend_maker: {
        reels: [
          { code: "PRETENDa01", date: "2026-11-01", views: 52000, likes: 3000, caption: "Pretend lamp build", sprite: [0, 0] },
          { code: "PRETENDa02", date: "2026-06-10", views: 9000, caption: "Pretend tiny phone", sprite: [0, 1], analysed: true, t2: { description: "Pretend description", why_it_works: ["Pretend why"], shotlist: [{ t: "0-2", shot: "Pretend shot", framing: "macro" }] } },
        ],
      },
      pretend_other: { reels: [{ code: "PRETENDb01", date: "2026-10-01", views: 700, caption: "Pretend other", sprite: [0, 0] }] },
    },
  };
  await page.route("**/reel-lab-files/creators/catalogues.json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(catalogues) }));
  await page.route("**/reel-lab-files/creators/*.jpg", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
  await page.route("**/reel-lab-files/inspo.json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ version: 1, exportedAt: "x", pins: [{ id: "pm1", file: "pin_m1.jpg", mood: true }] }) }));
  await page.route("**/reel-lab-files/inspo/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
}

for (const width of [390, 1280]) {
  test.describe(`Content studio at ${width}px`, () => {
    test("the four spaces and their sub-tabs; Today; the look is Content's only; 44px targets", async ({ page }) => {
      const external: string[] = [];
      page.on("request", (r) => {
        if (!/^https?:\/\/(127\.0\.0\.1|localhost)/.test(r.url()) && !r.url().startsWith("data:")) external.push(r.url());
      });
      await open(page, width, "/area/content");
      await expect(page.getByRole("tablist", { name: "Content spaces" }).getByRole("tab")).toHaveText(["Today", "Make", "Study", "Guide"]);
      await expect(page.getByText("Thursday 10 December")).toBeVisible();
      await expect(page.getByText("A pretend italic line").first()).toBeVisible();
      await expect(page.getByRole("region", { name: "Next to film" })).toContainText("Pretend phone · 01");
      await expect(page.getByRole("region", { name: "Next to film" })).toContainText("0 of 2 shots filmed");
      await expect(page.getByRole("region", { name: "This week" })).toContainText("Pretend posted reel");
      await expect(page.getByRole("region", { name: "From your playbook" })).toContainText("Pretend tip of the day");
      // The look: the bundled fonts in use, parchment behind Content, the rest of the app as it was.
      await expect(page.locator("h1.cs-title")).toHaveCSS("font-family", /UnifrakturMaguntia/);
      await expect(page.locator(".cs-tddate")).toHaveCSS("font-family", /UnifrakturMaguntia/);
      await expect(page.locator(".cs-spacerow button").first()).toHaveCSS("font-family", /Cormorant SC/);
      await expect.poll(() => page.evaluate(() => document.fonts.check('46px "UnifrakturMaguntia"'))).toBe(true);
      await expect(page.locator(".cs")).toHaveCSS("background-color", "rgb(239, 235, 224)");
      await noSideways(page);
      await targets44(page);
      await shoot(page, `studio-today-${width}`);

      await goTab(page, "Make");
      await expect(page.getByRole("tablist", { name: "Make tabs" }).getByRole("tab")).toHaveText(["Planner", "Posting schedule", "Projects"]);
      await page.getByRole("tablist", { name: "Make tabs" }).getByRole("tab", { name: "Projects" }).click();
      await expect(page).toHaveURL(/tab=projects/);
      await goTab(page, "Study");
      await expect(page.getByRole("tablist", { name: "Study tabs" }).getByRole("tab")).toHaveText(["Reel library", "Creators", "Visual inspo"]);
      await goTab(page, "Make");
      await expect(page.getByRole("tab", { name: "Projects" })).toHaveAttribute("aria-selected", "true");
      await goTab(page, "Guide");
      await expect(page.getByRole("tablist", { name: "Guide tabs" }).getByRole("tab")).toHaveText(["Creator advice", "Style", "Coach"]);
      await noSideways(page);

      // Another area keeps its own look.
      await page.goto("/");
      await expect(page.getByRole("tablist", { name: "Home" })).toBeVisible();
      expect(await page.locator(".cs").count()).toBe(0);
      expect(await page.evaluate(() => getComputedStyle(document.querySelector("h1")!).fontFamily)).not.toMatch(/Unifraktur|Caslon|Cormorant/);
      expect(external).toEqual([]);
    });

    test("Projects: edit a shot list (type, tick, reorder, delete on a second tap, a bank shot); it survives a reload", async ({ page }) => {
      await open(page, width, "/area/content?tab=today");
      await page.getByRole("region", { name: "Next to film" }).getByRole("button", { name: "Open shot list" }).click();
      await expect(page).toHaveURL(/tab=projects.*ep=ep1/);
      await expect(page.getByRole("heading", { name: "Pretend phone · 01", level: 2 })).toBeVisible();
      await page.getByRole("textbox", { name: "Light, shot 1" }).fill("Pretend lamp");
      await page.getByRole("textbox", { name: "Light, shot 1" }).blur();
      await page.getByRole("checkbox", { name: "Filmed: shot 2" }).click();
      await expect(page.getByText("1 of 2 shots filmed")).toBeVisible();
      await page.getByRole("button", { name: "+ Add shot" }).click();
      await page.getByRole("textbox", { name: "Shot, shot 3" }).fill("Pretend third shot");
      await page.getByRole("textbox", { name: "Shot, shot 3" }).blur();
      await page.getByRole("button", { name: "Move shot 3 up" }).click();
      await expect(page.getByRole("textbox", { name: "Shot, shot 2" })).toHaveValue("Pretend third shot");
      await page.getByRole("button", { name: "Remove shot 1" }).click();
      await expect(page.getByRole("textbox", { name: "Shot, shot 1" })).toHaveValue("Pretend first shot");
      await page.getByRole("button", { name: "Sure? Remove shot 1" }).click();
      await expect(page.getByRole("textbox", { name: "Shot, shot 1" })).toHaveValue("Pretend third shot");
      const bank = page.getByRole("complementary", { name: "Shot bank" });
      await bank.getByRole("button", { name: "Add to this episode: Pretend dial macro" }).click();
      await expect(page.getByRole("textbox", { name: "Shot, shot 3" })).toHaveValue("Pretend dial macro");
      await expect(page.getByRole("textbox", { name: "Framing / angle, shot 3" })).toHaveValue("Pretend low and close");
      await noSideways(page);
      await targets44(page);
      await shoot(page, `studio-projects-${width}`);
      await page.reload();
      await expect(page.getByRole("textbox", { name: "Shot, shot 1" })).toHaveValue("Pretend third shot");
      await expect(page.getByRole("textbox", { name: "Shot, shot 2" })).toHaveValue("Pretend second shot");
      await expect(page.getByRole("checkbox", { name: "Filmed: shot 2" })).toBeChecked();
      await expect(page.getByRole("textbox", { name: "Shot, shot 3" })).toHaveValue("Pretend dial macro");
    });

    test("Results: logged on the card, shown in the Planner's Results view", async ({ page }) => {
      await open(page, width, "/area/content?tab=board&open=went");
      const panel = page.getByRole("complementary", { name: "Pretend posted reel" });
      await panel.getByRole("textbox", { name: "Views" }).fill("12.4K");
      await panel.getByRole("textbox", { name: "Sends (shares)" }).fill("31");
      await panel.getByRole("textbox", { name: "Skip rate %" }).fill("38");
      await panel.getByRole("textbox", { name: "What I learned" }).fill("Pretend lesson");
      await panel.getByRole("button", { name: "Save" }).click();
      await expect(panel).toHaveCount(0);
      await page.getByRole("button", { name: "Results" }).click();
      await expect(page).toHaveURL(/view=results/);
      await expect(page.getByRole("region", { name: "Every post" })).toContainText("Pretend posted reel");
      await expect(page.getByRole("region", { name: "Every post" })).toContainText("12K");
      await expect(page.getByRole("region", { name: "By format" })).toContainText("Pretend build");
      await expect(page.getByRole("region", { name: "By sound" })).toContainText("2.5");
      await noSideways(page);
      await shoot(page, `studio-results-${width}`);
    });

    test("Creators: off the Mac a note; on the Mac the catalogue with covers, an analysed reel's breakdown", async ({ page }) => {
      await open(page, width, "/area/content?tab=creators");
      await expect(page.getByText("Open on your Mac for pictures.")).toBeVisible();
      await onMac(page);
      await page.reload();
      const grid = page.getByRole("list", { name: "@pretend_maker · 2" });
      await expect(grid.locator(".cs-cover")).toHaveCount(2);
      await expect(grid.locator(".cs-cover").first()).toHaveCSS("background-image", /reel-lab-files\/creators\/pretend_maker-0\.jpg/);
      await expect(page.getByRole("list", { name: "@pretend_maker", exact: true })).toContainText("9.0Kmedian views");
      await noSideways(page);
      await shoot(page, `studio-creators-${width}`);
      await grid.getByRole("button", { name: "Breakdown: @pretend_maker, 2026-06-10" }).click();
      const dlg = page.getByRole("dialog");
      await expect(dlg).toContainText("Pretend description");
      await expect(dlg.getByRole("table")).toContainText("macro");
      await dlg.getByRole("button", { name: "Close" }).click();
      await expect(dlg).toHaveCount(0);
    });

    test("Visual inspo: a picture of her own (this device only), its words, the moodboard", async ({ page }) => {
      await open(page, width, "/area/content?tab=inspo");
      await expect(page.getByText(/stay on this device only/)).toBeVisible();
      await page.locator('.cs-drop input[type="file"]').setInputFiles({ name: "pretend.png", mimeType: "image/png", buffer: PNG });
      const dlg = page.getByRole("dialog", { name: "Picture" });
      await dlg.getByRole("textbox", { name: "Note" }).fill("Pretend window light");
      await dlg.getByRole("checkbox", { name: "On the moodboard" }).check();
      await dlg.getByRole("button", { name: "Save" }).click();
      await expect(dlg).toHaveCount(0);
      await expect(page.getByRole("list", { name: "Wall" })).toContainText("Pretend window light");
      await page.getByRole("button", { name: "♥ Moodboard" }).click();
      await expect(page.getByRole("list", { name: "Mood pins" }).locator("img")).toHaveCount(1);
      await expect(page.locator(".cs-moodname")).toHaveText("Pretend relics");
      await noSideways(page);
      await shoot(page, `studio-moodboard-${width}`);
      await page.reload();
      await expect(page.getByRole("list", { name: "Mood pins" }).locator("img")).toHaveCount(1);
    });

    test("Coach: buttons to claude.ai and the quick asks", async ({ page }) => {
      await open(page, width, "/area/content?tab=coach");
      await expect(page.getByRole("link", { name: "Open the Coach on claude.ai" })).toHaveAttribute("href", "https://example.com/pretend-board");
      await expect(page.getByRole("button", { name: "Copy: Plan my week" })).toBeVisible();
      await noSideways(page);
      await targets44(page);
      await shoot(page, `studio-coach-${width}`);
    });
  });
}
