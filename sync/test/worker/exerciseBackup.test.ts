import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { MAX_BACKUP_BYTES } from "../../shared/exerciseBackup";
import { sha256Hex } from "../../src/auth";
import { call, change, DEVICE_A, errorOf, syncOk, T0 } from "./helpers";

// The exercise backup (src/exerciseBackup.ts): the reader key opens one path; only the named
// format is ever stored; off deletes it. Made-up words only.

const reader = () => env.TEST_READER_KEY;
const day = (over: Record<string, unknown> = {}) => ({
  date: "2026-12-30", words: "shared",
  exercises: [{ kind: "workbook", title: "Pretend card", answers: [{ question: "Pretend question?", answer: "Pretend answer" }] }], ...over,
});
const snap = (days: unknown[] = [day()], over: Record<string, unknown> = {}) => ({ v: 1, olderLeftOut: false, days, ...over });
const save = (body: unknown, now = T0, cursor: unknown = 0) => call(`/v1/exercise-backup?cursor=${cursor}`, { method: "POST", body, now });
const read = (query = "", opts = {}) => call(`/v1/exercises${query}`, { token: reader(), ...opts });
const turn = (on: unknown) => call("/v1/exercise-backup/switch", { method: "POST", body: { on } });

beforeEach(async () => void (await turn(true)));

it("starts off: nothing is taken or shown until she turns it on", async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM exercise_backup"), env.DB.prepare("INSERT INTO exercise_backup (id) VALUES (1)")]);
  expect(await errorOf(await save(snap()))).toBe("backup_off");
  expect(await errorOf(await read())).toBe("backup_off");
});

describe("a device that is behind", () => {
  it("can't save once a private tick or an exercise change it hasn't pulled is here, however late it arrives", async () => {
    let seen = (await syncOk(DEVICE_A, 0, [change("t1", T0)])).cursor;
    expect((await save(snap(), T0, seen)).status).toBe(200);
    for (const id of ["share:2026-12-30:exercise", "exercise-entry:2026-12-30:abc:device-aaaa", "exercise:2026-12-30:device-aaaa"]) {
      const row = { id, kind: id.split(":")[0], date: "2026-12-30", fp: "0".repeat(16), iv: "A".repeat(16), ct: "pretend", updatedAt: T0 };
      const now = (await syncOk(DEVICE_A, seen, [change(id, T0, row, "journal")])).cursor;
      const late = await save(snap(), T0 + 9, seen);
      expect([id, late.status, await errorOf(late)]).toEqual([id, 409, "backup_behind"]);
      expect((await save(snap(), T0 + 9, now)).status).toBe(200);
      seen = now;
    }
  });

  it.each(["share:2026-12-30:exercise", "exercise-entry:2026-12-30:abc:device-aaaa", "exercise-entry:2026-12-30:abc:device-aaaa-x1", "exercise:2026-12-30:device-aaaa"])(
    "from the moment %s is here, no answer shows on any day, until a copy made with it is saved",
    async (id) => {
      const stale = async () => ((await (await call("/v1/exercise-backup/state")).json()) as { stale: boolean }).stale;
      let seen = (await syncOk(DEVICE_A, 0, [change("t1", T0)])).cursor;
      const own = day({ date: "2026-12-29", exercises: [{ kind: "freeform", title: "Pretend own title", answers: [{ question: "", answer: "Pretend own words" }] }] });
      const copy = snap([day(), own]);
      await save(copy, T0, seen);
      // Anything that isn't a tick or an exercise: nothing to do with it.
      seen = (await syncOk(DEVICE_A, seen, [change("t2", T0)])).cursor;
      expect(await stale()).toBe(false);
      expect(await (await read()).text()).toContain("Pretend own words");
      const row = { id, kind: id.split(":")[0], date: "2026-12-30", fp: "0".repeat(16), iv: "A".repeat(16), ct: "pretend", updatedAt: T0 };
      const now = (await syncOk(DEVICE_A, seen, [change(id, T0, row, "journal")])).cursor;
      expect(await stale()).toBe(true);
      for (const q of ["", "?format=text"]) {
        const text = await (await read(q)).text();
        expect(text).not.toMatch(/Pretend (answer|question|own)/);
        expect(text).toContain("Pretend card");
      }
      await save(copy, T0, now); // even an unchanged copy, once it is known to be current
      expect(await stale()).toBe(false);
      expect(await (await read()).text()).toContain("Pretend own words");
    },
  );

  it("anything else it hasn't pulled doesn't matter; a cursor from another database, or none, is refused", async () => {
    const seen = (await syncOk(DEVICE_A, 0, [change("t1", T0)])).cursor;
    await syncOk(DEVICE_A, seen, [change("t2", T0)]);
    expect((await save(snap(), T0, seen)).status).toBe(200);
    expect(await errorOf(await save(snap(), T0, 999))).toBe("backup_behind");
    for (const bad of ["", "-1", "1.5", "x"]) expect(await errorOf(await save(snap(), T0, bad))).toBe("bad_cursor");
  });
});

