import Dexie from "dexie";
import { vi } from "vitest";
import { HubDB } from "../data/db";
import type { SyncOutcome } from "./engine";

// Simple sign-in, fix round 3: a sync asked for while a run that found no token is still going
// (sync started before the sign-in saved its token) must run again, so the sign-in's own
// password is really tried, never judged on a run that didn't see it.

let release!: () => void;
const gate = new Promise<void>((r) => (release = r));
const outcomes: SyncOutcome["kind"][] = [];

vi.mock("./engine", async (orig) => {
  const real = await orig<typeof import("./engine")>();
  return {
    ...real,
    retryStuck: vi.fn(async () => undefined),
    syncOnce: vi.fn(async () => {
      if (outcomes.length === 0) {
        outcomes.push("not-configured");
        await gate; // the run that started before the token was saved
        return { kind: "not-configured" } as SyncOutcome;
      }
      outcomes.push("ok");
      return { kind: "ok", sent: 0, received: 0 } as unknown as SyncOutcome;
    }),
  };
});

const { SyncController } = await import("./controller");

it("a sync asked for during a run that found no token runs again once that run ends", async () => {
  const db = new HubDB("controller-join");
  const controller = new SyncController({ db, fetch: vi.fn() as unknown as typeof fetch });
  const early = controller.syncNow(); // e.g. the app's own start-up run
  await new Promise((r) => setTimeout(r, 10));
  const signIn = controller.syncNow(); // the sign-in's sync, after its token was saved
  release();
  await Promise.all([early, signIn]);
  expect(outcomes).toEqual(["not-configured", "ok"]);
  db.close();
  await Dexie.delete(db.name);
});
