import { describe, expect, it } from "vitest";
import { INVALID_MEETINGS, VALID_MEETINGS, GOOD_MEETING } from "../../shared/meetingRows";
import { MEETINGS_TABLE, validMeetingRow } from "../../src/meetings";
import { FAKE_DUE_TOKEN, FAKE_DUE_URL } from "./due/fakeDue";
import { call, change, DEVICE_A, errorOf, pullAll, storedRows, sync, T0 } from "./helpers";

describe("meetings rows (Meetings Phase 1)", () => {
  it.each(VALID_MEETINGS)("accepts %s", (_name, row) => {
    expect(validMeetingRow(row, String(row.id))).toBe(true);
  });

  it.each(INVALID_MEETINGS)("refuses %s", (_name, row) => {
    expect(validMeetingRow(row, String(row.id))).toBe(false);
  });

  it("refuses a row whose own id isn't the change's id", () => {
    expect(validMeetingRow(GOOD_MEETING, "m-2")).toBe(false);
  });

  it("the Worker takes a meeting and hands it to another device as it was", async () => {
    const res = await sync(DEVICE_A, 0, [change("m-1", T0 - 1, GOOD_MEETING, MEETINGS_TABLE)]);
    expect(res.status).toBe(200);
    expect(await storedRows()).toHaveLength(1);
    const { changes } = await pullAll("device-bbbb");
    expect(changes).toEqual([{ table: "meetings", id: "m-1", updatedAt: T0 - 1, data: GOOD_MEETING }]);
  });

  it("a malformed meeting is refused (400 bad_change) and nothing in the request is applied", async () => {
    const bad = { ...GOOD_MEETING, start: "9am" };
    const res = await call("/v1/sync", {
      method: "POST",
      body: { deviceId: DEVICE_A, cursor: 0, changes: [change("ok", 1), change("m-1", 2, bad, MEETINGS_TABLE)] },
    });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe("bad_change");
    expect(await storedRows()).toEqual([]);
  });

  it("the table name is exact", async () => {
    const res = await sync(DEVICE_A, 0, [change("m-1", 1, GOOD_MEETING, "Meetings")]);
    expect(res.status).toBe(400);
  });

  it("any meeting change starts a Due run soon after (added, moved, deleted)", async () => {
    for (const data of [GOOD_MEETING, { ...GOOD_MEETING, start: "12:00" }, { ...GOOD_MEETING, status: "deleted", deletedAt: "2026-11-25" }]) {
      const later: Promise<unknown>[] = [];
      await sync(DEVICE_A, 0, [change("m-1", T0 - 1, data, MEETINGS_TABLE)], {
        envOverride: { DUE_TOKEN: FAKE_DUE_TOKEN, DUE_BASE_URL: FAKE_DUE_URL },
        deps: { dueFetch: (async () => new Response("{}", { status: 503 })) as typeof fetch, waitUntil: (p) => void later.push(p) },
      });
      expect(later).toHaveLength(1);
      await Promise.all(later);
    }
  });
});
