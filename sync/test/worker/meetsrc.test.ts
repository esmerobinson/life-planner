import { describe, expect, it } from "vitest";
import { GOOD_MEETSRC, INVALID_MEETSRC, SRC_ID, VALID_MEETSRC } from "../../shared/meetsrcRows";
import { GOOD_SUGGESTION, INVALID_SUGGESTIONS, VALID_SUGGESTIONS } from "../../shared/suggestionRows";
import { MEETSRC_TABLE, validMeetsrcRow } from "../../src/meetsrc";
import { SUGGESTIONS_TABLE, validSuggestionRow } from "../../src/suggestions";
import { MEETINGS_TABLE } from "../../src/meetings";
import { FAKE_DUE_TOKEN, FAKE_DUE_URL } from "./due/fakeDue";
import { call, change, DEVICE_A, errorOf, pullAll, storedRows, sync, T0 } from "./helpers";

describe("calendar copies (meetsrc, Meetings Phase 2)", () => {
  it.each(VALID_MEETSRC)("accepts %s", (_name, row) => {
    expect(validMeetsrcRow(row, String(row.id))).toBe(true);
  });

  it.each(INVALID_MEETSRC)("refuses %s", (_name, row) => {
    expect(validMeetsrcRow(row, String(row.id))).toBe(false);
  });

  it("refuses a row whose own id isn't the change's id", () => {
    expect(validMeetsrcRow(GOOD_MEETSRC, "ek-fedcba9876543210fedcba9876543210")).toBe(false);
  });

  it("the Worker takes one from the Mac and hands it to the phone as it was", async () => {
    const res = await sync(DEVICE_A, 0, [change(SRC_ID, T0 - 1, GOOD_MEETSRC, MEETSRC_TABLE)]);
    expect(res.status).toBe(200);
    const { changes } = await pullAll("device-bbbb");
    expect(changes).toEqual([{ table: "meetsrc", id: SRC_ID, updatedAt: T0 - 1, data: GOOD_MEETSRC }]);
  });

  it("a malformed one is refused (400 bad_change) and nothing in the request is applied", async () => {
    const res = await call("/v1/sync", {
      method: "POST",
      body: { deviceId: DEVICE_A, cursor: 0, changes: [change("ok", 1), change(SRC_ID, 2, { ...GOOD_MEETSRC, startsAt: "soon" }, MEETSRC_TABLE)] },
    });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe("bad_change");
    expect(await storedRows()).toEqual([]);
  });

  it("a calendar change starts a Due run soon after (moved, cancelled); a suggestion never does", async () => {
    const env = { envOverride: { DUE_TOKEN: FAKE_DUE_TOKEN, DUE_BASE_URL: FAKE_DUE_URL } };
    const runs = async (table: string, id: string, data: Record<string, unknown>) => {
      const later: Promise<unknown>[] = [];
      await sync(DEVICE_A, 0, [change(id, T0 - 1, data, table)], {
        ...env,
        deps: { dueFetch: (async () => new Response("{}", { status: 503 })) as typeof fetch, waitUntil: (p) => void later.push(p) },
      });
      await Promise.all(later);
      return later.length;
    };
    expect(await runs(MEETSRC_TABLE, SRC_ID, GOOD_MEETSRC)).toBe(1);
    expect(await runs(MEETSRC_TABLE, SRC_ID, { ...GOOD_MEETSRC, status: "cancelled" })).toBe(1);
    expect(await runs(SUGGESTIONS_TABLE, String(GOOD_SUGGESTION.id), GOOD_SUGGESTION)).toBe(0);
  });

  it("the Mac's first copy of an imported meeting (stamped 1) never beats her own edit", async () => {
    const id = "m-ek-0123456789abcdef0123456789abcdef";
    const hers = { id, src: { table: "meetsrc", id: SRC_ID }, areaId: "admin", status: "on", createdAt: "2026-12-01", place: "Side door" };
    await sync("device-phone1", 0, [change(id, T0 - 5, hers, MEETINGS_TABLE)]);
    const stub = { id, src: { table: "meetsrc", id: SRC_ID }, areaId: "admin", status: "on", createdAt: "2026-12-01" };
    const { body } = await sync(DEVICE_A, 0, [change(id, 1, { ...stub, updatedAt: 1 }, MEETINGS_TABLE)]);
    expect(body.applied).toBe(0);
    expect((body.changes.at(-1)!.data as Record<string, unknown>).place).toBe("Side door");
  });
});

describe("suggestions (Meetings Phase 2)", () => {
  it.each(VALID_SUGGESTIONS)("accepts %s", (_name, row) => {
    expect(validSuggestionRow(row, String(row.id))).toBe(true);
  });

  it.each(INVALID_SUGGESTIONS)("refuses %s", (_name, row) => {
    expect(validSuggestionRow(row, String(row.id))).toBe(false);
  });

  it("the Worker takes one and refuses a malformed one", async () => {
    expect((await sync(DEVICE_A, 0, [change(String(GOOD_SUGGESTION.id), 1, GOOD_SUGGESTION, SUGGESTIONS_TABLE)])).status).toBe(200);
    expect((await sync(DEVICE_A, 0, [change("s-x", 2, { ...GOOD_SUGGESTION, id: "s-x", status: "maybe" }, SUGGESTIONS_TABLE)])).status).toBe(400);
  });
});
