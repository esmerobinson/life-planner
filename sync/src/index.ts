// Esmeworld sync Worker: router and request pipeline.
// Contract: docs/superpowers/specs/2026-10-28-sync-api.md
//
// Never logs request headers or bodies. Error bodies are always `{ "error": "<code>" }`.

import { configuredHash, presentsValidToken } from "./auth";
import { corsHeaders, preflightHeaders } from "./cors";
import { runDueAfterSync, runDueReminders, isDueConfigured, type DueDeps } from "./due/cron";
import type { Env } from "./env";
import { exportResponse } from "./export";
import { addDrop, dropStatus, inboxKey, pendingDrops, registerKey, reportDrops } from "./inbox";
import { backupState, readExercises, saveBackup, switchBackup } from "./exerciseBackup";
import { errorResponse, HttpError, json, jsonText, MAX_BODY_BYTES, readJsonBody } from "./http";
import { PINTEREST_TIMEOUT_MS, pinterestBoardResponse } from "./pinterest";
import { checkBucket, clientBucket, recordFailure } from "./ratelimit";
import { DEFAULT_CHUNK_BYTES, runSync, validateSyncRequest } from "./sync";

export type { Env } from "./env";

/** Injectable dependencies (tests use a fixed clock, small chunks and a stand-in Pinterest). */
export interface Deps {
  now: () => number;
  chunkBytes: number;
  /** Fetch for Pinterest's public board feed (the only outbound request the Worker makes). */
  upstreamFetch: typeof fetch;
  upstreamTimeoutMs: number;
  /** Edge cache for parsed boards; undefined means the default cache, null none. */
  boardCache?: Cache | null;
  /** Fetch for Due's server (Due reminders). */
  dueFetch: typeof fetch;
  /**
   * Work that may finish after the answer is sent (the Worker's ctx.waitUntil). Absent: such
   * work is skipped (it never delays an answer).
   */
  waitUntil?: (work: Promise<unknown>) => void;
}

const DEFAULT_DEPS: Deps = {
  now: () => Date.now(),
  chunkBytes: DEFAULT_CHUNK_BYTES,
  upstreamFetch: (input, init) => fetch(input, init),
  upstreamTimeoutMs: PINTEREST_TIMEOUT_MS,
  dueFetch: (input, init) => fetch(input, init),
};

const ROUTES = new Map<string, "GET" | "POST">([
  ["/v1/health", "GET"],
  ["/v1/sync", "POST"],
  ["/v1/export", "GET"],
  ["/v1/pinterest-board", "GET"],
  // Claude inbox (inbox.ts). Claude's side: the inbox token only.
  ["/v1/inbox/key", "GET"],
  ["/v1/inbox/drop", "POST"],
  ["/v1/inbox/status", "GET"],
  // Esme's devices: the sync token only.
  ["/v1/inbox/keys", "POST"],
  ["/v1/inbox/pending", "GET"],
  ["/v1/inbox/report", "POST"],
  // Exercise backup (exerciseBackup.ts). Her devices: the sync token only.
  ["/v1/exercise-backup", "POST"],
  ["/v1/exercise-backup/state", "GET"],
  ["/v1/exercise-backup/switch", "POST"],
  // Her partner: the reader key only, and the only path it opens.
  ["/v1/exercises", "GET"],
]);

/** The paths only the inbox token opens (and the sync token never does). */
const INBOX_TOKEN_PATHS = new Set(["/v1/inbox/key", "/v1/inbox/drop", "/v1/inbox/status"]);

export async function handle(request: Request, env: Env, overrides: Partial<Deps> = {}): Promise<Response> {
  const deps: Deps = { ...DEFAULT_DEPS, ...overrides };
  let response: Response;
  let preflight = false;
  try {
    const path = new URL(request.url).pathname;
    const method = ROUTES.get(path);
    if (!method) throw new HttpError(404, "not_found");
    if (request.method === "OPTIONS") {
      preflight = true;
      response = new Response(null, { status: 204, headers: preflightHeaders(request) });
    } else if (request.method !== method) {
      throw new HttpError(405, "method_not_allowed", { Allow: `${method}, OPTIONS` });
    } else {
      response = await route(path, request, env, deps);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      response = errorResponse(error.status, error.code, error.headers);
    } else {
      const name = error instanceof Error ? error.name : "unknown";
      console.error("sync_worker_failure", name);
      response = errorResponse(500, "internal");
    }
  }
  return finalize(request, response, preflight);
}

