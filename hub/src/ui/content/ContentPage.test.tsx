import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../../data/db";
import { defaultPostTime, type ContentCard } from "../../domain/content";
import { currentUrl, renderApp } from "../../test/renderApp";

// Content planning (Esme, 1 Dec 2026). All data is made up. Tuesday 1 December 2026, the clock at
// midday (renderApp).
const TODAY = "2026-12-01";
const card = (id: string, p: Partial<ContentCard> = {}): ContentCard => ({
  id, kind: "card", status: "on", title: `Pretend ${id}`, stage: "idea", createdAt: "2026-11-20", ...p,
});

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.meetings.clear(), db.content.clear(), db.syncMeta.clear(), db.pending.clear()]);
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

const user = () => userEvent.setup({ advanceTimers: () => undefined });
const column = (name: RegExp) => screen.findByRole("region", { name });

describe("the Content area's tabs", () => {
  it("four spaces (Today · Make · Study · Guide) with their sub-tabs; a fresh device opens on Today; the tab goes in the URL and is remembered", async () => {
    renderApp("/area/content", TODAY);
    const spaces = await screen.findByRole("tablist", { name: "Content spaces" });
    expect(within(spaces).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Today", "Make", "Study", "Guide"]);
    expect(within(spaces).getByRole("tab", { name: "Today" })).toHaveAttribute("aria-selected", "true");
    // Today has no sub-row; its panel is named by the space.
    expect(screen.queryByRole("tablist", { name: "Today tabs" })).toBeNull();
    expect(screen.getByRole("tabpanel", { name: "Today" })).toBeInTheDocument();
    await user().click(within(spaces).getByRole("tab", { name: "Make" }));
    const make = await screen.findByRole("tablist", { name: "Make tabs" });
    expect(within(make).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Planner", "Posting schedule", "Projects"]);
    await user().click(within(make).getByRole("tab", { name: "Posting schedule" }));
    expect(currentUrl).toContain("tab=schedule");
    expect(await screen.findByRole("heading", { name: "Coming up" })).toBeInTheDocument();
    expect(localStorage.getItem("esmeworld.contentTab")).toBe("schedule");
    await user().click(within(spaces).getByRole("tab", { name: "Study" }));
    const study = await screen.findByRole("tablist", { name: "Study tabs" });
    expect(within(study).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Reel library", "Creators", "Visual inspo"]);
    // Back to Make: its own last sub-tab.
    await user().click(within(spaces).getByRole("tab", { name: "Make" }));
    expect(await screen.findByRole("tab", { name: "Posting schedule" })).toHaveAttribute("aria-selected", "true");
  });

  it("arrow keys move along a row", async () => {
    renderApp("/area/content?tab=board", TODAY);
    const make = await screen.findByRole("tablist", { name: "Make tabs" });
    within(make).getByRole("tab", { name: "Planner" }).focus();
    await user().keyboard("{ArrowRight}");
    expect(await screen.findByRole("tab", { name: "Posting schedule" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Posting schedule" })).toHaveFocus();
  });

  it("the first tab shows the Board and her content to-dos together (Esme, 1 Dec); the old ?tab=todos opens it", async () => {
    await db.items.add({ id: "t1", kind: "task", title: "Pretend to-do", links: [], areaId: "content", priority: 2, status: "open", createdAt: TODAY, touchedAt: TODAY });
    await db.content.put(card("lamp"));
    renderApp("/area/content?tab=todos", TODAY);
    expect(await screen.findByRole("checkbox", { name: /Pretend to-do/ })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /^Idea, 1 card/ })).toHaveTextContent("Pretend lamp");
    expect(screen.getByRole("heading", { name: "Content to-dos", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Planner" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Make" })).toHaveAttribute("aria-selected", "true");
    // One page title.
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Content"]);
  });

  it("other areas have no tabs", async () => {
    renderApp("/area/art", TODAY);
    await screen.findByRole("heading", { name: "Art", level: 1 });
    expect(screen.queryByRole("tablist", { name: "Content" })).toBeNull();
  });
});

describe("the Board", () => {
  it("six columns with their cards; Add idea makes an Idea", async () => {
    await db.content.bulkPut([card("lamp", { stage: "filmed", postDate: "2026-12-04", postTime: "18:00" }), card("binned", { status: "deleted", deletedAt: TODAY })]);
    renderApp("/area/content?tab=board", TODAY);
    const filmed = await column(/^Filmed, 1 card/);
    expect(within(filmed).getByText("Pretend lamp")).toBeInTheDocument();
    expect(filmed).toHaveTextContent("Post Fri 4 Dec · 6:00pm");
    for (const s of ["Idea", "Scripted", "Edited", "Scheduled", "Posted"]) expect(await column(new RegExp(`^${s}, 0 cards`))).toBeInTheDocument();
    expect(screen.queryByText("Pretend binned")).toBeNull();

    await user().type(screen.getByRole("textbox", { name: "New card title" }), "Pretend new idea");
    await user().click(screen.getByRole("button", { name: "Add idea" }));
    expect(await within(await column(/^Idea, 1 card/)).findByText("Pretend new idea")).toBeInTheDocument();
  });

  it("Move to… moves a card to another column (the phone's way)", async () => {
    await db.content.put(card("lamp"));
    renderApp("/area/content?tab=board", TODAY);
    await user().click(await screen.findByRole("button", { name: "Move to: Pretend lamp" }));
    const menu = screen.getByRole("group", { name: "Move Pretend lamp to" });
    expect(within(menu).getAllByRole("button").map((b) => b.textContent)).toEqual(["Scripted", "Filmed", "Edited", "Scheduled", "Posted"]);
    await user().click(within(menu).getByRole("button", { name: "Posted" }));
    const posted = await column(/^Posted, 1 card/);
    expect(within(posted).getByText("Pretend lamp")).toBeInTheDocument();
    expect(posted).toHaveTextContent("Posted Tue 1 Dec");
    expect((await db.content.get("lamp")) as ContentCard).toMatchObject({ stage: "posted", postedOn: TODAY });
  });

  it("dragging a card onto a column moves it", async () => {
    await db.content.put(card("lamp"));
    renderApp("/area/content?tab=board", TODAY);
    const strip = (await screen.findByText("Pretend lamp")).closest("li")!;
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (t: string, v: string) => data.set(t, v), getData: (t: string) => data.get(t) ?? "",
      get types() { return [...data.keys()]; }, effectAllowed: "", dropEffect: "",
    };
    fireEvent.dragStart(strip, { dataTransfer });
    const edited = await column(/^Edited, 0 cards/);
    fireEvent.dragOver(edited, { dataTransfer });
    fireEvent.drop(edited, { dataTransfer });
    await waitFor(async () => expect(((await db.content.get("lamp")) as ContentCard).stage).toBe("edited"));
  });

  it("the calendar icon sets the post day: one of the next posting days", async () => {
    await db.content.put(card("lamp"));
    renderApp("/area/content?tab=board", TODAY);
    await user().click(await screen.findByRole("button", { name: "Post on: Pretend lamp" }));
    const menu = screen.getByRole("group", { name: "When to post Pretend lamp" });
    // Today is a Tuesday: today, Thursday, next Tuesday (her posting days, Tue + Thu).
    expect(within(menu).getByRole("button", { name: "Tue 1 Dec" })).toBeInTheDocument();
    expect(within(menu).queryByRole("button", { name: "Fri 4 Dec" })).toBeNull();
    await user().click(within(menu).getByRole("button", { name: "Thu 3 Dec" }));
    await waitFor(async () => expect(((await db.content.get("lamp")) as ContentCard).postDate).toBe("2026-12-03"));
    // A card with no time yet gets the default one: 12:30 in New York, in this device's time.
    expect(((await db.content.get("lamp")) as ContentCard).postTime).toBe(defaultPostTime("2026-12-03"));
  });

  it("a card opens in the side panel: a post day switches Remind me on by itself; off sticks; add a to-do; delete it", async () => {
    await db.content.put(card("lamp", { stage: "edited" }));
    renderApp("/area/content?tab=board", TODAY);
    await user().click(await screen.findByRole("button", { name: "Pretend lamp" }));
    let panel = await screen.findByRole("complementary", { name: "Pretend lamp" });
    expect(within(panel).getByText("Pick a post day to get a reminder.")).toBeInTheDocument();
    fireEvent.change(within(panel).getByLabelText("Post on"), { target: { value: "2026-12-04" } });
    fireEvent.change(within(panel).getByLabelText("Time (optional)"), { target: { value: "18:00" } });
    await user().click(within(panel).getByRole("button", { name: "Done" }));
    await waitFor(async () => expect(await db.items.get("post:lamp")).toBeTruthy());
    expect(await db.items.get("post:lamp")).toMatchObject({ title: "Post: Pretend lamp", pinnedDate: "2026-12-04", time: "18:00", areaId: "content", contentId: "lamp", status: "open" });
    // Save closes the panel (Back): let that finish before opening it again.
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Pretend lamp" })).toBeNull());

    await user().click(await screen.findByRole("button", { name: "Pretend lamp" }));
    panel = await screen.findByRole("complementary", { name: "Pretend lamp" });
    const remind = within(panel).getByRole("checkbox", { name: /Remind me to post/ });
    expect(remind).toBeChecked();
    await user().click(remind);
    await waitFor(async () => expect((await db.items.get("post:lamp"))!.status).toBe("deleted"));
    expect(((await db.content.get("lamp")) as ContentCard).noReminder).toBe(true);

    await user().type(within(panel).getByRole("textbox", { name: "New to-do for this card" }), "Film the pretend lamp");
    await user().click(within(panel).getByRole("button", { name: "Add" }));
    expect(await within(panel).findByRole("checkbox", { name: "Film the pretend lamp" })).toBeInTheDocument();

    await user().click(within(panel).getByRole("button", { name: "Delete: Pretend lamp" }));
    await waitFor(async () => expect(((await db.content.get("lamp")) as ContentCard).status).toBe("deleted"));
  }, 20_000); // many steps: room for a busy machine
});

describe("the card panel's Save (review I3)", () => {
  it("writes only what she changed in the panel: a move to Posted made beside it stays, and its reminder stays done", async () => {
    await db.content.put(card("lamp", { stage: "edited", postDate: "2026-12-04" }));
    renderApp("/area/content?tab=board", TODAY);
    await user().click(await screen.findByRole("button", { name: "Pretend lamp" }));
    const panel = await screen.findByRole("complementary", { name: "Pretend lamp" });
    // Beside the open panel she moves the card to Posted (the Board's Move to…).
    await user().click(screen.getByRole("button", { name: "Move to: Pretend lamp" }));
    await user().click(within(screen.getByRole("group", { name: "Move Pretend lamp to" })).getByRole("button", { name: "Posted" }));
    await waitFor(async () => expect(((await db.content.get("lamp")) as ContentCard).stage).toBe("posted"));
    // The panel follows what she hasn't touched.
    await waitFor(() => expect((within(panel).getByLabelText("Stage") as HTMLSelectElement).value).toBe("posted"));
    await user().type(within(panel).getByLabelText("Notes"), "Pretend note");
    await user().click(within(panel).getByRole("button", { name: "Done" }));
    await waitFor(async () => expect(((await db.content.get("lamp")) as ContentCard).notes).toBe("Pretend note"));
    const after = (await db.content.get("lamp")) as ContentCard;
    expect(after).toMatchObject({ stage: "posted", postedOn: TODAY, postDate: "2026-12-04" });
    expect((await db.items.get("post:lamp"))?.status).not.toBe("open");
  }, 20_000);

  it("a field she changed is saved even when another changed beside it", async () => {
    await db.content.put(card("zine", { stage: "idea" }));
    renderApp("/area/content?tab=board", TODAY);
    await user().click(await screen.findByRole("button", { name: "Pretend zine" }));
    const panel = await screen.findByRole("complementary", { name: "Pretend zine" });
    await user().selectOptions(within(panel).getByLabelText("Stage"), "scripted");
    // Another device (sync) gives it a day meanwhile.
    await db.content.put({ ...((await db.content.get("zine")) as ContentCard), postDate: "2026-12-11" });
    await waitFor(() => expect((within(panel).getByLabelText("Post on") as HTMLInputElement).value).toBe("2026-12-11"));
    await user().click(within(panel).getByRole("button", { name: "Done" }));
    await waitFor(async () => expect(((await db.content.get("zine")) as ContentCard).stage).toBe("scripted"));
    expect(((await db.content.get("zine")) as ContentCard).postDate).toBe("2026-12-11");
  }, 20_000);
});

describe("the Posting schedule", () => {
  it("the same cards by day: posting days marked, an open one offers Plan a card; late ones; the Posted log; the month review", async () => {
    await db.content.bulkPut([
      card("thu", { stage: "filmed", postDate: "2026-12-03" }),
      card("late", { stage: "edited", postDate: "2026-11-27" }),
      card("went", { stage: "posted", postDate: "2026-11-24", postedOn: "2026-11-24", postedUrl: "https://example.com/p/went" }),
      card("idea"),
    ]);
    renderApp("/area/content?tab=schedule", TODAY);
    const week = await screen.findByRole("region", { name: "This week" });
    const thu = within(week).getByText("Thu 3 Dec").closest("li")!;
    expect(thu).toHaveClass("is-slot");
    expect(within(thu).getByText("Pretend thu")).toBeInTheDocument();
    expect(thu).toHaveTextContent("Filmed");
    const tue = within(week).getByText("Tue 1 Dec").closest("li")!;
    expect(tue).toHaveTextContent("Open slot");

    // Plan a card puts the idea on today.
    await user().click(within(tue).getByRole("button", { name: "Plan a card for Tue 1 Dec" }));
    await user().click(within(screen.getByRole("group", { name: "Plan a card for Tue 1 Dec" })).getByRole("button", { name: "Pretend idea · Idea" }));
    await waitFor(async () => expect(((await db.content.get("idea")) as ContentCard).postDate).toBe(TODAY));
    expect(((await db.content.get("idea")) as ContentCard).postTime).toBe(defaultPostTime(TODAY));

    const late = screen.getByRole("list", { name: "Not posted yet" });
    expect(late).toHaveTextContent("Pretend late");
    expect(late).toHaveTextContent("4 days late");

    const review = screen.getByRole("region", { name: "December review" });
    expect(review).toHaveTextContent("0 posted · 0 of 10 posting days used");
    expect(review).toHaveTextContent("In the pipe: Idea 1 · Scripted 0 · Filmed 1 · Edited 1 · Scheduled 0");
    await user().click(within(review).getByRole("button", { name: "Previous month" }));
    const nov = screen.getByRole("region", { name: "November review" });
    expect(nov).toHaveTextContent("1 posted");
    expect(nov).toHaveTextContent("Tue 24 Nov · Pretend went");

    const log = screen.getByText("Posted (1)").closest("details")!;
    expect(within(log).getByRole("link", { name: "Open the post" })).toHaveAttribute("href", "https://example.com/p/went");
   }, 20_000); // many steps: room for a busy machine
});

describe("Reel Lab", () => {
  const exportFile = {
    format: "esmeworld-reellab", version: 1, exportedAt: "2026-12-01T10:00:00Z", boardUrl: "https://example.com/pretend-board",
    briefs: [{ id: "I-901", title: "Pretend lamp build", status: "scripted", pillar: "Make", effort: "M", targetPost: "2026-12-08", concept: "A pretend lamp." }],
    picks: [{ code: "PRETEND01", url: "https://example.com/reel/PRETEND01", account: "@pretend_maker", premise: "Someone builds a lamp.", fit: 4 }],
  };

  it("imports the reel-lab export, shows briefs and (with no library in it) its starred reels in the Library, and Make it a card puts one on the Board (once)", async () => {
    renderApp("/area/content?tab=reellab", TODAY);
    expect(await screen.findByText("Nothing imported yet.")).toBeInTheDocument();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([JSON.stringify(exportFile)], "esmeworld-export.json", { type: "application/json" });
    await user().upload(input, file);
    expect(await screen.findByText("Imported 1 brief and 1 starred reel.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the Reel Lab board" })).toHaveAttribute("href", "https://example.com/pretend-board");
    const briefs = screen.getByRole("list", { name: "Briefs" });
    expect(briefs).toHaveTextContent("scripted · Make · Effort M · Target 8 Dec");
    // An export with no library: its starred reels stand in, text only (not on the Mac).
    const library = await screen.findByRole("list", { name: "Reel library" });
    expect(library).toHaveTextContent("Someone builds a lamp.");
    expect(library).toHaveTextContent("@pretend_maker");
    expect(await screen.findByText("Open on your Mac for pictures.")).toBeInTheDocument();

    await user().click(within(briefs).getByRole("button", { name: "Make it a card: Pretend lamp build" }));
    expect(await within(briefs).findByRole("button", { name: "On the Board: Pretend lamp build" })).toBeInTheDocument();
    const cards = (await db.content.toArray()).filter((r) => r.kind === "card") as ContentCard[];
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ title: "Pretend lamp build", stage: "scripted", postDate: "2026-12-08", from: { kind: "brief", ref: "I-901" } });
    // It opened in the side panel, saying where it came from.
    const panel = await screen.findByRole("complementary", { name: "Pretend lamp build" });
    expect(panel).toHaveTextContent("From Reel Lab brief I-901");
   }, 20_000); // many steps: room for a busy machine

  it("an export with Planner posts makes them Board cards, once (Esme, 1 Dec: keep both planners)", async () => {
    renderApp("/area/content?tab=reellab", TODAY);
    await screen.findByText("Nothing imported yet.");
    const withPosts = { ...exportFile, posts: [{ id: "p000pretend1", title: "Pretend tarot box", status: "Filmed", date: "2026-12-04" }] };
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user().upload(input, new File([JSON.stringify(withPosts)], "esmeworld-export.json", { type: "application/json" }));
    expect(await screen.findByText(/1 Planner post: 1 new card on the Board\./)).toBeInTheDocument();
    expect((await db.content.get("rlp-p000pretend1")) as ContentCard).toMatchObject({ stage: "filmed", from: { kind: "planner", ref: "p000pretend1" } });
    await user().upload(input, new File([JSON.stringify({ ...withPosts, exportedAt: "2026-12-01T11:00:00Z" })], "esmeworld-export.json", { type: "application/json" }));
    expect(await screen.findByText(/1 Planner post: 0 new cards on the Board\./)).toBeInTheDocument();
    await user().click(screen.getByRole("tab", { name: "Make" }));
    await user().click(await screen.findByRole("tab", { name: "Planner" }));
    expect(await screen.findByRole("region", { name: /^Filmed, 1 card/ })).toHaveTextContent("From Reel Lab planner");
  }, 20_000);

  it("an older export than the one already here changes nothing (review M3)", async () => {
    renderApp("/area/content?tab=reellab", TODAY);
    await screen.findByText("Nothing imported yet.");
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user().upload(input, new File([JSON.stringify(exportFile)], "a.json", { type: "application/json" }));
    await screen.findByText("Imported 1 brief and 1 starred reel.");
    const older = { ...exportFile, exportedAt: "2026-11-30T10:00:00Z", briefs: [] };
    await user().upload(input, new File([JSON.stringify(older)], "b.json", { type: "application/json" }));
    expect(await screen.findByText("That export is older than the one already here. Nothing changed.")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Briefs" })).toHaveTextContent("Pretend lamp build");
  });

  it("a file that isn't an export changes nothing", async () => {
    renderApp("/area/content?tab=reellab", TODAY);
    await screen.findByText("Nothing imported yet.");
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user().upload(input, new File(["{\"app\":\"life-hub\"}"], "backup.json", { type: "application/json" }));
    expect(await screen.findByText("That file isn't a Reel Lab export. Nothing changed.")).toBeInTheDocument();
    expect(await db.content.count()).toBe(0);
  });
});

describe("cards elsewhere", () => {
  it("in the Bin, with Restore", async () => {
    await db.content.put(card("gone", { status: "deleted", deletedAt: TODAY }));
    renderApp("/bin", TODAY);
    const row = (await screen.findByText("Pretend gone")).closest("li")!;
    expect(row).toHaveTextContent("Content");
    await user().click(within(row).getByRole("button", { name: "Restore: Pretend gone" }));
    await waitFor(async () => expect(((await db.content.get("gone")) as ContentCard).status).toBe("on"));
  });
});
