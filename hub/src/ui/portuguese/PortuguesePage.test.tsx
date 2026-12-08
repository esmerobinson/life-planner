import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../data/db";
import { addDays, todayISO } from "../../domain/dates";
import { sessions } from "../../domain/habits";
import type { Item } from "../../domain/types";
import { BOOK } from "../../portuguese/content";
import { cardId, type PtCardRow } from "../../portuguese/rows";
import { PortuguesePage } from "./PortuguesePage";

const TODAY = todayISO();
const habit = (id: string, title: string, extra: Partial<Item> = {}): Item => ({
  id, kind: "task", title, links: [], areaId: "mind", priority: 2, status: "open",
  createdAt: "2026-11-01", touchedAt: "2026-11-01", recur: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], perWeek: 5, ...extra,
});
const card = (kind: PtCardRow["kind"], ref: string, extra: Partial<PtCardRow> = {}): PtCardRow => ({
  id: cardId(kind, ref), kind, ref, chapter: 2, para: 0, savedAt: 1, ...extra,
});
const done = (n: number, date = "2026-11-10") => ({ id: `pt:done:${n}`, n, date });

function setPhone(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches, media: query, addEventListener: () => {}, removeEventListener: () => {},
  }));
}

const renderAt = (path = "/portuguese") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <PortuguesePage />
    </MemoryRouter>,
  );

beforeEach(async () => {
  localStorage.clear();
  await Promise.all([db.prefs.clear(), db.items.clear(), db.pending.clear(), db.syncMeta.clear()]);
});
afterEach(() => vi.unstubAllGlobals());

describe("<PortuguesePage> folder", () => {
  it("lists Read · ch N and the saved counts, not counting removed cards", async () => {
    await db.prefs.bulkPut([
      done(1),
      card("vocab", "agora#now"),
      card("vocab", "antes#before", { removed: true }),
      card("phrase", "passar-a#move-on"),
      card("grammar", "pronoun-which"),
      card("grammar", "pronoun-place"),
    ]);
    renderAt();
    const folder = await screen.findByRole("navigation", { name: "Portuguese folder" });
    expect(await within(folder).findByRole("link", { name: "Read · ch 2" })).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(within(folder).getByRole("link", { name: /^Vocab/ })).toHaveTextContent("Vocab1"));
    expect(within(folder).getByRole("link", { name: /^Turns of phrase/ })).toHaveTextContent("Turns of phrase1");
    expect(within(folder).getByRole("link", { name: /^Grammar/ })).toHaveTextContent("Grammar2");
    expect(within(folder).getByRole("link", { name: /^Conjugations/ })).toHaveTextContent("Conjugations0");
  });

  it("« collapses to R / V / G / C, and the choice is remembered on this device", async () => {
    await db.prefs.put(done(1));
    const r = renderAt();
    fireEvent.click(await screen.findByRole("button", { name: "Collapse the Portuguese folder" }));
    const small = screen.getByRole("navigation", { name: "Portuguese folder (collapsed)" });
    expect(within(small).getAllByRole("link").map((a) => a.textContent)).toEqual(["R", "V", "G", "C"]);
    expect(localStorage.getItem("esmeworld.pt.folder")).toBe("collapsed");
    r.unmount();
    renderAt();
    expect(await screen.findByRole("navigation", { name: "Portuguese folder (collapsed)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Expand the Portuguese folder" }));
    expect(screen.getByRole("navigation", { name: "Portuguese folder" })).toBeTruthy();
    expect(localStorage.getItem("esmeworld.pt.folder")).toBe("open");
  });
});

