import { expect, test, type Page } from "@playwright/test";
import { FakeSupabase } from "../src/together/fakeSupabase";
import { pageDate } from "./helpers";

/* Oliver's to-dos in Esmeworld (together/todos.ts; Esme 2026-12-01), in a real browser, against
   a FAKE Together server (made-up address, key, users and words; it never contacts anything
   real): sign in on the Sync page; a to-do Oliver gave her comes into her Inbox marked "From
   Oliver" with its due date; ticking it here marks it done in Together; one done in Together is
   ticked off here; one he deletes is archived here. Her own to-dos never go. The look is a
   placeholder. Set SHOTS_DIR to save screenshots.
   Written 2 Dec 2026 without a browser to run it in: NOT RUN yet. */

const ME = "00000000-0000-4000-8000-0000000000e5";
const PARTNER = "00000000-0000-4000-8000-0000000000b0";
const COUPLE = "00000000-0000-4000-8000-00000000c0c0";
const EMAIL = "esme-pretend@example.test";
const PASSWORD = "pretend-together-password-7";
const T1 = "00000000-0000-4000-8000-0000000a0001";
const T2 = "00000000-0000-4000-8000-0000000a0002";

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, authorization, content-type, prefer",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
};

/** Every request to the fake Together address is answered by the in-memory fake. */
async function routeFake(page: Page): Promise<FakeSupabase> {
  const fake = new FakeSupabase();
  fake.addUser(EMAIL, PASSWORD, ME, COUPLE);
  fake.addUser("partner-pretend@example.test", "pretend-partner-password", PARTNER, COUPLE);
  fake.addChallenge({ id: "bpd-research", couple_id: COUPLE, name: "BPD research", for_user: ME });
  await page.route(`${fake.url}/**`, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const res = await fake.fetch(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined });
    return route.fulfill({ status: res.status, headers: { ...CORS, "Content-Type": "application/json" }, body: await res.text() });
  });
  return fake;
}

async function noSidewaysScroll(page: Page) {
  const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  expect(m.s).toBeLessThanOrEqual(m.w);
}

const items = (page: Page) =>
  page.evaluate(async () => {
    const { db } = await import(/* @vite-ignore */ "/src/data/db.ts" as string);
    return (await db.items.toArray()) as { title: string; status: string; together?: { id: string }; due?: string }[];
  });

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("Oliver's to-do comes into her Inbox marked From Oliver; ticks go both ways; one he deletes goes to her Bin", async ({ page }) => {
      test.setTimeout(120_000);
      const fake = await routeFake(page);
      const now = new Date();
      await page.clock.setFixedTime(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0));
      await page.goto("/");
      await expect(page.getByText("Nothing planned for today.").first()).toBeVisible();
      const day = await pageDate(page);
      fake.now = () => Date.now();
      // Made yesterday (the page's clock is fixed at 10:00; a later created_at would read as scheduled).
      const made = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
      // Two to-dos he gives her (one due today, so it is on Today with a tick box), and one of her own.
      fake.giveTodo({ id: T1, couple_id: COUPLE, owner_id: ME, created_by: PARTNER, title: "Pretend: book the boiler check", due_date: day, created_at: made });
      fake.giveTodo({ id: T2, couple_id: COUPLE, owner_id: ME, created_by: PARTNER, title: "Pretend: return the library book", created_at: made });
      await page.evaluate(async (d) => {
        const { db } = await import(/* @vite-ignore */ "/src/data/db.ts" as string);
        await db.items.put({ id: "pretend-own", kind: "task", title: "Pretend own to-do that never goes", links: [], areaId: "admin", priority: 2, status: "open", createdAt: d, touchedAt: d });
      }, day);

      // Sign in to the fake Together on the Sync page; Send now reads his to-dos.
      await page.goto("/sync");
      const box = page.getByRole("region", { name: "Together" });
      await box.getByLabel("Together address").fill(fake.url);
      await box.getByLabel("Together anon key").fill(fake.anonKey);
      await box.getByLabel("Together email").fill(EMAIL);
      await box.getByLabel("Together password").fill(PASSWORD);
      await box.getByRole("button", { name: "Sign in" }).click();
      await expect(box.getByText("Copying to Together from this device.")).toBeVisible();
      await expect(box.getByText(/To-dos Oliver gives you in Together come into your Inbox/)).toBeVisible();
      await box.getByRole("button", { name: "Send now" }).click();
      await expect.poll(async () => (await items(page)).filter((i) => i.together).length).toBe(2);
      await noSidewaysScroll(page);
      await shoot(page, `oliver-todos-box-${width}`);

      // In her Inbox, marked From Oliver (placeholder look).
      await page.goto("/inbox");
      const row = page.locator(".inbox-row", { hasText: "Pretend: return the library book" });
      await expect(row.getByText("From Oliver")).toBeVisible();
      await expect(row.locator(".from-together")).toHaveCSS("font-family", /system-ui/);
      await noSidewaysScroll(page);
      await shoot(page, `oliver-todos-inbox-${width}`);

      // Ticked off on Today: done in Together after the next run (Send now here).
      await page.goto("/");
      await page.getByRole("checkbox", { name: "Mark done: Pretend: book the boiler check" }).click();
      await expect.poll(async () => (await items(page)).find((i) => i.together?.id === T1)?.status).toBe("done");
      await page.goto("/sync");
      await box.getByRole("button", { name: "Send now" }).click();
      await expect.poll(() => fake.todos.get(T1)!.done_at).not.toBeNull();
      expect(fake.liveDoneEvents(T1)).toHaveLength(1);

      // Done in Together: ticked off here.
      fake.tickInTogether(T2, ME);
      await box.getByRole("button", { name: "Send now" }).click();
      await expect.poll(async () => (await items(page)).find((i) => i.together?.id === T2)?.status).toBe("done");

      // Deleted in Together: archived here (never deleted).
      fake.editTodo(T1, { deleted_at: new Date().toISOString() });
      await box.getByRole("button", { name: "Send now" }).click();
      await expect.poll(async () => (await items(page)).find((i) => i.together?.id === T1)?.status).toBe("archived");

      // Never made or deleted a to-do there; her own never went.
      expect(fake.todos.size).toBe(2);
      expect(fake.requests.some((r) => r.method === "POST" && new URL(r.url).pathname.endsWith("/todos"))).toBe(false);
      const wire = JSON.stringify(fake.requests.map((r) => ({ url: r.url, body: r.body })));
      expect(wire).not.toContain("Pretend own to-do that never goes");
      await shoot(page, `oliver-todos-after-${width}`);
    });
  });
}
