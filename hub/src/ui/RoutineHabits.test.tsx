import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { db } from "../data/db";
import { stepRowId } from "../domain/dailyRoutine";
import type { Item } from "../domain/types";
import { ROUTINE_HOME_WORDS as W } from "./DailyRoutine";
import { HomePage } from "./HomePage";

// Esme, 30 Nov 2026: "repeating tasks that are part of daily routine (i.e. calisthenics and
// breathing practice) should appear in daily routine instead of the main to do list", and "make
// it so daily routine; things can appear on certain days". All data is fictional.

const TODAY = "2026-11-17"; // a Tuesday
const habit = (id: string, title: string, extra: Partial<Item> = {}): Item => ({
  id, kind: "task", title, links: [], areaId: "body", priority: 2, status: "open",
  createdAt: "2026-11-01", touchedAt: "2026-11-01", recur: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], ...extra,
});

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.prefs.clear()]);
  // The one-time keyword links are done: only her own links count here.
  await db.prefs.put({ id: "routine-autolinked", updatedAt: 1 });
});

function renderHome() {
  return render(
    <MemoryRouter>
      <HomePage today={TODAY} />
    </MemoryRouter>,
  );
}
const routine = () => screen.getByRole("region", { name: W.heading });
const rhythm = () => screen.queryByRole("list", { name: "Rhythm" });
const rhythmTitles = () => (rhythm() ? within(rhythm()!).getAllByRole("listitem").map((li) => li.textContent ?? "") : []);
async function openEdit(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(routine()).getByRole("button", { name: W.edit }));
  return screen.findByRole("dialog", { name: W.editHeading });
}
const stepBox = (sheet: HTMLElement, title: string) =>
  within(sheet).getAllByRole("listitem").find((li) => (within(li).getByRole("textbox", { name: W.stepLabel }) as HTMLInputElement).value === title)!;

describe("a habit in the routine shows there instead of Home's list", () => {
  it("linked to a step: in the routine, not in Today's habits; ticking the step ticks the habit", async () => {
    await db.items.bulkPut([habit("h-breathe", "Pretend breathing practice"), habit("h-read", "Pretend reading")]);
    await db.prefs.put({ id: stepRowId("sbreathe"), title: "Pretend breathing practice", order: 20, habitId: "h-breathe" });
    const user = userEvent.setup();
    renderHome();
    await screen.findByText("0 of 11 today");
    await waitFor(() => expect(rhythmTitles().join()).toContain("Pretend reading"));
    expect(rhythmTitles().join()).not.toContain("Pretend breathing practice");
    // Ticked through the routine: the habit's own tick (its history, Together, the farm, Due).
    await user.click(within(routine()).getByRole("checkbox", { name: "Mark done: Pretend breathing practice" }));
    await waitFor(async () => expect((await db.items.get("h-breathe"))?.doneDates).toEqual([TODAY]));
    expect(await screen.findByText("1 of 11 today")).toBeInTheDocument();
    // Ticked, it still doesn't come back to Today's list (no crossed-out copy there).
    expect(rhythmTitles().join()).not.toContain("Pretend breathing practice");
  });

  it("Add a habit to my routine: makes a linked step and the habit leaves the main list; removing the step brings it back", async () => {
    await db.items.bulkPut([habit("h-lift", "Pretend calisthenics", { remindAt: "sunset-90" }), habit("h-read", "Pretend reading")]);
    const user = userEvent.setup();
    renderHome();
    await screen.findByText("0 of 10 today");
    await waitFor(() => expect(rhythmTitles().join()).toContain("Pretend calisthenics"));
    const sheet = await openEdit(user);
    const pick = within(sheet).getByRole("combobox", { name: W.addHabit });
    expect(within(sheet).getByRole("button", { name: W.addHabitButton })).toBeDisabled();
    await user.selectOptions(pick, "Pretend calisthenics");
    await user.click(within(sheet).getByRole("button", { name: W.addHabitButton }));
    await waitFor(() => expect(within(sheet).getAllByRole("listitem")).toHaveLength(11));
    const rows = (await db.prefs.toArray()).filter((r) => r.id.startsWith("routine-step:"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "Pretend calisthenics", habitId: "h-lift", min: "" });
    // Already in the routine: no longer offered.
    expect(within(within(sheet).getByRole("combobox", { name: W.addHabit })).queryByRole("option", { name: "Pretend calisthenics" })).toBeNull();
    await waitFor(() => expect(rhythmTitles().join()).not.toContain("Pretend calisthenics"));
    expect(rhythmTitles().join()).toContain("Pretend reading");
    // The habit itself is untouched (its reminder too).
    expect(await db.items.get("h-lift")).toMatchObject({ recur: expect.any(Array), remindAt: "sunset-90", status: "open" });

    await user.click(within(stepBox(sheet, "Pretend calisthenics")).getByRole("button", { name: W.remove("Pretend calisthenics") }));
    await waitFor(() => expect(within(sheet).getAllByRole("listitem")).toHaveLength(10));
    await waitFor(() => expect(rhythmTitles().join()).toContain("Pretend calisthenics"));
  });

  it("unlinking the step brings the habit back to the main list", async () => {
    await db.items.put(habit("h-breathe", "Pretend breathing practice"));
    await db.prefs.put({ id: stepRowId("sbreathe"), title: "Pretend breathe", order: 20, habitId: "h-breathe" });
    const user = userEvent.setup();
    renderHome();
    await screen.findByText("0 of 11 today");
    expect(rhythm()).toBeNull();
    const sheet = await openEdit(user);
    await user.selectOptions(within(stepBox(sheet, "Pretend breathe")).getByRole("combobox", { name: W.linkLabel }), W.notLinked);
    await waitFor(() => expect(rhythmTitles().join()).toContain("Pretend breathing practice"));
  });
});

