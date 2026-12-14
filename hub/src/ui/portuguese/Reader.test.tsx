import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadChapter, type Chapter } from "../../portuguese/content";
import { Reader } from "./Reader";

let observers: MockIO[] = [];
class MockIO {
  targets = new Set<Element>();
  constructor(public cb: (e: Partial<IntersectionObserverEntry>[]) => void) {
    observers.push(this);
  }
  observe(el: Element) {
    this.targets.add(el);
  }
  unobserve(el: Element) {
    this.targets.delete(el);
  }
  disconnect() {
    this.targets.clear();
  }
  takeRecords() {
    return [];
  }
}

/** Tell the reader which paragraphs (0-based) are in view. */
function view(root: HTMLElement, inView: number[]) {
  const all = [...root.querySelectorAll("[data-para]")];
  act(() => {
    for (const o of observers) {
      o.cb(all.map((el, i) => ({ target: el, isIntersecting: inView.includes(i) })));
    }
  });
}

let chapter: Chapter;
beforeEach(async () => {
  observers = [];
  localStorage.clear();
  vi.stubGlobal("IntersectionObserver", MockIO);
  chapter = (await loadChapter(2))!;
});

const kinds = { "o#the": "common" as const };
const setup = (over: Partial<React.ComponentProps<typeof Reader>> = {}) => {
  const onPick = vi.fn();
  const onFinished = vi.fn();
  const r = render(
    <Reader chapter={chapter} selected={null} onPick={onPick} onFinished={onFinished} finished={false} kinds={kinds} {...over} />,
  );
  return { ...r, onPick, onFinished };
};

