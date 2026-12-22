import { env } from "@/lib/env";
import { handleStripeEvent, verifyEvent } from "@/lib/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Stripe → Paymend: invoice and subscription events from your Stripe account. */
export async function POST(req: Request) {
  const raw = await req.text();
  let event;
  try {
    event = verifyEvent(raw, req.headers.get("stripe-signature"), env.stripeWebhookSecret);
  } catch (e) {
    return Response.json({ error: "Invalid signature" }, { status: 400 });
  }
  try {
    const result = await handleStripeEvent(event);
    return Response.json({ received: true, result });
  } catch (e) {
    console.error("stripe webhook failed", event.id, e);
    return Response.json({ error: "processing failed" }, { status: 500 });
  }
}
