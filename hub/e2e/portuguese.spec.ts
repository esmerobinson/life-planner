import { expect, test, type Page } from "@playwright/test";

/* The Portuguese reader (/portuguese) end to end, at computer and phone width: open the fixture
   chapter 2, tap a word, save it, collapse the folder, reload, finish the chapter and see the
   linked habit ticked on Home. Public-domain fixture text and a fictional habit only. Set
   SHOTS_DIR to save screenshots. */

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}

async function noSideways(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

/** After a reload: the text box itself scrolled to paragraph n (its top at the box's top), and
 *  past the time any settling could take, the saved place is still n. */
async function landedAt(page: Page, n: number) {
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => localStorage.getItem("esmeworld.pt.pos.1"))).toBe(String(n));
  await expect(page.locator(".pt-progress")).toContainText(`Paragraph ${n + 1} of`);
  // at the top of the box, or (near the end, where it can't go higher) the box scrolled to its
  // end with the paragraph showing
  const landed = await page.evaluate((n) => {
    const el = document.querySelector(".pt-scroll")!;
    const box = el.getBoundingClientRect();
    const para = document.querySelector(`[data-para="${n}"]`)!.getBoundingClientRect();
    const atTop = Math.abs(para.top - box.top) < 3;
    const atEnd = el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    const showing = para.bottom > box.top + 2 && para.top < box.bottom - 2;
    return { ok: atTop || (atEnd && showing), atTop, atEnd, showing, top: el.scrollTop, max: el.scrollHeight - el.clientHeight };
  }, n);
  expect(landed, JSON.stringify(landed)).toMatchObject({ ok: true });
}

/** A "Portuguese" habit (5 a week, which the page links to by its name) and chapter 1 finished. */
async function seed(page: Page) {
  await page.goto("/");
  await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
  await page.evaluate(async () => {
    const at = (path: string): Promise<any> => import(/* @vite-ignore */ path);
    const repo = await at("/src/data/repo.ts");
    const { db } = await at("/src/data/db.ts");
    await repo.createItem(
      { kind: "task", title: "Portuguese", areaId: "mind", priority: 2, recur: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], perWeek: 5 },
      "2026-11-01",
    );
    await db.prefs.put({ id: "pt:done:1", n: 1, date: "2026-12-02" });
  });
}

