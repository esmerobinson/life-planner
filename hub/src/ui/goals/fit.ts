// Goals v2 on the phone (design 5.2; reviews I7 and N2): how the focus cards and "Other goals" share
// the height so the page never scrolls and every focus card keeps its band and status line.
//
// The numbers mirror styles/goalsV2.css (change both together). They are what the CSS gives each part
// at its smallest; the e2e at 375×667 and 390×844 checks them in a real browser.

/** A "Focus" or "Other goals" heading: 18px h2 (about 22px) + 10px below. */
export const SUB_H = 32;
/** Gap between focus cards, and the room under the focus row before the shelf. */
export const CARD_GAP = 8;
export const FOCUS_MARGIN = 16;
/** A phone strip: 10px padding, the title row (the 30px menu button), 8px gap, the status line, 10px. */
export const STRIP_H = 88;
export const STRIP_GAP = 8;
/** "Other goals (N)" folded into one strip. */
export const FOLDED_H = 44;
/**
 * A focus card at its slim tier (card ≤ 110px): band 2 + 24 (the slim menu button) + 2, body 4 + the
 * status line (17 + 2 + the 6px bar) + 4. 61px, rounded up.
 */
export const CARD_SLIM = 62;
/** Its micro tier (card ≤ 60px): the "N of M" words go, padding 2px; band and status word and bar stay. */
export const CARD_MICRO = 58;

export interface PhoneLayout {
  /** "Other goals" folds into one strip. */
  fold: boolean;
  /** Even folded it's tight: the two section headings are hidden visually (Change focus moves to the header). */
  tight: boolean;
  /** Each focus card's height. */
  card: number;
}

/** A phone this wide (2 × the 220px card minimum + a gap) shows focus cards two across (goalsV2.css). */
export const TWO_COLUMNS_FROM = 448;

/**
 * How the phone's main area (`h` px tall, `w` wide, below the header) is shared by `focus` cards and
 * `shelf` strips. Only a starting point: the page then measures itself (useDrop.ts).
 */
export function phoneLayout(h: number, focus: number, shelf: number, w = 0): PhoneLayout {
  const rows = w >= TWO_COLUMNS_FROM && focus >= 2 ? Math.ceil(focus / 2) : focus;
  const gaps = Math.max(0, rows - 1) * CARD_GAP;
  const heads = (focus ? SUB_H : 0) + (shelf ? SUB_H : 0);
  const per = (rest: number) => (rows ? rest / rows : Infinity);
  const strips = shelf ? shelf * STRIP_H + (shelf - 1) * STRIP_GAP + (focus ? FOCUS_MARGIN : 0) : 0;
  const open = per(h - heads - strips - gaps);
  if (open >= CARD_SLIM) return { fold: false, tight: false, card: open };
  const folded = shelf ? FOLDED_H + (focus ? FOCUS_MARGIN : 0) : 0;
  const shut = per(h - heads - folded - gaps);
  if (shut >= CARD_SLIM) return { fold: shelf > 0, tight: false, card: shut };
  return { fold: shelf > 0, tight: true, card: per(h - folded - gaps) };
}

/** The main area's height on a phone window (an estimate for tests: top bar, header and bottom room). */
export function phoneMainHeight(window: { w: number; h: number; safeTop: number; safeBottom: number }): number {
  const TOP_BAR = 54; // 6 + the 36px back button + 12 (phone.css .phone-top)
  const HEADER = 44; // the Goals header's buttons + 10px below
  const BOTTOM = 126; // .app-content padding-bottom on the phone (add.css), plus the safe area
  return window.h - window.safeTop - TOP_BAR - HEADER - BOTTOM - window.safeBottom;
}
