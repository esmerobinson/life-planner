import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../../data/db";
import type { ReelLabSnapshot } from "../../domain/content";
import { renderApp } from "../../test/renderApp";
import { forgetMacInspo } from "./style/useMacInspo";

// The Content area's Style tab (10 Dec 2026): her style board from the Reel Lab import (it syncs),
// and the moodboard's pictures from the Mac app. Made-up data only (the repo is public).
const TODAY = "2026-12-01";

const STYLE = {
  updated: "2026-01-01",
  name: "Pretend look",
  line: "A pretend line",
  why: "Pretend why",
  palette: [
    { name: "Pretend red", hex: "#AA0000", role: "Pretend role" },
    { name: "Pretend bad", hex: "red; background: url(x)" },
  ],
  type: [{ use: "Pretend titles", font: "Pretend Font", css: "'Pretend Font', serif", why: "Pretend type why" }],
  motifs: ["pretend motif"],
  materials: ["pretend paper"],
  light: ["pretend dusk"],
  apply: [{ where: "Pretend cover", how: "Pretend how" }],
  creators: [{ handle: "@made_up", take: "Pretend take", leave: "Pretend leave" }],
  dont: ["pretend don't"],
  next: ["pretend next"],
};

const lab = (p: Partial<ReelLabSnapshot> = {}): ReelLabSnapshot => ({
  id: "reellab", kind: "reellab", createdAt: TODAY, importedAt: TODAY, exportedAt: "2026-12-01T10:00:00Z", briefs: [], picks: [], style: STYLE, ...p,
});

const INSPO = {
  version: 1,
  exportedAt: "2026-12-01T10:00:00Z",
  pins: [
    { id: "p1", file: "pin_1.jpg", board: "Pretend board", link: "https://www.pinterest.com/pin/1/", mood: true },
    { id: "p2", file: "pin_2.png", board: "Pretend board", link: "https://www.pinterest.com/pin/2/", mood: false },
    { id: "p3", file: "pin_3.webp", board: "Other board", mood: true },
  ],
};

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.content.clear(), db.syncMeta.clear(), db.pending.clear()]);
  forgetMacInspo();
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as unknown as { webkit?: unknown }).webkit;
});

/** The Mac app's Reel Lab bridge, and what it serves for inspo.json (null: 404). */
function onMac(inspo: unknown = INSPO, handler = "esmeworldReelLab") {
  const chooseRoot = vi.fn(async () => ({ root: "~/Pretend" }));
  (window as unknown as { webkit: unknown }).webkit = {
    messageHandlers: {
      [handler]: {
        postMessage: async (m: { action: string }) =>
          m.action === "status" ? { root: "~/Pretend", found: true, exportedAt: "2026-12-01T10:00:00Z" } : chooseRoot(),
      },
    },
  };
  const fetcher = vi.fn(async (url: string) =>
    url === "/reel-lab-files/inspo.json" && inspo !== null ? new Response(JSON.stringify(inspo), { status: 200 }) : new Response("no", { status: 404 }),
  );
  vi.stubGlobal("fetch", fetcher);
  return { chooseRoot, fetcher };
}

