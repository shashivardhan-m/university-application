/**
 * Standalone launcher for the in-memory fake Supabase server used by
 * Playwright. Run with:
 *   node --experimental-strip-types test-support/e2eServer.ts
 */
import { startFakeSupabaseServer } from "./fakeSupabaseServer.ts";

const port = Number(process.env.E2E_FAKE_SUPABASE_PORT ?? "54321");
const host = "127.0.0.1";

const server = await startFakeSupabaseServer({ port, host });
console.log(`Fake Supabase server listening on ${server.url}`);
console.log(`Publishable key: ${server.publishableKey}`);

async function shutdown(): Promise<void> {
  await server.close();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
