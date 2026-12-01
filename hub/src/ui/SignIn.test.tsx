import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import { db } from "../data/db";
import { FakeSyncServer } from "../sync/fakeServer";
import { SyncController } from "../sync/controller";
import { DEFAULT_SYNC_URL, getMeta, saveSyncSettings } from "../sync/engine";
import { deriveToken } from "../sync/token";
import { ACCOUNT_NAME_META, SIGN_IN_SKIPPED_KEY, getAccountName, setAccountName } from "../sync/account";
import { loadJournalKey } from "../journal/keyStore";
import { pairingTextV2 } from "../pairing/pairingText";
import { deriveJournalSecret } from "../journal/crypto";
import { keyFor, verifierRow } from "../test/journalKey";
import { renderApp } from "../test/renderApp";
import { SignInGate } from "./SignInGate";
import {
  CONFIRM_ADDRESS_BUTTON, JOURNAL_PASSWORD_LINE, SIGNED_OUT, SKIP_BUTTON, SyncPage, USERNAME_MISSING, signedInAs,
} from "./SyncPage";

// Simple sign-in (1 Dec 2026). Fictional names and passwords only.
const PASSWORD = "fake-simple-signin-password-for-tests-5b2e";
const USERNAME = "pretend.person@example.test";
const ADDRESS = "https://sync.example.test";
const APP = "The app itself";
let token: string;

beforeAll(async () => {
  token = await deriveToken(PASSWORD);
});

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.pending.clear(), db.syncMeta.clear(), db.journal.clear()]);
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** The Sign in screen as the app shows it (the gate round the routes), on `server`. */
function gate(server = new FakeSyncServer(token)) {
  const controller = new SyncController({ db, fetch: server.fetch });
  const view = render(
    <MemoryRouter>
      <SignInGate controller={controller}>
        <p>{APP}</p>
      </SignInGate>
    </MemoryRouter>,
  );
  return { server, controller, view };
}

