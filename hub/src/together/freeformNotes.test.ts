import { db } from "../data/db";
import { addFreeform, deleteFreeform, saveLearned, saveSharePrivate } from "../data/repo";
import { journalAad, sealJson } from "../journal/crypto";
import { journalId } from "../data/validate";
import { exerciseCardIdKey } from "../journal/crypto";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { readJournalDays } from "./journalNotes";
import { readSent } from "./store";
import { sendToTogether } from "./sender";
import { clock, dayWrites, DEVICE, emptyDb, journalDay, liveDays, liveNote, send, signedIn } from "./testKit";

// Freeform work in the Together note (journal/freeform.ts): each entry is its own block in its
// day's "## Mental Health Exercise" part, "### <title>" then her words (no question), counted as
// an exercise, by every rule a card follows: titles only when private, n/a words left out, research
// notes on its day, a day that won't open held back, a delete taken out. Made-up words only.

const TITLE = "Pretend first workbook · Day 1 · Pretend first-book one";
const H = "## Mental Health Exercise";

beforeEach(emptyDb);

const key = async () => {
  const jk = await keyFor("fake-journal-together");
  await confirmedDevice(db, jk);
  return jk;
};
const notesOn = async (today: string) => (await readJournalDays(await key(), today)).exercise!;

describe("the day's note", () => {
  it("a day with only freeform work: its block, her line breaks kept; titles only without the words; 1 exercise", async () => {
    const jk = await key();
    await addFreeform(jk, "2026-11-28", DEVICE, "Pretend skills notes", "• Pretend **wise** mind\nPretend second line\n\nPretend after a gap");
    const n = (await notesOn("2026-11-30")).notes.get("2026-11-28")!;
    expect(n.full).toBe(`${H}\n\n### Pretend skills notes\n• Pretend **wise** mind\nPretend second line\n\nPretend after a gap`);
    expect(n.titles).toBe(`${H}\n\n### Pretend skills notes`);
    expect(n.summary).toBe("1 exercise");
  });

  it("cards and freeform work: the cards first, then each entry in the order she added them; N exercises", async () => {
    const { jk } = await journalDay("2026-11-28", { exercise: true });
    await addFreeform(jk, "2026-11-28", DEVICE, "Pretend later one", "Pretend words B");
    await addFreeform(jk, "2026-11-28", DEVICE, "Pretend later two", "Pretend words C");
    const n = (await notesOn("2026-11-30")).notes.get("2026-11-28")!;
    expect(n.full).toBe(
      `${H}\n\n### ${TITLE}\nPretend exercise answer\n\n### Pretend later one\nPretend words B\n\n### Pretend later two\nPretend words C`,
    );
    expect(n.titles).toBe(`${H}\n\n### ${TITLE}\n\n### Pretend later one\n\n### Pretend later two`);
    expect(n.summary).toBe("3 exercises");
  });

  it("words that are just n/a are left out (the title stays, as a card's); it still counts", async () => {
    const jk = await key();
    await addFreeform(jk, "2026-11-28", DEVICE, "Pretend title", " N/A. ");
    const n = (await notesOn("2026-11-30")).notes.get("2026-11-28")!;
    expect(n.full).toBe(`${H}\n\n### Pretend title`);
    expect(n.summary).toBe("1 exercise");
  });

  it("research notes go on a day with only freeform work (it is a card here); not on a day with none", async () => {
    const jk = await key();
    await addFreeform(jk, "2026-11-28", DEVICE, "Pretend title", "Pretend words");
    await saveLearned(jk, "2026-11-28", DEVICE, "Pretend learned words");
    await saveLearned(jk, "2026-11-27", DEVICE, "Pretend lonely learned words");
    const days = await notesOn("2026-11-30");
    expect(days.notes.get("2026-11-28")!.full).toBe(`${H}\n\n## Research notes\n• Pretend learned words\n\n### Pretend title\nPretend words`);
    expect(days.notes.has("2026-11-27")).toBe(false);
  });

  it("deleted: gone from its day (a day with nothing left has no note)", async () => {
    const jk = await key();
    const id = await addFreeform(jk, "2026-11-28", DEVICE, "Pretend title", "Pretend words");
    await deleteFreeform(jk, "2026-11-28", "device-pretend-phone-1", id, "Pretend title");
    expect((await notesOn("2026-11-30")).notes.size).toBe(0);
  });

  it("a row of the day that won't open here: the day is held back (unknown), never sent", async () => {
    const jk = await key();
    await addFreeform(jk, "2026-11-28", DEVICE, "Pretend title", "Pretend words");
    const other = await keyFor("fake-journal-someone-else");
    const id = journalId("exercise-entry", "2026-11-28", `${await exerciseCardIdKey(other, "freeform:pretend")}:device-pretend-phone-1`);
    await db.journal.put({ id, kind: "exercise-entry", date: "2026-11-28", fp: other.fp, ...(await sealJson(other.key, { v: 1 }, journalAad(id))) });
    const days = await notesOn("2026-11-30");
    expect(days.notes.has("2026-11-28")).toBe(false);
    expect(days.unknown.has("2026-11-28")).toBe(true);
  });
});