async function route(path: string, request: Request, env: Env, deps: Deps): Promise<Response> {
  if (path === "/v1/health") return json(200, { ok: true, version: 1 });

  if (INBOX_TOKEN_PATHS.has(path)) {
    const hash = configuredHash(env.INBOX_TOKEN_HASH);
    if (!hash) throw new HttpError(503, "inbox_not_configured");
    await authenticate(request, env, deps.now(), { hash, bucket: "inbox" });
    if (path === "/v1/inbox/key") return inboxKey(env.DB);
    if (path === "/v1/inbox/drop") return addDrop(env.DB, request, deps.now());
    return dropStatus(env.DB);
  }

  if (path === "/v1/exercises") {
    const hash = configuredHash(env.EXERCISE_READER_HASH);
    if (!hash) throw new HttpError(503, "reader_not_configured");
    await authenticate(request, env, deps.now(), { hash, bucket: "reader" });
    return readExercises(env.DB, new URL(request.url));
  }

  await authenticate(request, env, deps.now());

  if (path === "/v1/exercise-backup") return saveBackup(env.DB, request, new URL(request.url), deps.now());
  if (path === "/v1/exercise-backup/state") return backupState(env.DB);
  if (path === "/v1/exercise-backup/switch") return switchBackup(env.DB, request);

  if (path === "/v1/inbox/keys") return registerKey(env.DB, request, deps.now());
  if (path === "/v1/inbox/pending") return pendingDrops(env.DB);
  if (path === "/v1/inbox/report") return reportDrops(env.DB, request, deps.now());

  if (path === "/v1/sync") {
    const body = await readJsonBody(request, MAX_BODY_BYTES);
    const syncRequest = validateSyncRequest(body, deps.now());
    const answer = await runSync(env.DB, syncRequest, { chunkBytes: deps.chunkBytes });
    // Something ticked off (or the Due settings changed): Due catches up after the answer is
    // sent, never before it, and a failure there never touches the sync.
    if (syncRequest.touchesDue && deps.waitUntil && isDueConfigured(env)) {
      deps.waitUntil(runDueAfterSync(env, dueDeps(deps)).catch(() => undefined));
    }
    return jsonText(200, answer);
  }
  if (path === "/v1/pinterest-board") {
    return pinterestBoardResponse(new URL(request.url), {
      now: deps.now,
      upstreamFetch: deps.upstreamFetch,
      upstreamTimeoutMs: deps.upstreamTimeoutMs,
      boardCache: deps.boardCache === undefined ? caches.default : deps.boardCache,
    });
  }
  return exportResponse(env.DB, deps.now(), {});
}

/**
 * `other`: the Claude inbox's and the exercise reader's paths check their own token instead of the sync token.
 * Correct token: 429 if the caller's bucket is at its limit (even then: no oracle), else pass.
 * Wrong or missing token: one atomic conditional insert records it while the bucket is under
 * its limit; 429 if it was not recorded or the global cap was already reached, else 401.
 */
async function authenticate(request: Request, env: Env, now: number, other?: { hash: string; bucket: string }): Promise<void> {
  const expected = other?.hash ?? configuredHash(env.SYNC_TOKEN_HASH);
  if (!expected) throw new HttpError(500, "server_misconfigured");

  // Another token's failures count in their own bucket, so a misconfigured script can't lock her
  // devices' sync out (the global cap still counts them all).
  const bucket = other ? `${other.bucket}:${clientBucket(request)}` : clientBucket(request);
  const valid = await presentsValidToken(request, expected);
  const limit = valid ? await checkBucket(env.DB, bucket, now) : await recordFailure(env.DB, bucket, now);
  if (limit.limited) throw new HttpError(429, "rate_limited", { "Retry-After": String(limit.retryAfter) });
  if (!valid) throw new HttpError(401, "unauthorized", { "WWW-Authenticate": "Bearer" });
}

function finalize(request: Request, response: Response, preflight: boolean): Response {
  const headers = response.headers;
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.append("Vary", "Origin");
  if (!preflight) {
    for (const [name, value] of Object.entries(corsHeaders(request))) headers.set(name, value);
  }
  return response;
}

const dueDeps = (deps: Pick<Deps, "now" | "dueFetch">): DueDeps => ({ now: deps.now, dueFetch: deps.dueFetch });

/** The cron trigger (wrangler.jsonc): Due reminders. Does nothing until DUE_TOKEN is set. */
export async function scheduled(env: Env, overrides: Partial<Deps> = {}): Promise<void> {
  const deps: Deps = { ...DEFAULT_DEPS, ...overrides };
  await runDueReminders(env, dueDeps(deps));
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handle(request, env, ctx ? { waitUntil: (work) => ctx.waitUntil(work) } : {});
  },
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    ctx.waitUntil(scheduled(env));
  },
} satisfies ExportedHandler<Env>;
