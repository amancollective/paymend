// Runs the scheduler once from the command line (useful for a host's own cron or local testing).
import { runDue } from "../src/lib/recovery/engine";
import { runExpiryWarnings } from "../src/lib/recovery/expiry";

async function main() {
  const r = await runDue();
  const e = process.argv.includes("--expiry") ? await runExpiryWarnings() : null;
  console.log(JSON.stringify({ recoveries: r, expiry: e }, null, 2));
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
