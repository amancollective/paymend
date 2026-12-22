import Link from "next/link";
import { notFound } from "next/navigation";
import { currentAccount } from "@/lib/auth";
import { formatMoney } from "@/lib/money";
import { updateLink } from "@/lib/recovery/engine";
import { getRecoveryWithEvents } from "@/lib/stats";
import { StatusPill, categoryLabel } from "@/components/Status";

export const dynamic = "force-dynamic";

const EVENT_LABELS: Record<string, string> = {
  payment_failed: "Payment failed",
  took_over_retries: "Paused Stripe's own retries on this invoice",
  retry_scheduled: "Retry scheduled",
  retry_attempt: "Retried the charge",
  retry_failed: "Retry declined",
  retry_error: "Retry couldn't run",
  email_sent: "Reminder email sent",
  email_failed: "Reminder email failed to send",
  email_skipped: "No email on the invoice, so no reminder sent",
  card_page_opened: "Customer opened the card-update page",
  card_updated: "Customer added a new card",
  card_update_charge_failed: "New card was declined",
  recovered: "Recovered",
  lost: "Marked lost",
  canceled: "Invoice voided",
  handed_back_to_stripe: "Handed back to Stripe's own settings",
  not_acting: "Recorded only (recovery off or Stripe key not checked)",
};

export default async function RecoveryDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { business } = (await currentAccount())!;
  const data = await getRecoveryWithEvents(business.id, id);
  if (!data) notFound();
  const { recovery: r, events } = data;
  // Stripe opens these links in whichever account you're signed in to.
  const stripeBase = `https://dashboard.stripe.com${business.stripeLivemode ? "" : "/test"}`;

  return (
    <>
      <p>
        <Link href="/app">← Dashboard</Link>
      </p>
      <h1>
        {r.customerName || r.customerEmail || r.stripeCustomerId} <StatusPill status={r.status} />
      </h1>
      <div className="cards">
        <div className="card">
          <div className="label">Amount</div>
          <div className="value">{formatMoney(r.amountDue, r.currency)}</div>
        </div>
        <div className="card">
          <div className="label">Reason</div>
          <div className="value" style={{ fontSize: "1.05rem" }}>{categoryLabel(r.declineCategory)}</div>
          <div className="small muted">{r.declineCode ?? "no code"}</div>
        </div>
        <div className="card">
          <div className="label">Retries by Paymend</div>
          <div className="value">{r.attempts}</div>
        </div>
        <div className="card">
          <div className="label">Reminders sent</div>
          <div className="value">{r.nextEmailStep}</div>
        </div>
      </div>

      <div className="panel">
        <h3>Timeline</h3>
        <ul className="timeline">
          {events.map((e) => (
            <li key={e.id}>
              <span className="muted small">{e.createdAt.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</span>
              <br />
              {EVENT_LABELS[e.type] ?? e.type}
              {typeof e.detail.code === "string" && <span className="muted small"> ({e.detail.code})</span>}
              {typeof e.detail.at === "string" && (
                <span className="muted small"> for {new Date(e.detail.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</span>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="panel stack">
        <h3>Links</h3>
        {r.status === "active" && (
          <div>
            <div className="small muted">Card-update page for this customer (no login needed)</div>
            <pre className="code">{updateLink(r.updateToken)}</pre>
          </div>
        )}
        {stripeBase && (
          <a href={`${stripeBase}/invoices/${r.stripeInvoiceId}`} target="_blank" rel="noreferrer">
            Open the invoice in Stripe
          </a>
        )}
      </div>
    </>
  );
}
