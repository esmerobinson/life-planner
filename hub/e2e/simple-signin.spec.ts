import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { FakeSyncServer } from "../src/sync/fakeServer";
import { deriveToken } from "../src/sync/token";
import { openFold } from "./helpers";

/* Simple sign-in (Esme, 1 Dec 2026: "just a username and password setup"), in real browsers at
   390px (her iPhone) and 1280px (a computer). Browser contexts are devices with their own
   IndexedDB, syncing through ONE in-memory stand-in for the sync server (the hub's
   FakeSyncServer answering page.route for https://sync.example.test). Unlike the other specs,
   these contexts have NOT chosen "Use without signing in", so a fresh device opens on the Sign in
   screen. Names, passwords and notes are fictional. Set SHOTS_DIR to save screenshots. */

const ADDRESS = "https://sync.example.test";
const USERNAME = "pretend.person@example.test";
const PASSWORD = "fake-simple-signin-e2e-password-4c8a";
const STEADY = "Pretend steady words written on the first device.";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "POST, GET, OPTIONS",
};

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function useServer(context: BrowserContext, server: FakeSyncServer) {
  await context.route(`${ADDRESS}/**`, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const res = await server.fetch(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined });
    return route.fulfill({ status: res.status, headers: { ...CORS, "content-type": "application/json" }, body: await res.text() });
  });
}

/** A fresh device that has never chosen "Use without signing in". */
async function device(browser: Browser, server: FakeSyncServer, width: number) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, storageState: { cookies: [], origins: [] } });
  await useServer(context, server);
  return { context, page: await context.newPage() };
}

/** The Sign in screen: the address under Advanced (the stand-in server), username, password. */
async function signIn(page: Page, password = PASSWORD) {
  const form = page.getByRole("form", { name: "Sign in", exact: true });
  await expect(form).toBeVisible({ timeout: 30_000 });
  await openFold(page, "Advanced");
  await form.getByLabel("Sync address").fill(ADDRESS);
  await form.getByLabel("Username").fill(USERNAME);
  await form.getByLabel("Password", { exact: true }).fill(password);
  await form.getByRole("button", { name: "Sign in" }).click();
}

async function writeNote(page: Page, steady: string) {
  await page.goto("/journal/notes");
  const s = page.getByRole("region", { name: "Notes to myself" });
  await s.getByRole("button", { name: "+ My own thought" }).click({ timeout: 30_000 });
  const form = s.getByRole("form", { name: "Your note" });
  await form.getByLabel("When I think…").fill("Pretend worry words.");
  await form.getByLabel("What I know when I'm steady…").fill(steady);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
}

/** Sync now, and wait until nothing is left to send. */
async function syncNow(page: Page) {
  await page.goto("/sync");
  const button = page.getByRole("button", { name: "Sync now" });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  await button.click();
  await expect
    .poll(() => page.evaluate(async () => {
      const at = (p: string): Promise<any> => import(/* @vite-ignore */ p);
      const { db } = await at("/src/data/db.ts");
      return db.pending.count();
    }), { timeout: 30_000 })
    .toBe(0);
}

