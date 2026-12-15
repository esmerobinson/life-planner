import { expect, test, type Page } from "@playwright/test";

/* The content workflow (Esme, 15 Dec 2026) in a real browser at the phone's 390 and the Mac's 1280,
   light and dark: the Reel library in the board's card look (on the Mac: three 9:16 frames, never
   the contact sheet; Reels making by default; Creators a collection), the in-app player (Instagram's
   embed, stubbed here: no request leaves the machine), Today's New saves (triage, a ready card, Plan
   it, Clear all), a Board card made from a reel (premise for a code title, Watch, rename in place),
   the card panel saving as she types, Projects with a planned reel and its reference, Direction with
   the focus note, and Creator advice in the board's look. Every change survives a reload. The clock
   is 10:00 on Tuesday 15 December 2026. All data is made up. SHOTS_DIR saves screenshots. */

type Row = Record<string, unknown>;
const DAY = "2026-12-15";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: false });
}

const card = (id: string, title: string, extra: Row = {}): Row => ({ id, kind: "card", status: "on", title, stage: "idea", createdAt: "2026-12-01", ...extra });

const LIBRARY = [
  { code: "PRETENDn1", account: "@pretend_maker", premise: "Pretend new lamp build with a very long premise that goes on and on so it has to be cut to two lines with an ellipsis", formats: ["Reveal", "Build with me"], hook: "pretend hook line", take: "Do it with a pretend projector", fit: 4, collection: "making", saved: 0, added: "2026-12-14T09:00:00Z" },
  { code: "PRETENDn2", account: "@pretend_other", premise: "Pretend new tiny phone", formats: ["Tested in the wild"], collection: "making", saved: 1, added: "2026-12-15T06:00:00Z" },
  { code: "PRETENDo1", account: "@pretend_maker", premise: "Pretend older save", collection: "making", saved: 2, added: "2026-11-25T09:00:00Z" },
  { code: "PRETENDg1", account: "@pretend_coach", premise: "Pretend advice reel", collection: "guidance", saved: 0, added: "2026-12-15T06:00:00Z" },
  { code: "PRETENDc1", account: "@pretend_creator", premise: "Pretend catalogue reel", collection: "creators", saved: 0 },
  { code: "DfPRETEND9", account: "@pretend_sprites", premise: "Pretend sprite premise", formats: ["Reveal"], collection: "making", saved: 3, added: "2026-11-20T09:00:00Z" },
];

const LAB: Row = {
  id: "reellab", kind: "reellab", createdAt: DAY, importedAt: DAY, exportedAt: "2026-12-15T07:00:00Z", boardUrl: "https://example.com/pretend-board", briefs: [], picks: [],
  series: ["Pretend phone series"],
  style: { name: "Pretend relics", line: "A pretend italic line", palette: [{ name: "Pretend parchment", hex: "#efebe0" }, { name: "Pretend oxblood", hex: "#5a1d22" }] },
  library: LIBRARY,
  playbook: {
    updated: "pretend day",
    north: { title: "Pretend north star", text: "Pretend one line" },
    sections: [
      { id: "game", title: "Pretend game", lead: "Pretend lead", rules: [
        { kind: "do", rule: "Pretend do rule", why: "pretend why", src: "@pretend_coach", src_url: "https://example.com/pretend-source", ref: "PRETENDn1" },
        { kind: "dont", rule: "Pretend don't rule", why: "pretend why not" },
      ] },
      { id: "week", title: "Pretend week", week: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => ({ day, type: "Pretend type", what: "Pretend what" })) },
      { id: "hooks", title: "Pretend hooks", cards: [{ name: "Pretend hook card", text: "Pretend formula", example: "pretend example", ref: "PRETENDn2" }] },
      { id: "table", title: "Pretend table", table: { head: ["Pretend A", "Pretend B", "Pretend C", "Pretend D", "Pretend E"], rows: [["a1", "b1", "c1", "d1", "e1"]] } },
      { id: "saves", title: "Every tip from your Guidance saves (2)", cards: [{ name: "Hooks · @pretend_coach", text: "Pretend hook tip" }, { name: "Lighting · @pretend_coach", text: "Pretend light tip" }] },
    ],
  },
  shotbank: { stages: [{ id: "hook", name: "Pretend hooks", shots: [{ name: "Pretend dial macro", how: "Pretend low and close", refs: [] }] }] },
};

