import { describe, expect, it } from "vitest";
import { GOOD_BRIEF, GOOD_CARD, GOOD_FOCUS, GOOD_INBOX, GOOD_REELLAB, GOOD_STAR, GOOD_TRIAGE, INVALID_CONTENT, VALID_CONTENT } from "../../shared/contentRows";
import { CONTENT_TABLE, validContentRow } from "../../src/content";
import { FAKE_DUE_TOKEN, FAKE_DUE_URL } from "./due/fakeDue";
import { call, change, DEVICE_A, errorOf, pullAll, storedRows, sync, T0 } from "./helpers";

describe("content rows (content planning)", () => {
  it.each(VALID_CONTENT)("accepts %s", (_name, row) => {
    expect(validContentRow(row, String(row.id))).toBe(true);
  });

  it.each(INVALID_CONTENT)("refuses %s", (_name, row) => {
    expect(validContentRow(row, String(row.id))).toBe(false);
  });

  it("refuses a row whose own id isn't the change's id", () => {
    expect(validContentRow(GOOD_CARD, "c-2")).toBe(false);
  });

  it("the Worker takes a card and the Reel Lab snapshot and hands them to another device as they were", async () => {
    const res = await sync(DEVICE_A, 0, [change("c-1", T0 - 2, GOOD_CARD, CONTENT_TABLE), change("reellab", T0 - 1, GOOD_REELLAB, CONTENT_TABLE)]);
    expect(res.status).toBe(200);
    expect(await storedRows()).toHaveLength(2);
    const { changes } = await pullAll("device-bbbb");
    expect(changes).toEqual([
      { table: "content", id: "c-1", updatedAt: T0 - 2, data: GOOD_CARD },
      { table: "content", id: "reellab", updatedAt: T0 - 1, data: GOOD_REELLAB },
    ]);
  });

  it("a starred reel, then unstarred on another device, reaches every device as the last word (3 Dec 2026)", async () => {
    await sync(DEVICE_A, 0, [change("star-PRETEND01", T0 - 2, GOOD_STAR, CONTENT_TABLE)]);
    await sync("device-bbbb", 0, [change("star-PRETEND01", T0 - 1, { ...GOOD_STAR, on: false }, CONTENT_TABLE)]);
    const { changes } = await pullAll("device-cccc");
    expect(changes).toEqual([{ table: "content", id: "star-PRETEND01", updatedAt: T0 - 1, data: { ...GOOD_STAR, on: false } }]);
  });

  it("a triage, the inbox mark and a focus note travel to another device; a later triage is the last word (15 Dec 2026)", async () => {
    await sync(DEVICE_A, 0, [
      change("triage-PRETEND01", T0 - 3, GOOD_TRIAGE, CONTENT_TABLE),
      change("inbox", T0 - 3, GOOD_INBOX, CONTENT_TABLE),
      change("focus-2026-12", T0 - 3, GOOD_FOCUS, CONTENT_TABLE),
    ]);
    await sync("device-bbbb", 0, [change("triage-PRETEND01", T0 - 1, { ...GOOD_TRIAGE, choice: "skip" }, CONTENT_TABLE)]);
    const { changes } = await pullAll("device-cccc");
    expect(changes.find((c: { id: string }) => c.id === "triage-PRETEND01")).toEqual({ table: "content", id: "triage-PRETEND01", updatedAt: T0 - 1, data: { ...GOOD_TRIAGE, choice: "skip" } });
    expect(changes.map((c: { id: string }) => c.id).sort()).toEqual(["focus-2026-12", "inbox", "triage-PRETEND01"]);
  });

  it("a deleted brief travels to another device; a later restore on a second device is the last word (15 Dec 2026)", async () => {
    await sync(DEVICE_A, 0, [change("brief-I-901", T0 - 3, GOOD_BRIEF, CONTENT_TABLE)]);
    const restored = { id: "brief-I-901", kind: "brief", brief: "I-901", status: "on", createdAt: "2026-12-15" };
    await sync("device-bbbb", 0, [change("brief-I-901", T0 - 1, restored, CONTENT_TABLE)]);
    const { changes } = await pullAll("device-cccc");
    expect(changes).toEqual([{ table: "content", id: "brief-I-901", updatedAt: T0 - 1, data: restored }]);
  });

  it("a malformed card is refused (400 bad_change) and nothing in the request is applied", async () => {
    const res = await call("/v1/sync", {
      method: "POST",
      body: { deviceId: DEVICE_A, cursor: 0, changes: [change("ok", 1), change("c-1", 2, { ...GOOD_CARD, stage: "drafted" }, CONTENT_TABLE)] },
    });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe("bad_change");
    expect(await storedRows()).toEqual([]);
  });

  it("the table name is exact", async () => {
    const res = await sync(DEVICE_A, 0, [change("c-1", 1, GOOD_CARD, "Content")]);
    expect(res.status).toBe(400);
  });

  it("a card change never starts a Due run (its reminder is an ordinary to-do)", async () => {
    const later: Promise<unknown>[] = [];
    await sync(DEVICE_A, 0, [change("c-1", T0 - 1, GOOD_CARD, CONTENT_TABLE)], {
      envOverride: { DUE_TOKEN: FAKE_DUE_TOKEN, DUE_BASE_URL: FAKE_DUE_URL },
      deps: { dueFetch: (async () => new Response("{}", { status: 503 })) as typeof fetch, waitUntil: (p) => void later.push(p) },
    });
    expect(later).toHaveLength(0);
  });
});