describe("a step's days", () => {
  it("Certain days: only on those days; on other days it doesn't show or count", async () => {
    const user = userEvent.setup();
    renderHome();
    await screen.findByText("0 of 10 today");
    const sheet = await openEdit(user);
    const bed = stepBox(sheet, "Bed");
    const days = within(bed).getByRole("group", { name: W.days });
    expect(within(days).getByRole("button", { name: W.everyDay })).toHaveAttribute("aria-pressed", "true");
    expect(within(days).queryByRole("button", { name: W.habitDays })).toBeNull(); // not linked
    await user.click(within(days).getByRole("button", { name: W.certainDays }));
    const which = within(bed).getByRole("group", { name: W.whichDays });
    expect(within(which).getAllByRole("button").map((b) => b.textContent).join(" ")).toBe("M T W T F S S");
    // Every day to start with; take Tuesday (today) off.
    await user.click(within(which).getByRole("button", { name: "Tuesday" }));
    await waitFor(async () => expect((await db.prefs.get(stepRowId("d10"))) as { days?: string[] }).toMatchObject({ days: ["mon", "wed", "thu", "fri", "sat", "sun"] }));
    expect(within(which).getByRole("button", { name: "Tuesday" })).toHaveAttribute("aria-pressed", "false");
    await user.click(within(sheet).getByRole("button", { name: W.close }));
    expect(await screen.findByText("0 of 9 today")).toBeInTheDocument();
    expect(within(routine()).queryByText("Bed")).toBeNull();
    // Back to Every day: the default again (no days of its own).
    const again = await openEdit(user);
    await user.click(within(within(stepBox(again, "Bed")).getByRole("group", { name: W.days })).getByRole("button", { name: W.everyDay }));
    await waitFor(async () => expect((await db.prefs.get(stepRowId("d10"))) as { days?: unknown }).toMatchObject({ days: null }));
    expect(await screen.findByText("0 of 10 today")).toBeInTheDocument();
  });

  it("the only day chosen stays chosen (a step is on at least one day)", async () => {
    await db.prefs.put({ id: stepRowId("d10"), days: ["mon"] });
    const user = userEvent.setup();
    renderHome();
    await screen.findByText("0 of 9 today");
    const sheet = await openEdit(user);
    const which = within(stepBox(sheet, "Bed")).getByRole("group", { name: W.whichDays });
    await user.click(within(which).getByRole("button", { name: "Monday" }));
    expect(within(which).getByRole("button", { name: "Monday" })).toHaveAttribute("aria-pressed", "true");
    expect(((await db.prefs.get(stepRowId("d10"))) as { days?: string[] }).days).toEqual(["mon"]);
  });

  it("a linked step follows the habit's days by default (Habit's days), with Every day or Certain days to override", async () => {
    await db.items.put(habit("h-lift", "Pretend calisthenics", { recur: ["mon", "wed", "fri"] }));
    await db.prefs.put({ id: stepRowId("slift"), title: "Pretend lift", order: 20, habitId: "h-lift" });
    const user = userEvent.setup();
    renderHome();
    // Tuesday is not one of the habit's days: the step isn't on today, and the habit isn't due.
    await screen.findByText("0 of 10 today");
    expect(within(routine()).queryByText("Pretend lift")).toBeNull();
    const sheet = await openEdit(user);
    const days = () => within(stepBox(sheet, "Pretend lift")).getByRole("group", { name: W.days });
    expect(within(days()).getByRole("button", { name: W.habitDays })).toHaveAttribute("aria-pressed", "true");
    expect(stepBox(sheet, "Pretend lift")).toHaveTextContent("Mondays, Wednesdays and Fridays");
    await user.click(within(days()).getByRole("button", { name: W.everyDay }));
    await waitFor(async () => expect(((await db.prefs.get(stepRowId("slift"))) as { days?: string[] }).days).toHaveLength(7));
    expect(await screen.findByText("0 of 11 today")).toBeInTheDocument();
    // On today by its own days, though the habit isn't due: the step keeps its own tick, and the
    // habit gets no off-day session.
    await user.click(within(sheet).getByRole("button", { name: W.close }));
    await user.click(within(routine()).getByRole("checkbox", { name: "Mark done: Pretend lift" }));
    expect(await screen.findByText("1 of 11 today")).toBeInTheDocument();
    expect((await db.items.get("h-lift"))?.doneDates).toBeUndefined();
    const back = await openEdit(user);
    await user.click(within(within(stepBox(back, "Pretend lift")).getByRole("group", { name: W.days })).getByRole("button", { name: W.habitDays }));
    await waitFor(async () => expect(((await db.prefs.get(stepRowId("slift"))) as { days?: unknown }).days).toBeNull());
  });

  it("the habit stays on the main list on a day its step's own days leave out (never hidden from both)", async () => {
    await db.items.put(habit("h-breathe", "Pretend breathing practice"));
    await db.prefs.put({ id: stepRowId("sbreathe"), title: "Pretend breathe", order: 20, habitId: "h-breathe", days: ["mon"] });
    renderHome();
    await screen.findByText("0 of 10 today");
    await waitFor(() => expect(rhythmTitles().join()).toContain("Pretend breathing practice"));
  });
});