describe("Send now", () => {
  it("freeform work on 3 past days: one row per day with its note; a replay sends nothing; private: titles only", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const jk = await key();
    await addFreeform(jk, "2026-11-25", DEVICE, "Pretend one", "Pretend words one\nPretend line two");
    await addFreeform(jk, "2026-11-27", DEVICE, "Pretend two", "• Pretend bullet");
    await addFreeform(jk, "2026-11-29", DEVICE, "Pretend three", "Pretend **bold** words");
    await saveSharePrivate(jk, "2026-11-29", "exercise", true);
    expect(await send(fake, c)).toMatchObject({ kind: "ok", refused: 0 });
    expect(liveDays(fake)).toHaveLength(3);
    expect(dayWrites(fake).map((r) => [r.method, JSON.parse(r.body).day])).toEqual([
      ["POST", "2026-11-25"], ["POST", "2026-11-27"], ["POST", "2026-11-29"],
    ]);
    expect(liveNote(fake, "2026-11-25")).toBe(`1 exercise\n\n${H}\n\n### Pretend one\nPretend words one\nPretend line two`);
    expect(liveNote(fake, "2026-11-27")).toBe(`1 exercise\n\n${H}\n\n### Pretend two\n• Pretend bullet`);
    expect(liveNote(fake, "2026-11-29")).toBe(`1 exercise\n\n${H}\n\n### Pretend three`);
    expect(JSON.stringify(fake.requests)).not.toContain("Pretend **bold** words");
    // Pressed again, and an automatic run: nothing goes.
    const before = fake.requests.length;
    const sentBefore = JSON.stringify((await readSent(db))!.days);
    c.advance(60_000);
    expect(await send(fake, c)).toMatchObject({ kind: "ok", sent: 0 });
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(fake.requests.slice(before).filter((r) => r.url.includes("/rest/v1/challenge_days") && r.method !== "GET")).toEqual([]);
    expect(JSON.stringify((await readSent(db))!.days)).toBe(sentBefore);
  });

  // Privacy review, 1 Dec 2026: an explicit Delete means gone, so the words don't wait for a press.
  it("deleted after it went: the next automatic run takes the day's answers out (titles only); Send now puts the rest back", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const jk = await key();
    const keep = await addFreeform(jk, "2026-11-28", DEVICE, "Pretend kept", "Pretend kept words");
    const gone = await addFreeform(jk, "2026-11-28", DEVICE, "Pretend secret title", "Pretend secret words");
    expect(await send(fake, c)).toMatchObject({ kind: "ok", refused: 0 });
    expect(liveNote(fake, "2026-11-28")).toContain("Pretend secret words");
    // Kept as hashes only (never her titles in the clear).
    const kept = (await readSent(db))!.days!["2026-11-28"].freeform!;
    expect(kept).toHaveLength(2);
    expect(JSON.stringify(kept)).not.toContain("Pretend");
    expect(keep).not.toBe(gone);

    await deleteFreeform(jk, "2026-11-28", DEVICE, gone, "Pretend secret title");
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    const hidden = liveNote(fake, "2026-11-28");
    expect(hidden).not.toContain("Pretend secret");
    expect(hidden).not.toContain("Pretend kept words");
    expect(hidden).toContain("### Pretend kept");
    // Another automatic run: nothing more goes.
    const before = fake.requests.length;
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(fake.requests.slice(before).filter((r) => r.url.includes("/rest/v1/challenge_days") && r.method !== "GET")).toEqual([]);

    c.advance(60_000);
    expect(await send(fake, c)).toMatchObject({ kind: "ok", refused: 0 });
    expect(liveNote(fake, "2026-11-28")).toBe(`1 exercise\n\n${H}\n\n### Pretend kept\nPretend kept words`);
  });

  it("an entry edited after it went (not deleted): the automatic run leaves it for Send now, as before", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const jk = await key();
    const id = await addFreeform(jk, "2026-11-28", DEVICE, "Pretend title", "Pretend first words");
    expect(await send(fake, c)).toMatchObject({ kind: "ok" });
    const { editFreeform } = await import("../data/repo");
    await editFreeform(jk, "2026-11-28", DEVICE, id, "Pretend title", "Pretend second words");
    const before = fake.requests.length;
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(fake.requests.slice(before).filter((r) => r.url.includes("/rest/v1/challenge_days") && r.method !== "GET")).toEqual([]);
  });

  // Second review, 1 Dec 2026: an automatic run rebuilds titles from the journal now, and a freeform
  // title is her own words: it must never send one Together hasn't had.
  it("deleted and a new one added (or one retitled): the automatic run sends no title Together hasn't had", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const jk = await key();
    const a = await addFreeform(jk, "2026-11-28", DEVICE, "Pretend title A", "Pretend words A");
    const b = await addFreeform(jk, "2026-11-28", DEVICE, "Pretend title B", "Pretend words B");
    expect(await send(fake, c)).toMatchObject({ kind: "ok" });
    await deleteFreeform(jk, "2026-11-28", DEVICE, a, "Pretend title A");
    await addFreeform(jk, "2026-11-28", DEVICE, "Pretend NEW secret title", "Pretend new words");
    const { editFreeform } = await import("../data/repo");
    await editFreeform(jk, "2026-11-28", DEVICE, b, "Pretend EDITED title", "Pretend words B");
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    const all = JSON.stringify(fake.requests.map((r) => r.body));
    expect(all).not.toContain("Pretend NEW secret title");
    expect(all).not.toContain("Pretend EDITED title");
    const hidden = liveNote(fake, "2026-11-28") ?? "";
    expect(hidden).not.toContain("Pretend words");
    expect(hidden).not.toContain("Pretend title A");
    // Nothing more on the next run; Send now sends the day as it is.
    const before = fake.requests.length;
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(fake.requests.slice(before).filter((r) => r.url.includes("/rest/v1/challenge_days") && r.method !== "GET")).toEqual([]);
    expect(await send(fake, c)).toMatchObject({ kind: "ok", refused: 0 });
    expect(liveNote(fake, "2026-11-28")).toContain("### Pretend NEW secret title");
  });

  it("a private day (sent titles only), then one deleted: its title comes out on the next automatic run", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const jk = await key();
    await addFreeform(jk, "2026-11-28", DEVICE, "Pretend kept title", "Pretend words");
    const gone = await addFreeform(jk, "2026-11-28", DEVICE, "Pretend deleted title", "Pretend words");
    await saveSharePrivate(jk, "2026-11-28", "exercise", true);
    expect(await send(fake, c)).toMatchObject({ kind: "ok" });
    expect(liveNote(fake, "2026-11-28")).toContain("### Pretend deleted title");
    await deleteFreeform(jk, "2026-11-28", DEVICE, gone, "Pretend deleted title");
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(liveNote(fake, "2026-11-28")).not.toContain("Pretend deleted title");
    expect(liveNote(fake, "2026-11-28")).toContain("### Pretend kept title");
  });

  // Third review, 1 Dec 2026: entry by entry, never the whole day for one new title.
  it("a day of only freeform work, one deleted and one added, then an automatic run: the sent title stays, the day stays in Together", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const jk = await key();
    const a = await addFreeform(jk, "2026-11-28", DEVICE, "Pretend gone title", "Pretend words A");
    await addFreeform(jk, "2026-11-28", DEVICE, "Pretend sent title", "Pretend words B");
    expect(await send(fake, c)).toMatchObject({ kind: "ok" });
    await deleteFreeform(jk, "2026-11-28", DEVICE, a, "Pretend gone title");
    await addFreeform(jk, "2026-11-28", DEVICE, "Pretend NEW title", "Pretend words C");
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(liveDays(fake)).toHaveLength(1);
    expect(liveNote(fake, "2026-11-28")).toBe(`1 exercise\n\n${H}\n\n### Pretend sent title`);
  });

  it("only new entries left after a delete (private tick too): the day stays with the heading only, no words at all", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const jk = await key();
    const a = await addFreeform(jk, "2026-11-28", DEVICE, "Pretend first", "Pretend words A");
    expect(await send(fake, c)).toMatchObject({ kind: "ok" });
    await deleteFreeform(jk, "2026-11-28", DEVICE, a, "Pretend first");
    await addFreeform(jk, "2026-11-28", DEVICE, "Pretend NEW title", "Pretend words C");
    await saveSharePrivate(jk, "2026-11-28", "exercise", true);
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(liveDays(fake)).toHaveLength(1);
    const note = liveNote(fake, "2026-11-28")!;
    expect(note).not.toContain("Pretend");
    expect(note).toContain(H);
    const before = fake.requests.length;
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(fake.requests.slice(before).filter((r) => r.url.includes("/rest/v1/challenge_days") && r.method !== "GET")).toEqual([]);
  });
});
