import { looksLikeCall, parseMeetingLine, parseTime } from "./meetingParse";

// Tuesday 1 December 2026.
const TODAY = "2026-12-01";

describe("the easy add's one line", () => {
  it.each([
    ["Dentist Thu 3pm", { title: "Dentist", date: "2026-12-03", start: "15:00" }],
    ["Lunch with Bea tomorrow at 12:30", { title: "Lunch with Bea", date: "2026-12-02", start: "12:30" }],
    ["Call Ana today 9.30am", { title: "Call Ana", date: "2026-12-01", start: "09:30" }],
    ["Pretend check-up on Friday at 10 am", { title: "Pretend check-up", date: "2026-12-04", start: "10:00" }],
    ["Consulta amanhã às 15h", { title: "Consulta", date: "2026-12-02", start: "15:00" }],
    ["Almoço sexta 13h30", { title: "Almoço", date: "2026-12-04", start: "13:30" }],
    ["Team sync 15:00 mon", { title: "Team sync", date: "2026-12-07", start: "15:00" }],
    ["Picnic sat noon", { title: "Picnic", date: "2026-12-05", start: "12:00" }],
    ["Midnight thing today 12am", { title: "Midnight thing", date: "2026-12-01", start: "00:00" }],
  ])("%s", (line, want) => {
    expect(parseMeetingLine(line, TODAY, "08:00")).toEqual(want);
  });

  it("today's weekday: today while its time is to come, else next week", () => {
    expect(parseMeetingLine("Yoga tue 6pm", TODAY, "08:00").date).toBe("2026-12-01");
    expect(parseMeetingLine("Yoga tue 6pm", TODAY, "19:00").date).toBe("2026-12-08");
  });

  it("no day or no time: only what it found (she picks the rest)", () => {
    expect(parseMeetingLine("Dentist 3pm", TODAY)).toEqual({ title: "Dentist", start: "15:00" });
    expect(parseMeetingLine("Dentist Thursday", TODAY)).toEqual({ title: "Dentist", date: "2026-12-03" });
    expect(parseMeetingLine("Dentist", TODAY)).toEqual({ title: "Dentist" });
  });

  it("numbers that aren't times stay in the title", () => {
    expect(parseMeetingLine("Room 12 tomorrow 2pm", TODAY)).toEqual({ title: "Room 12", date: "2026-12-02", start: "14:00" });
    expect(parseTime("25h")).toBeNull();
    expect(parseTime("13pm")).toBeNull();
  });
});

describe("fix round 1: names that are also weekdays (review I7)", () => {
  it.each([
    ["Coffee with Dom tomorrow 3pm", { title: "Coffee with Dom", date: "2026-12-02", start: "15:00" }],
    ["Almoço com Sex amanhã 13h", { title: "Almoço com Sex", date: "2026-12-02", start: "13:00" }],
    ["Lunch with Sat today 1pm", { title: "Lunch with Sat", date: "2026-12-01", start: "13:00" }],
    ["Call Dom 5pm", { title: "Call Dom", start: "17:00" }],
    ["Ver Ter e Bea amanhã 10h", { title: "Ver Ter e Bea", date: "2026-12-02", start: "10:00" }],
    ["Yoga dom 10h", { title: "Yoga", date: "2026-12-06", start: "10:00" }],
    ["Dentist Sat 9am", { title: "Dentist", date: "2026-12-05", start: "09:00" }],
    ["Dentist sexta-feira 9h", { title: "Dentist", date: "2026-12-04", start: "09:00" }],
    ["Dentist Sexta 9h", { title: "Dentist", date: "2026-12-04", start: "09:00" }],
  ])("%s", (line, want) => {
    expect(parseMeetingLine(line, TODAY, "08:00")).toEqual(want);
  });

  it("an explicit today or tomorrow beats a weekday word (which stays in the title)", () => {
    expect(parseMeetingLine("Mon prep tomorrow 9am", TODAY, "08:00")).toEqual({ title: "Mon prep", date: "2026-12-02", start: "09:00" });
  });
});

describe("fix round 1: a call in the easy add (review M9)", () => {
  it.each([["Call Ana 9.30am", true], ["Zoom with Bea tomorrow 2pm", true], ["Ligação com Ana 10h", true], ["Dentist Thu 3pm", false]])("%s → call %s", (line, call) => {
    expect(looksLikeCall(parseMeetingLine(line, TODAY).title)).toBe(call);
  });
});
