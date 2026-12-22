import { env } from "../env";

/** Rejects cross-site POSTs to endpoints that act on the signed-in user's session. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  try {
    const o = new URL(origin);
    const app = new URL(env.appUrl);
    const host = req.headers.get("host");
    return o.host === app.host || (host !== null && o.host === host);
  } catch {
    return false;
  }
}

/** Tiny in-memory rate limiter (per server instance). Good enough to blunt form spam. */
const buckets = new Map<string, { count: number; reset: number }>();
export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  b.count++;
  return b.count <= max;
}

export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
}
