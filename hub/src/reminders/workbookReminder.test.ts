import { vi } from "vitest";
import { db } from "../data/db";
import { saveMonthReflection, saveWeeklyReview } from "../data/repo";
import { EMPTY_WEEKLY_REVIEW } from "../journal/weeklyReview";
import { markLetterOpened } from "../review/seen";
import { DEVICE, emptyDb, journalDay } from "../together/testKit";
import { REMINDERS_HANDLER } from "./bridge";
import { computeSchedule, DEFAULT_REMINDER_SETTINGS, normalizeReminderSettings, remindersOn, type ReminderSettings, type ScheduleInput } from "./schedule";
import { rescheduleReminders, resetSchedulerForTests } from "./scheduler";
import { saveReminderSettings } from "./settings";

// The workbook card reminder (Esme's brief, 2 Dec 2026): the Due Worker can't read the sealed
// journal, so THIS device checks, at 6pm by default (a setting), whether today's Mental health
// exercise is done, and if not the Mac shows "Your workbook card is waiting". Gone once done; off
// in settings. Only titles and app paths cross the bridge, never journal text. Fictional data.

const WED = "2026-11-04";
const THU = "2026-11-05";

type W = { webkit?: unknown };
type Msg = { action: string; reminders?: Record<string, unknown>[]; today?: string; keepToday?: string[] };

beforeEach(async () => {
  await emptyDb();
  resetSchedulerForTests();
});
afterEach(() => {
  delete (window as W).webkit;
  vi.useRealTimers();
});

function fakeMac() {
  const postMessage = vi.fn(async (m: { reminders?: unknown[] }) => ({ status: "authorized", scheduled: m.reminders?.length ?? 0 }));
  (window as W).webkit = { messageHandlers: { [REMINDERS_HANDLER]: { postMessage } } };
  return postMessage;
}
const last = (fn: ReturnType<typeof fakeMac>) => fn.mock.calls.at(-1)![0] as unknown as Msg;
const onlyExercise = (s: Partial<ReminderSettings["exercise"]> = {}): ReminderSettings => {
  const off = structuredClone(DEFAULT_REMINDER_SETTINGS);
  for (const k of Object.keys(off) as (keyof ReminderSettings)[]) off[k].on = false;
  return { ...off, exercise: { on: true, time: "18:00", ...s } };
};
const input = (o: Partial<ScheduleInput> = {}): ScheduleInput => ({
  settings: onlyExercise(), now: { date: WED, time: "09:00" }, items: [], morningDone: new Set(), checkinDone: new Set(), days: 2, ...o,
});

describe("the schedule (pure)", () => {
  it("on by default at 6pm; older saved settings get it too", () => {
    expect(DEFAULT_REMINDER_SETTINGS.exercise).toEqual({ on: true, time: "18:00" });
    expect(normalizeReminderSettings({ morning: { on: false, time: "07:00" } }).exercise).toEqual({ on: true, time: "18:00" });
    expect(normalizeReminderSettings({ exercise: { on: false, time: "19:30" } }).exercise).toEqual({ on: false, time: "19:30" });
    expect(normalizeReminderSettings({ exercise: { on: "yes", time: "7pm" } }).exercise).toEqual({ on: true, time: "18:00" });
  });

  it("today's card not done: a gentle reminder at her time, opening the exercise; done: none", () => {
    expect(remindersOn(input(), WED)).toEqual([
      { id: `exercise:${WED}`, at: `${WED}T18:00`, title: "Mental health exercise", body: "Your workbook card is waiting.", path: "/journal/exercise" },
    ]);
    expect(remindersOn(input({ exerciseDone: new Set([WED]) }), WED)).toEqual([]);
    expect(remindersOn(input({ settings: onlyExercise({ time: "21:15" }) }), WED)[0]!.at).toBe(`${WED}T21:15`);
    expect(remindersOn(input({ settings: onlyExercise({ on: false }) }), WED)).toEqual([]);
    // Can't tell (journal locked here): it reminds, like the check-in.
    expect(remindersOn(input({ exerciseDone: null }), WED)).toHaveLength(1);
  });

  it("past its time today, only the next days' go ahead", () => {
    expect(computeSchedule(input({ now: { date: WED, time: "18:30" } })).map((r) => r.id)).toEqual([`exercise:${THU}`]);
  });

  it("the monthly review reminder opens the letter, and skips a month whose letter was opened", () => {
    const s = structuredClone(onlyExercise({ on: false }));
    s.monthly = { on: true, when: "first", time: "10:00" };
    const dec1 = { ...input({ settings: s }), days: 1 };
    expect(remindersOn(dec1, "2026-12-01")).toMatchObject([{ id: "monthly:2026-12-01", title: "November review", path: "/journal/monthly-review" }]);
    expect(remindersOn({ ...dec1, reviewsDone: { weeks: new Set(), months: new Set(["2026-11"]) } }, "2026-12-01")).toEqual([]);
  });
});

