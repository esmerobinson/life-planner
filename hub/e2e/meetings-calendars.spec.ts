import { expect, test, type Page } from "@playwright/test";

/* Meetings Phase 2 (1 Dec 2026) in a real browser at the Mac's 1280 and the phone's 390: meetings
   from her calendar on Home (cancelled struck through with Keep it; gone asking Still on?), invites
   waiting (Accept, Edit, Dismiss with Undo), the easy add, Open Calendar (a pretend Mac bridge),
   asking for her calendars kindly, and Home at 1280x800 with an invite still needing no scroll.
   Fix round 1: a room name is a call; the easy add keeps names that are weekdays; Private on Due.
   WRITTEN, NOT RUN in the build session (no browser could launch there).
   The clock is fixed at 10:00 on Wednesday 25 November 2026. All data is fictional. */

type Row = Record<string, unknown>;
const DAY = "2026-11-25";
const S1 = "ek-11111111111111111111111111111111";
const S2 = "ek-22222222222222222222222222222222";
const S3 = "ek-33333333333333333333333333333333";
const S4 = "ek-44444444444444444444444444444444";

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

/** A moment on the browser's clock as a calendar copy holds it (computed in the page). */
const src = (id: string, extra: Row = {}): Row => ({
  id, kind: "ek", status: "confirmed", title: "Pretend check-up", calendar: "Pretend Home", myResponse: "accepted", createdAt: DAY, ...extra,
});
const stub = (srcId: string, extra: Row = {}): Row => ({
  id: `m-${srcId}`, src: { table: "meetsrc", id: srcId }, areaId: "admin", status: "on", createdAt: DAY, updatedAt: 1, ...extra,
});

async function local(page: Page, d: number, h: number, m = 0): Promise<string> {
  return page.evaluate(([d, h, m]) => new Date(2026, 10, d!, h!, m!).toISOString().replace(/\.\d{3}Z$/, "Z"), [d, h, m]);
}

async function open(page: Page, width: number, height = 900) {
  await page.clock.setFixedTime(new Date(`${DAY}T10:00:00`));
  await page.setViewportSize({ width, height });
  await page.goto("/");
  await expect(page.getByRole("tablist", { name: "Home" })).toBeVisible();
  await seed(page, {
    meetsrc: [
      src(S1, { startsAt: await local(page, 25, 15), endsAt: await local(page, 25, 16), place: "Pretend Clinic, 2 Made-up Road", inPerson: true }),
      src(S2, { title: "Pretend standup", startsAt: await local(page, 25, 16, 30), status: "cancelled" }),
      src(S3, { title: "Pretend sync", startsAt: await local(page, 26, 11), myResponse: "needsAction", link: "https://meet.google.com/abc-defg-hij", calendar: "Pretend Work" }),
      // A room name (not a real place): a call, so no "Leave by" (fix round 1, C2).
      src(S4, { title: "Pretend team meeting", startsAt: await local(page, 25, 17), place: "Room 4.02" }),
    ],
    meetings: [stub(S1), stub(S2), stub(S4)],
    suggestions: [{ id: `s-${S3}`, kind: "new", via: "invite", status: "waiting", src: { table: "meetsrc", id: S3 }, label: "Invite · Pretend Work", createdAt: DAY, updatedAt: 1 }],
  });
  await page.reload();
  await expect(page.getByRole("tablist", { name: "Home" })).toBeVisible();
}

