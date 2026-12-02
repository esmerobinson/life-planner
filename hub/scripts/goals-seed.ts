// Goals v2 loader, the command (design 4.7; Esme's answer 6: Core loads her dreams and goals).
//
//   npx tsx scripts/goals-seed.ts [--notes <goal-setting.md>] [--out <seed.json>] [--today YYYY-MM-DD]
//       [--bin "<older goal title>"]... [--fold "<older goal title>"]... [--fold-into <first word of a goal>]
//       [--titles-only]   (dreams without their lines: those sync in plain text)
//
// Reads the private notes file at run time and writes a Backup → Merge file. The output must be
// OUTSIDE this repository (the repo is public): it refuses a path inside it. Defaults: the notes and
// the output both in ~/Documents/coding/esmeworld-notes/.

import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSeed } from "./goalsSeed";
import { todayISO } from "../src/domain/dates";

const NOTES_DIR = resolve(homedir(), "Documents/coding/esmeworld-notes");

function args(argv: string[]) {
  const out: { notes?: string; out?: string; today?: string; bin: string[]; fold: string[]; foldInto?: string; titlesOnly?: boolean } = { bin: [], fold: [] };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i + 1];
    switch (argv[i]) {
      case "--notes": out.notes = v; i++; break;
      case "--out": out.out = v; i++; break;
      case "--today": out.today = v; i++; break;
      case "--bin": if (v) out.bin.push(v); i++; break;
      case "--fold": if (v) out.fold.push(v); i++; break;
      case "--fold-into": out.foldInto = v; i++; break;
      case "--titles-only": out.titlesOnly = true; break;
      default: throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  return out;
}

/** The repository's root (two folders up from this script). */
const repoRoot = () => realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", ".."));

/** True when `path` is inside the repository (where her text must never go). */
export function insideRepo(path: string, root = repoRoot()): boolean {
  const dir = (() => {
    try {
      return realpathSync(dirname(path));
    } catch {
      return resolve(dirname(path));
    }
  })();
  return dir === root || dir.startsWith(root + sep);
}

function main() {
  const a = args(process.argv.slice(2));
  const today = a.today ?? todayISO();
  const notes = resolve(a.notes ?? resolve(NOTES_DIR, "goal-setting-2026-11.md"));
  const out = resolve(a.out ?? resolve(NOTES_DIR, `goals-seed-${today}.json`));
  if (insideRepo(out)) throw new Error(`Refusing to write inside the repository (it is public): ${out}`);
  const { file, warnings } = buildSeed(readFileSync(notes, "utf8"), { today, bin: a.bin, fold: a.fold, foldInto: a.foldInto, titlesOnly: a.titlesOnly });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`);
  const dreams = file.goals.filter((g) => g.kind === "dream");
  const goals = file.goals.filter((g) => g.kind !== "dream");
  console.log(`Wrote ${out}`);
  console.log(`${dreams.length} dreams, ${goals.length} goals (${goals.filter((g) => "focus" in g && g.focus).length} in focus).`);
  for (const w of warnings) console.log(`Check: ${w}`);
  // The setup sheet matches these by exact title (case aside): check them against her old goals.
  for (const t of a.bin) console.log(`Preset, to the Bin: "${t}"`);
  for (const t of a.fold) console.log(`Preset, folded: "${t}"`);
  console.log("Load it on one device with Backup → Merge, after that device's first sync.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
