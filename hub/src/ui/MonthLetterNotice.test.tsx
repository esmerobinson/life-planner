import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { MONTH_WORDS as W } from "../review/monthWords";
import { loadMonthLetterMarks, markLetterOpened } from "../review/seen";
import { emptyDb } from "../together/testKit";
import { MonthLetterNotice } from "./MonthLetterNotice";

// Home's notice at the start of a month: last month's letter is here, until she opens it or puts
// it away (this device). Never later in the month.

beforeEach(emptyDb);

const show = (today: string) =>
  render(
    <MemoryRouter>
      <MonthLetterNotice today={today} />
    </MemoryRouter>,
  );

it("the first days of a month: a link to last month's letter, and Not now puts it away", async () => {
  show("2026-12-02");
  expect(await screen.findByText(W.noticeTitle("2026-11"))).toBeInTheDocument();
  expect(screen.getByRole("link", { name: W.noticeOpen })).toHaveAttribute("href", "/journal/monthly-review");
  await userEvent.click(screen.getByRole("button", { name: W.noticeLater }));
  await waitFor(() => expect(screen.queryByText(W.noticeTitle("2026-11"))).toBeNull());
  expect(await loadMonthLetterMarks()).toEqual({ opened: [], hidden: ["2026-11"] });
});

it("gone once the letter was opened on this device; January looks back on December", async () => {
  await markLetterOpened("2026-11");
  show("2026-12-03");
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByText(W.noticeTitle("2026-11"))).toBeNull();
  show("2027-01-01");
  expect(await screen.findByText(W.noticeTitle("2026-12"))).toBeInTheDocument();
});

it("never after the first week", async () => {
  show("2026-12-08");
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByText(W.noticeTitle("2026-11"))).toBeNull();
});
