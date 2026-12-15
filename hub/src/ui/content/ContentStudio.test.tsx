import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../../data/db";
import type { ContentCard, ReelLabSnapshot } from "../../domain/content";
import { currentUrl, renderApp } from "../../test/renderApp";
import { forgetCatalogues } from "./creators/CreatorsTab";
import { listPictures, resetInspoDb } from "./inspo/localInspo";
import { forgetMacInspo } from "./style/useMacInspo";

// The content studio (Esme, 10 Dec 2026: the claude.ai Reel Lab board's sections and navigation in
// Content). Made-up data only (the repo is public). Thursday 10 December 2026, midday.
const TODAY = "2026-12-10";
const card = (id: string, p: Partial<ContentCard> = {}): ContentCard => ({
  id, kind: "card", status: "on", title: `Pretend ${id}`, stage: "idea", createdAt: "2026-12-01", ...p,
});
const lab = (p: Partial<ReelLabSnapshot> = {}): ReelLabSnapshot => ({
  id: "reellab", kind: "reellab", createdAt: TODAY, importedAt: TODAY, briefs: [], picks: [], boardUrl: "https://example.com/pretend-board",
  style: { name: "Pretend look", line: "A pretend line", palette: [{ name: "Pretend red", hex: "#aa0000" }] },
  playbook: { sections: [{ id: "s", title: "Pretend", rules: [{ rule: "Pretend tip of the day" }] }] },
  shotbank: {
    lead: "Pretend bank lead",
    stages: [
      { id: "hook", name: "Pretend hooks", shots: [{ name: "Pretend dial macro", how: "Pretend close and low", light: "Pretend window", length: "2", refs: [{ code: "PRETEND01", account: "pretend_maker" }] }] },
      { id: "end", name: "Pretend endings", shots: [{ name: "Pretend wave goodbye" }] },
    ],
  },
  ...p,
});

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.content.clear(), db.syncMeta.clear(), db.pending.clear()]);
  await resetInspoDb();
  forgetMacInspo();
  forgetCatalogues();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as unknown as { webkit?: unknown }).webkit;
});

const user = () => userEvent.setup({ advanceTimers: () => undefined });

