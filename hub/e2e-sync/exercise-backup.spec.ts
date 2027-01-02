import { expect, test, type Page } from "@playwright/test";
import { signInOnSyncPage } from "../e2e/helpers";

// The exercise backup against the REAL sync server code (wrangler dev, local): she writes Freeform
// work and "What I learned"; her partner's key then reads the Freeform work and nothing else, with
// her browser closed; private and off take it away. Made-up words and keys only (as server.mjs).
// Set SHOTS_DIR to save a screenshot.
const PASS = "e2e-fake-passphrase-not-real-0000";
const READER = "e2e-fake-reader-key-not-real-0000";
const URL_ = `http://127.0.0.1:${Number(process.env.E2E_SYNC_PORT ?? 8790)}`;

const read = async (query = "", key = READER) => {
  const r = await fetch(`${URL_}/v1/exercises${query}`, { headers: { Authorization: `Bearer ${key}` } });
  return { status: r.status, text: await r.text() };
};
const syncNow = async (page: Page) => {
  await page.goto("/sync");
  await page.getByRole("button", { name: "Sync now" }).click();
};

test("her exercises can be read with her browser closed; nothing else, and not once private or off", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  let page = await ctx.newPage();
  await page.goto("/sync");
  await signInOnSyncPage(page, URL_, PASS);
  await expect(page.getByText(/^Last synced /)).toBeVisible({ timeout: 30_000 });

  await page.goto("/journal");
  const s = page.getByRole("region", { name: "Mental health exercise" });
  await s.getByLabel("What I learned about BPD or mental health today (optional)").fill("Zorrel learned words");
  for (const [day, title, words] of [["Yesterday", "Pretend skills notes", "Pretend wise mind words"], ["Today", "Zorrel title for today", "Zorrel words from today"]] as const) {
    await s.getByRole("button", { name: "+ Freeform work" }).click();
    const form = s.getByRole("form", { name: "Freeform work" });
    await form.getByLabel("Day").selectOption({ label: day });
    await form.getByLabel("Title").fill(title);
    await form.getByLabel("What you did").fill(words);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toHaveCount(0);
  }
  await syncNow(page);
  await expect.poll(async () => (await read()).text, { timeout: 30_000 }).toContain("Pretend wise mind words");

  const boxOn = (p: Page) => p.getByRole("region", { name: "Exercise backup for Oliver" });
  let box = boxOn(page);
  await page.reload();
  await expect(box.getByRole("status")).toHaveText(/^Last saved /);
  const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  expect(m.s).toBeLessThanOrEqual(m.w);
  await box.scrollIntoViewIfNeeded();
  if (process.env.SHOTS_DIR) await box.screenshot({ path: `${process.env.SHOTS_DIR}/exercise-backup-390.png` });

  // Her browser closed: the last copy is still there, with today's words held back.
  await page.close();
  const got = JSON.parse((await read()).text);
  expect(got.days.map((d: { words: string }) => d.words)).toEqual(["waiting", "shared"]);
  expect(got.days[0].exercises).toEqual([{ kind: "freeform", title: "Freeform work", answers: [] }]);
  expect((await read()).text).not.toContain("Zorrel");
  expect((await read("?format=text")).text).toContain("Pretend skills notes\n\nPretend wise mind words");
  expect((await read("", "wrong-key")).status).toBe(401);

  // Yesterday ticked private: its words and title go after the next sync.
  page = await ctx.newPage();
  box = boxOn(page);
  await page.goto("/journal");
  const again = page.getByRole("region", { name: "Mental health exercise" });
  await again.getByRole("button", { name: "+ Freeform work" }).click();
  const form = again.getByRole("form", { name: "Freeform work" });
  await form.getByLabel("Day").selectOption({ label: "Yesterday" });
  const tick = form.getByRole("checkbox");
  await tick.click(); // it shows once it is saved
  await expect(tick).toBeChecked();
  await syncNow(page);
  await expect.poll(async () => JSON.parse((await read()).text).days?.[1]?.words, { timeout: 30_000 }).toBe("private");
  expect((await read()).text).not.toMatch(/Pretend/);

  // Off: gone, and a later sync doesn't bring it back; on: back.
  await box.getByRole("button", { name: "Turn off and delete the copy" }).click();
  await expect(box.getByRole("status")).toHaveText("Off. There is no copy.");
  expect(await read()).toEqual({ status: 404, text: '{"error":"backup_off"}' });
  await page.getByRole("button", { name: "Sync now" }).click();
  await page.reload();
  await expect(box.getByRole("status")).toHaveText("Off. There is no copy.");
  expect((await read()).status).toBe(404);
  await box.getByRole("button", { name: "Turn on" }).click();
  await expect.poll(async () => (await read()).status, { timeout: 30_000 }).toBe(200);
  await ctx.close();
});
