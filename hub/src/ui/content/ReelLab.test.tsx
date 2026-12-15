import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../../data/db";
import type { ContentCard, ReelLabSnapshot } from "../../domain/content";
import { renderApp } from "../../test/renderApp";
import { forgetMacReels } from "./reelLab/useMacReels";

// Reel Lab folded into the Content area (3 Dec 2026): the Reel library (text only off the Mac,
// pictures on it), stars, Plan this, Creator advice, the Coach link and series on the Board.
// Made-up data only (the repo is public).
const TODAY = "2026-12-01";

const lab = (p: Partial<ReelLabSnapshot> = {}): ReelLabSnapshot => ({
  id: "reellab", kind: "reellab", createdAt: TODAY, importedAt: TODAY, exportedAt: "2026-12-01T10:00:00Z", briefs: [], picks: [],
  boardUrl: "https://example.com/pretend-board",
  series: ["Pretend imported series"],
  library: [
    { code: "PRETEND01", account: "@pretend_maker", premise: "Pretend tiny phone game", category: "Pretend builds", formats: ["Reveal"], hook: "look at this", take: "Do it with a projector", collection: "making", saved: 0 },
    { code: "PRETEND02", account: "@pretend_other", premise: "Pretend lamp at night", category: "Pretend art", collection: "guidance", saved: 1 },
  ],
  playbook: {
    updated: "pretend day",
    north: { title: "Pretend north", text: "Pretend one line" },
    sections: [
      { id: "week", title: "Pretend week", lead: "Pretend lead", week: [{ day: "Tue", type: "Pretend type", what: "Pretend what" }], rules: [{ kind: "dont", rule: "Pretend rule", why: "pretend why", ref: "PRETEND01" }] },
      { id: "hooks", title: "Pretend hooks", cards: [{ name: "Pretend hook card", text: "Pretend hook text", example: "pretend example", ref: "NOTINLIB1" }] },
      { id: "table", title: "Pretend table", table: { head: ["A", "B"], rows: [["a1", "b1"]] } },
      { id: "saves", title: "Every tip from your Guidance saves (1)", cards: [{ name: "Hooks · @pretend_other", text: "Pretend tip summary" }] },
    ],
  },
  ...p,
});

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.content.clear(), db.syncMeta.clear(), db.pending.clear()]);
  forgetMacReels();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as unknown as { webkit?: unknown }).webkit;
});

const user = () => userEvent.setup({ advanceTimers: () => undefined });

/** The Mac app: its Reel Lab bridge and a made-up reels.json with pictures. */
function onMac(found = true) {
  (window as unknown as { webkit: unknown }).webkit = {
    messageHandlers: {
      esmeworldReelLab: {
        postMessage: async (m: { action: string }) => (m.action === "status" ? { root: "~/Pretend", found, exportedAt: "2026-12-01T10:00:00Z" } : { cancelled: true }),
      },
    },
  };
  const file = {
    version: 1, exportedAt: "2026-12-01T10:00:00Z", categories: { builds: "Pretend builds" },
    reels: [
      { code: "PRETEND01", url: "https://www.instagram.com/reel/PRETEND01/", account: "@pretend_maker", premise: "Pretend tiny phone game", category: "builds", saved: 0, collection: "making", transcript: "pretend spoken words", images: ["hook", "f1", "sheet"] },
      { code: "PRETEND03", url: "https://www.instagram.com/reel/PRETEND03/", premise: "Pretend Mac-only reel", saved: 2, images: [] },
    ],
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (url === "/reel-lab-files/reels.json" ? new Response(JSON.stringify(file), { status: 200 }) : new Response("no", { status: 404 }))));
}

