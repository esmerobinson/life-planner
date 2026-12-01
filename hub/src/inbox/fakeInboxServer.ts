// TEST-ONLY stand-in for the sync Worker's Claude inbox (sync/src/inbox.ts) in front of a
// FakeSyncServer: /v1/inbox/* here, everything else to the sync server. Never imported by app code.

import type { FakeSyncServer } from "../sync/fakeServer";

export interface FakeDrop {
  id: string;
  kid: string;
  body: { v: 1; kid: string; epk: string; iv: string; ct: string } | null;
  state: "waiting" | "filed" | "invalid";
  reason?: string;
  sentAt: number;
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export class FakeInboxServer {
  readonly keys: { kid: string; pub: string; at: number }[] = [];
  readonly drops = new Map<string, FakeDrop>();
  /** Every inbox request, in order (path and token). */
  readonly calls: { path: string; token: string | null }[] = [];
  /** Answer every inbox path with 404 (a Worker from before the inbox). */
  old = false;
  private clock = 1_000;
  /** The server's clock (ms) when it takes a drop. */
  now: () => number = () => Date.now();

  constructor(
    readonly sync: FakeSyncServer,
    readonly inboxToken: string,
  ) {}

  readonly fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (!url.pathname.startsWith("/v1/inbox/")) return this.sync.fetch(input, init);
    const auth = new Headers(init.headers).get("Authorization");
    const token = auth?.startsWith("Bearer ") ? auth.slice(7) : null;
    this.calls.push({ path: url.pathname, token });
    if (this.old) return reply(404, { error: "not_found" });
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    const claudeSide = ["/v1/inbox/key", "/v1/inbox/drop", "/v1/inbox/status"].includes(url.pathname);
    if (token !== (claudeSide ? this.inboxToken : this.sync.token)) return reply(401, { error: "unauthorized" });
    switch (url.pathname) {
      case "/v1/inbox/key": {
        const k = [...this.keys].sort((a, b) => b.at - a.at)[0];
        return k ? reply(200, { kid: k.kid, pub: k.pub }) : reply(404, { error: "no_inbox_key" });
      }
      case "/v1/inbox/drop": {
        const d = body as { id: string; kid: string; epk: string; iv: string; ct: string };
        if (!this.keys.some((k) => k.kid === d.kid)) return reply(400, { error: "unknown_key" });
        const have = this.drops.get(d.id);
        // As the Worker: the same drop again (or any, once filed) is fine; another under its id isn't.
        if (have) return have.state === "filed" || have.body?.ct === d.ct ? reply(200, { id: d.id, state: have.state }) : reply(409, { error: "drop_exists" });
        this.drops.set(d.id, { id: d.id, kid: d.kid, body: { v: 1, kid: d.kid, epk: d.epk, iv: d.iv, ct: d.ct }, state: "waiting", sentAt: this.now() });
        return reply(201, { id: d.id, state: "waiting" });
      }
      case "/v1/inbox/status":
        return reply(200, { drops: [...this.drops.values()].map((d) => ({ id: d.id, state: d.state, sentAt: d.sentAt, ...(d.reason ? { reason: d.reason } : {}) })) });
      case "/v1/inbox/keys": {
        const { kid, pub } = body as { kid: string; pub: string };
        if (!this.keys.some((k) => k.kid === kid)) this.keys.push({ kid, pub, at: ++this.clock });
        return reply(200, { kid });
      }
      case "/v1/inbox/pending": {
        const all = [...this.drops.values()];
        return reply(200, {
          waiting: all.filter((d) => d.state === "waiting").map((d) => ({ id: d.id, ...d.body, sentAt: d.sentAt })),
          invalid: all.filter((d) => d.state === "invalid").map((d) => ({ id: d.id, reason: d.reason, sentAt: d.sentAt })),
        });
      }
      case "/v1/inbox/report": {
        let updated = 0;
        for (const r of (body as { results: { id: string; state: string; reason?: string }[] }).results) {
          const d = this.drops.get(r.id);
          if (!d) continue;
          if (r.state === "filed" && d.state !== "filed") {
            Object.assign(d, { state: "filed", body: null, reason: undefined });
            updated++;
          } else if (r.state === "invalid" && d.state === "waiting") {
            Object.assign(d, { state: "invalid", reason: r.reason });
            updated++;
          }
        }
        return reply(200, { updated });
      }
      default:
        return reply(404, { error: "not_found" });
    }
  };
}
