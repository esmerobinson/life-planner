export interface Env {
  DB: D1Database;
  SYNC_TOKEN_HASH?: string;
  /**
   * Due reminders (due/cron.ts). The bearer token for Due's server: a secret, set by Esme with
   * `wrangler secret put DUE_TOKEN`. Never in the repo, a log or a response. Unset: no reminders.
   */
  DUE_TOKEN?: string;
  /** Due's address, e.g. "https://host.example" (a secret, so local dev never reaches the real Due). */
  DUE_BASE_URL?: string;
  /**
   * Claude inbox (inbox.ts): hex(SHA-256(inbox token)), set with `wrangler secret put
   * INBOX_TOKEN_HASH`. The token itself lives only in Claude's config file on Esme's Mac. Unset:
   * the inbox's Claude side answers 503 inbox_not_configured.
   */
  INBOX_TOKEN_HASH?: string;
  /**
   * Exercise backup (exerciseBackup.ts): hex(SHA-256(her partner's reader key)), set with `wrangler
   * secret put EXERCISE_READER_HASH`. The key opens GET /v1/exercises only. Unset: that path is 503.
   */
  EXERCISE_READER_HASH?: string;
}
