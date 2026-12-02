// Goals v2: the limits the validators and the forms share (no imports, so anything may use them).

/** The most focus goals (Layout A's spotlight). */
export const MAX_FOCUS = 4;
/** The longest "After I…" anchor on a habit (characters). */
export const MAX_AFTER = 120;
/** The most earlier goals an item remembers (newest kept). */
export const MAX_FORMER_GOALS = 20;
/** The longest dream line (`why`, characters). */
export const MAX_DREAM_WHY = 1000;
/** The longest dream or goal title the new forms take (older rows may be longer; never refused). */
export const MAX_TITLE = 200;
/** The most if-then plans on a goal, and the longest part of one. */
export const MAX_IF_THEN = 8;
export const MAX_IF_THEN_TEXT = 200;
/** The most checkpoints on a goal. */
export const MAX_CHECKPOINTS = 12;
/** The most measure updates a goal keeps (the latest). */
export const MAX_MEASURE_LOG = 400;
/** The longest measure unit ("jars"). */
export const MAX_MEASURE_UNIT = 40;
/** The largest measure or checkpoint number. */
export const MAX_MEASURE_NUMBER = 1_000_000_000_000;
/** The most Journal links on a goal (each source at most twice is plenty). */
export const MAX_JOURNAL_LINKS = 12;
/** The workbooks' card counts (BPD 151, DBT skills 91). */
export const WORKBOOK_CARDS = { "workbook-bpd": 151, "workbook-dbt": 91 } as const;
