// Saves the exercise backup to the sync server (docs/superpowers/specs/2027-01-01-exercise-backup-design.md).
// One way: it only reads her journal. Saves when the server's copy differs from this device's, is
// hiding its answers until a newer one comes, or is an hour old (so "last saved" shows that it is still working). Each save says how far this
// device had synced when the copy was built: the server refuses it if a private tick or exercise
// change this device hasn't pulled is there (sync/src/exerciseBackup.ts), however late it arrives.

import { db } from "../data/db";
import { withSyncLock } from "../data/syncGate";
import { loadJournalKey } from "../journal/keyStore";
import { getMeta } from "../sync/engine";
import { readBackup } from "./format";
import { buildBackup } from "./snapshot";

/** An unchanged copy is saved again once it is this old. */
export const RESAVE_MS = 60 * 60 * 1000;

export interface BackupState {
  on: boolean;
  hash: string | null;
  savedAt: number | null;
  days: number;
  /** A private tick or exercise change came after the copy: its answers are hidden until the next save. */
  stale: boolean;
}

export type BackupOutcome =
  /** No sync on this device. */
  | { kind: "no-sync" }
  /** The journal is locked here, or this device and the server don't have all of each other's changes yet: after the next sync. */
  | { kind: "waiting" }
  /** The server couldn't be reached, is an older one, or didn't take it. */
  | { kind: "unavailable" }
  /** Switched off (on any device). */
  | { kind: "switched-off" }
  | { kind: "ok"; saved: boolean };

export interface BackupEnv {
  fetch: typeof fetch;
  now?: () => number;
}

async function call(env: BackupEnv, path: string, body?: string): Promise<Response | null> {
  const serverUrl = await getMeta<string>(db, "serverUrl");
  const token = await getMeta<string>(db, "token");
  if (!serverUrl || !token) return null;
  try {
    return await env.fetch(`${serverUrl.replace(/\/+$/, "")}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body }),
    });
  } catch {
    return null;
  }
}

async function stateOf(res: Response | null): Promise<BackupState | null> {
  if (!res?.ok) return null;
  const s = (await res.json().catch(() => null)) as BackupState | null;
  return s && typeof s.on === "boolean" ? s : null;
}

export const readBackupState = async (env: BackupEnv) => stateOf(await call(env, "/v1/exercise-backup/state"));
/** Off deletes the copy on the server and stops every device saving. Null: it didn't reach the server. */
export const switchBackup = async (env: BackupEnv, on: boolean) => stateOf(await call(env, "/v1/exercise-backup/switch", JSON.stringify({ on })));

async function sha256Hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** One run. Never throws for network or server problems. */
export async function runBackup(env: BackupEnv): Promise<BackupOutcome> {
  if (!(await getMeta<string>(db, "serverUrl")) || !(await getMeta<string>(db, "token"))) return { kind: "no-sync" };
  if ((await getMeta<boolean>(db, "firstPullDone")) !== true) return { kind: "waiting" };
  const state = await readBackupState(env);
  if (!state) return { kind: "unavailable" };
  if (!state.on) return { kind: "switched-off" };
  const now = (env.now ?? Date.now)();
  // Read under the sync lock, so nothing is read halfway through a sync run.
  const built = await withSyncLock(db, async () => {
    const jk = await loadJournalKey(db);
    const cursor = await getMeta<number>(db, "cursor");
    if (!jk || typeof cursor !== "number") return null;
    // A tick or exercise of hers still to be sent from here: after the sync that sends it. (One the
    // server refuses doesn't hold up the rest: this copy has it anyway.)
    const unsent = await db.pending.where("[table+id]").between(["journal", "exercise"], ["journal", "sharf"]).toArray();
    if (unsent.some((p) => !p.stuck && /^(share|exercise|exercise-entry):/.test(p.id))) return null;
    return { backup: await buildBackup(jk, now), cursor };
  });
  if (!built) return { kind: "waiting" };
  const checked = readBackup(built.backup);
  if (!checked) return { kind: "unavailable" };
  const body = JSON.stringify(checked);
  if (!state.stale && state.hash === (await sha256Hex(body)) && state.savedAt !== null && now - state.savedAt < RESAVE_MS) return { kind: "ok", saved: false };
  const res = await call(env, `/v1/exercise-backup?cursor=${built.cursor}`, body);
  if (res?.status === 409) {
    const e = (await res.json().catch(() => null)) as { error?: string } | null;
    return { kind: e?.error === "backup_off" ? "switched-off" : "waiting" };
  }
  return res?.ok ? { kind: "ok", saved: true } : { kind: "unavailable" };
}
