import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../../data/db";
import * as repo from "../../data/repo";
import { addFreeform, importExerciseCards, listExerciseEntries, readExerciseProgress } from "../../data/repo";
import { addDays } from "../../domain/dates";
import { longDate } from "./bits";
import type { JournalKey } from "../../journal/crypto";
import { checkCardFile } from "../../journal/exercise";
import { JOURNAL_KEY_META } from "../../journal/keyStore";
import { getDeviceId } from "../../sync/engine";
import { FAKE_CARD_FILE } from "../../test/exerciseCards";
import { confirmedDevice, keyFor } from "../../test/journalKey";
import { renderApp } from "../../test/renderApp";
import { openReadBackPart } from "../../test/readBack";
import { forgetFreeformDraft } from "./FreeformWork";
import { FREEFORM_WORDS as W } from "./freeformWording";

// Freeform work on the Mental health exercise tab: "+ Freeform work" opens a form (day, title,
// words); nothing is saved until Save; a failed save says so and keeps every word; the entry
// then reads back with its day's exercises, can be changed or deleted, and ticks Home's row on
// its day. Made-up words only.

const PASS = "fake-journal-freeform-ui";
const TODAY = "2026-11-30";
const YESTERDAY = "2026-11-29";
let jk: JournalKey;
beforeAll(async () => {
  jk = await keyFor(PASS);
});
beforeEach(async () => {
  await Promise.all([db.journal.clear(), db.files.clear(), db.pending.clear(), db.syncMeta.clear(), db.items.clear(), db.goals.clear()]);
  forgetFreeformDraft();
  await confirmedDevice(db, jk);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const section = () => screen.findByRole("region", { name: "Mental health exercise" });
const form = () => screen.findByRole("form", { name: W.form });

async function openForm() {
  const s = await section();
  await userEvent.click(await within(s).findByRole("button", { name: W.add }));
  return form();
}

it("adds work for yesterday: the days offered, pasted words kept with their line breaks, saved only on Save, shown in Past exercises", async () => {
  await importExerciseCards(jk, checkCardFile(FAKE_CARD_FILE)!, "2026-11-01");
  renderApp("/journal", TODAY);
  const f = await openForm();
  const day = within(f).getByLabelText(W.day);
  expect([...(day as HTMLSelectElement).options].map((o) => o.textContent)).toEqual([
    "Today", "Yesterday", "Sat 28 Nov", "Fri 27 Nov", "Thu 26 Nov", "Wed 25 Nov", "Tue 24 Nov", "Mon 23 Nov",
  ]);
  expect(day).toHaveValue(TODAY);
  await userEvent.selectOptions(day, YESTERDAY);
  const save = within(f).getByRole("button", { name: W.save });
  expect(save).toBeDisabled();
  await userEvent.type(within(f).getByLabelText(W.title), "Pretend skills notes");
  expect(save).toBeDisabled(); // a title alone isn't enough
  await userEvent.click(within(f).getByLabelText(W.text));
  await userEvent.paste("• Pretend **wise** mind\nPretend second line");
  // Nothing until Save (today's card shown is recorded as ever, on today's row).
  expect(await db.journal.where("kind").equals("exercise-entry").count()).toBe(0);
  expect((await readExerciseProgress(jk)).marks.filter((m) => m.done || m.date !== TODAY)).toEqual([]);
  await userEvent.click(save);
  expect(await screen.findByRole("status")).toHaveTextContent("Freeform work saved for yesterday.");
  expect(screen.queryByRole("form", { name: W.form })).toBeNull();

  const device = await getDeviceId(db);
  const marks = (await readExerciseProgress(jk)).marks.filter((m) => m.id.startsWith("freeform:"));
  expect(marks).toEqual([expect.objectContaining({ date: YESTERDAY, device, done: true })]);
  const s = await section();
  await userEvent.click(within(s).getByText("Past exercises"));
  const item = await within(s).findByText(`${longDate(YESTERDAY)} · Pretend skills notes`);
  await userEvent.click(item);
  const words = item.closest("details")!.querySelector(".journal-past-answer")!;
  expect(words.textContent).toBe("• Pretend wise mind\nPretend second line");
  expect(within(words as HTMLElement).getByText("wise").tagName).toBe("B");
});

it("a save that fails says so and keeps every word; Save again works", async () => {
  renderApp("/journal", TODAY);
  const f = await openForm();
  await userEvent.type(within(f).getByLabelText(W.title), "Pretend title");
  await userEvent.type(within(f).getByLabelText(W.text), "Pretend words{Enter}Pretend line two");
  vi.spyOn(repo, "addFreeform").mockRejectedValueOnce(new Error("pretend disk trouble"));
  await userEvent.click(within(f).getByRole("button", { name: W.save }));
  expect(await within(f).findByRole("alert")).toHaveTextContent(W.saveProblem);
  expect(within(f).getByLabelText(W.title)).toHaveValue("Pretend title");
  expect(within(f).getByLabelText(W.text)).toHaveValue("Pretend words\nPretend line two");
  expect(await db.journal.where("kind").equals("exercise-entry").count()).toBe(0);
  await userEvent.click(within(f).getByRole("button", { name: W.save }));
  await waitFor(async () => expect((await listExerciseEntries(jk, addDays(TODAY, 1))).entries.map((e) => e.text)).toEqual(["Pretend words\nPretend line two"]));
});

it("the journal locked while she writes: after unlocking, the form is back with every word", async () => {
  renderApp("/journal", TODAY);
  const f = await openForm();
  await userEvent.type(within(f).getByLabelText(W.title), "Pretend title");
  await userEvent.type(within(f).getByLabelText(W.text), "Pretend words");
  const key = await db.syncMeta.get(JOURNAL_KEY_META);
  await db.syncMeta.delete(JOURNAL_KEY_META);
  await userEvent.click(within(f).getByRole("button", { name: W.save })); // refused: the tab gives way to Unlock
  await waitFor(() => expect(screen.queryByRole("region", { name: "Mental health exercise" })).toBeNull(), { timeout: 5000 });
  expect(await db.journal.where("kind").equals("exercise-entry").count()).toBe(0);
  await db.syncMeta.put(key!);
  const again = await screen.findByRole("form", { name: W.form }, { timeout: 5000 });
  expect(within(again).getByLabelText(W.title)).toHaveValue("Pretend title");
  expect(within(again).getByLabelText(W.text)).toHaveValue("Pretend words");
}, 15_000);

it("Cancel with words in the form asks first; Keep writing keeps them; leaving the tab and coming back keeps them too", async () => {
  const { unmount } = renderApp("/journal", TODAY);
  let f = await openForm();
  await userEvent.type(within(f).getByLabelText(W.title), "Pretend title");
  await userEvent.click(within(f).getByRole("button", { name: W.cancel }));
  expect(within(f).getByText(W.discardQuestion)).toBeInTheDocument();
  await userEvent.click(within(f).getByRole("button", { name: W.keepWriting }));
  expect(within(f).getByLabelText(W.title)).toHaveValue("Pretend title");
  unmount();
  renderApp("/journal", TODAY);
  f = await form();
  expect(within(f).getByLabelText(W.title)).toHaveValue("Pretend title");
  await userEvent.click(within(f).getByRole("button", { name: W.cancel }));
  await userEvent.click(within(f).getByRole("button", { name: W.discard }));
  expect(screen.queryByRole("form", { name: W.form })).toBeNull();
  expect(await db.journal.where("kind").equals("exercise-entry").count()).toBe(0);
});

it("Edit changes it (the earlier words stay under it); Delete asks first, then it is gone", async () => {
  await addFreeform(jk, YESTERDAY, "device-pretend-phone-1", "Pretend title", "Pretend first words");
  renderApp("/journal", TODAY);
  const s = await section();
  await userEvent.click(await within(s).findByText("Past exercises"));
  await userEvent.click(await within(s).findByText(`${longDate(YESTERDAY)} · Pretend title`));
  const item = () => within(s).getByText(/· Pretend (better )?title$/).closest("details")! as HTMLElement;
  await userEvent.click(within(item()).getByRole("button", { name: W.edit }));
  const f = await form();
  expect(within(f).queryByLabelText(W.day)).toBeNull(); // its day stays
  const text = within(f).getByLabelText(W.text);
  await userEvent.clear(text);
  await userEvent.type(text, "Pretend second words");
  await userEvent.clear(within(f).getByLabelText(W.title));
  await userEvent.type(within(f).getByLabelText(W.title), "Pretend better title");
  await userEvent.click(within(f).getByRole("button", { name: W.save }));
  const edited = await within(s).findByText(`${longDate(YESTERDAY)} · Pretend better title`);
  const details = edited.closest("details") as HTMLElement;
  if (!(details as HTMLDetailsElement).open) await userEvent.click(edited);
  expect(within(details).getByText("Pretend second words")).toBeInTheDocument();
  expect(within(details).getByText("Pretend first words")).toBeInTheDocument(); // the earlier version

  await userEvent.click(within(details).getByRole("button", { name: W.delete }));
  expect(within(details).getByText(W.deleteQuestion)).toBeInTheDocument();
  await userEvent.click(within(details).getByRole("button", { name: W.deleteYes }));
  await waitFor(() => expect(within(s).queryByText(/Pretend better title/)).toBeNull());
  expect((await readExerciseProgress(jk)).marks).toEqual([]);
});

it("Read back lists it with the day's exercises, and it can be changed there too", async () => {
  await addFreeform(jk, "2026-11-24", "device-pretend-phone-1", "Pretend older title", "Pretend older words");
  renderApp("/journal/read-back", TODAY);
  const part = await openReadBackPart("Mental health exercise");
  const summary = await within(part).findByText(`${longDate("2026-11-24")} · Pretend older title`);
  await userEvent.click(summary);
  const details = summary.closest("details") as HTMLElement;
  expect(within(details).getByText("Pretend older words")).toBeInTheDocument();
  expect(within(details).getByRole("button", { name: W.edit })).toBeInTheDocument();
  expect(within(details).getByRole("button", { name: W.delete })).toBeInTheDocument();
});

it("today's work ticks Home's Mental health exercise row", async () => {
  await addFreeform(jk, TODAY, "device-pretend-phone-1", "Pretend title", "Pretend words");
  renderApp("/", TODAY);
  const r = (await screen.findByRole("button", { name: "Mental health exercise" })).closest("li")!;
  await waitFor(() => expect(within(r).getByRole("checkbox")).toHaveAttribute("aria-checked", "true"));
});

// Privacy review, 1 Dec 2026: back-dated work has its own day's private tick where it is written.
it("an earlier day chosen: that day's private tick under the form, saved for that day at once; none for today", async () => {
  const { readSharePrivate } = await import("../../data/repo");
  renderApp("/journal", TODAY);
  const f = await openForm();
  expect(within(f).queryByRole("checkbox")).toBeNull();
  await userEvent.selectOptions(within(f).getByLabelText(W.day), YESTERDAY);
  const tick = await within(f).findByRole("checkbox", { name: "Keep yesterday's answers private" });
  await waitFor(() => expect(tick).toBeEnabled());
  await userEvent.click(tick);
  await waitFor(async () => expect((await readSharePrivate(jk, YESTERDAY)).exercise).toBe(true));
  expect((await readSharePrivate(jk, TODAY)).exercise).toBe(false);
  await userEvent.selectOptions(within(f).getByLabelText(W.day), "2026-11-27");
  expect(await within(f).findByRole("checkbox", { name: "Keep the answers for Fri 27 Nov private" })).not.toBeChecked();
});
