// The easy add (Meetings Phase 2; Esme, 1 Dec 2026: "a calendar link + easy add"; design 7.3: a
// small local parser, English and Portuguese, no AI): one line like "Dentist Thu 3pm" or
// "Consulta amanhã 15h" gives a title, a day and a time. Whatever isn't a day or a time is the
// title. A weekday is the next one (today if its time hasn't passed yet).

import { addDays } from "./dates";
import type { ISODate } from "./types";

export interface ParsedMeeting {
  title: string;
  date?: ISODate;
  start?: string;
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
  // Portuguese
  dom: 0, domingo: 0, seg: 1, segunda: 1, "segunda-feira": 1, ter: 2, "terça": 2, terca: 2, "terça-feira": 2, "terca-feira": 2,
  qua: 3, quarta: 3, "quarta-feira": 3, qui: 4, quinta: 4, "quinta-feira": 4, sex: 5, sexta: 5, "sexta-feira": 5,
  "sáb": 6, sab: 6, "sábado": 6, sabado: 6,
};
const TODAY_WORDS = new Set(["today", "tonight", "hoje"]);
const TOMORROW_WORDS = new Set(["tomorrow", "tmrw", "tmr", "amanhã", "amanha"]);
/** Little words left around a day or time ("at 3pm", "on Thu", "às 15h"): dropped from the title. */
const GLUE = new Set(["at", "on", "this", "next", "às", "as", "na", "no", "de", "@"]);

const pad = (n: number) => String(n).padStart(2, "0");
const weekdayOf = (d: ISODate) => new Date(`${d}T12:00:00Z`).getUTCDay();

/** "3pm", "3:30pm", "3.30 pm", "15:00", "15h", "15h30", "noon", "meio-dia" → "HH:MM"; else null. */
export function parseTime(word: string, next?: string): { time: string; used: number } | null {
  const w = word.toLowerCase();
  if (w === "noon" || w === "midday" || w === "meio-dia" || w === "meiodia") return { time: "12:00", used: 1 };
  const AMPM = /^(am|pm|a\.m\.|p\.m\.)$/;
  let parts: { h: string; min?: string; half: string; used: number } | null = null;
  const joined = /^(\d{1,2})(?:[:.](\d{2}))?(am|pm|a\.m\.|p\.m\.)$/.exec(w);
  if (joined) parts = { h: joined[1]!, min: joined[2], half: joined[3]!, used: 1 };
  const bare = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(w);
  if (!parts && bare && next && AMPM.test(next.toLowerCase())) parts = { h: bare[1]!, min: bare[2], half: next.toLowerCase(), used: 2 };
  if (parts) {
    let h = Number(parts.h);
    const min = Number(parts.min ?? 0);
    if (h < 1 || h > 12 || min > 59) return null;
    const pm = parts.half.startsWith("p");
    if (h === 12) h = pm ? 12 : 0;
    else if (pm) h += 12;
    return { time: `${pad(h)}:${pad(min)}`, used: parts.used };
  }
  const h24 = /^([01]?\d|2[0-3])(?::([0-5]\d)|h([0-5]\d)?)$/.exec(w);
  if (h24) return { time: `${pad(Number(h24[1]))}:${pad(Number(h24[2] ?? h24[3] ?? 0))}`, used: 1 };
  return null;
}

/** One line of the easy add. `now` is her wall-clock "HH:MM" today. */
export function parseMeetingLine(line: string, today: ISODate, now = "00:00"): ParsedMeeting {
  const words = line.trim().split(/\s+/).filter(Boolean);
  const keep: boolean[] = words.map(() => true);
  let date: ISODate | undefined;
  let start: string | undefined;
  let weekday: number | undefined;
  for (let i = 0; i < words.length; i++) {
    const raw = words[i]!;
    const w = raw.toLowerCase().replace(/[,;]$/, "");
    if (!date && weekday === undefined) {
      if (TODAY_WORDS.has(w)) { date = today; keep[i] = false; continue; }
      if (TOMORROW_WORDS.has(w)) { date = addDays(today, 1); keep[i] = false; continue; }
      if (w in WEEKDAYS) { weekday = WEEKDAYS[w]; keep[i] = false; continue; }
    }
    if (!start) {
      const t = parseTime(w, words[i + 1]?.replace(/[,;]$/, ""));
      if (t) {
        start = t.time;
        for (let k = 0; k < t.used; k++) keep[i + k] = false;
        i += t.used - 1;
        continue;
      }
    }
  }
  if (weekday !== undefined) {
    const ahead = (weekday - weekdayOf(today) + 7) % 7;
    // Today's weekday: today if its time is still to come, else next week.
    date = addDays(today, ahead === 0 && start !== undefined && start <= now ? 7 : ahead);
  }
  // Little words next to what was taken out go too ("at", "on", "às").
  for (let i = 0; i < words.length; i++) {
    if (!keep[i] || !GLUE.has(words[i]!.toLowerCase())) continue;
    const nextTaken = i + 1 < words.length && !keep[i + 1];
    const prevTaken = i > 0 && !keep[i - 1];
    if (nextTaken || (prevTaken && i === words.length - 1)) keep[i] = false;
  }
  const title = words.filter((_, i) => keep[i]).join(" ").replace(/[,;:\-–]+$/, "").trim();
  return { title, ...(date ? { date } : {}), ...(start ? { start } : {}) };
}

/** "YYYY-MM-DD" and "HH:MM" from a Date's own clock (a helper for the screens). */
export function clockOf(d: Date): { date: ISODate; time: string } {
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` as ISODate, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
