import { eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { Business, Recovery } from "../db/schema";
import { getStripe, idOf } from "../stripe";
import { markRecovered, recordEvent } from "./engine";

/**
 * The no-login card-update page. A link in a recovery email (or a card-expiry warning)
 * carries an unguessable token that points at one customer of the business.
 */
export interface UpdateTarget {
  business: Business;
  customerId: string;
  recovery: Recovery | null; // null for expiry warnings (nothing to pay yet)
  kind: "recovery" | "expiry";
}

export async function findUpdateTarget(token: string): Promise<UpdateTarget | null> {
  if (!token || token.length < 16 || token.length > 128) return null;
  const db = await getDb();
  const [r] = await db.select().from(schema.recoveries).where(eq(schema.recoveries.updateToken, token));
  if (r) {
    const [b] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, r.businessId));
    if (!b) return null;
    return { business: b, customerId: r.stripeCustomerId, recovery: r, kind: "recovery" };
  }
  const [w] = await db.select().from(schema.expiryWarnings).where(eq(schema.expiryWarnings.updateToken, token));
  if (w) {
    const [b] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, w.businessId));
    if (!b) return null;
    return { business: b, customerId: w.stripeCustomerId, recovery: null, kind: "expiry" };
  }
  return null;
}

/** Link is usable only while the Stripe key is set up and, for a recovery, while it's open. */
export function targetUsable(t: UpdateTarget): { ok: true } | { ok: false; reason: "paid" | "closed" | "disconnected" } {
  if (!t.business.stripeCheckedAt) return { ok: false, reason: "disconnected" };
  if (t.recovery) {
    if (t.recovery.status === "recovered") return { ok: false, reason: "paid" };
    if (t.recovery.status !== "active") return { ok: false, reason: "closed" };
  }
  return { ok: true };
}

export async function createSetupIntent(t: UpdateTarget) {
  const usable = targetUsable(t);
  if (!usable.ok) throw new Error(`link not usable: ${usable.reason}`);
  const si = await getStripe().setupIntents.create({
    customer: t.customerId,
    usage: "off_session",
    automatic_payment_methods: { enabled: true, allow_redirects: "never" },
    metadata: { paymend_kind: t.kind, paymend_recovery: t.recovery?.id ?? "" },
  });
  if (t.recovery) await recordEvent(t.recovery.id, "card_page_opened", {});
  return { clientSecret: si.client_secret! };
}

export type CompleteResult =
  | { status: "paid"; message: string }
  | { status: "card_saved"; message: string }
  | { status: "requires_action"; clientSecret: string; message: string }
  | { status: "payment_failed"; message: string };

/**
 * After Stripe.js confirms the SetupIntent in the browser, the page calls this with its id.
 * We check it belongs to this customer, make the new card the default, and (for a failed
 * invoice) charge it right away with the customer present, so 3-D Secure can run if needed.
 */
export async function completeCardUpdate(t: UpdateTarget, setupIntentId: string): Promise<CompleteResult> {
  const usable = targetUsable(t);
  if (!usable.ok) throw new Error(`link not usable: ${usable.reason}`);
  const stripe = getStripe();

  const si = await stripe.setupIntents.retrieve(setupIntentId);
  if (idOf(si.customer as string | { id: string } | null) !== t.customerId) throw new Error("setup intent does not match this customer");
  if (si.status !== "succeeded") throw new Error(`setup intent is ${si.status}`);
  const pm = idOf(si.payment_method as string | { id: string } | null);
  if (!pm) throw new Error("no payment method on setup intent");

  await stripe.customers.update(t.customerId, { invoice_settings: { default_payment_method: pm } });

  // Make the card the default on the customer's live subscriptions too.
  const subs = await stripe.subscriptions.list({ customer: t.customerId, status: "all", limit: 20 });
  for (const s of subs.data) {
    if (["active", "past_due", "unpaid", "trialing"].includes(s.status)) {
      await stripe.subscriptions.update(s.id, { default_payment_method: pm });
    }
  }

  if (!t.recovery) return { status: "card_saved", message: "Your card has been updated." };

  const r = t.recovery;
  const db = await getDb();
  await db.update(schema.recoveries).set({ lastAction: "card_update", updatedAt: new Date() }).where(eq(schema.recoveries.id, r.id));
  await recordEvent(r.id, "card_updated", { paymentMethod: pm });

  const inv = await stripe.invoices.retrieve(r.stripeInvoiceId);
  if (inv.status === "paid") {
    await markRecovered({ ...r, lastAction: "card_update" }, "card_update", inv.amount_paid);
    return { status: "paid", message: "You're all set. Thank you!" };
  }
  if (inv.status !== "open") return { status: "card_saved", message: "Your card has been updated." };

  try {
    const paid = await stripe.invoices.pay(
      r.stripeInvoiceId,
      { payment_method: pm, off_session: false },
      { idempotencyKey: `paymend-${r.id}-card-${setupIntentId}` },
    );
    if (paid.status === "paid") {
      await markRecovered({ ...r, lastAction: "card_update" }, "card_update", paid.amount_paid);
      return { status: "paid", message: "Payment received. You're all set, thank you!" };
    }
  } catch (e) {
    const x = e as { code?: string; decline_code?: string; message?: string };
    if (x.code === "invoice_payment_intent_requires_action" || x.code === "authentication_required") {
      const secret = await findActionSecret(r.stripeInvoiceId);
      if (secret) return { status: "requires_action", clientSecret: secret, message: "Your bank needs you to confirm this payment." };
    }
    await recordEvent(r.id, "card_update_charge_failed", { code: x.decline_code ?? x.code ?? null });
    return {
      status: "payment_failed",
      message: "Your card was saved, but the bank declined the payment. Please try a different card.",
    };
  }
  return { status: "card_saved", message: "Your card has been updated. We'll take the payment shortly." };
}

async function findActionSecret(invoiceId: string): Promise<string | null> {
  const inv = await getStripe().invoices.retrieve(invoiceId, { expand: ["payments.data.payment.payment_intent"] });
  for (const p of inv.payments?.data ?? []) {
    const pi = p.payment?.payment_intent;
    if (pi && typeof pi !== "string" && pi.status === "requires_action" && pi.client_secret) return pi.client_secret;
  }
  return null;
}