describe("<PortuguesePage> saved tabs", () => {
  it("?tab=vocab lists saved words with their sentence, a Practice note, and unsaves", async () => {
    await db.prefs.bulkPut([done(1), card("vocab", "agora#now", { quote: "Agora" }), card("phrase", "passar-a#move-on")]);
    renderAt("/portuguese?tab=vocab");
    const list = await screen.findByRole("region", { name: "Vocab" });
    expect(await within(list).findByText(/Agora que expliquei o título/)).toBeTruthy();
    expect(within(list).getByText("Practice comes next.")).toBeTruthy();
    expect(within(list).queryByText(/passar/)).toBeNull();
    expect(screen.queryByRole("article")).toBeNull();
    fireEvent.click(within(list).getByRole("button", { name: "Saved ✓" }));
    await waitFor(async () => expect(await db.prefs.get(cardId("vocab", "agora#now"))).toMatchObject({ removed: true }));
    // still on the list, so a slip can be undone
    fireEvent.click(await within(list).findByRole("button", { name: "Save to Vocab" }));
    await waitFor(async () => expect((await db.prefs.get(cardId("vocab", "agora#now")) as PtCardRow).removed).toBeUndefined());
  });

  it("?tab=phrases lists turns of phrase", async () => {
    await db.prefs.bulkPut([done(1), card("phrase", "Antes disso, porém", { quote: "Antes disso, porém" })]);
    renderAt("/portuguese?tab=phrases");
    const list = await screen.findByRole("region", { name: "Turns of phrase" });
    expect(await within(list).findAllByText(/Antes disso, porém/)).not.toHaveLength(0);
  });
});

describe("<PortuguesePage> top strip", () => {
  it("with a linked habit: this month's count and the streak from its ticks", async () => {
    const h = habit("h-1", "Portuguese", { doneDates: [addDays(TODAY, -1), TODAY] });
    await db.items.put(h);
    await db.prefs.bulkPut([done(1), { id: "pt:link", habitId: "h-1" }]);
    renderAt();
    const s = sessions(h, TODAY);
    expect(await screen.findByText(`Portuguese · ${s.done} of ${s.planned} this month`)).toBeTruthy();
    expect(screen.getByText("2 days in a row")).toBeTruthy();
  });

  it("suggests the one habit called Portuguese on first open", async () => {
    await db.items.put(habit("h-1", "Portuguese"));
    await db.prefs.put(done(1));
    renderAt();
    expect(await screen.findByText(/^Portuguese · \d+ of \d+ this month$/)).toBeTruthy();
    expect(await db.prefs.get("pt:link")).toMatchObject({ habitId: "h-1", suggested: true });
  });

  it("with no link: Link your Portuguese habit, and picking one links it", async () => {
    await db.items.bulkPut([habit("h-1", "Lingo practice"), habit("h-2", "Stretch")]);
    await db.prefs.put(done(1));
    renderAt();
    const picker = await screen.findByRole("combobox", { name: "Link your Portuguese habit" });
    await waitFor(() => expect(within(picker).getByRole("option", { name: "Lingo practice" })).toBeTruthy());
    fireEvent.change(picker, { target: { value: "h-1" } });
    await waitFor(async () => expect(await db.prefs.get("pt:link")).toMatchObject({ habitId: "h-1" }));
    expect(await screen.findByText(/^Portuguese · \d+ of \d+ this month$/)).toBeTruthy();
  });

  it("a linked habit that is gone shows the link picker again", async () => {
    await db.items.put(habit("h-1", "Portuguese", { status: "archived" }));
    await db.prefs.bulkPut([done(1), { id: "pt:link", habitId: "h-1" }]);
    renderAt();
    expect(await screen.findByRole("combobox", { name: "Link your Portuguese habit" })).toBeTruthy();
  });
});