describe("Today", () => {
  it("the date, Next to film with its shot progress (opening Projects), this week's Tue/Thu, latest results, her look and a tip", async () => {
    await db.content.bulkPut([
      lab(),
      card("ep1", { title: "Pretend episode 1", series: "Pretend series", postDate: "2026-12-15", hook: "Pretend hook", shots: [{ id: "a", shot: "Pretend dial", done: true }, { id: "b", shot: "Pretend wide" }] }),
      card("thu", { title: "Pretend Thursday post", postDate: "2026-12-10", stage: "edited" }),
      card("old", { title: "Pretend old post", stage: "posted", postedOn: "2026-12-01", views: 12_400, sends: 31, skip: 38 }),
    ]);
    renderApp("/area/content", TODAY);
    expect(await screen.findByText("Thursday 10 December")).toBeInTheDocument();
    expect(await screen.findByText("A pretend line")).toBeInTheDocument();
    const next = screen.getByRole("region", { name: "Next to film" });
    // Thursday's post is today but already edited… it is still the soonest planned: next to film.
    expect(next).toHaveTextContent("Pretend Thursday post");
    const week = screen.getByRole("region", { name: "This week" });
    expect(week).toHaveTextContent("Tue 8");
    expect(week).toHaveTextContent("Pretend Thursday post");
    expect(within(week).getByRole("button", { name: "Empty slot · plan a post" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Latest results" })).toHaveTextContent("12K views · 31 sends · skip 38%");
    expect(screen.getByRole("region", { name: "Your look" })).toHaveTextContent("Pretend look");
    expect(screen.getByRole("region", { name: "From your playbook" })).toHaveTextContent("Pretend tip of the day");
  });

  it("Open shot list goes to that episode in Projects", async () => {
    await db.content.bulkPut([lab(), card("ep1", { title: "Pretend episode 1", series: "Pretend series", postDate: "2026-12-15", shots: [{ id: "a", shot: "Pretend dial", done: true }, { id: "b", shot: "Pretend wide" }] })]);
    renderApp("/area/content?tab=today", TODAY);
    const next = await screen.findByRole("region", { name: "Next to film" });
    expect(next).toHaveTextContent("1 of 2 shots filmed");
    await user().click(within(next).getByRole("button", { name: "Open shot list" }));
    expect(currentUrl).toContain("tab=projects");
    expect(currentUrl).toContain("ep=ep1");
    expect(await screen.findByRole("heading", { name: "Pretend episode 1", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Projects" })).toHaveAttribute("aria-selected", "true");
  });

  it("nothing yet: says so, never breaks", async () => {
    renderApp("/area/content", TODAY);
    expect(await screen.findByText("Nothing planned yet.")).toBeInTheDocument();
    expect(screen.getByText(/Once you post, open the card/)).toBeInTheDocument();
  });
});

describe("Projects: series → episodes, each with its shot list", () => {
  beforeEach(async () => {
    await db.content.bulkPut([
      lab(),
      card("ep1", { title: "Pretend episode 1", series: "Pretend series", hook: "Pretend hook", shots: [{ id: "a", shot: "First" }, { id: "b", shot: "Second" }] }),
      card("ep2", { title: "Pretend episode 2", series: "Pretend series" }),
      card("solo", { title: "Pretend solo" }),
    ]);
  });
  const shots = async () => ((await db.content.get("ep1")) as ContentCard).shots ?? [];

  it("lists the series' episodes; a shot's words save on the card (synced); tick filmed", async () => {
    renderApp("/area/content?tab=projects", TODAY);
    const eps = await screen.findByRole("navigation", { name: "Episodes" });
    expect(within(eps).getAllByRole("button").map((b) => b.textContent)).toEqual([
      expect.stringContaining("Pretend episode 1"), expect.stringContaining("Pretend episode 2"), "+ Add episode",
    ]);
    const field = screen.getByRole("textbox", { name: "Light, shot 1" });
    await user().type(field, "Pretend lamp");
    fireEvent.blur(field);
    await waitFor(async () => expect((await shots())[0].light).toBe("Pretend lamp"));
    expect(await db.pending.get(["content", "ep1"])).toBeTruthy();
    await user().click(screen.getByRole("checkbox", { name: "Filmed: shot 2" }));
    await waitFor(async () => expect((await shots())[1].done).toBe(true));
    expect(await screen.findByText("1 of 2 shots filmed")).toBeInTheDocument();
  });

  it("opens on the next episode to film (the same pick as Today), not the first in the list", async () => {
    await db.content.bulkPut([
      // "Another series" sorts first; nothing in it is next to film.
      card("other1", { title: "Pretend other 1", series: "Another series" }),
      // The posted one sorts first in its series (its day is earlier); ep9 is next (posts 15 Dec).
      card("past", { title: "Pretend posted one", series: "Zed series", stage: "posted", postDate: "2026-12-08" }),
      card("ep9", { title: "Pretend episode 9", series: "Zed series", postDate: "2026-12-15" }),
    ]);
    renderApp("/area/content?tab=projects", TODAY);
    expect(await screen.findByRole("heading", { name: "Pretend episode 9" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue("Zed series");
    const eps = screen.getByRole("navigation", { name: "Episodes" });
    expect(within(eps).getByRole("button", { name: /Pretend episode 9/ })).toHaveAttribute("aria-current", "true");
  });

  it("choosing another project opens its next episode to film", async () => {
    await db.content.bulkPut([
      card("past", { title: "Pretend posted one", series: "Zed series", stage: "posted", postDate: "2026-12-08" }),
      card("ep9", { title: "Pretend episode 9", series: "Zed series", postDate: "2026-12-15" }),
      card("ep2", { title: "Pretend episode 2", series: "Pretend series", postDate: "2026-12-17" }),
      card("ep0", { title: "Pretend episode 0", series: "Pretend series", stage: "posted", postDate: "2026-12-01" }),
    ]);
    renderApp("/area/content?tab=projects", TODAY);
    expect(await screen.findByRole("heading", { name: "Pretend episode 9" })).toBeInTheDocument();
    await user().selectOptions(screen.getByRole("combobox", { name: "Project" }), "Pretend series");
    expect(await screen.findByRole("heading", { name: "Pretend episode 2" })).toBeInTheDocument();
  });

  it("add, reorder, and delete only on a second tap", async () => {
    renderApp("/area/content?tab=projects", TODAY);
    await user().click(await screen.findByRole("button", { name: "+ Add shot" }));
    await waitFor(async () => expect(await shots()).toHaveLength(3));
    await user().click(screen.getByRole("button", { name: "Move shot 2 up" }));
    await waitFor(async () => expect((await shots()).map((s) => s.shot)).toEqual(["Second", "First", ""]));
    // The rows on screen follow the save (never click a row before it has moved).
    const shown = () => [...document.querySelectorAll<HTMLInputElement>(".cs-shot .cs-shotcell-shot input, .cs-shot .cs-shotcell-shot textarea")].map((i) => i.value);
    await waitFor(() => expect(shown()).toEqual(["Second", "First", ""]));
    await user().click(screen.getByRole("button", { name: "Remove shot 1" }));
    expect(await shots()).toHaveLength(3);
    await user().click(screen.getByRole("button", { name: "Sure? Remove shot 1" }));
    await waitFor(async () => expect((await shots()).map((s) => s.shot)).toEqual(["First", ""]));
  });

  it("the shot bank (from the import): filter by stage; + Add puts a shot on the open episode with its reel", async () => {
    renderApp("/area/content?tab=projects", TODAY);
    const bank = await screen.findByRole("complementary", { name: "Shot bank" });
    expect(bank).toHaveTextContent("Pretend bank lead");
    await user().selectOptions(within(bank).getByRole("combobox", { name: "Build stage" }), "end");
    expect(bank).not.toHaveTextContent("Pretend dial macro");
    await user().selectOptions(within(bank).getByRole("combobox", { name: "Build stage" }), "hook");
    await user().click(within(bank).getByRole("button", { name: "Add to this episode: Pretend dial macro" }));
    await waitFor(async () => expect((await shots())[2]).toMatchObject({ shot: "Pretend dial macro", framing: "Pretend close and low", light: "Pretend window", len: "2", ref: "PRETEND01" }));
  });

  it("Copy shot list copies the episode's list as text", async () => {
    renderApp("/area/content?tab=projects", TODAY);
    const u = user();
    // After setup (user-event puts its own clipboard in).
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await u.click(await screen.findByRole("button", { name: "Copy shot list" }));
    expect(writeText).toHaveBeenCalledWith("Pretend episode 1\nHook: Pretend hook\n[ ] 1. First\n[ ] 2. Second");
    expect(await screen.findByText("Shot list copied.")).toBeInTheDocument();
  });

  it("+ Add episode makes a card in the series; + New project starts a series with its first episode", async () => {
    renderApp("/area/content?tab=projects", TODAY);
    await user().click(await screen.findByRole("button", { name: "+ Add episode" }));
    await user().type(screen.getByRole("textbox", { name: "New episode title" }), "Pretend episode 3{Enter}");
    await waitFor(async () => expect((await db.content.toArray()).some((r) => r.kind === "card" && r.title === "Pretend episode 3" && r.series === "Pretend series")).toBe(true));
    await user().click(screen.getByRole("button", { name: "+ New project" }));
    await user().type(screen.getByRole("textbox", { name: "New project name" }), "Pretend new{Enter}");
    expect(await screen.findByRole("heading", { name: "Pretend new · 01", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue("Pretend new");
  });

  it("no series yet: says how to start one", async () => {
    await db.content.clear();
    renderApp("/area/content?tab=projects", TODAY);
    expect(await screen.findByText(/No projects yet/)).toBeInTheDocument();
  });
});

describe("Planner › Results", () => {
  it("results logged on the card (1.2K style) show in Results: every post and the medians by format, series and sound", async () => {
    await db.content.bulkPut([lab(), card("p1", { title: "Pretend posted", stage: "posted", postedOn: "2026-12-08", format: "Pretend build", series: "Pretend series", sound: "Pretend voice" })]);
    renderApp("/area/content?tab=board&view=results", TODAY);
    expect(await screen.findByText(/No results yet/)).toBeInTheDocument();
    renderApp("/area/content?tab=board&open=p1", TODAY);
    const views = await screen.findByRole("textbox", { name: "Views" });
    await user().type(views, "1.2K");
    await user().type(screen.getByRole("textbox", { name: "Sends (shares)" }), "30");
    await user().type(screen.getByRole("textbox", { name: "Skip rate %" }), "38.5");
    await user().type(screen.getByRole("textbox", { name: "What I learned" }), "Pretend lesson");
    await user().click(screen.getByRole("button", { name: "Done" }));
    await waitFor(async () => expect(await db.content.get("p1")).toMatchObject({ views: 1200, sends: 30, skip: 38.5, learned: "Pretend lesson" }));
  });

  it("a count that isn't one is refused with a message, nothing saved", async () => {
    await db.content.put(card("p1", { stage: "posted", postedOn: "2026-12-08" }));
    renderApp("/area/content?tab=board&open=p1", TODAY);
    await user().type(await screen.findByRole("textbox", { name: "Views" }), "lots");
    await user().click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Views: a number, like 1.2K or 12400.")).toBeInTheDocument();
    expect(await db.content.get("p1")).not.toHaveProperty("views");
  });

  it("the Results view's tables", async () => {
    await db.content.bulkPut([
      lab(),
      card("a", { title: "Pretend A", stage: "posted", postedOn: "2026-12-08", views: 3000, sends: 60, skip: 30, format: "Pretend build", learned: "Pretend lesson" }),
      card("b", { title: "Pretend B", stage: "posted", postedOn: "2026-12-03", views: 1000, sends: 10, format: "Pretend build" }),
    ]);
    renderApp("/area/content?tab=board&view=results", TODAY);
    const every = await screen.findByRole("region", { name: "Every post" });
    expect(within(every).getAllByRole("row").map((r) => r.textContent)).toEqual([
      expect.stringContaining("Date"), expect.stringContaining("Pretend A3.0K6020.030—Pretend lesson"), expect.stringContaining("Pretend B1.0K1010.0"),
    ]);
    const byFormat = screen.getByRole("region", { name: "By format" });
    expect(within(byFormat).getByRole("row", { name: /Pretend build/ })).toHaveTextContent("Pretend build21.0K10.030");
    expect(screen.getByRole("link", { name: "What's working for me? (on claude.ai)" })).toHaveAttribute("href", "https://example.com/pretend-board");
    expect(screen.getByRole("button", { name: "Results" })).toHaveAttribute("aria-pressed", "true");
  });
});

/** The Mac app's bridge, serving the made-up catalogues (null: 404). */
function onMac(catalogues: unknown) {
  (window as unknown as { webkit: unknown }).webkit = {
    messageHandlers: {
      esmeworldReelLab: { postMessage: async (m: { action: string }) => (m.action === "status" ? { root: "~/Pretend", found: true, exportedAt: "x" } : { root: "~/Pretend" }) },
    },
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    url === "/reel-lab-files/creators/catalogues.json" && catalogues !== null ? new Response(JSON.stringify(catalogues), { status: 200 }) : new Response("no", { status: 404 })));
}

const CATALOGUES = {
  tile: [96, 170, 10, 10],
  creators: {
    pretend_maker: {
      reels: [
        { code: "PRETENDa01", date: "2026-11-01", views: 5000, likes: 300, caption: "Pretend lamp build", sprite: [0, 3] },
        { code: "PRETENDa02", date: "2026-06-10", views: 900, caption: "Pretend tiny phone", sprite: [0, 4], analysed: true, t2: { description: "Pretend description", why_it_works: ["Pretend why"], shotlist: [{ t: "0-2", shot: "Pretend shot" }], script: [{ t: "0-2", beat: "hook", said: "Pretend words" }] } },
      ],
    },
    pretend_other: { reels: [{ code: "PRETENDb01", date: "2026-10-01", views: 70, caption: "Pretend other" }] },
  },
};

describe("Study › Creators (Mac only)", () => {
  it("off the Mac: the same 'Open on your Mac' note", async () => {
    renderApp("/area/content?tab=creators", TODAY);
    expect(await screen.findByText("Open on your Mac for pictures.")).toBeInTheDocument();
  });

  it("on the Mac: a creator's reels with covers from the sprite sheet, stats, sort and search; an analysed reel opens its breakdown", async () => {
    onMac(CATALOGUES);
    renderApp("/area/content?tab=creators", TODAY);
    const chips = await screen.findByRole("group", { name: "Creators" });
    expect(within(chips).getAllByRole("button").map((b) => b.textContent)).toEqual(["@pretend_maker · 2", "@pretend_other · 1"]);
    expect(screen.getByRole("list", { name: "@pretend_maker" })).toHaveTextContent("2reels");
    const grid = screen.getByRole("list", { name: "@pretend_maker · 2" });
    const covers = grid.querySelectorAll<HTMLElement>(".cs-cover");
    expect(covers[0].style.backgroundImage).toContain("/reel-lab-files/creators/pretend_maker-0.jpg");
    // A reel with no breakdown plays in the app (15 Dec 2026), never a link out.
    await user().click(within(grid).getByRole("button", { name: "Watch: @pretend_maker, 2026-11-01" }));
    expect(await screen.findByTitle("Instagram reel: Watch: @pretend_maker, 2026-11-01")).toHaveAttribute("src", "https://www.instagram.com/reel/PRETENDa01/embed/");
    await user().click(screen.getByRole("button", { name: "Close" }));
    expect(within(grid).queryByRole("link")).toBeNull();
    await user().type(screen.getByRole("searchbox", { name: "Search captions" }), "phone");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 shown"));
    await user().click(screen.getByRole("button", { name: "Breakdown: @pretend_maker, 2026-06-10" }));
    const dlg = screen.getByRole("dialog");
    expect(dlg).toHaveTextContent("Pretend description");
    expect(dlg).toHaveTextContent("Pretend why");
    expect(within(dlg).getAllByRole("table")).toHaveLength(2);
    await user().click(within(dlg).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user().clear(screen.getByRole("searchbox", { name: "Search captions" }));
    await user().click(within(chips).getByRole("button", { name: "@pretend_other · 1" }));
    expect(await screen.findByRole("list", { name: "@pretend_other · 1" })).toBeInTheDocument();
  });

  it("on the Mac with no catalogues: a note and Choose folder", async () => {
    onMac(null);
    renderApp("/area/content?tab=creators", TODAY);
    expect(await screen.findByText(/No creator catalogues found in ~\/Pretend/)).toBeInTheDocument();
  });
});

describe("Study › Visual inspo: her own pictures, this device only", () => {
  const png = (name: string) => new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });

  it("says pictures stay on this device; choose a file, write its words, heart it onto the moodboard, delete on a second tap", async () => {
    await db.content.bulkPut([lab(), card("ep", { series: "Pretend series" })]);
    renderApp("/area/content?tab=inspo", TODAY);
    expect(await screen.findByText(/stay on this device only/)).toBeInTheDocument();
    const pendingBefore = await db.pending.count();
    const input = document.querySelector<HTMLInputElement>('.cs-drop input[type="file"]')!;
    await user().upload(input, png("pretend.png"));
    expect(await screen.findByText("Added 1 picture.")).toBeInTheDocument();
    // One picture added: its words open at once.
    const dlg = await screen.findByRole("dialog", { name: "Picture" });
    await user().type(within(dlg).getByRole("textbox", { name: "Note" }), "Pretend light");
    await user().type(within(dlg).getByRole("textbox", { name: "Tags (comma separated)" }), "Lamp, desk");
    await user().type(within(dlg).getByRole("combobox", { name: "Project" }), "Pretend series");
    await user().click(within(dlg).getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await listPictures())[0]).toMatchObject({ note: "Pretend light", tags: ["lamp", "desk"], project: "Pretend series", mood: false }));
    // Nothing of it goes to the synced database.
    expect(await db.pending.count()).toBe(pendingBefore);
    await user().click(await screen.findByRole("button", { name: "Add to the moodboard: Pretend light" }));
    await waitFor(async () => expect((await listPictures())[0].mood).toBe(true));
    await user().click(screen.getByRole("button", { name: "♥ Moodboard" }));
    expect(currentUrl).toContain("inspo=mood");
    const mood = await screen.findByRole("list", { name: "Mood pins" });
    await user().click(within(mood).getByRole("button", { name: "Open: Pretend light" }));
    const again = await screen.findByRole("dialog", { name: "Picture" });
    await user().click(within(again).getByRole("button", { name: "Delete" }));
    expect(await listPictures()).toHaveLength(1);
    await user().click(within(again).getByRole("button", { name: "Tap again to delete" }));
    await waitFor(async () => expect(await listPictures()).toHaveLength(0));
  });

  it("a file that isn't a picture is left out and counted", async () => {
    renderApp("/area/content?tab=inspo", TODAY);
    await screen.findByText(/stay on this device only/);
    const input = document.querySelector<HTMLInputElement>('.cs-drop input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["x"], "notes.txt", { type: "text/plain" })] } });
    expect(await screen.findByText(/Added 0 pictures\. 1 left out/)).toBeInTheDocument();
  });

  it("filters by tag and searches notes", async () => {
    renderApp("/area/content?tab=inspo", TODAY);
    await screen.findByText(/stay on this device only/);
    const input = document.querySelector<HTMLInputElement>('.cs-drop input[type="file"]')!;
    fireEvent.change(input, { target: { files: [png("a.png"), png("b.png")] } });
    expect(await screen.findByText("Added 2 pictures.")).toBeInTheDocument();
    const wall = await screen.findByRole("list", { name: "Wall" });
    await waitFor(() => expect(within(wall).getAllByRole("listitem")).toHaveLength(2));
    await user().type(screen.getByRole("searchbox", { name: "Search notes" }), "nothing like this");
    expect(await screen.findByText(/No pictures yet/)).toBeInTheDocument();
  });
});

describe("Guide › Coach", () => {
  it("clear buttons to the claude.ai page (from the import) and the quick asks to copy", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=coach", TODAY);
    const u = user();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    expect(await screen.findByRole("link", { name: "Open the Coach on claude.ai" })).toHaveAttribute("href", "https://example.com/pretend-board");
    expect(screen.getByRole("link", { name: "Generate ideas on claude.ai" })).toHaveAttribute("target", "_blank");
    await u.click(screen.getByRole("button", { name: "Copy: Fix my lighting" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("My videos look dim."));
    expect(screen.getByText("/creator-coach")).toBeInTheDocument();
  });

  it("no import yet: says how to get the link", async () => {
    renderApp("/area/content?tab=coach", TODAY);
    expect(await screen.findByText(/Import from Reel Lab once/)).toBeInTheDocument();
  });
});