describe("on the Mac (the bridge)", () => {
  it("sends the reminder while the card isn't done, takes it away once it is, and never sends journal words", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 4, 9, 0));
    await saveReminderSettings(onlyExercise());
    const mac = fakeMac();
    const { jk } = await journalDay(WED, { exercise: false });
    await rescheduleReminders(true);
    const first = last(mac);
    expect(first.reminders!.map((r) => r.id)).toEqual(expect.arrayContaining([`exercise:${WED}`]));
    expect(first.keepToday).toContain(`exercise:${WED}`);
    expect(first.reminders!.find((r) => r.id === `exercise:${WED}`)).toEqual({
      id: `exercise:${WED}`, at: `${WED}T18:00`, title: "Mental health exercise", body: "Your workbook card is waiting.", path: "/journal/exercise",
    });

    // She does today's card: today's reminder goes (pending and, if shown, from Notification Center).
    await journalDay(WED, { exercise: true });
    await rescheduleReminders();
    const after = last(mac);
    expect(after.reminders!.map((r) => r.id)).not.toContain(`exercise:${WED}`);
    expect(after.reminders!.map((r) => r.id)).toContain(`exercise:${THU}`);
    expect(after.today).toBe(WED);
    expect(after.keepToday).not.toContain(`exercise:${WED}`);
    for (const call of mac.mock.calls) {
      const text = JSON.stringify(call[0]);
      for (const w of ["Pretend exercise answer", "Pretend", "b-001"]) expect(text).not.toContain(w);
    }
    expect(jk).toBeTruthy();
  });

  it("a weekly review done today counts too (the Journal's green row)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 8, 9, 0)); // Sunday
    await saveReminderSettings(onlyExercise());
    const mac = fakeMac();
    const { jk } = await journalDay("2026-11-08", { exercise: false });
    await saveWeeklyReview(jk, DEVICE, { ...EMPTY_WEEKLY_REVIEW, proud: "Pretend proud" }, { date: "2026-11-02", seen: [], submittedAt: null }, true);
    await rescheduleReminders(true);
    expect(last(mac).reminders!.map((r) => r.id)).not.toContain("exercise:2026-11-08");
  });

  it("a month's reflections done today count too (Esme, 2 Dec 2026)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 2, 9, 0));
    await saveReminderSettings(onlyExercise());
    const mac = fakeMac();
    const { jk } = await journalDay("2026-12-02", { exercise: false });
    await saveMonthReflection(jk, DEVICE, { text: "Pretend month" }, { date: "2026-11-01", seen: [], submittedAt: null }, true);
    await rescheduleReminders(true);
    expect(last(mac).reminders!.map((r) => r.id)).not.toContain("exercise:2026-12-02");
    expect(last(mac).reminders!.map((r) => r.id)).toContain("exercise:2026-12-03");
  });

  it("turned off: no workbook reminder at all", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 4, 9, 0));
    await saveReminderSettings(onlyExercise({ on: false }));
    const mac = fakeMac();
    await journalDay(WED, { exercise: false });
    await rescheduleReminders(true);
    expect(last(mac).reminders!.some((r) => String(r.id).startsWith("exercise:"))).toBe(false);
  });

  it("a month letter opened here stops that month's reminder", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 28, 9, 0));
    const s = onlyExercise({ on: false });
    s.monthly = { on: true, when: "first", time: "10:00" };
    await saveReminderSettings(s);
    const mac = fakeMac();
    await rescheduleReminders(true);
    expect(last(mac).reminders!.map((r) => r.id)).toContain("monthly:2026-12-01");
    await markLetterOpened("2026-11");
    await rescheduleReminders(true);
    expect(last(mac).reminders!.map((r) => r.id)).not.toContain("monthly:2026-12-01");
    expect(await db.syncMeta.get("month-letter")).toBeTruthy();
  });
});