/** Every value in IndexedDB, localStorage and sessionStorage, as text. */
async function everythingStored(): Promise<string> {
  const out: string[] = [];
  for (const info of await indexedDB.databases()) {
    const raw = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(info.name!);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    for (const store of Array.from(raw.objectStoreNames)) {
      const values = await new Promise<unknown[]>((resolve, reject) => {
        const req = raw.transaction(store, "readonly").objectStore(store).getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      out.push(JSON.stringify(values));
    }
    raw.close();
  }
  for (let i = 0; i < localStorage.length; i++) out.push(localStorage.key(i)!, localStorage.getItem(localStorage.key(i)!) ?? "");
  for (let i = 0; i < sessionStorage.length; i++) out.push(sessionStorage.key(i)!, sessionStorage.getItem(sessionStorage.key(i)!) ?? "");
  return out.join("\n");
}

/** Types into the Sign in form: the address under Advanced, username, password; then Sign in. */
async function signIn(user: ReturnType<typeof userEvent.setup>, opts: { password?: string; username?: string } = {}) {
  const form = await screen.findByRole("form", { name: "Sign in" });
  const address = within(form).getByLabelText("Sync address");
  await user.clear(address);
  await user.type(address, ADDRESS);
  if (opts.username !== "") await user.type(within(form).getByLabelText("Username"), opts.username ?? USERNAME);
  await user.type(within(form).getByLabelText("Password"), opts.password ?? PASSWORD);
  await user.click(within(form).getByRole("button", { name: "Sign in" }));
  return form;
}

describe("the Sign in screen (a device that isn't set up)", () => {
  it("shows a real sign-in form a password manager can save and fill: username, password, Sign in", async () => {
    gate();
    const form = await screen.findByRole("form", { name: "Sign in" });
    expect(screen.queryByText(APP)).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    expect(form).toHaveAttribute("method", "post");
    const username = within(form).getByLabelText("Username");
    expect(username).toHaveAttribute("type", "text");
    expect(username).toHaveAttribute("name", "username");
    expect(username).toHaveAttribute("autocomplete", "username");
    expect(username).toHaveAttribute("autocapitalize", "none");
    const password = within(form).getByLabelText("Password");
    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveAttribute("name", "password");
    expect(password).toHaveAttribute("autocomplete", "current-password");
    expect(within(form).getByRole("button", { name: "Sign in" })).toHaveAttribute("type", "submit");
    expect(screen.getByText(JOURNAL_PASSWORD_LINE)).toBeInTheDocument();
    // The sync address is prefilled and folded under Advanced.
    const address = within(form).getByLabelText("Sync address");
    expect(address).toHaveValue(DEFAULT_SYNC_URL);
    const advanced = address.closest("details")!;
    expect(advanced).not.toHaveAttribute("open");
    expect(within(advanced).getByText("Advanced").tagName).toBe("SUMMARY");
    // Pairing codes are under Other ways to sign in.
    const other = screen.getByLabelText("Paste pairing code").closest("details")!;
    expect(other).not.toHaveAttribute("open");
    expect(within(other).getByText("Other ways to sign in").tagName).toBe("SUMMARY");
    // No "passphrase" anywhere she reads.
    expect(document.body.textContent).not.toMatch(/passphrase/i);
  });

  it("a device that already syncs never sees it (existing devices stay signed in)", async () => {
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    gate();
    expect(await screen.findByText(APP)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Sign in" })).toBeNull();
  });

  it("nor does a device whose password was refused: the app shows, and Sync asks to sign in again", async () => {
    await db.syncMeta.bulkPut([{ key: "serverUrl", value: ADDRESS }, { key: "needsPassphrase", value: true }]);
    gate();
    expect(await screen.findByText(APP)).toBeInTheDocument();
  });

  it("'Use without signing in' shows the app, and this browser remembers it", async () => {
    const user = userEvent.setup();
    const { view } = gate();
    await user.click(await screen.findByRole("button", { name: SKIP_BUTTON }));
    expect(await screen.findByText(APP)).toBeInTheDocument();
    expect(localStorage.getItem(SIGN_IN_SKIPPED_KEY)).toBe("1");
    view.unmount();
    gate();
    expect(await screen.findByText(APP)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Sign in" })).toBeNull();
  });

  it("signing in sets up sync and the journal from the password, keeps only derived keys, then shows the app", async () => {
    const user = userEvent.setup();
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
    const { server } = gate();
    const form = await signIn(user);
    expect(within(form).getByLabelText("Password")).toHaveValue(""); // cleared the moment it is used
    expect(await screen.findByText(APP, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(await getMeta(db, "token")).toBe(token);
    expect(await getMeta(db, "serverUrl")).toBe(ADDRESS);
    expect(await getAccountName(db)).toBe(USERNAME);
    expect(server.syncRequests.length).toBeGreaterThan(0);
    // The journal opens from the same password: its key is confirmed, the verifier written.
    await waitFor(async () => expect((await loadJournalKey(db))?.fp).toBe((await keyFor(PASSWORD)).fp), { timeout: 8000 });
    expect(await db.journal.get("verifier")).toBeTruthy();
    expect(localStorage.getItem(SIGN_IN_SKIPPED_KEY)).toBeNull();
    // Never stored, shown, put in the address or logged.
    const stored = await everythingStored();
    expect(stored).not.toContain(PASSWORD);
    expect(stored).not.toContain(PASSWORD.normalize("NFD"));
    expect(document.body.innerHTML).not.toContain(PASSWORD);
    expect(location.href).not.toContain(PASSWORD);
    for (const spy of logs) for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(PASSWORD);
  });

  it("on another fresh device, the same username and password open the journal written on the first", async () => {
    const user = userEvent.setup();
    const server = new FakeSyncServer(token);
    const first = gate(server);
    await signIn(user);
    await screen.findByText(APP, {}, { timeout: 8000 });
    await waitFor(async () => expect(await loadJournalKey(db)).toBeTruthy(), { timeout: 8000 });
    // The app's automatic sync sends the verifier the first sign-in wrote (here: Sync now).
    await first.controller.syncNow();
    expect([...server.rows.keys()].some((k) => k.endsWith("\u0000verifier"))).toBe(true);
    first.view.unmount();

    // A new device: nothing of the first one's here, only the server.
    await Promise.all([db.items.clear(), db.goals.clear(), db.pending.clear(), db.syncMeta.clear(), db.journal.clear()]);
    gate(server);
    await signIn(user);
    expect(await screen.findByText(APP, {}, { timeout: 8000 })).toBeInTheDocument();
    await waitFor(async () => expect((await loadJournalKey(db))?.fp).toBe((await keyFor(PASSWORD)).fp), { timeout: 8000 });
  }, 30_000);

  it("a wrong password stays on the Sign in screen and says so; the app doesn't show", async () => {
    const user = userEvent.setup();
    gate();
    await signIn(user, { password: "fake-wrong-password" });
    expect(await screen.findByText("Your password was not accepted. Sign in again to keep syncing.", {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText(APP)).toBeNull();
    expect(screen.queryByText("Signed in.")).toBeNull();
    // The right one then signs in.
    await signIn(user);
    expect(await screen.findByText(APP, {}, { timeout: 8000 })).toBeInTheDocument();
  }, 20_000);

  it("asks for the username; the typed password stays in its field and nothing is saved", async () => {
    const user = userEvent.setup();
    gate();
    const form = await signIn(user, { username: "" });
    expect(await screen.findByText(USERNAME_MISSING)).toBeInTheDocument();
    expect(within(form).getByLabelText("Password")).toHaveValue(PASSWORD);
    expect(await getMeta(db, "token")).toBeUndefined();
  });

  it("a v2 pairing code under Other ways to sign in still sets up the device, then shows the app", async () => {
    const server = new FakeSyncServer(token);
    const jk = await keyFor(PASSWORD);
    const verifier = await verifierRow(jk);
    server.rows.set("journal\u0000verifier", {
      table: "journal", id: "verifier", updatedAt: 1_700_000_000_000, deviceId: "the-mac-device", seq: ++server.seq,
      data: JSON.stringify({ ...verifier, updatedAt: 1_700_000_000_000 }),
    });
    const user = userEvent.setup();
    gate(server);
    const text = pairingTextV2({ token, secret: await deriveJournalSecret(PASSWORD), serverUrl: ADDRESS });
    await user.type(await screen.findByLabelText("Paste pairing code"), text);
    await user.click(screen.getByRole("button", { name: "Use pairing code" }));
    await user.click(await screen.findByRole("button", { name: CONFIRM_ADDRESS_BUTTON }));
    expect(await screen.findByText(APP, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(await getMeta(db, "token")).toBe(token);
    await waitFor(async () => expect((await loadJournalKey(db))?.fp).toBe(jk.fp), { timeout: 8000 });
  });

  it("an old v1 code (the password itself) still works there too", async () => {
    const user = userEvent.setup();
    gate();
    const field = await screen.findByLabelText("Sync address");
    await user.clear(field);
    await user.type(field, ADDRESS);
    await user.type(screen.getByLabelText("Paste pairing code"), `esmeworld-pair:v1:${PASSWORD}`);
    await user.click(screen.getByRole("button", { name: "Use pairing code" }));
    expect(await screen.findByText(APP, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(await getMeta(db, "token")).toBe(token);
    expect(await everythingStored()).not.toContain(PASSWORD);
  });
});

describe("the Sync page when signed in", () => {
  function page() {
    const server = new FakeSyncServer(token);
    const controller = new SyncController({ db, fetch: server.fetch });
    return { server, controller, view: render(<SyncPage controller={controller} />) };
  }

  it("status first, 'Signed in as …' and Sign out; pairing, Change password and Advanced folded away", async () => {
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    await setAccountName(db, USERNAME);
    page();
    expect(await screen.findByText(signedInAs(USERNAME))).toBeInTheDocument();
    const status = screen.getByRole("region", { name: "Status" });
    expect(within(status).getByRole("button", { name: "Sync now" })).toBeInTheDocument();
    // Status comes before everything else on the page.
    const order = [status, screen.getByText(signedInAs(USERNAME)), screen.getByRole("button", { name: "Sign out" })];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    for (const fold of ["Change password", "Pair a device", "Advanced"]) {
      const summary = screen.getByText(fold, { selector: "summary" });
      expect(summary.closest("details")).not.toHaveAttribute("open");
    }
    expect(screen.getByRole("button", { name: "Pair another device" }).closest("details")).toBeTruthy();
    expect(screen.getByLabelText("Sync address").closest("details")).toBeTruthy();
  });

  it("a device signed in before usernames (or by a pairing code) just says it's signed in", async () => {
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    page();
    expect(await screen.findByText("Signed in on this device.")).toBeInTheDocument();
  });

  it("Change password: the new password field for a password manager (with the username), the same save as before", async () => {
    await saveSyncSettings(db, { serverUrl: ADDRESS, token: await deriveToken("fake-old-password-for-tests") });
    await setAccountName(db, USERNAME);
    const user = userEvent.setup();
    page();
    const form = await screen.findByRole("form", { name: "Change password" });
    expect(form).toHaveAttribute("method", "post");
    const hidden = form.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
    await waitFor(() => expect(hidden).toHaveValue(USERNAME));
    expect(hidden).toHaveAttribute("tabindex", "-1");
    const field = within(form).getByLabelText("New password");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveAttribute("autocomplete", "new-password");
    await user.type(field, PASSWORD);
    await user.click(within(form).getByRole("button", { name: "Change password" }));
    await waitFor(async () => expect(await getMeta(db, "token")).toBe(token));
    expect(field).toHaveValue("");
    expect(await everythingStored()).not.toContain(PASSWORD);
  });

  it("Sign out stops sync (the old Stop syncing), keeps the data, and offers Sign in with the username filled", async () => {
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    await setAccountName(db, USERNAME);
    await db.items.add({ id: "keep", kind: "task", title: "Keep", links: [], areaId: "art", priority: 2,
      status: "open", createdAt: "2026-10-01", touchedAt: "2026-10-01" });
    const user = userEvent.setup();
    page();
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(SIGNED_OUT)).toBeInTheDocument();
    expect(await getMeta(db, "token")).toBeUndefined();
    expect(await db.items.get("keep")).toBeTruthy();
    const form = screen.getByRole("form", { name: "Sign in" });
    expect(within(form).getByLabelText("Username")).toHaveValue(USERNAME);
    expect(await db.syncMeta.get(ACCOUNT_NAME_META)).toBeTruthy();
  });
});

describe("unlocking the journal", () => {
  it("uses the same password field (and the username) so the password manager fills it", async () => {
    await setAccountName(db, USERNAME);
    renderApp("/journal/morning", "2026-10-28");
    const form = await screen.findByRole("form", { name: "Unlock journal" });
    expect(form).toHaveAttribute("method", "post");
    const field = within(form).getByLabelText("Password");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveAttribute("name", "password");
    expect(field).toHaveAttribute("autocomplete", "current-password");
    const hidden = form.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
    await waitFor(() => expect(hidden).toHaveValue(USERNAME));
    // The pairing code is folded away here too.
    expect(screen.getByText("Other ways to unlock", { selector: "summary" })).toBeInTheDocument();
  });
});