describe("<Reader>", () => {
  it("renders entry tokens as buttons named by their text, others as plain text", () => {
    const plain = structuredClone(chapter);
    const t = plain.paragraphs[0].tokens;
    t[t.findIndex((x) => x[0] === "título")] = ["título", null];
    const { container } = setup({ chapter: plain });
    expect(screen.getAllByRole("button", { name: "Agora" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "título" })).toBeNull();
    expect(container.textContent).toContain("título");
  });

  it("phrases are pt-phrase buttons, common words pt-common", () => {
    setup();
    expect(screen.getAllByRole("button", { name: "a pena na mão" })[0]).toHaveClass("pt-phrase");
    expect(screen.getAllByRole("button", { name: "o" })[0]).toHaveClass("pt-common");
    expect(screen.getAllByRole("button", { name: "Agora" })[0]).not.toHaveClass("pt-common");
  });

  it("clicking a word reports its entry key and 0-based paragraph", () => {
    const { onPick } = setup();
    fireEvent.click(screen.getByRole("button", { name: "fi-la" }));
    expect(onPick).toHaveBeenCalledWith({ key: "fazer#have-done", phrase: false, text: "fi-la", para: 1, why: "fi-la" });
  });

  it("clicking a phrase reports the phrase key and phrase true", () => {
    const { onPick } = setup();
    fireEvent.click(screen.getAllByRole("button", { name: "a pena na mão" })[0]);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ key: "a-pena-na-mão#phrase", phrase: true, text: "a pena na mão" }));
  });

  it("marks the selected entry", () => {
    setup({ selected: "fazer#have-done" });
    expect(screen.getByRole("button", { name: "fi-la" })).toHaveClass("sel");
    expect(screen.getByRole("button", { name: "fi-la" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("button", { name: "Agora" })[0]).toHaveAttribute("aria-pressed", "false");
  });

  it("toggles the English for a paragraph", () => {
    setup();
    const en = chapter.paragraphs[0].en;
    expect(screen.queryByText(en)).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /English for this paragraph/ })[0]);
    expect(screen.getByText(en)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Hide English/ }));
    expect(screen.queryByText(en)).toBeNull();
  });

  it("header shows page and progress", () => {
    setup();
    expect(screen.getByText(/of 310 · this chapter: pages 5–7/)).toBeInTheDocument();
    expect(screen.getByText("Page 5")).toBeInTheDocument();
    expect(screen.getByText(/Paragraph 1 of 9 · about 6 min left/)).toBeInTheDocument();
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
    expect(bar).toHaveAttribute("aria-valuenow", "11");
  });

  it("follows the topmost paragraph in view", () => {
    const { container } = setup();
    view(container, [2, 3]);
    expect(screen.getByText(/Paragraph 3 of 9/)).toBeInTheDocument();
  });

  it("shows a page marker only where the page changes", () => {
    setup();
    expect(screen.getAllByText("— p. 5 —")).toHaveLength(1);
  });

  it("offers Finished chapter once the last paragraph is in view", () => {
    const { container, onFinished } = setup();
    expect(screen.queryByRole("button", { name: "Finished chapter" })).toBeNull();
    view(container, [8]);
    fireEvent.click(screen.getByRole("button", { name: "Finished chapter" }));
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("reads Finished ✓ when finished", () => {
    const { container } = setup({ finished: true });
    view(container, [8]);
    expect(screen.getByRole("button", { name: "Finished ✓" })).toBeInTheDocument();
  });

  it("saves the position and restores it on mount", () => {
    const { container, unmount } = setup();
    view(container, [3]);
    expect(localStorage.getItem("esmeworld.pt.pos.2")).toBe("3");
    unmount();
    setup();
    expect(screen.getByText(/Paragraph 4 of 9/)).toBeInTheDocument();
  });

  it("never overwrites the saved position with 0 while restoring", () => {
    localStorage.setItem("esmeworld.pt.pos.2", "3");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { container } = setup();
    view(container, [0]);
    expect(screen.getByText(/Paragraph 4 of 9/)).toBeInTheDocument();
    view(container, [3]);
    expect(localStorage.getItem("esmeworld.pt.pos.2")).toBe("3");
    expect(setItem.mock.calls.filter(([k]) => k === "esmeworld.pt.pos.2").every(([, v]) => v === "3")).toBe(true);
    setItem.mockRestore();
  });

  it("while restoring, never moves the saved place without her own scroll (background tab, end of chapter)", () => {
    localStorage.setItem("esmeworld.pt.pos.2", "7");
    const { container } = setup();
    view(container, [0]); // the page still fitting the window, or a tab opened in the background
    view(container, [5, 6, 7, 8]); // near the end the box can't bring 7 to its top
    expect(screen.getByText(/Paragraph 8 of 9/)).toBeInTheDocument();
    expect(localStorage.getItem("esmeworld.pt.pos.2")).toBe("7");
    // the Finished button still follows what is on screen
    expect(screen.getByRole("button", { name: "Finished chapter" })).toBeInTheDocument();
  });

  it("after her own scroll the place follows the text again", () => {
    localStorage.setItem("esmeworld.pt.pos.2", "3");
    const { container } = setup();
    view(container, [0]);
    fireEvent.pointerDown(window); // a tap on a word alone moves nothing
    view(container, [1]);
    expect(localStorage.getItem("esmeworld.pt.pos.2")).toBe("3");
    // a tap, then scrolling something else (the details panel) doesn't count either
    const panel = document.createElement("div");
    document.body.appendChild(panel);
    fireEvent.pointerDown(window);
    fireEvent.scroll(panel);
    view(container, [1]);
    expect(localStorage.getItem("esmeworld.pt.pos.2")).toBe("3");
    panel.remove();
    // her wheel, then the text moves (here the page: without layout the box doesn't scroll)
    fireEvent.wheel(window);
    fireEvent.scroll(document);
    view(container, [5]);
    expect(screen.getByText(/Paragraph 6 of 9/)).toBeInTheDocument();
    expect(localStorage.getItem("esmeworld.pt.pos.2")).toBe("5");
  });

  it("shows 0% for a chapter with no paragraphs", () => {
    setup({ chapter: { ...chapter, paragraphs: [] } });
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  });

  it("shows the finish button when there is no IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    setup();
    expect(screen.getByRole("button", { name: "Finished chapter" })).toBeInTheDocument();
  });
});

