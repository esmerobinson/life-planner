import { useContext, useMemo, useState } from "react";
import { tickItem, untickItem } from "../data/repo";
import { addDays } from "../domain/dates";
import { shortDate, timeLabel } from "../domain/display";
import type { AreaId, ISODate, Item, Weekday } from "../domain/types";
import { itemRows, weekDays, weekOf, type WeekDay, type WeekRow } from "../domain/week";
import { meetingRows } from "../domain/meetings";
import { shownInRoutine } from "../domain/dailyRoutine";
import { isRepeating } from "../domain/habits";
import { INBOX_TILE, NAV } from "./areas";
import { HOME_WORDS } from "./HomeTabs";
import { useSaveError } from "./messages";
import { usePanel } from "./panelContext";
import { ShellContext } from "./shellContext";
import { useTickBox, type TickHandler } from "./TaskRow";
import { useHubData } from "./useHubData";
import { useRoutineSteps } from "./useRoutineHabits";

const NAME: Record<Weekday, string> = {
  mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday",
};
const SHORT: Record<Weekday, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

/** An area's tile (colour and icon), as the sidebar has it; the Inbox has its own. */
export function areaTile(areaId: AreaId) {
  return areaId === "inbox" ? INBOX_TILE : (NAV.find((n) => n.id === areaId) ?? INBOX_TILE);
}

/** The small area tile of the week's strips (18px, 13px icon: the approved week view, 1·3 A). */
export function AreaTile({ areaId }: { areaId: AreaId }) {
  const t = areaTile(areaId);
  return (
    <span className="week-tile" style={{ background: t.tile }}>
      <img src={t.icon} alt="" />
    </span>
  );
}

/** "This week", "Last week", "Next week", or "Week of 7 Dec". */
function weekTitle(monday: ISODate, today: ISODate): string {
  const now = weekOf(today);
  if (monday === now) return HOME_WORDS.thisWeek;
  if (monday === addDays(now, -7)) return HOME_WORDS.lastWeek;
  if (monday === addDays(now, 7)) return HOME_WORDS.nextWeek;
  return HOME_WORDS.weekOf(shortDate(monday, today));
}

/**
 * Home's "This week" tab (Esme, 17 and 25 Nov 2026), the approved Repeating week view (app
 * design queue 1·3 A) extended to everything: Monday to Sunday as seven columns (stacked on the
 * phone), each thing a small strip with its area tile, today outlined. To-dos on the day they
 * are planned for or due, project sessions, habits on their days; timed ones first with their
 * time. What's still open from an earlier day sits in "From before" on today; days past show
 * what was done. Ticking works as everywhere (the sparkle, What did you do?); tapping a title
 * opens the side panel. Previous / Next week move a week at a time.
 *
 * `only="repeats"` is the Repeating page's "This week" switch (the same pick, 1·3 A, before it
 * was extended): the same week with only the repeating to-dos, no meetings. There every repeat
 * shows on its days, routine ones too, as the page's By area list has them (builder's call).
 */
