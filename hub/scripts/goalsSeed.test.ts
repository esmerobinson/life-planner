// The goals v2 loader, on a made-up notes file shaped like the real one (the repo is public).
import { describe, expect, it } from "vitest";
import { buildSeed, deadlineOf, ifThenOf } from "./goalsSeed";
import { parseBackup } from "../src/data/backup";
import { validGoal } from "../src/data/validate";
import { validPrefs } from "../src/reminders/duePrefs";

const NOTES = `# Made-up planning notes for a pretend gardener

## Step 2: dreams

### Dreams (short list)
1. A seaside allotment: tomatoes, a shed and a bench.
2. Baker: a small bread stall on Saturday mornings.
3. Patient with myself: slower mornings and kinder words.
4. A pottery business: a kiln of my own and a market table.

## Step 3: goals

### Patient: twelve-week aim (ends late June 2028)
- Finish the BPD workbook (pretend)
- Use Together 2 times a week

### Pottery business: twelve-week aim (ends mid August 2027)
- Throw pretend bowls
- Watch only: visitors (aim 300 by Aug; 900 by Oct).

### Baker: twelve-week aim (ends late June 2028)
- Bake the pretend loaves

### Chosen (pretend)
Focus: 1 Patient · 2 Pottery business · 3 Baker.

## Step 4: obstacles, with plans

### Patient (pretend)
1. Rainy day → If the soil is too wet, I sort seeds instead.
2. Slow start → Before lunch, I water one tray.
3. A line with no label at all

### Baker (pretend)
1. Oven first: before the market, I knead one loaf.
2. If the oven is busy, I shape rolls, then bake them later.
- Tired → ${"y".repeat(250)}

## Step 5: later
`;

const seed = () => buildSeed(NOTES, { today: "2026-11-30", bin: ["Pretend weekly thing"], fold: ["Pretend old goal"], foldInto: "Patient" });

describe("goals v2 loader", () => {
  it("makes a file Backup → Merge accepts, with only valid rows", () => {
    const { file } = seed();
    expect(() => parseBackup(JSON.stringify(file))).not.toThrow();
    for (const g of file.goals) expect(validGoal(g), g.title).toBe(true);
    for (const p of file.prefs) expect(validPrefs(p)).toBe(true);
    expect(file.items).toEqual([]);
  });

  it("dreams: title and line, an area by its title's words (else Mind), fixed ids", () => {
    const dreams = seed().file.goals.filter((g) => g.kind === "dream");
    expect(dreams.map((d) => [d.title, d.areaId])).toEqual([
      ["A seaside allotment", "mind"],
      ["Baker", "mind"],
      ["Patient with myself", "mind"],
      ["A pottery business", "content"],
    ]);
    expect(dreams[0]).toMatchObject({ id: "seed-2611-dream-1", why: "tomatoes, a shed and a bench." });
    expect(seed().file.goals.map((g) => g.id)).toEqual(seed().file.goals.map((g) => g.id));
  });

  it("goals: dream links, deadlines, focus, measure and checkpoints, journal links, if-thens", () => {
    const goals = seed().file.goals.filter((g) => g.kind !== "dream");
    expect(goals.map((g) => g.title)).toEqual(["Patient", "Pottery business", "Baker"]);
    const [patient, pottery, baker] = goals as Extract<(typeof goals)[number], { kind: "finite" | "practice" }>[];
    expect(patient).toMatchObject({ title: "Patient", kind: "finite", deadline: "2028-06-25", focus: 1, dreamId: "seed-2611-dream-3", overall: "workbook-bpd" });
    expect(patient!.journalLinks!.map((l) => [l.source, l.perWeek])).toEqual([["exercise", undefined], ["together", 2], ["workbook-bpd", undefined]]);
    expect(patient!.ifThen!.map((p) => [p.if, p.then])).toEqual([
      ["the soil is too wet", "I sort seeds instead."],
      ["slow start", "Before lunch, I water one tray."],
    ]);
    // A plan line it can't split is kept in the notes, with a warning.
    expect(patient!.notes).toContain("A line with no label at all");
    expect(pottery).toMatchObject({ deadline: "2027-08-15", focus: 2, dreamId: "seed-2611-dream-4", areaId: "content" });
    expect(pottery!.measure).toEqual({ unit: "visitors", target: 900 });
    // "by Aug" in the deadline's month is by the deadline itself.
    expect(pottery!.checkpoints!.map((c) => [c.by, c.target])).toEqual([["2027-08-15", 300], ["2027-10-31", 900]]);
    expect(baker).toMatchObject({ focus: 3, dreamId: "seed-2611-dream-2" });
    expect(baker!.ifThen!).toHaveLength(3);
    expect(baker!.ifThen![2]!.then.length).toBe(200);
    expect(baker!.notes).toContain("If-then plans in full:");
  });

  it("--titles-only leaves the dream lines out", () => {
    const dreams = buildSeed(NOTES, { today: "2026-11-30", titlesOnly: true }).file.goals.filter((g) => g.kind === "dream");
    expect(dreams.every((d) => !("why" in d))).toBe(true);
  });

  it("the presets row names the older goals for the setup sheet", () => {
    const { file } = seed();
    expect(file.prefs[0]).toMatchObject({ id: "goals-v2:presets", bin: ["Pretend weekly thing"], fold: ["Pretend old goal"], foldInto: file.goals.find((g) => g.title === "Patient")!.id });
  });

  it("warns about what was cut short or couldn't be split", () => {
    const w = seed().warnings.join("\n");
    expect(w).toContain("shortened");
    expect(w).toContain("couldn't be split");
  });

  it("refuses a file with nothing in it", () => {
    expect(() => buildSeed("# nothing", { today: "2026-11-30" })).toThrow();
  });

  it("pieces", () => {
    expect(deadlineOf("(ends late June 2029)")).toBe("2029-06-25");
    expect(deadlineOf("no date")).toBeUndefined();
    expect(ifThenOf("- Windy → If the gate bangs, I fix the latch.")).toEqual({ if: "the gate bangs", then: "I fix the latch." });
    expect(ifThenOf("3. Just words")).toBeNull();
  });
});
