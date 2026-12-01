import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { addDays, todayISO } from "../src/domain/dates";
import { newInboxKey } from "../src/inbox/crypto";
import { FakeInboxServer } from "../src/inbox/fakeInboxServer";
import { FakeSyncServer } from "../src/sync/fakeServer";
import { main, readConfig } from "./claude-inbox";

// Claude's sender script: init writes a private config (token never printed, only its hash);
// send seals every entry and sends nothing when one fails the app's checks; a changed inbox key
// stops it unless --new-key-ok; status lists each drop's state with what was sent. Made-up words.

const SERVER = "https://sync.example.test";
let dir: string;
let config: string;
let inbox: FakeInboxServer;
let out: string[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "claude-inbox-"));
  config = join(dir, "inbox.json");
  out = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  expect(await main(["init", SERVER, "--config", config])).toBe(0);
  const token = readConfig(config).token;
  inbox = new FakeInboxServer(new FakeSyncServer("5c71".padEnd(64, "0")), token);
  const k = await newInboxKey();
  inbox.keys.push({ kid: k.kid, pub: k.pub, at: 1 });
  vi.stubGlobal("fetch", inbox.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const entriesFile = (entries: unknown) => {
  const p = join(dir, `entries-${Math.random()}.json`);
  writeFileSync(p, JSON.stringify(entries));
  return p;
};

it("init: a private config with a fresh token; only the token's hash is printed", () => {
  const cfg = readConfig(config);
  expect(cfg.serverUrl).toBe(SERVER);
  expect(cfg.token).toMatch(/^[0-9a-f]{64}$/);
  expect(statSync(config).mode & 0o777).toBe(0o600);
  expect(out.join("\n")).not.toContain(cfg.token);
  expect(out.join("\n")).toMatch(/INBOX_TOKEN_HASH=[0-9a-f]{64}/);
});

it("send then status", async () => {
  const day = addDays(todayISO(), -1);
  expect(await main(["send", entriesFile([{ date: day, title: "Pretend Gorsemoor", text: "Pretend words" }]), "--config", config])).toBe(0);
  expect(inbox.drops.size).toBe(1);
  expect(JSON.stringify([...inbox.drops.values()])).not.toContain("Gorsemoor");
  expect(inbox.calls.every((c) => c.token === readConfig(config).token)).toBe(true);
  out.length = 0;
  expect(await main(["status", "--config", config])).toBe(0);
  expect(out[0]).toBe("waiting 1 · filed 0 · invalid 0");
  expect(out[1]).toContain(`${day}  Pretend Gorsemoor`);
  expect(JSON.parse(readFileSync(join(dir, "inbox-sent.json"), "utf8"))).toHaveLength(1);
});

it("sends nothing when one entry fails the checks", async () => {
  const bad = entriesFile([{ date: todayISO(), title: "Pretend", text: "Pretend" }, { date: addDays(todayISO(), 1), title: "Pretend", text: "Pretend" }]);
  expect(await main(["send", bad, "--config", config])).toBe(1);
  expect(out.join("\n")).toContain("Entry 2: future_date");
  expect(inbox.drops.size).toBe(0);
});

describe("sending the same file again never duplicates (review 3)", () => {
  const three = () =>
    entriesFile([1, 2, 3].map((n) => ({ date: todayISO(), title: `Pretend ${n}`, text: `Pretend words ${n}` })));

  it("a run stopped halfway (inbox full) picks up where it stopped", async () => {
    const file = three();
    let drops = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/v1/inbox/drop") && ++drops === 2) {
        return new Response(JSON.stringify({ error: "inbox_full" }), { status: 409 });
      }
      return inbox.fetch(input, init);
    });
    expect(await main(["send", file, "--config", config])).toBe(1);
    expect(inbox.drops.size).toBe(1);
    vi.stubGlobal("fetch", inbox.fetch);
    expect(await main(["send", file, "--config", config])).toBe(0);
    expect(inbox.drops.size).toBe(3);
    expect(await main(["send", file, "--config", config])).toBe(0); // all of it again: nothing new
    expect(inbox.drops.size).toBe(3);
  });

  it("an answer lost after the server took the drop: the retry uses the same id", async () => {
    const file = three();
    let drops = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await inbox.fetch(input, init);
      if (String(input).endsWith("/v1/inbox/drop") && ++drops === 1) throw new TypeError("pretend connection reset");
      return res;
    });
    expect(await main(["send", file, "--config", config])).toBe(1);
    expect(inbox.drops.size).toBe(1); // it did arrive
    vi.stubGlobal("fetch", inbox.fetch);
    expect(await main(["send", file, "--config", config])).toBe(0);
    expect(inbox.drops.size).toBe(3);
    const ids = JSON.parse(readFileSync(join(dir, "inbox-sent.json"), "utf8")).map((l: { id: string }) => l.id);
    expect(new Set(ids)).toEqual(new Set(inbox.drops.keys()));
  });
});

it("a changed inbox key stops it until --new-key-ok", async () => {
  const one = entriesFile([{ date: todayISO(), title: "Pretend", text: "Pretend" }]);
  expect(await main(["send", one, "--config", config])).toBe(0);
  const k = await newInboxKey();
  inbox.keys.push({ kid: k.kid, pub: k.pub, at: 99 });
  expect(await main(["send", one, "--config", config])).toBe(1);
  expect(out.join("\n")).toContain("The inbox key changed");
  expect(inbox.drops.size).toBe(1);
  const another = entriesFile([{ date: todayISO(), title: "Pretend another", text: "Pretend" }]);
  expect(await main(["send", another, "--config", config, "--new-key-ok"])).toBe(0);
  expect(inbox.drops.size).toBe(2);
});
