import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import { db } from "../data/db";
import { FakeSyncServer } from "../sync/fakeServer";
import { SyncController } from "../sync/controller";
import { DEFAULT_SYNC_URL, getMeta, saveSyncSettings } from "../sync/engine";
import { readSyncGate } from "../data/syncGate";
import { deriveToken } from "../sync/token";
import { deriveJournalKey, deriveJournalKeyAndFp, openJson, sealJson } from "../journal/crypto";
import { confirmedDevice } from "../test/journalKey";
import { loadJournalKey } from "../journal/keyStore";
import { syncController } from "../sync";
import { Sidebar } from "./Sidebar";
import { LOCKOUT_LINE, SIGNED_OUT_PLAIN, SyncPage } from "./SyncPage";

// Obviously fake: never a real passphrase.
const PASSPHRASE = "fake-passphrase-for-tests-only-7f3a";
const ADDRESS = "https://sync.example.test";
const USERNAME = "pretend.person@example.test";

let token: string;
beforeAll(async () => {
  token = await deriveToken(PASSPHRASE);
});

beforeEach(async () => {
  await db.items.clear();
  await db.goals.clear();
  await db.pending.clear();
  await db.syncMeta.clear();
  await db.journal.clear();
  localStorage.clear();
});
afterEach(() => vi.unstubAllEnvs());

function setup() {
  const server = new FakeSyncServer(token);
  const controller = new SyncController({ db, fetch: server.fetch });
  render(<SyncPage controller={controller} />);
  return { server, controller };
}

/** Every value in every object store of every IndexedDB database, as text. */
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
  for (let i = 0; i < localStorage.length; i++) out.push(localStorage.getItem(localStorage.key(i)!) ?? "");
  for (let i = 0; i < sessionStorage.length; i++) out.push(sessionStorage.getItem(sessionStorage.key(i)!) ?? "");
  return out.join("\n");
}

