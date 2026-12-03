// TEST-ONLY helpers for the Together link's tests. Every value is made up.
import { db } from "../data/db";
import { FakeSupabase } from "./fakeSupabase";
import { signInToTogether, sendToTogether } from "./sender";
import { SYNC_OLIVER_TODOS } from "./todos";

export const ME = "00000000-0000-4000-8000-0000000000e5";
export const PARTNER = "00000000-0000-4000-8000-0000000000b0";
export const COUPLE = "00000000-0000-4000-8000-00000000c0c0";
export const EMAIL = "esme-pretend@example.test";
export const PASSWORD = "pretend-together-password-7";
/** Her challenge in the fake Together (the same id as hers; the name as before the rename). */
export const CHALLENGE = "bpd-research";
/** Oliver's own challenge in the same couple: never written to. */
export const PARTNER_CHALLENGE = "pretend-partner-challenge";
/** Another couple's challenge with her challenge's name: never seen. */
export const OTHER_COUPLE = "00000000-0000-4000-8000-00000000c0c1";

export async function emptyDb(): Promise<void> {
  await Promise.all([db.items.clear(), db.goals.clear(), db.files.clear(), db.journal.clear(), db.syncMeta.clear(), db.pending.clear(), db.quarantine.clear(), db.prefs.clear()]);
}

// The journal and challenge suites were written when nothing was read back from Together: they
// count requests exactly. They run without Oliver's to-dos (todos.ts); that part's own suites
// (oliverTodos*.test.ts) switch it on after this, and check it alongside the journal days.
beforeEach(() => {
  SYNC_OLIVER_TODOS.on = false;
});

const realNow = Date.now.bind(Date);
let dateSpy: { mockRestore(): void } | null = null;
afterEach(() => {
  dateSpy?.mockRestore();
  dateSpy = null;
});

/**
 * A settable clock (local time strings, as the app's 3am day uses local time). `now` is the
 * sender's clock; while it is in use, `Date.now()` (which stamps what the journal saves: learned
 * words, highlights and their notes) follows it too, moving on in real time from each setting, so
 * a version written "now" in a test is written at the test's time.
 */
export function clock(start: string) {
  let t = new Date(start).getTime();
  let setAt = realNow();
  dateSpy?.mockRestore();
  dateSpy = vi.spyOn(Date, "now").mockImplementation(() => t + (realNow() - setAt));
  return {
    now: () => t,
    set: (s: string) => void ((t = new Date(s).getTime()), (setAt = realNow())),
    advance: (ms: number) => void ((t += ms), (setAt = realNow())),
  };
}

export type Clock = ReturnType<typeof clock>;

export function fakeTogether(c: Clock): FakeSupabase {
  const fake = new FakeSupabase();
  fake.now = c.now;
  fake.addUser(EMAIL, PASSWORD, ME, COUPLE);
  fake.addUser("partner-pretend@example.test", "pretend-partner-password", PARTNER, COUPLE);
  fake.addChallenge({ id: PARTNER_CHALLENGE, couple_id: COUPLE, name: "Pretend partner challenge", for_user: PARTNER });
  fake.addChallenge({ id: CHALLENGE, couple_id: COUPLE, name: "BPD research", for_user: ME });
  fake.addChallenge({ id: "pretend-other-couple-challenge", couple_id: OTHER_COUPLE, name: "BPD research", for_user: null });
  return fake;
}

/** Her challenge's row for a day in the fake Together (deleted or not). */
export const dayRow = (fake: FakeSupabase, day: string) => fake.dayRow(CHALLENGE, day);
/** Her challenge's note for a day, when the row isn't deleted. */
export const liveNote = (fake: FakeSupabase, day: string): string | undefined => {
  const r = fake.dayRow(CHALLENGE, day);
  return r && !r.deleted_at ? String(r.note) : undefined;
};
/** Her challenge's rows that aren't deleted. */
export const liveDays = (fake: FakeSupabase) => fake.liveDays(CHALLENGE);
/** Every request that wrote a day row. */
export const dayWrites = (fake: FakeSupabase) => fake.requests.filter((r) => r.url.includes("/rest/v1/challenge_days") && r.method !== "GET");

export async function signedIn(c: Clock): Promise<FakeSupabase> {
  const fake = fakeTogether(c);
  const r = await signInToTogether({ fetch: fake.fetch, now: c.now }, { url: fake.url, anonKey: fake.anonKey, email: EMAIL, password: PASSWORD });
  if (r.kind !== "ok") throw new Error(`sign-in failed: ${JSON.stringify(r)}`);
  return fake;
}

export const send = (fake: FakeSupabase, c: Clock, retryRefused = false) => sendToTogether({ fetch: fake.fetch, now: c.now, retryRefused });

export const restCalls = (fake: FakeSupabase) => fake.requests.filter((r) => r.url.includes("/rest/v1/"));

/** Every string in a parsed JSON value (keys too), however deep. */
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (out.push(k), strings(x, out));
  return out;
}

