// Filing the Claude inbox (docs/superpowers/specs/2026-12-01-claude-inbox-design.md): run after
// each sync on a device with the journal unlocked. Nothing here ever deletes or changes anything
// she wrote; the worst case is a drop that waits for the next run.
//
// 1. Make sure there is an inbox key (keys.ts) and that the server has every key whose sealed row
//    it already holds (a key is published only then, so every published key opens anywhere).
// 2. Fetch the drops not yet filed. A drop for a key not here yet waits.
// 3. Open and check each (drop.ts). One that won't open with its key, or fails a check, is
//    reported invalid with a reason code: kept whole on the server, shown here and to Claude.
// 4. File it as Freeform work (journalRepo fileInboxEntry: one row id on every device).
//    A workbook card (drop.ts CardDropPayload) is filed as her answer to that card instead; it
//    waits while this device has no card file it fits. A highlight on a card likewise.
// 5. Report a drop filed ONLY once its entry row is here and no longer waiting to sync, i.e. the
//    server has her words (her top rule: never lose her words). Until then it stays waiting.

import { db } from "../data/db";
import { answersCard, cardRef, fileInboxCard, fileInboxEntry, fileInboxHighlight, inboxCardRowId, inboxEntryRowId, inboxHighlightRowId, readExerciseCards, readExerciseProgress } from "../data/repo";
import { todayISO } from "../domain/dates";
import type { ISODate } from "../domain/types";
import type { JournalKey } from "../journal/crypto";
import { planExercise } from "../journal/exercise";
import { cardFieldTexts, highlightCard, locateAnchor } from "../journal/highlights";
import { loadJournalKey } from "../journal/keyStore";
import { getDeviceId, getMeta } from "../sync/engine";
import { openDrop, type SealedDrop } from "./crypto";
import { checkCardDrop, checkDrop, checkHighlightDrop, claudeFreeformId, isCardDrop, isHighlightDrop, utcDay, type DropProblem } from "./drop";
import { ensureInboxKey, type HeldInboxKey } from "./keys";

/** Where this device remembers which keys the server already has (per server address). */
export const INBOX_PUBLISHED_META = "inboxPublished";

/** A drop the server holds as invalid (no words: only its reason code). */
export interface InvalidDrop {
  id: string;
  reason: string;
  sentAt: number;
}

export type InboxOutcome =
  /** No sync address or token here. */
  | { kind: "off" }
  /** The journal is locked on this device. */
  | { kind: "locked" }
  /** The server doesn't have the inbox yet (an older Worker), or couldn't be reached. */
  | { kind: "unavailable" }
  | {
      kind: "ok";
      /** Filed on this device in this run (their words are now in the journal here). */
      filed: number;
      /** Reported filed to the server in this run. */
      reported: number;
      /** Waiting for their inbox key to reach this device. */
      waitingForKey: number;
      /** Workbook cards (and highlights on them) waiting for a card file they fit to reach this device (they stay "waiting" in Claude's status). */
      waitingForCards: number;
      /** Filed here, waiting for sync before they are reported filed. */
      waitingForSync: number;
      invalid: InvalidDrop[];
    };

