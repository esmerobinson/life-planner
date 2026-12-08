import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadChapter, type Chapter } from "../../portuguese/content";
import { cardId, type PtCardRow } from "../../portuguese/rows";

vi.mock("../../data/portugueseRepo", () => ({
  saveCard: vi.fn(async () => {}),
  unsaveCard: vi.fn(async () => {}),
  flagEntry: vi.fn(async () => {}),
}));
const occ = vi.hoisted(() => ({ map: {} as Record<string, [number, number][]>, grammarFails: false }));
vi.mock("../../portuguese/content", async (orig) => {
  const real = await orig<typeof import("../../portuguese/content")>();
  return { ...real, loadGrammar: async () => (occ.grammarFails ? Promise.reject(new Error("boom")) : real.loadGrammar()), occurrencesOf: async (k: string) => occ.map[k] ?? (await real.occurrencesOf(k)) };
});

import * as repo from "../../data/portugueseRepo";
import { DetailsPanel } from "./DetailsPanel";
import type { Pick } from "./Reader";

let chapter: Chapter;
beforeEach(async () => {
  vi.clearAllMocks();
  occ.map = {};
  occ.grammarFails = false;
  chapter = (await loadChapter(2))!;
});

const pick = (over: Partial<Pick> = {}): Pick => ({ key: "põem#put", phrase: false, text: "põem", para: 0, why: "põem", ...over });
const setup = (p: Pick | null, over: { cards?: PtCardRow[]; unlockedUpTo?: number } = {}) => {
  const onClear = vi.fn();
  const r = render(<DetailsPanel pick={p} chapter={chapter} unlockedUpTo={over.unlockedUpTo ?? 2} cards={over.cards ?? []} onClear={onClear} />);
  return { ...r, onClear };
};

