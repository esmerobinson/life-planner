// Claude's side of the inbox (scripts/claude-inbox.ts uses this; tests too): read the inbox's
// public key, seal each entry to it and send it; read which drops are waiting, filed or invalid.
// Only the inbox token is used: it can't read or change anything else.

import { todayISO } from "../domain/dates";
import type { ISODate } from "../domain/types";
import { newDropId, sealDrop } from "./crypto";
import type { PartAnswer } from "../journal/entries";
import type { TextAnchor } from "../journal/highlights";
import { checkCardDrop, checkDrop, checkHighlightDrop, type CardDropPayload, type DropPayload, type HighlightDropPayload } from "./drop";

export interface InboxConfig {
  /** The sync Worker's address, e.g. "https://esmeworld-sync.example.workers.dev". */
  serverUrl: string;
  /** The inbox token (never the sync token). */
  token: string;
}

/** One entry to send: Freeform work for `date`. */
export interface EntryToSend {
  date: string;
  title: string;
  text: string;
  /** Not on Freeform work: a workbook card's id and her answers, filed as that card (`title` is only for the log, `text` is ""). */
  cardId?: string;
  answer?: string | PartAnswer[];
  /** Words highlighted on that card, with her note, instead of `answer`: one entry each. */
  highlight?: { anchor: TextAnchor; note: string };
}

export interface SentDrop {
  id: string;
  date: string;
  title: string;
  /** "waiting" (new) or the state the server already had for this id (a retry). */
  state: string;
}

export class InboxError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = "InboxError";
  }
}

type Fetch = typeof fetch;

