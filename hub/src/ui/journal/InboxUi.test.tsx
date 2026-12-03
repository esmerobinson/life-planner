import { render, screen } from "@testing-library/react";
import { act } from "react";
import { FreeformEntry, InboxProblems } from "./FreeformWork";
import { FREEFORM_WORDS as W } from "./freeformWording";
import { claudeFreeformId } from "../../inbox/drop";
import { inboxRunner } from "../../inbox/runner";
import { newFreeformId } from "../../journal/freeform";
import type { ExerciseResponse } from "../../data/repo";

// The Claude inbox in the Mental health exercise tab: "Added by Claude" (provisional) on an entry
// Claude added, never on her own; and the line about entries that couldn't be added. Made-up words.

const entry = (id: string): ExerciseResponse => ({
  date: "2026-11-30", id, day: null, theme: "Pretend title", text: "Pretend words", parts: null, at: 1, saved: true, submitted: true, others: [],
});

it("an entry Claude added says so; her own entry doesn't", () => {
  const { unmount } = render(<FreeformEntry entry={entry(claudeFreeformId("ab".repeat(16), 1_800_000_000_000))} today="2026-11-30" />);
  expect(screen.getByText(W.addedByClaude)).toHaveClass("inbox-added-by");
  expect(screen.getByText("Pretend words")).toBeInTheDocument();
  unmount();
  render(<FreeformEntry entry={entry(newFreeformId())} today="2026-11-30" />);
  expect(screen.queryByText(W.addedByClaude)).toBeNull();
});

it("entries that couldn't be added are listed with why (none: nothing shown)", async () => {
  const runner = inboxRunner as unknown as { last: unknown; listeners: Set<() => void> };
  render(<InboxProblems today="2026-11-30" />);
  expect(screen.queryByRole("status")).toBeNull();
  await act(async () => {
    runner.last = {
      kind: "ok", filed: 0, reported: 0, waitingForKey: 0, waitingForSync: 0,
      invalid: [{ id: "a".repeat(32), reason: "future_date", sentAt: new Date(2026, 10, 30, 12).getTime() }],
    };
    runner.listeners.forEach((fn) => fn());
  });
  expect(screen.getByRole("status")).toHaveTextContent(W.inboxProblems(1));
  expect(screen.getByRole("status")).toHaveTextContent("Sent Today: its day hasn't happened yet.");
  runner.last = null;
});
