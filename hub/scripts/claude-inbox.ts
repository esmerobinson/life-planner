// Claude's sender for the Esmeworld Claude inbox (docs/superpowers/specs/2026-12-01-claude-inbox-design.md).
// Claude adds Freeform work entries to Esme's journal without her passphrase: each entry is sealed
// to the inbox's public key (only her devices can open it) and dropped on the sync server; her
// devices file it on its day after their next sync. Nothing here is bundled into the app.
//
//   npx tsx scripts/claude-inbox.ts send <entries.json>    seal and send; entries.json is an array of
//                                                          {"date": "YYYY-MM-DD", "title": "...", "text": "..."}
//   npx tsx scripts/claude-inbox.ts status                 which drops are waiting, filed or invalid
//   npx tsx scripts/claude-inbox.ts init <server url>      make a new inbox token and the config file;
//                                                          prints the hash for `wrangler secret put INBOX_TOKEN_HASH`
//
// Options: --config <path> (else $ESMEWORLD_INBOX_CONFIG, else ~/.config/esmeworld/inbox.json);
// --new-key-ok (send even though the inbox key changed since the last send).
//
// Config file (outside the repo, mode 600; NEVER commit it):
//   { "serverUrl": "https://esmeworld-sync.<account>.workers.dev",
//     "token": "<the inbox token: 64 hex>",
//     "ip": "203.0.113.7"   (optional: connect to this address instead of looking the host up;
//                            TLS still checks the certificate for the host in serverUrl) }
// Next to it the script keeps inbox-keys.json (key ids it has sealed to, so a changed key is
// noticed) and inbox-sent.json (each drop: id, entry hash, day, title, sending/sent; for `status`,
// and so sending the same file again, after a stop or a lost answer, never sends an entry twice).

import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchInboxKey, inboxStatus, InboxError, sendEntries, type EntryToSend, type InboxConfig, type SendLedger } from "../src/inbox/sender";

export interface ScriptConfig extends InboxConfig {
  ip?: string;
}

export const DEFAULT_CONFIG = join(homedir(), ".config", "esmeworld", "inbox.json");

/** Reads and checks the config file. */
export function readConfig(path: string): ScriptConfig {
  if (!existsSync(path)) throw new InboxError(`No config file at ${path}. Run: npx tsx scripts/claude-inbox.ts init <server url>`);
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  if (typeof raw.serverUrl !== "string" || !/^https:\/\/[^/\s]+/.test(raw.serverUrl)) throw new InboxError("The config's serverUrl must be an https:// address.");
  if (typeof raw.token !== "string" || !/^[\x21-\x7e]{32,256}$/.test(raw.token)) throw new InboxError("The config's token is missing or not a token.");
  if (raw.ip !== undefined && (typeof raw.ip !== "string" || !/^[0-9a-fA-F.:]+$/.test(raw.ip))) throw new InboxError("The config's ip must be an IP address.");
  return { serverUrl: raw.serverUrl, token: raw.token, ...(raw.ip ? { ip: raw.ip as string } : {}) };
}

/**
 * fetch, or (with `ip`) a small fetch that connects to that address but still sends the real host
 * name for TLS and in the Host header: like curl's --resolve, for a DNS that can't find the host.
 */
export function fetcherFor(cfg: ScriptConfig): typeof fetch {
  if (!cfg.ip) return (input, init) => fetch(input, init);
  const ip = cfg.ip;
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const body = typeof init.body === "string" ? init.body : undefined;
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    if (body !== undefined) headers["content-length"] = String(Buffer.byteLength(body));
    return new Promise<Response>((resolve, reject) => {
      const req = request(
        {
          host: url.hostname, servername: url.hostname, port: url.port || 443, path: `${url.pathname}${url.search}`, method: init.method ?? "GET", headers,
          lookup: (_host, opts, cb) => {
            const family = ip.includes(":") ? 6 : 4;
            if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: ip, family }]);
            else cb(null, ip, family);
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 500 })));
          res.on("error", reject);
        },
      );
      req.on("error", reject);
      req.setTimeout(30_000, () => req.destroy(new Error("timed out")));
      req.end(body);
    });
  }) as typeof fetch;
}