describe("keys", () => {
  it("the reader key opens GET /v1/exercises and no other path", async () => {
    await save(snap());
    expect((await read()).status).toBe(200);
    const others: [string, string, unknown?][] = [
      ["/v1/export", "GET"], ["/v1/sync", "POST", { deviceId: "device-aaaa", cursor: 0, changes: [] }], ["/v1/pinterest-board?board=a/b", "GET"],
      ["/v1/inbox/key", "GET"], ["/v1/inbox/status", "GET"], ["/v1/inbox/drop", "POST", {}], ["/v1/inbox/keys", "POST", {}],
      ["/v1/inbox/pending", "GET"], ["/v1/inbox/report", "POST", {}],
      ["/v1/exercise-backup", "POST", snap()], ["/v1/exercise-backup/state", "GET"], ["/v1/exercise-backup/switch", "POST", { on: false }],
    ];
    for (const [i, [path, method, body]] of others.entries()) {
      expect([path, (await call(path, { method, body, token: reader(), ip: `198.51.100.${i + 1}` })).status]).toEqual([path, 401]);
    }
    expect((await read()).status).toBe(200); // the refused switch changed nothing
  });

  it("no key, a wrong key, the sync token and the inbox token don't open it; it can't be written to", async () => {
    await save(snap());
    for (const [i, token] of [null, "f".repeat(64), env.TEST_TOKEN, env.TEST_INBOX_TOKEN].entries()) {
      expect((await call("/v1/exercises", { token, ip: `198.51.100.${i + 1}` })).status).toBe(401);
    }
    expect((await read("", { method: "POST", body: {} })).status).toBe(405);
  });

  it("wrong reader keys never lock the same address out of sync; unset: 503", async () => {
    const ip = "203.0.113.77";
    for (let i = 0; i < 8; i++) await call("/v1/exercises", { token: "f".repeat(64), ip });
    expect((await read("", { ip })).status).toBe(429);
    expect((await call("/v1/export", { ip })).status).toBe(200);
    const off = await read("", { envOverride: { EXERCISE_READER_HASH: undefined } });
    expect([off.status, await errorOf(off)]).toEqual([503, "reader_not_configured"]);
  });
});

describe("what it holds", () => {
  it("the last save, whole, with when; a later one replaces it, leaving nothing of the old", async () => {
    const before = await read();
    expect([before.status, await errorOf(before)]).toEqual([404, "no_backup_yet"]);
    const saved = (await (await save(snap())).json()) as { hash: string };
    expect(saved.hash).toBe(await sha256Hex(JSON.stringify(snap())));
    expect(await (await read("", { now: T0 + 9e9 })).json()).toEqual({ savedAt: new Date(T0).toISOString(), olderLeftOut: false, days: [day()] });
    expect(await (await call("/v1/exercise-backup/state")).json()).toEqual({ on: true, hash: saved.hash, savedAt: T0, days: 1, stale: false });
    await save(snap([day({ words: "private", exercises: [{ kind: "workbook", title: "Pretend card", answers: [] }] })]), T0 + 1);
    expect(JSON.stringify(await env.DB.prepare("SELECT * FROM exercise_backup").all())).not.toContain("Pretend answer");
  });

  it("as plain text", async () => {
    await save(snap([day(), day({ date: "2026-12-29", words: "private", exercises: [{ kind: "freeform", title: "Freeform work", answers: [] }] })]));
    const text = await (await read("?format=text")).text();
    expect(text).toContain("== 2026-12-30 ==\n\nPretend card\n\nPretend question?\nPretend answer");
    expect(text).toContain("== 2026-12-29 (answers kept private) ==\n\nFreeform work");
  });

  it("anything but the named format refuses the whole save, and the last copy stays", async () => {
    await save(snap());
    const ex = { kind: "workbook", title: "Pretend card", answers: [] };
    const bad: unknown[] = [
      null, [], {}, snap([day()], { v: 2 }), snap([day()], { checkins: [] }), snap([day({ checkin: "x" })]), snap([day({ exercises: [] })]),
      ...["trigger", "therapy", "checkin", "review", "learned", "highlight", "morning", "__proto__", ""].map((kind) => snap([day(), day({ date: "2026-12-29", exercises: [{ ...ex, kind }] })])),
      snap([day({ exercises: [{ ...ex, notes: "x" }] })]),
      snap([day({ exercises: [{ ...ex, answers: [{ question: "q", answer: "a", mood: 1 }] }] })]),
      snap([day({ words: "private" })]), snap([day({ words: "waiting" })]),
      snap([day({ words: "private", exercises: [{ kind: "freeform", title: "Pretend own title", answers: [] }] })]),
      snap([day({ words: "maybe" })]), snap([day({ date: "2026-02-30" })]), snap([day(), day()]),
    ];
    for (const b of bad) {
      const r = await save(b, T0 + 5);
      expect([JSON.stringify(b), r.status, await errorOf(r)]).toEqual([JSON.stringify(b), 400, "bad_backup"]);
    }
    expect(((await (await read()).json()) as { savedAt: string }).savedAt).toBe(new Date(T0).toISOString());
  });

  it("too large is refused", async () => {
    expect((await save(snap([day({ exercises: [{ kind: "freeform", title: "t", answers: [{ question: "", answer: "x".repeat(MAX_BACKUP_BYTES) }] }] })]))).status).toBe(413);
  });
});

describe("the switch", () => {
  it("off deletes the copy and refuses saves; on starts again empty", async () => {
    await save(snap());
    expect(await (await turn(false)).json()).toEqual({ on: false, hash: null, savedAt: null, days: 0, stale: false });
    expect(JSON.stringify(await env.DB.prepare("SELECT * FROM exercise_backup").all())).not.toContain("Pretend");
    const r = await save(snap());
    expect([r.status, await errorOf(r)]).toEqual([409, "backup_off"]);
    expect(await errorOf(await read())).toBe("backup_off");
    await turn(true);
    expect(await errorOf(await read())).toBe("no_backup_yet");
    expect((await save(snap())).status).toBe(200);
    expect((await turn("no")).status).toBe(400);
  });
});
