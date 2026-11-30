import { db } from "./db";
import {
  createMeeting, deleteMeeting, emptyBin, getMeeting, listMeetingBin, listMeetings, restoreMeetingFromBin, updateMeeting,
} from "./repo";
import { exportBackup, parseBackup, restoreBackup, NEWER_BACKUP } from "./backup";

const today = "2026-11-25";
const dentist = { title: "Pretend dentist", date: "2026-11-26", start: "11:00", how: "in-person" as const, place: "Pretend Clinic" };

beforeEach(async () => {
  await db.meetings.clear();
  await db.items.clear();
  await db.goals.clear();
  await db.pending.clear();
  await db.quarantine.clear();
});

describe("meetings: adding, editing, the Bin", () => {
  it("adds a meeting (area Admin by default), stamped and waiting to sync", async () => {
    const m = await createMeeting(dentist, today);
    expect(m).toMatchObject({ ...dentist, areaId: "admin", status: "on", createdAt: today });
    expect(typeof m.updatedAt).toBe("number");
    expect(await db.pending.get(["meetings", m.id])).toBeTruthy();
    expect(await listMeetings()).toHaveLength(1);
  });

  it("trims what she typed and leaves out what is blank", async () => {
    const m = await createMeeting({ ...dentist, title: "  Pretend dentist  ", place: "  ", notes: "", people: [" Ana ", ""], link: "" }, today);
    expect(m.title).toBe("Pretend dentist");
    expect(m).not.toHaveProperty("place");
    expect(m).not.toHaveProperty("notes");
    expect(m).not.toHaveProperty("link");
    expect(m.people).toEqual(["Ana"]);
  });

  it("a link without https:// gets it", async () => {
    const m = await createMeeting({ ...dentist, how: "call", link: "meet.example.com/abc" }, today);
    expect(m.link).toBe("https://meet.example.com/abc");
  });

  it("refuses what isn't a meeting (no title, a bad time) and stores nothing", async () => {
    await expect(createMeeting({ ...dentist, title: " " }, today)).rejects.toThrow();
    await expect(createMeeting({ ...dentist, start: "9am" }, today)).rejects.toThrow();
    expect(await db.meetings.count()).toBe(0);
  });

  it("edits: a changed time, travel minutes; a field cleared is removed", async () => {
    const m = await createMeeting({ ...dentist, travelMin: 30 }, today);
    await updateMeeting(m.id, { start: "12:00", travelMin: 15, place: undefined }, today);
    const after = (await getMeeting(m.id))!;
    expect(after).toMatchObject({ start: "12:00", travelMin: 15 });
    expect(after).not.toHaveProperty("place");
    expect(after.updatedAt!).toBeGreaterThan(m.updatedAt!);
  });

  it("delete goes to the Bin; restore brings it back; empty leaves a content-free tombstone", async () => {
    const m = await createMeeting({ ...dentist, notes: "Pretend notes" }, today);
    await deleteMeeting(m.id, today);
    expect(await listMeetings()).toEqual([]);
    expect((await listMeetingBin()).map((x) => x.id)).toEqual([m.id]);
    await restoreMeetingFromBin(m.id);
    expect(await listMeetings()).toHaveLength(1);
    expect((await getMeeting(m.id))!.deletedAt).toBeUndefined();

    await deleteMeeting(m.id, today);
    expect(await emptyBin(today, { items: [], goals: [], meetings: [m.id] })).toBe(1);
    const tomb = await db.meetings.get(m.id);
    expect(tomb).toEqual({ id: m.id, status: "purged", areaId: "admin", createdAt: today, updatedAt: expect.any(Number) });
    expect(await listMeetingBin()).toEqual([]);
  });

  it("Empty bin without a list empties binned meetings too", async () => {
    const m = await createMeeting(dentist, today);
    await deleteMeeting(m.id, today);
    expect(await emptyBin(today)).toBe(1);
    expect((await db.meetings.get(m.id))!.status).toBe("purged");
  });
});

describe("meetings: backup and restore", () => {
  it("are in the backup and come back with Replace and Merge", async () => {
    const m = await createMeeting(dentist, today);
    const file = await exportBackup(today);
    expect(file.meetings).toEqual([expect.objectContaining({ id: m.id, title: "Pretend dentist" })]);

    await db.meetings.clear();
    await restoreBackup(JSON.stringify(file), "replace");
    expect(await getMeeting(m.id)).toMatchObject({ title: "Pretend dentist", updatedAt: m.updatedAt });

    await db.meetings.clear();
    await createMeeting({ ...dentist, title: "Pretend other" }, today);
    await restoreBackup(JSON.stringify(file), "merge");
    expect((await listMeetings()).map((x) => x.title).sort()).toEqual(["Pretend dentist", "Pretend other"]);
  });

  it("Merge keeps the copy already here", async () => {
    const m = await createMeeting(dentist, today);
    const file = await exportBackup(today);
    await updateMeeting(m.id, { start: "15:00" }, today);
    await restoreBackup(JSON.stringify(file), "merge");
    expect((await getMeeting(m.id))!.start).toBe("15:00");
  });

  it("an older backup (no meetings) still loads, and Replace leaves the meetings here alone", async () => {
    const m = await createMeeting(dentist, today);
    const { meetings: _m, ...older } = await exportBackup(today);
    await restoreBackup(JSON.stringify(older), "replace");
    expect(await getMeeting(m.id)).toBeTruthy();
  });

  it("a meeting this version can't read means a newer backup; a damaged list is no backup", () => {
    const base = { app: "life-hub", schema: 1, exportedOn: today, items: [], goals: [] };
    const good = { id: "m1", title: "Pretend", date: "2026-11-26", start: "11:00", how: "call", areaId: "admin", status: "on", createdAt: today };
    expect(parseBackup({ ...base, meetings: [good] }).meetings).toHaveLength(1);
    expect(() => parseBackup({ ...base, meetings: [{ ...good, areaId: "gardening" }] })).toThrow(NEWER_BACKUP);
    expect(() => parseBackup({ ...base, meetings: [good, good] })).toThrow(/not an Esmeworld backup/);
    expect(() => parseBackup({ ...base, meetings: "nope" })).toThrow(/not an Esmeworld backup/);
  });
});
