import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { db } from "../../data/db";
import { mentalWorkDays, readQuickDraft, readTherapySession, saveTherapySession } from "../../data/repo";
import { newItem, type TherapyItem } from "../../journal/therapy";
import { confirmedDevice, keyFor } from "../../test/journalKey";
import { clock, emptyDb, liveDays, signedIn } from "../../together/testKit";
import { sendToTogether } from "../../together/sender";
import { JournalRows } from "../JournalCard";
import { TherapyHomeworkTab } from "./TherapyHomeworkTab";
import { THERAPY_WORDS as W } from "./therapyWording";

// The Therapy homework tab and Home's rows: a session added, items saved as she types, ticked
// done (that day counts as Mental health work), still there after a reload, carried over with one
// tap, past weeks readable and editable, and never "overdue". Made-up homework only.

const S1 = "2026-11-24"; // last Tuesday's session
const S2 = "2026-12-01"; // today's
const MAC = "device-pretend-mac-01";

beforeEach(emptyDb);
vi.setConfig({ testTimeout: 30_000 });

async function key() {
  const jk = await keyFor("fake-journal-therapy-tab");
  await confirmedDevice(db, jk);
  return jk;
}
const item = (over: Partial<TherapyItem>): TherapyItem => ({ ...newItem(), ...over });
const region = () => screen.getByRole("region", { name: W.tab });

const quick = () => screen.findByRole("group", { name: W.quickHeading });

it("no session this week: opens straight into the quick entry; each line is one item (a pasted list too)", async () => {
  clock(`${S2}T18:00:00`);
  const jk = await key();
  render(<TherapyHomeworkTab jk={jk} today={S2} deviceId={MAC} />);
  const q = await quick();
  expect(within(q).getByLabelText(W.sessionDay)).toHaveDisplayValue("Today");
  expect(within(q).getByRole("button", { name: W.quickSave })).toBeDisabled();
  await userEvent.click(within(q).getByLabelText(W.quickLines));
  await userEvent.paste("- Pretend Marrowind walk\n• Pretend list three things\n\nPretend call Fenna");
  await userEvent.click(within(q).getByRole("button", { name: W.quickSave }));
  expect(await screen.findByRole("heading", { name: W.session("Tue 1 Dec") })).toBeInTheDocument();
  expect((await readTherapySession(jk, S2)).fields.items.map((i) => i.title)).toEqual(["Pretend Marrowind walk", "Pretend list three things", "Pretend call Fenna"]);
  expect(screen.queryByRole("group", { name: W.quickHeading })).toBeNull();
  // + Session opens it again (for another day), here with the day chosen.
  await userEvent.click(screen.getByRole("button", { name: W.addSession }));
  expect(within(await quick()).getByLabelText(W.sessionDay)).toBeInTheDocument();
});

// Re-review R2: what she types in the quick entry is kept (sealed, on this device) until Save.
it("the quick entry keeps what she typed over a reload (sealed), and forgets it once saved", async () => {
  clock(`${S2}T18:00:00`);
  const jk = await key();
  const view = render(<TherapyHomeworkTab jk={jk} today={S2} deviceId={MAC} />);
  let q = await quick();
  await userEvent.selectOptions(within(q).getByLabelText(W.sessionDay), "Yesterday");
  await userEvent.type(within(q).getByLabelText(W.quickLines), "Pretend Brindleway first{enter}Pretend Brindleway second");
  await waitFor(async () => expect(await readQuickDraft(jk)).toEqual({ day: "2026-11-30", text: "Pretend Brindleway first\nPretend Brindleway second" }), { timeout: 3000 });
  // Sealed: none of her words in clear on this device.
  expect(JSON.stringify(await db.syncMeta.toArray())).not.toContain("Brindleway");
  view.unmount();
  cleanup();
  render(<TherapyHomeworkTab jk={jk} today={S2} deviceId={MAC} />);
  q = await quick();
  expect(within(q).getByLabelText(W.quickLines)).toHaveValue("Pretend Brindleway first\nPretend Brindleway second");
  expect(within(q).getByLabelText(W.sessionDay)).toHaveDisplayValue("Yesterday");
  await userEvent.click(within(q).getByRole("button", { name: W.quickSave }));
  await waitFor(async () => expect((await readTherapySession(jk, "2026-11-30")).fields.items).toHaveLength(2));
  await waitFor(async () => expect(await readQuickDraft(jk)).toBeNull());
});

