import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/http/guard";
import { completeCardUpdate, findUpdateTarget } from "@/lib/recovery/card-update";

export const dynamic = "force-dynamic";

const body = z.object({ setupIntentId: z.string().startsWith("seti_").max(100) });

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!rateLimit(`complete:${clientIp(req)}`, 20, 10 * 60 * 1000)) return Response.json({ error: "Too many attempts" }, { status: 429 });
  const parsed = body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const target = await findUpdateTarget(token);
  if (!target) return Response.json({ error: "This link isn't valid." }, { status: 404 });
  try {
    return Response.json(await completeCardUpdate(target, parsed.data.setupIntentId));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
