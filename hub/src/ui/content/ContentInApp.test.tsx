import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../../data/db";
import type { ContentCard, ReelLabSnapshot } from "../../domain/content";
import { renderApp } from "../../test/renderApp";
import { isClaudeUrl } from "./coach/claudePanel";
import { EMBED_TIMEOUT_MS, WatchButton } from "./reelLab/ReelPlayer";
import { forgetMacReels } from "./reelLab/useMacReels";

// Staying in the app (Esme, 15 Dec 2026: "idk what this open reel lab board is; we don't want to be
// taken out of the app"): no Reel Lab board link; on the Mac the Coach opens in a panel inside the
// app (a bridge that takes only https://claude.ai/ pages); off the Mac it opens claude.ai, said
// clearly; Instagram only as a fallback when the in-app player doesn't load. And deleting briefs
// ("i should be able to delete them"). Made-up data only (the repo is public).
const TODAY = "2026-12-15";
const CLAUDE = "https://claude.ai/project/pretend-reel-lab";

const lab = (p: Partial<ReelLabSnapshot> = {}): ReelLabSnapshot => ({
  id: "reellab", kind: "reellab", createdAt: TODAY, importedAt: TODAY, exportedAt: "2026-12-15T07:00:00Z", picks: [],
  boardUrl: CLAUDE,
  briefs: [
    { id: "I-901", title: "Pretend lamp build", status: "scripted", concept: "A pretend lamp." },
    { id: "I-902", title: "Pretend tiny phone", status: "idea" },
  ],
  library: [{ code: "PRETEND01", account: "@pretend_maker", premise: "Pretend tiny phone game", collection: "making", saved: 0 }],
  ...p,
});

const user = () => userEvent.setup({ advanceTimers: () => undefined });

/** The Mac app with the Claude panel bridge. */
function onMac() {
  const postMessage = vi.fn(async (m: { url?: unknown }) => {
    if (typeof m.url === "string" && isClaudeUrl(m.url)) return { opened: true };
    throw new Error("not allowed");
  });
  (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { esmeworldOpenPanel: { postMessage } } };
  return postMessage;
}

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.content.clear(), db.syncMeta.clear(), db.pending.clear()]);
  forgetMacReels();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  delete (window as unknown as { webkit?: unknown }).webkit;
});

describe("isClaudeUrl: only https://claude.ai/ pages go to the panel", () => {
  it.each([CLAUDE, "https://claude.ai/", "https://claude.ai/new?q=1"])("%s is one", (u) => expect(isClaudeUrl(u)).toBe(true));
  it.each([
    "http://claude.ai/", "https://claude.ai.example.com/", "https://www.claude.ai/", "https://example.com/?claude.ai", "https://user@claude.ai/",
    "https://claude.ai:8443/", "javascript:alert(1)", "esmeworld://app/", "not a link", "",
  ])("%s is not", (u) => expect(isClaudeUrl(u)).toBe(false));
});

