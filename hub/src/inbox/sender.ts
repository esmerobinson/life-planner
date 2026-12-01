// Claude's side of the inbox (scripts/claude-inbox.ts uses this; tests too): read the inbox's
// public key, seal each entry to it and send it; read which drops are waiting, filed or invalid.
// Only the inbox token is used: it can't read or change anything else.

import { todayISO } from "../domain/dates";
import type { ISODate } from "../domain/types";
import { newDropId, sealDrop } from "./crypto";
import { checkDrop, type DropPayload } from "./drop";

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
    const checked = checkDrop({ v: 1, date: o.date, title: o.title, text: o.text, sentAt: 1 }, today, 0);
    if (!checked.ok) out.push(`Entry ${i + 1}: ${checked.reason}`);
  });
  return out;
}

/** Seals and sends each entry as its own drop, in order. Stops at the first refusal. */
export async function sendEntries(
  cfg: InboxConfig, entries: EntryToSend[], f: Fetch, opts: { now?: () => number; today?: ISODate } = {},
): Promise<{ kid: string; sent: SentDrop[] }> {
  const problems = entryProblems(entries, opts.today);
  if (problems.length) throw new InboxError(`Nothing sent. ${problems.join("; ")}`, "invalid_entries");
  const key = await fetchInboxKey(cfg, f);
  const now = opts.now ?? Date.now;
  const sent: SentDrop[] = [];
  for (const e of entries) {
    const id = newDropId();
    const payload: DropPayload = { v: 1, date: e.date as ISODate, title: e.title, text: e.text, sentAt: now() };
    const drop = await sealDrop(key.pub, id, payload);
    if (drop.kid !== key.kid) throw new InboxError("The server's key id doesn't match its key.", "kid_mismatch");
    const { status, json } = await call(cfg, f, "/v1/inbox/drop", drop);
    if (status !== 201 && status !== 200) {
      throw new InboxError(`Drop ${sent.length + 1} was refused (${status} ${String(json.error ?? "")}); ${sent.length} sent before it.`, String(json.error ?? status));
    }
    sent.push({ id, date: e.date, title: e.title, state: String(json.state ?? "waiting") });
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
