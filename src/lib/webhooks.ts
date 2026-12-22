import { getDb, schema } from "./db";
import { getStripe, type Stripe } from "./stripe";
import {
  getBusiness,
  handleInvoiceClosed,
  handleInvoicePaid,
  handleInvoicePaymentFailed,
  handleSubscriptionDeleted,
} from "./recovery/engine";

export function verifyEvent(rawBody: string, signature: string | null, secret: string): Stripe.Event {
  if (!signature) throw new Error("Missing Stripe-Signature header");
  return getStripe().webhooks.constructEvent(rawBody, signature, secret);
}

/** Returns false when we've already processed this event (Stripe retries deliveries). */
async function claimEvent(event: Stripe.Event): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .insert(schema.webhookEvents)
    .values({ id: event.id, source: "stripe", type: event.type })
    .onConflictDoNothing()
    .returning({ id: schema.webhookEvents.id });
  return rows.length > 0;
}

async function releaseEvent(eventId: string) {
  const db = await getDb();
  const { eq } = await import("drizzle-orm");
  await db.delete(schema.webhookEvents).where(eq(schema.webhookEvents.id, eventId));
}

/** Events from your own Stripe account, sent to {APP_URL}/api/webhooks/stripe. */
export async function handleStripeEvent(event: Stripe.Event): Promise<string> {
  // Events about connected accounts (if your account is a Connect platform) aren't ours to act on.
  if (event.account) return "ignored: connected account";
  const business = await getBusiness();
  if (!business) return "ignored: no account set up yet";
  if (!(await claimEvent(event))) return "duplicate";
  try {
    const at = new Date(event.created * 1000);
    switch (event.type) {
      case "invoice.payment_failed":
        await handleInvoicePaymentFailed(business, event.data.object as Stripe.Invoice, at);
        return "recovery started";
      case "invoice.paid":
      case "invoice.payment_succeeded":
        await handleInvoicePaid(business, event.data.object as Stripe.Invoice);
        return "paid";
      case "invoice.voided":
        await handleInvoiceClosed(business, event.data.object as Stripe.Invoice, "voided");
        return "voided";
      case "invoice.marked_uncollectible":
        await handleInvoiceClosed(business, event.data.object as Stripe.Invoice, "uncollectible");
        return "uncollectible";
      case "customer.subscription.deleted":
        await handleSubscriptionDeleted(business, event.data.object as Stripe.Subscription);
        return "subscription deleted";
      default:
        return "ignored";
    }
  } catch (e) {
    await releaseEvent(event.id); // let Stripe's redelivery try again
    throw e;
  }
}