describe("the Coach and Generate ideas", () => {
  it("on the Mac: buttons that open the Coach in the app's panel (never a link out)", async () => {
    await db.content.put(lab());
    const post = onMac();
    renderApp("/area/content?tab=coach", TODAY);
    const coach = await screen.findByRole("button", { name: "Open the Coach" });
    await user().click(coach);
    expect(post).toHaveBeenCalledWith({ url: CLAUDE });
    await user().click(screen.getByRole("button", { name: "Generate ideas" }));
    expect(post).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("link", { name: /claude\.ai/ })).toBeNull();
    expect(screen.getByText(/open in a panel beside this page/)).toBeInTheDocument();
  });

  it("off the Mac: links to claude.ai, labelled so (it opens in the browser)", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=coach", TODAY);
    const coach = await screen.findByRole("link", { name: "Open the Coach on claude.ai" });
    expect(coach).toHaveAttribute("href", CLAUDE);
    expect(coach).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("link", { name: "Generate ideas on claude.ai" })).toHaveAttribute("href", CLAUDE);
    expect(screen.getByText(/open claude\.ai in your browser/)).toBeInTheDocument();
  });

  it("on the Mac with a board address that isn't claude.ai: a link, never the panel", async () => {
    await db.content.put(lab({ boardUrl: "https://example.com/pretend-board" }));
    const post = onMac();
    renderApp("/area/content?tab=coach", TODAY);
    expect(await screen.findByRole("link", { name: "Open the Coach on claude.ai" })).toHaveAttribute("href", "https://example.com/pretend-board");
    expect(post).not.toHaveBeenCalled();
  });

  it("Results' What's working for me? asks the Coach in the panel on the Mac", async () => {
    await db.content.put(lab());
    await db.content.put({ id: "c-1", kind: "card", status: "on", title: "Pretend posted", stage: "posted", postedOn: "2026-12-10", views: 100, createdAt: TODAY } as ContentCard);
    const post = onMac();
    renderApp("/area/content?tab=board&view=results", TODAY);
    await user().click(await screen.findByRole("button", { name: /What's working for me\?/ }));
    expect(post).toHaveBeenCalledWith({ url: CLAUDE });
  });
});

describe("no Reel Lab board link", () => {
  it("the Reel library's header has the import and the Coach, no board link", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=reellab", TODAY);
    await screen.findByRole("list", { name: "Reel library" });
    expect(screen.queryByRole("link", { name: /Reel Lab board/ })).toBeNull();
    expect(screen.queryByText(/Reel Lab board/)).toBeNull();
  });

  it("a card made from a brief says so, with no board link", async () => {
    await db.content.put(lab());
    await db.content.put({ id: "c-1", kind: "card", status: "on", title: "Pretend lamp build", stage: "idea", from: { kind: "brief", ref: "I-901" }, createdAt: TODAY } as ContentCard);
    renderApp("/area/content?tab=board&open=c-1", TODAY);
    const panel = await screen.findByRole("complementary", { name: "Pretend lamp build" });
    expect(panel).toHaveTextContent("From Reel Lab brief I-901");
    expect(within(panel).queryByRole("link", { name: /Reel Lab board/ })).toBeNull();
  });
});

describe("the in-app player: Open on Instagram only when it doesn't load", () => {
  it("no Instagram link while it loads; a small one after the timeout", async () => {
    vi.useFakeTimers();
    render(<WatchButton code="PRETEND01" title="Pretend reel" />);
    act(() => screen.getByRole("button", { name: "Watch: Pretend reel" }).click());
    const dlg = screen.getByRole("dialog", { name: "Instagram reel: Pretend reel" });
    expect(within(dlg).getByTitle("Instagram reel: Pretend reel")).toHaveAttribute("src", "https://www.instagram.com/reel/PRETEND01/embed/");
    expect(within(dlg).queryByRole("link", { name: /Instagram/ })).toBeNull();
    act(() => vi.advanceTimersByTime(EMBED_TIMEOUT_MS + 10));
    const link = within(dlg).getByRole("link", { name: /Open on Instagram/ });
    expect(link).toHaveAttribute("href", "https://www.instagram.com/reel/PRETEND01/");
    expect(dlg).toHaveTextContent(/didn't load/);
  });

  it("once Instagram's player speaks (it loaded), no fallback link", async () => {
    vi.useFakeTimers();
    render(<WatchButton code="PRETEND01" title="Pretend reel" />);
    act(() => screen.getByRole("button", { name: "Watch: Pretend reel" }).click());
    const frame = screen.getByTitle("Instagram reel: Pretend reel") as HTMLIFrameElement;
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { origin: "https://www.instagram.com", source: frame.contentWindow, data: '{"type":"MEASURE"}' }));
    });
    act(() => vi.advanceTimersByTime(EMBED_TIMEOUT_MS + 10));
    expect(screen.queryByRole("link", { name: /Open on Instagram/ })).toBeNull();
  });

  it("a message from somewhere else doesn't count as loaded", async () => {
    vi.useFakeTimers();
    render(<WatchButton code="PRETEND01" title="Pretend reel" />);
    act(() => screen.getByRole("button", { name: "Watch: Pretend reel" }).click());
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { origin: "https://example.com", data: "MEASURE" }));
    });
    act(() => vi.advanceTimersByTime(EMBED_TIMEOUT_MS + 10));
    expect(screen.getByRole("link", { name: /Open on Instagram/ })).toBeInTheDocument();
  });
});