/** Everything in IndexedDB, localStorage and sessionStorage, plus the URL and history, as text. */
async function everythingKept(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const out: string[] = [location.href, JSON.stringify(history.state)];
    for (const info of await indexedDB.databases()) {
      const db: IDBDatabase = await new Promise((res, rej) => {
        const r = indexedDB.open(info.name!);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      for (const store of Array.from(db.objectStoreNames)) {
        const all: unknown[] = await new Promise((res, rej) => {
          const r = db.transaction(store, "readonly").objectStore(store).getAll();
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        out.push(JSON.stringify(all, (_k, v) => (v instanceof CryptoKey ? "[key]" : v)));
      }
      db.close();
    }
    for (const s of [localStorage, sessionStorage]) for (let i = 0; i < s.length; i++) out.push(s.key(i)!, s.getItem(s.key(i)!) ?? "");
    return out.join("\n");
  });
}

async function noSidewaysScroll(page: Page) {
  const m = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  expect(m.scrollWidth).toBeLessThanOrEqual(m.innerWidth);
}

/** The first device: signs in on the Sign in screen (the journal's first password) and writes a note. */
async function firstDevice(browser: Browser, server: FakeSyncServer, width: number) {
  const a = await device(browser, server, width);
  await a.page.goto("/");
  await signIn(a.page);
  await expect(a.page.getByRole("form", { name: "Sign in", exact: true })).toHaveCount(0, { timeout: 60_000 });
  await writeNote(a.page, STEADY);
  await syncNow(a.page);
  return a;
}

for (const width of [390, 1280]) {
  test.describe(`simple sign-in at ${width}px`, () => {
    test("a fresh device signs in with a username and password, and the journal opens", async ({ browser }) => {
      test.setTimeout(180_000);
      const server = new FakeSyncServer(await deriveToken(PASSWORD));
      const a = await firstDevice(browser, server, width);

      const b = await device(browser, server, width);
      const navigations: string[] = [];
      b.page.on("request", (r) => {
        if (r.isNavigationRequest()) navigations.push(`${r.method()} ${r.url()}`);
      });
      await b.page.goto("/");
      // The Sign in screen, made for a password manager.
      const form = b.page.getByRole("form", { name: "Sign in", exact: true });
      await expect(form).toBeVisible();
      await expect(b.page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
      await expect(form.getByLabel("Username")).toHaveAttribute("autocomplete", "username");
      await expect(form.getByLabel("Password", { exact: true })).toHaveAttribute("autocomplete", "current-password");
      await expect(form.getByLabel("Password", { exact: true })).toHaveAttribute("type", "password");
      await expect(form).toHaveAttribute("method", "post");
      await expect(b.page.getByText("Your password also locks your journal.", { exact: false })).toBeVisible();
      // The address and the pairing codes are folded away.
      await expect(form.getByLabel("Sync address")).toBeHidden();
      await expect(b.page.getByLabel("Paste pairing code")).toBeHidden();
      await noSidewaysScroll(b.page);
      await shoot(b.page, `signin-screen-${width}`);

      await signIn(b.page);
      // Signed in: the app, and the journal open with the first device's note.
      await expect(form).toHaveCount(0, { timeout: 60_000 });
      await b.page.goto("/journal/notes");
      await expect(b.page.getByRole("region", { name: "Notes to myself" }).getByText(STEADY).first()).toBeVisible({ timeout: 60_000 });
      await expect(b.page.getByRole("heading", { name: "Unlock journal" })).toHaveCount(0);
      await shoot(b.page, `signin-journal-open-${width}`);

      // The password went nowhere but the derivations: never in an address, never kept.
      expect(navigations.every((n) => n.startsWith("GET ") && !n.includes(PASSWORD))).toBe(true);
      expect(await everythingKept(b.page)).not.toContain(PASSWORD);

      // The Sync page: status first, signed in as her, and Sign out.
      await b.page.goto("/sync");
      await expect(b.page.getByText(`Signed in as ${USERNAME}.`)).toBeVisible();
      await expect(b.page.getByText(/^Last synced /)).toBeVisible({ timeout: 30_000 });
      await noSidewaysScroll(b.page);
      await shoot(b.page, `signin-sync-page-${width}`);
      // The Together box keeps its own autofill section (fix round 1, I4).
      const together = b.page.getByRole("form", { name: "Sign in to Together" });
      if (await together.count()) {
        await expect(together.locator('input[type="password"]')).toHaveAttribute("autocomplete", "section-together current-password");
        await expect(together.locator('input[type="email"]')).toHaveAttribute("autocomplete", "section-together username");
      }
      // Sign out asks for her password (fix round 2): the journal is sealed under it, not destroyed.
      const out = b.page.getByRole("form", { name: "Sign out" });
      await expect(out.getByLabel("Password", { exact: true })).toHaveAttribute("autocomplete", "current-password");
      // A wrong password signs nothing out: the same form stays, with a plain line.
      await out.getByLabel("Password", { exact: true }).fill("fake-wrong-e2e-password");
      await out.getByRole("button", { name: "Sign out", exact: true }).click();
      await expect(b.page.getByText("That password didn't match. Try again.")).toBeVisible({ timeout: 30_000 });
      await expect(out).toBeVisible();
      await expect(b.page.getByText(`Signed in as ${USERNAME}.`)).toBeVisible();
      await expect(out.getByRole("button", { name: "Sign out without locking my journal" })).toHaveAttribute("type", "button");
      await out.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await out.getByRole("button", { name: "Sign out", exact: true }).click();
      await expect(b.page.getByText("Signed out. Sync is off and your journal is locked on this device.")).toBeVisible({ timeout: 30_000 });
      await expect(b.page.getByRole("form", { name: "Sign in", exact: true }).getByLabel("Username")).toHaveValue(USERNAME);
      const token = await b.page.evaluate(async () => {
        const at = (p: string): Promise<any> => import(/* @vite-ignore */ p);
        const { db } = await at("/src/data/db.ts");
        return (await db.syncMeta.get("token"))?.value ?? null;
      });
      expect(token).toBeNull();
      // Opened again, the signed-out device shows the Sign in screen.
      await b.page.goto("/");
      await expect(b.page.getByRole("form", { name: "Sign in", exact: true })).toBeVisible();
      // The shared-browser probe (fix round 1, I2): the next person skips signing in, and the
      // journal is locked; only the password opens it again.
      await b.page.getByRole("button", { name: "Use without signing in" }).click();
      await b.page.goto("/journal/notes");
      await expect(b.page.getByRole("heading", { name: "Unlock journal" })).toBeVisible({ timeout: 30_000 });
      await expect(b.page.getByText(STEADY)).toHaveCount(0);
      await shoot(b.page, `signin-signed-out-journal-locked-${width}`);
      await b.page.getByRole("form", { name: "Unlock journal" }).getByLabel("Password", { exact: true }).fill(PASSWORD);
      await b.page.getByRole("button", { name: "Unlock" }).click();
      await expect(b.page.getByRole("region", { name: "Notes to myself" }).getByText(STEADY).first()).toBeVisible({ timeout: 60_000 });

      await a.context.close();
      await b.context.close();
    });

    test("a wrong password stays on the Sign in screen and says so", async ({ browser }) => {
      test.setTimeout(120_000);
      const server = new FakeSyncServer(await deriveToken(PASSWORD));
      const b = await device(browser, server, width);
      await b.page.goto("/");
      await signIn(b.page, "fake-wrong-e2e-password");
      await expect(b.page.getByText("That password wasn't accepted. Check it and try again.")).toBeVisible({ timeout: 30_000 });
      await expect(b.page.getByRole("form", { name: "Sign in", exact: true })).toBeVisible();
      await b.context.close();
    });

    test("fix round 1 (I5): the server waiting (429) or unreachable keeps Sign in; nothing is saved", async ({ browser }) => {
      test.setTimeout(120_000);
      const server = new FakeSyncServer(await deriveToken(PASSWORD));
      const b = await device(browser, server, width);
      // 429 for every sync request, as during the lockout.
      await b.context.route(`${ADDRESS}/v1/sync`, (route) =>
        route.request().method() === "OPTIONS"
          ? route.fulfill({ status: 204, headers: CORS })
          : route.fulfill({ status: 429, headers: { ...CORS, "retry-after": "900", "content-type": "application/json" }, body: '{"error":"rate_limited"}' }),
      );
      await b.page.goto("/");
      await signIn(b.page);
      await expect(b.page.getByText("Couldn't check your password right now. Try again in a moment.")).toBeVisible({ timeout: 30_000 });
      await expect(b.page.getByRole("form", { name: "Sign in", exact: true })).toBeVisible();
      const token = await b.page.evaluate(async () => {
        const at = (p: string): Promise<any> => import(/* @vite-ignore */ p);
        const { db } = await at("/src/data/db.ts");
        return (await db.syncMeta.get("token"))?.value ?? null;
      });
      expect(token).toBeNull();
      // Unreachable: the same.
      await b.context.unroute(`${ADDRESS}/v1/sync`);
      await b.context.unroute(`${ADDRESS}/**`);
      await b.context.route(`${ADDRESS}/**`, (route) => route.abort("internetdisconnected"));
      await b.page.reload();
      await signIn(b.page);
      await expect(b.page.getByText("Couldn't check your password right now. Try again in a moment.")).toBeVisible({ timeout: 30_000 });
      await expect(b.page.getByRole("form", { name: "Sign in", exact: true })).toBeVisible();
      await b.context.close();
    });

    test("old pairing still works: a v2 code and a v1 code under Other ways to sign in", async ({ browser }) => {
      test.setTimeout(180_000);
      const server = new FakeSyncServer(await deriveToken(PASSWORD));
      const a = await firstDevice(browser, server, width);
      await a.page.goto("/sync");
      await (await openFold(a.page, "Pair a device")).getByRole("button", { name: "Pair another device" }).click();
      await expect(a.page.getByRole("img", { name: "Pairing code" })).toBeVisible();
      const code = await a.page.evaluate(async () => {
        const svg = document.querySelector<SVGSVGElement>("svg.pairing-qr")!;
        const img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = c.height = 480;
        const ctx = c.getContext("2d")!;
        ctx.drawImage(img, 0, 0, 480, 480);
        const { loadDecoder } = await import(/* @vite-ignore */ `${location.origin}/src/pairing/qr.ts`);
        return (await loadDecoder())({ width: 480, height: 480, data: ctx.getImageData(0, 0, 480, 480).data });
      });
      expect(code.startsWith("esmeworld-pair:v2:")).toBe(true);

      // v2: pasted on a fresh device's Sign in screen.
      const b = await device(browser, server, width);
      await b.page.goto("/");
      await openFold(b.page, "Other ways to sign in");
      await b.page.getByLabel("Paste pairing code").fill(code);
      await b.page.getByRole("button", { name: "Use pairing code" }).click();
      const ask = b.page.getByRole("group", { name: "Sync address in the code" });
      await expect(ask).toContainText(ADDRESS);
      await ask.getByRole("button", { name: "Use this address" }).click();
      await expect(b.page.getByRole("form", { name: "Sign in", exact: true })).toHaveCount(0, { timeout: 60_000 });
      await b.page.goto("/journal/notes");
      await expect(b.page.getByRole("region", { name: "Notes to myself" }).getByText(STEADY).first()).toBeVisible({ timeout: 60_000 });
      expect(await everythingKept(b.page)).not.toContain(code.slice(18));

      // v1 (an older device's code: the password itself), with the address typed under Advanced.
      const c = await device(browser, server, width);
      await c.page.goto("/");
      await openFold(c.page, "Advanced");
      await c.page.getByLabel("Sync address").fill(ADDRESS);
      await openFold(c.page, "Other ways to sign in");
      await c.page.getByLabel("Paste pairing code").fill(`esmeworld-pair:v1:${PASSWORD}`);
      await c.page.getByRole("button", { name: "Use pairing code" }).click();
      await expect(c.page.getByRole("form", { name: "Sign in", exact: true })).toHaveCount(0, { timeout: 60_000 });
      await c.page.goto("/journal/notes");
      await expect(c.page.getByRole("region", { name: "Notes to myself" }).getByText(STEADY).first()).toBeVisible({ timeout: 60_000 });
      expect(await everythingKept(c.page)).not.toContain(PASSWORD);

      await a.context.close();
      await b.context.close();
      await c.context.close();
    });

    test("'Use without signing in' opens the app and is remembered on this device", async ({ browser }) => {
      const server = new FakeSyncServer(await deriveToken(PASSWORD));
      const d = await device(browser, server, width);
      await d.page.goto("/");
      await d.page.getByRole("button", { name: "Use without signing in" }).click();
      await expect(d.page.getByRole("form", { name: "Sign in", exact: true })).toHaveCount(0);
      await d.page.reload();
      await expect(d.page.locator(".app-shell")).toBeVisible();
      await expect(d.page.getByRole("form", { name: "Sign in", exact: true })).toHaveCount(0);
      await d.context.close();
    });
  });
}
