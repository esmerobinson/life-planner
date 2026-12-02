// Where this device keeps the journal key, and how a key becomes trusted (journal brief §3,
// review C1: never seal with an unverified key).
//
// - A key made from a typed passphrase (Sync page Save, or "Unlock journal") is only a
//   CANDIDATE. A candidate never seals anything.
// - It becomes the CONFIRMED key when either
//   (a) it opens the synced verifier row (a known value sealed with the first confirmed key),
//       or the verifier carries its fingerprint but is damaged (then it is sealed afresh), or
//   (b) no verifier exists yet AND the sync server has accepted the sync token made from the
//       same passphrase in a successful sync on this device. This device then writes the verifier.
// - A confirmed key is never replaced by a candidate unless the candidate also opens the
//   verifier, and never removed by a refused passphrase (only a candidate is).
// - Refused or superseded candidates are DROPPED: they never sealed anything. Only a key that
//   was once confirmed is RETIRED (kept, never used to seal), so the repair pass can re-seal
//   the rows it sealed with the confirmed key.
//
// Keys are non-extractable CryptoKeys stored as objects in syncMeta (IndexedDB holds them;
// syncMeta is never synced and never in a backup). The passphrase is never stored or logged.
//
// Changing the sync passphrase (bugs #3, #4; journal-rekey brief). The journal key never
// changes: it is made from the journal SECRET S (crypto.ts), the bits of the FIRST passphrase.
// - Every key confirmed here from a typed passphrase also keeps this device's copy of S,
//   sealed with a device-only, non-extractable "device wrap key" (never synced, never backed up).
// - Sync page Save also keeps the passphrase's key-wrap key (KEK) as a "pending wrap", bound to
//   its sync token. Once the server has accepted exactly that token in a sync that finished
//   after it was saved, a device whose confirmed key opens the verifier writes the synced row
//   `keywrap:<kekFp>`: S sealed with that KEK. A refused (typo'd) token never gets one.
// - A candidate that doesn't open the verifier is confirmed from its passphrase's keywrap row
//   when one opens and the S inside opens the verifier (rule (a) through the wrap).
// - Rule (b) needs an acceptance that is FRESH: from a sync that finished after the candidate
//   was made (for a Save: after its token was saved). A remembered older acceptance can't
//   confirm a key the server has since stopped accepting (bug #4).
// - A confirmed key stops sealing only on positive evidence that ANOTHER key won: the synced
//   verifier carries a different fingerprint. It is retired and the device goes back to
//   "locked", so the repair pass re-seals its rows later. A verifier with this key's own
//   fingerprint that won't open is DAMAGED (the same key sealed it): it is sealed afresh with
//   the confirmed key and nothing locks (re-key review I1). A key that can't decrypt at all
//   right now (a WebCrypto or keychain refusal) changes nothing.

import type { HubDB } from "../data/db";
import { validJournal } from "../data/validate";
import type { JournalRow } from "../domain/types";
import { deriveToken } from "../sync/token";
import { JOURNAL_KEY_LOST_META } from "./unreadableKeys";
import {
  deriveJournalSecret, deriveKeyWrapKey, fileAad, fromBase64, generateDeviceWrapKey, journalAad, journalKeyFromSecret, openBytes,
  openJson, SECRET_BYTES, sealBytes, sealJson, toBase64, type JournalKey, type KeyWrapKey, type Sealed,
} from "./crypto";

/** syncMeta: the confirmed key `{key, mac, fp, id}`. */
export const JOURNAL_KEY_META = "journalKey";
/** syncMeta: the candidate key `{key, mac, fp, token, id}` waiting to be confirmed. */
export const JOURNAL_CANDIDATE_META = "journalCandidate";
/** syncMeta: retired keys `[{key, mac, fp}]` (never seal; only for the repair pass). */
export const JOURNAL_RETIRED_META = "journalRetired";
/** syncMeta (written by the sync engine): the exact token the server last accepted in a whole run. */
export const ACCEPTED_TOKEN_META = "acceptedToken";
/**
 * syncMeta (written by the sync engine): counts runs that ended with the token accepted. A
 * counter, not a clock time, so a device clock set back can't make an old acceptance look new.
 */
export const ACCEPTED_SEQ_META = "acceptedSeq";
/** syncMeta (written by the sync engine): `acceptedSeq` when the current token was saved. */
export const TOKEN_SEQ_META = "tokenSeq";
/** syncMeta: this device's own key that seals its copy of S. Non-extractable; never leaves. */
export const JOURNAL_DEVICE_WRAP_META = "journalDeviceWrap";
/** syncMeta: the KEK of a passphrase saved on the Sync page, waiting to be written as a wrap. */
export const JOURNAL_PENDING_WRAP_META = "journalPendingWrap";

/** The synced row kind holding S sealed with one passphrase's KEK. */
export const KEYWRAP_KIND = "keywrap";
/** A keywrap row's id: `keywrap:<kekFp>`. */
export const keyWrapId = (kekFp: string) => `${KEYWRAP_KIND}:${kekFp}`;
/** What this device's copy of S is bound to (the journal key it makes). */
const deviceAad = (fp: string) => `device-secret|${fp}`;

/** The verifier row's id and the value sealed in it. */
export const VERIFIER_ID = "verifier";
const VERIFIER_TEXT = "esmeworld-journal-verifier-v1";
/** How many retired keys are kept. */
const MAX_RETIRED = 5;

export interface StoredJournalKey extends JournalKey {
  /** A random id per stored key, so the UI can tell a replaced key from the same one re-read. */
  id: string;
  /**
   * This device's copy of S, sealed with the device wrap key. Absent on a key confirmed by an
   * app version before the re-key update (or when it was made without a passphrase).
   */
  s?: Sealed;
}

export interface StoredCandidate extends StoredJournalKey {
  /**
   * The sync token derived from the SAME passphrase as this key (null: made by opening the
   * verifier). Rule (b) confirms the candidate only when the server accepted exactly this
   * token, so a second Save finishing in another order can never confirm the wrong key.
   */
  token: string | null;
  /**
   * `acceptedSeq` when it was made (for a Save: when its token was saved). Rule (b) needs a
   * later acceptance. Absent on a candidate stored before the re-key update: counts as 0.
   */
  seq?: number;
  /** Its passphrase's KEK and fingerprint, to look for that passphrase's keywrap row. */
  kek?: CryptoKey;
  kekFp?: string;
  /**
   * Made from a pairing code's journal secret (2026-11-17, review I1). The code's token and S
   * are separate fields, so the server accepting the token says nothing about S: such a
   * candidate is confirmed ONLY by opening the synced verifier, never by rule (b).
   */
  fromCode?: true;
}

