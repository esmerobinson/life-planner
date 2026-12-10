import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { db } from "../../data/db";
import { readMonthReflection, saveMonthReflection } from "../../data/repo";
import { seenRow, startRow } from "../../farm/state";
import { confirmedDevice, keyFor } from "../../test/journalKey";
import { clock, emptyDb } from "../../together/testKit";
import { MONTH_WORDS as W } from "../../review/monthWords";
import { loadMonthLetterMarks } from "../../review/seen";
import { MonthlyReviewTab } from "./MonthlyReviewTab";

// The Monthly review tab: last month's letter from her data, the month's Rio stickers popping in,
// and the reflections box saved sealed in the journal. Made-up words only.

const TODAY = "2026-12-02";
const MAC = "device-pretend-mac-01";

beforeEach(async () => {
  await emptyDb();
  await db.farm.clear(); // emptyDb leaves the farm table
});
vi.setConfig({ testTimeout: 30_000 });

async function key() {
  const jk = await keyFor("fake-journal-monthly-tab");
  await confirmedDevice(db, jk);
  return jk;
}
const show = (jk: Awaited<ReturnType<typeof key>>) =>
  render(
    <MemoryRouter>
      <MonthlyReviewTab jk={jk} today={TODAY} deviceId={MAC} />
    </MemoryRouter>,
  );

it("opens on last month's letter, built from her data, with its stickers as die-cut badges", async () => {
  clock(`${TODAY}T10:00:00`);
  const jk = await key();
  await db.items.bulkPut([
    { id: "t1", kind: "task", title: "Pretend Brindlecove chapter", links: [], areaId: "writing", priority: 2, status: "done", completedAt: "2026-11-12", createdAt: "2026-11-01", touchedAt: "2026-11-12" },
    { id: "t2", kind: "task", title: "Pretend October thing", links: [], areaId: "writing", priority: 2, status: "done", completedAt: "2026-10-12", createdAt: "2026-10-01", touchedAt: "2026-10-12" },
  ]);
  await db.farm.bulkPut([startRow("devicePretend01", "2026-11-01"), seenRow("hen", "2026-11-03"), seenRow("daisy", "2026-11-20"), seenRow("lilypad", "2026-12-01")]);
  show(jk);
  expect(await screen.findByRole("heading", { name: "November review" })).toBeInTheDocument();
  expect(await screen.findByText(W.opening("2026-11"))).toBeInTheDocument();
  const todos = document.querySelector('[data-part="todos"]')!;
  expect(todos).toHaveTextContent("You ticked off 1 to-do.");
  expect(screen.getByText(W.span("2026-11", 30))).toBeInTheDocument();
  // Two stickers went into her Collection in November (not December's).
  expect(screen.getByRole("heading", { name: W.stickersHeading("2026-11") })).toBeInTheDocument();
  // Rio was shelved (3 Dec): the month's stickers are the Stickers page's die-cut badges, all at once.
  expect([...document.querySelectorAll(".month-stickers .sticker-cell")].map((c) => c.getAttribute("data-sticker"))).toEqual(["daisy", "hen"]); // in book order
  // Opening the letter is remembered on this device (Home's notice and the reminder skip it).
  await waitFor(async () => expect((await loadMonthLetterMarks()).opened).toEqual(["2026-11"]));
  // No later month than last month; an earlier one is there.
  expect(screen.queryByRole("button", { name: W.later("2026-12") })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: W.earlier("2026-10") }));
  expect(await screen.findByRole("heading", { name: "October review" })).toBeInTheDocument();
  await waitFor(() => expect(document.querySelector('[data-part="todos"]')).toHaveTextContent("You ticked off 1 to-do."));
  expect(document.querySelector(".farm-popin")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: W.later("2026-11") }));
  expect(await screen.findByRole("heading", { name: "November review" })).toBeInTheDocument();
});

it("a quiet month: one kind line and no sections", async () => {
  clock(`${TODAY}T10:00:00`);
  const jk = await key();
  show(jk);
  expect(await screen.findByText(W.quiet("2026-11"))).toBeInTheDocument();
  expect(document.querySelector("[data-part]")).toBeNull();
  expect(screen.queryByRole("heading", { name: W.stickersHeading("2026-11") })).toBeNull();
});

it("reflections save sealed into the journal as she types, Done keeps them, and past months read back", async () => {
  const c = clock(`${TODAY}T10:00:00`);
  const jk = await key();
  await saveMonthReflection(jk, MAC, { text: "Pretend October words" }, { date: "2026-10-01", seen: [], submittedAt: null }, true);
  show(jk);
  const box = await screen.findByLabelText(W.reflectionsLabel("2026-11"));
  expect(screen.getByText(W.reflectionsPrivate)).toBeInTheDocument();
  await userEvent.type(box, "Pretend Larkspindle month");
  await waitFor(async () => expect((await readMonthReflection(jk, "2026-11")).fields.text).toBe("Pretend Larkspindle month"), { timeout: 3000 });
  c.set(`${TODAY}T10:05:00`);
  await userEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(await screen.findByText(W.reflectionsDone)).toBeInTheDocument();
  expect(await readMonthReflection(jk, "2026-11")).toMatchObject({ done: true, fields: { text: "Pretend Larkspindle month" } });
  for (const r of await db.journal.where("kind").equals("month-reflection").toArray()) {
    expect(JSON.stringify(r)).not.toContain("Larkspindle");
  }
  const past = screen.getByRole("region", { name: W.pastHeading });
  expect(within(past).getByText("October review")).toBeInTheDocument();
  expect(within(past).getByText("Pretend October words")).toBeInTheDocument();
});
