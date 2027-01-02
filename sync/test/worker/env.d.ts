import type { D1Migration } from "cloudflare:test";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      SYNC_TOKEN_HASH: string;
      TEST_TOKEN: string;
      INBOX_TOKEN_HASH: string;
      TEST_INBOX_TOKEN: string;
      EXERCISE_READER_HASH: string;
      TEST_READER_KEY: string;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
