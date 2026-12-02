import { db } from "../data/db";
import { sendToTogether, signInToTogether } from "./sender";
import { clock, EMAIL, emptyDb, fakeTogether, guardedFetch, journalDay, PASSWORD } from "./testKit";

// Goals v2 (design 8): goals, dreams, if-then plans, checkpoints, measures and links never go to
// Together. The request recorder fails the moment a request holds any of them. Made-up words only.

const DAY = "2026-11-04";
beforeEach(emptyDb);

it("goals v2 data is never sent to Together", async () => {
  const c = clock(`${DAY}T09:00:00`);
  const fake = fakeTogether(c);
  await journalDay(DAY, { exercise: true, checkin: true });
  await db.goals.bulkPut([
    { id: "pretend-dream", kind: "dream", title: "Pretend Quillowmarsh dream", why: "Pretend Brindlefold line", areaId: "mind", milestones: [], createdAt: DAY } as never,
    {
      id: "pretend-goal", title: "Pretend Snarrowgate goal", areaId: "mind", kind: "practice", milestones: [], createdAt: DAY, dreamId: "pretend-dream", focus: 1,
      ifThen: [{ id: "p", if: "pretend Thimbleroot moment", then: "pretend Gorsewick plan" }],
      measure: { unit: "pretend Wobblefern units", target: 9 }, checkpoints: [{ id: "c", by: "2026-12-31", target: 3 }],
      journalLinks: [{ id: "j", source: "together", perWeek: 3 }],
    },
  ]);
  await db.items.put({
    id: "pretend-habit", kind: "task", title: "Pretend Mirefallow habit", after: "pretend Crumblewick tea", links: [], areaId: "mind",
    priority: 2, status: "open", recur: ["wed"], goalId: "pretend-goal", createdAt: DAY, touchedAt: DAY,
  });
  await db.prefs.put({ id: "goals-v2:presets", bin: ["Pretend Halloway goal"] } as never);
  const forbidden = () => ["Quillowmarsh", "Brindlefold", "Snarrowgate", "Thimbleroot", "Gorsewick", "Wobblefern", "Mirefallow", "Crumblewick", "Halloway", "pretend-goal", "pretend-dream"];
  const guard = guardedFetch(fake.fetch, forbidden, c.now);
  const env = { fetch: guard.fetch, now: c.now };
  expect(await signInToTogether(env, { url: fake.url, anonKey: fake.anonKey, email: EMAIL, password: PASSWORD })).toEqual({ kind: "ok" });
  for (const at of ["2026-11-04T20:00:00", "2026-11-05T09:00:00"]) {
    c.set(at);
    expect(await sendToTogether(env)).toMatchObject({ kind: "ok" });
  }
  expect(guard.violations).toEqual([]);
  expect(guard.seen.length).toBeGreaterThan(0);
});
