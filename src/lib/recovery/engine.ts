import { and, eq, lte, or } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { Business, Recovery } from "../db/schema";
import { newId, newToken } from "../ids";
import { getStripe, idOf, type Stripe } from "../stripe";
import { env } from "../env";
import { formatMoney } from "../money";
import { sendEmail } from "../email/send";
import { DEFAULT_TEMPLATES, REASON_LINES, renderBrandedEmail, type TemplateKey, type Template } from "../email/templates";
import {
  classifyDecline,
  emailAt,
  nextRetryAt,
  windowEnd,
  type DeclineCategory,
} from "./schedule";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Paymend only acts (retries, emails) once the Stripe key has been checked and recovery is switched on. */
export function canAct(b: Business): boolean {
  return Boolean(b.stripeCheckedAt) && b.recoveryEnabled;
}

export async function recordEvent(recoveryId: string, type: string, detail: Record<string, unknown> = {}) {
  const db = await getDb();
  await db.insert(schema.recoveryEvents).values({ id: newId("rev"), recoveryId, type, detail });
}

async function updateRecovery(id: string, patch: Partial<Recovery>) {
  const db = await getDb();
  await db
    .update(schema.recoveries)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(schema.recoveries.id, id));
}

function errInfo(e: unknown): { code: string | null; declineCode: string | null; message: string; type: string | null } {
  const x = e as { code?: string; decline_code?: string; message?: string; type?: string; raw?: { decline_code?: string } };
  return {
    code: x?.code ?? null,
    declineCode: x?.decline_code ?? x?.raw?.decline_code ?? null,
    message: x?.message ?? String(e),
    type: x?.type ?? null,
  };
}

function subscriptionIdOf(invoice: Stripe.Invoice): string | null {
  const sub = invoice.parent?.subscription_details?.subscription;
  return idOf(sub as string | { id: string } | null | undefined);
}

/** Reads the decline code of the latest failed attempt on an invoice. */
export async function findDeclineCode(invoiceId: string): Promise<string | null> {
  try {
    const inv = await getStripe().invoices.retrieve(invoiceId, { expand: ["payments.data.payment.payment_intent"] });
    const payments = [...(inv.payments?.data ?? [])].sort((a, b) => b.created - a.created);
    for (const p of payments) {
      const pi = p.payment?.payment_intent;
      if (pi && typeof pi !== "string" && pi.last_payment_error) {
        return pi.last_payment_error.decline_code ?? pi.last_payment_error.code ?? null;
      }
    }
    return inv.last_finalization_error?.code ?? null;
  } catch {
    return null;
  }
}

/** A Paymend install serves one business: the one created by the first account. */
export async function getBusiness(): Promise<Business | undefined> {
  const db = await getDb();
  const [b] = await db.select().from(schema.businesses).orderBy(schema.businesses.createdAt).limit(1);
  return b;
}

async function getRecoveryForInvoice(businessId: string, invoiceId: string): Promise<Recovery | undefined> {
  const db = await getDb();
  const [r] = await db
    .select()
    .from(schema.recoveries)
    .where(and(eq(schema.recoveries.businessId, businessId), eq(schema.recoveries.stripeInvoiceId, invoiceId)));
  return r;
}

// ---------------------------------------------------------------------------
// Webhook-driven state changes
// ---------------------------------------------------------------------------

