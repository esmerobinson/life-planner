import { createHash, pbkdf2Sync } from "node:crypto";
import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const here = fileURLToPath(new URL(".", import.meta.url));

// Tests run fully locally; make sure wrangler internals never send telemetry.
process.env.WRANGLER_SEND_METRICS ??= "false";

// Obviously fake test credentials. The Worker under test only ever sees the hash.
const TEST_PASSPHRASE = "test-passphrase-not-real";
const TEST_TOKEN = pbkdf2Sync(TEST_PASSPHRASE, "esmeworld-sync-v1", 200_000, 32, "sha256").toString("hex");
const TEST_TOKEN_HASH = createHash("sha256").update(TEST_TOKEN).digest("hex");
// The Claude inbox's own (fake) token: random-looking, never derived from a passphrase.
const TEST_INBOX_TOKEN = "1nb0x".padEnd(64, "7");
const TEST_INBOX_TOKEN_HASH = createHash("sha256").update(TEST_INBOX_TOKEN).digest("hex");

// The exercise backup's (fake) reader key.
const TEST_READER_KEY = "pretend-reader-key".padEnd(64, "9");
const TEST_READER_HASH = createHash("sha256").update(TEST_READER_KEY).digest("hex");

export default defineConfig({
  test: {
    projects: [
      {
        // Runs inside workerd via Miniflare with a real local D1 (SQLite) database.
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: `${here}wrangler.jsonc` },
            remoteBindings: false,
            miniflare: {
              bindings: {
                SYNC_TOKEN_HASH: TEST_TOKEN_HASH,
                TEST_TOKEN,
                INBOX_TOKEN_HASH: TEST_INBOX_TOKEN_HASH,
                TEST_INBOX_TOKEN,
                EXERCISE_READER_HASH: TEST_READER_HASH,
                TEST_READER_KEY,
                TEST_MIGRATIONS: await readD1Migrations(`${here}migrations`),
              },
            },
          })),
        ],
        test: {
          name: "worker",
          include: ["test/worker/**/*.test.ts"],
          setupFiles: ["test/worker/setup.ts"],
        },
      },
      {
        test: {
          name: "node",
          environment: "node",
          include: ["test/node/**/*.test.ts"],
        },
      },
      {
        // CPU measurements of the Worker's own code (Node: workerd's clock stands still during CPU
        // work). Run after the other projects, alone, so neither disturbs the other's timings.
        test: {
          name: "cpu",
          environment: "node",
          include: ["test/cpu/**/*.test.ts"],
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