/**
 * A fetch that records every request that holds one of `forbidden`: in its address (as sent and
 * decoded), its headers, its raw body, or any string inside the body once parsed (so text with
 * line breaks, quotes or backslashes, which JSON escapes, is still caught). A body that isn't a
 * string is a violation (it couldn't be checked).
 *
 * Time-zone proof (Testing, 2026-11-05): the only timestamp the client makes up is the sending
 * instant, `new Date(sendingInstant()).toISOString()`; that is blanked before matching (a send at
 * 03:30 in Dubai is 23:30Z the day before, which isn't a journal date), and every `deleted_at`
 * must be exactly that instant or null, so nothing can hide behind the blank. Violations are
 * collected, not thrown (the client would swallow a throw as "offline"): assert none at the end.
 */
export function guardedFetch(inner: typeof fetch, forbidden: () => string[], sendingInstant: () => number) {
  const seen: { method: string; url: string; headers: Record<string, string>; body: string }[] = [];
  const violations: string[] = [];
  const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (init.body !== undefined && init.body !== null && typeof init.body !== "string") violations.push("a body the recorder can't read");
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => (headers[k] = v));
    const body = typeof init.body === "string" ? init.body : "";
    seen.push({ method: (init.method ?? "GET").toUpperCase(), url, headers, body });
    const now = new Date(sendingInstant()).toISOString();
    let parsed: unknown = null;
    try {
      parsed = body ? JSON.parse(body) : null;
    } catch {
      parsed = null;
    }
    if (parsed && typeof parsed === "object" && "deleted_at" in parsed) {
      const d = (parsed as { deleted_at: unknown }).deleted_at;
      if (d !== null && d !== now) violations.push(`deleted_at isn't the sending instant: ${JSON.stringify(d)}`);
    }
    let decoded = url;
    try {
      decoded = decodeURIComponent(url);
    } catch {
      /* keep as sent */
    }
    const blank = (x: string) => x.split(now).join("<now>");
    const places = [url, decoded, JSON.stringify(headers), ...Object.values(headers), body, ...strings(parsed)].map(blank);
    for (const bad of forbidden()) {
      if (bad && places.some((p) => p.includes(bad))) violations.push(`forbidden: ${JSON.stringify(bad.slice(0, 40))} in ${new URL(url).pathname}`);
    }
    return inner(input, init);
  }) as typeof fetch;
  return { fetch: f, seen, violations };
}

export const DEVICE = "device-pretend-mac-01";

/**
 * A journal day on this device: an exercise card submitted and/or a finished check-in (first
 * question answered, second skipped). Returns the key. Made-up cards and words.
 */
export async function journalDay(day: string, opts: { exercise?: boolean; checkin?: boolean; learned?: string } = { exercise: true, checkin: true }) {
  const { db } = await import("../data/db");
  const repo = await import("../data/repo");
  const { parseCardFile } = await import("../journal/exercise");
  const { PROMPTS } = await import("../journal/prompts");
  const { confirmedDevice, keyFor } = await import("../test/journalKey");
  const { FAKE_CARD_TEXT_BOOKS } = await import("../test/exerciseCards");
  const jk = await keyFor("fake-journal-together");
  await confirmedDevice(db, jk);
  const set = parseCardFile(FAKE_CARD_TEXT_BOOKS)!;
  if (!(await db.journal.get("cards"))) await repo.importExerciseCards(jk, set, day);
  const card = set.cards.find((c) => c.id === "b-001")!;
  if (opts.exercise) await repo.submitExerciseEntry(jk, day, DEVICE, repo.cardRef(card), "Pretend exercise answer");
  if (opts.learned) await repo.saveLearned(jk, day, DEVICE, opts.learned);
  if (opts.checkin) {
    await repo.ensureCheckinSet(jk, day, [PROMPTS[0]!.id, PROMPTS[1]!.id]);
    await repo.saveAnswer(jk, day, PROMPTS[0]!.id, DEVICE, "Pretend check-in answer", true);
    await repo.moveAnswerOn(jk, day, PROMPTS[1]!.id, DEVICE, { skip: true });
  }
  return { jk, set, card, q1: PROMPTS[0]!, q2: PROMPTS[1]! };
}

/** A highlight of `words` (a phrase of the card's learning text, made up) on `day`. Returns it as listed. */
export async function highlightOn(day: string, words: string, note = "", opts: { removed?: boolean } = {}) {
  const repo = await import("../data/repo");
  const { describeAnchor } = await import("../journal/highlights");
  const { keyFor } = await import("../test/journalKey");
  const jk = await keyFor("fake-journal-together");
  const text = `A made-up learning text that says ${words} in the middle of it.`;
  const start = text.indexOf(words);
  const anchor = describeAnchor("learn", text, start, start + words.length)!;
  const card = { id: "b-001", track: "bpd", book: "Pretend first workbook", day: 1, chapter: 1, chapterTitle: "Pretend meadow", theme: "Pretend first-book one" };
  const hid = await repo.createHighlight(jk, day, DEVICE, card, anchor, note);
  if (opts.removed) {
    const h = (await repo.listHighlights(jk)).highlights.find((x) => x.hids.includes(hid))!;
    await repo.removeHighlight(jk, DEVICE, h);
  }
  await new Promise((r) => setTimeout(r, 2)); // the next one made strictly later (a fixed order)
  return hid;
}
