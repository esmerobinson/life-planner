import { expect, test, type Page } from "@playwright/test";

/* Staying in the app (Esme, 15 Dec 2026: "idk what this open reel lab board is; we don't want to be
   taken out of the app"), at the phone's 390 and the Mac's 1280: no Reel Lab board link; on the Mac
   the Coach and Generate ideas ask the app for its claude.ai panel (the bridge is faked here and
   records what it was asked), off the Mac they are links that say claude.ai; Instagram only as a
   small fallback when the in-app player doesn't load; and deleting briefs ("i should be able to
   delete them"): two taps, gone after a reload and a new import, back with Restore in the Bin.
   Nothing leaves the machine. All data is made up. SHOTS_DIR saves screenshots. */

type Row = Record<string, unknown>;
const DAY = "2026-12-15";
const CLAUDE = "https://claude.ai/project/pretend-reel-lab";

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: false });
}

const BRIEFS = [
  { id: "I-901", title: "Pretend lamp build", status: "scripted", concept: "A pretend lamp, built in 30 seconds." },
  { id: "I-902", title: "Pretend tiny phone", status: "idea" },
];
const LAB: Row = {
  id: "reellab", kind: "reellab", createdAt: DAY, importedAt: DAY, exportedAt: "2026-12-15T07:00:00Z", boardUrl: CLAUDE, briefs: BRIEFS, picks: [],
  library: [{ code: "PRETENDn1", account: "@pretend_maker", premise: "Pretend new lamp build", collection: "making", saved: 0 }],
  playbook: { sections: [{ id: "s1", title: "Pretend section", rules: [{ kind: "do", rule: "Pretend rule", src: "Pretend source", src_url: "https://example.com/pretend-source", ref: "PRETENDn1" }] }] },
};
const POSTED: Row = {
  id: "c-posted", kind: "card", status: "on", title: "Pretend posted", stage: "posted", postedOn: "2026-12-10", views: 1200, sends: 10, createdAt: "2026-12-01",
};
const EXPORT = {
  format: "esmeworld-reellab", version: 1, exportedAt: "2026-12-15T09:00:00Z", boardUrl: CLAUDE, briefs: BRIEFS, picks: [],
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

/** The Mac app's Claude panel bridge, faked: it takes only https://claude.ai/ pages and records them. */
async function onMac(page: Page) {
  await page.addInitScript(() => {
    const asked: unknown[] = [];
    (window as unknown as { panelAsked: unknown[] }).panelAsked = asked;
    (window as unknown as { webkit?: unknown }).webkit = {
      messageHandlers: {
        esmeworldOpenPanel: {
          postMessage: async (m: { url?: string }) => {
            asked.push(m);
            const u = new URL(String(m.url));
            if (u.protocol !== "https:" || u.hostname !== "claude.ai") throw new Error("not allowed");
            return { opened: true };
          },
        },
      },
    };
  });
}

/** Instagram's embed, stubbed: one that answers like the real player, or one that stays silent. */
async function stubInstagram(page: Page, talks: boolean) {
  const script = talks ? `<script>parent.postMessage('{"type":"MEASURE"}', '*')</script>` : "";
  await page.route("https://www.instagram.com/**", (r) =>
    r.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><title>Pretend embed</title><p>Pretend Instagram player</p>${script}` }),
  );
}

async function open(page: Page, width: number, path: string, { mac = false, talks = true } = {}) {
  await page.clock.setFixedTime(new Date(`${DAY}T10:00:00`));
  await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
  await stubInstagram(page, talks);
  if (mac) await onMac(page);
  await page.goto("/");
  await expect(page.getByRole("tablist", { name: "Home" })).toBeVisible();
  await seed(page, [LAB, POSTED]);
  await page.goto(path);
  await expect(page.getByRole("tablist", { name: "Content spaces" })).toBeVisible();
}

/** Requests that left the machine (Instagram's stubbed embed aside). */
function watchExternal(page: Page): string[] {
  const out: string[] = [];
  page.on("request", (r) => {
    const u = r.url();
    if (!/^https?:\/\/(127\.0\.0\.1|localhost)/.test(u) && !u.startsWith("data:") && !u.startsWith("https://www.instagram.com/")) out.push(u);
  });
  return out;
}

const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

const asked = (page: Page) => page.evaluate(() => (window as unknown as { panelAsked: unknown[] }).panelAsked);

for (const width of [390, 1280]) {
  test.describe(`Content stays in the app at ${width}px`, () => {
    test("on the Mac: the Coach, Generate ideas and What's working ask for the in-app panel; no board link", async ({ page }) => {
      const external = watchExternal(page);
      await open(page, width, "/area/content?tab=coach", { mac: true });
      await page.getByRole("button", { name: "Open the Coach" }).click();
      await page.getByRole("button", { name: "Generate ideas" }).click();
      expect(await asked(page)).toEqual([{ url: CLAUDE }, { url: CLAUDE }]);
      await expect(page.locator('a[href*="claude.ai"]')).toHaveCount(0);
      await expect(page.getByText(/open in a panel beside this page/)).toBeVisible();
      await noSideways(page);
      await shoot(page, `inapp-coach-mac-${width}`);

      await page.goto("/area/content?tab=reellab");
      await expect(page.getByRole("list", { name: "Reel library" })).toBeVisible();
      await expect(page.getByRole("link", { name: /Reel Lab board/ })).toHaveCount(0);
      await expect(page.getByText(/Reel Lab board/)).toHaveCount(0);
      await page.locator(".content-actions").getByRole("button", { name: "Open the Coach" }).click();
      expect(await asked(page)).toEqual([{ url: CLAUDE }]);

      await page.goto("/area/content?tab=board&view=results");
      await page.getByRole("button", { name: /What's working for me\?/ }).click();
      // (each page load starts its own record)
      expect(await asked(page)).toEqual([{ url: CLAUDE }]);
      expect(external).toEqual([]);
    });

    test("off the Mac: the Coach buttons are links that say claude.ai and open a new tab", async ({ page }) => {
      await open(page, width, "/area/content?tab=coach");
      const coach = page.getByRole("link", { name: "Open the Coach on claude.ai" });
      await expect(coach).toHaveAttribute("href", CLAUDE);
      await expect(coach).toHaveAttribute("target", "_blank");
      await expect(page.getByRole("link", { name: "Generate ideas on claude.ai" })).toHaveAttribute("target", "_blank");
      await expect(page.getByText(/open claude\.ai in your browser/)).toBeVisible();
      await noSideways(page);
      await shoot(page, `inapp-coach-web-${width}`);
    });

    test("the player: no Instagram link while it plays; a small one when it doesn't load", async ({ page }) => {
      await open(page, width, "/area/content?tab=advice", { talks: false });
      await page.locator(".cs-rule").getByRole("button", { name: /^Watch: / }).click();
      const dlg = page.getByRole("dialog", { name: /Instagram reel/ });
      await expect(dlg.locator("iframe")).toHaveAttribute("src", "https://www.instagram.com/reel/PRETENDn1/embed/");
      await expect(dlg.getByRole("link", { name: /Open on Instagram/ })).toHaveCount(0);
      // Instagram's player never answered: after the wait, the small fallback.
      await expect(dlg.getByRole("link", { name: /Open on Instagram/ })).toHaveAttribute("href", "https://www.instagram.com/reel/PRETENDn1/", { timeout: 15_000 });
      await expect(dlg).toContainText("The player didn't load.");
      await noSideways(page);
      await shoot(page, `inapp-player-fallback-${width}`);
      // The playbook's source stays a small secondary link (allowed).
      await dlg.getByRole("button", { name: "Close" }).click();
      await expect(page.locator(".cs-rule .cs-src a")).toHaveAttribute("href", "https://example.com/pretend-source");
    });

    test("deleting a brief: two taps, gone after a reload and a new import; Restore in the Bin brings it back", async ({ page }) => {
      await open(page, width, "/area/content?tab=reellab");
      await expect(page.getByRole("heading", { name: "Video plans (briefs from Reel Lab)" })).toBeVisible();
      await expect(page.getByText("Full written plans for a single video. Make one a card to put it on your Board.")).toBeVisible();
      const list = page.getByRole("list", { name: "Video plans (briefs from Reel Lab)" });
      await list.getByRole("button", { name: "Delete brief: Pretend lamp build" }).click();
      await expect(list).toContainText("Pretend lamp build");
      await shoot(page, `inapp-brief-sure-${width}`);
      await list.getByRole("button", { name: "Tap again to delete: Pretend lamp build" }).click();
      await expect(list).not.toContainText("Pretend lamp build");
      await expect(list).toContainText("Pretend tiny phone");
      await noSideways(page);

      await page.reload();
      await expect(page.getByRole("list", { name: "Video plans (briefs from Reel Lab)" })).toContainText("Pretend tiny phone");
      await expect(page.getByRole("list", { name: "Video plans (briefs from Reel Lab)" })).not.toContainText("Pretend lamp build");
      await page.locator('input[type="file"]').setInputFiles({ name: "esmeworld-export.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(EXPORT)) });
      await expect(page.getByText(/Imported 1 brief and 0 starred reels/)).toBeVisible();
      await expect(page.getByRole("list", { name: "Video plans (briefs from Reel Lab)" })).not.toContainText("Pretend lamp build");

      await page.goto("/bin");
      const bin = page.getByRole("list", { name: "In the bin" });
      await expect(bin).toContainText("Pretend lamp build");
      await expect(bin).toContainText("Content brief");
      await shoot(page, `inapp-brief-bin-${width}`);
      await bin.getByRole("button", { name: "Restore: Pretend lamp build" }).click();
      await expect(page.getByText("The bin is empty.")).toBeVisible();
      await page.goto("/area/content?tab=reellab");
      await expect(page.getByRole("list", { name: "Video plans (briefs from Reel Lab)" })).toContainText("Pretend lamp build");
    });
  });
}