describe("<DetailsPanel> word", () => {
  it("teaches a verb: why, usage, three examples", async () => {
    setup(pick());
    expect(await screen.findByText("How it's used")).toBeTruthy();
    expect(screen.getByText(/Why this form here/)).toBeTruthy();
    expect(screen.getByText(new RegExp(chapter.why["põem"].slice(0, 25)))).toBeTruthy();
    expect(screen.getByText("Examples")).toBeTruthy();
    expect(screen.getByText("Onde você pôs a chave?")).toBeTruthy();
    expect(screen.getByText("Ela põe a mesa todo dia.")).toBeTruthy();
    expect(document.querySelectorAll(".pt-ex").length).toBe(3);
  });

  it("Conjugation is hard saves a conjugation card", async () => {
    setup(pick());
    fireEvent.click(await screen.findByRole("button", { name: "Conjugation is hard" }));
    expect(repo.saveCard).toHaveBeenCalledWith("conjugation", "põem#put", 2, 0, expect.anything());
  });

  it("modern line sections", async () => {
    setup(pick({ key: "vexa#embarrasses", text: "vexa", why: "vexa" }));
    expect(await screen.findByText("This line in Brazilian Portuguese today")).toBeTruthy();
    expect(screen.getByText("How it works")).toBeTruthy();
    expect(screen.getByText("Where the old word survives")).toBeTruthy();
  });

  it("Appears in lists unlocked chapters and counts later ones", async () => {
    occ.map["põem#put"] = [[1, 1], [2, 1], [4, 0], [5, 3]];
    setup(pick(), { unlockedUpTo: 2 });
    expect(await screen.findByText(/ch 2 ¶2/)).toBeTruthy();
    expect(screen.getByText(/ch 1 ¶2/)).toBeTruthy();
    expect(screen.getByText("…and 2 more times later in the book")).toBeTruthy();
  });

  it("no later line when none are later", async () => {
    occ.map["põem#put"] = [[2, 0]];
    setup(pick());
    await screen.findByText(/ch 2 ¶1/);
    expect(screen.queryByText(/later in the book/)).toBeNull();
  });

  it("Save to Vocab saves, shows Saved, and unsaves", async () => {
    const { rerender } = setup(pick({ key: "agora#now", text: "Agora", why: undefined }));
    fireEvent.click(await screen.findByRole("button", { name: "Save to Vocab" }));
    expect(repo.saveCard).toHaveBeenCalledWith("vocab", "agora#now", 2, 0, expect.anything());
    const row = { id: cardId("vocab", "agora#now"), kind: "vocab", ref: "agora#now", chapter: 2, para: 0, savedAt: 1 } as PtCardRow;
    rerender(<DetailsPanel pick={pick({ key: "agora#now", text: "Agora" })} chapter={chapter} unlockedUpTo={2} cards={[row]} onClear={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Saved ✓" }));
    expect(repo.unsaveCard).toHaveBeenCalledWith("vocab", "agora#now");
  });

  it("a card saved under a phase 1 key (põem#put) shows as saved on the põem token, and unsaving removes that card", async () => {
    const token = chapter.paragraphs[0].tokens.find((t) => t[0] === "põem")!;
    expect(token[1]).toBe("pôr#put");
    const vocab = { id: cardId("vocab", "põem#put"), kind: "vocab", ref: "põem#put", chapter: 2, para: 0, savedAt: 1 } as PtCardRow;
    const conj = { id: cardId("conjugation", "põem#put"), kind: "conjugation", ref: "põem#put", chapter: 2, para: 0, savedAt: 1 } as PtCardRow;
    setup(pick({ key: token[1]! }), { cards: [vocab, conj] });
    expect(await screen.findByRole("button", { name: "Saved ✓" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Flagged ✓" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Saved ✓" }));
    await waitFor(() => expect(repo.unsaveCard).toHaveBeenCalledWith("vocab", "põem#put"));
    fireEvent.click(screen.getByRole("button", { name: "Flagged ✓" }));
    await waitFor(() => expect(repo.unsaveCard).toHaveBeenCalledWith("conjugation", "põem#put"));
    expect(repo.saveCard).not.toHaveBeenCalled();
  });

  it("a removed card is not saved; phrases say Turns of phrase", async () => {
    const row = { id: cardId("phrase", "a-pena-na-mão#phrase"), kind: "phrase", ref: "a-pena-na-mão#phrase", chapter: 2, para: 0, savedAt: 1, removed: true } as PtCardRow;
    setup(pick({ key: "a-pena-na-mão#phrase", phrase: true, text: "a pena na mão", why: undefined }), { cards: [row] });
    fireEvent.click(await screen.findByRole("button", { name: "Save to Turns of phrase" }));
    expect(repo.saveCard).toHaveBeenCalledWith("phrase", "a-pena-na-mão#phrase", 2, 0, "a pena na mão");
  });

  it("This looks wrong opens a note box and flags", async () => {
    setup(pick());
    fireEvent.click(await screen.findByRole("button", { name: "This looks wrong" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "wrong gloss" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(repo.flagEntry).toHaveBeenCalledWith("põem#put", 2, 0, "wrong gloss"));
  });

  it("a failed save shows the calm message and the label stays", async () => {
    vi.mocked(repo.saveCard).mockRejectedValueOnce(new Error("dexie"));
    setup(pick({ key: "agora#now", text: "Agora", why: undefined }));
    fireEvent.click(await screen.findByRole("button", { name: "Save to Vocab" }));
    expect(await screen.findByText("That did not save. Try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save to Vocab" })).toBeTruthy();
  });

  it("a failed flag keeps the box open and the note intact", async () => {
    vi.mocked(repo.flagEntry).mockRejectedValueOnce(new Error("dexie"));
    setup(pick());
    fireEvent.click(await screen.findByRole("button", { name: "This looks wrong" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "wrong gloss" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect(await screen.findByText("That did not save. Try again.")).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("wrong gloss");
  });

  it("a failed save message does not follow her to another word", async () => {
    vi.mocked(repo.saveCard).mockRejectedValueOnce(new Error("dexie"));
    const { rerender } = setup(pick({ key: "agora#now", text: "Agora", why: undefined }));
    fireEvent.click(await screen.findByRole("button", { name: "Save to Vocab" }));
    expect(await screen.findByText("That did not save. Try again.")).toBeTruthy();
    rerender(<DetailsPanel pick={pick()} chapter={chapter} unlockedUpTo={2} cards={[]} onClear={() => {}} />);
    await screen.findByText("How it's used");
    expect(screen.queryByText("That did not save. Try again.")).toBeNull();
  });

  it("no Appears in line when there are no occurrences at all", async () => {
    occ.map["põem#put"] = [];
    setup(pick());
    await screen.findByText("How it's used");
    expect(screen.queryByText("Appears in")).toBeNull();
  });

  it("an entry that fails to load shows the calm message", async () => {
    setup(pick({ key: "nope#nothing", text: "nope", why: undefined }));
    expect(await screen.findByText("We couldn't load this word.")).toBeTruthy();
  });
});

describe("<DetailsPanel> a word inside a turn of phrase", () => {
  it("links to the phrase, and the link opens the phrase", async () => {
    const onPick = vi.fn();
    const p = pick({ key: "dom#dom", text: "Dom", why: undefined, inPhrase: { key: "dom-casmurro#phrase", text: "Dom Casmurro" } });
    render(<DetailsPanel pick={p} chapter={chapter} unlockedUpTo={2} cards={[]} onClear={() => {}} onPick={onPick} />);
    fireEvent.click(await screen.findByRole("button", { name: /Part of the phrase “Dom Casmurro”/ }));
    expect(onPick).toHaveBeenCalledWith({ key: "dom-casmurro#phrase", phrase: true, text: "Dom Casmurro", para: 0 });
  });

  it("shows no phrase link for a word that is not in a phrase", async () => {
    setup(pick());
    await screen.findByText("How it's used");
    expect(screen.queryByRole("button", { name: /Part of the phrase/ })).toBeNull();
  });
});

describe("<DetailsPanel> grammar cards", () => {
  it("shows one card per chapter grammar point with one-line bullets", async () => {
    setup(null);
    expect(screen.getByText("Grammar in this chapter")).toBeTruthy();
    expect(await screen.findAllByText("IN ONE LINE")).toHaveLength(chapter.grammar.length);
    expect(document.querySelector(".pt-gcard li b")).toBeTruthy();
  });

  it("a grammar load failure shows the calm message", async () => {
    occ.grammarFails = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    setup(null);
    expect(await screen.findByText("Your data could not be read. Reload to try again.")).toBeTruthy();
  });

  it("Learn more reveals the full card and Save to Grammar saves", async () => {
    setup(null);
    const more = (await screen.findAllByRole("button", { name: /Learn more/ }))[0];
    expect(screen.queryByText("WHAT IT IS")).toBeNull();
    fireEvent.click(more);
    for (const t of ["WHAT IT IS", "HOW TO BUILD IT", "IN THIS CHAPTER", "HOW BRAZILIANS SAY IT TODAY", "EXAMPLES", "WATCH OUT"]) {
      expect(screen.getAllByText(t).length).toBe(1);
    }
    expect(document.querySelector(".pt-gcard .pt-here b")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Save to Grammar" })[0]);
    expect(repo.saveCard).toHaveBeenCalledWith("grammar", chapter.grammar[0].id, 2, 0, undefined);
  });
});
