import { dayLabel, monthName, timeLabel } from "../../domain/display";
import type { ContentCard, ContentStage } from "../../domain/content";
import type { ISODate } from "../../domain/types";

/**
 * PROVISIONAL WORDING (content planning, 1 Dec 2026; for Esme and Design): every line the Content
 * area's Board, Posting schedule and Reel Lab say, in one place so they can be reworded at once.
 */
export const CONTENT_WORDS = {
  // The tabs on the Content area page (her three, then the area's usual page)
  tabs: { board: "Board & to-dos", reellab: "Reel Lab", schedule: "Posting schedule" },
  /** Under the Board on the first tab: the Content area page (her content to-dos, ideas, habits, goals). */
  todosHeading: "Content to-dos",
  tabList: "Content",
  /** The Board's columns. */
  stages: {
    idea: "Idea",
    scripted: "Scripted",
    filmed: "Filmed",
    edited: "Edited",
    scheduled: "Scheduled",
    posted: "Posted",
  } satisfies Record<ContentStage, string>,
  // The Board
  addPlaceholder: "A new idea…",
  addLabel: "New card title",
  add: "Add idea",
  emptyColumn: "Nothing here",
  /** The arrow icon's menu (Move to…), and its tooltip. */
  moveTo: "Move to…",
  moveLabel: (title: string) => `Move to: ${title}`,
  moveGroup: (title: string) => `Move ${title} to`,
  /** The calendar icon's menu (the post day), and its tooltip. */
  postOn: "Post on",
  postOnLabel: (title: string) => `Post on: ${title}`,
  postOnGroup: (title: string) => `When to post ${title}`,
  nextSlots: "Next posting days",
  dayField: "Day",
  timeField: "Time (optional)",
  set: "Set",
  clear: "No day",
  /** Under a card's title: its post day, and time. */
  postLine: (date: ISODate, today: ISODate, time?: string) => `Post ${dayLabel(date, today)}${time ? ` · ${timeLabel(time)}` : ""}`,
  postedLine: (date: ISODate, today: ISODate) => `Posted ${dayLabel(date, today)}`,
  late: (days: number) => `${days} ${days === 1 ? "day" : "days"} late`,
  fromReelLab: "From Reel Lab",
  fromPlanner: "From Reel Lab planner",
  /** For screen readers on the Board: "Filmed column, 3 cards". */
  columnLabel: (stage: string, n: number) => `${stage}, ${n} ${n === 1 ? "card" : "cards"}`,
  // The Posting schedule
  comingUp: "Coming up",
  thisWeek: "This week",
  nextWeek: "Next week",
  weekOf: (mondayShort: string) => `Week of ${mondayShort}`,
  slot: "Posting day",
  openSlot: "Open slot",
  planCard: "Plan a card",
  planLabel: (day: string) => `Plan a card for ${day}`,
  nothingToPlan: "Every card has a day. Add an idea on the Board.",
  notPostedYet: "Not posted yet",
  noDayYet: "Scheduled, no day yet",
  postedLog: "Posted",
  openPost: "Open the post",
  nothingPosted: "Nothing posted yet.",
  // The monthly review
  review: (month: string) => `${monthName(`${month}-01`)} review`,
  prevMonth: "Previous month",
  nextMonth: "Next month",
  wentOut: (n: number, slots: number, used: number) =>
    `${n} posted · ${used} of ${slots} posting days used`,
  plannedRest: (n: number) => `${n} more planned this month`,
  inThePipe: "In the pipe",
  nothingWentOut: "Nothing went out this month.",
  // The card's side panel
  kicker: "Content",
  title: "Title",
  stage: "Stage",
  postDay: "Post on",
  postTime: "Time (optional)",
  remind: "Remind me to post (puts “Post: …” on Today that day)",
  remindNeedsDay: "Pick a post day to get a reminder.",
  notes: "Notes",
  link: "Reference link",
  postedUrl: "Link to the post",
  save: "Save",
  delete: "Delete",
  needsTitle: "A title is needed.",
  badLink: "A link starts with https:// (or just paste the address).",
  todos: "To-dos for this",
  addTodo: "Add",
  addTodoPlaceholder: "e.g. Film the projection piece",
  addTodoLabel: "New to-do for this card",
  noTodos: "No to-dos yet.",
  fromBrief: (id: string) => `From Reel Lab brief ${id}`,
  fromPick: (code: string) => `From starred reel ${code}`,
  fromPlannerPanel: "From Reel Lab planner (made once; later changes there don't come across yet)",
  openBoard: "Open the Reel Lab board",
  // Reel Lab
  reelLabIntro: "Your briefs and starred reels from Reel Lab. Make one a card to put it on the Board.",
  importButton: "Import from Reel Lab",
  importHelp: "Choose esmeworld-export.json from your video-library folder (made by /reel-lab).",
  imported: (briefs: number, picks: number, skipped: number) =>
    `Imported ${briefs} ${briefs === 1 ? "brief" : "briefs"} and ${picks} starred ${picks === 1 ? "reel" : "reels"}${skipped ? ` (${skipped} left out)` : ""}.`,
  /** After the line above, when the export carried Planner posts. */
  plannerImported: (posts: number, made: number) =>
    ` ${posts} Planner ${posts === 1 ? "post" : "posts"}: ${made} new ${made === 1 ? "card" : "cards"} on the Board.`,
  notAnExport: "That file isn't a Reel Lab export. Nothing changed.",
  tooBig: "That export is too big to bring in. Nothing changed.",
  olderExport: "That export is older than the one already here. Nothing changed.",
  importFailed: "The import didn't work. Nothing changed.",
  lastImported: (day: string) => `Last imported ${day}`,
  nothingImported: "Nothing imported yet.",
  briefs: "Briefs",
  picks: "Starred reels",
  noBriefs: "No briefs in the last import.",
  noPicks: "No starred reels in the last import.",
  makeCard: "Make it a card",
  makeCardLabel: (title: string) => `Make it a card: ${title}`,
  onBoard: "On the Board",
  onBoardLabel: (title: string) => `On the Board: ${title}`,
  target: (date: string) => `Target ${date}`,
  fit: (n: number) => `Fit ${n}/5`,
  watch: "Watch",
  // Elsewhere
  binChip: "Content",
  searchGroup: "Content",
  searchMeta: (c: ContentCard, today: ISODate) =>
    `Content · ${CONTENT_WORDS.stages[c.stage]}${c.postDate ? ` · Post ${dayLabel(c.postDate, today)}` : ""}`,
};
