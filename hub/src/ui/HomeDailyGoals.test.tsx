import { screen, within } from "@testing-library/react";
import { vi } from "vitest";
import { db } from "../data/db";
import {
  createGoal, ensureCheckinSet, finishMorningPage, importExerciseCards, saveAnswer, saveExerciseMark, setFocusOrder,
} from "../data/repo";
import type { JournalLink } from "../domain/types";
import type { JournalKey } from "../journal/crypto";
import { checkCardFile } from "../journal/exercise";
import { FAKE_CARD_FILE } from "../test/exerciseCards";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { renderApp } from "../test/renderApp";

// Goals v2 Journal links on Home (design 4.4): a focus goal fed by the Journal counts the days the
// Journal rows tick, read in memory with this device's key; while the journal is locked here, the
// links are left out ("—"), never a low number. Fictional data only.

const TODAY = "2026-11-02";
const OTHER = "e2e-pretend-other-device";
let jk: JournalKey;
beforeAll(async () => {
  jk = await keyFor("fake-goals-journal-passphrase");
});
beforeEach(async () => {
  await Promise.all([db.journal.clear(), db.files.clear(), db.pending.clear(), db.syncMeta.clear(), db.items.clear(), db.goals.clear(), db.prefs.clear()]);
});
afterEach(() => {
  vi.useRealTimers();
});

/** The goal's card in Home's Goals column. */
const card = async (title: string) =>
  within(await screen.findByRole("complementary", { name: "Goals this month" }))
    .findByRole("link", { name: title })
    .then((l) => l.closest("li")!);

/** The tick of a Journal row at the top of Today's list. */
const rowTick = async (title: string) =>
  within((await screen.findByRole("button", { name: title })).closest("li")!).getByRole("checkbox").getAttribute("aria-checked");

async function gardener(links: JournalLink["source"][]) {
  const g = await createGoal(
    { title: "Pretend gardener", areaId: "mind", kind: "practice", journalLinks: links.map((source) => ({ id: source, source, since: TODAY })) },
    TODAY,
  );
  await setFocusOrder([g.id]);
  return g;
}

describe("Journal links on Home's focus cards", () => {
  it("today's exercise card done counts today, as it ticks the Mental health exercise row", async () => {
    await confirmedDevice(db, jk);
    await importExerciseCards(jk, checkCardFile(FAKE_CARD_FILE)!, "2026-10-01");
    await gardener(["exercise"]);
    renderApp("/", TODAY);
    const c = await card("Pretend gardener");
    await saveExerciseMark(jk, TODAY, OTHER, "day-1", true);
    await vi.waitFor(() => expect(c).toHaveTextContent("1 of 29 this month"), { timeout: 5000 });
    await vi.waitFor(async () => expect(await rowTick("Mental health exercise")).toBe("true"), { timeout: 5000 });
  });

  it("a finished morning page counts; a half-typed check-in doesn't", async () => {
    await confirmedDevice(db, jk);
    await gardener(["morning", "checkin"]);
    await finishMorningPage(jk, TODAY, OTHER, "Pretend page");
    await ensureCheckinSet(jk, TODAY, ["K2"]);
    await saveAnswer(jk, TODAY, "K2", OTHER, "Two pretend words", false);
    renderApp("/", TODAY);
    const c = await card("Pretend gardener");
    await vi.waitFor(() => expect(c).toHaveTextContent("1 of 58 this month"), { timeout: 5000 });
    expect(await rowTick("Daily check-in")).toBe("false");
  });

  it("while the journal is locked here the status is '—', never a low number", async () => {
    await gardener(["exercise"]);
    await db.journal.put({ id: `page:${TODAY}:p1`, kind: "page", date: TODAY, fp: "0123456789abcdef", iv: "AAAAAAAAAAAAAAAA", ct: "AAAA" });
    renderApp("/", TODAY);
    const c = await card("Pretend gardener");
    await vi.waitFor(() => expect(c).toHaveTextContent("—"), { timeout: 5000 });
    expect(c.textContent).not.toMatch(/of \d+ this month/);
  });
});