/** A Sync page passphrase's KEK, waiting for the server to accept its token (brief point 4). */
interface PendingWrap {
  kek: CryptoKey;
  kekFp: string;
  /** The journal fingerprint the passphrase itself makes (equal to the journal's: no wrap needed). */
  fp: string;
  token: string;
  /** `acceptedSeq` when its token was saved: only a later acceptance counts. */
  seq: number;
  id: string;
  /**
   * The passphrase's OWN journal key (and this device's copy of its S), kept until the pending
   * wrap is done: if the journal turns out to be the one this passphrase made (a verifier from
   * another device arrives later, bug #37), it confirms here without typing it again. Like a
   * candidate, it never seals anything until it opens the verifier.
   */
  key?: CryptoKey;
  mac?: CryptoKey;
  s?: Sealed;
}

const isCryptoKey = (v: unknown): v is CryptoKey => !!v && typeof v === "object" && "algorithm" in (v as object);

const isPendingWrap = (v: unknown): v is PendingWrap =>
  !!v && typeof v === "object" && isCryptoKey((v as PendingWrap).kek) && typeof (v as PendingWrap).kekFp === "string" &&
  typeof (v as PendingWrap).fp === "string" && typeof (v as PendingWrap).token === "string" &&
  typeof (v as PendingWrap).seq === "number" && typeof (v as PendingWrap).id === "string";

const isKey = (v: unknown): v is StoredJournalKey =>
  !!v && typeof v === "object" && typeof (v as StoredJournalKey).key === "object" &&
  (v as StoredJournalKey).key !== null && typeof (v as StoredJournalKey).mac === "object" &&
  (v as StoredJournalKey).mac !== null && typeof (v as StoredJournalKey).fp === "string";

async function meta<T>(db: HubDB, key: string): Promise<T | undefined> {
  return (await db.syncMeta.get(key))?.value as T | undefined;
}

/** The confirmed key (the only one that may seal), or undefined. */
export async function loadJournalKeyInfo(db: HubDB): Promise<StoredJournalKey | undefined> {
  const v = await meta<StoredJournalKey>(db, JOURNAL_KEY_META);
  return isKey(v) ? v : undefined;
}

/**
 * True when this device has a confirmed key stored but it can't be read back. WebKit
 * (WKWebView, Safari) unwraps a stored CryptoKey with a master key; if that isn't the master
 * key it was stored with, the row comes back empty although it is there. In the Mac app that
 * is a key stored by a build that used the macOS keychain's master key (since 2026-11-02 the
 * app supplies its own). Unlocking again overwrites it. Counts the row by its id only (that
 * never unwraps anything). Never changes anything.
 */
export async function journalKeyUnreadable(db: HubDB): Promise<boolean> {
  // A key found unreadable at start-up was removed and leaves a note (unreadableKeys.ts).
  const lost = (await meta<boolean>(db, JOURNAL_KEY_LOST_META)) === true;
  const n = await db.syncMeta.where(":id").equals(JOURNAL_KEY_META).count();
  return (lost || n > 0) && !(await loadJournalKeyInfo(db));
}

/**
 * Errors that mean WebCrypto or the keychain step refused the key (storing or reading a
 * CryptoKey, wrapping/unwrapping it), as opposed to e.g. a full disk.
 */
export function isKeychainError(e: unknown): boolean {
  const name = e instanceof Error || (typeof DOMException !== "undefined" && e instanceof DOMException) ? (e as Error).name : "";
  const message = e instanceof Error || (typeof DOMException !== "undefined" && e instanceof DOMException) ? (e as Error).message : String(e ?? "");
  return (
    ["DataCloneError", "OperationError", "InvalidAccessError", "NotAllowedError", "NotSupportedError"].includes(name) ||
    /keychain|crypto ?key|webcrypto|master key|unwrap|could not be cloned|can ?not be cloned/i.test(message)
  );
}

/** The confirmed key, or undefined. */
export async function loadJournalKey(db: HubDB): Promise<JournalKey | undefined> {
  const v = await loadJournalKeyInfo(db);
  return v ? { key: v.key, mac: v.mac, fp: v.fp } : undefined;
}

export async function loadCandidate(db: HubDB): Promise<StoredCandidate | undefined> {
  const v = await meta<StoredCandidate>(db, JOURNAL_CANDIDATE_META);
  return isKey(v) ? v : undefined;
}

async function loadRetired(db: HubDB): Promise<JournalKey[]> {
  const v = await meta<unknown[]>(db, JOURNAL_RETIRED_META);
  return Array.isArray(v) ? v.filter(isKey).map((k) => ({ key: k.key, mac: k.mac, fp: k.fp })) : [];
}

async function loadPendingWrap(db: HubDB): Promise<PendingWrap | undefined> {
  const v = await meta<PendingWrap>(db, JOURNAL_PENDING_WRAP_META);
  return isPendingWrap(v) ? v : undefined;
}

/** Adds a key to the retired list (never seals; the repair pass only), inside the caller's transaction. */
async function retireKeyIn(db: HubDB, k: JournalKey): Promise<void> {
  const retired = (await loadRetired(db)).filter((r) => r.fp !== k.fp);
  retired.unshift({ key: k.key, mac: k.mac, fp: k.fp });
  await db.syncMeta.put({ key: JOURNAL_RETIRED_META, value: retired.slice(0, MAX_RETIRED) });
}

/**
 * Drops the candidate (if any), inside the caller's transaction. A candidate never sealed
 * anything (C1), so there is nothing for the repair pass to re-seal with it; keeping it would
 * only push keys that once sealed rows out of the retired list (re-key review M1).
 */
async function dropCandidateIn(db: HubDB): Promise<void> {
  await db.syncMeta.delete(JOURNAL_CANDIDATE_META);
}

/**
 * The sync engine, on a refused passphrase (401) for `token`: the candidate made with that
 * passphrase is dropped, and so is its pending wrap (a refused passphrase never gets a
 * wrap). A confirmed key is never touched. Runs inside the engine's syncMeta transaction.
 */
export async function retireCandidateForToken(db: HubDB, token: string): Promise<void> {
  const c = await loadCandidate(db);
  if (c && c.token === token) await dropCandidateIn(db);
  if ((await loadPendingWrap(db))?.token === token) await db.syncMeta.delete(JOURNAL_PENDING_WRAP_META);
}