describe("deleting briefs (Video plans)", () => {
  const exportFile = (exportedAt: string) => ({
    format: "esmeworld-reellab", version: 1, exportedAt, boardUrl: CLAUDE,
    briefs: [{ id: "I-901", title: "Pretend lamp build", status: "scripted" }, { id: "I-902", title: "Pretend tiny phone", status: "idea" }],
    picks: [],
  });

  it("the section explains itself; Delete takes two taps; the brief goes to the Bin and Restore brings it back", async () => {
    await db.content.put(lab());
    const app = renderApp("/area/content?tab=reellab", TODAY);
    expect(await screen.findByRole("heading", { name: "Video plans (briefs from Reel Lab)" })).toBeInTheDocument();
    expect(screen.getByText("Full written plans for a single video. Make one a card to put it on your Board.")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Video plans (briefs from Reel Lab)" });
    const del = within(list).getByRole("button", { name: "Delete brief: Pretend lamp build" });
    await user().click(del);
    // First tap only asks.
    expect(within(list).getByText("Pretend lamp build")).toBeInTheDocument();
    await user().click(within(list).getByRole("button", { name: "Tap again to delete: Pretend lamp build" }));
    await waitFor(() => expect(within(list).queryByText("Pretend lamp build")).toBeNull());
    expect(within(list).getByText("Pretend tiny phone")).toBeInTheDocument();
    app.unmount();

    renderApp("/bin", TODAY);
    const bin = await screen.findByRole("list", { name: "In the bin" });
    expect(within(bin).getByText("Pretend lamp build")).toBeInTheDocument();
    expect(within(bin).getByText("Content brief")).toBeInTheDocument();
    await user().click(within(bin).getByRole("button", { name: "Restore: Pretend lamp build" }));
    expect(await screen.findByText("The bin is empty.")).toBeInTheDocument();
    expect(await db.content.get("brief-I-901")).toMatchObject({ status: "on" });
  });

  it("a deleted brief stays gone after a new import, and the import's count leaves it out", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=reellab", TODAY);
    const list = await screen.findByRole("list", { name: "Video plans (briefs from Reel Lab)" });
    await user().click(within(list).getByRole("button", { name: "Delete brief: Pretend lamp build" }));
    await user().click(within(list).getByRole("button", { name: "Tap again to delete: Pretend lamp build" }));
    await waitFor(() => expect(within(list).queryByText("Pretend lamp build")).toBeNull());
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user().upload(input, new File([JSON.stringify(exportFile("2026-12-15T09:00:00Z"))], "e.json", { type: "application/json" }));
    expect(await screen.findByText(/Imported 1 brief and 0 starred reels/)).toBeInTheDocument();
    const after = screen.getByRole("list", { name: "Video plans (briefs from Reel Lab)" });
    expect(within(after).queryByText("Pretend lamp build")).toBeNull();
    expect(within(after).getByText("Pretend tiny phone")).toBeInTheDocument();
  });

  it("deleting a brief that is already a card keeps the card on the Board", async () => {
    await db.content.put(lab());
    await db.content.put({ id: "c-1", kind: "card", status: "on", title: "Pretend lamp build", stage: "scripted", from: { kind: "brief", ref: "I-901" }, createdAt: TODAY } as ContentCard);
    renderApp("/area/content?tab=reellab", TODAY);
    const list = await screen.findByRole("list", { name: "Video plans (briefs from Reel Lab)" });
    await user().click(within(list).getByRole("button", { name: "Delete brief: Pretend lamp build" }));
    await user().click(within(list).getByRole("button", { name: "Tap again to delete: Pretend lamp build" }));
    await waitFor(() => expect(within(list).queryByText("Pretend lamp build")).toBeNull());
    expect(await db.content.get("c-1")).toMatchObject({ status: "on", title: "Pretend lamp build" });
  });
});
