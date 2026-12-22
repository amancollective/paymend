import { env } from "@/lib/env";
import { runDue } from "@/lib/recovery/engine";
import { runExpiryWarnings } from "@/lib/recovery/expiry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Netlify's scheduled function waits up to 30 seconds for this endpoint, so stop
// starting new work after 20 seconds and leave the rest for the next run.
const BUDGET_MS = 20_000;

/**
 * The scheduler. Call it every 15 to 60 minutes with `Authorization: Bearer $CRON_SECRET`
 * On Netlify, the scheduled functions in netlify/functions call it for you.
 * Add `?expiry=1` once a day to also send card-expiry warnings.
 */
async function handle(req: Request) {
  const auth = req.headers.get("authorization");
  if (auth !== `Bearer ${env.cronSecret}`) return new Response("Unauthorized", { status: 401 });
  const url = new URL(req.url);
  const recoveries = await runDue(new Date(), 200, BUDGET_MS);
  const expiry = url.searchParams.get("expiry") === "1" ? await runExpiryWarnings() : null;
  return Response.json({ ok: true, recoveries, expiry });
}

export const GET = handle;
export const POST = handle;