describe("the Reel library", () => {
  it("off the Mac: the synced library as text, with 'Open on your Mac for pictures'; search narrows; filters", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=reellab", TODAY);
    const grid = await screen.findByRole("list", { name: "Reel library" });
    expect(await screen.findByText("Open on your Mac for pictures.")).toBeInTheDocument();
    expect(grid.querySelectorAll("img")).toHaveLength(0);
    // Her Reels making saves by default (15 Dec 2026): the Guidance reel is a choice away.
    expect(within(grid).getAllByRole("button", { name: /^Open: / })).toHaveLength(1);
    expect(screen.getByText("1 reel")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Collection/), { target: { value: "" } });
    await waitFor(() => expect(within(grid).getAllByRole("button", { name: /^Open: / })).toHaveLength(2));
    await user().type(screen.getByRole("searchbox", { name: "Search reels" }), "lamp");
    await waitFor(() => expect(within(grid).getAllByRole("button", { name: /^Open: / })).toHaveLength(1));
    expect(screen.getByText("1 reel")).toBeInTheDocument();
    await user().clear(screen.getByRole("searchbox", { name: "Search reels" }));
    fireEvent.change(screen.getByLabelText(/Collection/), { target: { value: "guidance" } });
    await waitFor(() => expect(within(grid).getByRole("button", { name: "Open: Pretend lamp at night" })).toBeInTheDocument());
    expect(within(grid).queryByRole("button", { name: "Open: Pretend tiny phone game" })).toBeNull();
  });

  it("a star sticks (a synced row) and the Starred filter shows it", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=reellab", TODAY);
    await screen.findByRole("list", { name: "Reel library" });
    await user().click(screen.getByRole("button", { name: "Star: Pretend tiny phone game" }));
    await waitFor(async () => expect(await db.content.get("star-PRETEND01")).toMatchObject({ kind: "star", on: true }));
    expect(await db.pending.get(["content", "star-PRETEND01"])).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "Star: Pretend tiny phone game" })).toHaveAttribute("aria-pressed", "true"));
    fireEvent.change(screen.getByLabelText(/Collection/), { target: { value: "" } });
    await waitFor(() => expect(screen.getByText("2 reels")).toBeInTheDocument());
    await user().click(screen.getByRole("button", { name: "★ Starred" }));
    await waitFor(() => expect(screen.getByText("1 reel")).toBeInTheDocument());
  });

  it("Plan this makes one card with the reel as its source and opens it; then the reel says On the Board", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=reellab", TODAY);
    await user().click(await screen.findByRole("button", { name: "Open: Pretend tiny phone game" }));
    const reel = screen.getByRole("dialog", { name: "Pretend tiny phone game" });
    expect(reel).toHaveTextContent("Do it with a projector");
    await user().click(within(reel).getByRole("button", { name: "Plan this: Pretend tiny phone game" }));
    await waitFor(async () => expect(await db.content.get("reel-PRETEND01")).toBeTruthy());
    expect((await db.content.get("reel-PRETEND01")) as ContentCard).toMatchObject({
      stage: "idea", from: { kind: "pick", ref: "PRETEND01" }, refs: ["PRETEND01"], hook: "look at this", link: "https://www.instagram.com/reel/PRETEND01/",
      // A ready card (15 Dec 2026): it reads like a plan, on the next free posting day.
      title: "My version: Pretend tiny phone game", notes: "Take: Do it with a projector", postDate: "2026-12-01",
    });
    expect(await screen.findByRole("complementary", { name: "My version: Pretend tiny phone game" })).toHaveTextContent("From starred reel PRETEND01");
    expect(await within(reel).findByRole("button", { name: "On the Board: Pretend tiny phone game" })).toBeInTheDocument();
    expect((await db.content.toArray()).filter((r) => r.kind === "card")).toHaveLength(1);
  }, 20_000);

  it("on the Mac: reels.json with pictures (served by the Mac app), its transcript in the reel's panel", async () => {
    await db.content.put(lab());
    onMac();
    renderApp("/area/content?tab=reellab", TODAY);
    await screen.findByRole("button", { name: "Open: Pretend Mac-only reel" });
    expect(screen.queryByText("Open on your Mac for pictures.")).toBeNull();
    // The board's film strip: the clean frames, never the squashed contact sheet (hook.jpg).
    const pics = [...document.querySelectorAll<HTMLImageElement>(".cs-film img")].map((i) => i.getAttribute("src"));
    expect(pics).toEqual(["/reel-lab-files/reels/PRETEND01/f1.jpg"]);
    await user().click(screen.getByRole("button", { name: "Open: Pretend tiny phone game" }));
    const reel = screen.getByRole("dialog", { name: "Pretend tiny phone game" });
    expect(reel).toHaveTextContent("Pretend builds");
    expect(reel).toHaveTextContent("pretend spoken words");
    // Instagram's own player, in the app; Open on Instagram only if it doesn't load (15 Dec 2026).
    expect(within(reel).getByTitle("Instagram reel: Pretend tiny phone game")).toHaveAttribute("src", "https://www.instagram.com/reel/PRETEND01/embed/");
    expect(within(reel).queryByRole("link", { name: /Open on Instagram/ })).toBeNull();
  });

  it("on the Mac with no reels.json: the synced text, a note and Choose folder", async () => {
    await db.content.put(lab());
    onMac(false);
    renderApp("/area/content?tab=reellab", TODAY);
    expect(await screen.findByRole("button", { name: "Choose folder" })).toBeInTheDocument();
    expect(screen.getByText(/Run \/reel-lab/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open: Pretend tiny phone game" })).toBeInTheDocument();
  });

  it("an older Mac build says to update the Mac app for pictures", async () => {
    await db.content.put(lab());
    (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { esmeworldFiles: { postMessage: async () => ({}) } } };
    renderApp("/area/content?tab=reellab", TODAY);
    expect(await screen.findByText("Update the Mac app for pictures.")).toBeInTheDocument();
  });

  it("off the Mac the Coach button opens her Reel Lab page on claude.ai, its address from the import (never in the repo)", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=reellab", TODAY);
    const coach = await screen.findByRole("link", { name: "Open the Coach on claude.ai" });
    expect(coach).toHaveAttribute("href", "https://example.com/pretend-board");
    expect(coach).toHaveAttribute("target", "_blank");
  });

  it("no import yet, or no board address in it: no Coach button", async () => {
    await db.content.put(lab({ boardUrl: undefined }));
    renderApp("/area/content?tab=reellab", TODAY);
    await screen.findByRole("list", { name: "Reel library" });
    expect(screen.queryByRole("link", { name: /Open the Coach/ })).toBeNull();
  });

  it("an import brings the library, stars the board's starred reels once and says so", async () => {
    renderApp("/area/content?tab=reellab", TODAY);
    await screen.findByText("Nothing imported yet.");
    const file = {
      format: "esmeworld-reellab", version: 1, exportedAt: "2026-12-01T10:00:00Z", briefs: [], picks: [],
      library: [{ code: "PRETEND01", premise: "Pretend tiny phone game" }], stars: ["PRETEND01"],
    };
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user().upload(input, new File([JSON.stringify(file)], "esmeworld-export.json", { type: "application/json" }));
    expect(await screen.findByText(/1 new starred reel\./)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Star: Pretend tiny phone game" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("the Library keeps its place (review content-reel-lab I2)", () => {
  it("a star, or any write in the background, leaves the grid where she scrolled; a new search starts at the top", async () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ code: `PRETEND${String(i).padStart(3, "0")}`, premise: `Pretend reel ${i}`, saved: i }));
    await db.content.put(lab({ library: many }));
    renderApp("/area/content?tab=reellab", TODAY);
    await screen.findByRole("button", { name: "Open: Pretend reel 0" });
    const grid = document.querySelector<HTMLDivElement>(".content-library-grid")!;
    // Far down: 3 columns of text-only cards in jsdom's default 1024 wide, rows 276 apart.
    grid.scrollTop = 14628;
    fireEvent.scroll(grid);
    const star = await screen.findByRole("button", { name: "Star: Pretend reel 160" });
    await user().click(star);
    await waitFor(async () => expect(await db.content.get("star-PRETEND160")).toMatchObject({ on: true }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Star: Pretend reel 160" })).toHaveAttribute("aria-pressed", "true"));
    expect(grid.scrollTop).toBe(14628);
    // A write anywhere (a sync, another tab) changes nothing either.
    await db.items.put({ id: "t-bg", kind: "task", title: "Pretend background write", links: [], areaId: "content", priority: 2, status: "open", createdAt: TODAY, touchedAt: TODAY });
    await db.content.put({ ...((await db.content.get("reellab")) as ReelLabSnapshot) });
    await new Promise((r) => setTimeout(r, 50));
    expect(grid.scrollTop).toBe(14628);
    expect(screen.getByRole("button", { name: "Open: Pretend reel 160" })).toBeInTheDocument();
    // A new search is a new list: back to the top.
    await user().type(screen.getByRole("searchbox", { name: "Search reels" }), "reel 1");
    await waitFor(() => expect(grid.scrollTop).toBe(0));
  }, 20_000);
});

