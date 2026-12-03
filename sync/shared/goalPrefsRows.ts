// Goals v2 settings rows (`prefs` table) both halves must judge the same way: the sync Worker
// (sync/src/goalPrefs.ts) and the app (hub/src/domain/goalPrefs.ts) each test their validator
// against these. Made-up data only (the repo is public).

/** Rows both validators accept. */
export const GOOD_GOALS_PREFS: Record<string, unknown>[] = [
  { id: "goals-v2:start", month: "2026-12" },
  { id: "goals-v2:start", month: "2026-11", updatedAt: 1_790_000_000_000 },
  { id: "goals-v2:setup", doneOn: "2026-12-01" },
  { id: "goals-v2:setup", offeredOn: "2026-12-01" },
  { id: "goals-v2:setup", offeredOn: "2026-12-01", doneOn: "2026-12-02" },
  { id: "goals-v2:earned", hits: ["g-1|2026-11", "g-2|2026-10"], whole: ["g-3"] },
  { id: "goals-v2:earned", hits: [], whole: [] },
  { id: "goals-v2:presets", bin: ["Pretend daily thing"], fold: ["Pretend old goal"], foldInto: "g-1" },
  { id: "goals-v2:presets" },
  { id: "goals-v2:presets", bin: [], fold: [], laterField: 1 },
];

/** Rows both validators refuse. */
export const BAD_GOALS_PREFS: Record<string, unknown>[] = [
  { id: "goals-v2:start" },
  { id: "goals-v2:start", month: "2026-13" },
  { id: "goals-v2:start", month: "2026-12-01" },
  { id: "goals-v2:start", month: "2026-12", updatedAt: -1 },
  { id: "goals-v2:setup" },
  { id: "goals-v2:setup", doneOn: "2026-02-30" },
  { id: "goals-v2:setup", offeredOn: "soon" },
  { id: "goals-v2:earned", hits: ["g-1"], whole: [] },
  { id: "goals-v2:earned", hits: ["g-1|2026-13"], whole: [] },
  { id: "goals-v2:earned", hits: [], whole: [""] },
  { id: "goals-v2:earned", hits: "g-1|2026-11", whole: [] },
  { id: "goals-v2:earned" },
  { id: "goals-v2:presets", bin: "Pretend" },
  { id: "goals-v2:presets", bin: [""] },
  { id: "goals-v2:presets", fold: ["x".repeat(201)] },
  { id: "goals-v2:presets", bin: Array.from({ length: 51 }, (_, i) => `g${i}`) },
  { id: "goals-v2:presets", foldInto: "" },
  { id: "goals-v2:later-thing", any: 1 },
];