it("pasting more than fits: the first 30 are saved, the rest stay in the box with a line saying so", async () => {
  clock(`${S2}T18:00:00`);
  const jk = await key();
  render(<TherapyHomeworkTab jk={jk} today={S2} deviceId={MAC} />);
  const q = await quick();
  await userEvent.click(within(q).getByLabelText(W.quickLines));
  await userEvent.paste(Array.from({ length: 33 }, (_, i) => `Pretend line ${i}`).join("\n"));
  await userEvent.click(within(q).getByRole("button", { name: W.quickSave }));
  await waitFor(async () => expect((await readTherapySession(jk, S2)).fields.items).toHaveLength(30));
  const still = await quick();
  expect(within(still).getByLabelText(W.quickLines)).toHaveValue("Pretend line 30\nPretend line 31\nPretend line 32");
  expect(within(still).getByText(W.restKept)).toBeInTheDocument();
});

it("a session last week but none this week: the quick entry still opens first, above last week's", async () => {
  clock(`${S2}T18:00:00`);
  const jk = await key();
  await saveTherapySession(jk, MAC, { items: [item({ title: "Pretend old one" })] }, { date: S1, seen: [], submittedAt: null });
  render(<TherapyHomeworkTab jk={jk} today={S2} deviceId={MAC} />);
  expect(await quick()).toBeInTheDocument();
});

it("adds a session, saves an item as she types, ticks it done (Mental health work today); all still there after a reload", async () => {
  clock(`${S2}T18:00:00`);
  const jk = await key();
  const view = render(<TherapyHomeworkTab jk={jk} today={S2} deviceId={MAC} />);
  const q = await quick();
  await userEvent.type(within(q).getByLabelText(W.quickLines), "Pretend Marrowind walk");
  await userEvent.click(within(q).getByRole("button", { name: W.quickSave }));
  expect(await screen.findByRole("heading", { name: W.session("Tue 1 Dec") })).toBeInTheDocument();
  expect(await screen.findByLabelText(W.title)).toHaveValue("Pretend Marrowind walk");
  await userEvent.type(screen.getByLabelText(W.details), "Pretend ten minutes");
  await waitFor(async () => expect((await readTherapySession(jk, S2)).fields.items[0]).toMatchObject({ title: "Pretend Marrowind walk", details: "Pretend ten minutes", by: null, done: null }), { timeout: 3000 });
  expect(await db.journal.where("kind").equals("therapy").count()).toBeGreaterThan(0);
  expect(screen.getByLabelText(W.by)).toHaveDisplayValue(W.byNextSession("Tue 8 Dec"));

  await userEvent.click(screen.getByRole("checkbox", { name: W.doneTick("Pretend Marrowind walk") }));
  await userEvent.type(screen.getByLabelText(W.note), "Pretend it went fine");
  await waitFor(async () => expect((await readTherapySession(jk, S2)).fields.items[0]).toMatchObject({ done: S2, note: "Pretend it went fine", noteOn: S2 }), { timeout: 3000 });
  expect(await mentalWorkDays(jk)).toEqual(new Set([S2]));

  view.unmount();
  cleanup();
  render(<TherapyHomeworkTab jk={jk} today={S2} deviceId={MAC} />);
  expect(await screen.findByDisplayValue("Pretend Marrowind walk")).toBeInTheDocument();
  expect(screen.getByDisplayValue("Pretend it went fine")).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: W.doneTick("Pretend Marrowind walk") })).toBeChecked();
  expect(screen.getByText(W.doneOn("Tue 1 Dec"))).toBeInTheDocument();
});

