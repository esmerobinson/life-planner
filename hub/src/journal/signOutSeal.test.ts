import { db } from "../data/db";
import { fileAad, openBytes, sealBytes, toBase64 } from "./crypto";
import {
  ACCEPTED_TOKEN_META, JOURNAL_PENDING_WRAP_META, JOURNAL_RETIRED_META, SIGNED_OUT_SEAL_META, confirmJournalKey, journalSecretForPairing,
  loadJournalKey, restoreSignedOutJournal, saveJournalKeyFromSync, sealJournalForSignOut, unlockJournal,
} from "./keyStore";
import { confirmedDevice, keyFor, verifierRow } from "../test/journalKey";
import { saveSyncSettings } from "../sync/engine";
import { deriveToken } from "../sync/token";

// Sign out seals the journal under her password and never destroys a key (simple sign-in, fix
// round 2: re-review C1, RI1). Fictional passwords only.
const PASS = "fake-seal-password-for-tests-3f1c";
const OLD = "fake-seal-old-password-for-tests-8b2d";
const RETIRED = "fake-seal-retired-password-for-tests-61e0";
const ADDRESS = "https://sync.example.test";

beforeEach(async () => {
  await Promise.all([db.journal.clear(), db.syncMeta.clear(), db.pending.clear(), db.files.clear()]);
});

/** This device syncs with `password` (accepted), its journal made with `journalPassword`. */
async function syncsWith(password: string) {
  const token = await deriveToken(password);
  await saveSyncSettings(db, { serverUrl: ADDRESS, token });
  await db.syncMeta.put({ key: ACCEPTED_TOKEN_META, value: token });
}

/** A device whose journal (made with PASS) is open here with its own copy of S. */
async function openWithSecret() {
  await db.journal.put(await verifierRow(await keyFor(PASS)));
  expect(await unlockJournal(db, PASS)).toBe("ok");
  const s = await journalSecretForPairing(db);
  expect(s).toBeTruthy();
  s!.fill(0);
}

