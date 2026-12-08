import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadChapter, loadEntry, type Chapter } from "../../portuguese/content";
import { cardId, type PtCardRow } from "../../portuguese/rows";

vi.mock("../../data/portugueseRepo", () => ({
  saveCard: vi.fn(async () => {}),
  unsaveCard: vi.fn(async () => {}),
  flagEntry: vi.fn(async () => {}),
}));

import * as repo from "../../data/portugueseRepo";
import { Reader } from "./Reader";
import { SelectionTranslate } from "./SelectionTranslate";
import { TranslationCard } from "./TranslationCard";

let chapter: Chapter;
beforeEach(async () => {
  vi.clearAllMocks();
  window.getSelection()?.removeAllRanges();
  chapter = (await loadChapter(2))!;
});

function Harness({ onShow }: { onShow: (r: never) => void }) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <div ref={root}>
      <Reader chapter={chapter} selected={null} onPick={() => {}} onFinished={() => {}} finished={false} />
      <SelectionTranslate root={root} chapter={chapter} onShow={onShow as never} />
    </div>
  );
}

const textPoint = (host: Element, offset: number): [Node, number] => {
  const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  let left = offset;
  while ((n = w.nextNode())) {
    const len = n.textContent!.length;
    if (left <= len) return [n, left];
    left -= len;
  }
  throw new Error("offset out of range");
};

/** Select the first occurrence of `text` inside paragraph `para` (0-based); with endPara, run on into that paragraph. */
function select(para: number, text: string, endPara = para) {
  const texts = document.querySelectorAll(".pt-text");
  const el = texts[para]!;
  const i = el.textContent!.indexOf(text);
  expect(i).toBeGreaterThanOrEqual(0);
  const range = document.createRange();
  const [sn, so] = textPoint(el, i);
  range.setStart(sn, so);
  const [en, eo] = endPara === para ? textPoint(el, i + text.length) : textPoint(texts[endPara]!, 5);
  range.setEnd(en, eo);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  act(() => {
    document.dispatchEvent(new Event("selectionchange"));
  });
}