for (const width of [1280, 390]) {
  test.describe(`portuguese reader at ${width}px`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 } });

    test("tap, save, collapse, reload, finish, and the habit is ticked on Home", async ({ page }) => {
      await seed(page);
      await page.goto("/portuguese");
      await expect(page.getByText("Chapter 2 of")).toBeVisible();

      // tap a word: the panel (or sheet) explains it
      await page.getByRole("button", { name: "põem", exact: true }).first().click();
      await expect(page.getByText("Why this form here").first()).toBeVisible();
      await noSideways(page);
      await shoot(page, `portuguese-word-${width}`);

      // the details open in a sheet at both widths here (the folder is open at computer width): close it
      await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // save "vexa": the Vocab count shows 1
      await page.getByRole("button", { name: "vexa", exact: true }).first().click();
      await page.getByRole("button", { name: "Save to Vocab" }).click();
      await expect(page.getByRole("button", { name: "Saved ✓" })).toBeVisible();
      await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      const vocab = page.getByRole("navigation", { name: "Portuguese folder" }).getByRole("link", { name: /Vocab/ });
      await expect(vocab).toContainText("1");

      // collapse the folder (computer width; the phone folder is a row of tabs)
      if (width === 1280) {
        await page.getByRole("button", { name: "Collapse the Portuguese folder" }).click();
        await expect(page.getByRole("button", { name: "Expand the Portuguese folder" })).toBeVisible();
      }

      // reload: still saved, still collapsed, reading position restored
      const pos = await page.evaluate(() => localStorage.getItem("esmeworld.pt.pos.2"));
      await page.reload();
      await expect(page.getByText("Chapter 2 of")).toBeVisible();
      if (width === 1280) {
        await expect(page.getByRole("button", { name: "Expand the Portuguese folder" })).toBeVisible();
        await expect(page.getByRole("link", { name: /^Vocab, 1/ })).toBeVisible();
      } else {
        await expect(page.getByRole("navigation", { name: "Portuguese folder" }).getByRole("link", { name: /Vocab/ })).toContainText("1");
      }
      expect(await page.evaluate(() => localStorage.getItem("esmeworld.pt.pos.2"))).toBe(pos);
      await shoot(page, `portuguese-reloaded-${width}`);

      // scroll to the end and finish
      const finish = page.getByRole("button", { name: "Finished chapter" });
      await page.locator(".pt-para").last().scrollIntoViewIfNeeded();
      await finish.scrollIntoViewIfNeeded();
      await finish.click();
      await expect(page.getByRole("button", { name: "Finished ✓" })).toBeVisible();

      // Home: the habit is ticked
      await page.goto("/");
      await expect(page.getByRole("checkbox", { name: "Done: Portuguese" }).first()).toBeChecked();
    });

    test("only the chapter text scrolls: the strip, steps and title stay; the place is kept on reload", async ({ page }) => {
      await page.goto("/portuguese");
      await expect(page.getByText("Chapter 1 of")).toBeVisible();
      const scroller = page.locator(".pt-scroll");
      await expect(page.locator(".pt-body.is-fit")).toBeVisible();
      // the text box is taller inside than it shows: it scrolls on its own
      expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 50)).toBe(true);

      await scroller.hover();
      await page.mouse.wheel(0, 2500);
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(500);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      const inView = async (sel: string) => {
        const box = await page.locator(sel).first().boundingBox();
        return !!box && box.y >= 0 && box.y + box.height <= (page.viewportSize()?.height ?? 0);
      };
      expect(await inView(".pt-strip")).toBe(true);
      expect(await inView(".pt-steps")).toBe(true);
      expect(await inView(".pt-title")).toBe(true);
      await expect(page.locator(".pt-progress")).not.toContainText("Paragraph 1 of");
      await noSideways(page);
      await shoot(page, `portuguese-scrolled-${width}`);

      const saved = await page.evaluate(() => localStorage.getItem("esmeworld.pt.pos.1"));
      expect(Number(saved)).toBeGreaterThan(0);
      await page.reload();
      await expect(page.getByText("Chapter 1 of")).toBeVisible();
      await landedAt(page, Number(saved));

      // a place at the very last paragraph (which can't reach the top of the box) is kept too
      const last = (await page.locator(".pt-para").count()) - 1;
      await page.evaluate((n) => localStorage.setItem("esmeworld.pt.pos.1", String(n)), last);
      await page.reload();
      await expect(page.getByText("Chapter 1 of")).toBeVisible();
      await landedAt(page, last);
      // tapping a word there doesn't move the place
      await page.locator(`[data-para="${last}"] .pt-text button`).first().click();
      await page.waitForTimeout(1500);
      expect(await page.evaluate(() => localStorage.getItem("esmeworld.pt.pos.1"))).toBe(String(last));
    });

    test("a fresh start opens chapter 1; phrases keep their spaces and a word links to its phrase", async ({ page }) => {
      await page.goto("/portuguese");
      await expect(page.getByText("Chapter 1 of")).toBeVisible();
      const para = page.locator(".pt-text").filter({ hasText: "alcunhando-me" });
      // what she sees (innerText follows the layout): spaces inside phrases are there
      const shown = await para.evaluate((el) => (el as HTMLElement).innerText);
      expect(shown).toContain("alcunhando-me Dom Casmurro.");
      expect(shown).toContain("deram curso à alcunha");

      await para.getByRole("button", { name: "Dom", exact: true }).first().click();
      const panel = page.getByRole("dialog");
      await panel.getByRole("button", { name: /Part of the phrase “Dom Casmurro”/ }).click();
      await expect(panel.getByText("TURN OF PHRASE")).toBeVisible();
      await expect(panel.getByText("Lord Sulky", { exact: false })).toBeVisible();
      await noSideways(page);
      await shoot(page, `portuguese-phrase-${width}`);
    });
  });
}
