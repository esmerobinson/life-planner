import { render, screen } from "@testing-library/react";
import { act } from "react";
import { db } from "../data/db";
import type { Item } from "../domain/types";
import { StripTitle } from "./TaskRow";
import { TogetherBox } from "./together/TogetherBox";
import { TOGETHER_WORDS as W } from "./together/wording";
import { makeRunner } from "../together/runner";
import { FROM_OLIVER, SYNC_OLIVER_TODOS, TOGETHER_TODOS_META } from "../together/todos";
import { TOGETHER_META } from "../together/store";
import { TOGETHER_TICKS_META } from "../data/togetherTicks";

// "From Oliver" on his to-dos and the Together box's lines about them (PLACEHOLDER look and
// wording: magenta, system font; Esme rewords). Made-up values only.

const item = (o: Partial<Item> = {}): Item => ({
  id: "i1", kind: "task", title: "Pretend to-do", links: [], areaId: "inbox", priority: 2, status: "open",
  createdAt: "2026-12-01", touchedAt: "2026-12-01", ...o,
});

beforeEach(async () => {
  SYNC_OLIVER_TODOS.on = true;
  await db.syncMeta.clear();
});

it("a to-do from Oliver says so on its strip, in the placeholder look; others don't", () => {
  const { unmount } = render(<StripTitle item={item({ together: { id: "t1" } })} />);
  const mark = screen.getByText(FROM_OLIVER);
  expect(mark).toHaveClass("from-together");
  expect(FROM_OLIVER).toBe("From Oliver");
  unmount();
  render(<StripTitle item={item()} />);
  expect(screen.queryByText(FROM_OLIVER)).toBeNull();
});

it("the Together box says what comes in and goes back, and counts ticks that couldn't go and to-dos that need a note", async () => {
  await db.syncMeta.put({
    key: TOGETHER_META,
    value: { url: "https://together.example.test", anonKey: "k", userId: "u1", coupleId: "c1", accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000 },
  });
  const remote = { title: "T", description: null, due: null, doneAt: null, deleted: false, needsNote: false, createdAt: "x", updatedAt: "x" };
  await db.syncMeta.put({
    key: TOGETHER_TODOS_META,
    value: {
      userId: "u1",
      rows: {
        a: { remote, item: "i" },
        b: { remote, item: "j" },
        c: { remote: { ...remote, needsNote: true }, item: "k", needsNote: true },
      },
      unreadable: "42501",
    },
  });
  await db.syncMeta.put({
    key: TOGETHER_TICKS_META,
    value: { a: { to: true, at: 1, refused: "42501" }, b: { to: false, at: 2, refused: "no-row" }, c: { to: true, at: 3 } },
  });
  const runner = makeRunner(async () => new Response("[]"));
  await act(async () => {
    render(<TogetherBox runner={runner} fetchFn={async () => new Response("[]")} />);
  });
  expect(await screen.findByText(W.todosHow)).toHaveClass("together-warning");
  expect(screen.getByText(W.todosRefused(2))).toBeInTheDocument();
  expect(screen.getByText(W.todosNeedNote(1))).toBeInTheDocument();
  expect(screen.getByText(W.todosUnreadable)).toBeInTheDocument();
});