/** This device's wrap key for its copy of S (made once, here only). */
async function deviceWrapKey(db: HubDB): Promise<CryptoKey> {
  const have = await meta<CryptoKey>(db, JOURNAL_DEVICE_WRAP_META);
  if (isCryptoKey(have)) return have;
  const fresh = await generateDeviceWrapKey();
  return db.transaction("rw", db.syncMeta, async () => {
    const now = await meta<CryptoKey>(db, JOURNAL_DEVICE_WRAP_META);
    if (isCryptoKey(now)) return now;
    await db.syncMeta.put({ key: JOURNAL_DEVICE_WRAP_META, value: fresh });
    return fresh;
  });
}

/** S sealed for this device only. */
async function sealForDevice(db: HubDB, s: Uint8Array, fp: string): Promise<Sealed> {
  return sealBytes(await deviceWrapKey(db), s, deviceAad(fp));
}

/**
 * This device's copy of S for a stored key, checked to make exactly that key; undefined when
 * there is none (a key confirmed before the update) or it can't be opened (e.g. the device
 * wrap key was lost). The caller wipes it after use.
 */
async function deviceSecret(db: HubDB, k: StoredJournalKey): Promise<Uint8Array | undefined> {
  if (!k.s) return undefined;
  const wrap = await meta<CryptoKey>(db, JOURNAL_DEVICE_WRAP_META);
  if (!isCryptoKey(wrap)) return undefined;
  try {
    const s = await openBytes(wrap, k.s, deviceAad(k.fp));
    if (s.length === SECRET_BYTES && (await journalKeyFromSecret(s)).fp === k.fp) return s;
    s.fill(0);
  } catch {
    /* none usable */
  }
  return undefined;
}

/** Whether this device has a usable copy of S for the stored key. */
async function hasDeviceSecret(db: HubDB, k: StoredJournalKey): Promise<boolean> {
  const s = await deviceSecret(db, k);
  s?.fill(0);
  return !!s;
}

/**
 * Stores S (already checked to make `k`) as this device's copy on the confirmed key, if `k` is
 * still the confirmed key. The caller wipes `s`.
 */
async function keepDeviceSecret(db: HubDB, k: StoredJournalKey, s: Uint8Array): Promise<boolean> {
  const sealed = await sealForDevice(db, s, k.fp);
  return db.transaction("rw", db.syncMeta, async () => {
    const now = await loadJournalKeyInfo(db);
    if (now?.id !== k.id) return false;
    await db.syncMeta.put({ key: JOURNAL_KEY_META, value: { ...now, s: sealed } });
    return true;
  });
}

/** A passphrase turned into its journal key and S (one PBKDF2). */
async function fromPassphrase(passphrase: string): Promise<{ jk: JournalKey; s: Uint8Array }> {
  const s = await deriveJournalSecret(passphrase);
  return { jk: await journalKeyFromSecret(s), s };
}

/**
 * The keywrap row for a KEK, opened: S and the journal key it makes. Undefined when there is
 * no such row, it doesn't open with this KEK, or what's inside doesn't hold together.
 */
async function openWrap(db: HubDB, kek: CryptoKey, kekFp: string): Promise<{ jk: JournalKey; s: Uint8Array } | undefined> {
  const row = await db.journal.get(keyWrapId(kekFp));
  if (!row || row.kind !== KEYWRAP_KIND) return undefined;
  try {
    const v = await openJson<{ v?: unknown; s?: unknown; fp?: unknown }>(kek, row, journalAad(row.id));
    if (v?.v !== 1 || typeof v.s !== "string" || typeof v.fp !== "string") return undefined;
    const s = fromBase64(v.s);
    if (s.length !== SECRET_BYTES) return undefined;
    const jk = await journalKeyFromSecret(s);
    if (jk.fp !== v.fp) {
      s.fill(0);
      return undefined;
    }
    return { jk, s };
  } catch {
    return undefined;
  }
}

/** Which acceptance a new candidate needs to beat (see StoredCandidate.seq). */
type Fresh = "since-token-saved" | "from-now";

/**
 * Stores a candidate. One bound to a sync token is stored only while that token is still the
 * device's sync token: a slower, older Save (another passphrase) finishing late is dropped.
 * A Save's candidate (`kek` given) also stores its passphrase's pending wrap.
 */
async function storeCandidate(
  db: HubDB,
  m: { jk: JournalKey; s?: Uint8Array; kek?: KeyWrapKey; fromCode?: true },
  token: string | null,
  fresh: Fresh = "from-now",
): Promise<boolean> {
  const sealed = m.s ? await sealForDevice(db, m.s, m.jk.fp) : undefined;
  return db.transaction("rw", db.syncMeta, async () => {
    if (token !== null && (await meta<string>(db, "token")) !== token) return false;
    await dropCandidateIn(db); // a superseded candidate never sealed anything
    await db.syncMeta.delete(JOURNAL_KEY_LOST_META); // she typed the passphrase again
    const accepted = (await meta<number>(db, ACCEPTED_SEQ_META)) ?? 0;
    const tokenSeq = await meta<number>(db, TOKEN_SEQ_META);
    const seq = fresh === "since-token-saved" && typeof tokenSeq === "number" ? Math.min(tokenSeq, accepted) : accepted;
    const value: StoredCandidate = {
      key: m.jk.key, mac: m.jk.mac, fp: m.jk.fp, token, id: crypto.randomUUID(), seq,
      ...(sealed ? { s: sealed } : {}),
      ...(m.kek ? { kek: m.kek.key, kekFp: m.kek.fp } : {}),
      ...(m.fromCode ? { fromCode: true as const } : {}),
    };
    await db.syncMeta.put({ key: JOURNAL_CANDIDATE_META, value });
    if (m.kek && token !== null) {
      const pending: PendingWrap = {
        kek: m.kek.key, kekFp: m.kek.fp, fp: m.jk.fp, token, seq, id: crypto.randomUUID(), key: m.jk.key, mac: m.jk.mac,
        ...(sealed ? { s: sealed } : {}),
      };
      await db.syncMeta.put({ key: JOURNAL_PENDING_WRAP_META, value: pending });
    }
    return true;
  });
}

const asStored = (c: StoredCandidate): StoredJournalKey => ({
  key: c.key, mac: c.mac, fp: c.fp, id: c.id, ...(c.s ? { s: c.s } : {}),
});

async function opensVerifier(jk: JournalKey, row: JournalRow): Promise<boolean> {
  try {
    const v = await openJson<{ check?: unknown }>(jk.key, row, journalAad(row.id));
    return v?.check === VERIFIER_TEXT;
  } catch {
    return false;
  }
}