describe("Creator advice", () => {
  it("renders the playbook: sections, rules, the week grid, hook cards, tables and the Guidance tips; and the Coach link", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=advice", TODAY);
    const nav = await screen.findByRole("navigation", { name: "Creator advice sections" });
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual([
      "Pretend week", "Pretend hooks", "Pretend table", "Every tip from your Guidance saves (1)",
    ]);
    // The board's look (15 Dec 2026): the north star banner, rule cards with a do / don't edge, the
    // week as day cards, hook cards, a scrolling table, the Guidance tips grouped by topic.
    expect(screen.getByText("Pretend north").closest(".cs-north")).not.toBeNull();
    const week = screen.getByRole("region", { name: "Pretend week" });
    expect(within(week).getByText("Pretend what").closest(".cs-wday")).toHaveTextContent("Tue");
    const rule = within(week).getByText(/Pretend rule/).closest(".cs-rule")!;
    expect(rule).toHaveClass("is-dont");
    expect(rule).toHaveTextContent("Don't: Pretend rule");
    expect(within(rule as HTMLElement).getByText("pretend why")).toHaveClass("cs-why");
    const hook = within(screen.getByRole("region", { name: "Pretend hooks" })).getByText("Pretend hook card").closest(".cs-hk")!;
    expect(hook).toHaveTextContent("Pretend hook text");
    expect(hook).toHaveTextContent("pretend example");
    expect(within(screen.getByRole("region", { name: "Pretend table" })).getByRole("table")).toHaveTextContent("a1");
    const saves = screen.getByRole("region", { name: "Every tip from your Guidance saves (1)" });
    expect(within(saves).getByRole("heading", { name: "Hooks (1)" })).toBeInTheDocument();
    expect(saves).toHaveTextContent("Pretend tip summary");
    expect(screen.getByRole("link", { name: "Open the Coach on claude.ai" })).toHaveAttribute("href", "https://example.com/pretend-board");
    // A rule's reel opens the in-app player, in her library or not (15 Dec 2026: stay in the app).
    await user().click(within(week).getByRole("button", { name: "Watch: Pretend tiny phone game" }));
    expect(await screen.findByRole("dialog", { name: "Instagram reel: Pretend tiny phone game" })).toBeInTheDocument();
    expect(screen.getByTitle("Instagram reel: Pretend tiny phone game")).toHaveAttribute("src", "https://www.instagram.com/reel/PRETEND01/embed/");
    await user().click(screen.getByRole("button", { name: "Close" }));
    const hooks = screen.getByRole("region", { name: "Pretend hooks" });
    expect(within(hooks).queryByRole("link")).toBeNull();
    await user().click(within(hooks).getByRole("button", { name: "Watch: NOTINLIB1" }));
    expect(await screen.findByTitle("Instagram reel: NOTINLIB1")).toHaveAttribute("src", "https://www.instagram.com/reel/NOTINLIB1/embed/");
  });

  it("no playbook yet: says how to get one", async () => {
    renderApp("/area/content?tab=advice", TODAY);
    expect(await screen.findByText("No creator advice yet. Run /reel-lab, then Import from Reel Lab.")).toBeInTheDocument();
  });

  it("a playbook it can't read shows the same note, never breaks the page", async () => {
    await db.content.put(lab({ playbook: { sections: "nope" } }));
    renderApp("/area/content?tab=advice", TODAY);
    expect(await screen.findByText(/No creator advice yet/)).toBeInTheDocument();
  });
});