describe("the Style tab", () => {
  it("is the Content area's fifth tab, in the URL", async () => {
    renderApp("/area/content", TODAY);
    const tabs = await screen.findByRole("tablist", { name: "Content" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Board & to-dos", "Reel Lab", "Posting schedule", "Creator advice", "Style"]);
    await userEvent.setup().click(within(tabs).getByRole("tab", { name: "Style" }));
    expect(await screen.findByRole("region", { name: "Moodboard" })).toBeInTheDocument();
  });

  it("renders her style board: name, line, palette swatches (a bad colour never used), type names, lists, tables, don'ts", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=style", TODAY);
    const board = await screen.findByRole("region", { name: "Pretend look" });
    expect(board).toHaveTextContent("A pretend line");
    expect(board).toHaveTextContent("Pretend why");

    const palette = within(board).getByRole("list", { name: "Palette" });
    const swatches = within(palette).getAllByRole("listitem");
    expect(swatches).toHaveLength(2);
    expect(swatches[0]).toHaveTextContent("Pretend red");
    expect(swatches[0]).toHaveTextContent("#aa0000");
    expect(swatches[0]).toHaveTextContent("Pretend role");
    expect((swatches[0].querySelector(".content-swatch-chip") as HTMLElement).style.backgroundColor).toBe("rgb(170, 0, 0)");
    expect(swatches[1]).toHaveTextContent("Pretend bad");
    expect(swatches[1]).not.toHaveTextContent("url(");
    expect((swatches[1].querySelector(".content-swatch-chip") as HTMLElement).style.backgroundColor).toBe("");

    const type = within(board).getByRole("region", { name: "Type" });
    expect(type).toHaveTextContent("Pretend Font");
    expect(type).toHaveTextContent("Pretend titles");
    expect(type).toHaveTextContent("Pretend type why");
    expect(type).toHaveTextContent(/doesn't load fonts/);
    // The font is named, never loaded or applied.
    expect(type.innerHTML).not.toContain("font-family");
    expect(document.querySelector('link[href*="fonts.googleapis"]')).toBeNull();

    expect(within(board).getByRole("list", { name: "Motifs" })).toHaveTextContent("pretend motif");
    expect(within(board).getByRole("list", { name: "Materials" })).toHaveTextContent("pretend paper");
    expect(within(board).getByRole("list", { name: "Light" })).toHaveTextContent("pretend dusk");
    const where = within(board).getByRole("table", { name: "Where it goes" });
    expect(within(where).getByRole("row", { name: /Pretend cover/ })).toHaveTextContent("Pretend how");
    const creators = within(board).getByRole("table", { name: "Creators" });
    expect(within(creators).getByRole("row", { name: /@made_up/ })).toHaveTextContent("Pretend takePretend leave");
    expect(within(board).getByRole("list", { name: "Don'ts" })).toHaveTextContent("pretend don't");
    expect(within(board).getByRole("list", { name: "Next" })).toHaveTextContent("pretend next");
  });

  it("no style board yet (or one it can't read): says how to get one, never breaks", async () => {
    renderApp("/area/content?tab=style", TODAY);
    expect(await screen.findByText(/No style board yet/)).toBeInTheDocument();
  });

  it("a style it can't read shows the same note", async () => {
    await db.content.put(lab({ style: { palette: "no" } }));
    renderApp("/area/content?tab=style", TODAY);
    expect(await screen.findByText(/No style board yet/)).toBeInTheDocument();
  });
});

describe("the Moodboard", () => {
  it("off the Mac: 'Open on your Mac for pictures', no pictures", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=style", TODAY);
    const mood = await screen.findByRole("region", { name: "Moodboard" });
    expect(await within(mood).findByText("Open on your Mac for pictures.")).toBeInTheDocument();
    expect(mood.querySelectorAll("img")).toHaveLength(0);
  });

  it("on the Mac: a collage of the mood pins, then every pin; each opens its Pinterest link (https only)", async () => {
    const { fetcher } = onMac();
    renderApp("/area/content?tab=style", TODAY);
    const collage = await screen.findByRole("list", { name: "Mood pins" });
    const moodPics = collage.querySelectorAll("img");
    expect([...moodPics].map((i) => i.getAttribute("src"))).toEqual(["/reel-lab-files/inspo/pin_1.jpg", "/reel-lab-files/inspo/pin_3.webp"]);
    const link = within(collage).getByRole("link", { name: /Pretend board/ });
    expect(link).toHaveAttribute("href", "https://www.pinterest.com/pin/1/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
    // A pin with no link is a picture, not a link.
    expect(within(collage).getAllByRole("link")).toHaveLength(1);
    const all = screen.getByRole("list", { name: "All pins" });
    expect(all.querySelectorAll("img")).toHaveLength(3);
    expect(screen.queryByText("Open on your Mac for pictures.")).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledWith("/reel-lab-files/inspo.json", expect.anything());
  });

  it("on the Mac with no inspo.json: a note and Choose folder", async () => {
    const { chooseRoot } = onMac(null);
    renderApp("/area/content?tab=style", TODAY);
    expect(await screen.findByText(/No moodboard pictures found in ~\/Pretend/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Choose folder" }));
    await waitFor(() => expect(chooseRoot).toHaveBeenCalled());
  });

  it("an older Mac build says to update the Mac app", async () => {
    onMac(INSPO, "esmeworldFiles");
    renderApp("/area/content?tab=style", TODAY);
    expect(await screen.findByText("Update the Mac app for pictures.")).toBeInTheDocument();
  });
});