it("carries last week's unfinished items over with one tap; past weeks read (carried over, never overdue) and open to edit", async () => {
  clock(`${S2}T18:00:00`);
  const jk = await key();
  const open = item({ title: "Pretend Thistlecomb letter", details: "Pretend draft only", note: "Pretend not yet" });
  const done = item({ title: "Pretend Thistlecomb stretch", done: "2026-11-26" });
  await saveTherapySession(jk, MAC, { items: [open, done] }, { date: S1, seen: [], submittedAt: null });
  await saveTherapySession(jk, MAC, { items: [item({ title: "Pretend new one" })] }, { date: S2, seen: [], submittedAt: null });
  render(<TherapyHomeworkTab jk={jk} today={S2} deviceId={MAC} />);
  const carry = await screen.findByRole("button", { name: W.carryOver(1, "Tue 24 Nov") });
  await userEvent.click(carry);
  await waitFor(async () => expect((await readTherapySession(jk, S2)).fields.items.map((i) => [i.title, i.details, i.note, i.from ?? null])).toEqual([
    ["Pretend new one", "", "", null],
    ["Pretend Thistlecomb letter", "Pretend draft only", "", open.id],
  ]), { timeout: 3000 });
  await waitFor(() => expect(screen.queryByRole("button", { name: /Carry over/ })).toBeNull());
  expect(screen.getByText(W.carriedFrom("Tue 24 Nov"))).toBeInTheDocument();

  const past = screen.getByRole("region", { name: W.past });
  expect(within(past).getByText(W.session("Tue 24 Nov"))).toBeInTheDocument();
  expect(within(past).getByText(`${W.byLine("Tue 1 Dec")} · ${W.carriedTo("Tue 1 Dec")}`)).toBeInTheDocument();
  expect(within(past).getByText(`${W.byLine("Tue 1 Dec")} · ${W.doneOn("Thu 26 Nov")}`)).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/overdue|late|missed|streak/i);

  await userEvent.click(within(past).getByRole("button", { name: W.edit }));
  const box = await within(past).findByDisplayValue("Pretend Thistlecomb letter");
  expect(within(past).queryByText(W.privateDay("Today"))).toBeNull(); // today's tick is only on this week's
  await userEvent.type(box, " later");
  await waitFor(async () => expect((await readTherapySession(jk, S1)).fields.items[0]!.title).toBe("Pretend Thistlecomb letter later"), { timeout: 3000 });
});

it("removing an item and deleting a session each ask first", async () => {
  clock(`${S2}T18:00:00`);
  const jk = await key();
  await saveTherapySession(jk, MAC, { items: [item({ title: "Pretend one" }), item({ title: "Pretend two" })] }, { date: S2, seen: [], submittedAt: null });
  render(<TherapyHomeworkTab jk={jk} today={S2} deviceId={MAC} />);
  await screen.findByDisplayValue("Pretend one");
  await userEvent.click(within(region()).getAllByRole("button", { name: W.removeItem })[0]!);
  await userEvent.click(screen.getByRole("button", { name: W.removeItemNo }));
  expect(screen.getByDisplayValue("Pretend one")).toBeInTheDocument();
  await userEvent.click(within(region()).getAllByRole("button", { name: W.removeItem })[0]!);
  await userEvent.click(screen.getByRole("button", { name: W.removeItemYes }));
  await waitFor(async () => expect((await readTherapySession(jk, S2)).fields.items.map((i) => i.title)).toEqual(["Pretend two"]));
  await userEvent.click(screen.getByRole("button", { name: W.deleteSession }));
  await userEvent.click(screen.getByRole("button", { name: W.deleteSessionYes }));
  expect(await quick()).toBeInTheDocument(); // no session this week now
  expect((await readTherapySession(jk, S2)).fields.items).toEqual([]);
});

