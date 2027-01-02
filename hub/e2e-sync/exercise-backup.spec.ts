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

/** "+ Freeform work", as she would. */
async function write(page: Page, day: string, title: string, words: string) {
  const s = page.getByRole("region", { name: "Mental health exercise" });
  await s.getByRole("button", { name: "+ Freeform work" }).click();
  const form = s.getByRole("form", { name: "Freeform work" });
  await form.getByLabel("Day").selectOption({ label: day });
  await form.getByLabel("Title").fill(title);
  await form.getByLabel("What you did").fill(words);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
}
const boxOn = (p: Page) => p.getByRole("region", { name: "Exercise backup for Oliver" });
const daysOf = async () => (JSON.parse((await read()).text).days ?? []) as { date: string; words: string; exercises: unknown[] }[];

test("starts off; once on, her exercises can be read with her browser closed; nothing else, and not once private or off", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  // Three days ago she writes two days' work and "What I learned".
  let page = await ctx.newPage();
  await page.clock.install({ time: Date.now() - 3 * 24 * 60 * 60 * 1000 });
  await page.goto("/sync");
  await signInOnSyncPage(page, URL_, PASS);
  await expect(page.getByText(/^Last synced /)).toBeVisible({ timeout: 30_000 });
  await page.goto("/journal");
  await page.getByLabel("What I learned about BPD or mental health today (optional)").fill("Zorrel learned words");
  await write(page, "Yesterday", "Pretend private notes", "Pretend private words");
  await write(page, "Today", "Pretend skills notes", "Pretend wise mind words");
  await syncNow(page);

  // Off until she turns it on; the box lets her tick any past day private first.
  let box = boxOn(page);
  await expect(box.getByRole("status").first()).toHaveText("Off. There is no copy.");
  expect(await read()).toEqual({ status: 404, text: '{"error":"backup_off"}' });
  const older = await page.evaluate(() => {
    const d = new Date(Date.now() - 27 * 60 * 60 * 1000); // yesterday, by her 3am day
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  await box.getByLabel("Day", { exact: true }).fill(older);
  const tick = box.getByRole("checkbox");
  await tick.click(); // it shows once it is saved
  await expect(tick).toBeChecked();
  const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  expect(m.s).toBeLessThanOrEqual(m.w);
  if (process.env.SHOTS_DIR) await box.screenshot({ path: `${process.env.SHOTS_DIR}/exercise-backup-390.png` });
  await box.getByRole("button", { name: "Turn on" }).click();
  await expect(box.getByRole("button", { name: "Turn off and delete the copy" })).toBeVisible();
  await expect.poll(async () => (await daysOf()).map((d) => d.words), { timeout: 30_000 }).toEqual(["waiting", "private"]);
  expect((await read()).text).not.toMatch(/Pretend|Zorrel/);
  await page.close();

  // Now: the open day's words have gone; the private day's and today's haven't.
  page = await ctx.newPage();
  await page.clock.setSystemTime(Date.now()); // the clock belongs to the whole context
  await page.goto("/journal");
  await write(page, "Today", "Zorrel title for today", "Zorrel words from today");
  await syncNow(page);
  await expect.poll(async () => (await daysOf()).map((d) => d.words), { timeout: 30_000 }).toEqual(["waiting", "shared", "private"]);
  box = boxOn(page);
  await page.reload();
  await expect(box.getByRole("status").first()).toHaveText(/^Last saved /);
  await page.close();
  // Her browser closed: the last copy is still there.
  expect((await daysOf()).map((d) => d.exercises)).toEqual([
    [{ kind: "freeform", title: "Freeform work", answers: [] }],
    [{ kind: "freeform", title: "Pretend skills notes", answers: [{ question: "", answer: "Pretend wise mind words" }] }],
    [{ kind: "freeform", title: "Freeform work", answers: [] }],
  ]);
  expect((await read("?format=text")).text).toContain("Pretend skills notes\n\nPretend wise mind words");
  expect((await read("?format=text")).text).not.toMatch(/Zorrel|private words/);
  expect((await read("", "wrong-key")).status).toBe(401);

  // Off: gone, and a later sync doesn't bring it back; on again: back.
  page = await ctx.newPage();
  box = boxOn(page);
  await page.goto("/sync");
  await box.getByRole("button", { name: "Turn off and delete the copy" }).click();
  await expect(box.getByRole("status").first()).toHaveText("Off. There is no copy.");
  expect(await read()).toEqual({ status: 404, text: '{"error":"backup_off"}' });
  await page.getByRole("button", { name: "Sync now" }).click();
  await page.reload();
  await expect(box.getByRole("status").first()).toHaveText("Off. There is no copy.");
  expect((await read()).status).toBe(404);
  await box.getByRole("button", { name: "Turn on" }).click();
  await expect.poll(async () => (await read()).status, { timeout: 30_000 }).toBe(200);
  await ctx.close();
});