describe("SyncPage", () => {
  it("saves only the derived token, clears the passphrase field, and syncs", async () => {
    const user = userEvent.setup();
    await db.items.add({ id: "x", kind: "task", title: "Mine", links: [], areaId: "art", priority: 2,
      status: "open", createdAt: "2026-10-01", touchedAt: "2026-10-01" });
    const { server } = setup();
    await user.clear(await screen.findByLabelText("Sync address")); // replaces the default address
    await user.type(screen.getByLabelText("Sync address"), ADDRESS);
    await user.type(screen.getByLabelText("Username"), USERNAME);
    const field = screen.getByLabelText("Password");
    expect(field).toHaveAttribute("type", "password");
    await user.type(field, PASSPHRASE);
    await user.click(within(screen.getByRole("form", { name: "Sign in" })).getByRole("button", { name: "Sign in" }));
    await waitFor(async () => expect(await getMeta(db, "token")).toBe(token));
    expect(field).toHaveValue("");
    expect(await getMeta(db, "serverUrl")).toBe(ADDRESS);
    await waitFor(() => expect(server.rows.size).toBe(1));
    expect(await screen.findByText(/^Last synced /)).toBeInTheDocument();

    const stored = await everythingStored();
    expect(stored).toContain(token); // the token is stored (documented on the page)
    expect(stored).not.toContain(PASSPHRASE);
    expect(stored).not.toContain(PASSPHRASE.normalize("NFD"));
    expect(screen.queryByDisplayValue(PASSPHRASE)).toBeNull();
  });

  it("Save makes a journal key from the same passphrase, confirmed once the server accepts it (never the passphrase stored)", async () => {
    const user = userEvent.setup();
    setup();
    await user.clear(await screen.findByLabelText("Sync address"));
    await user.type(screen.getByLabelText("Sync address"), ADDRESS);
    await user.type(screen.getByLabelText("Username"), USERNAME);
    await user.type(screen.getByLabelText("Password"), PASSPHRASE);
    const signIn = within(screen.getByRole("form", { name: "Sign in" })).getByRole("button", { name: "Sign in" });
    await user.click(signIn);
    // Sign in stays disabled until both derivations are done (no overlapping saves); then the
    // page shows the signed-in view.
    expect(signIn).toBeDisabled();
    expect(await screen.findByText(`Signed in as ${USERNAME}.`, {}, { timeout: 5000 })).toBeInTheDocument();
    await waitFor(async () => expect(await loadJournalKey(db)).toBeTruthy(), { timeout: 5000 });
    const { key } = (await loadJournalKey(db))!;
    expect(key.extractable).toBe(false);
    // The same key the Journal's unlock would make: it opens what that key seals.
    const sealed = await sealJson(await deriveJournalKey(PASSPHRASE), { a: 1 }, "x");
    expect(await openJson(key, sealed, "x")).toEqual({ a: 1 });
    expect(await db.journal.get("verifier")).toBeTruthy();
    expect(await everythingStored()).not.toContain(PASSPHRASE);
  });

  it("a mistyped passphrase on Save never replaces a confirmed journal key, and is refused by the server", async () => {
    const user = userEvent.setup();
    const { server } = setup();
    const jk = await deriveJournalKeyAndFp(PASSPHRASE);
    await confirmedDevice(db, jk);
    await user.clear(await screen.findByLabelText("Sync address"));
    await user.type(screen.getByLabelText("Sync address"), ADDRESS);
    await user.type(screen.getByLabelText("Username"), USERNAME);
    await user.type(screen.getByLabelText("Password"), "fake-mistyped-passphrase");
    await user.click(within(screen.getByRole("form", { name: "Sign in" })).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(server.syncRequests.length).toBeGreaterThan(0));
    await waitFor(async () => expect(await db.syncMeta.get("journalCandidate")).toBeUndefined(), { timeout: 5000 });
    expect((await loadJournalKey(db))!.fp).toBe(jk.fp);
  });

  it("says that wrong passwords are limited and how long to wait", async () => {
    setup();
    expect(await screen.findByText(LOCKOUT_LINE)).toBeInTheDocument();
  });

  it("prefills the address from VITE_SYNC_URL", async () => {
    vi.stubEnv("VITE_SYNC_URL", "https://prefilled.example.test");
    setup();
    expect(await screen.findByLabelText("Sync address")).toHaveValue("https://prefilled.example.test");
  });

  it("shows how many changes are waiting and when it last synced", async () => {
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    await db.syncMeta.put({ key: "lastSyncedAt", value: new Date(2026, 9, 28, 9, 5).getTime() });
    await db.items.bulkAdd([
      { id: "a", kind: "task", title: "A", links: [], areaId: "art", priority: 2, status: "open", createdAt: "2026-10-01", touchedAt: "2026-10-01" },
      { id: "b", kind: "task", title: "B", links: [], areaId: "art", priority: 2, status: "open", createdAt: "2026-10-01", touchedAt: "2026-10-01" },
    ]);
    setup();
    expect(await screen.findByText("2 changes waiting")).toBeInTheDocument();
    expect(screen.getByText(/^Last synced /)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Sync address")).toHaveValue(ADDRESS)); // under Advanced
  });

  it("says how many items from another device could not be read yet", async () => {
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    const data = { id: "q", areaId: "garden" };
    await db.quarantine.bulkPut([
      { table: "items", id: "q1", updatedAt: 5, data, reason: "x", cursor: 1 },
      { table: "goals", id: "q2", updatedAt: 6, data, reason: "x", cursor: 1 },
    ]);
    setup();
    expect(await screen.findByText("2 items from another device couldn't be read yet")).toBeInTheDocument();
    await db.quarantine.clear();
  });

  it("counts changes the server refused (kept here) apart from changes waiting", async () => {
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    await db.items.add({ id: "s", kind: "task", title: "S", links: [], areaId: "art", priority: 2,
      status: "open", createdAt: "2026-10-01", touchedAt: "2026-10-01" });
    const p = (await db.pending.get(["items", "s"]))!;
    await db.pending.put({ ...p, stuck: true });
    setup();
    expect(await screen.findByText("1 change could not be sent. It is kept on this device.")).toBeInTheDocument();
    expect(screen.queryByText(/changes? waiting/)).toBeNull();
  });

  it("asks to sign in again after the password was not accepted", async () => {
    await db.syncMeta.bulkPut([{ key: "serverUrl", value: ADDRESS }, { key: "needsPassphrase", value: true }]);
    setup();
    expect(await screen.findByText("Your password was not accepted. Sign in again to keep syncing.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sign in again" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Sign in again" })).toBeInTheDocument();
  });

  it("Sign out (Stop syncing) forgets the token and keeps the data", async () => {
    const user = userEvent.setup();
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    await db.items.add({ id: "keep", kind: "task", title: "Keep", links: [], areaId: "art", priority: 2,
      status: "open", createdAt: "2026-10-01", touchedAt: "2026-10-01" });
    setup();
    await user.click(await screen.findByRole("button", { name: "Sign out without locking my journal" }));
    await waitFor(async () => expect(await getMeta(db, "token")).toBeUndefined());
    expect(await db.items.get("keep")).toBeTruthy();
    expect(await screen.findByText(SIGNED_OUT_PLAIN)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("Sync now runs a sync", async () => {
    const user = userEvent.setup();
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    const { server } = setup();
    const button = await screen.findByRole("button", { name: "Sync now" });
    await waitFor(() => expect(button).toBeEnabled()); // enabled once the stored settings are read
    await user.click(button);
    await waitFor(() => expect(server.syncRequests).toHaveLength(1));
  });

  it("after a refused password, Sign out is still offered and turns sync off", async () => {
    const user = userEvent.setup();
    await db.syncMeta.bulkPut([{ key: "serverUrl", value: ADDRESS }, { key: "needsPassphrase", value: true }]);
    setup();
    await user.click(await screen.findByRole("button", { name: "Sign out without locking my journal" }));
    await waitFor(async () => expect(await getMeta(db, "needsPassphrase")).toBeUndefined());
    expect(await screen.findByText(SIGNED_OUT_PLAIN)).toBeInTheDocument();
    expect(await readSyncGate(db.syncMeta)).toEqual({ syncOn: false, firstPullDone: false });
  });

  it("a fresh page offers the deployed sync address; a saved address wins over it", async () => {
    setup();
    expect(await screen.findByLabelText("Sync address")).toHaveValue(DEFAULT_SYNC_URL);
    expect(DEFAULT_SYNC_URL).toBe("https://esmeworld-sync.esme-brain.workers.dev");
  });

  it("a saved address is shown instead of the default", async () => {
    await saveSyncSettings(db, { serverUrl: ADDRESS, token });
    setup();
    await waitFor(() => expect(screen.getByLabelText("Sync address")).toHaveValue(ADDRESS));
  });
});

describe("Sidebar sync link", () => {
  it("sits beside Backup and says when she needs to sign in again", async () => {
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Sync" })).toHaveAttribute("href", "/sync");
    expect(screen.getByRole("link", { name: "Sync" }).className).toBe(screen.getByRole("link", { name: "Backup" }).className);
    await db.syncMeta.put({ key: "needsPassphrase", value: true });
    await act(() => syncController.reload());
    expect(screen.getByRole("link", { name: "Sync (sign in again)" })).toBeInTheDocument();
    await db.syncMeta.clear();
    await act(() => syncController.reload());
  });
});
