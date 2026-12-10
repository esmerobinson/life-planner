/** The one list of area ids. Nothing else may hard-code it; derive from this. */
export const AREA_IDS = [
  "inbox", "mind", "writing", "art", "content", "body", "tech", "production", "admin",
] as const;
export type AreaId = (typeof AREA_IDS)[number];
export type Priority = 1 | 2 | 3;
/** The one lists of weekdays and item sources. Validators derive from these. */
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const SOURCE_KINDS = ["backlog", "manual", "gtasks", "obsidian"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export type ISODate = string;
/** A book's place on the reading list: Want to read, Reading, Read. */
export const BOOK_STATUSES = ["want", "reading", "read"] as const;
export type BookStatus = (typeof BOOK_STATUSES)[number];

export interface Item {
  id: string;
  kind: "task" | "idea";
  title: string;
  notes?: string;
  links: string[];
  tags?: string[];
  areaId: AreaId;
  goalId?: string;
  priority: Priority;
  due?: ISODate;
  recur?: Weekday[];
  /**
   * "N times a week, any day" (Esme, 16 and 25 Nov 2026): a habit done N times (1–7) in each
   * Monday-to-Sunday week, on whichever days suit (domain/habits.ts perWeek). Means something only
   * while `recur` has days: those stay as the days an older app version (which ignores this field
   * and keeps it as it is) shows the habit on. Stop repeating leaves it here, so Repeat again
   * brings the weekly count back. Never in the stash (an older validator refuses unknown stash keys).
   */
  perWeek?: number;
  /**
   * "deleted": in the Bin (restorable). "purged": emptied from the Bin for good; the row
   * stays as a content-free tombstone because sync never hard-deletes.
   */
  status: "open" | "done" | "archived" | "deleted" | "purged";
  /** When it went into the Bin (status "deleted"). */
  deletedAt?: ISODate;
  pinnedDate?: ISODate;
  /**
   * A to-do's time on its day ("HH:MM", 24-hour), for meetings and appointments (Due
   * reminders, 2026-11-16). Means something only with a day: `pinnedDate` ("Do it on"), else
   * `due`. The Due reminder goes off its lead before. An older app version keeps it as it is
   * (its validator ignores fields it doesn't know, and it updates rows field by field).
   */
  time?: string;
  /**
   * "Remind me" (Esme, 20 Nov 2026), on a to-do or habit: "HH:MM", or "sunset-N" (N minutes
   * before sunset). Its own Due reminder on each day it is on Today and not done (domain/
   * remindAt.ts). A to-do with a `time` keeps its timed alert instead. An older app version
   * keeps it as it is.
   */
  remindAt?: string;
  /**
   * Goals v2 (Esme, 9 Nov 2026): a habit's "After I…" anchor, stored without the words "After I"
   * ("water the plants"). At most MAX_AFTER characters. An older app version keeps it as it is.
   */
  after?: string;
  /**
   * Goals v2 (review C1): the goals it fed before it moved, each up to the day it moved. Older
   * months' counts (month goals, monthly targets, "counts itself: linked") still count its ticks up
   * to then, so moving a habit to a new goal never takes an old goal's history away. Newest last, at
   * most MAX_FORMER_GOALS. An older app version keeps it as it is.
   */
  formerGoals?: { goalId: string; until: ISODate }[];
  weekOf?: ISODate;
  hiddenOn?: ISODate;
  completedAt?: ISODate;
  /** A goal's big step (round 3): counted for the goal's overall progress. */
  milestone?: boolean;
  /** Position among its goal's steps (a goal's "To come" sorts undated steps by it). */
  order?: number;
  /** Habits: the days it was ticked (sorted, the most recent 400 kept). Never changes `status`. */
  doneDates?: ISODate[];
  /**
   * A project to-do (projects round): 1–20 sessions, done when every session is (domain/
   * projects.ts). Only on `kind: "task"`, never with `recur`. Its deadline is `due`.
   */
  sessions?: Session[];
  /**
   * Reading list (2026-11-04): an idea with a `bookStatus` is a book (domain/books.ts). Books
   * live under Mind. Every book field is optional; an older app version keeps them as they are
   * (it spreads rows when it writes them) and its validator ignores them.
   */
  bookStatus?: BookStatus;
  /** The book's author, at most 200 characters. */
  author?: string;
  /** How many pages the book has (1–100,000). */
  pages?: number;
  /** The page reached (0–100,000; never past `pages`). */
  pageAt?: number;
  /** The day it was marked Read. */
  finishedOn?: ISODate;
  /** One http(s) address for the book (a library or shop page), at most 2000 characters. */
  link?: string;
  /**
   * Fields put away by Change to, so nothing is lost and changing back restores them
   * (fix round 1, I-3/I-5): a to-do's due date, repeat, day pin, hide, milestone flag and done
   * date while it is a book; a book's status, author, pages, page, finished date and link while
   * it is a to-do or an idea. Never shown. An older app version keeps it as it is.
   */
  stash?: ItemStash;
  /**
   * "What I did" (Esme, 19 Nov 2026): what she actually did when she ticked the to-do off, and
   * the files she kept with it. A plain to-do has at most one entry; a project one per session
   * ticked (`session`). Only names and folder paths of files, never their contents. Synced like
   * any to-do field (not end-to-end encrypted). An older app version keeps it as it is (its
   * validator ignores fields it doesn't know, and it spreads rows when it writes them).
   */
  did?: DidEntry[];
  /**
   * Photos on "What I did" notes (Esme, 19 Nov 2026), by note id: pictures in the synced files
   * table, like a page's. Kept here, not inside a note, because an older app version refuses a
   * note with a key it doesn't know (domain/whatIDid.ts validDid) but keeps an unknown item
   * field as it is. A note left with only photos stays as `{ id, on }` in `did`.
   */
  didPhotos?: DidPhotos[];
  /**
   * Photos taken off this to-do's notes (review M2, 20 Nov 2026): kept in the row so a device that
   * syncs later merges its own new photos in without bringing back one removed elsewhere. Newest
   * last, at most MAX_DID_GONE. An older app version keeps it as it is.
   */
  didPhotosGone?: string[];
  /**
   * Content planning (1 Dec 2026): the content card (domain/content.ts) this to-do is for, e.g.
   * "Film the projection piece", or the card's own "Post: …" reminder. An older app version keeps
   * it as it is (its validator ignores fields it doesn't know, and it spreads rows when it writes them).
   */
  contentId?: string;
  createdAt: ISODate;
  touchedAt: ISODate;
  source?: { kind: SourceKind; key: string };
  /**
   * A to-do Oliver gave her in Together (Esme, 1 Dec 2026; together/todos.ts): its Together id.
   * Its title, due date and done state follow Together; ticking it here marks it done there.
   * Its own field, not a `source` kind: an older app version's validator refuses an unknown
   * source kind (the row would wait in quarantine) but ignores, and keeps, an unknown field.
   */
  together?: TogetherLink;
  /**
   * Her tick or untick of one of Oliver's to-dos, made on any device, waiting for the device
   * signed in to Together to send it (data/togetherTicks.ts); cleared once settled. Synced; an
   * older app version keeps it as it is.
   */
  togetherTick?: TogetherTick;
  /**
   * Sync stamp: epoch ms of the latest write, set on EVERY write by the change tracker
   * (data/changeTracking.ts). Optional only so older backups still load.
   */
  updatedAt?: number;
}

/** Her explicit tick (done) or untick of one of Oliver's to-dos: when (epoch ms) and on which device. */
export interface TogetherTick {
  done: boolean;
  at: number;
  device?: string;
  /** The Together row version (`updated_at`) the to-do carried when she did it (TogetherLink.v). */
  seen?: string;
}

/** Where an Item came from in Together: the `todos` row's id. */
export interface TogetherLink {
  id: string;
  /** The Together row version (`updated_at`) last copied here: what she sees when she ticks. */
  v?: string;
}

/** One "What I did" note on a to-do (domain/whatIDid.ts). */
export interface DidEntry {
  id: string;
  /** The day it was done (the tick's day). */
  on: ISODate;
  /** What she did, in her words. Absent when nothing is typed. */
  note?: string;
  /** Files copied into her folders on the Mac (names and where; never the contents). */
  files?: DidFile[];
  /** A project's session this note is for (its id). */
  session?: string;
}

/** The photos on one "What I did" note: the note's id and its pictures' file ids, in order. */
export interface DidPhotos {
  entry: string;
  ids: string[];
}

/** One file kept with a "What I did" note: its saved name and the folder it was copied into. */
export interface DidFile {
  /** The file's name as saved (after " (2)" etc.). */
  name: string;
  /** The folder it was saved in, "~/Desktop/Writing/Book" style ("~" is her home folder). */
  folder: string;
}

/** The to-do-only fields a book keeps put away. */
export type TaskStash = Partial<Pick<Item, "due" | "recur" | "pinnedDate" | "hiddenOn" | "milestone" | "completedAt">>;
/** The book fields a to-do or idea keeps put away. */
export type BookStash = Partial<Pick<Item, "bookStatus" | "author" | "pages" | "pageAt" | "finishedOn" | "link">>;
export interface ItemStash {
  task?: TaskStash;
  book?: BookStash;
}

/** One session of a project to-do. Unnamed sessions are called "Session 3" by their place. */
export interface Session {
  id: string;
  /** At most 120 characters; absent when unnamed. */
  title?: string;
  /** What the session is, in her words. At most 1000 characters. */
  details?: string;
  /** The day it was ticked. */
  doneOn?: ISODate;
  /** The day it is planned for (it then shows on Today that day). */
  plannedFor?: ISODate;
}

/**
 * Legacy (before round 3): a goal's own checklist. Milestones are now flagged tasks
 * (`Item.milestone`); data/migrateMilestones.ts turns these into them and leaves the
 * goal's list empty. The field stays (always []) so older app versions still accept goals.
 */
export interface Milestone {
  id: string;
  title: string;
  done: boolean;
}

/**
 * Where a goal's automatic count comes from (goals redesign):
 * - "journal": a day with a morning page or photo, or a check-in answer;
 * - "exercise": a mental health exercise card marked done (or a tracker day logged);
 * - "linked": a to-do linked to the goal ticked done, or a linked habit's session;
 * - { area }: any to-do in that area ticked done, or that area's habit sessions.
 */
export const COUNT_SOURCE_KINDS = ["journal", "exercise", "linked"] as const;
export type CountSource = (typeof COUNT_SOURCE_KINDS)[number] | { area: AreaId };

/**
 * One of a goal's monthly goals (goals redesign): a count ("Writing sessions 12 / 20") or a
 * step (ticked). A count is automatic when its goal counts itself (`countsFrom`); otherwise
 * each +1 adds that day to `log`.
 */
export interface MonthGoal {
  id: string;
  /** "YYYY-MM". */
  month: string;
  kind: "count" | "step";
  title: string;
  /** Counts: the number to reach. */
  target?: number;
  /** Steps: ticked. */
  done?: boolean;
  /** Manual counts: one date per +1. */
  log?: ISODate[];
  /** Counts: false keeps it manual even when the goal counts itself. */
  auto?: boolean;
}

/**
 * Goals v2: where a Journal link reads from (a calm goal's bridge to the encrypted Journal,
 * read in memory, never copied into the goal row):
 * - "exercise": days with a Mental health exercise done (weekly review days count);
 * - "checkin": days checked in; "morning": morning pages days;
 * - "together": days with an exercise or a check-in;
 * - "workbook-bpd" / "workbook-dbt": cards done of the workbook (Overall only, never "this month").
 */
export const JOURNAL_LINK_SOURCES = ["exercise", "checkin", "morning", "together", "workbook-bpd", "workbook-dbt"] as const;
export type JournalLinkSource = (typeof JOURNAL_LINK_SOURCES)[number];

/** One Journal link on a goal (goals v2). */
export interface JournalLink {
  id: string;
  source: JournalLinkSource;
  /** 1–7: N days a week, any days. Absent: every day. */
  perWeek?: number;
  /** The day it was added: planning counts from it. Absent: from the goal's createdAt. */
  since?: ISODate;
}

/** An if-then plan on a goal (goals v2): "If <if> → then I'll <then>". */
export interface IfThen {
  id: string;
  if: string;
  then: string;
}

/** A dated target on the goal's Overall number (goals v2): "2,000 by 31 Dec". */
export interface Checkpoint {
  id: string;
  by: ISODate;
  target: number;
}

/** A number she updates for something the app can't see (goals v2): "140 of 600 jars". */
export interface Measure {
  unit: string;
  target: number;
  /** Each update, oldest first; the latest MAX_MEASURE_LOG kept. */
  log?: { on: ISODate; value: number }[];
  /** Hidden from the goal (review I5): its updates are kept, and "Show the number" brings it back. */
  hidden?: true;
}

/** What a goal's Overall bar shows (goals v2). Absent: worked out (measure, then steps). */
export const OVERALL_KINDS = ["steps", "measure", "workbook-bpd", "workbook-dbt"] as const;
export type OverallKind = (typeof OVERALL_KINDS)[number];

/**
 * A dream (goals v2, Dream board): a row in the `goals` table with `kind: "dream"`, so it syncs,
 * backs up, goes to the Bin and undoes like a goal. An older app version's validator refuses the
 * kind, so it keeps a dream in quarantine and never shows it as a goal. `listGoals()` never returns
 * one; `listDreams()` does. Whether it is being worked on is worked out from its goals, not stored.
 */
export interface Dream {
  id: string;
  kind: "dream";
  title: string;
  /** Her one or two lines, at most MAX_DREAM_WHY characters. */
  why?: string;
  /** For its tile (and older validators). */
  areaId: AreaId;
  notes?: string;
  /** Always [] (older validators need the field). */
  milestones: Milestone[];
  createdAt: ISODate;
  status?: "deleted" | "purged";
  deletedAt?: ISODate;
  updatedAt?: number;
}

export interface Goal {
  id: string;
  title: string;
  areaId: AreaId;
  kind: "finite" | "practice";
  deadline?: ISODate;
  monthlyTarget?: number;
  milestones: Milestone[];
  /** Why this goal matters, in the user's words. Plain text. */
  why?: string;
  /** How often it is worked on, e.g. "Weekly: 3 sessions". Plain text. */
  cadence?: string;
  notes?: string;
  /** Chosen to show in the Home goals column ("Show on Home"). Absent means not chosen. */
  onHome?: boolean;
  /**
   * Goals redesign: false = inactive (hidden from Home, area pages, pickers and counting;
   * shown on the Goals page under Inactive). Absent means active.
   */
  active?: boolean;
  /** "daily": a goal done every day (its count is days, it has a streak). Absent: not daily. */
  rhythm?: "daily";
  /** Sources that count for the goal by themselves (goals redesign). */
  countsFrom?: CountSource[];
  /** The goal's monthly goals ("November goals"), every month's, oldest first. */
  monthGoals?: MonthGoal[];
  source?: { kind: "obsidian"; key: string };
  // ---- goals v2 (all optional; an older app version ignores and keeps them) ----
  /** Its one parent dream. Absent: "Not part of a dream yet". */
  dreamId?: string;
  /** 1–4: its place in the spotlight. Absent: not a focus goal. */
  focus?: number;
  /** Marked Done (a done goal also has `active: false`). */
  doneOn?: ISODate;
  measure?: Measure;
  overall?: OverallKind;
  /** At most MAX_CHECKPOINTS. */
  checkpoints?: Checkpoint[];
  /** At most MAX_IF_THEN. */
  ifThen?: IfThen[];
  journalLinks?: JournalLink[];
  createdAt: ISODate;
  /**
   * Absent for a live goal. "deleted": in the Bin (restorable); "purged": emptied from the
   * Bin, kept as a content-free tombstone because sync never hard-deletes.
   */
  status?: "deleted" | "purged";
  /** When it went into the Bin (status "deleted"). */
  deletedAt?: ISODate;
  /** Sync stamp, as on Item. */
  updatedAt?: number;
}

/**
 * A picture on a task's / idea's / goal's page (round 3b). The page's Markdown refers to it
 * as `![](file:<id>)`. Synced like items and goals; `data` is the image itself as base64
 * (no `data:` prefix), downscaled in the browser so a row stays well under the sync
 * server's 1 MB row cap.
 */
export interface FileRow {
  id: string;
  mime: string;
  /** Base64 of the image bytes; "" once purged. */
  data: string;
  width: number;
  height: number;
  createdAt: ISODate;
  /**
   * "purged": the page it was on was emptied from the Bin; the row stays as a content-free
   * tombstone (no data) because sync never hard-deletes.
   */
  status?: "purged";
  /**
   * A journal photo (journal round): `data` is the AES-GCM ciphertext (base64) of the JPEG,
   * sealed with the journal key and `iv`. Only the Journal page shows these.
   */
  encrypted?: true;
  /** Base64 of the 12-byte AES-GCM IV, on encrypted rows only. */
  iv?: string;
  /** Fingerprint of the key that sealed it (journal/crypto.ts), on encrypted rows. */
  fp?: string;
  /** Sync stamp, as on Item. */
  updatedAt?: number;
}

/**
 * The kinds of journal row (journal round, fix round 1). Every part of a day is its own row,
 * so two devices never overwrite each other's part (rows only ever replace themselves):
 * - "page"     `page:<date>:<uuid>`        one finished morning page ("I'm done")
 * - "photo"    `photo:<date>:<fileId>`     one morning photo (the sealed image is the file row)
 * - "draft"    `draft:<date>:<deviceId>`   the page being written on one device (emptied when done)
 * - "answer"   `answer:<date>:<promptId>`  one check-in answer
 * - "set"      `set:<date>`                the day's questions (written by the first device to open it)
 * - "settings" `settings`                  Choose questions (synced)
 * - "verifier" `verifier`                  a known value sealed with the first confirmed key
 * - "cards"    `cards`                     the imported exercise cards, the whole set (exercise brief)
 * - "exercise" `exercise:<date>:<deviceId>` one device's exercise card for a day, and whether it was ticked
 * - "stars"    `stars:<deviceId>`          one device's exercise card stars (newest mark per card wins)
 * - "exercise-entry" `exercise-entry:<date>:<cardKey>:<deviceId>` one device's written response to
 *                                          a day's card (journal polish brief; cardKey is an opaque HMAC)
 * - "morning" / "checkin" `${kind}:<date>` the earlier one-row-per-day shape: read (split), never written
 * - "note"     `note:<date>:<uuid>`        one note to herself (journal v3), rewritten whole on edit
 * - "highlight" `highlight:<date>:<hid>_<deviceId>_<vid>` one version of one highlight in a card's
 *                                          learning text (Highlights; data/highlightRepo.ts)
 * - "note-read" `note-read:<date>:<deviceId>` one device's "I read this today" ticks for a day
 * - "keywrap"  `keywrap:<kekFp>`           the journal secret sealed with one sync passphrase's
 *                                          key-wrap key (journal re-key; journal/keyStore.ts)
 * - "share"    `share:<date>:<part>`       one "Keep my answers private" tick for a day (Together link;
 *                                          part "exercise" or "checkin", each its own row)
 * - "learned"  `learned:<date>:<deviceId>` one device's "what I learned today" words (Mental health exercise)
 * - "day-log"  `day-log:<date>:<deviceId>_<vid>` one version of a day's daily log (schedule / to-dos;
 *                                          journal/routine.ts, data/routineRepo.ts)
 * - "week-review" `week-review:<date>:<deviceId>_<vid>` one version of a week's Sunday review (the
 *                                          first one: read, never offered for new weeks)
 * - "weekly-review" `weekly-review:<monday>:<deviceId>_<vid>` one version of a week's review in its
 *                                          own tab (v2; journal/weeklyReview.ts), filed under its Monday
 * - "therapy"  `therapy:<session date>:<deviceId>_<vid>` one version of a therapy session's homework
 *                                          (journal/therapy.ts), filed under the session's day
 * - "trigger"  `trigger:<filed day>:<tid>_<deviceId>_<vid>` one version of one trigger entry
 *                                          (journal/triggers.ts, data/triggerRepo.ts)
 * - "month-reflection" `month-reflection:<YYYY-MM-01>:<deviceId>_<vid>` one version of a month's
 *                                          reflections (monthly review; journal/monthReflection.ts),
 *                                          filed under the month's first day. Never sent to Together.
 *
 * An app version that doesn't know a kind refuses the row (validJournal), so sync keeps it in
 * quarantine until an update can read it: never stored, never fatal.
 */
export const JOURNAL_KINDS = [
  "page", "photo", "draft", "answer", "set", "settings", "verifier", "morning", "checkin", "cards", "exercise", "stars",
  "exercise-entry", "note", "note-read", "keywrap", "share", "learned",
  "highlight", "day-log", "week-review", "weekly-review", "therapy",
  // A month's reflections (monthly review; journal/monthReflection.ts).
  "month-reflection",
  // The Claude inbox's private key (inbox/keys.ts): `inbox-key:<16 hex kid>`.
  "inbox-key",
  // Triggers (journal/triggers.ts): one version of one entry.
  "trigger",
] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

/**
 * One journal row (journal round), end-to-end encrypted. Only `kind`, `date`, the id and
 * the key fingerprint are in clear; everything typed is inside `ct`, sealed with the
 * journal key (journal/crypto.ts). Rows merge by last-write-wins like every row.
 */
export interface JournalRow {
  id: string;
  kind: JournalKind;
  date: ISODate;
  /** Fingerprint of the key that sealed it (absent only on the earlier shape). */
  fp?: string;
  /** Base64 of the 12-byte AES-GCM IV. */
  iv: string;
  /** Base64 of the AES-GCM ciphertext (with its tag) of the entry's JSON. */
  ct: string;
  /** Sync stamp, as on Item. */
  updatedAt?: number;
}

/**
 * A meeting (Meetings Phase 1, 25 Nov 2026): an appointment, call or plan she must turn up to.
 * Its own synced table, never a to-do: never done, never overdue, never in the 2pm count. The sync
 * Worker checks every row (sync/src/meetings.ts) and its Due cron reads them for "Get ready",
 * "Leave now" and a call's alert. domain/meetings.ts holds the rules. An app version from before
 * the table keeps the rows in quarantine (unknown table) until it updates.
 */
export interface Meeting {
  id: string;
  /** At most 120 characters. Absent only on a purged tombstone (as below). */
  title: string;
  date: ISODate;
  /** "HH:MM", 24-hour, her time. */
  start: string;
  end?: string;
  how: "in-person" | "call";
  /** Free text, at most 200 characters. */
  place?: string;
  /** One https address (a video call). */
  link?: string;
  /** Up to 8 names, at most 60 characters each. */
  people?: string[];
  /** At most 2000 characters. */
  notes?: string;
  /** In person: minutes to get there (0–300). Absent: DEFAULT_TRAVEL_MIN. */
  travelMin?: number;
  /** In person: "Get ready" this many minutes before leaving (0–240). Absent: DEFAULT_READY_MIN. */
  readyMin?: number;
  /** The IANA zone her times are in, when known (her Due zone when it was made). */
  tz?: string;
  areaId: AreaId;
  /** "off": no Due alerts for it (Plan your day still names it). Absent: on. */
  alerts?: "on" | "off";
  /**
   * "on"; "cancelled" (later phases: a calendar said so); "deleted": in the Bin; "purged": emptied
   * from the Bin, a content-free tombstone (sync never hard-deletes).
   */
  status: "on" | "cancelled" | "deleted" | "purged";
  deletedAt?: ISODate;
  /**
   * Meetings Phase 2 (1 Dec 2026): imported from a calendar. The row then holds only HER changes
   * (any field she set wins); everything else comes from its calendar copy (MeetSrc), so title,
   * date, start and how may be missing on the stored row. Screens never read such a row directly:
   * they read its view (domain/meetings.ts meetingView), which always has them.
   */
  src?: { table: "meetsrc"; id: string };
  /** The suggestion she accepted to make it. */
  fromSuggestion?: string;
  /** She said "Keep it" after the calendar cancelled it (or she declined it there). */
  keepDespiteCancel?: boolean;
  /** She said "Still on" after it went from the calendar without a cancellation. */
  stillOn?: boolean;
  /** An all-day calendar event (only ever on a view: typed meetings always have a time). */
  allDay?: boolean;
  privateOnDue?: boolean;
  createdAt: ISODate;
  /** Sync stamp, as on Item. */
  updatedAt?: number;
}

/**
 * A calendar copy (Meetings Phase 2, 1 Dec 2026): one calendar event as the calendar says it, in
 * the synced table `meetsrc`, written ONLY by its calendar's writer (her Mac, for Apple Calendar:
 * data/calendarSync.ts). Her own changes are never here. domain/meetsrc.ts holds the rules; the
 * sync Worker checks the same (sync/src/meetsrc.ts).
 */
export interface MeetSrc {
  /** "ek-<32 hex>" (Apple Calendar, through the Mac) or "gcal-<32 hex>" (Google, later). */
  id: string;
  kind: "ek" | "gcal";
  /** "replaced": an occurrence of a series split "this and future" (never shown or alerted). */
  status: "confirmed" | "cancelled" | "gone" | "replaced" | "purged";
  /** Absent only on a purged tombstone, as are the fields below up to myResponse. */
  title: string;
  /** A moment with its offset ("2026-12-03T10:00:00-05:00"), or a day ("YYYY-MM-DD") when allDay. */
  startsAt: string;
  endsAt?: string;
  allDay?: boolean;
  /** Her calendar's name ("Work"). */
  calendar: string;
  /** Which calendar, hashed on the Mac (16 hex). */
  cal?: string;
  /** The event's iCalendar UID, hashed (32 hex). */
  uidHash?: string;
  place?: string;
  link?: string;
  people?: string[];
  myResponse: "accepted" | "tentative" | "needsAction" | "declined" | "organizer";
  /** Successful reads in a row it wasn't in (at 2: "gone"). */
  missed?: number;
  /** Its location is a real place (address, map link, a place she marked in person): in person. Else a call. */
  inPerson?: boolean;
  /** Her calendar is private on Due by default (Due sees "Meeting"). */
  privateOnDue?: boolean;
  /** An occurrence of a repeating event. */
  recurring?: boolean;
  createdAt?: ISODate;
  updatedAt?: number;
}

/**
 * A suggestion (Meetings Phase 2): a meeting found but not yet accepted, waiting on Home. In Phase
 * 2 only invites she hasn't answered (`via: "invite"`, words from its calendar copy). Synced table
 * `suggestions`; domain/suggestions.ts holds the rules (the Worker's: sync/src/suggestions.ts).
 */
export interface Suggestion {
  id: string;
  kind: "new" | "change" | "cancel";
  via: "invite" | "whatsapp" | "email";
  status: "waiting" | "accepted" | "dismissed" | "expired" | "purged";
  src?: { table: "meetsrc"; id: string };
  /** "Invite · Work". */
  label?: string;
  meetingId?: string;
  reason?: "not-meeting" | "not-going" | "have-it" | "never-chat";
  decidedAt?: ISODate;
  expiresAt?: ISODate;
  /** Phase 3 (chats, email): its own words. */
  title?: string;
  date?: ISODate;
  start?: string;
  end?: string;
  place?: string;
  link?: string;
  people?: string[];
  snippet?: string;
  createdAt: ISODate;
  updatedAt?: number;
}