async function call(cfg: InboxConfig, f: Fetch, path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await f(`${cfg.serverUrl.replace(/\/+$/, "")}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    /* no body */
  }
  return { status: res.status, json };
}

/** The inbox's current public key. */
export async function fetchInboxKey(cfg: InboxConfig, f: Fetch): Promise<{ kid: string; pub: string }> {
  const { status, json } = await call(cfg, f, "/v1/inbox/key");
  if (status === 404 && json.error === "no_inbox_key") {
    throw new InboxError("No inbox key yet: open Esmeworld on one of Esme's devices with the journal unlocked, let it sync, then try again.", "no_inbox_key");
  }
  if (status !== 200 || typeof json.kid !== "string" || typeof json.pub !== "string") {
    throw new InboxError(`The server refused the key request (${status} ${String(json.error ?? "")}).`, String(json.error ?? status));
  }
  return { kid: json.kid, pub: json.pub };
}

/**
 * Checks every entry first (the same checks her devices make, against `today`): nothing is sent
 * unless all of them pass. Returns the problems, by position.
 */
export function entryProblems(entries: unknown, today: ISODate = todayISO()): string[] {
  if (!Array.isArray(entries) || entries.length === 0) return ["The file must hold a JSON array of {date, title, text}."];
  const out: string[] = [];
  entries.forEach((e, i) => {
    const o = (typeof e === "object" && e !== null ? e : {}) as Record<string, unknown>;
    // Strict here (no leeway): her devices allow a day either way for clocks and time zones.
    const hl = o.highlight as { anchor?: unknown; note?: unknown } | null | undefined;
    if (hl !== undefined && o.answer !== undefined) return void out.push(`Entry ${i + 1}: bad_shape`); // one or the other
    const checked = hl !== undefined
      ? checkHighlightDrop({ v: 3, date: o.date, cardId: o.cardId, anchor: hl?.anchor, note: hl?.note, sentAt: 1 }, today, 0)
      : o.cardId !== undefined
      ? checkCardDrop({ v: 2, date: o.date, cardId: o.cardId, answer: o.answer, sentAt: 1 }, today, 0)
      : checkDrop({ v: 1, date: o.date, title: o.title, text: o.text, sentAt: 1 }, today, 0);
    if (!checked.ok) out.push(`Entry ${i + 1}: ${checked.reason}`);
  });
  return out;
}

/** What makes two entries the same entry (hex SHA-256 of its day, title and words). */
export async function entryHash(e: EntryToSend): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(
    e.cardId === undefined ? [e.date, e.title, e.text] : e.highlight ? [e.date, e.cardId, "highlight", e.highlight.anchor, e.highlight.note] : [e.date, e.cardId, e.answer],
  )));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Where the sender records each drop as it goes (review 3), so sending the same file again never
 * makes a second copy: an entry already recorded keeps its drop id; one the server accepted is
 * not sent again; one whose answer was lost is sent again under the SAME id (the server then
 * says it has it).
 */
export interface SendLedger {
  find(hash: string): { id: string; accepted: boolean } | undefined;
  /** Recorded BEFORE it is sent (a lost answer is then a retry with the same id). */
  sending(rec: { id: string; hash: string; entry: EntryToSend }): void;
  accepted(id: string): void;
}

/**
 * Seals and sends each entry as its own drop, in order. Stops at the first refusal or network
 * failure; with a ledger, running it again picks up exactly where it stopped. `refused`: the
 * drops the server holds as invalid.
 */
export async function sendEntries(
  cfg: InboxConfig, entries: EntryToSend[], f: Fetch, opts: { now?: () => number; today?: ISODate; ledger?: SendLedger; refused?: ReadonlySet<string> } = {},
): Promise<{ kid: string; sent: SentDrop[] }> {
  const problems = entryProblems(entries, opts.today);
  if (problems.length) throw new InboxError(`Nothing sent. ${problems.join("; ")}`, "invalid_entries");
  const key = await fetchInboxKey(cfg, f);
  const now = opts.now ?? Date.now;
  const sent: SentDrop[] = [];
  for (const e of entries) {
    const hash = await entryHash(e);
    // A workbook card a device refused (one on a build from before cards) is sent again as a new
    // drop: the same card and answers, so should both ever be filed they read as one answer.
    const before = opts.ledger?.find(hash);
    const known = before && e.cardId !== undefined && opts.refused?.has(before.id) ? undefined : before;
    if (known?.accepted) {
      sent.push({ id: known.id, date: e.date, title: e.title, state: "sent before" });
      continue;
    }
    const id = known?.id ?? newDropId();
    if (!known) opts.ledger?.sending({ id, hash, entry: e });
    const payload: DropPayload | CardDropPayload | HighlightDropPayload = e.cardId !== undefined && e.highlight
      ? { v: 3, date: e.date as ISODate, cardId: e.cardId, anchor: e.highlight.anchor, note: e.highlight.note, sentAt: now() }
      : e.cardId !== undefined
      ? { v: 2, date: e.date as ISODate, cardId: e.cardId, answer: e.answer!, sentAt: now() }
      : { v: 1, date: e.date as ISODate, title: e.title, text: e.text, sentAt: now() };
    const drop = await sealDrop(key.pub, id, payload);
    if (drop.kid !== key.kid) throw new InboxError("The server's key id doesn't match its key.", "kid_mismatch");
    let answer: { status: number; json: Record<string, unknown> };
    try {
      answer = await call(cfg, f, "/v1/inbox/drop", drop);
    } catch {
      throw new InboxError(`Drop ${sent.length + 1} got no answer (network); run the same file again to retry it under the same id.`, "network");
    }
    const { status, json } = answer;
    // A retry of an id it recorded: the server already holds a drop under it (an earlier attempt
    // whose answer was lost). Random 128-bit ids are only ever ours, so that IS this entry.
    const alreadyThere = known !== undefined && status === 409 && json.error === "drop_exists";
    if (status !== 201 && status !== 200 && !alreadyThere) {
      throw new InboxError(`Drop ${sent.length + 1} was refused (${status} ${String(json.error ?? "")}); ${sent.length} sent before it.`, String(json.error ?? status));
    }
    opts.ledger?.accepted(id);
    sent.push({ id, date: e.date, title: e.title, state: alreadyThere ? "sent before" : String(json.state ?? "waiting") });
  }
  return { kid: key.kid, sent };
}

export interface DropState {
  id: string;
  state: "waiting" | "filed" | "invalid" | string;
  sentAt: number;
  doneAt?: number;
  reason?: string;
}

/** Every drop's state (ids, dates and reason codes only). */
export async function inboxStatus(cfg: InboxConfig, f: Fetch): Promise<DropState[]> {
  const { status, json } = await call(cfg, f, "/v1/inbox/status");
  if (status !== 200 || !Array.isArray(json.drops)) throw new InboxError(`The server refused the status request (${status} ${String(json.error ?? "")}).`);
  return json.drops as DropState[];
}
