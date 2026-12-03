// The Claude inbox's key pair (docs/superpowers/specs/2026-12-01-claude-inbox-design.md).
//
// Made automatically, once, by the first updated device with the journal unlocked, after its
// first full pull (so a key another device already made is seen first). The private key exists
// only sealed with the journal key, in a journal row `inbox-key:<kid>` that syncs to every device
// (and is in backups, sealed). Two devices making one at the same moment each keep theirs: both
// rows reach every device, so a drop sealed to either opens anywhere.

import { db } from "../data/db";
import { inboxKeyRows } from "../data/repo";
import type { JournalKey } from "../journal/crypto";
import type { ISODate } from "../domain/types";
import { importInboxPrivate, newInboxKey } from "./crypto";

/** An inbox key this device holds (opened from its journal row). */
export interface HeldInboxKey {
  kid: string;
  /** Base64 raw public point. */
  pub: string;
  privateKey: CryptoKey;
  rowId: string;
  at: number;
}

/** Every inbox key row this journal key opens (a row that won't open is left as it is). */
export async function readInboxKeys(jk: JournalKey): Promise<HeldInboxKey[]> {
  const out: HeldInboxKey[] = [];
  for (const row of await db.journal.where("kind").equals("inbox-key").toArray()) {
    const o = await inboxKeyRows.open(jk, row);
    if (o.state !== "ok" || row.id !== `inbox-key:${o.entry.kid}`) continue;
    try {
      out.push({ kid: o.entry.kid, pub: o.entry.pub, privateKey: await importInboxPrivate(o.entry.jwk), rowId: row.id, at: o.entry.at });
    } catch {
      /* not a usable key: left as it is */
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

let making: Promise<HeldInboxKey[]> | null = null;

/**
 * The inbox keys here, making one first when there is none this journal key opens, and only
 * when `mayMake` (filer.ts: a sync finished in this session, first pull done, no key row held in
 * quarantine). Never makes a second key while one is here.
 */
export function ensureInboxKey(jk: JournalKey, mayMake: boolean, today: ISODate): Promise<HeldInboxKey[]> {
  if (making) return making;
  const p = (async () => {
    const have = await readInboxKeys(jk);
    if (have.length > 0 || !mayMake) return have;
    const k = await newInboxKey();
    const row = await inboxKeyRows.seal(jk, today, k.kid, { v: 1, kid: k.kid, pub: k.pub, jwk: k.jwk, at: Date.now() });
    await inboxKeyRows.write(jk, row);
    return readInboxKeys(jk);
  })();
  making = p;
  void p.finally(() => {
    if (making === p) making = null;
  }).catch(() => undefined);
  return p;
}