export async function handleInvoicePaymentFailed(business: Business, invoice: Stripe.Invoice, now = new Date()) {
  const customerId = idOf(invoice.customer as string | { id: string } | null);
  if (!customerId || invoice.status !== "open") return null;

  const existing = await getRecoveryForInvoice(business.id, invoice.id!);
  const declineCode = await findDeclineCode(invoice.id!);
  const category = classifyDecline(declineCode);

  if (existing) {
    if (existing.status === "active") {
      await updateRecovery(existing.id, { declineCode, declineCategory: category });
      await recordEvent(existing.id, "payment_failed", { declineCode, category, attemptCount: invoice.attempt_count });
    }
    return existing.id;
  }

  const active = canAct(business);
  const retryAt = active && business.takeOverRetries ? nextRetryAt({ category, failedAt: now, attemptsSoFar: 0 }) : null;

  const id = newId("rec");
  const db = await getDb();
  await db
    .insert(schema.recoveries)
    .values({
      id,
      businessId: business.id,
      stripeInvoiceId: invoice.id!,
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionIdOf(invoice),
      customerEmail: invoice.customer_email,
      customerName: invoice.customer_name,
      amountDue: invoice.amount_remaining ?? invoice.amount_due,
      currency: invoice.currency,
      hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
      declineCode,
      declineCategory: category,
      status: "active",
      nextRetryAt: retryAt,
      nextEmailStep: 0,
      nextEmailAt: active ? emailAt(0, now) : null,
      updateToken: newToken(),
      failedAt: now,
      windowEndsAt: windowEnd(now),
    })
    .onConflictDoNothing();

  await recordEvent(id, "payment_failed", { declineCode, category, amount: invoice.amount_remaining });

  if (active && business.takeOverRetries) {
    // Stop Stripe's own retries on this invoice so customers aren't charged on two schedules.
    try {
      await getStripe().invoices.update(invoice.id!, { auto_advance: false });
      await recordEvent(id, "took_over_retries", {});
    } catch (e) {
      await recordEvent(id, "take_over_failed", { error: errInfo(e).message });
    }
  }
  if (retryAt) await recordEvent(id, "retry_scheduled", { at: retryAt.toISOString(), category });
  if (!active) await recordEvent(id, "not_acting", { reason: "recovery switched off or Stripe key not checked yet" });

  // Send the day-0 email right away instead of waiting for the next scheduler tick.
  if (active) await processRecovery(id, now);
  return id;
}

export async function markRecovered(
  recovery: Recovery,
  by: "retry" | "card_update" | "customer",
  amountPaid: number,
  now = new Date(),
) {
  if (recovery.status !== "active") return;
  await updateRecovery(recovery.id, {
    status: "recovered",
    recoveredAt: now,
    recoveredBy: by,
    recoveredAmount: amountPaid,
    closedAt: now,
    nextRetryAt: null,
    nextEmailAt: null,
  });
  await recordEvent(recovery.id, "recovered", { by, amount: amountPaid });
}

export async function handleInvoicePaid(business: Business, invoice: Stripe.Invoice, now = new Date()) {
  const r = await getRecoveryForInvoice(business.id, invoice.id!);
  if (!r || r.status !== "active") return;
  const by = r.lastAction === "card_update" ? "card_update" : r.lastAction === "retry" ? "retry" : "customer";
  await markRecovered(r, by, invoice.amount_paid ?? r.amountDue, now);
}

async function closeRecovery(r: Recovery, status: "lost" | "canceled", reason: string, now = new Date()) {
  if (r.status !== "active") return;
  await updateRecovery(r.id, { status, closedAt: now, nextRetryAt: null, nextEmailAt: null, lastError: reason });
  await recordEvent(r.id, status, { reason });
}

export async function handleInvoiceClosed(business: Business, invoice: Stripe.Invoice, reason: "voided" | "uncollectible") {
  const r = await getRecoveryForInvoice(business.id, invoice.id!);
  if (!r) return;
  await closeRecovery(r, reason === "voided" ? "canceled" : "lost", `invoice ${reason}`);
}

export async function handleSubscriptionDeleted(business: Business, subscription: Stripe.Subscription) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(schema.recoveries)
    .where(
      and(
        eq(schema.recoveries.businessId, business.id),
        eq(schema.recoveries.stripeSubscriptionId, subscription.id),
        eq(schema.recoveries.status, "active"),
      ),
    );
  for (const r of rows) await closeRecovery(r, "lost", "subscription cancelled");
}

// ---------------------------------------------------------------------------
// Scheduled work: retries, reminder emails, window end
// ---------------------------------------------------------------------------

async function loadTemplate(businessId: string, key: TemplateKey): Promise<Template> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(schema.emailTemplates)
    .where(and(eq(schema.emailTemplates.businessId, businessId), eq(schema.emailTemplates.key, key)));
  return row ? { subject: row.subject, body: row.body } : DEFAULT_TEMPLATES[key];
}