/**
 * How a key stands against the synced verifier:
 * - "opens": it opens it.
 * - "other-key": it carries another fingerprint (another key sealed it).
 * - "damaged": it carries THIS key's fingerprint (so this key sealed it) and this key works,
 *   but the row won't open: the row itself is damaged.
 * - "key-fails": this key's fingerprint, but this key can't encrypt and decrypt right now
 *   (WebCrypto or the keychain refused): nothing can be concluded about the row.
 */
type VerifierCheck = "opens" | "other-key" | "damaged" | "key-fails";

async function checkVerifier(jk: JournalKey, row: JournalRow): Promise<VerifierCheck> {
  if (await opensVerifier(jk, row)) return "opens";
  if (row.fp !== jk.fp) return "other-key";
  return (await keyWorks(jk)) ? "damaged" : "key-fails";
}

/** The verifier says this is the journal's key: it opens it, or it is that key's own damaged copy. */
async function verifierAccepts(jk: JournalKey, row: JournalRow): Promise<boolean> {
  const check = await checkVerifier(jk, row);
  return check === "opens" || check === "damaged";
}

/** This key seals and opens a throwaway value (nothing stored). */
async function keyWorks(jk: JournalKey): Promise<boolean> {
  try {
    const probe = await sealJson(jk.key, { probe: 1 }, "probe");
    return (await openJson<{ probe?: unknown }>(jk.key, probe, "probe"))?.probe === 1;
  } catch {
    return false;
  }
}

/**
 * The confirmed key against the synced verifier: retired when another key's verifier won
 * (bug #4); the verifier sealed afresh when it is this key's own damaged copy (review I1).
 */
async function settleVerifier(db: HubDB): Promise<void> {
  const confirmed = await loadJournalKeyInfo(db);
  const verifier = await db.journal.get(VERIFIER_ID);
  if (!confirmed || !verifier) return;
  const check = await checkVerifier(confirmed, verifier);
  if (check === "other-key") {
    // Another key's verifier won: this key stops sealing. Its rows stay as they are; kept as
    // retired, the repair pass re-seals them once the right key is confirmed here.
    await db.transaction("rw", db.journal, db.syncMeta, async () => {
      if ((await loadJournalKeyInfo(db))?.id !== confirmed.id || (await db.journal.get(VERIFIER_ID))?.updatedAt !== verifier.updatedAt) return;
      await retireKeyIn(db, confirmed);
      await db.syncMeta.delete(JOURNAL_KEY_META);
    });
  } else if (check === "damaged") {
    // The only row ever written over without being opened: its fingerprint says this very key
    // sealed it, and this key works, so the row is damaged and a fresh copy is the same check.
    const row = await sealedVerifier(confirmed, todayStamp());
    await db.transaction("rw", db.journal, db.syncMeta, async () => {
      if ((await loadJournalKeyInfo(db))?.fp !== confirmed.fp || (await db.journal.get(VERIFIER_ID))?.updatedAt !== verifier.updatedAt) return;
      await db.journal.put(row);
    });
  }
}

async function sealedVerifier(jk: JournalKey, date: string): Promise<JournalRow> {
  const sealed = await sealJson(jk.key, { v: 1, check: VERIFIER_TEXT }, journalAad(VERIFIER_ID));
  return { id: VERIFIER_ID, kind: "verifier", date, fp: jk.fp, ...sealed };
}

const todayStamp = () => new Date().toISOString().slice(0, 10);

/** The server accepted exactly `token` in a sync that finished after `seq`, and it is still the token here. */
async function freshlyAccepted(db: HubDB, token: string | null, seq: number | undefined): Promise<boolean> {
  if (token === null) return false;
  return (
    (await meta<string>(db, "token")) === token &&
    (await meta<string>(db, ACCEPTED_TOKEN_META)) === token &&
    ((await meta<number>(db, ACCEPTED_SEQ_META)) ?? 0) > (seq ?? 0)
  );
}

/** Makes `k` the confirmed key, keeping an existing copy of S for the same key if `k` has none. In a transaction. */
async function confirmIn(db: HubDB, k: StoredJournalKey): Promise<void> {
  const before = await loadJournalKeyInfo(db);
  const s = k.s ?? (before?.fp === k.fp ? before.s : undefined);
  await db.syncMeta.put({ key: JOURNAL_KEY_META, value: { key: k.key, mac: k.mac, fp: k.fp, id: k.id, ...(s ? { s } : {}) } });
}

export type JournalKeyState = "confirmed" | "checking" | "locked";

/**
 * Tries to confirm the candidate (rules (a) and (b) above, and (a) through a keywrap row),
 * writes the verifier when this device is the first, writes a pending wrap the server has
 * accepted, and runs the repair pass. Safe to call any time (on the Journal page, after Save,
 * after a sync). Returns where this device now stands.
 */
