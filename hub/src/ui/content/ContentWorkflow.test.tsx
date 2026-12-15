import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../../data/db";
import { importPlannerPosts } from "../../data/repo";
import type { ContentCard, ContentRow, ReelLabSnapshot } from "../../domain/content";
import { renderApp } from "../../test/renderApp";
import { forgetMacReels } from "./reelLab/useMacReels";

// Content workflow (Esme, 15 Dec 2026): New saves on Today (triage, a ready card, Plan it, Clear
// all), Board cards that read like a plan (a code title shows the premise, the hook, Watch), rename
// in place, the card panel saving as she types, and Direction. Made-up data only.
const TODAY = "2026-12-15"; // a Tuesday

const lab = (p: Partial<ReelLabSnapshot> = {}): ReelLabSnapshot => ({
  id: "reellab", kind: "reellab", createdAt: TODAY, importedAt: TODAY, exportedAt: "2026-12-15T07:00:00Z", briefs: [], picks: [],
  series: ["Pretend phone series"],
  style: { name: "Pretend relics", line: "A pretend italic line", palette: [{ name: "Pretend ink", hex: "#29100c" }] },
  library: [
    { code: "PRETENDn1", account: "@pretend_maker", premise: "Pretend new lamp build", formats: ["Reveal"], hook: "pretend hook", collection: "making", saved: 0, added: "2026-12-14T09:00:00Z" },
    { code: "PRETENDn2", account: "@pretend_other", premise: "Pretend new tiny phone", collection: "making", saved: 1, added: "2026-12-15T06:00:00.500Z" },
    { code: "PRETENDold", premise: "Pretend old save", collection: "making", saved: 2, added: "2026-11-25T09:00:00Z" },
    { code: "PRETENDg1", premise: "Pretend advice reel", collection: "guidance", saved: 0, added: "2026-12-15T06:00:00Z" },
    { code: "DfPRETEND9", account: "@pretend_sprites", premise: "Pretend sprite premise", collection: "making", saved: 3 },
  ],
  ...p,
});
const card = (id: string, p: Partial<ContentCard> = {}): ContentCard => ({ id, kind: "card", status: "on", title: `Pretend ${id}`, stage: "idea", createdAt: "2026-12-01", ...p });

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.content.clear(), db.syncMeta.clear(), db.pending.clear()]);
  forgetMacReels();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const user = () => userEvent.setup({ advanceTimers: () => undefined });
const row = async (id: string) => (await db.content.get(id)) as ContentRow | undefined;

describe("Today › New saves", () => {
  it("lists Reels making saves added in the last week, newest first; one tap each; Make this week makes a ready card and opens Plan it", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=today", TODAY);
    const inbox = await screen.findByRole("list", { name: "New saves" });
    const titles = within(inbox).getAllByRole("listitem").map((li) => li.querySelector(".cs-savetitle")?.textContent);
    expect(titles).toEqual(["Pretend new tiny phone", "Pretend new lamp build"]);

    await user().click(within(inbox).getByRole("button", { name: "Skip: Pretend new tiny phone" }));
    await waitFor(async () => expect(await row("triage-PRETENDn2")).toMatchObject({ kind: "triage", choice: "skip" }));
    await waitFor(() => expect(within(inbox).queryByText("Pretend new tiny phone")).toBeNull());

    await user().click(within(inbox).getByRole("button", { name: "Make this week: Pretend new lamp build" }));
    await waitFor(async () =>
      expect(await row("reel-PRETENDn1")).toMatchObject({
        title: "My version: Pretend new lamp build", postDate: "2026-12-15", hook: "pretend hook", format: "Reveal", refs: ["PRETENDn1"],
      }),
    );
    expect(await row("triage-PRETENDn1")).toMatchObject({ choice: "week" });
    // Plan it, right there: My version, its project, its day; all saving as she types.
    const plan = await screen.findByRole("list", { name: "Plan it" });
    await user().type(within(plan).getByLabelText("My version"), "Pretend: my own lamp");
    await user().type(within(plan).getByLabelText("Project"), "Pretend phone series");
    await user().tab();
    await waitFor(async () => expect(await row("reel-PRETENDn1")).toMatchObject({ mine: "Pretend: my own lamp", series: "Pretend phone series" }), { timeout: 3000 });
    expect(screen.getByText(/No new saves/)).toBeInTheDocument();
  }, 20_000);

  it("Clear all marks the inbox up to the newest save shown; the list is empty after, and after a reload", async () => {
    await db.content.put(lab());
    const { unmount } = renderApp("/area/content?tab=today", TODAY);
    await screen.findByRole("list", { name: "New saves" });
    await user().click(screen.getByRole("button", { name: "Clear all" }));
    await waitFor(async () => expect(await row("inbox")).toMatchObject({ kind: "inbox", clearedAt: "2026-12-15T06:00:00.500Z" }));
    expect(await screen.findByText(/No new saves/)).toBeInTheDocument();
    unmount();
    cleanup();
    renderApp("/area/content?tab=today", TODAY);
    expect(await screen.findByText(/No new saves/)).toBeInTheDocument();
  }, 20_000);
});