export function WeekView({ today, only }: { today: ISODate; only?: "repeats" }) {
  const { items, meetings, refresh, loaded, error } = useHubData(today);
  const shell = useContext(ShellContext);
  const { attempt, saveError } = useSaveError();
  const [offset, setOffset] = useState(0);
  const monday = addDays(weekOf(today), offset * 7);
  // A habit in Today's routine shows there instead, on the days its step shows (Esme, 30 Nov
  // 2026; dailyRoutine.ts shownInRoutine, the one rule). Until the steps are read, habits wait.
  const steps = useRoutineSteps();
  const days = useMemo(() => {
    const sorted = [...items].sort((a, b) => a.title.localeCompare(b.title));
    if (only === "repeats") return weekDays(itemRows(sorted.filter(isRepeating), monday, today), monday, today);
    const inRoutine = (h: Item, date: ISODate) => steps === null || shownInRoutine(h, steps, date, items);
    // Other sources add their rows here, beside the items': her meetings (Meetings Phase 1), timed rows.
    return weekDays([...itemRows(sorted, monday, today, inRoutine), ...meetingRows(meetings, monday, today)], monday, today);
  }, [items, meetings, monday, today, steps, only]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  async function changed() {
    await refresh();
    await shell?.refresh();
  }
  const tick: TickHandler = async (id, saved) => {
    if (!(await attempt(() => tickItem(id, today)))) return false;
    saved?.(); // the sparkle, on the ticked box
    await changed();
    return true;
  };
  async function untick(id: string) {
    if (await attempt(() => untickItem(id, today))) await changed();
  }

  const range = `${shortDate(monday, today)} – ${shortDate(addDays(monday, 6), today)}`;
  return (
    <div className="week-view">
      <div className="week-head">
        <h2>
          {weekTitle(monday, today)} <small>{range}</small>
        </h2>
        <div className="btn-group week-nav">
          <button type="button" className="btn-secondary" onClick={() => setOffset((o) => o - 1)}>
            {HOME_WORDS.previous}
          </button>
          {offset !== 0 && (
            <button type="button" className="btn-secondary" onClick={() => setOffset(0)}>
              {HOME_WORDS.backToThisWeek}
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={() => setOffset((o) => o + 1)}>
            {HOME_WORDS.next}
          </button>
        </div>
      </div>
      {error && <p>{error}</p>}
      {saveError && <p className="form-message">{saveError}</p>}
      {/* Drawn once the items are in, so a day never shows empty first. */}
      {loaded && !error && (
        <div className="week-cols">
          {days.map((d) => (
            <Day key={d.date} day={d} byId={byId} today={today} onTick={tick} onUntick={untick} />
          ))}
        </div>
      )}
    </div>
  );
}

function Day({
  day, byId, today, onTick, onUntick,
}: { day: WeekDay; byId: Map<string, Item>; today: ISODate; onTick: TickHandler; onUntick: (id: string) => Promise<void> }) {
  const row = (r: WeekRow) => <Row key={r.key} row={r} item={r.itemId ? byId.get(r.itemId) : undefined} today={today} onTick={onTick} onUntick={onUntick} />;
  return (
    <section className={day.isToday ? "week-day is-today" : "week-day"} aria-label={`${NAME[day.weekday]}${day.isToday ? ", today" : ""}`}>
      <h3>
        {SHORT[day.weekday]} <small>{`${Number(day.date.slice(8))}${day.isToday ? ` · ${HOME_WORDS.todayMark}` : ""}`}</small>
      </h3>
      {day.rows.length > 0 && <ul className="week-list">{day.rows.map(row)}</ul>}
      {day.fromBefore.length > 0 && (
        <>
          <h4 className="week-before-head">{HOME_WORDS.fromBefore}</h4>
          <ul className="week-list" aria-label={HOME_WORDS.fromBefore}>
            {day.fromBefore.map(row)}
          </ul>
        </>
      )}
    </section>
  );
}

/** One small strip: the tick box (when it ticks here), the time, the area tile and title, a small line. */
function Row({
  row, item, today, onTick, onUntick,
}: { row: WeekRow; item: Item | undefined; today: ISODate; onTick: TickHandler; onUntick: (id: string) => Promise<void> }) {
  const panel = usePanel();
  const opens = row.itemId ?? row.openId;
  // The tile sits at the start of the title's first line, so a long title wraps under it and
  // keeps the narrow column's width.
  const line = (
    <>
      {row.done && !row.tickable && <span className="visually-hidden">{HOME_WORDS.doneLead}</span>}
      {row.areaId && <AreaTile areaId={row.areaId} />}
      <span className="week-title">{row.title}</span>
    </>
  );
  return (
    <li className={["week-mini", row.done ? "crossed" : "", row.cancelled ? "is-cancelled" : "", row.tickable && item ? "has-tick" : ""].filter(Boolean).join(" ")}>
      {row.tickable && item && <WeekTick item={item} today={today} done={row.done} onTick={onTick} onUntick={onUntick} />}
      <span className="week-text">
        {row.time && <span className="week-time">{timeLabel(row.time)}</span>}
        {panel && opens ? (
          <button type="button" className={row.kind === "meeting" ? "week-open is-meeting" : "week-open"} onClick={() => panel.open(opens)}>
            {line}
          </button>
        ) : (
          <span className="week-line">{line}</span>
        )}
        {row.detail && <span className="week-detail">{row.detail}</span>}
      </span>
    </li>
  );
}

/** The strips' own tick box (TaskRow's), so a tick here sparkles and asks What did you do? the same. */
function WeekTick({
  item, today, done, onTick, onUntick,
}: { item: Item; today: ISODate; done: boolean; onTick: TickHandler; onUntick: (id: string) => Promise<void> }) {
  const box = useTickBox(item, today, { onTick, onUntick, crossed: done });
  return (
    <input type="checkbox" className="tick" data-reload-safe="" aria-label={box.label} checked={box.checked} onChange={box.onChange} />
  );
}
