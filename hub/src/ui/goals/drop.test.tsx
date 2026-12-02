// Fix round 3: the Goals page measures its real layout and drops parts in the design's order until
// they fit. jsdom has no layout, so these tests stand in a small model of the heights the CSS gives
// each part (what the browser run checks for real).
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../data/db";
import { createGoal, createItem, setFocusOrder, setSetupDone } from "../../data/repo";
import { GoalsPage, resetSetupOffer } from "../GoalsPage";

const TODAY = "2026-11-25";
const proto = HTMLElement.prototype;
const saved = {
  ch: Object.getOwnPropertyDescriptor(proto, "clientHeight"),
  sh: Object.getOwnPropertyDescriptor(proto, "scrollHeight"),
  rect: proto.getBoundingClientRect,
};

/** The card's parts, their heights, and the drop step that hides them (the CSS in goalsV2.css). */
const PARTS: [string, number, (d: number) => number][] = [
  [".gv2-drop-chips", 24, (d) => (d >= 3 ? 0 : 24)],
  [".gv2-drop-overall", 34, (d) => (d >= 4 ? 0 : 34)],
  [".gv2-checkpoint", 20, (d) => (d >= 4 ? 0 : 20)],
  [".gv2-ifthen", 36, (d) => (d >= 5 ? 0 : d >= 1 ? 18 : 36)],
  [".gv2-feed", 60, (d) => (d >= 6 ? 0 : 60)],
];
const dropOf = (el: Element) => Number(el.closest(".gv2-card")?.getAttribute("data-drop") ?? 0);

function model(cardHeight: number, mainHeightFor: (gv2: Element) => number) {
  Object.defineProperty(proto, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      if (this.classList.contains("gv2-card")) return cardHeight;
      if (this.classList.contains("gv2-body")) return cardHeight - 50;
      if (this.classList.contains("gv2-main")) return mainHeightFor(this.closest(".gv2")!);
      if (this.classList.contains("gv2-feed-lines")) return 40;
      return 0;
    },
  });
  Object.defineProperty(proto, "scrollHeight", {
    configurable: true,
    get(this: HTMLElement) {
      if (this.classList.contains("gv2-body")) {
        const d = dropOf(this);
        return 30 + PARTS.reduce((n, [sel, , h]) => n + (this.querySelector(sel) ? h(d) : 0), 0);
      }
      return (saved.sh?.get?.call(this) as number) ?? 0;
    },
  });
  proto.getBoundingClientRect = function (this: HTMLElement) {
    const box = (top: number, bottom: number) => ({ top, bottom, height: bottom - top, left: 0, right: 100, width: 100, x: 0, y: top, toJSON() {} }) as DOMRect;
    if (this.classList.contains("gv2-card")) return box(0, cardHeight);
    if (this.classList.contains("gv2-status")) return box(50, 80);
    if (this.classList.contains("gv2-main")) return box(0, mainHeightFor(this.closest(".gv2")!));
    return box(0, 0);
  };
}

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.prefs.clear()]);
  await setSetupDone(TODAY);
  resetSetupOffer();
});
afterEach(() => {
  if (saved.ch) Object.defineProperty(proto, "clientHeight", saved.ch);
  if (saved.sh) Object.defineProperty(proto, "scrollHeight", saved.sh);
  proto.getBoundingClientRect = saved.rect;
});

async function world() {
  const g = await createGoal(
    { title: "Pretend gardener", areaId: "art", kind: "finite", deadline: "2028-04-19", dreamId: "d", ifThen: [{ id: "p", if: "a", then: "b" }],
      checkpoints: [{ id: "c", by: "2028-01-31", target: 3 }] },
    TODAY,
  );
  await createItem({ kind: "task", title: "Pretend step", areaId: "art", priority: 2, goalId: g.id }, TODAY);
  await createGoal({ title: "Pretend other", areaId: "mind", kind: "practice" }, TODAY);
  await setFocusOrder([g.id]);
}

const renderPage = () => render(<MemoryRouter><GoalsPage today={TODAY} /></MemoryRouter>);

describe("a focus card drops parts in the design's order, only as far as it must", () => {
  it("a 200px card: if-then to one line, checkpoint to a chip, the chips row, then Overall and the checkpoint; What feeds it stays", async () => {
    model(200, () => 600);
    await world();
    renderPage();
    const card = await screen.findByRole("article", { name: "Pretend gardener" });
    await vi.waitFor(() => expect(card.getAttribute("data-drop")).toBe("4"));
    expect(card.className).toContain("d1 d2 d3 d4");
    expect(card.className).not.toContain("d5");
  });

  it("a tall card drops nothing (Part of: and the deadline chip stay)", async () => {
    model(400, () => 600);
    await world();
    renderPage();
    const card = await screen.findByRole("article", { name: "Pretend gardener" });
    await new Promise((r) => setTimeout(r, 30));
    expect(card.getAttribute("data-drop")).toBe("0");
  });
});

describe("the page squeezes only until every status line shows", () => {
  it("cards cut by the page: fold Other goals, then hide the headings, and stop there once they fit", async () => {
    // The main area is taller once the headings are hidden: then the card fits.
    model(400, (gv2) => (gv2.classList.contains("is-tight") ? 420 : 300));
    await world();
    const { container } = renderPage();
    await screen.findByRole("article", { name: "Pretend gardener" });
    const gv2 = container.querySelector(".gv2")!;
    await vi.waitFor(() => expect(gv2.className).toContain("is-tight"));
    expect(gv2.className).not.toContain("is-hidden-others");
    expect(screen.getByRole("button", { name: "Other goals (1)" })).toBeInTheDocument();
  });
});
