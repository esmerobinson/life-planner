import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { db } from "../../data/db";
import { listTriggers, newTriggerId, saveTrigger, shownTriggers } from "../../data/repo";
import { newTrigger } from "../../journal/triggers";
import { confirmedDevice, keyFor } from "../../test/journalKey";
import { clock, emptyDb, liveNote, signedIn } from "../../together/testKit";
import { sendToTogether } from "../../together/sender";
import { JournalRows } from "../JournalCard";
import { LogTriggerLink, TriggersTab } from "./TriggersTab";
import { WeeklyReviewTab } from "./WeeklyReviewTab";
import { TRIGGER_WORDS as W } from "./triggerWording";

// The Triggers tab: a quick log (only the trigger needed), Yes opening what happened, the chain and
// the body, saved sealed as she types and there after a reload, by week, Delete asking first and
// taken out of Together, the weekly review's count, and Home's one-tap link. Made-up words only.

const MON = "2026-11-30";
const TUE = "2026-12-01";
const MAC = "device-pretend-mac-01";

beforeEach(emptyDb);
vi.setConfig({ testTimeout: 30_000 });

async function key() {
  const jk = await keyFor("fake-journal-triggers-tab");
  await confirmedDevice(db, jk);
  return jk;
}
let where = "";
function Where() {
  const l = useLocation();
  where = `${l.pathname}${l.search}`;
  return null;
}
function tab(jk: Awaited<ReturnType<typeof key>>, today = TUE, path = "/journal/triggers") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/journal/triggers" element={<><TriggersTab jk={jk} today={today} deviceId={MAC} /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
}
const box = (name: string = W.newHeading) => screen.findByRole("group", { name });

it("the quick log: Log a trigger, the moment is now, only the trigger needed; saved sealed as she types; Done closes; there after a reload", async () => {
  clock(`${TUE}T21:40:00`);
  const jk = await key();
  const view = tab(jk);
  await userEvent.click(await screen.findByRole("button", { name: W.log }));
  const b = await box();
  expect(within(b).getByLabelText(W.when)).toHaveValue(`${TUE}T21:40`);
  // The fight's boxes stay closed until Yes.
  expect(within(b).queryByLabelText(W.happened)).toBeNull();
  await userEvent.type(within(b).getByLabelText(W.trigger), "Pretend Dunmore comment");
  await waitFor(async () => expect((await shownTriggers(jk)).map((v) => v.fields.trigger)).toEqual(["Pretend Dunmore comment"]), { timeout: 3000 });
  expect(JSON.stringify(await db.journal.toArray())).not.toContain("Dunmore");
  await userEvent.click(within(b).getByRole("button", { name: W.done }));
  await waitFor(() => expect(screen.queryByRole("group", { name: W.newHeading })).toBeNull());
  expect(screen.getByRole("heading", { name: W.thisWeek })).toBeInTheDocument();
  expect(screen.getByText(`Tue 1 Dec · 21:40 · Pretend Dunmore comment`, { selector: "summary" })).toBeInTheDocument();
  view.unmount();
  cleanup();
  tab(jk);
  expect(await screen.findByText(`Tue 1 Dec · 21:40 · Pretend Dunmore comment`, { selector: "summary" })).toBeInTheDocument();
});