export async function confirmJournalKey(db: HubDB): Promise<JournalKeyState> {
  await settleVerifier(db);
  let confirmed = await loadJournalKeyInfo(db);
  let verifier = await db.journal.get(VERIFIER_ID);
  // A confirmed key with no verifier anywhere here (e.g. after a Replace restore): put it back.
  if (confirmed && !verifier) {
    const row = await sealedVerifier(confirmed, todayStamp());
    await db.transaction("rw", db.journal, db.syncMeta, async () => {
      if (!(await db.journal.get(VERIFIER_ID)) && (await loadJournalKeyInfo(db))?.fp === row.fp) await db.journal.put(row);
    });
    verifier = await db.journal.get(VERIFIER_ID);
  }
  const c = await loadCandidate(db);
  if (c) {
    if (verifier) {
      let found: StoredJournalKey | undefined;
      if (await verifierAccepts(c, verifier)) found = asStored(c);
      else if (c.kek && c.kekFp) found = await keyFromWrap(db, c.kek, c.kekFp, verifier);
      await db.transaction("rw", db.syncMeta, async () => {
        if ((await loadCandidate(db))?.id !== c.id) return;
        if (found) {
          await confirmIn(db, found);
          await db.syncMeta.delete(JOURNAL_CANDIDATE_META);
          // The candidate's own key (when it came through a wrap) never sealed anything: dropped.
        } else {
          await dropCandidateIn(db); // a typo, or a passphrase with no wrap (yet)
        }
      });
    } else if (!confirmed && c.fromCode) {
      // A pairing code's key waits for the journal's verifier (review I1). It is dropped only
      // when sync is stopped here; it never seals anything meanwhile.
      if (!(await meta<string>(db, "token"))) {
        await db.transaction("rw", db.syncMeta, async () => {
          if ((await loadCandidate(db))?.id === c.id) await dropCandidateIn(db);
        });
      }
    } else if (!confirmed) {
      const token = await meta<string>(db, "token");
      if (!token || c.token === null || token !== c.token) {
        // Its passphrase's token is gone (refused) or replaced: it can never be confirmed.
        await db.transaction("rw", db.syncMeta, async () => {
          if ((await loadCandidate(db))?.id === c.id) await dropCandidateIn(db);
        });
      } else if (await freshlyAccepted(db, c.token, c.seq)) {
        // The server accepted this passphrase (in a sync after it was typed) and no device has
        // a verifier: this one writes it.
        const row = await sealedVerifier(c, todayStamp());
        await db.transaction("rw", db.journal, db.syncMeta, async () => {
          if ((await loadCandidate(db))?.id !== c.id || (await db.journal.get(VERIFIER_ID))) return;
          if (!(await freshlyAccepted(db, c.token, c.seq))) return;
          await confirmIn(db, asStored(c));
          await db.syncMeta.delete(JOURNAL_CANDIDATE_META);
          await db.journal.put(row);
        });
      }
    }
  }
  // A Sync page passphrase whose candidate was dropped before the verifier or wrap that fits it
  // arrived: the passphrase's own key opens the verifier now (bug #37: this device's unsent
  // verifier lost to another device's), or its wrap does (she typed the new passphrase here
  // before on a device where the journal was open).
  const pending = await loadPendingWrap(db);
  verifier = await db.journal.get(VERIFIER_ID);
  if (!(await loadJournalKeyInfo(db)) && verifier && pending) {
    const own: JournalKey | undefined =
      isCryptoKey(pending.key) && isCryptoKey(pending.mac) ? { key: pending.key, mac: pending.mac, fp: pending.fp } : undefined;
    const found =
      own && (await verifierAccepts(own, verifier))
        ? { ...own, id: crypto.randomUUID(), ...(pending.s ? { s: pending.s } : {}) }
        : await keyFromWrap(db, pending.kek, pending.kekFp, verifier);
    if (found) {
      await db.transaction("rw", db.syncMeta, async () => {
        if ((await loadJournalKeyInfo(db)) || (await loadPendingWrap(db))?.id !== pending.id) return;
        await confirmIn(db, found);
      });
    }
  }
  await settleVerifier(db); // a key just confirmed against a damaged verifier seals it afresh
  confirmed = await loadJournalKeyInfo(db);
  if (confirmed) {
    await dropSealIfConfirmed(db);
    await writeAcceptedKeyWrap(db);
    await repairJournal(db);
    return "confirmed";
  }
  return (await loadCandidate(db)) ? "checking" : "locked";
}

/** The journal key from a KEK's keywrap row, if its S opens the verifier, with this device's copy of S. */
async function keyFromWrap(db: HubDB, kek: CryptoKey, kekFp: string, verifier: JournalRow): Promise<StoredJournalKey | undefined> {
  const w = await openWrap(db, kek, kekFp);
  if (!w) return undefined;
  try {
    if (!(await verifierAccepts(w.jk, verifier))) return undefined; // another journal's secret: ignored
    return { ...w.jk, id: crypto.randomUUID(), s: await sealForDevice(db, w.s, w.jk.fp) };
  } finally {
    w.s.fill(0);
  }
}

/**
 * Writes the keywrap row for the pending wrap, when the server has freshly accepted its token
 * and this device's confirmed key (which opens the verifier) has its copy of S. Drops the
 * pending wrap once nothing is left to do. Called after every sync that ends "ok" and by
 * confirmJournalKey. True when it wrote a row (the engine then syncs again to send it).
 */
export async function writeAcceptedKeyWrap(db: HubDB): Promise<boolean> {
  const p = await loadPendingWrap(db);
  const confirmed = await loadJournalKeyInfo(db);
  if (!p || !confirmed) return false;
  const drop = () =>
    db.transaction("rw", db.syncMeta, async () => {
      if ((await loadPendingWrap(db))?.id === p.id) await db.syncMeta.delete(JOURNAL_PENDING_WRAP_META);
    });
  if (p.fp === confirmed.fp) {
    await drop(); // the journal's own passphrase: it opens the journal without a wrap
    return false;
  }
  const id = keyWrapId(p.kekFp);
  const existing = await db.journal.get(id);
  if (existing) {
    const w = await openWrap(db, p.kek, p.kekFp);
    if (w && w.jk.fp === confirmed.fp) {
      // Already there (another device wrote it). Its secret is this journal's: keep it as this
      // device's copy if there is none yet, so the next change needs no old passphrase (bug #38).
      try {
        if (!(await hasDeviceSecret(db, confirmed))) await keepDeviceSecret(db, confirmed, w.s);
      } finally {
        w.s.fill(0);
      }
      await drop();
      return false;
    }
    w?.s.fill(0);
    if (!w) {
      await drop(); // a row this KEK can't open: never written over
      return false;
    }
  }
  if (!(await freshlyAccepted(db, p.token, p.seq))) return false;
  const verifier = await db.journal.get(VERIFIER_ID);
  if (!verifier || !(await verifierAccepts(confirmed, verifier))) return false;
  const s = await deviceSecret(db, confirmed);
  if (!s) return false; // a key from before the update: the old passphrase is asked for once
  let row: JournalRow;
  try {
    row = { id, kind: KEYWRAP_KIND, date: todayStamp(), fp: p.kekFp, ...(await sealJson(p.kek, { v: 1, s: toBase64(s), fp: confirmed.fp }, journalAad(id))) };
  } finally {
    s.fill(0);
  }
  if (!validJournal(row)) return false;
  return db.transaction("rw", db.journal, db.syncMeta, async () => {
    if ((await loadPendingWrap(db))?.id !== p.id) return false;
    if ((await loadJournalKeyInfo(db))?.fp !== confirmed.fp) return false; // only the confirmed key's S
    if ((await db.journal.get(id))?.updatedAt !== existing?.updatedAt) return false; // changed meanwhile
    await db.journal.put(row);
    await db.syncMeta.delete(JOURNAL_PENDING_WRAP_META);
    return true;
  });
}

/**
 * True when the server has accepted a new passphrase saved here, but this device's journal key
 * was confirmed before the re-key update, so it has no copy of S to write that passphrase's
 * wrap: the Sync page and Journal ask once for the old passphrase (brief point 5).
 */
