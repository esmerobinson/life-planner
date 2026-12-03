import { expect, test, type Page } from "@playwright/test";
import { FakeSyncServer } from "../src/sync/fakeServer";

/* Bug #50 in a real browser (NOT RUN by the builder: no browser where it was written).
   A to-do syncs; a backup is made; "the phone" (straight to the fake server) changes its notes;
   this device stops syncing, Replaces with the backup and edits the same notes; sync on again.
   The phone's notes stay as the to-do's; this device's words show under it as an "Older copy
   from your backup", and on the Backup page; Use this copy makes them the to-do and keeps the
   phone's as "Version you replaced". The server is the test-only FakeSyncServer behind
   page.route (https://sync.example.test never resolves); the passphrase is fictional. */

const SERVER = "https://sync.example.test";
const PASS = "fake-restore-50-passphrase-e2e-only-4c1d";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "Authorization, Content-Type" };

/** The fake server, made with the token the app derives from PASS (read off its first request). */
async function fakeServer(page: Page) {
  const box: { server: FakeSyncServer | null; token: string } = { server: null, token: "" };
  await page.route(`${SERVER}/**`, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const auth = (await req.headerValue("authorization")) ?? "";
    if (!box.server) {
      box.token = auth.replace(/^Bearer /, "");
      box.server = new FakeSyncServer(box.token);
    }
    const res = await box.server.fetch(req.url(), { method: req.method(), headers: { Authorization: auth }, body: req.postData() ?? undefined });
    return route.fulfill({ status: res.status, headers: CORS, json: await res.json() });
  });
  return box;
}

async function saveOnSyncPage(page: Page) {
  await page.goto("/sync");
  await page.getByLabel("Sync address").fill(SERVER);
  await page.getByLabel("Passphrase", { exact: true }).fill(PASS);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
}

test("#50: an edit after Replace keeps the newer synced notes; hers show as an older copy she can use", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const box = await fakeServer(page);
  await page.goto("/");
  const id: string = await page.evaluate(async () => {
    const repo = await import(/* @vite-ignore */ `${location.origin}/src/data/repo.ts`);
    const t = await repo.createItem({ kind: "task", title: "Pretend restore job", areaId: "art", priority: 2, notes: "Pretend first notes" }, "2026-12-02");
    return t.id;
  });
  await saveOnSyncPage(page);
  await expect.poll(() => box.server?.data("items", id)?.notes).toBe("Pretend first notes");

  // Backup.
  await page.goto("/backup");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download backup" }).click();
  const file = testInfo.outputPath("backup.json");
  await (await downloadPromise).saveAs(file);

  // "The phone": newer notes, straight to the server.
  const phoneRow = { ...box.server!.data("items", id)!, notes: "Pretend phone words", updatedAt: Date.now() + 1000 };
  const res = await box.server!.fetch(`${SERVER}/v1/sync`, {
    method: "POST",
    headers: { Authorization: `Bearer ${box.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId: "pretend-phone-e2e", cursor: 0, changes: [{ table: "items", id, updatedAt: phoneRow.updatedAt, data: phoneRow }] }),
  });
  expect(res.status).toBe(200);

  // Stop syncing, Replace with the older backup, edit the same notes.
  await page.goto("/sync");
  await page.getByRole("button", { name: "Stop syncing on this device" }).click();
  // Stop has saved before leaving the page (a navigation straight after the click can abort it).
  await expect(page.getByRole("button", { name: "Stop syncing on this device" })).toHaveCount(0);
  await page.goto("/backup");
  await page.getByLabel("Backup file").setInputFiles(file);
  await page.getByLabel("Replace everything").check();
  await page.getByLabel("I understand replace removes what is here now").check();
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Added 1 task");
  await page.evaluate(async (id) => {
    const repo = await import(/* @vite-ignore */ `${location.origin}/src/data/repo.ts`);
    await new Promise((r) => setTimeout(r, 1500)); // after the phone's stamp
    await repo.saveItemNotes(id, "Pretend Mac words", "2026-12-02");
  }, id);

  // Sync on again: the phone's notes stay, on the server too.
  await saveOnSyncPage(page);
  await expect.poll(async () => page.evaluate(async (id) => {
    const { db } = await import(/* @vite-ignore */ `${location.origin}/src/data/db.ts`);
    return (await db.items.get(id))?.notes;
  }, id)).toBe("Pretend phone words");
  expect(box.server!.data("items", id)?.notes).toBe("Pretend phone words");

  // Her words show under the to-do, and on the Backup page.
  await page.goto(`/area/art?open=${id}`);
  const panel = page.getByRole("complementary", { name: "Pretend restore job" });
  const copy = panel.getByRole("group", { name: /^Older copy from your backup/ });
  await expect(copy.getByText("Pretend Mac words")).toBeVisible();
  await page.goto("/backup");
  await expect(page.getByRole("heading", { name: "Older copies from your backup" })).toBeVisible();

  // Use this copy: her words become the to-do and reach the server; the phone's are kept.
  await page.goto(`/area/art?open=${id}`);
  await panel.getByRole("group", { name: /^Older copy from your backup/ }).getByRole("button", { name: "Use this copy" }).click();
  await expect(panel.getByRole("group", { name: /^Version you replaced/ }).getByText("Pretend phone words")).toBeVisible();
  await expect.poll(() => box.server!.data("items", id)?.notes, { timeout: 20_000 }).toBe("Pretend Mac words");
});