describe("series on the Board", () => {
  const card = (id: string, p: Partial<ContentCard> = {}): ContentCard => ({
    id, kind: "card", status: "on", title: `Pretend ${id}`, stage: "idea", createdAt: "2026-11-20", ...p,
  });

  it("filter to one series (its episodes together), show by series, and a new idea joins the series shown", async () => {
    await db.content.bulkPut([
      card("ep01", { series: "Pretend phone series", from: { kind: "planner", ref: "ppep01pretend" } }),
      card("ep02", { series: "Pretend phone series", stage: "scripted" }),
      card("tarot", { series: "Pretend box series" }),
      card("loose"),
      lab(),
    ]);
    renderApp("/area/content?tab=board", TODAY);
    const series = await screen.findByLabelText("Series");
    // The import's series in its order, then the cards' others A–Z (no names kept in the app).
    const names = within(series).getAllByRole("option").map((o) => o.textContent);
    expect(names).toEqual(["All series", "Pretend imported series", "Pretend box series", "Pretend phone series", "No series"]);
    fireEvent.change(series, { target: { value: "Pretend phone series" } });
    await waitFor(() => expect(screen.queryByText("Pretend tarot")).toBeNull());
    expect(screen.getByText("Pretend ep01")).toBeInTheDocument();
    expect(screen.getByText("Pretend ep02")).toBeInTheDocument();
    expect(screen.queryByText("Pretend loose")).toBeNull();

    await user().type(screen.getByLabelText("New card title"), "Pretend ep03");
    await user().click(screen.getByRole("button", { name: "Add idea" }));
    await waitFor(async () => expect((await db.content.toArray()).find((r) => r.kind === "card" && r.title === "Pretend ep03")).toMatchObject({ series: "Pretend phone series" }));

    fireEvent.change(series, { target: { value: "__all-series__" } });
    await user().click(screen.getByRole("checkbox", { name: "Show by series" }));
    const party = await screen.findByRole("region", { name: "Pretend phone series, 3 cards" });
    expect(within(party).getAllByRole("button", { name: /^Pretend ep/ }).map((b) => b.textContent)).toEqual(["Pretend ep01", "Pretend ep02", "Pretend ep03"]);
    expect(party).toHaveTextContent("Scripted");
    expect(screen.getByRole("region", { name: "Pretend box series, 1 card" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "No series, 1 card" })).toHaveTextContent("Pretend loose");
  }, 20_000);

  it("the card panel edits the series, format, sound and hook, and lists the reels it is made from", async () => {
    await db.content.put(card("lamp", { refs: ["PRETEND01"] }));
    renderApp("/area/content?tab=board", TODAY);
    await user().click(await screen.findByRole("button", { name: "Pretend lamp" }));
    const panel = await screen.findByRole("complementary", { name: "Pretend lamp" });
    // A reel it is made from plays in the app (15 Dec 2026).
    await user().click(within(panel).getByRole("button", { name: "Watch: PRETEND01" }));
    expect(await screen.findByTitle("Instagram reel: PRETEND01")).toHaveAttribute("src", "https://www.instagram.com/reel/PRETEND01/embed/");
    await user().type(within(panel).getByLabelText("Series"), "Pretend phone series");
    await user().type(within(panel).getByLabelText("Format"), "Pretend format");
    await user().type(within(panel).getByLabelText("Sound"), "Pretend sound");
    await user().type(within(panel).getByLabelText("Hook"), "Pretend hook");
    await user().click(within(panel).getByRole("button", { name: "Done" }));
    await waitFor(async () =>
      expect(await db.content.get("lamp")).toMatchObject({ series: "Pretend phone series", format: "Pretend format", sound: "Pretend sound", hook: "Pretend hook" }),
    );
  }, 20_000);
});