const ROWS: Row[] = [
  LAB,
  card("ep1", "Pretend phone · 01", { series: "Pretend phone series", postDate: "2026-12-17", shots: [{ id: "a", shot: "Pretend first shot" }] }),
  card("went", "Pretend posted reel", { stage: "posted", postDate: "2026-12-08", postedOn: "2026-12-08", format: "Reveal", series: "Pretend phone series", views: 2400 }),
  card("old", "DfPRETEND9 (@pretend_sprites)", { from: { kind: "pick", ref: "DfPRETEND9" }, refs: ["DfPRETEND9"], format: "Reveal", hook: "pretend card hook" }),
];

/** The Mac's reels.json: the same reels with pictures and one deep dive. */
const MAC_REELS = {
  version: 1, exportedAt: "2026-12-15T07:00:00Z", categories: {},
  reels: LIBRARY.map((r) => ({
    ...r,
    account: r.account.slice(1),
    hookLine: r.hook,
    likes: 3200,
    duration: 19.9,
    avgShot: 1.9,
    hookType: "payoff-first",
    images: ["hook", "f1", "f2", "f3", "strip", "sheet"],
    ...(r.code === "PRETENDn1"
      ? { t2: { why_it_works: ["Pretend: the payoff comes first."], script: [{ t: "0.0-2.0", beat: "hook", on_screen: "pretend caption" }], shotlist: [{ t: "0.0-1.5", shot: "Pretend close-up", framing: "pretend hand, window light", action: "pretend turn" }] } }
      : {}),
  })),
};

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

async function contentRow(page: Page, id: string): Promise<Row | undefined> {
  return page.evaluate(async (key) => {
    const db: IDBDatabase = await new Promise((res, rej) => {
      const r = indexedDB.open("life-hub");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const row = await new Promise<unknown>((res, rej) => {
      const g = db.transaction(["content"]).objectStore("content").get(key);
      g.onsuccess = () => res(g.result);
      g.onerror = () => rej(g.error);
    });
    db.close();
    return row as Record<string, unknown> | undefined;
  }, id);
}

/** The Mac app's Reel Lab bridge, reels.json and its pictures; Instagram's embed stubbed. */
async function onMac(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { webkit?: unknown }).webkit = {
      messageHandlers: {
        esmeworldReelLab: {
          postMessage: async (m: { action: string }) =>
            m.action === "status" ? { root: "~/Pretend/video-library", found: true, exportedAt: "2026-12-15T07:00:00Z" } : { root: "~/Pretend/video-library" },
        },
      },
    };
  });
  await page.route("**/reel-lab-files/reels.json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(MAC_REELS) }));
  await page.route("**/reel-lab-files/reels/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
  await page.route("**/reel-lab-files/inspo.json", (r) => r.fulfill({ status: 404, body: "" }));
}

async function stubInstagram(page: Page) {
  await page.route("https://www.instagram.com/**", (r) =>
    r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Pretend embed</title><p>Pretend Instagram player</p><script>parent.postMessage('{\"type\":\"MEASURE\"}', '*')</script>" }),
  );
}

async function open(page: Page, width: number, path: string, { dark = false, mac = false } = {}) {
  await page.clock.setFixedTime(new Date(`${DAY}T10:00:00`));
  await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  await stubInstagram(page);
  if (mac) await onMac(page);
  await page.goto("/");
  await expect(page.getByRole("tablist", { name: "Home" })).toBeVisible();
  await seed(page, ROWS);
  await page.goto(path);
  await expect(page.getByRole("tablist", { name: "Content spaces" })).toBeVisible();
}

const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

/** Every visible button in Content (and the player) is at least 44px tall. */
async function targets44(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".cs button, .cs a.cs-btn, .cs-playerback button")]
      .filter((b) => b.offsetParent !== null)
      .map((b) => ({ t: b.getAttribute("aria-label") ?? b.textContent ?? "", h: b.getBoundingClientRect().height }))
      .filter((b) => b.h < 43.5),
  );
  expect(small).toEqual([]);
}

/** No request leaves the machine (Instagram's embed is stubbed and counted separately). */
function watchExternal(page: Page): string[] {
  const out: string[] = [];
  page.on("request", (r) => {
    const u = r.url();
    if (!/^https?:\/\/(127\.0\.0\.1|localhost)/.test(u) && !u.startsWith("data:") && !u.startsWith("https://www.instagram.com/")) out.push(u);
  });
  return out;
}