it("Yes opens what happened, the chain (each part optional) and the body (taps and her words); No closes an empty one, never one with words", async () => {
  clock(`${TUE}T21:40:00`);
  const jk = await key();
  tab(jk);
  await userEvent.click(await screen.findByRole("button", { name: W.log }));
  const b = await box();
  await userEvent.type(within(b).getByLabelText(W.trigger), "Pretend Dunmore");
  await userEvent.click(within(within(b).getByRole("group", { name: W.intensity })).getByRole("button", { name: "6" }));
  await userEvent.click(within(within(b).getByRole("group", { name: W.fight })).getByRole("button", { name: W.yesNo.yes }));
  for (const s of Object.values(W.chain)) expect(within(b).getByLabelText(s)).toBeInTheDocument();
  await userEvent.type(within(b).getByLabelText(W.happened), "Pretend Dunmore argument");
  await userEvent.type(within(b).getByLabelText(W.chain.thoughts), "Pretend Dunmore thought");
  await userEvent.click(within(within(b).getByRole("group", { name: W.bodyHeading })).getByRole("button", { name: W.body["racing-heart"] }));
  await userEvent.type(within(b).getByLabelText(W.bodyNote), "Pretend Dunmore ache");
  await userEvent.click(within(b).getByRole("button", { name: W.done }));
  await waitFor(async () => {
    const [v] = await shownTriggers(jk);
    expect(v!.fields).toMatchObject({ intensity: 6, fight: "yes", happened: "Pretend Dunmore argument", body: ["racing-heart"], bodyNote: "Pretend Dunmore ache" });
    expect(v!.fields.chain.thoughts).toBe("Pretend Dunmore thought");
  });
  // Edit, then No: the boxes with her words stay open.
  await userEvent.click(await screen.findByText(/Pretend Dunmore$/, { selector: "summary" }));
  await userEvent.click(screen.getByRole("button", { name: W.edit }));
  const e = await box(W.editHeading);
  await userEvent.click(within(within(e).getByRole("group", { name: W.fight })).getByRole("button", { name: W.yesNo.no }));
  expect(within(e).getByLabelText(W.happened)).toHaveValue("Pretend Dunmore argument");
});

it("nothing is kept until something is in it (the moment alone isn't an entry)", async () => {
  clock(`${TUE}T21:40:00`);
  const jk = await key();
  tab(jk);
  await userEvent.click(await screen.findByRole("button", { name: W.log }));
  const b = await box();
  fireEvent.change(within(b).getByLabelText(W.when), { target: { value: `${TUE}T20:00` } });
  await userEvent.click(within(b).getByRole("button", { name: W.done }));
  await waitFor(() => expect(screen.queryByRole("group", { name: W.newHeading })).toBeNull());
  expect(await db.journal.where("kind").equals("trigger").count()).toBe(0);
  expect(screen.getByText(W.empty)).toBeInTheDocument();
});

it("Home's and the Journal's link (?log=1) opens a new entry at once, and the address is put back", async () => {
  clock(`${TUE}T21:40:00`);
  const jk = await key();
  tab(jk, TUE, "/journal/triggers?log=1");
  expect(await box()).toBeInTheDocument();
  await waitFor(() => expect(where).toBe("/journal/triggers"));
});

it("01:30 goes under the day before (3am rule), with a line saying so", async () => {
  clock(`${TUE}T01:30:00`);
  const jk = await key();
  tab(jk, MON);
  await userEvent.click(await screen.findByRole("button", { name: W.log }));
  const b = await box();
  expect(within(b).getByText(W.countsFor("Mon 30 Nov"))).toBeInTheDocument();
  await userEvent.type(within(b).getByLabelText(W.trigger), "Pretend late");
  await userEvent.click(within(b).getByRole("button", { name: W.done }));
  await waitFor(async () => expect((await shownTriggers(jk)).map((v) => v.day)).toEqual([MON]));
});

it("the private tick in the box is the entry's day's", async () => {
  clock(`${TUE}T10:00:00`);
  const jk = await key();
  tab(jk);
  await userEvent.click(await screen.findByRole("button", { name: W.log }));
  const b = await box();
  expect(within(b).queryByLabelText(W.privateTickToday)).toBeNull(); // nothing in it yet
  await userEvent.type(within(b).getByLabelText(W.trigger), "Pretend Dunmore");
  expect(within(b).getByLabelText(W.privateTickToday)).toBeInTheDocument();
  fireEvent.change(within(b).getByLabelText(W.when), { target: { value: `${MON}T20:00` } });
  expect(await within(b).findByLabelText(W.privateTick("Mon 30 Nov"))).toBeInTheDocument();
});