// Privacy review I2: the tab's own Delete, all the way to Together.
it("Delete in the tab takes the session out of Together on the next automatic run", async () => {
  const c = clock(`${S2}T18:00:00`);
  const fake = await signedIn(c);
  const jk = await key();
  await saveTherapySession(jk, MAC, { items: [item({ title: "Pretend Wyrmwick secret", note: "Pretend Wyrmwick note", done: S1 })] }, { date: S1, seen: [], submittedAt: null });
  await sendToTogether({ fetch: fake.fetch, now: c.now, batchPauseMs: 0 });
  expect(JSON.stringify(liveDays(fake))).toContain("Pretend Wyrmwick note");
  render(<TherapyHomeworkTab jk={jk} today={S2} deviceId={MAC} />);
  // Last week's session is the newest: it sits under the quick entry, open to change.
  await userEvent.click(await screen.findByRole("button", { name: W.deleteSession }));
  await userEvent.click(screen.getByRole("button", { name: W.deleteSessionYes }));
  await waitFor(async () => expect((await readTherapySession(jk, S1)).fields.items).toEqual([]));
  c.advance(60_000);
  await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
  expect(liveDays(fake)).toEqual([]);
});

function At() {
  return <p>{`At ${useLocation().pathname}`}</p>;
}

it("Home: each item not done is a green row until it's done or its week ends; a tap opens the tab", async () => {
  clock(`${S2}T18:00:00`);
  const jk = await key();
  const a = item({ title: "Pretend Glimmerfen breathing" });
  await saveTherapySession(jk, MAC, { items: [a, item({ title: "Pretend Glimmerfen done", done: S2 })] }, { date: S2, seen: [], submittedAt: null });
  await saveTherapySession(jk, MAC, { items: [item({ title: "Pretend Glimmerfen last week" })] }, { date: "2026-11-20", seen: [], submittedAt: null });
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<JournalRows today={S2} />} />
        <Route path="/journal/:tab" element={<At />} />
      </Routes>
    </MemoryRouter>,
  );
  const rowOf = await screen.findByRole("button", { name: "Pretend Glimmerfen breathing" });
  const li = rowOf.closest("li")!;
  expect(within(li).getByText(W.homeMeta("Tue 8 Dec"))).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Pretend Glimmerfen done" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Pretend Glimmerfen last week" })).toBeNull(); // its week ended
  // The done item ticks today's Mental health exercise row.
  const ex = (await screen.findByRole("button", { name: "Mental health exercise" })).closest("li")!;
  await waitFor(() => expect(within(ex).getByRole("checkbox")).toHaveAttribute("aria-checked", "true"));
  await userEvent.click(rowOf);
  expect(await screen.findByText("At /journal/therapy")).toBeInTheDocument();
});

function renderHome(today: string) {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<JournalRows today={today} />} />
        <Route path="/journal/:tab" element={<At />} />
      </Routes>
    </MemoryRouter>,
  );
}

it("Home on Monday and Tuesday: \"Add this week's therapy homework\" until a session this week has homework; a tap opens the tab", async () => {
  clock("2026-11-30T09:00:00");
  const jk = await key();
  const view = renderHome("2026-11-30");
  const add = await screen.findByRole("button", { name: W.homePrompt });
  await userEvent.click(add);
  expect(await screen.findByText("At /journal/therapy")).toBeInTheDocument();
  view.unmount();
  cleanup();
  // Wednesday: not asked.
  renderHome("2026-12-02");
  await screen.findByRole("button", { name: "Mental health exercise" });
  expect(screen.queryByRole("button", { name: W.homePrompt })).toBeNull();
  cleanup();
  // Tuesday with this week's session added: gone; its item shows instead.
  await saveTherapySession(jk, MAC, { items: [item({ title: "" , details: "Pretend untitled details" })] }, { date: "2026-11-30", seen: [], submittedAt: null });
  renderHome(S2);
  const untitled = await screen.findByRole("button", { name: W.homeUntitled });
  expect(untitled).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: W.homePrompt })).toBeNull();
});