export async function journalNeedsOldPassphrase(db: HubDB): Promise<boolean> {
  const p = await loadPendingWrap(db);
  const confirmed = await loadJournalKeyInfo(db);
  if (!p || !confirmed || p.fp === confirmed.fp) return false;
  if (!(await freshlyAccepted(db, p.token, p.seq))) return false;
  // Only a wrap that opens to THIS journal counts (one holding another journal's secret is
  // replaced once S is here, re-key review M2).
  // A row there that this KEK can't open is never written over, so asking would achieve nothing.
  if (await db.journal.get(keyWrapId(p.kekFp))) {
    const w = await openWrap(db, p.kek, p.kekFp);
    w?.s.fill(0);
    if (!w || w.jk.fp === confirmed.fp) return false;
  }
  const s = await deviceSecret(db, confirmed);
  s?.fill(0);
  return !s;
}

/**
 * The old-passphrase prompt: a passphrase that gives this device's confirmed journal key
 * (the journal's first passphrase, or any passphrase with a wrap here) stores this device's
 * copy of S and writes the pending wrap. "wrong" for anything else; nothing changes then.
 */
export async function giveOldPassphrase(db: HubDB, passphrase: string): Promise<"ok" | "wrong"> {
  const confirmed = await loadJournalKeyInfo(db);
  if (!passphrase || !confirmed) return "wrong";
  const m = await fromPassphrase(passphrase);
  let s: Uint8Array | undefined = m.s;
  if (m.jk.fp !== confirmed.fp) {
    m.s.fill(0);
    const kek = await deriveKeyWrapKey(passphrase);
    const w = await openWrap(db, kek.key, kek.fp);
    s = w && w.jk.fp === confirmed.fp ? w.s : (w?.s.fill(0), undefined);
  }
  if (!s) return "wrong";
  let stored: boolean;
  try {
    stored = await keepDeviceSecret(db, confirmed, s);
  } finally {
    s.fill(0);
  }
  if (!stored) return "wrong";
  await writeAcceptedKeyWrap(db);
  return "ok";
}

/**
 * Sync page Save: the passphrase was just turned into the sync token and saved. The journal
 * key from it is stored only as a candidate; it is confirmed by the verifier (directly or
 * through its keywrap row), or by the server accepting the token (a later sync), never by
 * being typed. Its KEK waits as the pending wrap.
 */
export async function saveJournalKeyFromSync(db: HubDB, passphrase: string): Promise<JournalKeyState> {
  // A device signed out (sealed) is NOT restored here: Sign in reopens it only once the server
  // has accepted the password (SyncPage, fix round 2c, FI1). Unlock reopens it locally.
  const [m, kek, token] = await Promise.all([fromPassphrase(passphrase), deriveKeyWrapKey(passphrase), deriveToken(passphrase)]);
  try {
    await storeCandidate(db, { ...m, kek }, token, "since-token-saved");
  } finally {
    m.s.fill(0);
  }
  return confirmJournalKey(db);
}

export type UnlockResult = "ok" | "checking" | "wrong" | "no-sync" | "sync-unconfirmed" | "code-refused";

/**
 * "Unlock journal".
 * - A verifier is here: the passphrase must open it, directly or through its keywrap row
 *   (a passphrase she changed to). Nothing else counts.
 * - No verifier yet, a sync token here: the passphrase must give that token. If the server
 *   has not accepted that token yet, a mismatch may mean the Sync page has the typo, so it
 *   says so ("sync-unconfirmed") instead of "wrong". A match is a candidate until the server
 *   accepts the token in a later sync ("checking").
 * - Neither: "no-sync" (set up sync first).
 */
export async function unlockJournal(db: HubDB, passphrase: string): Promise<UnlockResult> {
  if (!passphrase) return "wrong";
  // Signed out here with this password (fix round 2): the seal gives everything back.
  if (await restoreSignedOutJournal(db, passphrase)) return "ok";
  const verifier = await db.journal.get(VERIFIER_ID);
  if (verifier) {
    let m: { jk: JournalKey; s: Uint8Array } | undefined = await fromPassphrase(passphrase);
    if (!(await verifierAccepts(m.jk, verifier))) {
      m.s.fill(0);
      const kek = await deriveKeyWrapKey(passphrase);
      m = await openWrap(db, kek.key, kek.fp);
      if (m && !(await verifierAccepts(m.jk, verifier))) m = (m.s.fill(0), undefined);
    }
    if (!m) return "wrong";
    try {
      await storeCandidate(db, m, null);
    } finally {
      m.s.fill(0);
    }
    return (await confirmJournalKey(db)) === "confirmed" ? "ok" : "wrong";
  }
  const token = await meta<string>(db, "token");
  if (typeof token !== "string" || !token) return "no-sync";
  const typed = await deriveToken(passphrase);
  if (typed !== token) return (await meta<string>(db, ACCEPTED_TOKEN_META)) === token ? "wrong" : "sync-unconfirmed";
  const m = await fromPassphrase(passphrase);
  try {
    if (!(await storeCandidate(db, m, typed))) return "wrong";
  } finally {
    m.s.fill(0);
  }
  return (await confirmJournalKey(db)) === "confirmed" ? "ok" : "checking";
}

// ---- pairing without the passphrase (2026-11-17) ------------------------------------------
//
// A v2 pairing code carries this device's copy of S (and its sync token) instead of the
// passphrase. S is the journal key itself, so a device given it is exactly where typing the
// passphrase would have put it: the same confirmed key, its own copy of S (so a later
// passphrase change there needs no old passphrase), and no pending wrap to write (the
// passphrase it syncs with already opens the journal, directly or through its wrap row).
// The new device still goes through the usual rules: S is only a CANDIDATE until it opens the
// synced verifier, or (no verifier anywhere yet) the server accepts the code's token.

/**
 * This device's copy of S for a pairing code: only for the confirmed key, and only while the
 * synced verifier still says it is the journal's key. Undefined when there is none (journal
 * locked here, or a key confirmed before the re-key update: the passphrase is then needed).
 * The caller wipes it once the code is made.
 */
export async function journalSecretForPairing(db: HubDB): Promise<Uint8Array | undefined> {
  const confirmed = await loadJournalKeyInfo(db);
  if (!confirmed) return undefined;
  const verifier = await db.journal.get(VERIFIER_ID);
  if (verifier && !(await verifierAccepts(confirmed, verifier))) return undefined;
  return deviceSecret(db, confirmed);
}

/** S from a pairing code turned into its journal key, or undefined when it isn't 32 bytes. */
async function fromSecret(s: Uint8Array): Promise<{ jk: JournalKey; s: Uint8Array } | undefined> {
  if (s.length !== SECRET_BYTES) return undefined;
  return { jk: await journalKeyFromSecret(s), s };
}

