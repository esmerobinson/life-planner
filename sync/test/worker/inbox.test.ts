import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { FILED_KEEP_MS, MAX_DROP_CT, MAX_UNFILED_DROPS } from "../../src/inbox";
import { call, errorOf, T0 } from "./helpers";

// The Claude inbox (src/inbox.ts): Claude's side opens only with the inbox token, the devices'
// side only with the sync token, and the server keeps public keys and ciphertext only.

const inbox = () => env.TEST_INBOX_TOKEN;
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

async function newKey(): Promise<{ kid: string; pub: string }> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const kid = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", raw)).subarray(0, 8));
  return { kid, pub: b64(raw) };
}

const dropId = (n: number) => n.toString(16).padStart(32, "0");
/** A drop's shape (the server never opens it, so any base64 stands in for the ciphertext). */
function drop(id: string, kid: string, ct = "c2VhbGVkLXByZXRlbmQ=") {
  return { v: 1, id, kid, epk: b64(new Uint8Array(65).fill(4)), iv: b64(new Uint8Array(12)), ct };
}

async function register(key: { kid: string; pub: string }, now = T0) {
  return call("/v1/inbox/keys", { method: "POST", body: key, now });
}

describe("credentials", () => {
  it("Claude's paths take only the inbox token; the devices' paths only the sync token", async () => {
    expect((await call("/v1/inbox/key", { token: inbox() })).status).toBe(404); // no key yet, but in
    expect((await call("/v1/inbox/status", { token: inbox() })).status).toBe(200);
    expect((await call("/v1/inbox/key")).status).toBe(401); // the sync token
    expect((await call("/v1/inbox/status", { ip: "203.0.113.2" })).status).toBe(401);
    expect((await call("/v1/inbox/pending", { token: inbox(), ip: "203.0.113.3" })).status).toBe(401);
    expect((await call("/v1/sync", { method: "POST", token: inbox(), ip: "203.0.113.4", body: { deviceId: "device-aaaa", cursor: 0, changes: [] } })).status).toBe(401);
    expect((await call("/v1/export", { token: inbox(), ip: "203.0.113.5" })).status).toBe(401);
    expect((await call("/v1/inbox/pending")).status).toBe(200);
  });

  it("wrong inbox tokens count in their own bucket: they never lock the same address out of sync", async () => {
    const ip = "203.0.113.77";
    for (let i = 0; i < 8; i++) await call("/v1/inbox/status", { token: "f".repeat(64), ip });
    expect((await call("/v1/inbox/status", { token: inbox(), ip })).status).toBe(429); // the inbox is limited
    expect((await call("/v1/inbox/pending", { ip })).status).toBe(200); // her sync is not
    expect((await call("/v1/export", { ip })).status).toBe(200);
  });

  it("without INBOX_TOKEN_HASH Claude's side is off (503), the devices' side still works", async () => {
    const off = { envOverride: { INBOX_TOKEN_HASH: undefined } };
    const response = await call("/v1/inbox/key", { token: inbox(), ...off });
    expect(response.status).toBe(503);
    expect(await errorOf(response)).toBe("inbox_not_configured");
    expect((await call("/v1/inbox/pending", off)).status).toBe(200);
  });
});

describe("keys", () => {
  it("a device registers a real key; Claude reads the newest", async () => {
    const a = await newKey();
    const b = await newKey();
    expect((await register(a, T0)).status).toBe(200);
    expect((await register(b, T0 + 5)).status).toBe(200);
    expect((await register(a, T0 + 10)).status).toBe(200); // again: nothing changes
    const response = await call("/v1/inbox/key", { token: inbox() });
    expect(await response.json()).toEqual(b);
  });

  it("refuses a key that isn't one, or whose kid doesn't match", async () => {
    const a = await newKey();
    const other = await newKey();
    for (const body of [{ kid: a.kid, pub: other.pub }, { kid: "nothex", pub: a.pub }, { kid: a.kid, pub: b64(new Uint8Array(65)) }, {}]) {
      const response = await register(body as never);
      expect(response.status).toBe(400);
      expect(await errorOf(response)).toBe("bad_key");
    }
  });
});