describe("<PortuguesePage> reading", () => {
  it("shows the steps row and the reader for today's chapter", async () => {
    await db.prefs.put(done(1));
    renderAt();
    expect(await screen.findByRole("article")).toBeTruthy();
    expect(screen.getByText("① Read today's chapter")).toBeTruthy();
    expect(screen.getByText("② No cards due yet")).toBeTruthy();
    expect(screen.getByText("Chapter 2 of 148")).toBeTruthy();
    // common words are tappable but not underlined
    await waitFor(() => expect(screen.getAllByRole("button", { name: "o" })[0]).toHaveClass("pt-common"));
  });

  it("a tapped word opens its details; a word's details replace the grammar list", async () => {
    await db.prefs.put(done(1));
    renderAt();
    expect(await screen.findByText("Grammar in this chapter")).toBeTruthy();
    fireEvent.click((await screen.findAllByRole("button", { name: "porém" }))[0]);
    expect(await screen.findByRole("complementary", { name: "Details" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Grammar in this chapter")).toBeNull());
  });

  it("Finished chapter records it; Go on opens the next one", async () => {
    await db.prefs.put(done(1));
    renderAt();
    fireEvent.click(await screen.findByRole("button", { name: "Finished chapter" }));
    await waitFor(async () => expect(await db.prefs.get("pt:done:2")).toMatchObject({ n: 2, date: TODAY }));
    fireEvent.click(await screen.findByRole("button", { name: "Go on to chapter 3 →" }));
    expect(await screen.findByText("Chapter 3 of 148")).toBeTruthy();
    expect(await screen.findByRole("article")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Read · ch 3" })).toBeTruthy();
  });

  it("Review Focus 3: a next chapter not annotated yet says it is on its way, with no reader", async () => {
    const last = Math.max(...BOOK.annotated);
    await db.prefs.bulkPut(BOOK.annotated.map((n) => done(n)));
    renderAt();
    expect(await screen.findByText(`Chapter ${last + 1} is on its way. It'll be ready soon.`)).toBeTruthy();
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.getByText(`Chapter ${last + 1} of 148`)).toBeTruthy();
  });
});

describe("<PortuguesePage> phone", () => {
  it("the folder is a row of tabs and the details open in a sheet", async () => {
    setPhone(true);
    await db.prefs.put(done(1));
    renderAt();
    const tabs = await screen.findByRole("navigation", { name: "Portuguese folder" });
    expect(tabs).toHaveClass("pt-tabs");
    expect(screen.queryByRole("button", { name: "Collapse the Portuguese folder" })).toBeNull();
    await within(tabs).findByRole("link", { name: "Read · ch 2" });
    expect(within(tabs).getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Read · ch 2", "Vocab0", "Turns of phrase0", "Grammar0", "Conjugations0",
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click((await screen.findAllByRole("button", { name: "porém" }))[0]);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("complementary", { name: "Details" })).toBeTruthy();
    act(() => fireEvent.click(within(sheet).getByRole("button", { name: "Done" })));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("<PortuguesePage> laptop width (details beside the reader, or in the sheet)", () => {
  type Obs = { cb: (e: { contentRect: { width: number } }[]) => void; el: Element | null };
  let observers: Obs[];
  function mockResizeObserver() {
    observers = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        o: Obs = { cb: () => {}, el: null };
        constructor(cb: Obs["cb"]) {
          this.o.cb = cb;
          observers.push(this.o);
        }
        observe(el: Element) {
          this.o.el = el;
        }
        disconnect() {}
        unobserve() {}
      },
    );
  }
  const report = (width: number) =>
    act(() => {
      for (const o of observers) if (o.el?.classList.contains("pt-body")) o.cb([{ contentRect: { width } }]);
    });

  it("too narrow for reader + panel: picking a word opens the sheet, and Grammar in this chapter is reachable", async () => {
    mockResizeObserver();
    await db.prefs.put(done(1));
    renderAt();
    await screen.findAllByRole("button", { name: "porém" });
    report(700);
    expect(await screen.findByRole("button", { name: "Grammar in this chapter" })).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Details" })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "porém" })[0]);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("complementary", { name: "Details" })).toBeTruthy();
    act(() => fireEvent.click(within(sheet).getByRole("button", { name: "Done" })));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Grammar in this chapter" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("wide enough: the panel renders inline, no sheet, no Grammar button", async () => {
    mockResizeObserver();
    await db.prefs.put(done(1));
    renderAt();
    await screen.findAllByRole("button", { name: "porém" });
    report(900);
    expect(await screen.findByRole("complementary", { name: "Details" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "porém" })[0]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("complementary", { name: "Details" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Grammar in this chapter" })).toBeNull();
  });

  it("a word picked while the panel is inline does not pop the sheet open when the page later narrows", async () => {
    mockResizeObserver();
    await db.prefs.put(done(1));
    renderAt();
    await screen.findAllByRole("button", { name: "porém" });
    report(900);
    fireEvent.click(screen.getAllByRole("button", { name: "porém" })[0]);
    expect(screen.queryByRole("dialog")).toBeNull();
    report(600);
    expect(await screen.findByRole("button", { name: "Grammar in this chapter" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("without ResizeObserver (jsdom) it stays side by side", async () => {
    await db.prefs.put(done(1));
    renderAt();
    await screen.findAllByRole("button", { name: "porém" });
    expect(await screen.findByRole("complementary", { name: "Details" })).toBeTruthy();
  });
});