/**
 * Whether a pairing code's journal secret fits this device (review C1, RI1):
 * - "same": it makes this device's confirmed key (nothing to change);
 * - "other": this device has a confirmed key with another fingerprint, or the journal's
 *   verifier here doesn't open with it: the code is refused, so a scanned code can never
 *   re-seal a journal this device already knows;
 * - "new": the verifier here opens with it (proof, even if this device once retired another
 *   key: the verifier has since moved on), or there is no verifier and nothing to contradict it
 *   (then it waits as a candidate, confirmed only by the verifier);
 * - "unproven": no verifier here to prove it, and this device retired a key of another
 *   fingerprint: the journal part is left out (the passphrase opens it), the sync part may stay.
 */
export async function pairingJournalCheck(db: HubDB, s: Uint8Array): Promise<"same" | "new" | "unproven" | "other"> {
  const m = await fromSecret(s);
  if (!m) return "other";
  const confirmed = await loadJournalKeyInfo(db);
  if (confirmed) return confirmed.fp === m.jk.fp ? "same" : "other";
  const verifier = await db.journal.get(VERIFIER_ID);
  if (verifier) return (await verifierAccepts(m.jk, verifier)) ? "new" : "other";
  return (await loadRetired(db)).some((r) => r.fp !== m.jk.fp) ? "unproven" : "new";
}

/**
 * Sync page, a v2 code: its token was just saved as this device's sync token. Only when the
 * secret is "new" here (pairingJournalCheck) does it become a candidate, and that candidate is
 * confirmed only by opening the synced verifier (review I1). A device that already has a key
 * is never touched. The caller wipes `s`.
 */
export async function saveJournalKeyFromPairing(db: HubDB, s: Uint8Array, token: string): Promise<JournalKeyState> {
  if ((await pairingJournalCheck(db, s)) === "new") {
    const m = await fromSecret(s);
    if (m) await storeCandidate(db, { ...m, fromCode: true }, token, "since-token-saved");
  }
  return confirmJournalKey(db);
}

/**
 * "Unlock journal" with a v2 code. The code must be for this device's own sync (the same token:
 * the caller checks the address) and its secret must fit this journal (pairingJournalCheck);
 * otherwise "code-refused". With a verifier here it must open it; with none yet it waits as a
 * candidate for the verifier ("checking"), never confirmed by the token. The caller wipes `s`.
 */
export async function unlockJournalWithSecret(db: HubDB, s: Uint8Array, codeToken: string): Promise<UnlockResult> {
  const m = await fromSecret(s);
  if (!m) return "wrong";
  const token = await meta<string>(db, "token");
  if (typeof token !== "string" || !token) return "no-sync";
  if (codeToken !== token) return "code-refused";
  const fit = await pairingJournalCheck(db, s);
  if (fit === "other") return (await db.journal.get(VERIFIER_ID)) ? "wrong" : "code-refused";
  if (fit === "unproven") return "code-refused"; // nothing here proves it: the passphrase does
  if (fit === "same") return (await confirmJournalKey(db)) === "confirmed" ? "ok" : "wrong";
  if (!(await storeCandidate(db, { ...m, fromCode: true }, null))) return "wrong";
  return (await confirmJournalKey(db)) === "confirmed" ? "ok" : "checking";
}

/**
 * Repair pass: rows (and photos) sealed with a key other than the confirmed one are opened
 * with a retired key of the same fingerprint, if this device still has one, and re-sealed
 * with the confirmed key. Rows nothing here can open are left exactly as they are.
 */
export async function repairJournal(db: HubDB): Promise<number> {
  const confirmed = await loadJournalKeyInfo(db);
  if (!confirmed) return 0;
  const retired = await loadRetired(db);
  if (retired.length === 0) return 0;
  const byFp = new Map(retired.map((k) => [k.fp, k]));
  let fixed = 0;
  for (const row of await db.journal.toArray()) {
    if (row.kind === KEYWRAP_KIND) continue; // sealed with a KEK, never a journal key
    const old = row.fp && row.fp !== confirmed.fp ? byFp.get(row.fp) : undefined;
    if (!old) continue;
    try {
      const plain = await openBytes(old.key, row, journalAad(row.id));
      const sealed = await sealBytes(confirmed.key, plain, journalAad(row.id));
      const next: JournalRow = { id: row.id, kind: row.kind, date: row.date, fp: confirmed.fp, ...sealed };
      if (!validJournal(next)) continue;
      const done = await db.transaction("rw", db.journal, db.syncMeta, async () => {
        const now = await db.journal.get(row.id);
        if (now?.updatedAt !== row.updatedAt || (await loadJournalKeyInfo(db))?.fp !== confirmed.fp) return false;
        await db.journal.put(next);
        return true;
      });
      if (done) fixed++;
    } catch {
      /* left as it is */
    }
  }
  for (const f of await db.files.filter((x) => x.encrypted === true && !!x.fp && x.fp !== confirmed.fp).toArray()) {
    const old = byFp.get(f.fp!);
    if (!old || !f.iv) continue;
    try {
      const plain = await openBytes(old.key, { iv: f.iv, ct: f.data }, fileAad(f.id));
      const sealed = await sealBytes(confirmed.key, plain, fileAad(f.id));
      const done = await db.transaction("rw", db.files, db.syncMeta, async () => {
        const now = await db.files.get(f.id);
        if (now?.updatedAt !== f.updatedAt || (await loadJournalKeyInfo(db))?.fp !== confirmed.fp) return false;
        await db.files.put({ ...f, data: sealed.ct, iv: sealed.iv, fp: confirmed.fp });
        return true;
      });
      if (done) fixed++;
    } catch {
      /* left as it is */
    }
  }
  return fixed;
}

// ---- sign out seals the journal here (simple sign-in, fix round 2) -----------------------
//
// Sign out never destroys a journal key (re-review C1, RI1). With her password proven, this
// device's copy of S (which IS the journal key's material) is sealed under a key made from that
// password with a fresh salt, and only then are the usable keys removed. Unlock or Sign in on
// this device with the same password opens the seal and puts everything back exactly as it was.
// Retired keys are never removed (they only serve the repair pass, never to show anything, and
// some photos may still need them). Without a proven password, or without S on this device (a
// key from before the re-key update), nothing of the journal is touched.

/** syncMeta: this device's journal secret, sealed with a key from her password (Sign out). */
export const SIGNED_OUT_SEAL_META = "journalSignedOutSeal";
/** The seal's key: PBKDF2-SHA256 of her password with its own fresh salt (same cost as the others). */
export const SEAL_ITERATIONS = 200_000;
const SEAL_SALT_BYTES = 16;
const sealAad = (fp: string) => `signed-out-seal|${fp}`;

