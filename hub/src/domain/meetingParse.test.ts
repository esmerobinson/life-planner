import { parseMeetingLine, parseTime } from "./meetingParse";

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