function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writePrivate(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** The entries file: an array of {date, title, text} (the app's limits are checked before anything is sent). */
export function readEntries(path: string): EntryToSend[] {
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  if (!Array.isArray(raw)) throw new InboxError("The entries file must hold a JSON array of {date, title, text}.");
  return raw as EntryToSend[];
}

/** One line of inbox-sent.json: a drop this script sent (or is sending) and what it was. */
interface SentRecord {
  id: string;
  /** entryHash of its day, title and words: the same entry again reuses this drop. */
  hash: string;
  server: string;
  date: string;
  title: string;
  at: number;
  state: "sending" | "sent";
}

async function send(cfg: ScriptConfig, configPath: string, file: string, newKeyOk: boolean): Promise<void> {
  const entries = readEntries(file);
  const f = fetcherFor(cfg);
  // A changed key is said loudly: the server could have swapped it (it would then read what is sent next).
  const keysPath = join(dirname(configPath), "inbox-keys.json");
  const seen = readJson<string[]>(keysPath, []);
  const key = await fetchInboxKey(cfg, f);
  if (seen.length > 0 && !seen.includes(key.kid) && !newKeyOk) {
    throw new InboxError(
      `The inbox key changed (had ${seen.join(", ")}, now ${key.kid}). This is expected only after a new journal or a new device made its own key. ` +
        "Check with Esme, then run again with --new-key-ok. Nothing was sent.",
      "key_changed",
    );
  }
  if (!seen.includes(key.kid)) writePrivate(keysPath, [...seen, key.kid]);
  // The ledger (review 3): each drop is written down BEFORE it is sent and marked accepted the
  // moment the server takes it, so a run that stops halfway (inbox full, network) or loses an
  // answer is simply run again with the same file: nothing is sent twice.
  const logPath = join(dirname(configPath), "inbox-sent.json");
  const log = readJson<SentRecord[]>(logPath, []);
  const ledger: SendLedger = {
    find: (hash) => {
      const r = log.findLast((l) => l.hash === hash && l.server === cfg.serverUrl);
      return r ? { id: r.id, accepted: r.state === "sent" } : undefined;
    },
    sending: ({ id, hash, entry }) => {
      log.push({ id, hash, server: cfg.serverUrl, date: entry.date, title: entry.title, at: Date.now(), state: "sending" });
      writePrivate(logPath, log);
    },
    accepted: (id) => {
      for (const l of log) if (l.id === id) l.state = "sent";
      writePrivate(logPath, log);
    },
  };
  const refused = new Set((await inboxStatus(cfg, f)).filter((d) => d.state === "invalid").map((d) => d.id));
  const { kid, sent } = await sendEntries(cfg, entries, f, { ledger, refused });
  for (const s of sent) console.log(`sent ${s.id}  ${s.date}  ${s.title}  (${s.state})`);
  console.log(`${sent.length} sent to key ${kid}. They are filed when one of Esme's devices with the journal unlocked next syncs.`);
}

async function status(cfg: ScriptConfig, configPath: string): Promise<void> {
  const drops = await inboxStatus(cfg, fetcherFor(cfg));
  const log = new Map(readJson<{ id: string; date: string; title: string }[]>(join(dirname(configPath), "inbox-sent.json"), []).map((l) => [l.id, l]));
  const count = (s: string) => drops.filter((d) => d.state === s).length;
  console.log(`waiting ${count("waiting")} · filed ${count("filed")} · invalid ${count("invalid")}`);
  for (const d of drops) {
    const l = log.get(d.id);
    console.log(
      `${d.state.padEnd(8)} ${d.id}  sent ${new Date(d.sentAt).toISOString()}${l ? `  ${l.date}  ${l.title}` : ""}${d.reason ? `  reason: ${d.reason}` : ""}`,
    );
  }
}

function init(configPath: string, serverUrl: string | undefined): void {
  if (!serverUrl || !/^https:\/\//.test(serverUrl)) throw new InboxError("Usage: init <https://server address>");
  if (existsSync(configPath)) throw new InboxError(`${configPath} already exists; nothing changed.`);
  const token = randomBytes(32).toString("hex");
  writePrivate(configPath, { serverUrl: serverUrl.replace(/\/+$/, ""), token });
  const hash = createHash("sha256").update(token).digest("hex");
  console.log(`Wrote ${configPath} (mode 600).`);
  console.log(`INBOX_TOKEN_HASH=${hash}`);
  console.log("Set it on the Worker: printf %s <that hash> | npx wrangler secret put INBOX_TOKEN_HASH --config <repo>/sync/wrangler.jsonc");
}

export async function main(argv: string[]): Promise<number> {
  const args = [...argv];
  const take = (flag: string) => {
    const i = args.indexOf(flag);
    if (i < 0) return undefined;
    const [, value] = args.splice(i, 2);
    return value;
  };
  const newKeyOk = args.includes("--new-key-ok");
  if (newKeyOk) args.splice(args.indexOf("--new-key-ok"), 1);
  const configPath = take("--config") ?? process.env.ESMEWORLD_INBOX_CONFIG ?? DEFAULT_CONFIG;
  const [command, arg] = args;
  try {
    if (command === "init") init(configPath, arg);
    else if (command === "send" && arg) await send(readConfig(configPath), configPath, arg, newKeyOk);
    else if (command === "status") await status(readConfig(configPath), configPath);
    else {
      console.error("Usage: npx tsx scripts/claude-inbox.ts send <entries.json> | status | init <server url>  [--config <path>] [--new-key-ok]");
      return 2;
    }
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  void main(process.argv.slice(2)).then((code) => process.exit(code));
}
