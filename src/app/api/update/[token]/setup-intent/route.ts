import { env } from "@/lib/env";
import { clientIp, rateLimit } from "@/lib/http/guard";
import { createSetupIntent, findUpdateTarget, targetUsable } from "@/lib/recovery/card-update";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!rateLimit(`si:${clientIp(req)}`, 20, 10 * 60 * 1000)) return Response.json({ error: "Too many attempts" }, { status: 429 });
  const target = await findUpdateTarget(token);
  if (!target) return Response.json({ error: "This link isn't valid." }, { status: 404 });
  const usable = targetUsable(target);
  if (!usable.ok) return Response.json({ error: usable.reason }, { status: 409 });
  const si = await createSetupIntent(target);
  return Response.json({ ...si, publishableKey: env.stripePublishableKey });
}
