// Goals v2 loader (design 4.7, Esme's answer 6): turns a goal-setting notes file (Markdown, the
// shape of the November 2026 exercise) into a Backup → Merge seed: dreams, goals with their dream
// links, deadlines, checkpoints, a measure, if-then plans as drafts, Journal links and focus slots,
// plus a `goals-v2:presets` settings row for the setup sheet. Pure: no I/O (goals-seed.ts reads and
// writes). Her text is read at run time only; nothing personal is in this file or its test.
//
// A seed only ADDS rows (Merge never edits a row that is already there), and its ids are fixed, so
// merging it twice changes nothing.

import { isValidISODate } from "../src/domain/dates";
import { MAX_IF_THEN, MAX_IF_THEN_TEXT, MAX_DREAM_WHY } from "../src/domain/goalsV2Limits";
import type { AreaId, Dream, Goal, IfThen, ISODate, JournalLink } from "../src/domain/types";
import { MAX_GOAL_NOTES } from "../src/data/validate";

export interface SeedOptions {
  /** The day the seed is made (createdAt, and the year deadlines are read against). */
  today: ISODate;
  /** Older goals (by title) the setup sheet suggests putting in the Bin. */
  bin?: string[];
  /** Older goals (by title) folded into another goal (made inactive; their exercises count there). */
  fold?: string[];
  /** The goal they fold into: the first word of its title. */
  foldInto?: string;
  /** Dreams get their titles only, not their lines (the lines sync in plain text, like goal notes). */
  titlesOnly?: boolean;
}