interface SignedOutSeal extends Sealed {
  v: 1;
  salt: string;
  fp: string;
}

function isSeal(v: unknown): v is SignedOutSeal {
  const o = v as Partial<SignedOutSeal> | null;
  return !!o && o.v === 1 && typeof o.salt === "string" && typeof o.fp === "string" && typeof o.iv === "string" && typeof o.ct === "string";
}

async function sealKeyFor(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const raw = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: SEAL_ITERATIONS },
    raw,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export type SignOutJournal = "locked" | "not-open" | "unchecked" | "wrong" | "no-secret";

/**
 * Sign out's journal step. "locked": sealed under the password, usable keys removed. "not-open":
 * no journal key here (any half-made candidate or pending wrap is dropped: they never sealed
 * anything, and typing the password makes them again). "unchecked": no password; nothing
 * touched. "wrong": not one that this device signs in with or that opens its journal; nothing
 * touched. "no-secret": proven, but
 * this device has no copy of S and the password can't give it (a key from before the re-key
 * update, its journal first made with another password); nothing touched.
 * Proof: the password gives this device's sync token (the one the server accepted), or the key
 * made from it the normal way opens the synced verifier, directly or through its keywrap row.
 */
export async function sealJournalForSignOut(db: HubDB, password: string): Promise<SignOutJournal> {
  const confirmed = await loadJournalKeyInfo(db);
  if (!password) return "unchecked";
  if (!confirmed) {
    // Nothing to lock, but a password that isn't this device's (when there is one to compare)
    // is still "wrong": the form then stays, and nothing changes.
    const token = await meta<string>(db, "token");
    if (token && (await deriveToken(password)) !== token) return "wrong";
    await db.transaction("rw", db.syncMeta, async () => {
      if (await loadJournalKeyInfo(db)) return;
      await db.syncMeta.delete(JOURNAL_CANDIDATE_META);
      await db.syncMeta.delete(JOURNAL_PENDING_WRAP_META);
    });
    return "not-open";
  }
  let s = await deviceSecret(db, confirmed);
  try {
    let proven = false;
    const token = await meta<string>(db, "token");
    if (token && (await meta<string>(db, ACCEPTED_TOKEN_META)) === token && (await deriveToken(password)) === token) proven = true;
    if (!proven || !s) {
      const verifier = await db.journal.get(VERIFIER_ID);
      const m = await fromPassphrase(password);
      let got: { jk: JournalKey; s: Uint8Array } | undefined = m.jk.fp === confirmed.fp ? m : (m.s.fill(0), undefined);
      if (!got) {
        const kek = await deriveKeyWrapKey(password);
        const w = await openWrap(db, kek.key, kek.fp);
        got = w && w.jk.fp === confirmed.fp ? w : (w?.s.fill(0), undefined);
      }
      if (got && (!verifier || (await verifierAccepts(got.jk, verifier)))) {
        proven = true;
        if (!s) s = got.s;
        else got.s.fill(0);
      } else got?.s.fill(0);
    }
    if (!proven) return "wrong";
    if (!s) return "no-secret";
    if ((await journalKeyFromSecret(s)).fp !== confirmed.fp) return "no-secret";
    // A device copy of S kept now lets a waiting wrap for a newer password be written first.
    if (!(await hasDeviceSecret(db, confirmed))) await keepDeviceSecret(db, confirmed, s).catch(() => false);
    await writeAcceptedKeyWrap(db).catch(() => false);
    const salt = crypto.getRandomValues(new Uint8Array(SEAL_SALT_BYTES));
    const sealed = await sealBytes(await sealKeyFor(password, salt), s, sealAad(confirmed.fp));
    const seal: SignedOutSeal = { v: 1, salt: toBase64(salt), fp: confirmed.fp, ...sealed };
    return db.transaction("rw", db.syncMeta, async () => {
      if ((await loadJournalKeyInfo(db))?.id !== confirmed.id) return "unchecked" as const; // changed meanwhile: touch nothing
      await db.syncMeta.put({ key: SIGNED_OUT_SEAL_META, value: seal });
      for (const k of [JOURNAL_KEY_META, JOURNAL_CANDIDATE_META, JOURNAL_PENDING_WRAP_META, JOURNAL_DEVICE_WRAP_META]) await db.syncMeta.delete(k);
      return "locked" as const;
    });
  } finally {
    s?.fill(0);
  }
}

/** True when this device's journal was sealed by Sign out (Unlock / Sign in reopen it). */
export async function journalSealedHere(db: HubDB): Promise<boolean> {
  return isSeal(await meta(db, SIGNED_OUT_SEAL_META));
}

/**
 * Unlock and Sign in on a signed-out device: the password that sealed it opens the seal, and
 * the journal key comes back exactly as it was (with this device's own copy of S). False for
 * any other password (nothing changes). A seal left over once a key is confirmed some other way
 * (a pairing code, a password through its wrap) is dropped.
 */
export async function restoreSignedOutJournal(db: HubDB, password: string): Promise<boolean> {
  const seal = await meta<unknown>(db, SIGNED_OUT_SEAL_META);
  if (!isSeal(seal) || !password) return false;
  if (await loadJournalKeyInfo(db)) {
    await dropSealIfConfirmed(db);
    return false;
  }
  let s: Uint8Array;
  try {
    s = await openBytes(await sealKeyFor(password, fromBase64(seal.salt)), seal, sealAad(seal.fp));
  } catch {
    return false; // another password
  }
  try {
    const jk = await journalKeyFromSecret(s);
    if (jk.fp !== seal.fp) return false;
    const deviceCopy = await sealForDevice(db, s, jk.fp);
    const done = await db.transaction("rw", db.syncMeta, async () => {
      if (await loadJournalKeyInfo(db)) return false;
      await confirmIn(db, { ...jk, id: crypto.randomUUID(), s: deviceCopy });
      await db.syncMeta.delete(SIGNED_OUT_SEAL_META);
      await db.syncMeta.delete(JOURNAL_KEY_LOST_META);
      return true;
    });
    if (done) await confirmJournalKey(db).catch(() => undefined); // the verifier, the repair pass
    return done;
  } finally {
    s.fill(0);
  }
}

/** Drops a Sign out seal once a key for that journal is confirmed here again. */
async function dropSealIfConfirmed(db: HubDB): Promise<void> {
  await db.transaction("rw", db.syncMeta, async () => {
    const seal = await meta<unknown>(db, SIGNED_OUT_SEAL_META);
    if (isSeal(seal) && (await loadJournalKeyInfo(db))?.fp === seal.fp) await db.syncMeta.delete(SIGNED_OUT_SEAL_META);
  });
}
