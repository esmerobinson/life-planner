import Dexie, { type Table } from "dexie";
import type { FileRow, Item, Goal, JournalRow, Meeting, MeetSrc, Suggestion } from "../domain/types";
import type { ContentRow } from "../domain/content";
import type { FarmRow } from "../farm/state";
import type { PrefsRow } from "../reminders/duePrefs";
import { dropUnreadableKeys } from "../journal/unreadableKeys";
import { installChangeTracking, legacyStamp, markTransactionUntracked } from "./changeTracking";

/**
 * The tables that sync (files: the pictures on pages, round 3b; journal: the encrypted journal;
 * farm: Esme's Farm's own state, farm/state.ts; prefs: small plain rows: the Due reminder
 * settings the sync Worker reads, reminders/duePrefs.ts, and Today's routine, its steps and
 * per-day ticks, domain/dailyRoutine.ts; meetings: her appointments and calls, domain/meetings.ts;
 * meetsrc: calendar copies, written only by her Mac, domain/meetsrc.ts; suggestions: invites waiting
 * for her, domain/suggestions.ts;
 * content: her content cards and the Reel Lab import, domain/content.ts).
 */
export const SYNC_TABLES = ["items", "goals", "files", "journal", "farm", "prefs", "meetings", "meetsrc", "suggestions", "content"] as const;
export type SyncTable = (typeof SYNC_TABLES)[number];

/**
 * One local change waiting to be sent to the sync server: the `updatedAt` of the row's
 * latest local write. Cleared only when that exact version has been sent and answered.
 */
export interface PendingChange {
  table: SyncTable;
  id: string;
  updatedAt: number;
  /**
   * The server refused this exact version on its own (400 for this one change). It stays
   * here, is not sent again, and is counted on the Sync page; a new local edit replaces the
   * entry (without the flag), so it is tried again then.
   */
  stuck?: true;
}

/**
 * Sync settings and progress, one row per key: deviceId, cursor, lastSyncedAt, serverUrl,
 * token (the token DERIVED from the passphrase, kept on this device so sync can run by
 * itself; the passphrase itself is never stored), needsPassphrase. Never part of a backup,
 * so a deviceId is never copied to another device.
 */
/**
 * A row from the sync server that this app version cannot read yet (it fails the row
 * validator, e.g. a newer build added an area). Kept, never dropped: every sync tries it
 * again and applies it, by the usual last-write-wins, once it passes.
 */
export interface QuarantinedRow {
  /** A synced table, or one only a later app version knows (kept until this app updates). */
  table: string;
  id: string;
  updatedAt: number;
  /** The row exactly as the server sent it. */
  data: Record<string, unknown>;
  reason: string;
  /** The response cursor it arrived with (rows carry no seq of their own on the wire). */
  cursor: number;
  /**
   * It came from a backup, not the server (review m5 c): once this version reads it, it is
   * applied AND sent, so it reaches the server and the other devices (its own stamp, so a newer
   * copy there still wins). A row from the server is only applied: the server has it already.
   */
  fromBackup?: true;
}

export interface SyncMetaRow {
  key: string;
  value: unknown;
}

export class HubDB extends Dexie {
  items!: Table<Item, string>;
  goals!: Table<Goal, string>;
  files!: Table<FileRow, string>;
  journal!: Table<JournalRow, string>;
  farm!: Table<FarmRow, string>;
  prefs!: Table<PrefsRow, string>;
  meetings!: Table<Meeting, string>;
  meetsrc!: Table<MeetSrc, string>;
  suggestions!: Table<Suggestion, string>;
  content!: Table<ContentRow, string>;
  pending!: Table<PendingChange, [string, string]>;
  syncMeta!: Table<SyncMetaRow, string>;
  quarantine!: Table<QuarantinedRow, [string, string]>;

  constructor(name = "life-hub") {
    super(name);
    this.version(1).stores({
      items: "id, status, areaId, goalId, due",
      goals: "id",
    });
    // v2: sync. Every existing row gets updatedAt and is marked pending, so a device that
    // already has data uploads all of it on its first sync (where the server has nothing newer).
    this.version(2)
      .stores({
        syncMeta: "key",
        pending: "[table+id]",
      })
      .upgrade(async (tx) => {
        // Stamped explicitly below from each row's OWN dates, never "now": a device that
        // upgrades late must not beat edits other devices made since (any copy the server
        // already has is newer and wins). Not validated: old rows are kept exactly as they are.
        markTransactionUntracked(tx);
        for (const table of ["items", "goals"] as const) { // the tables v2 had
          const marks: PendingChange[] = [];
          await tx.table(table).toCollection().modify((row: { id: string; updatedAt?: number }) => {
            row.updatedAt = legacyStamp(row);
            marks.push({ table, id: row.id, updatedAt: row.updatedAt });
          });
          await tx.table("pending").bulkPut(marks);
        }
      });
    // v3: rows from the server this version cannot read yet.
    this.version(3).stores({ quarantine: "[table+id]" });
    // v4: pictures on pages (round 3b). New and empty, so nothing to stamp or mark pending.
    this.version(4).stores({ files: "id" });
    // v5: the journal (end-to-end encrypted entries). New and empty, so nothing to stamp.
    this.version(5).stores({ journal: "id, kind, date" });
    // v6: Esme's Farm (farm/state.ts). New and empty, so nothing to stamp.
    this.version(6).stores({ farm: "id, kind" });
    // v7: synced settings the sync Worker reads (Due reminders). New and empty, so nothing to stamp.
    this.version(7).stores({ prefs: "id" });
    // v8: meetings (Meetings Phase 1). New and empty, so nothing to stamp. A meeting row that
    // arrived before this version (kept in quarantine as an unknown table) applies on the next sync.
    this.version(8).stores({ meetings: "id, status, date" });
    // v9: calendar copies and suggestions (Meetings Phase 2). New and empty, so nothing to stamp;
    // rows that arrived before this version (quarantined as unknown tables) apply on the next sync.
    this.version(9).stores({ meetsrc: "id, status", suggestions: "id, status" });
    // v10: content planning (cards and the Reel Lab import). New and empty, so nothing to stamp. A
    // content row that arrived before this version (kept in quarantine as an unknown table)
    // applies on the next sync.
    this.version(10).stores({ content: "id, kind, status" });
    installChangeTracking(this);
    // Before anything reads the journal key: remove key rows WebKit can't read back (their
    // `get` never answers there and would hang every journal read). See unreadableKeys.ts.
    this.on("ready", (vip) => dropUnreadableKeys(vip as HubDB).then(() => undefined, () => undefined));
  }
}

export const db = new HubDB();
