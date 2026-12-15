import { db } from "./db";
import {
  clearInbox, deleteCard, getCard, getFocus, getInbox, importPlannerPosts, listCards, listTriage, planReady, reminderIdFor, setFocus, setTriage, updateCard,
} from "./repo";
import { validContent } from "../domain/content";

// Content workflow (15 Dec 2026). Made-up data only (the repo is public).
const today = "2026-12-15"; // a Tuesday

beforeEach(async () => {
  await db.content.clear();
  await db.items.clear();
  await db.pending.clear();
});

const reel = { code: "PRETEND01", premise: "Someone builds a pretend lamp.", hook: "pretend hook", formats: ["Reveal"], take: "Do it with a projector" };

describe("triage, one row per reel", () => {
  it("a choice is saved, replaced by a later one, and synced", async () => {
    await setTriage("PRETEND01", "inspo", today);
    await setTriage("PRETEND01", "skip", today);
    expect(await listTriage()).toEqual(new Map([["PRETEND01", "skip"]]));
    const row = await db.content.get("triage-PRETEND01");
    expect(validContent(row)).toBe(true);
    expect(await db.pending.get(["content", "triage-PRETEND01"])).toBeTruthy();
  });

  it("refuses a code that isn't one", async () => {
    await expect(setTriage("a/b", "skip", today)).rejects.toThrow();
  });
});

describe("the inbox mark only moves forward", () => {
  it("a later mark replaces it; an older one (another device behind) never takes it back", async () => {
    await clearInbox("2026-12-15T07:00:00Z", today);
    await clearInbox("2026-12-14T07:00:00Z", today);
    expect((await getInbox())?.clearedAt).toBe("2026-12-15T07:00:00Z");
    await clearInbox("2026-12-15T07:00:00.500Z", today);
    expect((await getInbox())?.clearedAt).toBe("2026-12-15T07:00:00.500Z");
  });
});

describe("the inbox mark across devices (review 4)", () => {
  it("its sync stamp is the mark itself, so a later mark from any device wins under last-write-wins", async () => {
    await clearInbox("2026-12-15T07:00:00Z", today);
    expect((await getInbox())?.updatedAt).toBe(Date.parse("2026-12-15T07:00:00Z"));
    await clearInbox("2026-12-15T09:00:00.250Z", today);
    expect((await getInbox())?.updatedAt).toBe(Date.parse("2026-12-15T09:00:00.250Z"));
    expect(await db.pending.get(["content", "inbox"])).toBeTruthy();
  });
});

describe("this month's focus", () => {
  it("saved per month, blank allowed, synced", async () => {
    await setFocus("2026-12", "  Pretend focus  ", today);
    expect((await getFocus("2026-12"))?.text).toBe("Pretend focus");
    await setFocus("2026-12", "", today);
    expect((await getFocus("2026-12"))?.text).toBe("");
    expect(await getFocus("2026-11")).toBeUndefined();
  });
});

describe("a ready card (Make this week, Make someday, Plan this)", () => {
  it("Make this week: a ready card on the next free Tue/Thu at the default time, triaged, with its reminder; low stamp", async () => {
    const c = await planReady(reel, { when: "week", series: "Pretend series" }, today, "America/New_York");
    expect(c).toMatchObject({
      id: "reel-PRETEND01", title: "My version: Someone builds a pretend lamp.", postDate: "2026-12-15", postTime: "12:30",
      series: "Pretend series", hook: "pretend hook", refs: ["PRETEND01"], from: { kind: "pick", ref: "PRETEND01" }, updatedAt: 1,
    });
    expect((await listTriage()).get("PRETEND01")).toBe("week");
    expect((await db.items.get(reminderIdFor(c.id)))?.status).toBe("open");
  });

  it("never two cards for one reel: Make this week on a someday card gives it a day", async () => {
    const a = await planReady(reel, { when: "someday" }, today);
    expect(a.postDate).toBeUndefined();
    const b = await planReady(reel, { when: "week" }, today);
    expect(b.id).toBe(a.id);
    expect(b.postDate).toBe("2026-12-15");
    expect((await listCards()).length).toBe(1);
  });

  it("the next free slot skips a taken day", async () => {
    await planReady(reel, { when: "week" }, today);
    const second = await planReady({ ...reel, code: "PRETEND02" }, { when: "week" }, today);
    expect(second.postDate).toBe("2026-12-17");
  });

  it("planned again after its card went to the Bin: the next fixed id, the same on every device (never two)", async () => {
    const a = await planReady(reel, { when: "someday" }, today);
    await deleteCard(a.id, today);
    const b = await planReady(reel, { when: "someday" }, today);
    expect(b.id).toBe("reel-PRETEND01-2");
    expect((await planReady(reel, { when: "week" }, today)).id).toBe("reel-PRETEND01-2");
  });

  it("a card she already gave a day keeps it", async () => {
    const a = await planReady(reel, { when: "week" }, today);
    await updateCard(a.id, { postDate: "2026-12-24" }, today);
    expect((await planReady(reel, { when: "week" }, today)).postDate).toBe("2026-12-24");
  });
});

describe("her edits survive a re-import", () => {
  it("a renamed, edited Planner card is never overwritten by importing the same post again", async () => {
    const post = { id: "p1pretend", title: "Pretend planner title", stage: "idea" as const, hook: "pretend import hook" };
    await importPlannerPosts([post], today);
    await updateCard("rlp-p1pretend", { title: "My own pretend title", mine: "My pretend notes", hook: "my hook" }, today);
    expect(await importPlannerPosts([post], today)).toBe(0);
    expect(await getCard("rlp-p1pretend")).toMatchObject({ title: "My own pretend title", mine: "My pretend notes", hook: "my hook" });
  });
});
