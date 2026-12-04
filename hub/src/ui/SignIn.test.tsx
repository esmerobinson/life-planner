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
import { confirmJournalKey, loadJournalKey, unlockJournal } from "../journal/keyStore";
const unlockJournalDirect = (p: string) => unlockJournal(db, p);
import App from "../App";
import { pairingTextV2 } from "../pairing/pairingText";
import { deriveJournalSecret } from "../journal/crypto";
import { keyFor, verifierRow } from "../test/journalKey";
import { renderApp } from "../test/renderApp";
import { SignInGate } from "./SignInGate";
import {
  CANT_CHECK, CHANGE_REFUSED, CONFIRM_ADDRESS_BUTTON, JOURNAL_PASSWORD_LINE, NOT_CURRENT_PASSWORD, PASSWORD_CHANGED, SIGNED_OUT, SIGNED_OUT_NO_SECRET, SIGNED_OUT_PLAIN,
  PASSWORD_DIDNT_MATCH, SIGNED_OUT_JOURNAL_OPEN, SIGN_OUT_LINE, TYPE_PASSWORD_TO_SIGN_OUT, WAIT_FOR_SAVE,
  SKIP_BUTTON, SyncPage, USERNAME_MISSING, WRONG_PASSWORD, signedInAs,
} from "./SyncPage";
import { TogetherBox } from "./together/TogetherBox";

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
    expect(await screen.findByText(WRONG_PASSWORD, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText(APP)).toBeNull();
    expect(screen.queryByText("Signed in.")).toBeNull();
    // Nothing of that try is kept: sync stays off here (review M5), no username, no journal candidate.
    expect(await getMeta(db, "token")).toBeUndefined();
    expect(await getMeta(db, "needsPassphrase")).toBeUndefined();
    expect(await getAccountName(db)).toBe("");
    expect(await db.syncMeta.get("journalCandidate")).toBeUndefined();
    expect(await db.syncMeta.get("journalPendingWrap")).toBeUndefined();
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

  it("Change password: current and new password in one form; the form goes only once the server takes the new one", async () => {
    const OLD = "fake-old-password-for-tests";
    const server = new FakeSyncServer(await deriveToken(OLD));
    await saveSyncSettings(db, { serverUrl: ADDRESS, token: await deriveToken(OLD) });
    await setAccountName(db, USERNAME);
    const user = userEvent.setup();
    render(<SyncPage controller={new SyncController({ db, fetch: server.fetch })} />);
    const form = await screen.findByRole("form", { name: "Change password" });
    expect(form).toHaveAttribute("method", "post");
    const hidden = form.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
    expect(hidden).toHaveValue(USERNAME);
    expect(hidden).toHaveAttribute("tabindex", "-1");
    const current = within(form).getByLabelText("Current password");
    expect(current).toHaveAttribute("autocomplete", "current-password");
    const next = within(form).getByLabelText("New password");
    expect(next).toHaveAttribute("type", "password");
    expect(next).toHaveAttribute("autocomplete", "new-password");

    // Not the current password: nothing changes.
    await user.type(current, "fake-not-the-current-one");
    await user.type(next, PASSWORD);
    await user.click(within(form).getByRole("button", { name: "Change password" }));
    expect(await screen.findByText(NOT_CURRENT_PASSWORD)).toBeInTheDocument();
    expect(await getMeta(db, "token")).toBe(await deriveToken(OLD));

    // The server hasn't got the new one yet: refused, the form stays (no "update password?").
    await user.clear(current);
    await user.type(current, OLD);
    await user.click(within(form).getByRole("button", { name: "Change password" }));
    expect(await screen.findByText(CHANGE_REFUSED, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Change password" })).toBe(form);
    expect(screen.getByRole("form", { name: "Sign in again" })).toBeInTheDocument();
    // Sign in again with the current one, as the line says.
    const again = screen.getByRole("form", { name: "Sign in again" });
    await user.type(within(again).getByLabelText("Password"), OLD);
    await user.click(within(again).getByRole("button", { name: "Sign in" }));
    const oldToken = await deriveToken(OLD);
    await waitFor(async () => expect(await getMeta(db, "acceptedToken")).toBe(oldToken), { timeout: 8000 });
    await waitFor(() => expect(screen.queryByRole("form", { name: "Sign in again" })).toBeNull(), { timeout: 8000 });

    // Set on the server: accepted, and only now the form goes.
    (server as unknown as { token: string }).token = token;
    const form2 = await screen.findByRole("form", { name: "Change password" }, { timeout: 8000 });
    // What she typed is still there (the form kept it after the refusal): she just tries again.
    expect(within(form2).getByLabelText("Current password")).toHaveValue(OLD);
    expect(within(form2).getByLabelText("New password")).toHaveValue(PASSWORD);
    // The sign-in's journal step may still be finishing (the button waits for it).
    await waitFor(() => expect(within(form2).getByRole("button", { name: "Change password" })).toBeEnabled(), { timeout: 8000 });
    await user.click(within(form2).getByRole("button", { name: "Change password" }));
    expect(await screen.findByText(PASSWORD_CHANGED, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Change password" })).toBeNull();
    expect(await getMeta(db, "token")).toBe(token);
    expect(await everythingStored()).not.toContain(PASSWORD);
    expect(await everythingStored()).not.toContain(OLD);
  }, 30_000);

  it("Sign out stops sync (the old Stop syncing), keeps the data, and offers Sign in with the username filled", async () => {
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    await setAccountName(db, USERNAME);
    await db.items.add({ id: "keep", kind: "task", title: "Keep", links: [], areaId: "art", priority: 2,
      status: "open", createdAt: "2026-10-01", touchedAt: "2026-10-01" });
    const user = userEvent.setup();
    page();
    expect(await screen.findByText(SIGN_OUT_LINE)).toBeInTheDocument();
    // Sign out is a real form with her password (for the journal seal) and the username.
    const out = screen.getByRole("form", { name: "Sign out" });
    expect(out).toHaveAttribute("method", "post");
    expect(within(out).getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
    expect(out.querySelector('input[autocomplete="username"]')).toHaveValue(USERNAME);
    // No password typed: Sign out asks for it (nothing changes); the other button only stops sync.
    await user.click(within(out).getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(TYPE_PASSWORD_TO_SIGN_OUT)).toBeInTheDocument();
    expect(await getMeta(db, "token")).toBe(token);
    const plain = within(out).getByRole("button", { name: "Sign out without locking my journal" });
    expect(plain).toHaveAttribute("type", "button"); // never a submit: no password goes with it
    await user.click(plain);
    expect(await screen.findByText(SIGNED_OUT_PLAIN)).toBeInTheDocument(); // no journal open here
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

describe("fix round 1 (security review)", () => {
  it("I5: the server answering 429 (wrong tries) keeps the Sign in screen, saves nothing and says so", async () => {
    const server = new FakeSyncServer(token);
    server.inject({ status: 429, body: { error: "rate_limited" }, headers: { "Retry-After": "900" } });
    const user = userEvent.setup();
    gate(server);
    const form = await signIn(user, { password: "fake-wrong-password-again" });
    expect(await screen.findByText(CANT_CHECK, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText(APP)).toBeNull();
    expect(screen.getByRole("form", { name: "Sign in" })).toBe(form);
    expect(screen.queryByText("Signed in.")).toBeNull();
    expect(await getMeta(db, "token")).toBeUndefined();
    expect(await getMeta(db, "needsPassphrase")).toBeUndefined();
    expect(await db.syncMeta.get("journalCandidate")).toBeUndefined();
  });

  it("I5: offline (the server can't be reached) keeps the Sign in screen too", async () => {
    const server = new FakeSyncServer(token);
    server.inject({ networkError: true }, { networkError: true }, { networkError: true });
    const user = userEvent.setup();
    gate(server);
    await signIn(user);
    expect(await screen.findByText(CANT_CHECK, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText(APP)).toBeNull();
    expect(await getMeta(db, "token")).toBeUndefined();
    expect(await loadJournalKey(db)).toBeUndefined();
  });

  it("M4: on the Sync page a wrong password keeps the Sign in form (not swapped for Sign in again)", async () => {
    const user = userEvent.setup();
    const server = new FakeSyncServer(token);
    render(<SyncPage controller={new SyncController({ db, fetch: server.fetch })} />);
    const form = await signIn(user, { password: "fake-typo-password" });
    expect(await screen.findByText(WRONG_PASSWORD, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Sign in" })).toBe(form);
    expect(screen.queryByRole("form", { name: "Sign in again" })).toBeNull();
  });

  it("I2: the shared-browser probe: Sign out locks the journal; 'Use without signing in' can't open it; the password still does", async () => {
    const user = userEvent.setup();
    const server = new FakeSyncServer(token);
    const first = gate(server);
    await signIn(user);
    await screen.findByText(APP, {}, { timeout: 8000 });
    await waitFor(async () => expect(await loadJournalKey(db)).toBeTruthy(), { timeout: 8000 });
    const sealed = (await db.journal.toArray()).map((r) => r.id).sort();
    expect(sealed).toContain("verifier");
    first.view.unmount();

    // She signs out on the Sync page.
    const page = render(<SyncPage controller={new SyncController({ db, fetch: server.fetch })} />);
    const out = await screen.findByRole("form", { name: "Sign out" });
    await user.type(within(out).getByLabelText("Password"), PASSWORD);
    await user.click(within(out).getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(SIGNED_OUT, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(await loadJournalKey(db)).toBeUndefined();
    for (const k of ["journalKey", "journalCandidate", "journalPendingWrap", "journalDeviceWrap"]) {
      expect(await db.syncMeta.get(k)).toBeUndefined();
    }
    expect(await db.syncMeta.get("journalSignedOutSeal")).toBeTruthy(); // sealed, not destroyed
    // Every sealed row stays.
    expect((await db.journal.toArray()).map((r) => r.id).sort()).toEqual(sealed);
    page.unmount();

    // The next person: the Sign in screen, "Use without signing in", then the Journal.
    localStorage.clear();
    const next = gate(server);
    await user.click(await screen.findByRole("button", { name: SKIP_BUTTON }));
    await screen.findByText(APP);
    next.view.unmount();
    renderApp("/journal/morning", "2026-10-28");
    expect(await screen.findByRole("heading", { name: "Unlock journal" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Today's morning page")).toBeNull();
    expect(await loadJournalKey(db)).toBeUndefined();
    // Her password opens it again (nothing sealed was lost).
    await user.type(within(screen.getByRole("form", { name: "Unlock journal" })).getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByLabelText("Today's morning page", {}, { timeout: 8000 })).toBeInTheDocument();
  }, 30_000);

  it("I4: the Together sign-in is its own autofill section, never Esmeworld's username and password", async () => {
    gate();
    const esme = await screen.findByRole("form", { name: "Sign in" });
    render(<TogetherBox />);
    const together = await screen.findByRole("form", { name: "Sign in to Together" });
    expect(together).toHaveAttribute("name", "together");
    const email = together.querySelector('input[type="email"]')!;
    const pass = together.querySelector('input[type="password"]')!;
    expect(email).toHaveAttribute("autocomplete", "section-together username");
    expect(email).toHaveAttribute("name", "together-email");
    expect(pass).toHaveAttribute("autocomplete", "section-together current-password");
    expect(pass).toHaveAttribute("name", "together-password");
    const ours = [...esme.querySelectorAll("input")].map((i) => [i.getAttribute("name"), i.getAttribute("autocomplete")]);
    for (const [name, auto] of ours) {
      expect(name ?? "").not.toMatch(/together/);
      expect(auto ?? "").not.toMatch(/section-together/);
    }
  });

  it("M7: every sign-in form's submit is prevented (the password never goes anywhere)", async () => {
    gate();
    const form = await screen.findByRole("form", { name: "Sign in" });
    const event = new Event("submit", { bubbles: true, cancelable: true });
    form.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("M7: the app itself puts the Sign in screen in front on a fresh device, and not on a signed-in one", async () => {
    const view = render(<App />);
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeInTheDocument();
    view.unmount();
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    render(<App />);
    await waitFor(() => expect(document.querySelector(".app-shell")).not.toBeNull());
    expect(screen.queryByRole("form", { name: "Sign in" })).toBeNull();
  });

  it("a wrong password in Sign out signs nothing out: the form stays as it was (no successful submit), and says so; the other button signs out without locking", async () => {
    const user = userEvent.setup();
    const server = new FakeSyncServer(token);
    const first = gate(server);
    await signIn(user);
    await screen.findByText(APP, {}, { timeout: 8000 });
    await waitFor(async () => expect(await loadJournalKey(db)).toBeTruthy(), { timeout: 8000 });
    first.view.unmount();
    render(<SyncPage controller={new SyncController({ db, fetch: server.fetch })} />);
    const out = await screen.findByRole("form", { name: "Sign out" });
    const field = within(out).getByLabelText("Password");
    await user.type(field, "fake-not-her-password");
    await user.click(within(out).getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(PASSWORD_DIDNT_MATCH, {}, { timeout: 8000 })).toBeInTheDocument();
    // Nothing changed, and the very same form is still there with what she typed (a browser
    // sees a failed submit, not a successful one, so it doesn't offer to save it).
    expect(screen.getByRole("form", { name: "Sign out" })).toBe(out);
    expect(field).toBeInTheDocument();
    expect(field).toHaveValue("fake-not-her-password");
    expect(screen.queryByRole("form", { name: "Sign in" })).toBeNull();
    expect(await getMeta(db, "token")).toBe(token);
    expect(await loadJournalKey(db)).toBeTruthy();
    expect(await db.syncMeta.get("journalSignedOutSeal")).toBeUndefined();

    // "Sign out without locking my journal": sync stops, the journal stays as it is, said plainly.
    await user.click(within(out).getByRole("button", { name: "Sign out without locking my journal" }));
    expect(await screen.findByText(SIGNED_OUT_JOURNAL_OPEN)).toBeInTheDocument();
    expect(await getMeta(db, "token")).toBeUndefined();
    expect(await loadJournalKey(db)).toBeTruthy();
  }, 30_000);

  it("the right password after a wrong one signs out and seals", async () => {
    const user = userEvent.setup();
    const server = new FakeSyncServer(token);
    const first = gate(server);
    await signIn(user);
    await screen.findByText(APP, {}, { timeout: 8000 });
    await waitFor(async () => expect(await loadJournalKey(db)).toBeTruthy(), { timeout: 8000 });
    first.view.unmount();
    render(<SyncPage controller={new SyncController({ db, fetch: server.fetch })} />);
    const out = await screen.findByRole("form", { name: "Sign out" });
    const field = within(out).getByLabelText("Password");
    await user.type(field, "fake-not-her-password");
    await user.click(within(out).getByRole("button", { name: "Sign out" }));
    await screen.findByText(PASSWORD_DIDNT_MATCH, {}, { timeout: 8000 });
    await user.clear(field);
    await user.type(field, PASSWORD);
    await user.click(within(out).getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(SIGNED_OUT, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(await loadJournalKey(db)).toBeUndefined();
  }, 30_000);

  it("fix round 2, C1: password reset on the server, Sign in again on a device without S, then Sign out: the current password still opens everything", async () => {
    const OLD = "fake-c1-original-password-2d7e";
    const user = userEvent.setup();
    // The journal was made with OLD on a device from before the re-key update (no S here).
    const old = await keyFor(OLD);
    await db.syncMeta.put({ key: "journalKey", value: { key: old.key, mac: old.mac, fp: old.fp, id: "pre-update" } });
    await db.journal.put(await verifierRow(old));
    await db.syncMeta.bulkPut([{ key: "serverUrl", value: ADDRESS }, { key: "needsPassphrase", value: true }]);
    // The server now takes PASSWORD only; "Sign in again" with it.
    const server = new FakeSyncServer(token);
    render(<SyncPage controller={new SyncController({ db, fetch: server.fetch })} />);
    const again = await screen.findByRole("form", { name: "Sign in again" });
    await user.type(within(again).getByLabelText("Username"), USERNAME);
    await user.type(within(again).getByLabelText("Password"), PASSWORD);
    await user.click(within(again).getByRole("button", { name: "Sign in" }));
    await waitFor(async () => expect(await getMeta(db, "acceptedToken")).toBe(token), { timeout: 8000 });
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign out" })).toBeEnabled(), { timeout: 8000 });
    // Sign out with the current password: the journal can't be sealed with it here, so it stays open.
    const out = screen.getByRole("form", { name: "Sign out" });
    await user.type(within(out).getByLabelText("Password"), PASSWORD);
    await user.click(within(out).getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(SIGNED_OUT_NO_SECRET, {}, { timeout: 8000 })).toBeInTheDocument();
    expect((await loadJournalKey(db))!.fp).toBe(old.fp);
    expect(await db.syncMeta.get("journalPendingWrap")).toBeTruthy(); // the wrap for PASSWORD still waits
    expect(await confirmJournalKey(db)).toBe("confirmed");
  }, 30_000);

  it("fix round 2, RI2: Sign out waits for a save under way (it can't be undone by one finishing later)", async () => {
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    let release!: () => void;
    const gateFetch = new Promise<void>((r) => (release = r));
    const server = new FakeSyncServer(token);
    const slow: typeof fetch = async (input, init) => {
      await gateFetch;
      return server.fetch(input, init);
    };
    const user = userEvent.setup();
    render(<SyncPage controller={new SyncController({ db, fetch: slow })} />);
    // A save under way: Advanced's Save (the old Save) with the password.
    const adv = await screen.findByRole("form", { name: "Advanced" });
    await user.type(within(adv).getByLabelText("Password"), PASSWORD);
    await user.click(within(adv).getByRole("button", { name: "Save" }));
    const out = screen.getByRole("form", { name: "Sign out" });
    await waitFor(() => expect(within(out).getByRole("button", { name: "Sign out" })).toBeDisabled());
    // Even a submit that gets through is refused while the save runs.
    within(out).getByRole("button", { name: "Sign out" }).removeAttribute("disabled");
    await user.click(within(out).getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(WAIT_FOR_SAVE)).toBeInTheDocument();
    expect(await getMeta(db, "token")).toBe(token);
    release();
    await waitFor(() => expect(within(screen.getByRole("form", { name: "Sign out" })).getByRole("button", { name: "Sign out" })).toBeEnabled(), { timeout: 8000 });
  }, 30_000);

});

describe("fix round 2c (FI1): a failed sign-in on a signed-out device never opens its sealed journal", () => {
  /** Signs in on the Sign in screen, then signs out with the password: the journal is sealed here. */
  async function sealedDevice(user: ReturnType<typeof userEvent.setup>, server: FakeSyncServer) {
    const first = gate(server);
    await signIn(user);
    await screen.findByText(APP, {}, { timeout: 8000 });
    await waitFor(async () => expect(await loadJournalKey(db)).toBeTruthy(), { timeout: 8000 });
    first.view.unmount();
    const page = render(<SyncPage controller={new SyncController({ db, fetch: server.fetch })} />);
    const out = await screen.findByRole("form", { name: "Sign out" });
    await user.type(within(out).getByLabelText("Password"), PASSWORD);
    await user.click(within(out).getByRole("button", { name: "Sign out" }));
    await screen.findByText(SIGNED_OUT, {}, { timeout: 8000 });
    page.unmount();
    localStorage.clear();
    const seal = (await db.syncMeta.get("journalSignedOutSeal"))?.value;
    expect(seal).toBeTruthy();
    expect(await loadJournalKey(db)).toBeUndefined();
    return seal;
  }

  /** Still sealed exactly as before, nothing usable left, sync off. */
  async function stillSealed(seal: unknown) {
    expect((await db.syncMeta.get("journalSignedOutSeal"))?.value).toEqual(seal);
    expect(await loadJournalKey(db)).toBeUndefined();
    expect(await db.syncMeta.get("journalCandidate")).toBeUndefined();
    expect(await db.syncMeta.get("journalPendingWrap")).toBeUndefined();
    expect(await getMeta(db, "token")).toBeUndefined();
    expect(await confirmJournalKey(db)).toBe("locked");
  }

  it("offline (the reviewer's F-SHARED-OFFLINE): stays sealed", async () => {
    const user = userEvent.setup();
    const server = new FakeSyncServer(token);
    const seal = await sealedDevice(user, server);
    server.inject({ networkError: true }, { networkError: true }, { networkError: true });
    gate(server);
    await signIn(user);
    expect(await screen.findByText(CANT_CHECK, {}, { timeout: 8000 })).toBeInTheDocument();
    await stillSealed(seal);
  }, 30_000);

  it("refused, the password changed on the server since (the reviewer's F-SHARED-401): stays sealed", async () => {
    const user = userEvent.setup();
    const server = new FakeSyncServer(token);
    const seal = await sealedDevice(user, server);
    (server as unknown as { token: string }).token = await deriveToken("fake-newer-server-password-5a0b");
    gate(server);
    await signIn(user);
    expect(await screen.findByText(WRONG_PASSWORD, {}, { timeout: 8000 })).toBeInTheDocument();
    await stillSealed(seal);
  }, 30_000);

  it("429 (waiting after wrong tries): stays sealed", async () => {
    const user = userEvent.setup();
    const server = new FakeSyncServer(token);
    const seal = await sealedDevice(user, server);
    server.inject({ status: 429, body: { error: "rate_limited" }, headers: { "Retry-After": "900" } });
    gate(server);
    await signIn(user);
    expect(await screen.findByText(CANT_CHECK, {}, { timeout: 8000 })).toBeInTheDocument();
    await stillSealed(seal);
  }, 30_000);

  it("accepted: the same journal comes back from the seal, and the seal goes", async () => {
    const user = userEvent.setup();
    const server = new FakeSyncServer(token);
    await sealedDevice(user, server);
    gate(server);
    await signIn(user);
    expect(await screen.findByText(APP, {}, { timeout: 8000 })).toBeInTheDocument();
    await waitFor(async () => expect((await loadJournalKey(db))?.fp).toBe((await keyFor(PASSWORD)).fp), { timeout: 8000 });
    expect(await db.syncMeta.get("journalSignedOutSeal")).toBeUndefined();
  }, 30_000);

  it("Unlock (local, explicit) still opens the seal with the password, no server needed", async () => {
    const user = userEvent.setup();
    const server = new FakeSyncServer(token);
    await sealedDevice(user, server);
    expect(await unlockJournalDirect(PASSWORD)).toBe("ok");
    expect(await db.syncMeta.get("journalSignedOutSeal")).toBeUndefined();
  }, 30_000);
});

describe("fix round 3 (real-browser runs)", () => {
  it("a sign-in whose first sync was a run that never tried its password (it started before) still signs in", async () => {
    const user = userEvent.setup();
    const server = new FakeSyncServer(token);
    const controller = new SyncController({ db, fetch: server.fetch });
    const real = controller.syncNow.bind(controller);
    let first = true;
    // The run the sign-in joins answered before its token existed: no sync with it happened.
    controller.syncNow = async () => {
      if (first) {
        first = false;
        return;
      }
      return real();
    };
    render(<SyncPage controller={controller} />);
    const form = await signIn(user);
    expect(await screen.findByText(signedInAs(USERNAME), {}, { timeout: 8000 })).toBeInTheDocument();
    // The signed-in view replaces the Sign in form (what e2e:sync checks after "Last synced").
    expect(form).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Sign in" })).toBeNull();
    expect(screen.getByText(/^Last synced /)).toBeInTheDocument();
    expect(await getMeta(db, "token")).toBe(token);
  });

  it("the Sync page shows its fields at once when the app already has the settings (no empty page first)", async () => {
    const controller = new SyncController({ db, fetch: new FakeSyncServer(token).fetch });
    await controller.reload();
    expect(controller.getState().loaded).toBe(true);
    render(<SyncPage controller={controller} />);
    expect(screen.getByRole("form", { name: "Sign in" })).toBeInTheDocument();
    expect(document.querySelectorAll("input").length).toBeGreaterThan(0);
  });
});