export function updateLink(token: string) {
  return `${env.appUrl}/u/${token}`;
}

export function brandFor(b: Business) {
  return { name: b.name, color: b.brandColor, logoUrl: b.logoUrl };
}

export function senderNameFor(b: Business) {
  return b.senderName || `The ${b.name} team`;
}

export async function sendDunningEmail(business: Business, r: Recovery, step: number) {
  const key = `dunning_${Math.min(step, 3)}` as TemplateKey;
  const template = await loadTemplate(business.id, key);
  const name = r.customerName?.trim() || "";
  const rendered = renderBrandedEmail({
    template,
    vars: {
      first_name: name.split(/\s+/)[0] || "there",
      customer_name: name || "there",
      business_name: business.name,
      sender_name: senderNameFor(business),
      amount: formatMoney(r.amountDue, r.currency),
      reason: REASON_LINES[r.declineCategory as DeclineCategory] ?? REASON_LINES.soft,
    },
    brand: brandFor(business),
    button: { label: "Update my card", url: updateLink(r.updateToken) },
    footer: `You're receiving this because you have a subscription with ${business.name}. Reply to this email if you have questions.`,
  });
  return sendEmail({
    kind: key,
    to: r.customerEmail!,
    fromName: senderNameFor(business),
    replyTo: business.replyToEmail,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    businessId: business.id,
    recoveryId: r.id,
  });
}

async function attemptRetry(business: Business, r: Recovery, now: Date) {
  const stripe = getStripe();
  // Check the invoice first: the customer may have paid or the merchant may have voided it.
  const inv = await stripe.invoices.retrieve(r.stripeInvoiceId);
  if (inv.status === "paid") return markRecovered(r, r.lastAction === "card_update" ? "card_update" : "customer", inv.amount_paid, now);
  if (inv.status === "void") return closeRecovery(r, "canceled", "invoice voided", now);
  if (inv.status === "uncollectible") return closeRecovery(r, "lost", "invoice uncollectible", now);

  const attempt = r.attempts + 1;
  await updateRecovery(r.id, { lastAction: "retry" });
  try {
    const paid = await stripe.invoices.pay(
      r.stripeInvoiceId,
      { off_session: true },
      { idempotencyKey: `paymend-${r.id}-retry-${attempt}` },
    );
    await recordEvent(r.id, "retry_attempt", { attempt, result: paid.status });
    if (paid.status === "paid") {
      await updateRecovery(r.id, { attempts: attempt });
      await markRecovered({ ...r, attempts: attempt, lastAction: "retry" }, "retry", paid.amount_paid, now);
      return;
    }
    throw Object.assign(new Error(`invoice still ${paid.status}`), { code: "not_paid" });
  } catch (e) {
    const info = errInfo(e);
    const code = info.declineCode ?? info.code;
    const category = code && code !== "not_paid" ? classifyDecline(code) : (r.declineCategory as DeclineCategory);
    const next = nextRetryAt({ category, failedAt: r.failedAt, attemptsSoFar: attempt, lastAttemptAt: now });
    await updateRecovery(r.id, {
      attempts: attempt,
      declineCode: code ?? r.declineCode,
      declineCategory: category,
      nextRetryAt: next,
      lastError: info.message.slice(0, 500),
    });
    await recordEvent(r.id, "retry_failed", { attempt, code, category, next: next?.toISOString() ?? null });
  }
}