it("past weeks are folded, each with how many; no streaks or 'overdue'", async () => {
  const c = clock("2026-11-24T20:00:00");
  const jk = await key();
  await saveTrigger(jk, MAC, { tid: newTriggerId("2026-11-24"), seen: [], settled: [] }, { ...newTrigger(c.now()), trigger: "Pretend older one" });
  c.set(`${TUE}T10:00:00`);
  tab(jk);
  const summary = await screen.findByText(`${W.weekOf("Mon 23 Nov")} · 1`);
  expect(summary.closest("details")).not.toHaveAttribute("open");
  expect(document.body.textContent).not.toMatch(/streak|overdue|missed/i);
});

it("Delete asks first; deleted, it's gone here and taken out of Together on the next automatic run", async () => {
  const c = clock(`${TUE}T10:00:00`);
  const fake = await signedIn(c);
  const jk = await key();
  await saveTrigger(jk, MAC, { tid: newTriggerId(MON), seen: [], settled: [] }, { ...newTrigger(new Date(`${MON}T21:00:00`).getTime()), trigger: "Pretend Dunmore gone" });
  await sendToTogether({ fetch: fake.fetch, now: c.now });
  expect(liveNote(fake, MON)).toContain("Pretend Dunmore gone");
  tab(jk);
  await userEvent.click(await screen.findByText(/Pretend Dunmore gone$/, { selector: "summary" }));
  await userEvent.click(screen.getByRole("button", { name: W.edit }));
  const e = await box(W.editHeading);
  await userEvent.click(within(e).getByRole("button", { name: W.delete }));
  const ask = within(e).getByRole("group", { name: W.deleteAsk });
  await userEvent.click(within(ask).getByRole("button", { name: W.deleteNo }));
  expect(await shownTriggers(jk)).toHaveLength(1);
  await userEvent.click(within(e).getByRole("button", { name: W.delete }));
  await userEvent.click(within(within(e).getByRole("group", { name: W.deleteAsk })).getByRole("button", { name: W.deleteYes }));
  await waitFor(async () => expect(await listTriggers(jk)).toEqual([]));
  expect(await screen.findByText(W.empty)).toBeInTheDocument();
  c.advance(60_000);
  await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
  expect(liveNote(fake, MON)).toBeUndefined();
});

it("the weekly review shows how many were logged that week, read-only", async () => {
  clock(`${TUE}T10:00:00`);
  const jk = await key();
  for (const t of ["Pretend one", "Pretend two"]) {
    await saveTrigger(jk, MAC, { tid: newTriggerId(MON), seen: [], settled: [] }, { ...newTrigger(new Date(`${MON}T20:00:00`).getTime()), trigger: t });
  }
  // Friday to Sunday opens this week (Mon 30 Nov), so give it Friday.
  render(
    <MemoryRouter>
      <WeeklyReviewTab jk={jk} today="2026-12-04" deviceId={MAC} />
    </MemoryRouter>,
  );
  expect(await screen.findByText(W.weekCount(2), { exact: false })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: W.weekLink })).toHaveAttribute("href", "/journal/triggers");
});

it("Home: one calm link to log a trigger, and none of her words", async () => {
  clock(`${TUE}T10:00:00`);
  const jk = await key();
  await saveTrigger(jk, MAC, { tid: newTriggerId(TUE), seen: [], settled: [] }, { ...newTrigger(Date.now()), trigger: "Pretend Dunmore private" });
  render(
    <MemoryRouter>
      <JournalRows today={TUE} />
      <LogTriggerLink />
    </MemoryRouter>,
  );
  expect(screen.getByRole("link", { name: W.log })).toHaveAttribute("href", "/journal/triggers?log=1");
  await screen.findAllByRole("listitem");
  expect(document.body.textContent).not.toContain("Dunmore");
});
