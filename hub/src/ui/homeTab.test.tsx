import { act, renderHook } from "@testing-library/react";
import { HOME_TAB_KEY, readHomeTab, saveHomeTab, useHomeTab } from "./homeTab";

beforeEach(() => localStorage.clear());

describe("Home's tab, remembered on this device for the day", () => {
  it("opens on Today with nothing kept", () => {
    expect(readHomeTab("2026-11-25")).toBe("today");
  });

  it("keeps the last tab for the rest of the day; a new day opens on Today", () => {
    saveHomeTab("week", "2026-11-25");
    expect(readHomeTab("2026-11-25")).toBe("week");
    expect(readHomeTab("2026-11-26")).toBe("today");
  });

  it("anything unreadable kept is Today", () => {
    localStorage.setItem(HOME_TAB_KEY, "not json");
    expect(readHomeTab("2026-11-25")).toBe("today");
    localStorage.setItem(HOME_TAB_KEY, JSON.stringify({ tab: "elsewhere", day: "2026-11-25" }));
    expect(readHomeTab("2026-11-25")).toBe("today");
  });

  it("storage that throws (a private window) just means Today, and switching still works", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { result } = renderHook(() => useHomeTab("2026-11-25"));
    expect(result.current[0]).toBe("today");
    act(() => result.current[1]("habits"));
    expect(result.current[0]).toBe("habits");
    get.mockRestore();
    set.mockRestore();
  });

  it("the hook switches and remembers; when the day turns (3am) it goes back to Today", () => {
    const { result, rerender } = renderHook(({ day }) => useHomeTab(day), { initialProps: { day: "2026-11-25" } });
    act(() => result.current[1]("week"));
    expect(result.current[0]).toBe("week");
    expect(readHomeTab("2026-11-25")).toBe("week");
    rerender({ day: "2026-11-26" });
    expect(result.current[0]).toBe("today");
  });
});