const section = (page: Page) => page.getByRole("region", { name: "Appointments/meetings" });
const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test("meetings from her calendar: shown like typed ones; cancelled struck through with Keep it", async ({ page }) => {
      await open(page, width);
      const s = section(page);
      const checkup = s.locator(".meeting-line", { hasText: "Pretend check-up" });
      await expect(checkup).toContainText("3:00pm–4:00pm");
      await expect(checkup).toContainText("Leave by 2:35pm");
      const standup = s.locator(".meeting-line", { hasText: "Pretend standup" });
      await expect(standup).toHaveClass(/is-cancelled/);
      await expect(standup).toContainText("Cancelled in Apple Calendar");
      await expect(s).not.toContainText(/missed|overdue/i);
      await standup.getByRole("button", { name: "Keep it: Pretend standup" }).click();
      await expect(standup).not.toHaveClass(/is-cancelled/);
      await noSideways(page);
    });

    test("an invite: what it is, that accepting doesn't reply; Dismiss with Undo; Accept makes the meeting", async ({ page }) => {
      await open(page, width);
      const s = section(page);
      await expect(s.getByText("Invites waiting (1)")).toBeVisible();
      await expect(s.locator(".meeting-invite")).toContainText("Tomorrow · 11:00am");
      await expect(s.locator(".meeting-invite")).toContainText("Accepting here doesn't reply to the sender.");
      await s.getByRole("button", { name: "Dismiss: Pretend sync" }).click();
      await expect(s.getByText("Invites waiting (1)")).toHaveCount(0);
      await s.getByRole("button", { name: "Undo" }).click();
      await s.getByRole("button", { name: "Accept: Pretend sync" }).click();
      await expect(s.getByRole("button", { name: "Pretend sync", exact: true })).toBeVisible();
      await expect(s.getByText("Invites waiting (1)")).toHaveCount(0);
      await noSideways(page);
    });

    // KNOWN ISSUE (9 Dec 2026, Esme: publish, Core fixes later): after Edit → Accept, Home sometimes
    // doesn't refresh to show the new meeting until the page reloads (it IS saved; a reload shows it).
    // Under a loaded run it failed 5 of 6. Remove fixme once the refresh is fixed.
    test.fixme("Edit an invite: the form filled in, saving accepts it", async ({ page }) => {
      await open(page, width);
      const s = section(page);
      // Each step waits for the app's own state, never a time (it was flaky under a loaded full run).
      await expect(s.getByText("Invites waiting (1)")).toBeVisible();
      await s.getByRole("button", { name: "Edit: Pretend sync" }).click();
      const panel = page.getByRole("complementary", { name: "Pretend sync" });
      await expect(panel.getByLabel("Starts")).toHaveValue("11:00");
      const accept = panel.getByRole("button", { name: "Accept", exact: true });
      await expect(accept).toBeEnabled();
      await accept.click();
      // The panel closes only after the save and the refresh have finished (MeetingPanel.save).
      await expect(panel).toHaveCount(0);
      await expect(s.getByText("Invites waiting (1)")).toHaveCount(0);
      await expect(s.getByRole("button", { name: "Pretend sync", exact: true })).toBeVisible();
    });

    test("the easy add: one line with a day and a time is added; without a time the full form opens", async ({ page }) => {
      await open(page, width);
      const s = section(page);
      const line = s.getByLabel("Add a meeting in one line");
      await line.fill("Pretend dentist tomorrow 3pm");
      await expect(s.getByText("Pretend dentist · Tomorrow · 3:00pm")).toBeVisible();
      await s.getByRole("button", { name: "Add to meetings" }).click();
      await expect(s.getByRole("button", { name: "Pretend dentist" })).toBeVisible();
      await line.fill("Pretend haircut friday");
      await s.getByRole("button", { name: "Add to meetings" }).click();
      await expect(page.getByRole("complementary", { name: "New meeting" }).getByLabel("Title")).toHaveValue("Pretend haircut");
      await noSideways(page);
    });

    test("fix round 1: a room-booked meeting is a call (no Leave by); a name that is a weekday stays a name; Private on Due", async ({ page }) => {
      await open(page, width);
      const s = section(page);
      await expect(s.locator(".meeting-line", { hasText: "Pretend team meeting" })).not.toContainText("Leave by");
      const line = s.getByLabel("Add a meeting in one line");
      await line.fill("Coffee with Dom tomorrow 3pm");
      await expect(s.getByText("Coffee with Dom · Tomorrow · 3:00pm")).toBeVisible();
      await s.getByRole("button", { name: "Add to meetings" }).click();
      await s.getByRole("button", { name: "Coffee with Dom" }).click();
      const panel = page.getByRole("complementary", { name: "Coffee with Dom" });
      await panel.getByRole("checkbox", { name: /Private on Due/ }).check();
      await panel.getByRole("button", { name: "Save" }).click();
      await expect(panel).toHaveCount(0);
      await noSideways(page);
    });

    test("no calendar link in a plain browser", async ({ page }) => {
      await open(page, width);
      await expect(section(page).getByText("Open Calendar")).toHaveCount(0);
    });
  });
}

test("on the Mac (a pretend bridge): Open Calendar on today, and her calendars asked for kindly", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { webkit: unknown; __opened: string[]; __access: string };
    w.__opened = [];
    w.__access = "notDetermined";
    w.webkit = {
      messageHandlers: {
        esmeworldCalendar: {
          async postMessage(m: { action: string; date?: string }) {
            if (m.action === "status") return { access: w.__access };
            if (m.action === "requestAccess") { w.__access = "full"; return { access: "full" }; }
            if (m.action === "calendars") return { calendars: [] };
            if (m.action === "events") return { events: [] };
            if (m.action === "push") return { ok: true, created: 0, updated: 0, removed: 0, edited: [] };
            if (m.action === "openCalendar") { w.__opened.push(m.date!); return { ok: true }; }
            throw new Error("unknown action");
          },
        },
      },
    };
  });
  await open(page, 1280);
  const s = section(page);
  await s.getByRole("button", { name: "Open Calendar" }).click();
  expect(await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual([DAY]);
  await expect(s.getByText("See your Mac's calendars here too?")).toBeVisible();
  await s.getByRole("button", { name: "Yes, show them" }).click();
  await expect(s.getByText("See your Mac's calendars here too?")).toHaveCount(0);
});

test("at 1280x800, a light day with calendar meetings and one invite needs no scroll", async ({ page }) => {
  await open(page, 1280, 800);
  await expect(section(page).getByText("Invites waiting (1)")).toBeVisible();
  const tall = await page.evaluate(() => document.documentElement.scrollHeight);
  expect(tall).toBeLessThanOrEqual(800);
});