for (const width of [390, 1280]) {
  for (const dark of [false, true]) {
    const look = dark ? "dark" : "light";
    test.describe(`Content workflow at ${width}px, ${look}`, () => {
      test("Reel library: the board's card, Reels making by default, Creators a collection; the in-app player and breakdown", async ({ page }) => {
        const external = watchExternal(page);
        await open(page, width, "/area/content?tab=reellab", { dark, mac: true });
        const grid = page.getByRole("list", { name: "Reel library" });
        await expect(grid.getByRole("listitem")).toHaveCount(4);
        await expect(page.getByText("4 reels", { exact: true })).toBeVisible();
        const first = grid.getByRole("listitem").first();
        // Three clean 9:16 frames on film, never the contact sheet.
        const srcs = await first.locator(".cs-film img").evaluateAll((imgs) => imgs.map((i) => i.getAttribute("src")));
        expect(srcs).toEqual(["/reel-lab-files/reels/PRETENDn1/f1.jpg", "/reel-lab-files/reels/PRETENDn1/f2.jpg", "/reel-lab-files/reels/PRETENDn1/f3.jpg"]);
        const frame = await first.locator(".cs-frame").first().boundingBox();
        expect(Math.abs(frame!.height / frame!.width - 16 / 9)).toBeLessThan(0.05);
        await expect(first.getByRole("link", { name: "Open @pretend_maker on Instagram" })).toBeVisible();
        await expect(first).toContainText("3.2K likes · 20s · a cut every 1.9s");
        await expect(first.locator(".cs-tag.is-format").first()).toHaveText("Reveal");
        await expect(first).toContainText("hook: payoff-first");
        await expect(first).toContainText("Take: Do it with a pretend projector");
        await expect(first.getByRole("img", { name: "Fit for you: 4 of 5" })).toBeVisible();
        // The premise: body type, two lines, an ellipsis (clamped), not the display face.
        const premise = first.locator(".cs-premise");
        await expect(premise).not.toHaveCSS("font-family", /Caslon|Unifraktur/);
        const lines = await premise.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
        expect(lines).toBeLessThanOrEqual(2.6);
        await expect(premise).toHaveCSS("-webkit-line-clamp", "2");
        if (dark) await expect(page.locator(".cs")).toHaveCSS("background-color", "rgb(26, 12, 9)");
        await noSideways(page);
        await targets44(page);
        await shoot(page, `workflow-library-${width}-${look}`);

        await page.getByLabel("Collection").selectOption("creators");
        await expect(grid.getByRole("listitem")).toHaveCount(1);
        await expect(grid).toContainText("Pretend catalogue reel");
        await page.getByLabel("Collection").selectOption("making");

        // Open a reel: Instagram's player (no link out while it plays: 15 Dec 2026), then its breakdown.
        await first.getByRole("button", { name: /^Open: Pretend new lamp build/ }).click();
        const panel = page.getByRole("dialog", { name: /Pretend new lamp build/ });
        const player = panel.locator("iframe.cs-player-frame");
        await expect(player).toHaveAttribute("src", "https://www.instagram.com/reel/PRETENDn1/embed/");
        await expect(page.frameLocator("iframe.cs-player-frame").getByText("Pretend Instagram player")).toBeVisible();
        await expect(panel.getByRole("link", { name: /Open on Instagram/ })).toHaveCount(0);
        await expect(panel.getByRole("table", { name: "Script" })).toContainText("pretend caption");
        await expect(panel.getByRole("table", { name: "Shot list" })).toContainText("Pretend close-up");
        await expect(panel).toContainText("Pretend: the payoff comes first.");
        await shoot(page, `workflow-reel-${width}-${look}`);
        await panel.getByRole("button", { name: "Close" }).click();
        expect(external).toEqual([]);
      });
    });
  }

  test.describe(`Content workflow at ${width}px`, () => {
    test("Today › New saves: triage, Make this week → a ready card and Plan it; Clear all; all after a reload", async ({ page }) => {
      await open(page, width, "/area/content?tab=today", { mac: true });
      const inbox = page.getByRole("list", { name: "New saves" });
      await expect(inbox.getByRole("listitem")).toHaveCount(2);
      await expect(inbox.getByRole("listitem").first()).toContainText("Pretend new tiny phone");
      await noSideways(page);
      await targets44(page);
      await shoot(page, `workflow-today-${width}`);
      await inbox.getByRole("button", { name: "Just inspo: Pretend new tiny phone" }).click();
      await expect(inbox.getByRole("listitem")).toHaveCount(1);
      await inbox.getByRole("button", { name: /^Make this week: Pretend new lamp build/ }).click();
      const plan = page.getByRole("list", { name: "Plan it" });
      await expect(plan).toContainText("My version: Pretend new lamp build");
      await expect(plan).toContainText("posts 15 Dec");
      await plan.getByRole("textbox", { name: "My version" }).fill("Pretend: my lamp on my desk");
      await plan.getByRole("combobox", { name: "Project" }).fill("Pretend phone series");
      await plan.getByRole("combobox", { name: "Project" }).blur();
      await expect.poll(async () => (await contentRow(page, "reel-PRETENDn1"))?.mine).toBe("Pretend: my lamp on my desk");
      const ready = await contentRow(page, "reel-PRETENDn1");
      expect(ready).toMatchObject({ series: "Pretend phone series", postDate: DAY, hook: "pretend hook line", refs: ["PRETENDn1"] });
      // Its starting shot list is the reel's deep dive, adapted.
      expect((ready?.shots as Row[])[0]).toMatchObject({ shot: "Pretend close-up", framing: "pretend hand, window light", action: "pretend turn", len: "1.5" });
      await shoot(page, `workflow-planit-${width}`);
      await page.reload();
      await expect(page.getByText(/No new saves/)).toBeVisible();
      expect(await contentRow(page, "triage-PRETENDn2")).toMatchObject({ choice: "inspo" });
    });

    test("Clear all empties New saves, and it stays empty after a reload", async ({ page }) => {
      await open(page, width, "/area/content?tab=today");
      await expect(page.getByRole("list", { name: "New saves" }).getByRole("listitem")).toHaveCount(2);
      await page.getByRole("button", { name: "Clear all" }).click();
      await expect(page.getByText(/No new saves/)).toBeVisible();
      await page.reload();
      await expect(page.getByText(/No new saves/)).toBeVisible();
    });

    test("Board: a card made from a reel reads like a plan; Watch plays in the app; rename in place; the panel saves as she types", async ({ page }) => {
      await open(page, width, "/area/content?tab=board", { mac: true });
      const title = page.getByRole("button", { name: "Pretend sprite premise", exact: true });
      await expect(title).toBeVisible();
      const strip = page.locator("li[data-card='old']");
      await expect(strip).toContainText("Reveal");
      await expect(strip).toContainText("pretend card hook");
      // The thumbnail on a card with room for it (a phone's full-width card); a narrow Board column
      // (1280: six columns) gives the title the whole width instead.
      if (width === 390) await expect(strip.locator(".cs-thumb img")).toHaveAttribute("src", "/reel-lab-files/reels/DfPRETEND9/f1.jpg");
      else await expect(strip.locator(".cs-thumb")).toBeHidden();
      const box = await strip.boundingBox();
      expect(box!.height).toBeLessThan(260);
      await noSideways(page);
      await targets44(page);
      await shoot(page, `workflow-board-${width}`);
      await strip.getByRole("button", { name: "Watch: Pretend sprite premise" }).click();
      const dlg = page.getByRole("dialog", { name: "Instagram reel: Pretend sprite premise" });
      await expect(dlg.locator("iframe")).toHaveAttribute("src", "https://www.instagram.com/reel/DfPRETEND9/embed/");
      await targets44(page);
      await shoot(page, `workflow-player-${width}`);
      await dlg.getByRole("button", { name: "Close" }).click();
      await expect(dlg).toHaveCount(0);

      // Rename in place: ✎, type, Enter.
      await strip.getByRole("button", { name: "Rename: Pretend sprite premise" }).click();
      const field = page.getByRole("textbox", { name: "Title of Pretend sprite premise" });
      await field.fill("My pretend sprite reel");
      await field.press("Enter");
      await expect(page.getByRole("button", { name: "My pretend sprite reel", exact: true })).toBeVisible();

      // The panel: My version, hook and reference reels save as she types (no Done pressed).
      await page.getByRole("button", { name: "My pretend sprite reel", exact: true }).click();
      const panel = page.getByRole("complementary", { name: "My pretend sprite reel" });
      await panel.getByRole("textbox", { name: "My version" }).fill("Pretend: mine, with my sprites");
      await panel.getByRole("textbox", { name: "Hook" }).fill("my own pretend hook");
      await expect(panel.getByRole("status")).toHaveText("Saved");
      await page.reload();
      const again = page.getByRole("complementary", { name: "My pretend sprite reel" });
      await expect(again.getByRole("textbox", { name: "My version" })).toHaveValue("Pretend: mine, with my sprites");
      await expect(again.getByRole("textbox", { name: "Hook" })).toHaveValue("my own pretend hook");
      expect(await contentRow(page, "old")).toMatchObject({ title: "My pretend sprite reel", mine: "Pretend: mine, with my sprites", hook: "my own pretend hook" });
    });

    test("Projects: add a planned reel as an episode; its reference reel beside the shot list", async ({ page }) => {
      await open(page, width, "/area/content?tab=projects", { mac: true });
      await page.getByLabel("Add a planned reel").selectOption("old");
      await expect(page.getByRole("heading", { name: "Pretend sprite premise", level: 2 })).toBeVisible();
      // The episode list names it by its premise too, never by its code.
      await expect(page.getByRole("navigation", { name: "Episodes" })).toContainText("Pretend sprite premise");
      await expect(page.getByRole("navigation", { name: "Episodes" })).not.toContainText("DfPRETEND9");
      const ref = page.locator(".cs-ref");
      await expect(ref).toContainText("Pretend sprite premise");
      await expect(ref.getByRole("button", { name: "Watch: Pretend sprite premise" })).toBeVisible();
      await page.getByRole("textbox", { name: "My version" }).fill("Pretend episode plan");
      await page.getByRole("textbox", { name: "My version" }).blur();
      await noSideways(page);
      await targets44(page);
      await shoot(page, `workflow-projects-${width}`);
      await page.reload();
      await expect(page.getByRole("textbox", { name: "My version" })).toHaveValue("Pretend episode plan");
      expect(await contentRow(page, "old")).toMatchObject({ series: "Pretend phone series" });
    });

    test("Guide › Direction: one calm page; the month's focus saves and survives a reload", async ({ page }) => {
      await open(page, width, "/area/content?tab=direction");
      await expect(page.getByRole("tablist", { name: "Guide tabs" }).getByRole("tab")).toHaveText(["Direction", "Creator advice", "Style", "Coach"]);
      await expect(page.getByRole("region", { name: "Your style" })).toContainText("Pretend relics");
      await expect(page.getByRole("region", { name: "Your series" })).toContainText("Pretend phone series");
      await expect(page.getByRole("region", { name: "This month: December" })).toContainText("Reveal");
      await expect(page.getByRole("region", { name: "Posting rhythm" })).toContainText("of 2");
      await expect(page.getByRole("region", { name: "Results so far" })).toContainText("2.4K views");
      await page.getByRole("textbox", { name: "This month's focus" }).fill("Pretend: finish the phone series");
      await page.getByRole("textbox", { name: "This month's focus" }).blur();
      await noSideways(page);
      await targets44(page);
      await shoot(page, `workflow-direction-${width}`);
      await page.reload();
      await expect(page.getByRole("textbox", { name: "This month's focus" })).toHaveValue("Pretend: finish the phone series");
    });

    for (const dark of [false, true]) {
      test(`Creator advice in the board's look (${dark ? "dark" : "light"})`, async ({ page }) => {
        await open(page, width, "/area/content?tab=advice", { dark });
        const nav = page.getByRole("navigation", { name: "Creator advice sections" });
        await expect(nav.getByRole("link")).toHaveCount(5);
        if (width === 1280) await expect(nav).toHaveCSS("position", "sticky");
        else await expect(nav).toHaveCSS("flex-direction", "row");
        await expect(page.locator(".cs-north")).toContainText("Pretend north star");
        // A dark banner in light and dark alike (the film's colour).
        await expect(page.locator(".cs-north")).toHaveCSS("background-color", dark ? "rgb(14, 6, 5)" : "rgb(41, 16, 12)");
        await expect(page.locator(".cs-rule.is-do")).toHaveCSS("border-left-width", "4px");
        await expect(page.locator(".cs-rule.is-dont")).toHaveCSS("border-left-width", "4px");
        await expect(page.locator(".cs-rule.is-do .cs-why")).toHaveText("pretend why");
        await expect(page.locator(".cs-rule.is-do .cs-src a")).toHaveAttribute("href", "https://example.com/pretend-source");
        const days = page.locator(".cs-weekgrid .cs-wday");
        await expect(days).toHaveCount(7);
        const tops = await days.evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size);
        expect(tops).toBe(width === 1280 ? 1 : 4);
        await expect(page.locator(".cs-hk").first()).toContainText("Pretend formula");
        await expect(page.getByRole("heading", { name: "Hooks (1)" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Lighting (1)" })).toBeVisible();
        await expect(page.locator(".cs-tablewrap table")).toContainText("e1");
        await expect(page.getByRole("link", { name: "Open the Coach" })).toHaveCSS("border-radius", "999px");
        await noSideways(page);
        await targets44(page);
        await shoot(page, `workflow-advice-${width}-${dark ? "dark" : "light"}`);
        // A rule's reel opens the in-app player.
        await page.locator(".cs-rule.is-do").getByRole("button", { name: /^Watch: / }).click();
        await expect(page.getByRole("dialog", { name: /Instagram reel/ }).locator("iframe")).toHaveAttribute("src", "https://www.instagram.com/reel/PRETENDn1/embed/");
      });
    }
  });
}