export interface Seed {
  file: {
    app: "life-hub";
    schema: 1;
    exportedOn: ISODate;
    items: [];
    goals: (Goal | Dream)[];
    prefs: Record<string, unknown>[];
  };
  /** What a person should check before merging (wording cut short, things not found). */
  warnings: string[];
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Words that suggest an area (generic words only; anything else is Mind, the design's default). */
const AREA_WORDS: [RegExp, AreaId][] = [
  [/\bwrit(er|ing|e)\b|\bbook\b/i, "writing"],
  [/\bartist\b|\bart\b|\bpaint|\bmaker\b/i, "art"],
  [/\bbusiness\b|\bcontent\b|\bcreator\b/i, "content"],
  [/\bstrong\b|\bhealth(y)?\b|\bbody\b|\bfit\b/i, "body"],
];
export const areaFor = (text: string): AreaId => AREA_WORDS.find(([re]) => re.test(text))?.[1] ?? "mind";

const firstWord = (s: string) => (s.toLowerCase().match(/[a-z]+/)?.[0] ?? "");
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/** The lines of a section: from a heading matching `start` to the next heading of that level or higher. */
function section(lines: string[], start: RegExp): { heading: string; body: string[] } | null {
  const i = lines.findIndex((l) => start.test(l));
  if (i < 0) return null;
  const level = lines[i]!.match(/^#+/)![0].length;
  const body: string[] = [];
  for (let j = i + 1; j < lines.length; j++) {
    const m = lines[j]!.match(/^(#+)\s/);
    if (m && m[1]!.length <= level) break;
    body.push(lines[j]!);
  }
  return { heading: lines[i]!, body };
}

/** Sub-sections (one heading level down) of a body. */
function subsections(body: string[], level: number): { heading: string; body: string[] }[] {
  const out: { heading: string; body: string[] }[] = [];
  for (const l of body) {
    const m = l.match(/^(#+)\s+(.*)$/);
    if (m && m[1]!.length === level) out.push({ heading: m[2]!.trim(), body: [] });
    else if (out.length) out[out.length - 1]!.body.push(l);
  }
  return out;
}

/** "(ends early March 2029)" → 2029-03-07 ("mid" 15, "late" 25, else the 1st). */
export function deadlineOf(text: string): ISODate | undefined {
  const m = text.match(/\b(?:(early|mid|late)\s+)?(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{4})\b/i);
  if (!m) return undefined;
  const day = m[1]?.toLowerCase() === "early" ? 7 : m[1]?.toLowerCase() === "mid" ? 15 : m[1]?.toLowerCase() === "late" ? 25 : 1;
  const iso = `${m[3]}-${String(MONTHS.indexOf(m[2]!.toLowerCase()) + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isValidISODate(iso) ? iso : undefined;
}

/** The last day of the next `month` (by name or 3-letter start) on or after `from`. */
function nextMonthEnd(name: string, from: ISODate): ISODate | undefined {
  const i = MONTHS.findIndex((m) => m.startsWith(name.toLowerCase().slice(0, 3)));
  if (i < 0) return undefined;
  let y = Number(from.slice(0, 4));
  if (i + 1 < Number(from.slice(5, 7))) y++;
  const last = new Date(Date.UTC(y, i + 1, 0)).getUTCDate();
  return `${y}-${String(i + 1).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

/** "readers (aim 2k by Mar; 4k by Jun)" → a measure and its checkpoints (made-up example). */
export function measureOf(lines: string[], today: ISODate, id: (s: string) => string, deadline?: ISODate): Pick<Goal, "measure" | "checkpoints"> {
  for (const l of lines) {
    const m = l.match(/([a-z]+)\s*\(aim\s+([^)]*)\)/i);
    if (!m) continue;
    const marks = [...m[2]!.matchAll(/([\d.]+)\s*(k)?\s+by\s+([a-z]+)/gi)].map((x) => ({
      target: Math.round(Number(x[1]) * (x[2] ? 1000 : 1)),
      by: nextMonthEnd(x[3]!, today),
    }));
    // "By <the deadline's month>" means by the deadline itself, never after it.
    const ok = marks
      .filter((x): x is { target: number; by: ISODate } => x.by !== undefined && x.target > 0)
      .map((x) => (deadline && x.by.slice(0, 7) === deadline.slice(0, 7) && x.by > deadline ? { ...x, by: deadline } : x));
    if (ok.length === 0) continue;
    return {
      measure: { unit: m[1]!.toLowerCase(), target: Math.max(...ok.map((x) => x.target)) },
      checkpoints: ok.map((x, n) => ({ id: id(`cp-${n + 1}`), by: x.by, target: x.target })),
    };
  }
  return {};
}

/** Journal links named in a goal's lines (generic words: the workbooks, "Together … N times a week"). */
export function journalLinksOf(lines: string[], since: ISODate, id: (s: string) => string): JournalLink[] {
  const text = lines.join("\n");
  const out: JournalLink[] = [];
  const together = text.match(/together[^\n]*?(\d)\s+times\s+a\s+week/i);
  if (together) out.push({ id: id("together"), source: "together", perWeek: Number(together[1]), since });
  if (/\bBPD workbook\b/i.test(text)) out.push({ id: id("workbook-bpd"), source: "workbook-bpd", since });
  if (/\bDBT\b[^\n]*workbook/i.test(text)) out.push({ id: id("workbook-dbt"), source: "workbook-dbt", since });
  return out;
}

/**
 * One plan line → an if-then: "If X, Y" splits at the first comma; "label → text" and
 * "label: text" take the label as the if; otherwise the whole line is the then.
 */
export function ifThenOf(line: string): { if: string; then: string } | null {
  let s = line.replace(/^\s*(?:\d+\.|-)\s*/, "").trim();
  if (!s) return null;
  const arrow = s.split(/\s*→\s*/);
  let label = "";
  if (arrow.length >= 2) {
    label = arrow[0]!.trim();
    s = arrow.slice(1).join(" → ").trim();
  } else {
    const colon = s.match(/^([^:]{2,40}):\s+(.*)$/);
    if (colon && !/^if\b/i.test(s)) {
      label = colon[1]!.trim();
      s = colon[2]!.trim();
    }
  }
  const iff = s.match(/^if\s+([^,]+),\s*(.+)$/i);
  if (iff) return { if: iff[1]!.trim(), then: iff[2]!.trim() };
  if (!label) return null;
  return { if: label.replace(/^./, (c) => c.toLowerCase()), then: s };
}

interface ParsedGoal {
  title: string;
  deadline?: ISODate;
  lines: string[];
}

/** Builds the seed. Throws only when the file has no dreams and no goals at all. */
export function buildSeed(markdown: string, opts: SeedOptions): Seed {
  const warnings: string[] = [];
  const lines = markdown.split(/\r?\n/);
  const stamp = Date.parse(`${opts.today}T12:00:00Z`);
  const prefix = `seed-${opts.today.slice(2, 4)}${opts.today.slice(5, 7)}`;

  // Dreams: "N. Title: her line" under a "Dreams" heading.
  const dreamSec = section(lines, /^#+\s+Dreams\b/i);
  const dreams: Dream[] = [];
  for (const l of dreamSec?.body ?? []) {
    const m = l.match(/^\s*(\d+)\.\s+(.+)$/);
    if (!m) continue;
    const [title, ...rest] = m[2]!.split(/:\s+/);
    const why = rest.join(": ").trim();
    if (why.length > MAX_DREAM_WHY) warnings.push(`Dream ${m[1]}: its line was cut to ${MAX_DREAM_WHY} characters.`);
    dreams.push({
      id: `${prefix}-dream-${m[1]}`,
      kind: "dream",
      title: title!.trim(),
      ...(why && !opts.titlesOnly ? { why: clip(why, MAX_DREAM_WHY) } : {}),
      areaId: areaFor(title!),
      milestones: [],
      createdAt: opts.today,
      updatedAt: stamp,
    });
  }

  // Goals: "### Title: … (ends early March 2029)" under a "goals" step.
  const goalSec = section(lines, /^##\s+Step\s+\d+:\s*goals\b/i);
  const parsed: ParsedGoal[] = [];
  for (const sub of subsections(goalSec?.body ?? [], 3)) {
    // The focus list's own section is not a goal.
    if (/^focus\b/i.test(sub.heading) || sub.body.some((l) => /^\s*Focus:\s*\d/i.test(l))) continue;
    const title = sub.heading.split(/:\s/)[0]!.trim();
    parsed.push({ title, deadline: deadlineOf(sub.heading), lines: sub.body.filter((l) => l.trim()) });
  }

  // Focus: "Focus: 1 A · 2 B · 3 C · 4 D" (matched by first word).
  const focusLine = lines.find((l) => /^\s*Focus:\s*\d/i.test(l)) ?? "";
  const focusWords = [...focusLine.matchAll(/(\d)\s+([^·.]+)/g)].map((m) => ({ slot: Number(m[1]), word: firstWord(m[2]!) }));
  const shelfLine = lines.find((l) => /on the shelf/i.test(l)) ?? "";

  // If-then plans: numbered and "label → text" lines under each "### <goal>" in the obstacles step.
  const planSec = section(lines, /^##\s+Step\s+\d+:\s*obstacles/i);
  const plansByWord = new Map<string, string[]>();
  for (const sub of subsections(planSec?.body ?? [], 3)) {
    const word = firstWord(sub.heading);
    const plans = sub.body.filter((l) => /^\s*(\d+\.|-)\s+/.test(l) && /→|^\s*\d+\.|\bif\b/i.test(l));
    plansByWord.set(word, [...(plansByWord.get(word) ?? []), ...plans]);
  }

  const goals: Goal[] = parsed.map((p) => {
    const key = `${prefix}-goal-${slug(p.title)}`;
    const id = (s: string) => `${key}-${s}`;
    const word = firstWord(p.title);
    const dream = dreams.find((d) => d.title.toLowerCase().includes(word));
    if (!dream) warnings.push(`"${p.title}": no dream matched, so it is "Not part of a dream yet".`);
    const slot = focusWords.find((f) => f.word === word)?.slot;
    const ifThen: IfThen[] = [];
    const fullPlans: string[] = [];
    for (const raw of plansByWord.get(word) ?? []) {
      const plan = ifThenOf(raw);
      if (!plan) {
        // Kept word for word in the notes, never dropped (review M4).
        warnings.push(`"${p.title}": a plan couldn't be split into if / then; it is in its notes.`);
        fullPlans.push(raw.trim());
        continue;
      }
      if (ifThen.length >= MAX_IF_THEN) {
        warnings.push(`"${p.title}": more than ${MAX_IF_THEN} plans; the rest are in its notes.`);
        fullPlans.push(raw.trim());
        continue;
      }
      if (plan.if.length > MAX_IF_THEN_TEXT || plan.then.length > MAX_IF_THEN_TEXT) {
        warnings.push(`"${p.title}": a plan was shortened to ${MAX_IF_THEN_TEXT} characters a part; the full wording is in its notes.`);
        fullPlans.push(raw.trim());
      }
      ifThen.push({ id: id(`plan-${ifThen.length + 1}`), if: clip(plan.if, MAX_IF_THEN_TEXT), then: clip(plan.then, MAX_IF_THEN_TEXT) });
    }
    const links = journalLinksOf(p.lines, opts.today, id);
    const notesText = [...p.lines, ...(fullPlans.length ? ["", "If-then plans in full:", ...fullPlans] : [])].join("\n").trim();
    if (notesText.length > MAX_GOAL_NOTES) warnings.push(`"${p.title}": its notes were cut to ${MAX_GOAL_NOTES} characters.`);
    const g: Goal = {
      id: key,
      title: p.title,
      areaId: dream?.areaId && areaFor(p.title) === "mind" ? dream.areaId : areaFor(p.title),
      kind: p.deadline ? "finite" : "practice",
      ...(p.deadline ? { deadline: p.deadline } : {}),
      milestones: [],
      ...(notesText ? { notes: clip(notesText, MAX_GOAL_NOTES) } : {}),
      ...(dream ? { dreamId: dream.id } : {}),
      ...(slot !== undefined && slot >= 1 && slot <= 4 ? { focus: slot } : {}),
      ...measureOf(p.lines, opts.today, id, p.deadline),
      ...(ifThen.length ? { ifThen } : {}),
      ...(links.length ? { journalLinks: links } : {}),
      ...(links.some((l) => l.source === "workbook-bpd") ? { overall: "workbook-bpd" as const } : {}),
      createdAt: opts.today,
      updatedAt: stamp + 1,
    };
    if (slot === undefined && !firstWord(shelfLine.split(/:/).slice(1).join(":")).startsWith(word)) {
      if (!shelfLine.toLowerCase().includes(word)) warnings.push(`"${p.title}": not in focus or on the shelf; it is still active.`);
    }
    return g;
  });

  // Folded older goals: their exercises count for the goal they fold into (an "exercise" link there).
  let foldInto: string | undefined;
  if (opts.fold?.length) {
    const target = goals.find((g) => firstWord(g.title) === (opts.foldInto ?? "").toLowerCase());
    if (!target) warnings.push(`--fold-into "${opts.foldInto ?? ""}" matched no goal: the folded goals will only be made inactive.`);
    else {
      foldInto = target.id;
      if (!(target.journalLinks ?? []).some((l) => l.source === "exercise")) {
        target.journalLinks = [{ id: `${target.id}-exercise`, source: "exercise", since: opts.today }, ...(target.journalLinks ?? [])];
      }
    }
  }

  if (dreams.length === 0 && goals.length === 0) throw new Error("No dreams or goals found: is this the goal-setting notes file?");
  if (dreams.length === 0) warnings.push("No dreams found.");
  if (goals.length === 0) warnings.push("No goals found.");

  const presets: Record<string, unknown> = { id: "goals-v2:presets", updatedAt: stamp };
  if (opts.bin?.length) presets.bin = opts.bin;
  if (opts.fold?.length) presets.fold = opts.fold;
  if (foldInto) presets.foldInto = foldInto;

  return {
    file: { app: "life-hub", schema: 1, exportedOn: opts.today, items: [], goals: [...dreams, ...goals], prefs: [presets] },
    warnings,
  };
}