describe("<SelectionTranslate>", () => {
  it("a phrase selection passes its phraseKey", async () => {
    const onShow = vi.fn();
    render(<Harness onShow={onShow} />);
    select(1, "de espaço a espaço");
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    await waitFor(() => expect(onShow).toHaveBeenCalled());
    const r = onShow.mock.calls[0]![0];
    expect(r.phraseKey).toBe("de-espaço-a-espaço#phrase");
    expect(r.quote).toBe("de espaço a espaço");
    expect(r.para).toBe(1);
    expect(r.en).toBe(chapter.paragraphs[1]!.en);
  });

  it("two plain words give both glosses and the paragraph's English", async () => {
    const onShow = vi.fn();
    render(<Harness onShow={onShow} />);
    select(1, "grandes pássaros");
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    await waitFor(() => expect(onShow).toHaveBeenCalled());
    const r = onShow.mock.calls[0]![0];
    expect(r.phraseKey).toBeUndefined();
    const g = (await loadEntry("grandes#large"))!.gloss;
    const p = (await loadEntry("pássaros#birds"))!.gloss;
    expect(r.words).toEqual([
      { text: "grandes", gloss: g },
      { text: "pássaros", gloss: p },
    ]);
    expect(r.en).toBe(chapter.paragraphs[1]!.en);
    expect(screen.queryByRole("button", { name: "Translate" })).toBeNull();
  });

  it("shows the pill 6px under the selection (the Highlights pill class) and hides it when cleared", () => {
    render(<Harness onShow={() => {}} />);
    expect(screen.queryByRole("button", { name: "Translate" })).toBeNull();
    select(1, "grandes pássaros");
    const pill = screen.getByRole("button", { name: "Translate" });
    expect(pill.className).toContain("hl-action");
    expect(pill.style.top).toBe("6px"); // jsdom has no layout: the selection's bottom is 0
    window.getSelection()!.removeAllRanges();
    act(() => {
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(screen.queryByRole("button", { name: "Translate" })).toBeNull();
  });

  it("is hidden for a selection across two paragraphs", () => {
    render(<Harness onShow={() => {}} />);
    select(1, "grandes pássaros", 2);
    expect(screen.queryByRole("button", { name: "Translate" })).toBeNull();
  });
});

const result = { words: [{ text: "grandes", gloss: "large" }], en: "Whole sentence.", quote: "grandes pássaros", para: 1 };

describe("<TranslationCard>", () => {
  it("lists each word in bold with its gloss, the sentence, and saves the phrase", async () => {
    render(<TranslationCard result={result} chapter={2} cards={[]} onClear={vi.fn()} />);
    expect(screen.getByText("grandes pássaros")).toBeTruthy();
    expect(screen.getByText("grandes").tagName).toBe("B");
    expect(screen.getByText(/large/)).toBeTruthy();
    expect(screen.getByText("This sentence in English")).toBeTruthy();
    expect(screen.getByText("Whole sentence.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save to Turns of phrase" }));
    await waitFor(() => expect(repo.saveCard).toHaveBeenCalledWith("phrase", "grandes pássaros", 2, 1, "grandes pássaros"));
  });

  it("with a phrase key shows the phrase's gloss", async () => {
    render(
      <TranslationCard
        result={{ ...result, phraseKey: "de-espaço-a-espaço#phrase", quote: "de espaço a espaço", words: [] }}
        chapter={2}
        cards={[]}
        onClear={() => {}}
      />,
    );
    const g = (await loadEntry("de-espaço-a-espaço#phrase"))!.gloss;
    expect(await screen.findByText(g)).toBeTruthy();
  });

  it("reads Saved ✓ once the card exists", () => {
    const row = { id: cardId("phrase", "grandes pássaros"), kind: "phrase", ref: "grandes pássaros", chapter: 2, para: 1, savedAt: 1 } as PtCardRow;
    render(<TranslationCard result={result} chapter={2} cards={[row]} onClear={() => {}} />);
    expect(screen.getByRole("button", { name: "Saved ✓" })).toBeTruthy();
  });

  it("a removed card is not saved", () => {
    const row = { id: cardId("phrase", "grandes pássaros"), kind: "phrase", ref: "grandes pássaros", chapter: 2, para: 1, savedAt: 1, removed: true } as PtCardRow;
    render(<TranslationCard result={result} chapter={2} cards={[row]} onClear={() => {}} />);
    expect(screen.getByRole("button", { name: "Save to Turns of phrase" })).toBeTruthy();
  });

  it("a quote over 500 characters still shows, but cannot be saved", () => {
    render(<TranslationCard result={{ ...result, quote: "x".repeat(501) }} chapter={2} cards={[]} onClear={() => {}} />);
    expect((screen.getByRole("button", { name: "Save to Turns of phrase" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Too long to save. Select a shorter phrase to keep it.").className).toContain("pt-muted");
  });

  it("a phrase shows its gloss first, then the other selected words", async () => {
    render(
      <TranslationCard result={{ ...result, phraseKey: "de-espaço-a-espaço#phrase", words: [{ text: "grandes", gloss: "large" }] }} chapter={2} cards={[]} onClear={() => {}} />,
    );
    const g = (await loadEntry("de-espaço-a-espaço#phrase"))!.gloss;
    expect(await screen.findByText(g)).toBeTruthy();
    expect(screen.getByText("grandes").tagName).toBe("B");
  });

  it("no words with entries: English only, no empty list", () => {
    const { container } = render(<TranslationCard result={{ ...result, words: [] }} chapter={2} cards={[]} onClear={() => {}} />);
    expect(container.querySelector("ul")).toBeNull();
    expect(screen.getByText("Whole sentence.")).toBeTruthy();
  });

  it("clicking Saved unsaves, like the details panel; it never saves again", async () => {
    const row = { id: cardId("phrase", "grandes pássaros"), kind: "phrase", ref: "grandes pássaros", chapter: 2, para: 1, savedAt: 1 } as PtCardRow;
    render(<TranslationCard result={result} chapter={2} cards={[row]} onClear={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Saved ✓" }));
    await waitFor(() => expect(repo.unsaveCard).toHaveBeenCalledWith("phrase", "grandes pássaros"));
    expect(repo.saveCard).not.toHaveBeenCalled();
  });

  it("a failed save shows the calm message and the label stays", async () => {
    vi.mocked(repo.saveCard).mockRejectedValueOnce(new Error("x"));
    render(<TranslationCard result={result} chapter={2} cards={[]} onClear={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Save to Turns of phrase" }));
    expect(await screen.findByText("That did not save. Try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save to Turns of phrase" })).toBeTruthy();
  });
});
