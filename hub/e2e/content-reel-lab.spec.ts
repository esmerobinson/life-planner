import { expect, test, type Page } from "@playwright/test";

/* Reel Lab folded into the Content area (3 Dec 2026) in a real browser at the phone's 390 and the
   Mac's 1280: the Reel Lab tab's Reel library off the Mac (the synced text, "Open on your Mac for
   pictures"), search, a star and Plan this surviving a reload; on the Mac (a fake esmeworldReelLab
   bridge and a fake reels.json and pictures served by the test) the pictures; Creator advice; the
   Coach link; an import with the Pretend phone series series' 14 episodes showing together on the Board
   (Series filter and Show by series); nothing scrolls sideways. The clock is fixed at 10:00 on
   Tuesday 1 December 2026. All data is made up.
   First run 4 Dec 2026 (publish-1204); fixed 8 Dec. Set SHOTS_DIR to save screenshots. */

type Row = Record<string, unknown>;
const DAY = "2026-12-01";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: false });
}

const LIBRARY = [
  { code: "FAKEcode01", account: "@pretend_maker", premise: "Pretend tiny phone game", category: "Pretend builds", formats: ["Reveal"], hook: "look at this", take: "Pretend take", collection: "making", saved: 0 },
  { code: "FAKEcode02", account: "@pretend_other", premise: "Pretend lamp at night", category: "Pretend art", collection: "making", saved: 1 },
  ...Array.from({ length: 60 }, (_, i) => ({ code: `FAKEmany${String(i).padStart(2, "0")}`, premise: `Pretend filler reel ${i}`, collection: "making", saved: i + 2 })),
];

const EPISODES = Array.from({ length: 14 }, (_, i) => ({
  id: `ppep${String(i + 1).padStart(2, "0")}pretend`, title: `Pretend episode ${i + 1}`, status: i < 2 ? "Scripted" : "Idea", date: "",
  series: "Pretend phone series", format: "Pretend format", audio: "Pretend sound", hook: `Pretend hook ${i + 1}`, notes: "Pretend notes", refs: ["FAKEcode01"],
}));

const EXPORT = {
  format: "esmeworld-reellab", version: 1, exportedAt: "2026-12-01T09:00:00Z", boardUrl: "https://example.com/pretend-board", briefs: [], picks: [],
  posts: EPISODES, stars: ["FAKEcode02"], series: ["Pretend game series", "Pretend phone series", "Pretend imported series"], library: LIBRARY,
  playbook: {
    updated: "pretend day",
    north: { title: "Pretend north star", text: "Pretend one line" },
    sections: [
      { id: "week", title: "Pretend week", week: [{ day: "Tue", type: "Pretend type", what: "Pretend what" }], rules: [{ kind: "do", rule: "Pretend rule" }] },
      { id: "hooks", title: "Pretend hooks", cards: [{ name: "Pretend hook card", text: "Pretend hook text" }] },
      { id: "table", title: "Pretend table", table: { head: ["Pretend A", "Pretend B"], rows: [["a1", "b1"]] } },
      { id: "saves", title: "Every tip from your Guidance saves (1)", cards: [{ name: "Hooks · @pretend_other", text: "Pretend tip" }] },
    ],
  },
};

const REELS_JSON = {
  version: 1, exportedAt: "2026-12-01T09:00:00Z", categories: { builds: "Pretend builds" },
  reels: [
    { code: "FAKEcode01", url: "https://www.instagram.com/reel/FAKEcode01/", account: "pretend_maker", premise: "Pretend tiny phone game", category: "builds", saved: 0, collection: "making", transcript: "pretend spoken words", images: ["hook", "f1", "f2", "f3", "sheet"] },
    { code: "FAKEcode02", url: "https://www.instagram.com/reel/FAKEcode02/", premise: "Pretend lamp at night", saved: 1, collection: "making", images: ["hook"] },
  ],
};