/** Moves one recovery forward: closes it at the window end, retries when due, sends the next email when due. */
export async function processRecovery(recoveryId: string, now = new Date()) {
  const db = await getDb();
  const [r] = await db.select().from(schema.recoveries).where(eq(schema.recoveries.id, recoveryId));
  if (!r || r.status !== "active") return;
  const [business] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, r.businessId));
  if (!business) return;

  if (now.getTime() >= r.windowEndsAt.getTime()) {
    await closeRecovery(r, "lost", "recovery window ended", now);
    if (business.stripeCheckedAt && business.takeOverRetries) {
      // Hand the invoice back to the merchant's own Stripe settings (their final dunning action).
      try {
        await getStripe().invoices.update(r.stripeInvoiceId, { auto_advance: true });
        await recordEvent(r.id, "handed_back_to_stripe", {});
      } catch (e) {
        await recordEvent(r.id, "hand_back_failed", { error: errInfo(e).message });
      }
    }
    return;
  }

  if (!canAct(business)) return;

  if (business.takeOverRetries && r.nextRetryAt && r.nextRetryAt.getTime() <= now.getTime()) {
    try {
      await attemptRetry(business, r, now);
    } catch (e) {
      await recordEvent(r.id, "retry_error", { error: errInfo(e).message });
      // Push the retry out a day rather than hammering a broken call every tick.
      await updateRecovery(r.id, { nextRetryAt: new Date(now.getTime() + 24 * 3600 * 1000) });
    }
  }

  const [fresh] = await db.select().from(schema.recoveries).where(eq(schema.recoveries.id, recoveryId));
  if (!fresh || fresh.status !== "active") return;

  if (fresh.nextEmailAt && fresh.nextEmailAt.getTime() <= now.getTime()) {
    const step = fresh.nextEmailStep;
    if (!fresh.customerEmail) {
      await updateRecovery(fresh.id, { nextEmailAt: null });
      await recordEvent(fresh.id, "email_skipped", { reason: "no customer email on the invoice" });
      return;
    }
    const res = await sendDunningEmail(business, fresh, step);
    const nextAt = emailAt(step + 1, fresh.failedAt);
    await updateRecovery(fresh.id, {
      nextEmailStep: step + 1,
      nextEmailAt: nextAt,
      lastAction: fresh.lastAction ?? "email",
    });
    await recordEvent(fresh.id, res.ok ? "email_sent" : "email_failed", { step, emailId: res.id, error: res.error });
  }
}

/** Called by the scheduler (cron). Processes everything that's due. */
/**
 * Processes due recoveries, oldest first. `budgetMs` stops the loop early so a run
 * fits inside the host's time limit; anything left is picked up by the next run.
 */
export async function runDue(now = new Date(), limit = 200, budgetMs = Number.POSITIVE_INFINITY) {
  const started = Date.now();
  const db = await getDb();
  const due = await db
    .select({ id: schema.recoveries.id })
    .from(schema.recoveries)
    .where(
      and(
        eq(schema.recoveries.status, "active"),
        or(
          lte(schema.recoveries.nextRetryAt, now),
          lte(schema.recoveries.nextEmailAt, now),
          lte(schema.recoveries.windowEndsAt, now),
        ),
      ),
    )
    .orderBy(schema.recoveries.failedAt)
    .limit(limit);

  let processed = 0;
  const errors: string[] = [];
  let deferred = 0;
  for (const { id } of due) {
    if (Date.now() - started > budgetMs) {
      deferred++;
      continue;
    }
    try {
      await processRecovery(id, now);
      processed++;
    } catch (e) {
      errors.push(`${id}: ${errInfo(e).message}`);
    }
  }
  return { due: due.length, processed, deferred, errors };
}

/** Called when the Stripe key is checked or recovery is switched back on. */
export async function resumeBusiness(businessId: string, now = new Date()) {
  const db = await getDb();
  const [b] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, businessId));
  if (!b || !canAct(b)) return;
  const rows = await db
    .select()
    .from(schema.recoveries)
    .where(and(eq(schema.recoveries.businessId, businessId), eq(schema.recoveries.status, "active")));
  for (const r of rows) {
    const patch: Partial<Recovery> = {};
    if (!r.nextEmailAt && r.nextEmailStep === 0 && r.customerEmail) patch.nextEmailAt = now;
    if (!r.nextRetryAt && r.attempts === 0 && b.takeOverRetries) {
      patch.nextRetryAt = nextRetryAt({ category: r.declineCategory as DeclineCategory, failedAt: r.failedAt, attemptsSoFar: 0, lastAttemptAt: now });
    }
    if (Object.keys(patch).length) await updateRecovery(r.id, patch);
  }
}

