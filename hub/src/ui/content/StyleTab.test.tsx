import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../../data/db";
import type { ReelLabSnapshot } from "../../domain/content";
import { renderApp } from "../../test/renderApp";
import { forgetMacInspo } from "./style/useMacInspo";
import { resetInspoDb } from "./inspo/localInspo";

// The Content area's Style tab (10 Dec 2026): her style board from the Reel Lab import (it syncs),
// and (since the content studio, 10 Dec 2026) the moodboard in Study › Visual inspo, its pictures from the Mac app. Made-up data only (the repo is public).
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
  await resetInspoDb();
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
  it("is Guide's third sub-tab (after Direction, 15 Dec), in the URL; it links to the moodboard", async () => {
    await db.content.put(lab());
    renderApp("/area/content", TODAY);
    const spaces = await screen.findByRole("tablist", { name: "Content spaces" });
    await userEvent.setup().click(within(spaces).getByRole("tab", { name: "Guide" }));
    const subs = await screen.findByRole("tablist", { name: "Guide tabs" });
    expect(within(subs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Direction", "Creator advice", "Style", "Coach"]);
    await userEvent.setup().click(within(subs).getByRole("tab", { name: "Style" }));
    expect(await screen.findByRole("region", { name: "Pretend look" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Open the moodboard" }));
    expect(await screen.findByRole("region", { name: "Moodboard" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Visual inspo" })).toHaveAttribute("aria-selected", "true");
  });

  it("renders her style board: name, line, palette swatches (a bad colour never used), type with samples, lists, tables, don'ts", async () => {
    await db.content.put(lab({ style: { ...STYLE, type: [...STYLE.type, { use: "Pretend big", font: "UnifrakturMaguntia", why: "w" }] } }));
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
    expect(type).toHaveTextContent(/come with Esmeworld/);
    // Her file's CSS is never applied: a bundled font gets the app's own class, any other none.
    expect(type.innerHTML).not.toContain("font-family");
    expect(type.querySelectorAll(".cs-f-black")).toHaveLength(1);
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

describe("the Mac pins in Visual inspo (the moodboard's pictures)", () => {
  it("off the Mac: 'Open on your Mac for pictures', no pins", async () => {
    await db.content.put(lab());
    renderApp("/area/content?tab=inspo&inspo=mood", TODAY);
    const mood = await screen.findByRole("region", { name: "Moodboard" });
    expect(await screen.findByText("Open on your Mac for pictures.")).toBeInTheDocument();
    expect(mood.querySelectorAll("img")).toHaveLength(0);
    expect(mood).toHaveTextContent("Pretend look");
  });

  it("on the Mac: every pin on the wall (a link to its Pinterest page, https only); the mood pins on the moodboard", async () => {
    const { fetcher } = onMac();
    await db.content.put(lab());
    renderApp("/area/content?tab=inspo", TODAY);
    const wall = await screen.findByRole("list", { name: "Wall" });
    await waitFor(() => expect(wall.querySelectorAll("img")).toHaveLength(3));
    const link = within(wall).getByRole("link", { name: "Open pin 1 on Pinterest (Pretend board)" });
    expect(link).toHaveAttribute("href", "https://www.pinterest.com/pin/1/");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
    // A pin with no link is a picture, not a link.
    expect(within(wall).getAllByRole("link")).toHaveLength(2);
    expect(fetcher).toHaveBeenCalledWith("/reel-lab-files/inspo.json", expect.anything());
    await userEvent.setup().click(screen.getByRole("button", { name: "♥ Moodboard" }));
    const collage = await screen.findByRole("list", { name: "Mood pins" });
    expect([...collage.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual(["/reel-lab-files/inspo/pin_1.jpg", "/reel-lab-files/inspo/pin_3.webp"]);
  });

  it("a heart on a Mac pin puts it on the moodboard (kept on this device)", async () => {
    onMac();
    renderApp("/area/content?tab=inspo", TODAY);
    const heart = await screen.findByRole("button", { name: /Add to the moodboard: Pin 2/ });
    await userEvent.setup().click(heart);
    expect(await screen.findByRole("button", { name: /On the moodboard: Pin 2/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("on the Mac with no inspo.json: a note and Choose folder", async () => {
    const { chooseRoot } = onMac(null);
    renderApp("/area/content?tab=inspo", TODAY);
    expect(await screen.findByText(/No moodboard pictures found in ~\/Pretend/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Choose folder" }));
    await waitFor(() => expect(chooseRoot).toHaveBeenCalled());
  });

  it("an older Mac build says to update the Mac app", async () => {
    onMac(INSPO, "esmeworldFiles");
    renderApp("/area/content?tab=inspo", TODAY);
    expect(await screen.findByText("Update the Mac app for pictures.")).toBeInTheDocument();
  });
});
