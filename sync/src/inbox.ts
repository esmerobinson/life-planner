// The Claude inbox (docs/superpowers/specs/2026-12-01-claude-inbox-design.md): a one-way,
// write-only drop. Claude (inbox token) reads the newest inbox PUBLIC key, adds sealed drops and
// reads their states. Esme's devices (sync token) register public keys, fetch unfiled drops and
// report each one filed or invalid. The server only ever holds public keys and ciphertext.

import { HttpError, json, readJsonBody } from "./http";

/** Largest drop request (one drop: Freeform work's 20,000 characters sealed fit easily). */
export const MAX_DROP_BODY_BYTES = 256 * 1024;
/** Largest ciphertext (base64 characters) in one drop. */
export const MAX_DROP_CT = 240_000;
/** At most this many drops not yet filed (waiting or invalid): a leaked token can't fill D1. */
export const MAX_UNFILED_DROPS = 100;
/** A filed drop's id/state row is kept this long (for Claude's `status`), then pruned. */
export const FILED_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
/** At most this many results in one report, and drops in one status answer. */
export const MAX_REPORT = 100;
export const MAX_STATUS = 500;
/** Small device-side requests (keys, reports). */
const MAX_SMALL_BODY_BYTES = 64 * 1024;

const DROP_ID = /^[0-9a-f]{32}$/;
const KID = /^[0-9a-f]{16}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** Base64 of a raw uncompressed P-256 point (65 bytes). */
const POINT_B64 = /^[A-Za-z0-9+/]{86}[A-Za-z0-9+/=]{2}$/;
/** Base64 of a 12-byte AES-GCM IV. */
const IV_B64 = /^[A-Za-z0-9+/]{16}$/;
const REASON = /^[a-z_]{1,32}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function bytesOf(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function kidOf(raw: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", raw as BufferSource));
  return [...digest.subarray(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A real P-256 public key, whose kid is the one given. */
async function validPublicKey(kid: unknown, pub: unknown): Promise<boolean> {
  if (typeof kid !== "string" || !KID.test(kid) || typeof pub !== "string" || !POINT_B64.test(pub)) return false;
  const raw = bytesOf(pub);
  if (!raw || raw.length !== 65 || raw[0] !== 4) return false;
  try {
    await crypto.subtle.importKey("raw", raw as BufferSource, { name: "ECDH", namedCurve: "P-256" }, true, []);
  } catch {
    return false;
  }
  return (await kidOf(raw)) === kid;
}

// ---- Claude's side (inbox token) ----------------------------------------------------------

/** GET /v1/inbox/key: the newest registered public key. */
export async function inboxKey(db: D1Database): Promise<Response> {
  const row = await db
    .prepare("SELECT kid, pub FROM inbox_keys ORDER BY created_at DESC, kid DESC LIMIT 1")
    .first<{ kid: string; pub: string }>();
  if (!row) throw new HttpError(404, "no_inbox_key");
  return json(200, { kid: row.kid, pub: row.pub });
}

/** A drop as sent (shape only: the server can't open it). */
interface Drop {
  id: string;
  kid: string;
  body: string;
}

function validDrop(body: unknown): Drop {
  if (!isObj(body)) throw new HttpError(400, "bad_drop");
  const { v, id, kid, epk, iv, ct } = body;
  const keys = Object.keys(body);
  if (
    v !== 1 || typeof id !== "string" || !DROP_ID.test(id) || typeof kid !== "string" || !KID.test(kid) ||
    typeof epk !== "string" || !POINT_B64.test(epk) || typeof iv !== "string" || !IV_B64.test(iv) ||
    typeof ct !== "string" || ct.length === 0 || ct.length % 4 !== 0 || !BASE64.test(ct) ||
    keys.some((k) => !["v", "id", "kid", "epk", "iv", "ct"].includes(k))
  ) {
    throw new HttpError(400, "bad_drop");
  }
  if (ct.length > MAX_DROP_CT) throw new HttpError(413, "payload_too_large");
  return { id, kid, body: JSON.stringify({ v, kid, epk, iv, ct }) };
}

// Inserted only while fewer than MAX_UNFILED drops are unfiled, and only for a registered key.
const INSERT_DROP_SQL = `
INSERT INTO inbox_drops (id, kid, body, state, reason, sent_at, done_at)
SELECT ?1, ?2, ?3, 'waiting', NULL, ?4, NULL
WHERE (SELECT COUNT(*) FROM inbox_drops WHERE state != 'filed') < ?5
  AND EXISTS (SELECT 1 FROM inbox_keys WHERE kid = ?2)
ON CONFLICT (id) DO NOTHING
RETURNING id`;

/**
 * POST /v1/inbox/drop: adds one sealed drop. 201 when added; 200 when exactly this drop is
 * already there (a retry); 409 drop_exists for another drop under that id; 409 inbox_full.
 */
export async function addDrop(db: D1Database, request: Request, now: number): Promise<Response> {
  const drop = validDrop(await readJsonBody(request, MAX_DROP_BODY_BYTES));
  const [, inserted] = await db.batch([
    db.prepare("DELETE FROM inbox_drops WHERE state = 'filed' AND done_at < ?1").bind(now - FILED_KEEP_MS),
    db.prepare(INSERT_DROP_SQL).bind(drop.id, drop.kid, drop.body, now, MAX_UNFILED_DROPS),
  ]);
  if (inserted!.results.length === 1) return json(201, { id: drop.id, state: "waiting" });
  const have = await db.prepare("SELECT kid, body, state FROM inbox_drops WHERE id = ?1").bind(drop.id).first<{ kid: string; body: string; state: string }>();
  if (have) {
    // A retry of the same drop (its body is emptied once filed: the id alone then answers).
    if (have.kid === drop.kid && (have.body === drop.body || have.state === "filed")) return json(200, { id: drop.id, state: have.state });
    throw new HttpError(409, "drop_exists");
  }
  const key = await db.prepare("SELECT 1 AS one FROM inbox_keys WHERE kid = ?1").bind(drop.kid).first();
  if (!key) throw new HttpError(400, "unknown_key");
  throw new HttpError(409, "inbox_full");
}

/** GET /v1/inbox/status: every drop's id, state and dates (never its content). */
export async function dropStatus(db: D1Database): Promise<Response> {
  const rows = await db
    .prepare("SELECT id, state, reason, sent_at, done_at FROM inbox_drops ORDER BY sent_at DESC, id LIMIT ?1")
    .bind(MAX_STATUS)
    .all<{ id: string; state: string; reason: string | null; sent_at: number; done_at: number | null }>();
  return json(200, {
    drops: rows.results.map((r) => ({
      id: r.id, state: r.state, sentAt: r.sent_at, ...(r.done_at !== null ? { doneAt: r.done_at } : {}), ...(r.reason ? { reason: r.reason } : {}),
    })),
  });
}

// ---- Esme's devices (sync token) ----------------------------------------------------------

/** POST /v1/inbox/keys: registers one public key (again: nothing changes). */
export async function registerKey(db: D1Database, request: Request, now: number): Promise<Response> {
  const body = await readJsonBody(request, MAX_SMALL_BODY_BYTES);
  if (!isObj(body) || !(await validPublicKey(body.kid, body.pub))) throw new HttpError(400, "bad_key");
  await db
    .prepare("INSERT INTO inbox_keys (kid, pub, created_at) VALUES (?1, ?2, ?3) ON CONFLICT (kid) DO NOTHING")
    .bind(body.kid, body.pub, now)
    .run();
  return json(200, { kid: body.kid });
}

/** GET /v1/inbox/pending: drops waiting to be filed (sealed), and those found invalid (no content). */
export async function pendingDrops(db: D1Database): Promise<Response> {
  const rows = await db
    .prepare("SELECT id, body, state, reason, sent_at FROM inbox_drops WHERE state != 'filed' ORDER BY sent_at, id LIMIT ?1")
    .bind(MAX_UNFILED_DROPS * 2)
    .all<{ id: string; body: string; state: string; reason: string | null; sent_at: number }>();
  const waiting: unknown[] = [];
  const invalid: unknown[] = [];
  for (const r of rows.results) {
    if (r.state === "waiting") {
      const sealed = JSON.parse(r.body) as Record<string, unknown>;
      waiting.push({ id: r.id, ...sealed, sentAt: r.sent_at });
    } else {
      invalid.push({ id: r.id, reason: r.reason ?? "invalid", sentAt: r.sent_at });
    }
  }
  return json(200, { waiting, invalid });
}

/**
 * POST /v1/inbox/report: {results: [{id, state: "filed" | "invalid", reason?}]}. Filed: the
 * ciphertext is emptied (a waiting or invalid drop). Invalid: only a waiting drop, kept whole.
 */
export async function reportDrops(db: D1Database, request: Request, now: number): Promise<Response> {
  const body = await readJsonBody(request, MAX_SMALL_BODY_BYTES);
  if (!isObj(body) || !Array.isArray(body.results) || body.results.length > MAX_REPORT) throw new HttpError(400, "bad_report");
  const statements: D1PreparedStatement[] = [];
  for (const r of body.results as unknown[]) {
    if (!isObj(r) || typeof r.id !== "string" || !DROP_ID.test(r.id)) throw new HttpError(400, "bad_report");
    if (r.state === "filed") {
      statements.push(
        db.prepare("UPDATE inbox_drops SET state = 'filed', body = '', reason = NULL, done_at = ?2 WHERE id = ?1 AND state != 'filed'").bind(r.id, now),
      );
    } else if (r.state === "invalid" && typeof r.reason === "string" && REASON.test(r.reason)) {
      statements.push(
        db.prepare("UPDATE inbox_drops SET state = 'invalid', reason = ?2, done_at = ?3 WHERE id = ?1 AND state = 'waiting'").bind(r.id, r.reason, now),
      );
    } else {
      throw new HttpError(400, "bad_report");
    }
  }
  let updated = 0;
  if (statements.length > 0) for (const res of await db.batch(statements)) updated += res.meta.changes ?? 0;
  return json(200, { updated });
}