describe("Board cards made from reels read like a plan", () => {
  it("a bare code title shows the reel's premise (her data untouched); format, hook and Watch on the card", async () => {
    await db.content.bulkPut([lab(), card("old", { title: "DfPRETEND9 (@pretend_sprites)", from: { kind: "pick", ref: "DfPRETEND9" }, format: "Reveal", hook: "pretend card hook" })]);
    renderApp("/area/content?tab=board", TODAY);
    const title = await screen.findByRole("button", { name: "Pretend sprite premise" });
    const strip = title.closest("li")!;
    expect(strip).toHaveTextContent("Reveal");
    expect(strip).toHaveTextContent("pretend card hook");
    expect(strip.querySelector(".cs-thumb")).not.toBeNull();
    expect(((await row("old")) as ContentCard).title).toBe("DfPRETEND9 (@pretend_sprites)");
    await user().click(within(strip).getByRole("button", { name: "Watch: Pretend sprite premise" }));
    expect(await screen.findByTitle("Instagram reel: Pretend sprite premise")).toHaveAttribute("src", "https://www.instagram.com/reel/DfPRETEND9/embed/");
    // The player's clicks never open the card under it.
    await user().click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("complementary", { name: "Pretend sprite premise" })).toBeNull();
  }, 20_000);

  it("rename in place with the ✎: saves as she types, and survives a reload", async () => {
    await db.content.put(card("lamp"));
    const { unmount } = renderApp("/area/content?tab=board", TODAY);
    await user().click(await screen.findByRole("button", { name: "Rename: Pretend lamp" }));
    const field = screen.getByLabelText("Title of Pretend lamp");
    await user().clear(field);
    await user().type(field, "My pretend lamp{Enter}");
    await waitFor(async () => expect(((await row("lamp")) as ContentCard).title).toBe("My pretend lamp"));
    unmount();
    cleanup();
    renderApp("/area/content?tab=board", TODAY);
    expect(await screen.findByRole("button", { name: "My pretend lamp" })).toBeInTheDocument();
  }, 20_000);
});

describe("the card panel saves as she types", () => {
  it("My version, hook, project, reference reels: saved without pressing Done, after a reload; a re-import keeps her edits", async () => {
    await importPlannerPosts([{ id: "p1pretend", title: "Pretend planner post", stage: "idea", hook: "pretend import hook" }], TODAY);
    const { unmount } = renderApp("/area/content?tab=board", TODAY);
    await user().click(await screen.findByRole("button", { name: "Pretend planner post" }));
    const panel = await screen.findByRole("complementary", { name: "Pretend planner post" });
    await user().type(within(panel).getByLabelText("My version"), "Pretend my take");
    await user().clear(within(panel).getByLabelText("Hook"));
    await user().type(within(panel).getByLabelText("Hook"), "my own hook");
    await user().type(within(panel).getByLabelText("Series"), "Pretend phone series");
    await user().type(within(panel).getByLabelText("Reference reels (codes or links)"), "https://www.instagram.com/reel/PRETENDr1/ PRETENDr2");
    await waitFor(
      async () =>
        expect(await row("rlp-p1pretend")).toMatchObject({ mine: "Pretend my take", hook: "my own hook", series: "Pretend phone series", refs: ["PRETENDr1", "PRETENDr2"] }),
      { timeout: 4000 },
    );
    expect(within(panel).getByRole("status")).toHaveTextContent("Saved");
    unmount();
    cleanup();
    // The same Planner post imported again: her card is left as she made it.
    expect(await importPlannerPosts([{ id: "p1pretend", title: "Pretend planner post", stage: "idea", hook: "pretend import hook" }], TODAY)).toBe(0);
    renderApp("/area/content?tab=board", TODAY);
    await user().click(await screen.findByRole("button", { name: "Pretend planner post" }));
    const again = await screen.findByRole("complementary", { name: "Pretend planner post" });
    expect(within(again).getByLabelText("My version")).toHaveValue("Pretend my take");
    expect(within(again).getByLabelText("Hook")).toHaveValue("my own hook");
  }, 20_000);
});