describe("drops", () => {
  it("added, listed sealed for the devices, reported filed (ciphertext emptied), shown in status", async () => {
    const key = await newKey();
    await register(key);
    const added = await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(1), key.kid) });
    expect(added.status).toBe(201);
    // A retry of exactly that drop: fine, nothing new.
    expect((await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(1), key.kid) })).status).toBe(200);
    // Another drop under the same id: refused.
    const clash = await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(1), key.kid, "b3RoZXI=") });
    expect(clash.status).toBe(409);
    expect(await errorOf(clash)).toBe("drop_exists");

    const pending = (await (await call("/v1/inbox/pending")).json()) as { waiting: Record<string, unknown>[]; invalid: unknown[] };
    expect(pending.invalid).toEqual([]);
    expect(pending.waiting).toEqual([{ ...drop(dropId(1), key.kid), sentAt: T0 }]);

    const report = await call("/v1/inbox/report", { method: "POST", body: { results: [{ id: dropId(1), state: "filed" }] }, now: T0 + 50 });
    expect(await report.json()).toEqual({ updated: 1 });
    const stored = await env.DB.prepare("SELECT body, state FROM inbox_drops").first<{ body: string; state: string }>();
    expect(stored).toEqual({ body: "", state: "filed" });
    expect(((await (await call("/v1/inbox/pending")).json()) as { waiting: unknown[] }).waiting).toEqual([]);
    const status = await (await call("/v1/inbox/status", { token: inbox() })).json();
    expect(status).toEqual({ drops: [{ id: dropId(1), state: "filed", sentAt: T0, doneAt: T0 + 50 }] });
    // A retry after filing still answers (the id alone).
    expect((await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(1), key.kid) })).status).toBe(200);
  });

  it("an invalid drop is kept whole with its reason; only a waiting drop can be made invalid", async () => {
    const key = await newKey();
    await register(key);
    await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(2), key.kid) });
    await call("/v1/inbox/report", { method: "POST", body: { results: [{ id: dropId(2), state: "invalid", reason: "future_date" }] } });
    const stored = await env.DB.prepare("SELECT body, state, reason FROM inbox_drops").first<{ body: string; state: string; reason: string }>();
    expect(stored!.state).toBe("invalid");
    expect(stored!.reason).toBe("future_date");
    expect(JSON.parse(stored!.body).ct).toBe(drop(dropId(2), key.kid).ct);
    const pending = (await (await call("/v1/inbox/pending")).json()) as { waiting: unknown[]; invalid: unknown[] };
    expect(pending).toEqual({ waiting: [], invalid: [{ id: dropId(2), reason: "future_date", sentAt: T0 }] });
    // Filed after all (a later build): fine. Filed never turns back to invalid.
    await call("/v1/inbox/report", { method: "POST", body: { results: [{ id: dropId(2), state: "filed" }] } });
    const again = await call("/v1/inbox/report", { method: "POST", body: { results: [{ id: dropId(2), state: "invalid", reason: "bad_shape" }] } });
    expect(await again.json()).toEqual({ updated: 0 });
  });

  it("refuses a drop for an unknown key, a bad shape, too big, and past the unfiled limit", async () => {
    const key = await newKey();
    const unknown = await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(3), key.kid) });
    expect(unknown.status).toBe(400);
    expect(await errorOf(unknown)).toBe("unknown_key");
    await register(key);
    for (const body of [{ ...drop(dropId(3), key.kid), plain: "words" }, { ...drop("XYZ", key.kid) }, { ...drop(dropId(3), key.kid), v: 2 }, { ...drop(dropId(3), key.kid), ct: "" }]) {
      const response = await call("/v1/inbox/drop", { method: "POST", token: inbox(), body });
      expect(response.status).toBe(400);
      expect(await errorOf(response)).toBe("bad_drop");
    }
    const big = await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(3), key.kid, "A".repeat(MAX_DROP_CT + 4)) });
    expect(big.status).toBe(413);

    for (let i = 0; i < MAX_UNFILED_DROPS; i++) {
      expect((await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(100 + i), key.kid) })).status).toBe(201);
    }
    const full = await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(999), key.kid) });
    expect(full.status).toBe(409);
    expect(await errorOf(full)).toBe("inbox_full");
    // Filing one makes room.
    await call("/v1/inbox/report", { method: "POST", body: { results: [{ id: dropId(100), state: "filed" }] } });
    expect((await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(999), key.kid) })).status).toBe(201);
  });

  it("a filed drop's row is pruned after FILED_KEEP_MS", async () => {
    const key = await newKey();
    await register(key);
    await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(4), key.kid) });
    await call("/v1/inbox/report", { method: "POST", body: { results: [{ id: dropId(4), state: "filed" }] } });
    await call("/v1/inbox/drop", { method: "POST", token: inbox(), body: drop(dropId(5), key.kid), now: T0 + FILED_KEEP_MS + 1 });
    const ids = (await env.DB.prepare("SELECT id FROM inbox_drops ORDER BY id").all<{ id: string }>()).results.map((r) => r.id);
    expect(ids).toEqual([dropId(5)]);
  });

  it("refuses a malformed report", async () => {
    for (const body of [{}, { results: [{ id: "x", state: "filed" }] }, { results: [{ id: dropId(1), state: "gone" }] }, { results: [{ id: dropId(1), state: "invalid", reason: "Has Spaces" }] }]) {
      const response = await call("/v1/inbox/report", { method: "POST", body });
      expect(response.status).toBe(400);
      expect(await errorOf(response)).toBe("bad_report");
    }
  });
});
