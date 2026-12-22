/**
 * Shared helper for Paymend's scheduled functions. Netlify runs scheduled functions
 * for published deploys only, with a 30-second limit, so each one just calls the
 * app's own /api/cron/tick endpoint (which stops itself after about 20 seconds).
 */
async function callTick(query = ""): Promise<Response> {
  const base = (process.env.APP_URL || process.env.URL || "").replace(/\/$/, "");
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) {
    console.error("Paymend tick skipped: APP_URL (or URL) and CRON_SECRET must be set");
    return new Response("Not configured", { status: 500 });
  }
  const res = await fetch(`${base}/api/cron/tick${query}`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(28_000),
  });
  const body = await res.text();
  if (!res.ok) console.error(`Paymend tick failed: ${res.status} ${body.slice(0, 500)}`);
  else console.log(`Paymend tick: ${body.slice(0, 500)}`);
  return new Response(body, { status: res.status });
}

/** Every 30 minutes: run due retries, reminder emails and 21-day hand-backs. */
export default async () => callTick();

export const config = { schedule: "*/30 * * * *" };
