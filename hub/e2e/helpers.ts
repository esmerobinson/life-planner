import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Opens one exercise card (by its line, "Day 2 · …") from "See all chapters": the chapter map
 * pop-up, every chapter of the current book opened. Returns the pop-up.
 */
export async function openCardInMap(page: Page, tab: Locator, line: string): Promise<Locator> {
  await tab.getByRole("button", { name: "See all chapters" }).click();
  const map = page.getByRole("dialog", { name: "Your workbooks" });
  const closed = map.locator('button.wb-ch-toggle[aria-expanded="false"]');
  while ((await closed.count()) > 0) await closed.first().click();
  await map.locator("button.wb-card-link", { hasText: line }).first().click();
  return map;
}

/**
 * A Wednesday for specs whose Home must not change with the weekday: on Mondays and Tuesdays
 * therapy homework adds "Add this week's therapy homework" as one more mint row (Esme, 1 Dec 2026).
 */
export const A_WEDNESDAY = "2026-11-25";
/** The Monday of that week (the therapy homework prompt shows). */
export const A_MONDAY = "2026-11-23";

/** Fixes the page's clock at 10:00 on `day` (call before the first goto). Timers still run. */
export async function fixDay(page: Page, day: string): Promise<void> {
  await page.clock.setFixedTime(new Date(`${day}T10:00:00`));
}

/** The page's own local calendar date, shifted by `offset` days (YYYY-MM-DD). */
export async function pageDate(page: Page, offset = 0): Promise<string> {
  return page.evaluate((off) => {
    const d = new Date();
    d.setDate(d.getDate() + off);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }, offset);
}

/**
 * On Read back's tile view (2026-11-05, option B): taps a part's tile and returns that part's
 * whole list (the region named after it).
 */
export async function openReadBackPart(page: Page, name: string): Promise<Locator> {
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  const part = page.getByRole("region", { name, exact: true });
  await expect(part.getByRole("heading", { level: 3, name, exact: true })).toBeVisible();
  return part;
}

/**
 * Opens a fold (a <details> by its summary's words) if it is closed. Simple sign-in (1 Dec
 * 2026) folds the sync address under "Advanced", pairing codes under "Other ways to sign in" or
 * "Pair a device", and the journal's code under "Other ways to unlock".
 */
export async function openFold(page: Page, summary: string): Promise<Locator> {
  const fold = page.locator("details", { has: page.locator("summary", { hasText: new RegExp(`^${summary}$`) }) }).first();
  await fold.waitFor();
  if (!(await fold.evaluate((d) => (d as HTMLDetailsElement).open))) await fold.locator("summary").first().click();
  return fold;
}

/**
 * Sync page, not signed in: types the sync address (under Advanced), a fictional username and
 * the password, then Sign in, and waits until the server has accepted it: the Sign in form is
 * then replaced by the signed-in view ("Signed in."). The signed-in view has Password fields of
 * its own (Sign out, Advanced), so wait for the Sign in FORM to go, never for "a Password field".
 */
export async function signInOnSyncPage(page: Page, address: string, password: string, username = "pretend.person@example.test") {
  const form = page.getByRole("form", { name: "Sign in", exact: true });
  await form.waitFor();
  await openFold(page, "Advanced");
  await form.getByLabel("Sync address").fill(address);
  await expect(form.getByLabel("Sync address")).toHaveValue(address);
  await form.getByLabel("Username").fill(username);
  await form.getByLabel("Password", { exact: true }).fill(password);
  await form.getByRole("button", { name: "Sign in" }).click();
  await expect(form).toHaveCount(0, { timeout: 90_000 });
  await expect(page.getByText("Signed in.", { exact: true })).toBeVisible();
}

/**
 * "Sign out without locking my journal" (stops sync only; no password), waiting until it's done.
 * What a spec needs before Replace (Replace is off while sync is on).
 */
export async function signOutWithoutLocking(page: Page) {
  await page.getByRole("button", { name: "Sign out without locking my journal" }).click();
  await expect(page.getByRole("form", { name: "Sign in", exact: true })).toBeVisible({ timeout: 30_000 });
}