export interface InboxEnv {
  fetch: typeof fetch;
  /** Today (tests); else the app's today. */
  today?: ISODate;
  /**
   * A sync run has finished in THIS session before this run (so this device has pulled, and
   * retried its quarantine for, any key another device made). Only then may a key be made: a
   * stale "first pull done" from an earlier session is not enough (review 1).
   */
  mayMakeKey?: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";

function sealedDrop(v: unknown): (SealedDrop & { sentAt: number }) | null {
  if (!isObj(v) || v.v !== 1 || !isStr(v.id) || !/^[0-9a-f]{32}$/.test(v.id) || !isStr(v.kid) || !isStr(v.epk) || !isStr(v.iv) ||
    !isStr(v.ct) || typeof v.sentAt !== "number") {
    return null;
  }
  return { v: 1, id: v.id, kid: v.kid, epk: v.epk, iv: v.iv, ct: v.ct, sentAt: v.sentAt };
}

function invalidDrop(v: unknown): InvalidDrop | null {
  return isObj(v) && isStr(v.id) && isStr(v.reason) && typeof v.sentAt === "number" ? { id: v.id, reason: v.reason, sentAt: v.sentAt } : null;
}

type Call = (path: string, body?: unknown) => Promise<Response | null>;

/** Runs the inbox once. Never throws for network or server problems. */
export async function runInbox(env: InboxEnv): Promise<InboxOutcome> {
  const serverUrl = await getMeta<string>(db, "serverUrl");
  const token = await getMeta<string>(db, "token");
  if (!serverUrl || !token) return { kind: "off" };
  const jk = await loadJournalKey(db);
  if (!jk) return { kind: "locked" };
  const today = env.today ?? todayISO();
  const base = serverUrl.replace(/\/+$/, "");
  const call: Call = async (path, body) => {
    try {
      return await env.fetch(`${base}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      return null;
    }
  };

  const firstPullDone = (await getMeta<boolean>(db, "firstPullDone")) === true;
  // A key row held in quarantine (from before an update) is a key: never make another beside it.
  const heldKey = (await db.quarantine.where("[table+id]").between(["journal", "inbox-key:"], ["journal", "inbox-key:\uffff"]).count()) > 0;
  const keys = await ensureInboxKey(jk, env.mayMakeKey === true && firstPullDone && !heldKey, today);
  if (!(await publishKeys(keys, base, call))) return { kind: "unavailable" };

  const res = await call("/v1/inbox/pending");
  if (!res?.ok) return { kind: "unavailable" };
  let list: unknown;
  try {
    list = await res.json();
  } catch {
    return { kind: "unavailable" };
  }
  if (!isObj(list) || !Array.isArray(list.waiting) || !Array.isArray(list.invalid)) return { kind: "unavailable" };

  const invalid = list.invalid.map(invalidDrop).filter((d): d is InvalidDrop => d !== null);
  const results: { id: string; state: "filed" | "invalid"; reason?: DropProblem }[] = [];
  let filed = 0;
  let waitingForKey = 0;
  let waitingForSync = 0;
  let waitingForCards = 0;
  const deviceId = await getDeviceId(db);
  let todayId: string | undefined | null = null; // worked out once, when a drop is for today

  for (const raw of list.waiting) {
    const drop = sealedDrop(raw);
    if (!drop) continue;
    const key = keys.find((k) => k.kid === drop.kid);
    if (!key) {
      waitingForKey++;
      continue;
    }
    let opened: unknown;
    try {
      opened = await openDrop(key.privateKey, key.pub, drop);
    } catch {
      results.push({ id: drop.id, state: "invalid", reason: "cannot_open" });
      invalid.push({ id: drop.id, reason: "cannot_open", sentAt: drop.sentAt });
      continue;
    }
    const refuse = (reason: DropProblem) => {
      results.push({ id: drop.id, state: "invalid", reason });
      invalid.push({ id: drop.id, reason, sentAt: drop.sentAt });
    };
    if (isHighlightDrop(opened)) {
      const h = checkHighlightDrop(opened, utcDay(drop.sentAt));
      if (!h.ok) {
        refuse(h.reason);
        continue;
      }
      const { date, cardId, anchor, note, sentAt } = h.entry;
      const row = inboxHighlightRowId(date, drop.id);
      if (!(await db.journal.get(row))) {
        const cards = await readExerciseCards(jk);
        const card = cards.state === "ok" ? cards.set.cards.find((x) => x.id === cardId) : undefined;
        if (cards.state !== "ok" || !card || !locateAnchor(anchor, cardFieldTexts(card))) {
          waitingForCards++; // as a card: this device's card file may be the older one
          continue;
        }
        const book = cards.set.tracks.find((t) => t.id === card.track)?.title ?? "";
        try {
          if (await fileInboxHighlight(jk, date, drop.id, highlightCard(card, book), anchor, note, sentAt)) filed++;
        } catch {
          continue; // as below: it waits for the next run
        }
      }
      if (await filedForGood(row)) results.push({ id: drop.id, state: "filed" });
      else waitingForSync++;
      continue;
    }
    if (isCardDrop(opened)) {
      const c = checkCardDrop(opened, utcDay(drop.sentAt));
      if (!c.ok) {
        refuse(c.reason);
        continue;
      }
      const { date, cardId, answer, sentAt } = c.entry;
      const cards = await readExerciseCards(jk);
      if (cards.state !== "ok") {
        waitingForCards++;
        continue;
      }
      const card = cards.set.cards.find((x) => x.id === cardId);
      if (!card) {
        waitingForCards++; // never refused: this device's card file may be the older one
        continue;
      }
      const cardRow = await inboxCardRowId(jk, date, cardRef(card), drop.id);
      if (!(await db.journal.get(cardRow))) {
        if (!answersCard(card, answer)) {
          waitingForCards++; // as above (and one another device filed is never judged again)
          continue;
        }
        if (date === today && todayId === null) todayId = await planExerciseToday(jk, today, deviceId).catch(() => undefined);
        try {
          if (await fileInboxCard(jk, date, deviceId, card, drop.id, answer, sentAt, date === today ? (todayId ?? undefined) : undefined)) filed++;
        } catch {
          continue; // as below: it waits for the next run
        }
      }
      if (await filedForGood(cardRow)) results.push({ id: drop.id, state: "filed" });
      else waitingForSync++;
      continue;
    }
    // Against the day the server took it (its clock, not this device's today): review 2.
    const checked = checkDrop(opened, utcDay(drop.sentAt));
    if (!checked.ok) {
      results.push({ id: drop.id, state: "invalid", reason: checked.reason });
      invalid.push({ id: drop.id, reason: checked.reason, sentAt: drop.sentAt });
      continue;
    }
    const e = checked.entry;
    const id = claudeFreeformId(drop.id, e.sentAt);
    const rowId = await inboxEntryRowId(jk, e.date, id);
    if (!(await db.journal.get(rowId))) {
      if (e.date === today && todayId === null) todayId = await planExerciseToday(jk, today, deviceId).catch(() => undefined);
      try {
        if (await fileInboxEntry(jk, e.date, deviceId, id, e.title, e.text, e.sentAt, e.date === today ? (todayId ?? undefined) : undefined)) filed++;
      } catch {
        continue; // not filed (e.g. the journal locked meanwhile): it waits for the next run
      }
    }
    if (await filedForGood(rowId)) results.push({ id: drop.id, state: "filed" });
    else waitingForSync++;
  }

  let reported = 0;
  for (let i = 0; i < results.length; i += 100) {
    const part = results.slice(i, i + 100);
    const r = await call("/v1/inbox/report", { results: part });
    if (r?.ok) reported += part.filter((x) => x.state === "filed").length;
  }
  return { kind: "ok", filed, reported, waitingForKey, waitingForCards, waitingForSync, invalid };
}

/** The entry's row is here and the server has it (nothing about it waits to sync). */
async function filedForGood(rowId: string): Promise<boolean> {
  return db.transaction("r", db.journal, db.pending, async () => !!(await db.journal.get(rowId)) && !(await db.pending.get(["journal", rowId])));
}

/**
 * Registers each key whose sealed row the server already has (not waiting to sync here) and that
 * isn't known to be registered there. False when the server doesn't take it (an older Worker,
 * offline): the inbox waits for the next run.
 */
async function publishKeys(keys: HeldInboxKey[], serverUrl: string, call: Call): Promise<boolean> {
  const stored = (await db.syncMeta.get(INBOX_PUBLISHED_META))?.value as { url?: string; kids?: string[] } | undefined;
  const done = new Set(stored?.url === serverUrl && Array.isArray(stored.kids) ? stored.kids : []);
  for (const k of keys) {
    if (done.has(k.kid) || (await db.pending.get(["journal", k.rowId]))) continue;
    const res = await call("/v1/inbox/keys", { kid: k.kid, pub: k.pub });
    if (!res?.ok) return false;
    done.add(k.kid);
    await db.syncMeta.put({ key: INBOX_PUBLISHED_META, value: { url: serverUrl, kids: [...done] } });
  }
  return true;
}

/**
 * Today's card on this device (so a first mark for today keeps it today's card, as the Freeform
 * form does), or undefined without a card file.
 */
async function planExerciseToday(jk: JournalKey, today: ISODate, deviceId: string): Promise<string | undefined> {
  const cards = await readExerciseCards(jk);
  if (cards.state !== "ok" || cards.set.cards.length === 0) return undefined;
  const progress = await readExerciseProgress(jk);
  return planExercise(cards.set.cards, progress.marks, progress.starred, today, deviceId).today.card.id;
}
