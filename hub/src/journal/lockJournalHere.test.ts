import { db } from "../data/db";
import { journalAad, sealJson } from "./crypto";
import {
  JOURNAL_CANDIDATE_META, JOURNAL_DEVICE_WRAP_META, JOURNAL_KEY_META, JOURNAL_PENDING_WRAP_META, JOURNAL_RETIRED_META, confirmJournalKey,
  loadJournalKey, lockJournalHere, unlockJournal,
} from "./keyStore";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { saveSyncSettings } from "../sync/engine";
import { deriveToken } from "../sync/token";

// Sign out locks the journal here (simple sign-in, fix round 1, review I2). Fictional passwords.
const PASS = "fake-lock-journal-password-1e9d";
const OTHER = "fake-lock-journal-retired-password-77aa";

beforeEach(async () => {
  await Promise.all([db.journal.clear(), db.syncMeta.clear(), db.pending.clear()]);
});

/** A row sealed with `passphrase`'s key (an AAD for another id, so nothing can re-seal it). */
async function rowSealedWith(passphrase: string, date: string, unreadable = false) {
  const jk = await keyFor(passphrase);
  const id = `morning:${date}`;
  return { id, kind: "morning" as const, date, fp: jk.fp, ...(await sealJson(jk.key, { t: "Pretend words" }, journalAad(unreadable ? "elsewhere" : id))) };
}

describe("lockJournalHere", () => {
  it("removes every key that opens the journal here and keeps every sealed row; the password opens it again", async () => {
    await saveSyncSettings(db, { serverUrl: "https://sync.example.test", token: await deriveToken(PASS) });
    await confirmedDevice(db, await keyFor(PASS));
    await db.journal.put(await rowSealedWith(PASS, "2026-10-02"));
    await db.syncMeta.bulkPut([
      { key: JOURNAL_CANDIDATE_META, value: { pretend: true } },
      { key: JOURNAL_PENDING_WRAP_META, value: { pretend: true } },
      { key: JOURNAL_DEVICE_WRAP_META, value: { pretend: true } },
    ]);
    const rows = (await db.journal.toArray()).map((r) => r.id).sort();
    await lockJournalHere(db);
    for (const k of [JOURNAL_KEY_META, JOURNAL_CANDIDATE_META, JOURNAL_PENDING_WRAP_META, JOURNAL_DEVICE_WRAP_META]) {
      expect(await db.syncMeta.get(k)).toBeUndefined();
    }
    expect(await loadJournalKey(db)).toBeUndefined();
    expect(await confirmJournalKey(db)).toBe("locked");
    expect((await db.journal.toArray()).map((r) => r.id).sort()).toEqual(rows);
    expect(await unlockJournal(db, PASS)).toBe("ok");
    expect((await loadJournalKey(db))!.fp).toBe((await keyFor(PASS)).fp);
  });

  it("keeps a retired key only while a row here is still sealed with it (no row can become unreadable for good)", async () => {
    await confirmedDevice(db, await keyFor(PASS));
    const retired = await keyFor(OTHER);
    await db.syncMeta.put({ key: JOURNAL_RETIRED_META, value: [{ key: retired.key, mac: retired.mac, fp: retired.fp }] });
    await db.journal.put(await rowSealedWith(OTHER, "2026-10-03", true)); // the repair pass can't re-seal this one
    await lockJournalHere(db);
    expect(((await db.syncMeta.get(JOURNAL_RETIRED_META))?.value as unknown[]).length).toBe(1);
    expect(await loadJournalKey(db)).toBeUndefined();

    await db.journal.delete("morning:2026-10-03");
    await lockJournalHere(db);
    expect(await db.syncMeta.get(JOURNAL_RETIRED_META)).toBeUndefined();
  });

  it("re-seals what it can first: a row the repair pass fixes no longer needs the retired key", async () => {
    await confirmedDevice(db, await keyFor(PASS));
    const retired = await keyFor(OTHER);
    await db.syncMeta.put({ key: JOURNAL_RETIRED_META, value: [{ key: retired.key, mac: retired.mac, fp: retired.fp }] });
    await db.journal.put(await rowSealedWith(OTHER, "2026-10-04"));
    await lockJournalHere(db);
    expect((await db.journal.get("morning:2026-10-04"))!.fp).toBe((await keyFor(PASS)).fp);
    expect(await db.syncMeta.get(JOURNAL_RETIRED_META)).toBeUndefined();
  });
});