describe("Sign out's journal seal", () => {
  it("no password, or a wrong one: nothing of the journal is touched", async () => {
    await syncsWith(PASS);
    await openWithSecret();
    expect(await sealJournalForSignOut(db, "")).toBe("unchecked");
    expect(await sealJournalForSignOut(db, "fake-not-her-password")).toBe("wrong");
    expect(await loadJournalKey(db)).toBeTruthy();
    expect(await db.syncMeta.get(SIGNED_OUT_SEAL_META)).toBeUndefined();
  });

  it("no journal open here: a password that isn't this device's is still 'wrong', and nothing is dropped", async () => {
    await syncsWith(PASS);
    await db.syncMeta.put({ key: JOURNAL_PENDING_WRAP_META, value: { pretend: true } });
    expect(await sealJournalForSignOut(db, "fake-not-her-password")).toBe("wrong");
    expect(await db.syncMeta.get(JOURNAL_PENDING_WRAP_META)).toBeTruthy();
    expect(await sealJournalForSignOut(db, PASS)).toBe("not-open");
  });

  it("her password: sealed (no usable key left, nothing opens it without the password); the same password restores it exactly", async () => {
    await syncsWith(PASS);
    await openWithSecret();
    const fp = (await loadJournalKey(db))!.fp;
    expect(await sealJournalForSignOut(db, PASS)).toBe("locked");
    expect(await loadJournalKey(db)).toBeUndefined();
    expect(await confirmJournalKey(db)).toBe("locked"); // nothing confirms it by itself
    const seal = (await db.syncMeta.get(SIGNED_OUT_SEAL_META))!.value as { salt: string; ct: string };
    expect(seal.salt).toHaveLength(24); // 16 fresh random bytes
    expect(JSON.stringify(seal)).not.toContain(PASS);
    expect(await unlockJournal(db, "fake-not-her-password")).toBe("wrong");
    expect(await loadJournalKey(db)).toBeUndefined();
    expect(await unlockJournal(db, PASS)).toBe("ok");
    expect((await loadJournalKey(db))!.fp).toBe(fp);
    expect(await db.syncMeta.get(SIGNED_OUT_SEAL_META)).toBeUndefined();
    const s = await journalSecretForPairing(db); // its own copy of S is back too
    expect(s).toBeTruthy();
    s!.fill(0);
  });

  it("each seal has its own salt", async () => {
    await syncsWith(PASS);
    await openWithSecret();
    await sealJournalForSignOut(db, PASS);
    const a = ((await db.syncMeta.get(SIGNED_OUT_SEAL_META))!.value as { salt: string }).salt;
    await unlockJournal(db, PASS);
    await sealJournalForSignOut(db, PASS);
    const b = ((await db.syncMeta.get(SIGNED_OUT_SEAL_META))!.value as { salt: string }).salt;
    expect(a).not.toBe(b);
  });

  it("the restore Sign in runs once the server accepted the password brings it back; another password doesn't", async () => {
    await syncsWith(PASS);
    await openWithSecret();
    const fp = (await loadJournalKey(db))!.fp;
    await sealJournalForSignOut(db, PASS);
    expect(await restoreSignedOutJournal(db, "fake-not-her-password")).toBe(false);
    expect(await db.syncMeta.get(SIGNED_OUT_SEAL_META)).toBeTruthy();
    expect(await restoreSignedOutJournal(db, PASS)).toBe(true);
    expect((await loadJournalKey(db))!.fp).toBe(fp);
  });

  it("C1: a device without S whose password was reset on the server: Sign out with the current password leaves the journal open and every key in place", async () => {
    // The journal was made with OLD; this device's key predates the re-key update (no S). The
    // password was reset to PASS on the server and this device signed in again with it.
    await confirmedDevice(db, await keyFor(OLD));
    await syncsWith(PASS);
    await saveJournalKeyFromSync(db, PASS); // the "Sign in again": a pending wrap waits for the old password
    const pending = await db.syncMeta.get(JOURNAL_PENDING_WRAP_META);
    expect(pending).toBeTruthy();
    expect(await sealJournalForSignOut(db, PASS)).toBe("no-secret");
    // Untouched: the current password's journal is still open here, the waiting wrap still there.
    expect((await loadJournalKey(db))!.fp).toBe((await keyFor(OLD)).fp);
    expect(await db.syncMeta.get(JOURNAL_PENDING_WRAP_META)).toEqual(pending);
    expect(await db.syncMeta.get(SIGNED_OUT_SEAL_META)).toBeUndefined();
  });

  it("C1, with the journal's own (old) password: that gives S, so it is sealed and the old password restores it", async () => {
    await confirmedDevice(db, await keyFor(OLD));
    await syncsWith(PASS);
    expect(await sealJournalForSignOut(db, OLD)).toBe("locked");
    expect(await loadJournalKey(db)).toBeUndefined();
    expect(await unlockJournal(db, OLD)).toBe("ok");
    expect((await loadJournalKey(db))!.fp).toBe((await keyFor(OLD)).fp);
  });

  it("RI1: retired keys are never removed; a photo sealed with one is readable again once the journal is open", async () => {
    // Locked here (another journal key won): only the retired key opens this photo.
    const retired = await keyFor(RETIRED);
    await db.syncMeta.put({ key: JOURNAL_RETIRED_META, value: [{ key: retired.key, mac: retired.mac, fp: retired.fp }] });
    const jpeg = new Uint8Array([255, 216, 255, 1, 2, 3]);
    const sealed = await sealBytes(retired.key, jpeg, fileAad("photo-1"));
    await db.files.put({
      id: "photo-1", mime: "image/jpeg", data: sealed.ct, iv: sealed.iv, width: 1, height: 1, createdAt: "2026-10-01",
      encrypted: true, fp: retired.fp, updatedAt: 1,
    } as never);
    await db.journal.put(await verifierRow(await keyFor(PASS)));
    await syncsWith(PASS);
    expect(await sealJournalForSignOut(db, PASS)).toBe("not-open");
    expect(((await db.syncMeta.get(JOURNAL_RETIRED_META))!.value as unknown[]).length).toBe(1);

    // She unlocks with her password: the repair pass re-seals the photo with her key.
    expect(await unlockJournal(db, PASS)).toBe("ok");
    const f = (await db.files.get("photo-1"))!;
    const jk = (await loadJournalKey(db))!;
    expect(f.fp).toBe(jk.fp);
    expect(toBase64(await openBytes(jk.key, { iv: f.iv!, ct: f.data }, fileAad("photo-1")))).toBe(toBase64(jpeg));
  });

  it("RI1: the seal keeps retired keys too (open journal, a retired-key photo the repair pass couldn't fix yet)", async () => {
    await syncsWith(PASS);
    await openWithSecret();
    const retired = await keyFor(RETIRED);
    const value = [{ key: retired.key, mac: retired.mac, fp: retired.fp }];
    await db.syncMeta.put({ key: JOURNAL_RETIRED_META, value });
    expect(await sealJournalForSignOut(db, PASS)).toBe("locked");
    expect(((await db.syncMeta.get(JOURNAL_RETIRED_META))!.value as { fp: string }[])[0]!.fp).toBe(retired.fp);
  });
});
