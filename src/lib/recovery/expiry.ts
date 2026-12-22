import { eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { Business } from "../db/schema";
import { newId, newToken } from "../ids";
import { getStripe, type Stripe } from "../stripe";
import { sendEmail } from "../email/send";
import { DEFAULT_TEMPLATES, renderBrandedEmail, type Template } from "../email/templates";
import { brandFor, canAct, senderNameFor, updateLink } from "./engine";
import { and } from "drizzle-orm";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WARN_DAYS_BEFORE = 30;

/** A card stops working after the last day of its expiry month. */
export function cardExpiresAt(expMonth: number, expYear: number): Date {
  return new Date(Date.UTC(expYear, expMonth, 1)); // first instant of the following month
}

export function shouldWarn(expMonth: number, expYear: number, now: Date): boolean {
  const expires = cardExpiresAt(expMonth, expYear).getTime();
  const t = now.getTime();
  return expires > t && expires - t <= WARN_DAYS_BEFORE * 24 * 3600 * 1000;
}

async function template(businessId: string): Promise<Template> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(schema.emailTemplates)
    .where(and(eq(schema.emailTemplates.businessId, businessId), eq(schema.emailTemplates.key, "expiry_warning")));
  return row ? { subject: row.subject, body: row.body } : DEFAULT_TEMPLATES.expiry_warning;
}

/**
 * Looks at the business's active subscriptions and emails customers whose card expires
 * within 30 days, once per card. Runs from the daily scheduler.
 */
export async function runExpiryWarningsForBusiness(b: Business, now = new Date(), maxPages = 10) {
  if (!canAct(b) || !b.expiryWarningsEnabled) return { checked: 0, sent: 0 };
  const stripe = getStripe();
  const db = await getDb();
  let checked = 0;
  let sent = 0;
  let startingAfter: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const list: Stripe.ApiList<Stripe.Subscription> = await stripe.subscriptions.list({
      status: "active",
      limit: 100,
      starting_after: startingAfter,
      expand: ["data.default_payment_method", "data.customer"],
    });
    for (const sub of list.data) {
      checked++;
      const customer = typeof sub.customer === "string" ? null : (sub.customer as Stripe.Customer);
      if (!customer || (customer as unknown as { deleted?: boolean }).deleted || !customer.email) continue;
      let pm = sub.default_payment_method as Stripe.PaymentMethod | string | null;
      if (!pm) pm = (customer.invoice_settings?.default_payment_method as Stripe.PaymentMethod | string | null) ?? null;
      if (!pm || typeof pm === "string" || !pm.card) continue;
      const { exp_month, exp_year, last4 } = pm.card;
      if (!shouldWarn(exp_month, exp_year, now)) continue;

      const token = newToken();
      const inserted = await db
        .insert(schema.expiryWarnings)
        .values({
          id: newId("exw"),
          businessId: b.id,
          stripeCustomerId: customer.id,
          paymentMethodId: pm.id,
          expMonth: exp_month,
          expYear: exp_year,
          updateToken: token,
        })
        .onConflictDoNothing()
        .returning({ id: schema.expiryWarnings.id });
      if (inserted.length === 0) continue; // already warned about this card

      const name = customer.name?.trim() ?? "";
      const rendered = renderBrandedEmail({
        template: await template(b.id),
        vars: {
          first_name: name.split(/\s+/)[0] || "there",
          customer_name: name || "there",
          business_name: b.name,
          sender_name: senderNameFor(b),
          card_last4: last4,
          expiry: `${MONTHS[exp_month - 1]} ${exp_year}`,
        },
        brand: brandFor(b),
        button: { label: "Update my card", url: updateLink(token) },
        footer: `You're receiving this because you have a subscription with ${b.name}.`,
      });
      await sendEmail({
        kind: "expiry_warning",
        to: customer.email,
        fromName: senderNameFor(b),
        replyTo: b.replyToEmail,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        businessId: b.id,
      });
      sent++;
    }
    if (!list.has_more || list.data.length === 0) break;
    startingAfter = list.data[list.data.length - 1].id;
  }
  return { checked, sent };
}

export async function runExpiryWarnings(now = new Date()) {
  const db = await getDb();
  const all = await db.select().from(schema.businesses);
  let sent = 0;
  const errors: string[] = [];
  for (const b of all) {
    try {
      sent += (await runExpiryWarningsForBusiness(b, now)).sent;
    } catch (e) {
      errors.push(`${b.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { sent, errors };
}


