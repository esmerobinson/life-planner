import { render, screen, waitFor, within } from "@testing-library/react";
import { vi } from "vitest";
import { COLLECTION, STICKERS } from "./catalogue";
import type { FarmView } from "./FarmContext";
import { EMPTY_FARM } from "./state";

const view = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("./FarmContext", () => ({ useFarm: () => view.current }));
import { StickersPage } from "./StickersPage";

const writing10 = STICKERS.find((s) => s.rule.source === "todos:writing" && s.rule.at === 10)!;
const writing1 = STICKERS.find((s) => s.rule.source === "todos:writing" && s.rule.at === 1)!;

function make(over: Partial<FarmView> = {}): FarmView {
  const earned = [writing1.key, "cleared-mind"];
  return {
    loaded: true, today: "2026-12-03", state: { ...EMPTY_FARM, start: "2026-11-14" }, counters: new Map([["cleared:mind", 3]]),
    earned, earnedSet: new Set(earned), collected: 1, arrived: new Set(), awake: new Set(), unlocked: [], queue: [writing1.key],
    journalOpen: true, farmZones: [], setFarmZones: () => {}, glint: false, clearGlint: () => {},
    ensureStart: vi.fn(async () => {}), markSeen: vi.fn(async () => {}), place: async () => {}, markArrived: async () => {},
    setOutfit: async () => {}, setHidden: async () => {}, moveTo: async () => {},
    ...over,
  } as FarmView;
}

describe("the Stickers page", () => {
  it("shows the total, every sticker grouped by what it's for, and which are earned", async () => {
    const v = make();
    view.current = v;
    const { container } = render(<StickersPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Stickers" })).toBeInTheDocument();
    expect(screen.getByText(`1 of ${COLLECTION.length}`)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "To-dos" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Journal" })).toBeInTheDocument();
    expect(container.querySelectorAll(".sticker-cell")).toHaveLength(STICKERS.length);

    const got = container.querySelector(`[data-sticker="${writing1.key}"]`)!;
    expect(got).toHaveClass("is-earned");
    expect(within(got as HTMLElement).getByText("New")).toBeInTheDocument();
    const notYet = container.querySelector(`[data-sticker="${writing10.key}"]`)!;
    expect(notYet).not.toHaveClass("is-earned");
    expect(notYet.textContent).toContain("10 to-dos ticked off in Writing");
    // The sticker's own label says what it's for.
    expect(notYet.querySelector("svg")!.textContent).toContain("WRITING");
    expect(notYet.querySelector("svg")!.textContent).toContain("TO-DOS");

    // A repeatable sticker earned 3 times shows ×3.
    expect(within(container.querySelector('[data-sticker="cleared-mind"]') as HTMLElement).getByText("×3")).toBeInTheDocument();
    // Seeing a new sticker marks it seen, once.
    await waitFor(() => expect(v.markSeen).toHaveBeenCalledWith(writing1.key));
    expect(v.markSeen).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Journal stickers count once/)).toBeNull();
  });

  it("starts the counting on the first open, and says when the journal is locked here", () => {
    const v = make({ state: EMPTY_FARM, queue: [], journalOpen: false });
    view.current = v;
    render(<StickersPage />);
    expect(v.ensureStart).toHaveBeenCalled();
    expect(screen.getByText(/Journal stickers count once the Journal is open/)).toBeInTheDocument();
  });
});