async function onMac(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { webkit?: unknown }).webkit = {
      messageHandlers: {
        esmeworldReelLab: {
          postMessage: async (m: { action: string }) =>
            m.action === "status" ? { root: "~/Pretend/video-library", found: true, exportedAt: "2026-12-01T09:00:00Z" } : { cancelled: true },
        },
      },
    };
  });
  await page.route("**/reel-lab-files/reels.json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(REELS_JSON) }));
  await page.route("**/reel-lab-files/reels/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
}

async function open(page: Page, width: number, path: string) {
  await page.clock.setFixedTime(new Date(`${DAY}T10:00:00`));
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
  await expect(page.getByRole("tablist", { name: "Content" })).toBeVisible();
}

async function importExport(page: Page, file: Row = EXPORT) {
  await page.getByRole("tab", { name: "Reel Lab" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "esmeworld-export.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  await expect(page.getByText(/14 Planner posts: 14 new cards on the Board\./)).toBeVisible();
}

const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

for (const width of [390, 1280]) {
  test.describe(`Content > Reel Lab at ${width}px`, () => {
    test("off the Mac: the library as text with its note; search; a star and Plan this survive a reload", async ({ page }) => {
      await open(page, width, "/area/content?tab=reellab");
      await importExport(page);
      await expect(page.getByText("Open on your Mac for pictures.")).toBeVisible();
      const grid = page.getByRole("list", { name: "Reel library" });
      await expect(grid.locator("img")).toHaveCount(0);
      // The virtual grid draws only what is near the screen, never all 62.
      expect(await grid.getByRole("button", { name: /^Open: / }).count()).toBeLessThan(62);
      await expect(page.getByRole("button", { name: "Star: Pretend lamp at night" })).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("searchbox", { name: "Search reels" }).fill("tiny phone");
      await expect(page.getByText("1 of 62 reels")).toBeVisible();
      await page.getByRole("button", { name: "Star: Pretend tiny phone game" }).click();
      await page.getByRole("button", { name: "Open: Pretend tiny phone game" }).click();
      const reel = page.getByRole("dialog", { name: "Pretend tiny phone game" });
      await expect(reel).toContainText("Pretend take");
      await noSideways(page);
      await shoot(page, `content-reellab-library-${width}`);
      await reel.getByRole("button", { name: "Plan this: Pretend tiny phone game" }).click();
      await expect(page.getByRole("complementary", { name: "Pretend tiny phone game (@pretend_maker)" })).toContainText("From starred reel FAKEcode01");

      await page.reload();
      await expect(page.getByRole("tablist", { name: "Content" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Star: Pretend tiny phone game" })).toHaveAttribute("aria-pressed", "true");
      // The card Plan this made is still open after the reload (?open= in the URL, as everywhere in the
      // app); on a phone that panel covers the page, so close it (Back there, Close on a computer) first.
      const card = page.getByRole("complementary", { name: "Pretend tiny phone game (@pretend_maker)" });
      await expect(card).toBeVisible();
      await card.getByRole("button", { name: width === 390 ? "Back" : "Close", exact: true }).click();
      await expect(card).toHaveCount(0);
      await page.getByRole("button", { name: "Open: Pretend tiny phone game" }).click();
      const reelAgain = page.getByRole("dialog", { name: "Pretend tiny phone game" });
      await expect(reelAgain.getByRole("button", { name: "On the Board: Pretend tiny phone game" })).toBeVisible();
      // The reel panel is full width on a phone: close it before going to the Board.
      await reelAgain.getByRole("button", { name: "Close", exact: true }).click();
      await page.getByRole("tab", { name: "Board & to-dos" }).click();
      await expect(page.getByRole("region", { name: /^Idea, / }).getByText("Pretend tiny phone game (@pretend_maker)")).toBeVisible();
    });

    test("on the Mac: the pictures come from the Mac app; the reel's frames and transcript", async ({ page }) => {
      await onMac(page);
      await open(page, width, "/area/content?tab=reellab");
      await importExport(page);
      const grid = page.getByRole("list", { name: "Reel library" });
      await expect(grid.locator("img").first()).toHaveAttribute("src", "/reel-lab-files/reels/FAKEcode01/hook.jpg");
      await expect(page.getByText("Open on your Mac for pictures.")).toHaveCount(0);
      await page.getByRole("button", { name: "Open: Pretend tiny phone game" }).click();
      const reel = page.getByRole("dialog", { name: "Pretend tiny phone game" });
      // Its three frames; the contact sheet is a fourth picture, folded away until "Contact sheet" opens.
      await expect(reel.locator(".content-reel-frames img")).toHaveCount(3);
      await expect(reel.locator("img.content-reel-sheet")).toBeHidden();
      await reel.getByText("Contact sheet").click();
      await expect(reel.locator("img.content-reel-sheet")).toBeVisible();
      await reel.getByText("Transcript").click();
      await expect(reel).toContainText("pretend spoken words");
      await noSideways(page);
      await shoot(page, `content-reellab-mac-${width}`);
    });

    test("Creator advice: the playbook's parts; the Coach link opens claude.ai", async ({ page }) => {
      await open(page, width, "/area/content?tab=reellab");
      await importExport(page);
      const coach = page.getByRole("link", { name: "Open the Coach" });
      await expect(coach).toHaveAttribute("href", "https://example.com/pretend-board");
      await expect(coach).toHaveAttribute("target", "_blank");
      await page.getByRole("tab", { name: "Creator advice" }).click();
      await expect(page).toHaveURL(/tab=advice/);
      await expect(page.getByRole("navigation", { name: "Creator advice sections" }).getByRole("link")).toHaveCount(4);
      await expect(page.getByRole("region", { name: "Pretend week" })).toContainText("Tue Pretend type: Pretend what");
      await expect(page.getByRole("region", { name: "Pretend table" }).getByRole("table")).toContainText("a1");
      await expect(page.getByRole("region", { name: "Every tip from your Guidance saves (1)" })).toContainText("Pretend tip");
      await expect(page.getByRole("link", { name: "Open the Coach" })).toBeVisible();
      await noSideways(page);
      await shoot(page, `content-advice-${width}`);
    });

    test("the Pretend phone series series: its 14 episodes come in as cards and show together on the Board", async ({ page }) => {
      await open(page, width, "/area/content?tab=reellab");
      await importExport(page);
      await page.getByRole("tab", { name: "Board & to-dos" }).click();
      await page.getByRole("combobox", { name: /^Series/ }).selectOption("Pretend phone series");
      await expect(page.getByRole("region", { name: /^Idea, 12 cards/ })).toBeVisible();
      await expect(page.getByRole("region", { name: /^Scripted, 2 cards/ })).toBeVisible();
      await page.getByRole("checkbox", { name: "Show by series" }).check();
      const party = page.getByRole("region", { name: "Pretend phone series, 14 cards" });
      await expect(party.getByRole("button", { name: /^Pretend episode / })).toHaveText(Array.from({ length: 14 }, (_, i) => `Pretend episode ${i + 1}`));
      await noSideways(page);
      await shoot(page, `content-series-${width}`);
      await party.getByRole("button", { name: "Pretend episode 1", exact: true }).click();
      const panel = page.getByRole("complementary", { name: "Pretend episode 1" });
      await expect(panel.getByLabel("Series")).toHaveValue("Pretend phone series");
      await expect(panel.getByLabel("Sound")).toHaveValue("Pretend sound");
      await expect(panel.getByLabel("Hook")).toHaveValue("Pretend hook 1");
      await expect(panel.getByRole("link", { name: "FAKEcode01" })).toBeVisible();
    });
  });
}