describe("<Reader> words inside a turn of phrase", () => {
  // "Dom Casmurro": both words have their own entry, the phrase has one too
  const run = (): Chapter => {
    const c = structuredClone(chapter);
    c.paragraphs[0].tokens = [
      ["Dom", "dom#dom", "dom-casmurro#phrase"],
      [" ", null, "dom-casmurro#phrase"],
      ["Casmurro", "casmurro#withdrawn", "dom-casmurro#phrase"],
      [".", null],
    ];
    return c;
  };

  it("keeps the space between two keyed words as visible text, not an empty button", () => {
    const { container } = setup({ chapter: run() });
    const p = container.querySelector(".pt-text")!;
    expect(p.textContent).toBe("Dom Casmurro.");
    for (const b of p.querySelectorAll("button")) expect(b.textContent!.trim()).not.toBe("");
  });

  it("keeps the space before the rest of a phrase that starts with a keyed word ('deram curso')", () => {
    const c = structuredClone(chapter);
    c.paragraphs[0].tokens = [
      ["deram", "dar#give", "dar-curso#phrase"],
      [" ", null, "dar-curso#phrase"],
      ["curso", null, "dar-curso#phrase"],
      [" ", null],
      ["à", "a#to"],
    ];
    const { container } = setup({ chapter: c });
    expect(container.querySelector(".pt-text")!.textContent).toBe("deram curso à");
    const phrase = screen.getAllByRole("button", { name: "curso" })[0];
    expect(phrase.textContent).toBe("curso");
    expect(phrase).toHaveClass("pt-phrase");
  });

  it("tapping part of a phrase opens the whole phrase by name", () => {
    const c = structuredClone(chapter);
    c.paragraphs[0].tokens = [
      ["deram", "dar#give", "dar-curso#phrase"],
      [" ", null, "dar-curso#phrase"],
      ["curso", null, "dar-curso#phrase"],
    ];
    const { onPick } = setup({ chapter: c });
    fireEvent.click(screen.getAllByRole("button", { name: "curso" })[0]);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ key: "dar-curso#phrase", phrase: true, text: "deram curso" }));
  });

  it("a phrase broken by keyed words opens as the whole phrase from every part", () => {
    const c = structuredClone(chapter);
    c.paragraphs[0].tokens = [
      ["a", "a#x", "p#phrase"],
      [" ", null, "p#phrase"],
      ["b", null, "p#phrase"],
      [" ", null, "p#phrase"],
      ["c", "c#y", "p#phrase"],
      [" ", null, "p#phrase"],
      ["d", null, "p#phrase"],
    ];
    const { onPick, container } = setup({ chapter: c });
    expect(container.querySelector(".pt-text")!.textContent).toBe("a b c d");
    for (const name of ["b", "d"]) fireEvent.click(screen.getAllByRole("button", { name })[0]);
    for (const name of ["a", "c"]) fireEvent.click(screen.getAllByRole("button", { name })[0]);
    expect(onPick.mock.calls.map(([p]) => p.text ?? "")).toEqual(["a b c d", "a b c d", "a", "c"]);
    expect(onPick.mock.calls.slice(2).map(([p]) => p.inPhrase.text)).toEqual(["a b c d", "a b c d"]);
  });

  it("the same phrase twice in a paragraph stays two separate phrases", () => {
    const c = structuredClone(chapter);
    c.paragraphs[0].tokens = [
      ["Dom", "dom#dom", "dom-casmurro#phrase"],
      [" ", null, "dom-casmurro#phrase"],
      ["Casmurro", "casmurro#withdrawn", "dom-casmurro#phrase"],
      [", ", null],
      ["vou", "ir#going-to"],
      [", ", null],
      ["Dom", "dom#dom", "dom-casmurro#phrase"],
      [" ", null, "dom-casmurro#phrase"],
      ["Casmurro", "casmurro#withdrawn", "dom-casmurro#phrase"],
    ];
    const { onPick } = setup({ chapter: c });
    fireEvent.click(screen.getAllByRole("button", { name: "Dom" })[1]);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ inPhrase: { key: "dom-casmurro#phrase", text: "Dom Casmurro" } }));
  });

  it("a keyed word inside a phrase tells the panel which phrase it belongs to", () => {
    const { onPick } = setup({ chapter: run() });
    fireEvent.click(screen.getAllByRole("button", { name: "Dom" })[0]);
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ key: "dom#dom", phrase: false, inPhrase: { key: "dom-casmurro#phrase", text: "Dom Casmurro" } }),
    );
  });
});

