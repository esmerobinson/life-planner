import {
  addShot, bankShotToShot, moveShot, readShotBank, removeShot, shotListText, shotProgress, tidyShots, updateShot,
} from "./contentShots";
import { validShots, type ContentCard, type Shot } from "./content";

// Made-up shots only (the repo is public).
const s = (id: string, p: Partial<Shot> = {}): Shot => ({ id, shot: `Pretend shot ${id}`, ...p });
const ids = (list: Shot[]) => list.map((x) => x.id);

describe("a card's shot list (Projects)", () => {
  it("adds a blank shot at the end with an id no other shot has", () => {
    const list = addShot([s("a"), s("b")], () => "a");
    expect(list).toHaveLength(3);
    expect(list[2]).toMatchObject({ shot: "" });
    expect(new Set(ids(list)).size).toBe(3);
    expect(validShots(list)).toBe(true);
  });

  it("never adds past 60 shots", () => {
    const full = Array.from({ length: 60 }, (_, i) => s(`s${i}`));
    expect(addShot(full)).toBe(full);
  });

  it("moves a shot up or down; at an end it stays", () => {
    const list = [s("a"), s("b"), s("c")];
    expect(ids(moveShot(list, "b", -1))).toEqual(["b", "a", "c"]);
    expect(ids(moveShot(list, "b", 1))).toEqual(["a", "c", "b"]);
    expect(ids(moveShot(list, "a", -1))).toEqual(["a", "b", "c"]);
    expect(ids(moveShot(list, "c", 1))).toEqual(["a", "b", "c"]);
    expect(ids(moveShot(list, "zz", 1))).toEqual(["a", "b", "c"]);
  });

  it("removes a shot by id", () => {
    expect(ids(removeShot([s("a"), s("b")], "a"))).toEqual(["b"]);
  });

  it("updates one shot's words, cut to their limits; a blank optional field is dropped", () => {
    const list = updateShot([s("a", { light: "pretend lamp" }), s("b")], "a", { shot: "x".repeat(700), light: "  ", len: "1".repeat(30), done: true });
    expect(list[0].shot).toHaveLength(600);
    expect(list[0]).not.toHaveProperty("light");
    expect(list[0].len).toHaveLength(20);
    expect(list[0].done).toBe(true);
    expect(list[1]).toEqual(s("b"));
    expect(validShots(list)).toBe(true);
  });

  it("tidies a list from anywhere into a valid one (bad shots dropped, ids made unique, 60 at most)", () => {
    const messy = [
      s("a", { ref: "not a code!" }),
      { id: "a", shot: "dupe id" },
      "not a shot",
      { shot: "no id" },
      ...Array.from({ length: 70 }, (_, i) => s(`m${i}`)),
    ] as unknown[];
    const list = tidyShots(messy);
    expect(validShots(list)).toBe(true);
    expect(list).toHaveLength(60);
    expect(list[0]).not.toHaveProperty("ref");
    expect(list[1].shot).toBe("dupe id");
  });

  it("counts what is filmed", () => {
    expect(shotProgress([s("a", { done: true }), s("b"), s("c", { done: true })])).toEqual({ done: 2, all: 3 });
    expect(shotProgress(undefined)).toEqual({ done: 0, all: 0 });
  });

  it("Copy shot list: the title, the hook, then one line per shot with its tick", () => {
    const card = {
      id: "c1", kind: "card", status: "on", stage: "idea", createdAt: "2026-12-01", title: "Pretend episode 1", hook: "Pretend hook",
      shots: [s("a", { shot: "Dial close-up", framing: "macro", light: "window", action: "turn it", len: "2", done: true }), s("b", { shot: "Wide desk" })],
    } as ContentCard;
    expect(shotListText(card)).toBe(
      "Pretend episode 1\nHook: Pretend hook\n[x] 1. Dial close-up — macro — light: window — turn it (2 s)\n[ ] 2. Wide desk",
    );
  });
});

describe("the shot bank (from the import, read with care)", () => {
  const bank = {
    lead: "Pretend lead",
    stages: [
      {
        id: "hook", name: "Pretend hook stage",
        shots: [
          { name: "Pretend dial", how: "Pretend how", light: "Pretend light", why: "Pretend why", length: "1-2 s", refs: [{ code: "PRETEND01", account: "pretend_maker", t: "0:02" }, { code: "bad code!" }] },
          { how: "no name: left out" },
        ],
      },
      { name: "no id: left out", shots: [] },
      "not a stage",
    ],
  };

  it("reads stages and their shots; anything it can't read is left out", () => {
    const b = readShotBank(bank);
    expect(b.lead).toBe("Pretend lead");
    expect(b.stages).toHaveLength(1);
    expect(b.stages[0].shots).toHaveLength(1);
    expect(b.stages[0].shots[0].refs).toEqual([{ code: "PRETEND01", account: "pretend_maker", t: "0:02" }]);
  });

  it("nothing there, or not a bank: no stages", () => {
    expect(readShotBank(undefined).stages).toEqual([]);
    expect(readShotBank({ stages: "x" }).stages).toEqual([]);
  });

  it("a bank shot becomes an episode shot: name, how as framing, light, length, first reel", () => {
    const b = readShotBank(bank);
    expect(bankShotToShot(b.stages[0].shots[0], "n1")).toEqual({
      id: "n1", shot: "Pretend dial", framing: "Pretend how", light: "Pretend light", len: "1-2 s", ref: "PRETEND01",
    });
  });
});