describe("saving as she types never rewrites what she is typing (review 1–3)", () => {
  it("a pause after a space or a new line keeps it; a half-typed count isn't rounded under her; an invalid field never blocks the rest", async () => {
    await db.content.put(card("lamp"));
    renderApp("/area/content?tab=board&open=lamp", TODAY);
    const panel = await screen.findByRole("complementary", { name: "Pretend lamp" });
    const mine = within(panel).getByLabelText("My version");
    await user().type(mine, "I will ");
    await waitFor(async () => expect(((await row("lamp")) as ContentCard).mine).toBe("I will"), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 100));
    await user().type(mine, "film it");
    await waitFor(async () => expect(((await row("lamp")) as ContentCard).mine).toBe("I will film it"), { timeout: 3000 });
    expect(mine).toHaveValue("I will film it");

    const views = within(panel).getByLabelText("Views");
    await user().type(views, "1.2");
    await waitFor(async () => expect(((await row("lamp")) as ContentCard).views).toBe(1), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 100));
    expect(views).toHaveValue("1.2");
    await user().type(views, "K");
    await waitFor(async () => expect(((await row("lamp")) as ContentCard).views).toBe(1200), { timeout: 3000 });

    // A blank title (she is retyping it) is held back; the notes typed beside it still save.
    await user().clear(within(panel).getByLabelText("Title"));
    await user().type(within(panel).getByLabelText("Notes"), "Pretend notes");
    await waitFor(async () => expect(((await row("lamp")) as ContentCard).notes).toBe("Pretend notes"), { timeout: 3000 });
    expect(((await row("lamp")) as ContentCard).title).toBe("Pretend lamp");
    expect(within(panel).getByText("A title is needed.")).toBeInTheDocument();
  }, 30_000);
});

describe("Projects: a planned reel as an episode, its reference beside the shot list", () => {
  it("adds a planned reel to the project; the episode shows its reference reel with Watch, and My version saves", async () => {
    await db.content.bulkPut([
      lab(),
      card("ep1", { title: "Pretend phone · 01", series: "Pretend phone series" }),
      card("reel-PRETENDn1", { title: "My version: Pretend new lamp build", from: { kind: "pick", ref: "PRETENDn1" }, refs: ["PRETENDn1"] }),
    ]);
    renderApp("/area/content?tab=projects", TODAY);
    const add = await screen.findByLabelText("Add a planned reel");
    await user().selectOptions(add, "reel-PRETENDn1");
    await waitFor(async () => expect(((await row("reel-PRETENDn1")) as ContentCard).series).toBe("Pretend phone series"));
    expect(await screen.findByRole("heading", { name: "My version: Pretend new lamp build" })).toBeInTheDocument();
    const ref = document.querySelector(".cs-ref") as HTMLElement;
    expect(ref).toHaveTextContent("Pretend new lamp build");
    expect(within(ref).getByRole("button", { name: "Watch: Pretend new lamp build" })).toBeInTheDocument();
    await user().type(screen.getByLabelText("My version"), "Pretend plan");
    await user().tab();
    await waitFor(async () => expect(((await row("reel-PRETENDn1")) as ContentCard).mine).toBe("Pretend plan"));
  }, 20_000);
});

describe("Guide › Direction", () => {
  it("one page: style, series progress, this month's mix, rhythm, results; the focus note syncs and survives a reload", async () => {
    await db.content.bulkPut([
      lab(),
      card("p1", { series: "Pretend phone series", stage: "posted", postedOn: "2026-12-08", format: "Reveal", views: 2400 }),
      card("p2", { series: "Pretend phone series", stage: "filmed", postDate: "2026-12-17", format: "Reveal" }),
    ]);
    const { unmount } = renderApp("/area/content?tab=direction", TODAY);
    expect(await screen.findByRole("region", { name: "Your style" })).toHaveTextContent("Pretend relics");
    expect(screen.getByRole("region", { name: "Your series" })).toHaveTextContent("Pretend phone series2 episodes · 1 posted · 1 in progress");
    const month = screen.getByRole("region", { name: "This month: December" });
    expect(within(month).getByRole("table", { name: "By format" })).toHaveTextContent("Reveal11");
    expect(screen.getByRole("region", { name: "Posting rhythm" })).toHaveTextContent("1 of 2");
    expect(screen.getByRole("region", { name: "Results so far" })).toHaveTextContent("1 posted · 1 with results · 2.4K views in all");
    await user().type(screen.getByRole("textbox", { name: "This month's focus" }), "Pretend: finish the phone series");
    await user().tab();
    await waitFor(async () => expect(await row("focus-2026-12")).toMatchObject({ kind: "focus", text: "Pretend: finish the phone series" }));
    expect(await db.pending.get(["content", "focus-2026-12"])).toBeTruthy();
    unmount();
    cleanup();
    renderApp("/area/content?tab=direction", TODAY);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "This month's focus" })).toHaveValue("Pretend: finish the phone series"));
  }, 20_000);
});
